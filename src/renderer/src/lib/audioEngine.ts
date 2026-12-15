import { playRange, type Settings, type Sound } from '../../../shared/types'

export interface Voice {
  id: string
  startedAt: number
  duration: number
}

export interface EngineStatus {
  outputError: string | null
  monitorError: string | null
  micError: string | null
}

export interface Preview {
  stop(): void
  /** Current position in the file, in seconds. */
  position(): number
}

interface ActiveVoice extends Voice {
  sources: AudioBufferSourceNode[]
}

const sinkFor = (deviceId: string): string => (deviceId === 'default' ? '' : deviceId)

/**
 * Plays sounds into two outputs:
 *  - "output": usually a virtual audio cable that a call app uses as its microphone.
 *    The user's real mic can be mixed in here too.
 *  - "monitor": the user's own speakers/headphones, so they hear what they play.
 */
class AudioEngine {
  private output = new AudioContext({ latencyHint: 'interactive' })
  private monitor = new AudioContext({ latencyHint: 'interactive' })
  private outputBus = this.output.createGain()
  private monitorBus = this.monitor.createGain()
  private micGain = this.output.createGain()
  private micStream: MediaStream | null = null
  private micSource: MediaStreamAudioSourceNode | null = null
  private micKey: string | null = null

  private settings: Settings | null = null
  private buffers = new Map<string, Promise<AudioBuffer>>()
  private active = new Map<string, ActiveVoice>()

  private activePreview: Preview | null = null

  private voices: ReadonlyMap<string, Voice> = new Map()
  private status: EngineStatus = { outputError: null, monitorError: null, micError: null }
  private listeners = new Set<() => void>()

  constructor() {
    this.outputBus.connect(this.output.destination)
    this.monitorBus.connect(this.monitor.destination)
    this.micGain.connect(this.output.destination)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  getVoices = (): ReadonlyMap<string, Voice> => this.voices
  getStatus = (): EngineStatus => this.status

  private emit(): void {
    this.voices = new Map(
      [...this.active].map(([id, { startedAt, duration }]) => [id, { id, startedAt, duration }])
    )
    this.listeners.forEach((l) => l())
  }

  private setStatus(patch: Partial<EngineStatus>): void {
    this.status = { ...this.status, ...patch }
    this.listeners.forEach((l) => l())
  }

  /** Monitoring the same device as the output would just play everything twice. */
  private get monitorActive(): boolean {
    const s = this.settings
    return !!s && s.monitorEnabled && s.monitorDeviceId !== s.outputDeviceId
  }

  async applySettings(next: Settings): Promise<void> {
    const prev = this.settings
    this.settings = next

    // Also retry after a failure: the device may have appeared since (e.g. Parrot Microphone).
    if (prev?.outputDeviceId !== next.outputDeviceId || this.status.outputError) {
      const error = await this.setSink(this.output, next.outputDeviceId)
      this.setStatus({ outputError: error })
    }
    if (prev?.monitorDeviceId !== next.monitorDeviceId || this.status.monitorError) {
      const error = await this.setSink(this.monitor, next.monitorDeviceId)
      this.setStatus({ monitorError: error })
    }

    this.outputBus.gain.value = next.masterVolume
    this.monitorBus.gain.value = this.monitorActive ? next.monitorVolume * next.masterVolume : 0
    this.micGain.gain.value = next.micVolume

    const micKey = next.micEnabled ? next.micDeviceId : null
    if (micKey !== this.micKey) {
      this.micKey = micKey
      await this.setMic(micKey)
    }
  }

  private async setSink(ctx: AudioContext, deviceId: string): Promise<string | null> {
    try {
      await ctx.setSinkId(sinkFor(deviceId))
      return null
    } catch (err) {
      console.warn('setSinkId failed, falling back to default device', err)
      await ctx.setSinkId('').catch(() => {})
      return 'The selected device is unavailable. Using the system default instead.'
    }
  }

  private async setMic(deviceId: string | null): Promise<void> {
    this.micSource?.disconnect()
    this.micStream?.getTracks().forEach((t) => t.stop())
    this.micSource = null
    this.micStream = null
    if (deviceId === null) {
      this.setStatus({ micError: null })
      return
    }
    try {
      await window.api.requestMicAccess()
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId === 'default' ? undefined : { exact: deviceId },
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      })
      // The mic may have been switched again while we were waiting for permission.
      if (this.micKey !== deviceId) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      this.micStream = stream
      this.micSource = this.output.createMediaStreamSource(stream)
      this.micSource.connect(this.micGain)
      await this.output.resume()
      this.setStatus({ micError: null })
    } catch (err) {
      console.warn('Microphone unavailable', err)
      this.setStatus({
        micError: 'Could not open the microphone. Check permissions and the device.'
      })
    }
  }

  private load(id: string): Promise<AudioBuffer> {
    let buffer = this.buffers.get(id)
    if (!buffer) {
      buffer = window.api.readSound(id).then((bytes) => {
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        return this.output.decodeAudioData(copy as ArrayBuffer)
      })
      buffer.catch(() => this.buffers.delete(id))
      this.buffers.set(id, buffer)
    }
    return buffer
  }

  /** Decoded audio, e.g. to draw a waveform. */
  getBuffer(id: string): Promise<AudioBuffer> {
    return this.load(id)
  }

  /** Decode ahead of time so the first play has no delay. */
  preload(ids: string[]): void {
    ids.forEach((id) => this.load(id).catch(() => {}))
  }

  forget(id: string): void {
    this.stop(id)
    this.buffers.delete(id)
  }

  /** Stops the sound if it is playing; otherwise plays it, first stopping the others when
   * "one at a time" is on, unless `layer` asks to play it on top. */
  async toggle(sound: Sound, layer = false): Promise<void> {
    if (this.active.has(sound.id)) return this.stop(sound.id)
    if (this.settings?.oneAtATime && !layer) this.stopAll()
    await this.play(sound)
  }

  async play(sound: Sound): Promise<void> {
    const buffer = await this.load(sound.id)
    this.stop(sound.id)
    await Promise.all([this.output.resume(), this.monitor.resume()])

    const targets: [AudioContext, GainNode][] = [[this.output, this.outputBus]]
    if (this.monitorActive) targets.push([this.monitor, this.monitorBus])

    const { start, end } = playRange(sound.trim, buffer.duration)

    const sources = targets.map(([ctx, bus]) => {
      const gain = ctx.createGain()
      gain.gain.value = sound.volume
      gain.connect(bus)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(gain)
      source.onended = () => gain.disconnect()
      return source
    })

    const voice: ActiveVoice = {
      id: sound.id,
      startedAt: performance.now(),
      duration: end - start,
      sources
    }
    sources[0].addEventListener('ended', () => {
      if (this.active.get(sound.id) === voice) {
        this.active.delete(sound.id)
        this.emit()
      }
    })
    sources.forEach((s) => s.start(0, start, end - start))
    this.active.set(sound.id, voice)
    this.emit()
  }

  /**
   * Plays part of a sound only on the monitor device (the user's speakers or headphones),
   * never into the call. Replaces any running preview.
   */
  async preview(
    id: string,
    range: { start: number; end: number },
    volume: number,
    onEnded: () => void
  ): Promise<Preview> {
    this.stopPreview()
    const buffer = await this.load(id)
    await this.monitor.resume()

    const gain = this.monitor.createGain()
    gain.gain.value = volume * (this.settings?.monitorVolume ?? 1)
    gain.connect(this.monitor.destination)
    const source = this.monitor.createBufferSource()
    source.buffer = buffer
    source.connect(gain)

    const startedAt = this.monitor.currentTime
    let stopped = false
    const preview: Preview = {
      stop: () => {
        if (stopped) return
        stopped = true
        source.onended = null
        try {
          source.stop()
        } catch {
          // already stopped
        }
        gain.disconnect()
        if (this.activePreview === preview) this.activePreview = null
      },
      position: () => Math.min(range.end, range.start + (this.monitor.currentTime - startedAt))
    }
    source.onended = () => {
      preview.stop()
      onEnded()
    }
    source.start(0, range.start, range.end - range.start)
    this.activePreview = preview
    return preview
  }

  stopPreview(): void {
    this.activePreview?.stop()
  }

  stop(id: string): void {
    const voice = this.active.get(id)
    if (!voice) return
    this.active.delete(id)
    voice.sources.forEach((s) => {
      try {
        s.stop()
      } catch {
        // already stopped
      }
    })
    this.emit()
  }

  stopAll(): void {
    ;[...this.active.keys()].forEach((id) => this.stop(id))
  }
}

export const engine = new AudioEngine()

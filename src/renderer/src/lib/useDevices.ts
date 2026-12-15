import { useEffect, useMemo, useState } from 'react'
import { PARROT_MIC_NAME, type SystemMicStatus } from '../../../shared/types'

const VIRTUAL =
  /parrot microphone|blackhole|vb-audio|cable|virtual|loopback|soundflower|voicemeeter|null sink/i

export interface Device {
  id: string
  label: string
  virtual: boolean
}

export interface Devices {
  outputs: Device[]
  inputs: Device[]
  /** False until the first enumeration finished. */
  loaded: boolean
}

export function useDevices(): Devices {
  const [devices, setDevices] = useState<MediaDeviceInfo[] | null>(null)

  useEffect(() => {
    const update = (): void => {
      navigator.mediaDevices.enumerateDevices().then(setDevices).catch(console.error)
    }
    update()
    navigator.mediaDevices.addEventListener('devicechange', update)
    return () => navigator.mediaDevices.removeEventListener('devicechange', update)
  }, [])

  return useMemo(() => {
    const list = (kind: MediaDeviceKind): Device[] =>
      (devices ?? [])
        // "default"/"communications" are aliases; we offer our own "System default".
        .filter(
          (d) => d.kind === kind && d.deviceId !== 'default' && d.deviceId !== 'communications'
        )
        .map((d, i) => ({
          id: d.deviceId,
          label: d.label || `${kind === 'audioinput' ? 'Microphone' : 'Output'} ${i + 1}`,
          virtual: VIRTUAL.test(d.label)
        }))
    return { outputs: list('audiooutput'), inputs: list('audioinput'), loaded: devices !== null }
  }, [devices])
}

/** Chromium labels virtual devices like "Parrot Microphone (Virtual)". */
export const isParrotMic = (label: string): boolean => label.startsWith(PARROT_MIC_NAME)

export async function findParrotMicOutput(): Promise<string | null> {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.find((d) => d.kind === 'audiooutput' && isParrotMic(d.label))?.deviceId ?? null
}

/**
 * The mic Parrot mixes into its output. "default" would be Parrot Microphone itself while
 * it is the system default input (a feedback loop), so use the real mic it replaced.
 */
export function resolveMicDevice(
  micDeviceId: string,
  inputs: Device[],
  systemMic: SystemMicStatus | null
): string {
  if (micDeviceId !== 'default' || !systemMic?.active) return micDeviceId
  const real = systemMic.realInput
  // Chromium may append a transport suffix, e.g. "AirPods Pro (Bluetooth)".
  const match =
    real && inputs.find((d) => d.label === real.name || d.label.startsWith(`${real.name} (`))
  return match?.id ?? inputs.find((d) => !d.virtual)?.id ?? 'default'
}

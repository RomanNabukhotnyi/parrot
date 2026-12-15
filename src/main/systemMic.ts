// Makes "Parrot Microphone" the system default input while Parrot runs, so call apps
// set to "Default" hear Parrot without any per-app change. The previous default (the
// user's real mic) is saved to disk and restored on quit, or on the next launch if
// Parrot crashed.
import { app } from 'electron'
import { execFile, execFileSync } from 'child_process'
import { existsSync, promises as fs, readFileSync, rmSync } from 'fs'
import { join } from 'path'
import { promisify } from 'util'
import { PARROT_MIC_UID, type AudioDevice, type SystemMicStatus } from '../shared/types'

const exec = promisify(execFile)
const supported = process.platform === 'darwin'

export const helperPath = (): string =>
  app.isPackaged
    ? join(process.resourcesPath, 'parrot-audio')
    : join(app.getAppPath(), 'driver', 'build', 'parrot-audio')
const savedPath = (): string => join(app.getPath('userData'), 'system-mic.json')

async function helper(...args: string[]): Promise<string> {
  return (await exec(helperPath(), args, { timeout: 5000 })).stdout
}
const getDefaultInput = async (): Promise<AudioDevice | null> =>
  JSON.parse(await helper('get-default-input'))
const listInputs = async (): Promise<AudioDevice[]> => JSON.parse(await helper('list-inputs'))
const setDefaultInput = (uid: string): Promise<string> => helper('set-default-input', uid)

async function readSaved(): Promise<AudioDevice | null> {
  try {
    return JSON.parse(await fs.readFile(savedPath(), 'utf8'))
  } catch {
    return null
  }
}

/** The real mic to switch back to: the saved one if it is still connected, else any other input. */
function restoreTarget(inputs: AudioDevice[], saved: AudioDevice | null): AudioDevice | undefined {
  return (
    (saved && inputs.find((d) => d.uid === saved.uid)) ??
    inputs.find((d) => d.uid !== PARROT_MIC_UID)
  )
}

async function apply(want: boolean): Promise<SystemMicStatus> {
  if (!supported || !existsSync(helperPath())) {
    return { available: false, active: false, realInput: null }
  }
  const inputs = await listInputs()
  const available = inputs.some((d) => d.uid === PARROT_MIC_UID)
  const current = await getDefaultInput()
  let saved = await readSaved()

  if (want && available) {
    if (current && current.uid !== PARROT_MIC_UID) {
      saved = current
      await fs.writeFile(savedPath(), JSON.stringify(current))
    }
    if (current?.uid !== PARROT_MIC_UID) await setDefaultInput(PARROT_MIC_UID)
  } else if (saved) {
    // Only undo a switch we made ourselves.
    const target = restoreTarget(inputs, saved)
    if (current?.uid === PARROT_MIC_UID && target) await setDefaultInput(target.uid)
    await fs.rm(savedPath(), { force: true })
    saved = null
  }

  const now = await getDefaultInput()
  const active = now?.uid === PARROT_MIC_UID
  return { available, active, realInput: active ? saved : now }
}

let queue: Promise<unknown> = Promise.resolve()

/** Switches the system default input to Parrot Microphone (true) or back (false). */
export function setSystemMic(want: boolean): Promise<SystemMicStatus> {
  const next = queue.catch(() => {}).then(() => apply(want))
  queue = next
  return next
}

/** Synchronous restore for quit/exit handlers, where we can't await. */
export function restoreSync(): void {
  if (!supported || !existsSync(helperPath()) || !existsSync(savedPath())) return
  try {
    const saved: AudioDevice = JSON.parse(readFileSync(savedPath(), 'utf8'))
    const run = (...args: string[]): string =>
      execFileSync(helperPath(), args, { encoding: 'utf8', timeout: 5000 })
    const current: AudioDevice | null = JSON.parse(run('get-default-input'))
    if (current?.uid === PARROT_MIC_UID) {
      const target = restoreTarget(JSON.parse(run('list-inputs')), saved)
      if (target) run('set-default-input', target.uid)
    }
  } catch (err) {
    console.error('Could not restore the default microphone:', err)
  }
  rmSync(savedPath(), { force: true })
}

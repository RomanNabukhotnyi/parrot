// Installs Parrot's virtual microphone (a Core Audio HAL plug-in, see /driver)
// into /Library/Audio/Plug-Ins/HAL. That folder is root-owned, so we ask for an
// admin password through the standard macOS prompt.
import { app } from 'electron'
import { execFile, execFileSync } from 'child_process'
import { promises as fs } from 'fs'
import { join } from 'path'
import { promisify } from 'util'
import type { DriverStatus } from '../shared/types'
import { installCleanupCommands, removeCleanupCommands, stableAppPath } from './driverCleanup'
import { helperPath } from './systemMic'

const exec = promisify(execFile)
/** The helper answers in milliseconds; never let a stuck audio service hang startup or quit. */
const HELPER_TIMEOUT = { timeout: 5000 }

const BUNDLE = 'ParrotMicrophone.driver'
const HAL_DIR = '/Library/Audio/Plug-Ins/HAL'
const INSTALLED = join(HAL_DIR, BUNDLE)
/** Root-owned copy that is checked before it replaces INSTALLED (no .driver: never loaded). */
const STAGING = join(HAL_DIR, '.ParrotMicrophone.staging')

/** Team ID baked in at build time (electron.vite.config.ts); empty in dev/unsigned builds. */
declare const __PARROT_TEAM_ID__: string

/**
 * codesign arguments the driver copy must pass before it's installed as root. Release builds
 * require a signature from Parrot's own team, so a driver swapped inside the app bundle is
 * refused; other builds (dev, ad-hoc) only check the copy is intact.
 */
export function driverVerifyArgs(teamId: string): string[] {
  const args = ['--verify', '--strict']
  if (teamId) args.push(`-R=anchor apple generic and certificate leaf[subject.OU] = "${teamId}"`)
  return args
}
// coreaudiod only discovers plug-ins at startup.
const RESTART_AUDIO =
  '(launchctl kickstart -k system/com.apple.audio.coreaudiod || killall coreaudiod)'

const supported = process.platform === 'darwin'

function bundledPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, BUNDLE)
    : join(app.getAppPath(), 'driver', 'build', BUNDLE)
}

async function versionOf(bundle: string): Promise<string | null> {
  try {
    const plist = await fs.readFile(join(bundle, 'Contents', 'Info.plist'), 'utf8')
    return /<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1] ?? null
  } catch {
    return null
  }
}

export async function status(): Promise<DriverStatus> {
  if (!supported) return { supported, installedVersion: null, bundledVersion: null }
  const [installedVersion, bundledVersion] = await Promise.all([
    versionOf(INSTALLED),
    versionOf(bundledPath())
  ])
  return { supported, installedVersion, bundledVersion }
}

const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
const appleScriptString = (s: string): string =>
  `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/** Runs a shell script as root. Returns false if the user cancelled the password prompt. */
async function runAsAdmin(script: string, prompt: string): Promise<boolean> {
  try {
    await exec('osascript', [
      '-e',
      `do shell script ${appleScriptString(script)} with prompt ${appleScriptString(prompt)} with administrator privileges`
    ])
    return true
  } catch (err) {
    const stderr = String((err as { stderr?: string }).stderr ?? '')
    if (stderr.includes('(-128)')) return false // User canceled.
    throw new Error(`The system refused the change: ${stderr.trim() || String(err)}`, {
      cause: err
    })
  }
}

export interface ChangeResult {
  status: DriverStatus
  /** False if nothing happened, e.g. the user cancelled the password prompt. */
  changed: boolean
}

export async function install(): Promise<ChangeResult> {
  if (!supported) throw new Error('The Parrot Microphone driver is only available on macOS.')
  const source = bundledPath()
  if (!(await versionOf(source))) {
    throw new Error(
      app.isPackaged
        ? 'This copy of Parrot is missing its driver. Please reinstall Parrot.'
        : 'Driver not built yet. Run `pnpm build:driver` and try again.'
    )
  }
  const appPath = stableAppPath(process.execPath, app.isPackaged)
  const verify = ['/usr/bin/codesign', ...driverVerifyArgs(__PARROT_TEAM_ID__), STAGING]
    .map(shellQuote)
    .join(' ')
  const script = [
    `mkdir -p ${shellQuote(HAL_DIR)}`,
    // Copy into a root-owned place first and check the signature of that copy, so nothing
    // can swap the driver between the check and the install.
    `rm -rf ${shellQuote(STAGING)}`,
    `ditto ${shellQuote(source)} ${shellQuote(STAGING)}`,
    `chown -R root:wheel ${shellQuote(STAGING)}`,
    // A downloaded app is quarantined and ditto copies that flag; coreaudiod may refuse
    // to load a quarantined plug-in.
    `(xattr -dr com.apple.quarantine ${shellQuote(STAGING)} || true)`,
    `{ ${verify} || { rm -rf ${shellQuote(STAGING)}; echo 'The Parrot Microphone driver failed its signature check. Please reinstall Parrot.' >&2; exit 1; }; }`,
    `rm -rf ${shellQuote(INSTALLED)}`,
    `mv ${shellQuote(STAGING)} ${shellQuote(INSTALLED)}`,
    // Background job that removes the driver if Parrot.app is ever deleted (see
    // driverCleanup.ts). Optional: a failure here must not fail the driver install.
    ...(appPath ? [`(${installCleanupCommands(appPath).join(' && ')} || true)`] : []),
    RESTART_AUDIO
  ].join(' && ')
  const changed = await runAsAdmin(
    script,
    'Parrot wants to install its virtual microphone so call apps can hear your sounds.'
  )
  return { status: await status(), changed }
}

export async function uninstall(): Promise<ChangeResult> {
  if (!supported) throw new Error('The Parrot Microphone driver is only available on macOS.')
  const changed = await runAsAdmin(
    [
      `rm -rf ${shellQuote(INSTALLED)} ${shellQuote(STAGING)}`,
      ...removeCleanupCommands(),
      RESTART_AUDIO
    ].join(' && '),
    'Parrot wants to remove its virtual microphone.'
  )
  return { status: await status(), changed }
}

// The driver only shows "Parrot Microphone" while its owner process runs, and removes
// it by itself when that process exits (even on a crash). See driver/src/ParrotMicrophone.cpp.

/** Makes Parrot Microphone appear, owned by this process. False if the driver isn't loaded or is too old. */
export async function claimDevice(): Promise<boolean> {
  if (!supported) return false
  try {
    await exec(helperPath(), ['set-owner', String(process.pid)], HELPER_TIMEOUT)
    return true
  } catch {
    return false
  }
}

/** After installing, coreaudiod restarts and loads the driver; keep trying until it's there. */
export async function claimDeviceWhenReady(timeoutMs = 10_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await claimDevice()) return true
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  return false
}

/** Removes Parrot Microphone while Parrot keeps running (turned off from the menu bar). */
export async function releaseDevice(): Promise<void> {
  if (!supported) return
  try {
    await exec(helperPath(), ['set-owner', '0'], HELPER_TIMEOUT)
  } catch {
    // Driver missing or too old: nothing to release.
  }
}

/** Hides Parrot Microphone right away on quit (the driver would also notice the exit). */
export function releaseDeviceSync(): void {
  if (!supported) return
  try {
    execFileSync(helperPath(), ['set-owner', '0'], { stdio: 'ignore', ...HELPER_TIMEOUT })
  } catch {
    // Driver missing or too old: nothing to release.
  }
}

/**
 * macOS sometimes makes Parrot Microphone the default *output* (all sound goes into it and
 * the user hears nothing), e.g. when AirPods briefly reconnect in headset mode. Drivers from
 * 1.2.0 refuse that, but older ones don't, so move the output back to real speakers.
 */
export async function guardDefaultOutput(): Promise<void> {
  if (!supported) return
  try {
    const { stdout } = await exec(helperPath(), ['avoid-default-output'], HELPER_TIMEOUT)
    if (stdout.trim()) console.log(`parrot-audio: ${stdout.trim()}`)
  } catch {
    // Helper missing (dev build without `pnpm build:driver`): nothing to guard.
  }
}

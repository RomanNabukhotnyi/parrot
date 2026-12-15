// macOS has no "on uninstall" hook: dragging Parrot.app to the Trash would leave the audio
// driver in /Library. So the driver is installed together with a tiny LaunchDaemon that
// removes the driver (and itself) once Parrot.app is gone.
//
// This module only builds the files and shell commands; driver.ts runs them as root.

export interface CleanupPaths {
  /** launchd label, also the plist's file name. */
  label: string
  /** The LaunchDaemon plist. */
  plist: string
  /** Root-owned folder holding the script and the recorded app path. */
  supportDir: string
  /** The installed driver bundle to remove. */
  driver: string
  /** Bundle ID used to find a moved copy of the app. */
  bundleId: string
  /** Seconds to wait before a second look (an update briefly replaces the app). */
  graceSeconds: number
}

export const CLEANUP: CleanupPaths = {
  label: 'com.nabukhotnyi.parrot.cleanup',
  plist: '/Library/LaunchDaemons/com.nabukhotnyi.parrot.cleanup.plist',
  supportDir: '/Library/Application Support/com.nabukhotnyi.parrot',
  driver: '/Library/Audio/Plug-Ins/HAL/ParrotMicrophone.driver',
  bundleId: 'com.nabukhotnyi.parrot',
  graceSeconds: 120
}

const sh = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
const xml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The script the daemon runs. It does nothing as long as a copy of Parrot exists. */
export function cleanupScript(p: CleanupPaths = CLEANUP): string {
  return `#!/bin/sh
# Removes Parrot's audio driver once Parrot.app has been deleted. Installed by Parrot.
APP=$(cat ${sh(`${p.supportDir}/app-path`)} 2>/dev/null)

app_exists() {
  [ -n "$APP" ] && [ -d "$APP" ] && return 0
  # It may have been moved: look for any copy that isn't in a Trash.
  /usr/bin/mdfind "kMDItemCFBundleIdentifier == '${p.bundleId}'" 2>/dev/null |
    grep -v '/\\.Trash' | grep -q .
}

app_exists && exit 0
# An update replaces the app for a moment; look again before removing anything.
sleep ${p.graceSeconds}
app_exists && exit 0

rm -rf ${sh(p.driver)}
rm -rf ${sh(p.supportDir)}
rm -f ${sh(p.plist)}
/bin/launchctl bootout system/${p.label} 2>/dev/null
exit 0
`
}

/** Runs the script when the app's folder changes, at boot, and once a day as a backstop. */
export function cleanupPlist(appPath: string, p: CleanupPaths = CLEANUP): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${xml(p.label)}</string>
	<key>ProgramArguments</key>
	<array>
		<string>/bin/sh</string>
		<string>${xml(`${p.supportDir}/cleanup.sh`)}</string>
	</array>
	<key>WatchPaths</key>
	<array>
		<string>${xml(appPath)}</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>StartInterval</key>
	<integer>86400</integer>
</dict>
</plist>
`
}

const writeFile = (path: string, content: string): string =>
  // base64 avoids every quoting problem between Node, AppleScript and the shell.
  `echo ${Buffer.from(content).toString('base64')} | /usr/bin/base64 -D > ${sh(path)}`

/** Root shell commands that install (or refresh) the cleanup daemon for the app at `appPath`. */
export function installCleanupCommands(appPath: string, p: CleanupPaths = CLEANUP): string[] {
  return [
    `mkdir -p ${sh(p.supportDir)}`,
    `printf %s ${sh(appPath)} > ${sh(`${p.supportDir}/app-path`)}`,
    writeFile(`${p.supportDir}/cleanup.sh`, cleanupScript(p)),
    writeFile(p.plist, cleanupPlist(appPath, p)),
    `chown -R root:wheel ${sh(p.supportDir)} ${sh(p.plist)}`,
    `chmod 755 ${sh(`${p.supportDir}/cleanup.sh`)}`,
    `chmod 644 ${sh(p.plist)}`,
    // Reload if it was already installed (e.g. the app moved, or a driver update).
    `(/bin/launchctl bootout system/${p.label} 2>/dev/null || true)`,
    `/bin/launchctl bootstrap system ${sh(p.plist)}`
  ]
}

/** Root shell commands that remove the cleanup daemon (used by "Uninstall" in Settings). */
export function removeCleanupCommands(p: CleanupPaths = CLEANUP): string[] {
  return [
    `(/bin/launchctl bootout system/${p.label} 2>/dev/null || true)`,
    `rm -f ${sh(p.plist)}`,
    `rm -rf ${sh(p.supportDir)}`
  ]
}

/**
 * Where Parrot.app really lives, or null if that can't be known: development builds, or an
 * app run straight from a disk image / a quarantined download that macOS "translocates" to
 * a random temporary path.
 */
export function stableAppPath(execPath: string, isPackaged: boolean): string | null {
  if (!isPackaged) return null
  const match = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)
  if (!match) return null
  const appPath = match[1]
  if (appPath.includes('/AppTranslocation/') || appPath.startsWith('/Volumes/')) return null
  return appPath
}

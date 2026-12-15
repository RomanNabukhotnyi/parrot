import { useEffect, useState } from 'react'
import type { DriverStatus, Settings, SystemMicStatus } from '../../../shared/types'
import type { EngineStatus } from '../lib/audioEngine'
import { isParrotMic, useDevices, type Device } from '../lib/useDevices'
import { useUpdateState } from '../lib/useUpdateState'
import { HotkeyInput } from './HotkeyInput'
import { Button, Select, Slider, Toggle } from './ui'

const platform = window.api.platform

function deviceOptions(
  devices: Device[],
  defaultLabel = 'System default'
): { value: string; label: string }[] {
  return [
    { value: 'default', label: defaultLabel },
    ...devices.map((d) => ({
      value: d.id,
      label: d.virtual && !/virtual/i.test(d.label) ? `${d.label} (virtual)` : d.label
    }))
  ]
}

/** A titled group of options, drawn as a card like macOS System Settings. */
export function Section({
  title,
  description,
  children
}: {
  title: string
  description?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="space-y-2">
      <h3 className="px-1 text-[13px] font-semibold text-neutral-200">{title}</h3>
      <div className="space-y-3 rounded-xl border border-fg/6 bg-fg/3 p-4">
        {description && <p className="text-[13px] text-neutral-400">{description}</p>}
        {children}
      </div>
    </section>
  )
}

function Warning({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-[13px] text-amber-200">{children}</p>
  )
}

const link = 'text-accent underline underline-offset-2 hover:opacity-80'

function DriverCard({
  driver,
  busy,
  parrotMicId,
  outputDeviceId,
  onInstall,
  onUninstall,
  onUse
}: {
  driver: DriverStatus
  busy: boolean
  parrotMicId: string | null
  outputDeviceId: string
  onInstall: () => void
  onUninstall: () => void
  onUse: (deviceId: string) => void
}): React.JSX.Element {
  const { installedVersion, bundledVersion } = driver
  const updateAvailable =
    !!installedVersion && !!bundledVersion && installedVersion !== bundledVersion

  if (!installedVersion) {
    return (
      <div className="space-y-3 rounded-lg border border-accent/30 bg-accent/5 p-3">
        <p className="text-[13px]">
          <strong>Parrot Microphone</strong> is a virtual microphone that call apps can hear. You
          install it once; you&apos;ll be asked for your Mac password, and audio restarts for a
          second.
        </p>
        {bundledVersion ? (
          <Button variant="primary" onClick={onInstall} disabled={busy}>
            {busy ? 'Installing…' : 'Install Parrot Microphone'}
          </Button>
        ) : (
          <Warning>
            The driver isn&apos;t built yet. Run <code>pnpm build:driver</code>, then reopen
            settings.
          </Warning>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-[13px] text-neutral-300">
          <span className="text-emerald-300">●</span> Parrot Microphone {installedVersion}
        </span>
        {parrotMicId && parrotMicId !== outputDeviceId && (
          <Button size="sm" variant="primary" onClick={() => onUse(parrotMicId)}>
            Use it
          </Button>
        )}
        {updateAvailable && (
          <Button size="sm" onClick={onInstall} disabled={busy}>
            {busy ? 'Updating…' : `Update to ${bundledVersion}`}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onUninstall} disabled={busy}>
          Uninstall
        </Button>
      </div>
      {!parrotMicId && (
        <p className="text-[13px] text-neutral-400">
          Starting… If it doesn&apos;t appear in a few seconds, restart your Mac.
        </p>
      )}
    </div>
  )
}

function SystemMicOption({
  settings,
  systemMic,
  outputIsParrot,
  onChange
}: {
  settings: Settings
  systemMic: SystemMicStatus | null
  outputIsParrot: boolean
  onChange: (patch: Partial<Settings>) => void
}): React.JSX.Element {
  let note: React.ReactNode
  if (!settings.useAsSystemMic) {
    note = 'Off: choose Parrot Microphone in each call app yourself.'
  } else if (!outputIsParrot) {
    note = 'Waiting: set the output above to Parrot Microphone.'
  } else if (!settings.micEnabled) {
    note = 'Waiting: turn on “Mix my microphone” below, so people can still hear you.'
  } else if (systemMic?.active) {
    note = (
      <>
        <span className="text-emerald-300">On.</span> Apps set to the default microphone hear Parrot
        {systemMic.realInput ? ` and your ${systemMic.realInput.name}` : ''}, until Parrot quits.
      </>
    )
  } else {
    note = 'Switching…'
  }
  return (
    <div className="space-y-1.5">
      <Toggle
        label="Use as my Mac's default microphone"
        checked={settings.useAsSystemMic}
        onChange={(useAsSystemMic) => onChange({ useAsSystemMic })}
      />
      <p className="text-[13px] text-neutral-400">{note}</p>
    </div>
  )
}

function Updates(): React.JSX.Element {
  const update = useUpdateState()
  const message = {
    unsupported: 'Automatic updates are available in release builds.',
    checking: 'Checking for updates…',
    'up-to-date': 'Parrot is up to date.',
    downloading: `Downloading ${'version' in update && update.version ? update.version : 'update'}… ${'percent' in update ? update.percent : 0}%`,
    ready: `Version ${'version' in update ? update.version : ''} is ready to install.`,
    error: `Couldn't check for updates: ${'message' in update ? update.message : ''}`
  }[update.status]
  return (
    <div className="space-y-3">
      <p className="text-sm text-neutral-400">
        Version {window.api.appVersion}. {message}
      </p>
      {update.status === 'ready' ? (
        <Button variant="primary" onClick={() => window.api.installUpdate()}>
          Restart to update
        </Button>
      ) : (
        update.status !== 'unsupported' && (
          <Button
            onClick={() => window.api.checkForUpdates()}
            disabled={update.status === 'checking' || update.status === 'downloading'}
          >
            Check for updates
          </Button>
        )
      )}
    </div>
  )
}

function OpenAtLogin(): React.JSX.Element {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  useEffect(() => {
    window.api.getOpenAtLogin().then(setEnabled)
  }, [])
  return (
    <Toggle
      label="Open Parrot when I log in"
      checked={!!enabled}
      onChange={async (value) => setEnabled(await window.api.setOpenAtLogin(value))}
    />
  )
}

/** Windows/Linux setup help; macOS uses the bundled Parrot Microphone driver instead. */
function CableHelp(): React.JSX.Element {
  if (platform === 'win32') {
    return (
      <>
        Install{' '}
        <a className={link} href="https://vb-audio.com/Cable/" target="_blank" rel="noreferrer">
          VB-CABLE
        </a>{' '}
        (free), restart Parrot and pick “CABLE Input” here.
      </>
    )
  }
  return (
    <>
      Create a virtual sink, e.g.{' '}
      <code className="text-neutral-300">pactl load-module module-null-sink sink_name=parrot</code>,
      then pick it here and use its monitor as your microphone.
    </>
  )
}

interface AudioProps {
  settings: Settings
  status: EngineStatus
  systemMic: SystemMicStatus | null
  driver: DriverStatus | null
  driverBusy: boolean
  onInstallDriver: () => void
  onUninstallDriver: () => void
  /** Resolves to an error message, or null on success. */
  onChange: (patch: Partial<Settings>) => Promise<string | null>
}

/** Where sounds go: Parrot Microphone (or a virtual cable), your mic, and what you hear. */
export function AudioSettings({
  settings,
  status,
  systemMic,
  driver,
  driverBusy,
  onInstallDriver,
  onUninstallDriver,
  onChange
}: AudioProps): React.JSX.Element {
  const { outputs, inputs } = useDevices()
  // macOS ships its own driver; other platforms need a third-party virtual cable.
  const hasDriver = platform === 'darwin'
  const cableName = platform === 'win32' ? 'CABLE Output' : 'the virtual device'
  const hasVirtual = outputs.some((d) => d.virtual)
  const parrotMicId = outputs.find((d) => isParrotMic(d.label))?.id ?? null

  return (
    <div className="space-y-6">
      <Section
        title="What others hear"
        description={
          hasDriver ? (
            <>
              Parrot plays into <strong>Parrot Microphone</strong>. Call apps hear whatever plays
              there.
            </>
          ) : (
            <>
              Send sounds to a virtual audio cable, then choose <strong>{cableName}</strong> as the
              microphone in your call app.
            </>
          )
        }
      >
        <Select
          value={settings.outputDeviceId}
          onChange={(outputDeviceId) => onChange({ outputDeviceId })}
          options={deviceOptions(outputs)}
        />
        {status.outputError && <Warning>{status.outputError}</Warning>}
        {hasDriver
          ? driver && (
              <DriverCard
                driver={driver}
                busy={driverBusy}
                parrotMicId={parrotMicId}
                outputDeviceId={settings.outputDeviceId}
                onInstall={onInstallDriver}
                onUninstall={onUninstallDriver}
                onUse={(outputDeviceId) => onChange({ outputDeviceId, micEnabled: true })}
              />
            )
          : !hasVirtual && (
              <p className="text-[13px] text-neutral-400">
                No virtual cable found. <CableHelp />
              </p>
            )}
        {driver?.installedVersion && (
          <SystemMicOption
            settings={settings}
            systemMic={systemMic}
            outputIsParrot={!!parrotMicId && parrotMicId === settings.outputDeviceId}
            onChange={onChange}
          />
        )}
        <Slider
          label="Volume"
          value={settings.masterVolume}
          onChange={(masterVolume) => onChange({ masterVolume })}
        />
      </Section>

      <Section
        title="Your microphone"
        description="Mix your voice in, so people in the call still hear you."
      >
        <Toggle
          label="Mix my microphone into the output"
          checked={settings.micEnabled}
          onChange={(micEnabled) => onChange({ micEnabled })}
        />
        {settings.micEnabled && (
          <>
            <Select
              value={settings.micDeviceId}
              onChange={(micDeviceId) => onChange({ micDeviceId })}
              options={deviceOptions(
                inputs.filter((d) => !d.virtual),
                systemMic?.active && systemMic.realInput
                  ? `My usual microphone (${systemMic.realInput.name})`
                  : 'System default'
              )}
            />
            <Slider
              label="Mic volume"
              value={settings.micVolume}
              onChange={(micVolume) => onChange({ micVolume })}
            />
            {settings.outputDeviceId === 'default' && (
              <Warning>
                The output is your system default device, so you will hear your own voice. Pick
                Parrot Microphone above.
              </Warning>
            )}
            {status.micError && <Warning>{status.micError}</Warning>}
          </>
        )}
      </Section>

      <Section title="What you hear" description="Also play sounds on your headphones or speakers.">
        <Toggle
          label="Play sounds for me too"
          checked={settings.monitorEnabled}
          onChange={(monitorEnabled) => onChange({ monitorEnabled })}
        />
        {settings.monitorEnabled && (
          <>
            <Select
              value={settings.monitorDeviceId}
              onChange={(monitorDeviceId) => onChange({ monitorDeviceId })}
              options={deviceOptions(outputs.filter((d) => !d.virtual))}
            />
            <Slider
              label="Volume"
              value={settings.monitorVolume}
              onChange={(monitorVolume) => onChange({ monitorVolume })}
            />
            {settings.monitorDeviceId === settings.outputDeviceId && (
              <p className="text-[13px] text-neutral-500">
                Same device as the output, so sounds are played only once.
              </p>
            )}
            {status.monitorError && <Warning>{status.monitorError}</Warning>}
          </>
        )}
      </Section>

      <Section title="Tips">
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] text-neutral-400">
          <li>
            Turn off noise suppression in your call app. Otherwise it may filter your sounds out.
          </li>
          <li>Use headphones so your mic doesn’t pick up the sounds you hear again.</li>
        </ul>
      </Section>
    </div>
  )
}

/** On/off, startup, the Stop all hotkey, updates and about. */
export function GeneralSettings({
  settings,
  onChange
}: {
  settings: Settings
  onChange: (patch: Partial<Settings>) => Promise<string | null>
}): React.JSX.Element {
  const [hotkeyError, setHotkeyError] = useState<string | null>(null)
  return (
    <div className="space-y-6">
      {platform !== 'linux' && (
        <Section title="Startup">
          <OpenAtLogin />
        </Section>
      )}

      <Section
        title="Playback"
        description="Hold ⇧ while clicking a sound, or add ⇧ to its hotkey, to play it on top of the others."
      >
        <Toggle
          label="Play one sound at a time"
          checked={settings.oneAtATime}
          onChange={(oneAtATime) => onChange({ oneAtATime })}
        />
      </Section>

      <Section title="Stop all sounds" description="A global hotkey that stops everything playing.">
        <HotkeyInput
          value={settings.stopHotkey}
          onChange={async (stopHotkey) => setHotkeyError(await onChange({ stopHotkey }))}
        />
        {hotkeyError && <Warning>{hotkeyError}</Warning>}
      </Section>

      <Section title="Updates">
        <Updates />
      </Section>

      <Section title="About">
        <p className="text-[13px] text-neutral-400">
          Parrot {window.api.appVersion} is free and open source under the MIT License.{' '}
          <a
            className={link}
            href="https://github.com/RomanNabukhotnyi/parrot"
            target="_blank"
            rel="noreferrer"
          >
            Source code
          </a>{' '}
          ·{' '}
          <a
            className={link}
            href="https://parrot.nabukhotnyi.com"
            target="_blank"
            rel="noreferrer"
          >
            Website
          </a>
        </p>
      </Section>
    </div>
  )
}

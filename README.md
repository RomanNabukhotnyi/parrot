<p align="center">
  <img src="build/icon.png" width="128" height="128" alt="Parrot icon" />
</p>

<h1 align="center">Parrot</h1>

<p align="center">
  A menu bar soundboard for macOS. Play your own sounds in voice chats, calls and meetings —
  everyone hears them as if they came from your microphone.
</p>

## Features

- **Its own virtual microphone.** Parrot ships a small Core Audio driver, _Parrot Microphone_.
  No extra audio tools or virtual cables to set up.
- **Works in every app at once.** Parrot can make itself the system's default microphone while
  it runs and switch back to your real mic when it quits.
- **Your voice too.** Your real microphone is mixed in, so people still hear you.
- **Global shortcuts.** Give any sound a hotkey and play it from any app.
- **Lives in the menu bar.** Play sounds from a popover, drop audio files on the icon, or turn
  Parrot off with one switch.
- **Preview and trim.** Listen privately before playing, and trim sounds to the part you want
  (up to 10 seconds).
- **Automatic updates.**

Supported formats: MP3, WAV, OGG, Opus, FLAC, M4A, AAC and WebM.

## Install

Download the latest DMG from **[parrot.nabukhotnyi.com](https://parrot.nabukhotnyi.com)**, open it and drag Parrot to
Applications. Parrot needs a Mac with Apple Silicon and macOS 13 Ventura or later.

Then click **Install Parrot Microphone** in the app. macOS asks for your password once, because
the driver goes into `/Library/Audio/Plug-Ins/HAL`. You can remove it any time from **Settings →
Audio → Uninstall**. It is also removed automatically if you delete Parrot.app from Applications.

## How it works

```
 sounds ─┐
         ├─► Web Audio mix ─► Parrot Microphone (output side) ─┐
 real mic┘                                                     │ loopback
                                                               ▼
                       call / meeting app ◄─ Parrot Microphone (input side)
```

- **The driver** (`driver/`) is a Core Audio HAL plug-in built on
  [libASPL](https://github.com/gavv/libASPL). It exposes one device with an output and an input;
  whatever is played into the output comes out of the input through a lock-free ring buffer.
  The device only exists while Parrot is running, and it refuses to become the default _output_,
  so macOS never routes your system audio into it.
- **`parrot-audio`** (`driver/tools/parrot-audio.c`) is a tiny helper that reads and changes the
  system default input. Parrot uses it to switch to Parrot Microphone and to restore your real
  mic on quit, even after a crash.
- **The app** (`src/`) is Electron + React. The renderer mixes sounds and your mic with Web Audio
  and sends the result to Parrot Microphone with `setSinkId`.

### Privacy

Parrot has no accounts and no analytics. Your sounds and your voice stay on your Mac; the
library is in `~/Library/Application Support/Parrot`. The only network request Parrot makes is
the **update check**: it downloads `latest-mac.yml` from the release bucket every few hours.

## Development

Requirements: macOS, Xcode Command Line Tools (`xcode-select --install`), Node.js 24 and
[pnpm](https://pnpm.io) 10.

```bash
pnpm install
pnpm build:driver   # builds the driver and helper into driver/build, and runs the driver's tests
pnpm dev            # starts the app with hot reload
```

Before sending a change:

```bash
pnpm typecheck
pnpm lint
pnpm format
```

To build an unsigned app and DMG locally:

```bash
pnpm build:mac      # output in dist/
```

> When you run from the terminal inside VS Code, unset `ELECTRON_RUN_AS_NODE` if Electron starts
> as plain Node: `env -u ELECTRON_RUN_AS_NODE pnpm dev`.

### Project layout

| Path                 | What's there                                                       |
| -------------------- | ------------------------------------------------------------------ |
| `src/main/`          | Electron main process: windows, tray, library, driver, updates     |
| `src/preload/`       | The `window.api` bridge between main and renderer                  |
| `src/renderer/`      | React UI: the main window and the menu bar popover                 |
| `src/shared/`        | Types and helpers used by both sides                               |
| `driver/src/`        | The Core Audio driver                                              |
| `driver/tools/`      | The `parrot-audio` helper                                          |
| `driver/vendor/`     | Vendored libASPL (MIT)                                             |
| `build/`             | App icon sources (`icon.svg`, `tray.svg`) and signing entitlements |
| `website/`           | The landing page                                                   |
| `.github/workflows/` | CI, and the manual release workflow                                |

### Releases

Releases are built by the **Release** workflow, run by hand from the Actions tab. It runs CI,
refuses to publish a version that already exists, then signs, notarizes and uploads the DMG and
the update files to the release bucket. Bump `version` in `package.json` first.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). To report a
security problem, see [SECURITY.md](SECURITY.md).

## Credits

Built by Roman Nabukhotnyi, with help from [Claude Code](https://claude.com/claude-code).

## License

[MIT](LICENSE) © Roman Nabukhotnyi.

The driver is built on [libASPL](https://github.com/gavv/libASPL) by Victor Gaydov and
contributors, also MIT ([license](driver/vendor/libASPL/LICENSE)).

<p align="center">
  <img src="build/icon.png" width="128" height="128" alt="Parrot icon" />
</p>

<h1 align="center">Parrot</h1>

<p align="center">
  A menu bar soundboard for macOS. Play sounds in any call, and everyone hears them through
  your microphone.
</p>

## Features

- **Built-in microphone.** One click to install. No virtual cables.
- **Your voice too.** Talk and play sounds at the same time.
- **Global hotkeys.** Play any sound from any app.
- **Trim and preview.** Play just the best part. Only you hear previews.
- **Menu bar app.** Drop audio files on the icon to add them.
- **Automatic updates.**

Works with MP3, WAV, OGG, Opus, FLAC, M4A, AAC and WebM.

## Install

Needs a Mac with Apple Silicon and macOS 13 or later.

1. Download Parrot from **[parrot.nabukhotnyi.com](https://parrot.nabukhotnyi.com)** and drag
   it to Applications.
2. Open it and click **Set up**. macOS asks for your password once to add the microphone.
3. In your call app, keep the microphone on **Default**.

To uninstall, drag Parrot to the Trash. The microphone removes itself a couple of minutes later.

## How it works

```
 sounds ─┐
         ├─► mix ─► Parrot Microphone ─► call app
 your mic┘
```

- **The driver** (`driver/`) is a small Core Audio plug-in built on
  [libASPL](https://github.com/gavv/libASPL). Audio played into it comes out as a microphone.
  It only exists while Parrot runs.
- **`parrot-audio`** (`driver/tools/`) switches your Mac's default microphone to Parrot and back
  when Parrot quits, even after a crash.
- **The app** (`src/`) is Electron and React. It mixes your sounds and your mic and plays the
  result into the driver.

## Privacy

No accounts, no analytics. Your sounds and your voice stay on your Mac. The only thing Parrot
downloads is the update check, every few hours.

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

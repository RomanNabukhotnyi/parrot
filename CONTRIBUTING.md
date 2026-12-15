# Contributing to Parrot

Thanks for helping out! Bug reports, ideas and pull requests are all welcome.

## Reporting a bug

Open an issue with:

- your macOS version and Mac model (e.g. MacBook Air M2; Parrot needs Apple Silicon),
- the Parrot version (shown in Settings),
- what you did, what you expected and what happened,
- for audio problems: which app you were calling from, and which input and output devices were selected.

## Making a change

1. Set up the project as described in the [README](README.md#development).
2. For anything bigger than a small fix, open an issue first so we can agree on the approach.
3. Keep pull requests focused on one thing.
4. Before you push, run:

   ```bash
   pnpm typecheck
   pnpm lint
   pnpm format
   pnpm build:driver   # if you touched driver/
   ```

5. Test the flows your change touches in the real app (`pnpm dev`). For driver changes, install the driver
   from Settings and check that a call app hears Parrot Microphone.

CI runs these checks only before a release, not on pull requests, so please run them yourself.

## The driver

`driver/` runs inside `coreaudiod`, the system audio process, so a bug there affects every app on the Mac.
Changes to it need extra care:

- no allocation, locks or system calls on the real-time audio path,
- keep `driver/test/LoopbackBufferTest.cpp` passing and extend it when you change the ring buffer,
- bump `VERSION` in `driver/build.sh`, so installed copies are offered the update.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

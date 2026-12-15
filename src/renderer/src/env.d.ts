/// <reference types="vite/client" />

// Chromium supports routing an AudioContext to a specific output device.
interface AudioContext {
  setSinkId(sinkId: string): Promise<void>
}

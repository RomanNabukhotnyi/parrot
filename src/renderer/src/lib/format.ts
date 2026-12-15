export const formatSeconds = (seconds: number): string => `${seconds.toFixed(2)}s`

/** Short length for lists and tiles: "0.8s", "2.4s", "10s". */
export const formatLength = (seconds: number): string =>
  seconds >= 9.95 ? `${Math.round(seconds)}s` : `${Math.max(0, seconds).toFixed(1)}s`

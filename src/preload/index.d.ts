import type { ParrotApi } from '../shared/types'

declare global {
  interface Window {
    api: ParrotApi
  }
}

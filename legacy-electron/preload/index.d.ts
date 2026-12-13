import type { ClaudemineApi } from '../shared/ipc'

declare global {
  interface Window {
    claudemine: ClaudemineApi
  }
}

export {}

import type { GitDesktopAPI } from '@shared/ipc'

declare global {
  interface Window {
    gitDesktop: GitDesktopAPI
  }
}

export {}

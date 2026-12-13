import { create } from 'zustand'
import { useEffect } from 'react'
import type { Account, AppSettings, Instance, InstallProgress } from '@shared/types'
import type { AppInfo, LaunchStateEvent } from '@shared/ipc'

interface AppState {
  ready: boolean
  appInfo: AppInfo | null
  settings: AppSettings | null
  accounts: Account[]
  defaultAccount: Account | null
  instances: Instance[]
  installs: Record<string, InstallProgress>
  launchStates: Record<string, LaunchStateEvent>
  loadAll(): Promise<void>
  refreshInstances(): Promise<void>
  setAccounts(list: Account[]): void
  setSettings(s: AppSettings): void
  setDefaultAccount(a: Account | null): void
  upsertInstall(p: InstallProgress): void
  setLaunchState(s: LaunchStateEvent): void
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  appInfo: null,
  settings: null,
  accounts: [],
  defaultAccount: null,
  instances: [],
  installs: {},
  launchStates: {},

  async loadAll() {
    const [appInfo, settings, accounts, defaultAccount, instances] = await Promise.all([
      window.claudemine.app.info(),
      window.claudemine.settings.get(),
      window.claudemine.accounts.list(),
      window.claudemine.accounts.getDefault(),
      window.claudemine.instances.list()
    ])
    set({ appInfo, settings, accounts, defaultAccount, instances, ready: true })
  },

  async refreshInstances() {
    const instances = await window.claudemine.instances.list()
    set({ instances })
  },

  setAccounts(list) {
    set({ accounts: list })
  },
  setSettings(s) {
    set({ settings: s })
  },
  setDefaultAccount(a) {
    set({ defaultAccount: a })
  },
  upsertInstall(p) {
    set({ installs: { ...get().installs, [p.taskId]: p } })
  },
  setLaunchState(s) {
    set({ launchStates: { ...get().launchStates, [s.instanceId]: s } })
  }
}))

/** Wire main-process push events into the store once. */
export function useAppEvents(): void {
  useEffect(() => {
    const store = useApp.getState()
    void store.loadAll()

    const unsubs = [
      window.claudemine.on.installProgress((p) => useApp.getState().upsertInstall(p)),
      window.claudemine.on.launchState((s) => useApp.getState().setLaunchState(s)),
      window.claudemine.on.instancesChanged(() => void useApp.getState().refreshInstances()),
      window.claudemine.on.accountsChanged(async (list) => {
        useApp.getState().setAccounts(list)
        const def = await window.claudemine.accounts.getDefault()
        useApp.getState().setDefaultAccount(def)
      })
    ]
    return () => unsubs.forEach((u) => u())
  }, [])
}

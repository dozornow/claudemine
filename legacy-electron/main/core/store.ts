import fs from 'node:fs'
import path from 'node:path'
import { ensureDir, paths } from './paths'
import type { Account, AppSettings, Instance } from '../../shared/types'

/**
 * Tiny atomic JSON store. Writes go to a tmp file then rename, so a crash
 * mid-write never corrupts persisted state.
 */
export class JsonStore<T extends object> {
  private file: string
  private _data: T
  private writeTimer: NodeJS.Timeout | null = null

  constructor(file: string, defaults: T) {
    this.file = file
    this._data = defaults
    this.load()
  }

  private load(): void {
    try {
      if (fs.existsSync(this.file)) {
        const raw = fs.readFileSync(this.file, 'utf-8')
        this._data = { ...this._data, ...JSON.parse(raw) }
      }
    } catch (err) {
      // Corrupt file: keep defaults but back up the broken file for inspection.
      try {
        if (fs.existsSync(this.file)) {
          fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`)
        }
      } catch {
        /* ignore */
      }
      console.error(`[store] failed to load ${this.file}:`, err)
    }
  }

  get data(): T {
    return this._data
  }

  set(patch: Partial<T>): T {
    this._data = { ...this._data, ...patch }
    this.saveSoon()
    return this._data
  }

  replace(next: T): T {
    this._data = next
    this.saveSoon()
    return this._data
  }

  saveSoon(): void {
    if (this.writeTimer) clearTimeout(this.writeTimer)
    this.writeTimer = setTimeout(() => this.saveNow(), 150)
  }

  saveNow(): void {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer)
      this.writeTimer = null
    }
    try {
      ensureDir(path.dirname(this.file))
      const tmp = `${this.file}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(this._data, null, 2), 'utf-8')
      fs.renameSync(tmp, this.file)
    } catch (err) {
      console.error(`[store] failed to save ${this.file}:`, err)
    }
  }
}

export const DEFAULT_SETTINGS: AppSettings = {
  language: 'ru',
  theme: 'dark',
  accent: 'violet',
  installRoot: paths.defaultInstallRoot,
  defaultRamMb: 4096,
  maxConcurrentDownloads: 8,
  autoUpdate: true,
  checkModUpdates: true,
  notifications: {
    installFinished: true,
    modUpdates: true,
    installErrors: true,
    lanInvites: true
  },
  showSnapshots: false,
  closeToTray: true,
  maxDownloadThreads: 8
}

interface PersistedRoot {
  settings: AppSettings
  accounts: Account[]
  defaultAccountId: string | null
  instances: Instance[]
  seenChangelog: string
}

const rootPath = path.join(paths.configDir, 'claudemine.json')

export const store = new JsonStore<PersistedRoot>(rootPath, {
  settings: DEFAULT_SETTINGS,
  accounts: [],
  defaultAccountId: null,
  instances: [],
  seenChangelog: ''
})

export const getSettings = (): AppSettings => store.data.settings
export const setSettings = (patch: Partial<AppSettings>): AppSettings => {
  const next = { ...store.data.settings, ...patch }
  store.set({ settings: next })
  return next
}

import { app } from 'electron'
import { store } from '../core/store'
import type { LauncherUpdateState, UpdateInfo } from '../../shared/types'

/**
 * Predefined, real changelog for CLAUDEMINE. Kept in the app so the
 * "What's new" view works offline.
 */
export const CHANGELOG: UpdateInfo[] = [
  {
    version: '0.1.0',
    date: '2026-12-12',
    channel: 'stable',
    notes:
      'Первый релиз CLAUDEMINE.\n' +
      '• Dashboard, установка Minecraft (Vanilla/Fabric/Quilt/Forge/NeoForge)\n' +
      '• Manager модов через Modrinth с проверкой зависимостей\n' +
      '• Три готовых сборки: Графика, Максимальный FPS, Нормальная игра\n' +
      '• LAN-комнаты: обнаружение миров, TCP-туннель, UPnP, relay-фолбэк\n' +
      '• PC Optimizer: анализ системы, подбор RAM/JVM/графики\n' +
      '• Профили, логи, скриншоты, настройки, уведомления'
  }
]

const CHANNELS = 'https://example.invalid/claudemine/versions.json'

export const updaterService = {
  currentVersion(): string {
    return app.getVersion()
  },

  changelog(): UpdateInfo[] {
    return CHANGELOG
  },

  seen(): string {
    return store.data.seenChangelog
  },

  markSeen(version: string): void {
    store.set({ seenChangelog: version })
  },

  /**
   * Checks a release feed when one is configured. Without a configured feed
   * the launcher honestly reports that it is up to date (no fake updates).
   */
  async check(feedUrl?: string): Promise<LauncherUpdateState> {
    const currentVersion = app.getVersion()
    const url = feedUrl && feedUrl.trim().length ? feedUrl : CHANNELS
    try {
      if (!url || url.includes('example.invalid')) {
        return { status: 'current', currentVersion, message: 'Автообновление не настроено (локальная сборка).' }
      }
      const res = await fetch(url, { headers: { 'User-Agent': 'CLAUDEMINE' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as { latest: string; releases: UpdateInfo[] }
      const latest = data.latest
      const info = data.releases?.find((r) => r.version === latest) ?? data.releases?.[0]
      if (latest && latest !== currentVersion) {
        return { status: 'available', info, currentVersion }
      }
      return { status: 'current', currentVersion, info }
    } catch (err) {
      return {
        status: 'error',
        currentVersion,
        message: err instanceof Error ? err.message : String(err)
      }
    }
  }
}

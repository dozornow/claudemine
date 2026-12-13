import fsp from 'node:fs/promises'
import path from 'node:path'
import { shell } from 'electron'
import { getInstance, listInstances } from './instances'
import type { Screenshot } from '../../shared/types'

export const screenshotsService = {
  async list(instanceId?: string): Promise<Screenshot[]> {
    const result: Screenshot[] = []
    const instances = instanceId ? [getInstance(instanceId)].filter(Boolean) : listInstances()
    for (const inst of instances) {
      if (!inst) continue
      const dir = path.join(inst.gameDir, 'screenshots')
      let entries: string[] = []
      try {
        entries = await fsp.readdir(dir)
      } catch {
        continue
      }
      for (const entry of entries) {
        if (!/\.(png|jpg|jpeg)$/i.test(entry)) continue
        const full = path.join(dir, entry)
        const st = await fsp.stat(full).catch(() => null)
        if (!st?.isFile()) continue
        result.push({
          name: entry,
          path: full,
          instanceId: inst.id,
          sizeBytes: st.size,
          modified: st.mtimeMs
        })
      }
    }
    return result.sort((a, b) => b.modified - a.modified)
  },

  async openFolder(instanceId?: string): Promise<void> {
    const inst = instanceId ? getInstance(instanceId) : listInstances()[0]
    if (!inst) throw new Error('Сборка не найдена')
    const dir = path.join(inst.gameDir, 'screenshots')
    await fsp.mkdir(dir, { recursive: true })
    await shell.openPath(dir)
  },

  async reveal(file: string): Promise<void> {
    shell.showItemInFolder(file)
  }
}

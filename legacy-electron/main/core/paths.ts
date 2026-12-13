import { app } from 'electron'
import path from 'node:path'
import fs from 'node:fs'

/** Central path resolution for CLAUDEMINE. */
export const paths = {
  get userData(): string {
    return app.getPath('userData')
  },
  get appData(): string {
    return app.getPath('appData')
  },
  get temp(): string {
    return app.getPath('temp')
  },
  /** Where global config/accounts/instances metadata lives. */
  get configDir(): string {
    return path.join(this.userData, 'config')
  },
  get cacheDir(): string {
    return path.join(this.userData, 'cache')
  },
  /** Shared Minecraft asset/library cache (content-addressed). */
  get sharedDir(): string {
    return path.join(this.userData, 'shared')
  },
  get logsDir(): string {
    return path.join(this.userData, 'logs')
  },
  get defaultInstallRoot(): string {
    return path.join(this.appData, '.claudemine')
  },
  get rendererIndex(): string {
    return path.join(__dirname, '../renderer/index.html')
  }
}

export function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function ensureAll(): void {
  for (const d of [paths.configDir, paths.cacheDir, paths.sharedDir, paths.logsDir]) {
    ensureDir(d)
  }
}

export function safeJoin(root: string, ...parts: string[]): string {
  const resolved = path.resolve(root, ...parts)
  const rel = path.relative(path.resolve(root), resolved)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Refusing to write outside of root: ${resolved}`)
  }
  return resolved
}

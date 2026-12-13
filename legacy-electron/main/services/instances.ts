import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { ensureDir, paths, safeJoin } from '../core/paths'
import { getSettings, store } from '../core/store'
import type { Instance, LoaderKind } from '../../shared/types'
import type { CreateInstanceInput } from '../../shared/ipc'

function slugify(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_\- ]+/g, '')
      .replace(/\s+/g, '-')
      .slice(0, 40) || `instance-${Date.now()}`
  )
}

function uniqueId(): string {
  return crypto.randomUUID()
}

export function listInstances(): Instance[] {
  return store.data.instances
}

function saveInstances(instances: Instance[]): void {
  store.set({ instances })
}

export function getInstance(id: string): Instance | undefined {
  return store.data.instances.find((i) => i.id === id)
}

export function createInstance(input: CreateInstanceInput): Instance {
  const settings = getSettings()
  const id = uniqueId()
  const root = input.gameDir?.trim() || settings.installRoot
  const folder = slugify(input.name)
  const gameDir = path.resolve(root, folder)
  ensureDir(gameDir)
  ensureDir(path.join(gameDir, 'mods'))
  ensureDir(path.join(gameDir, 'saves'))
  ensureDir(path.join(gameDir, 'screenshots'))

  const instance: Instance = {
    id,
    name: input.name.trim() || 'Новая сборка',
    mcVersion: input.mcVersion,
    loader: input.loader,
    loaderVersion: input.loaderVersion,
    gameDir,
    javaPath: input.javaPath,
    ramMb: input.ramMb,
    jvmArgs: input.jvmArgs ?? '',
    mods: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    installed: false,
    launchCount: 0,
    totalPlaytimeMs: 0
  }
  saveInstances([...store.data.instances, instance])
  return instance
}

export function updateInstance(id: string, patch: Partial<Instance>): Instance {
  const instances = store.data.instances.map((i) =>
    i.id === id ? { ...i, ...patch, id: i.id, updatedAt: Date.now() } : i
  )
  const updated = instances.find((i) => i.id === id)
  if (!updated) throw new Error('Сборка не найдена')
  saveInstances(instances)
  return updated
}

export async function removeInstance(id: string, deleteFiles: boolean): Promise<void> {
  const inst = getInstance(id)
  if (!inst) return
  if (deleteFiles) {
    // Only delete if the directory is inside our managed install root for safety.
    const settings = getSettings()
    const root = path.resolve(settings.installRoot)
    const dir = path.resolve(inst.gameDir)
    if (dir.startsWith(root) && dir !== root) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }
  saveInstances(store.data.instances.filter((i) => i.id !== id))
}

export async function duplicateInstance(id: string, name?: string): Promise<Instance> {
  const src = getInstance(id)
  if (!src) throw new Error('Сборка не найдена')
  const newName = name ?? `${src.name} (копия)`
  const newId = uniqueId()
  const parent = path.dirname(src.gameDir)
  const gameDir = path.join(parent, slugify(newName))
  await fsp.cp(src.gameDir, gameDir, { recursive: true, force: true }).catch(async () => {
    ensureDir(gameDir)
  })
  const copy: Instance = {
    ...src,
    id: newId,
    name: newName,
    gameDir,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    launchCount: 0,
    totalPlaytimeMs: 0,
    lastLaunched: undefined
  }
  saveInstances([...store.data.instances, copy])
  return copy
}

export function renameInstance(id: string, name: string): Instance {
  return updateInstance(id, { name: name.trim() || 'Сборка' })
}

export interface ExportBundle {
  claudemine: string
  exportedAt: number
  instance: Pick<
    Instance,
    'name' | 'mcVersion' | 'loader' | 'loaderVersion' | 'ramMb' | 'jvmArgs' | 'graphicsProfile' | 'mods'
  >
}

export async function exportInstance(id: string, dest: string): Promise<string> {
  const inst = getInstance(id)
  if (!inst) throw new Error('Сборка не найдена')
  const bundle: ExportBundle = {
    claudemine: '1',
    exportedAt: Date.now(),
    instance: {
      name: inst.name,
      mcVersion: inst.mcVersion,
      loader: inst.loader,
      loaderVersion: inst.loaderVersion,
      ramMb: inst.ramMb,
      jvmArgs: inst.jvmArgs,
      graphicsProfile: inst.graphicsProfile,
      mods: inst.mods.map((m) => ({ ...m }))
    }
  }
  await fsp.writeFile(dest, JSON.stringify(bundle, null, 2), 'utf-8')
  return dest
}

export async function importInstance(src: string): Promise<Instance> {
  const raw = JSON.parse(await fsp.readFile(src, 'utf-8')) as ExportBundle
  if (!raw?.instance?.mcVersion) throw new Error('Файл сборки повреждён или не является экспортом CLAUDEMINE')
  const settings = getSettings()
  const created = createInstance({
    name: raw.instance.name,
    mcVersion: raw.instance.mcVersion,
    loader: raw.instance.loader as LoaderKind,
    loaderVersion: raw.instance.loaderVersion,
    gameDir: settings.installRoot,
    ramMb: raw.instance.ramMb,
    jvmArgs: raw.instance.jvmArgs
  })
  return updateInstance(created.id, {
    mods: raw.instance.mods ?? [],
    graphicsProfile: raw.instance.graphicsProfile
  })
}

export function modsDir(instance: Instance): string {
  const dir = safeJoin(instance.gameDir, 'mods')
  ensureDir(dir)
  return dir
}

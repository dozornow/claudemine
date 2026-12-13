import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { DownloadSession, sha1File } from '../core/downloader'
import { modsDir, getInstance, updateInstance } from './instances'
import type {
  Instance,
  InstalledMod,
  LoaderKind,
  ModConflict,
  ModVersion,
  SearchHit
} from '../../shared/types'
import type { ModSearchQuery } from '../../shared/ipc'

const API = 'https://api.modrinth.com/v2'
const UA = 'CLAUDEMINE/0.1.0 (personal Minecraft launcher; +https://modrinth.com)'

const loaderFacet = (l: LoaderKind): string | null => {
  switch (l) {
    case 'fabric':
      return 'fabric'
    case 'quilt':
      return 'quilt'
    case 'forge':
      return 'forge'
    case 'neoforge':
      return 'neoforge'
    default:
      return null
  }
}

async function mrFetch<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } })
  if (!res.ok) throw new Error(`Modrinth HTTP ${res.status}`)
  return (await res.json()) as T
}

interface MrSearchResponse {
  hits: {
    project_id: string
    slug: string
    title: string
    description: string
    icon_url?: string
    downloads: number
    categories: string[]
    versions: string[]
    loaders: string[]
    author?: string
    date_modified?: string
  }[]
  total_hits: number
}

interface MrVersion {
  id: string
  project_id: string
  name: string
  version_number: string
  game_versions: string[]
  loaders: string[]
  downloads: number
  date_published: string
  files: {
    url: string
    filename: string
    size: number
    primary: boolean
    hashes: { sha1?: string; sha512?: string }
  }[]
  dependencies: { project_id: string | null; version_id: string | null; dependency_type: string }[]
}

interface MrProject {
  id: string
  slug: string
  title: string
  description: string
  icon_url?: string
  downloads: number
  categories: string[]
  loaders: string[]
  game_versions: string[]
  team?: string
}

export const modrinthService = {
  async search(q: ModSearchQuery): Promise<SearchHit[]> {
    const facets: string[][] = [['project_type:mod']]
    if (q.loader) {
      const lf = loaderFacet(q.loader)
      if (lf) facets.push([`categories:${lf}`])
    }
    if (q.mcVersion) facets.push([`versions:${q.mcVersion}`])
    if (q.categories?.length) {
      facets.push(q.categories.map((c) => `categories:${c}`))
    }
    const params = new URLSearchParams({
      query: q.query || '',
      limit: String(q.limit ?? 20),
      offset: String(q.offset ?? 0),
      index: q.sort ?? 'relevance',
      facets: JSON.stringify(facets)
    })
    const data = await mrFetch<MrSearchResponse>(`${API}/search?${params}`)
    return data.hits.map((h) => ({
      id: h.project_id,
      source: 'modrinth' as const,
      name: h.title,
      slug: h.slug,
      description: h.description,
      iconUrl: h.icon_url,
      downloads: h.downloads,
      categories: h.categories,
      loaders: h.loaders,
      gameVersions: h.versions,
      author: h.author,
      updated: h.date_modified
    }))
  },

  async getVersions(projectId: string, mcVersion: string, loader: LoaderKind): Promise<ModVersion[]> {
    const params = new URLSearchParams()
    const lf = loaderFacet(loader)
    if (lf) params.set('loaders', JSON.stringify([lf]))
    if (mcVersion) params.set('game_versions', JSON.stringify([mcVersion]))
    const versions = await mrFetch<MrVersion[]>(`${API}/project/${projectId}/version?${params}`)
    return versions.map(mapVersion)
  },

  async getAllVersions(projectId: string): Promise<ModVersion[]> {
    const versions = await mrFetch<MrVersion[]>(`${API}/project/${projectId}/version`)
    return versions.map(mapVersion)
  },

  async getProject(projectId: string): Promise<MrProject> {
    return mrFetch<MrProject>(`${API}/project/${projectId}`)
  },

  async getVersionById(versionId: string): Promise<ModVersion> {
    const v = await mrFetch<MrVersion>(`${API}/version/${versionId}`)
    return mapVersion(v)
  },

  /**
   * Install a mod (and its required dependencies) into an instance's mods folder.
   * Returns the list of installed project names.
   */
  async install(
    instanceId: string,
    projectId: string,
    versionId?: string
  ): Promise<string[]> {
    const instance = getInstance(instanceId)
    if (!instance) throw new Error('Сборка не найдена')
    const installed: string[] = []
    const visited = new Set<string>()

    const installRecursive = async (proj: string, verId?: string): Promise<void> => {
      if (visited.has(proj)) return
      visited.add(proj)
      const version = verId
        ? await this.getVersionById(verId)
        : (await this.getVersions(proj, instance.mcVersion, instance.loader))[0]
      if (!version) {
        throw new Error(`Для проекта ${proj} нет версии, совместимой с ${instance.mcVersion} / ${instance.loader}`)
      }
      // required dependencies first
      for (const dep of version.dependencies.filter((d) => d.dependencyType === 'required' && d.projectId)) {
        await installRecursive(dep.projectId!, dep.versionId ?? undefined)
      }
      const file = version.files.find((f) => f.primary) ?? version.files[0]
      if (!file) throw new Error(`У версии ${version.versionNumber} нет файлов`)

      const project = await this.getProject(proj).catch(() => null)
      await installFile(instance, {
        name: project?.title ?? version.name,
        fileName: file.fileName,
        url: file.url,
        size: file.size,
        sha1: file.hashes?.sha1,
        source: 'modrinth',
        projectId: proj,
        versionId: version.id,
        versionNumber: version.versionNumber,
        iconUrl: project?.icon_url,
        dependencies: version.dependencies.filter((d) => d.dependencyType === 'required').map((d) => d.projectId ?? '')
      })
      installed.push(project?.title ?? file.fileName)
    }

    await installRecursive(projectId, versionId)
    return installed
  },

  async uninstall(instanceId: string, modId: string): Promise<void> {
    const instance = getInstance(instanceId)
    if (!instance) throw new Error('Сборка не найдена')
    const mod = instance.mods.find((m) => m.id === modId)
    if (!mod) return
    const file = path.join(modsDir(instance), mod.fileName)
    await fsp.rm(file, { force: true })
    await fsp.rm(`${file}.disabled`, { force: true })
    updateInstance(instanceId, { mods: instance.mods.filter((m) => m.id !== modId) })
  },

  async toggle(instanceId: string, modId: string, enabled: boolean): Promise<void> {
    const instance = getInstance(instanceId)
    if (!instance) throw new Error('Сборка не найдена')
    const mod = instance.mods.find((m) => m.id === modId)
    if (!mod) return
    const dir = modsDir(instance)
    const active = path.join(dir, mod.fileName)
    const disabled = path.join(dir, `${mod.fileName}.disabled`)
    try {
      if (enabled && fs.existsSync(disabled)) await fsp.rename(disabled, active)
      else if (!enabled && fs.existsSync(active)) await fsp.rename(active, disabled)
    } catch (err) {
      throw new Error(`Не удалось переключить мод: ${String(err)}`)
    }
    updateInstance(instanceId, {
      mods: instance.mods.map((m) => (m.id === modId ? { ...m, enabled } : m))
    })
  },

  /** Detect duplicate mods and missing required dependencies. */
  async conflicts(instanceId: string): Promise<ModConflict[]> {
    const instance = getInstance(instanceId)
    if (!instance) throw new Error('Сборка не найдена')
    const conflicts: ModConflict[] = []

    // duplicates by project
    const byProject = new Map<string, InstalledMod[]>()
    for (const m of instance.mods) {
      if (!m.projectId) continue
      const arr = byProject.get(m.projectId) ?? []
      arr.push(m)
      byProject.set(m.projectId, arr)
    }
    for (const [proj, mods] of byProject) {
      if (mods.length > 1) {
        conflicts.push({
          kind: 'duplicate',
          mods: mods.map((m) => m.name),
          message: `Мод «${mods[0].name}» установлен ${mods.length} раза.`,
          suggestion: `Удалите дубликаты, оставив одну версию.`
        })
      }
    }

    // missing dependencies
    const installedProjects = new Set(instance.mods.map((m) => m.projectId).filter(Boolean) as string[])
    for (const mod of instance.mods) {
      if (!mod.dependencies?.length) continue
      for (const dep of mod.dependencies) {
        if (!dep) continue
        if (!installedProjects.has(dep)) {
          const proj = await this.getProject(dep).catch(() => null)
          conflicts.push({
            kind: 'missing_dependency',
            mods: [mod.name],
            message: `Мод «${mod.name}» требует зависимость${proj ? ` «${proj.title}»` : ` (${dep})`}, которая не установлена.`,
            suggestion: 'Установите отсутствующую зависимость.'
          })
        }
      }
    }
    return conflicts
  }
}

async function installFile(
  instance: Instance,
  file: {
    name: string
    fileName: string
    url: string
    size: number
    sha1?: string
    source: 'modrinth' | 'curseforge' | 'manual'
    projectId: string
    versionId: string
    versionNumber: string
    iconUrl?: string
    dependencies?: string[]
  }
): Promise<void> {
  const dir = modsDir(instance)
  const dest = path.join(dir, file.fileName)
  if (!fs.existsSync(dest) || (file.sha1 && (await sha1File(dest).catch(() => '')) !== file.sha1)) {
    const session = new DownloadSession([{ url: file.url, dest, sha1: file.sha1, size: file.size }], {
      concurrency: 1
    })
    await session.run()
  }
  const current = getInstance(instance.id) ?? instance
  const id = `${file.source}:${file.projectId}`
  const mod: InstalledMod = {
    id,
    name: file.name,
    fileName: file.fileName,
    versionId: file.versionId,
    versionNumber: file.versionNumber,
    source: file.source,
    projectId: file.projectId,
    iconUrl: file.iconUrl,
    enabled: true,
    sizeBytes: file.size,
    installedAt: Date.now(),
    dependencies: file.dependencies
  }
  const mods = current.mods.filter((m) => m.id !== id).concat(mod)
  updateInstance(instance.id, { mods })
}

function mapVersion(v: MrVersion): ModVersion {
  return {
    id: v.id,
    name: v.name,
    versionNumber: v.version_number,
    gameVersions: v.game_versions,
    loaders: v.loaders,
    downloads: v.downloads,
    datePublished: v.date_published,
    files: v.files.map((f) => ({
      url: f.url,
      fileName: f.filename,
      size: f.size,
      primary: f.primary,
      hashes: f.hashes
    })),
    dependencies: v.dependencies.map((d) => ({
      projectId: d.project_id ?? '',
      versionId: d.version_id ?? undefined,
      dependencyType: d.dependency_type as any
    }))
  }
}

/** Scan the mods folder for manually added jars not tracked in metadata. */
export async function scanManualMods(instance: Instance): Promise<InstalledMod[]> {
  const dir = modsDir(instance)
  const entries = await fsp.readdir(dir).catch(() => [] as string[])
  const manual: InstalledMod[] = []
  for (const entry of entries) {
    const enabled = entry.endsWith('.jar')
    const disabled = entry.endsWith('.jar.disabled')
    if (!enabled && !disabled) continue
    const fileName = entry.replace(/\.disabled$/, '')
    if (instance.mods.some((m) => m.fileName === fileName)) continue
    const full = path.join(dir, entry)
    const st = await fsp.stat(full).catch(() => null)
    manual.push({
      id: `manual:${crypto.createHash('md5').update(fileName).digest('hex').slice(0, 10)}`,
      name: fileName.replace(/\.jar$/, ''),
      fileName,
      versionId: '',
      versionNumber: 'вручную',
      source: 'manual',
      enabled,
      sizeBytes: st?.size,
      installedAt: st?.mtimeMs ?? Date.now()
    })
  }
  return manual
}

import fs from 'node:fs'
import path from 'node:path'
import { ensureDir, paths } from '../core/paths'
import type { LoaderKind, LoaderVersionInfo, McVersion } from '../../shared/types'

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const RESOURCES_BASE = 'https://resources.download.minecraft.net'
const LIBRARIES_BASE = 'https://libraries.minecraft.net'

export interface LibraryDownload {
  url?: string
  sha1?: string
  size?: number
  path?: string
}

export interface Library {
  name: string
  downloads?: { artifact?: LibraryDownload; classifiers?: Record<string, LibraryDownload> }
  natives?: Record<string, string>
  extract?: { exclude?: string[] }
  rules?: Rule[]
  url?: string
  clientreq?: boolean
  serverreq?: boolean
}

export interface Rule {
  action: 'allow' | 'disallow'
  os?: { name?: string; version?: string; arch?: string }
  features?: Record<string, boolean>
}

export interface AssetIndex {
  id: string
  sha1: string
  size: number
  totalSize?: number
  url: string
}

export interface VersionJson {
  id: string
  inheritsFrom?: string
  type?: string
  mainClass?: string
  minecraftArguments?: string
  arguments?: { game?: (string | ArgumentObject)[]; jvm?: (string | ArgumentObject)[] }
  libraries?: Library[]
  assetIndex?: AssetIndex
  assets?: string
  downloads?: {
    client?: { url: string; sha1: string; size: number }
    server?: { url: string; sha1: string; size: number }
  }
  javaVersion?: { component: string; majorVersion: number }
  complianceLevel?: number
  releaseTime?: string
  time?: string
  logging?: any
  type_?: string
}

export interface ArgumentObject {
  rules: Rule[]
  value: string | string[]
}

interface Manifest {
  latest: { release: string; snapshot: string }
  versions: {
    id: string
    type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha'
    url: string
    time: string
    releaseTime: string
    sha1: string
    complianceLevel: number
  }[]
}

export interface ResolvedVersion {
  id: string
  mainClass: string
  arguments: { game: (string | ArgumentObject)[]; jvm: (string | ArgumentObject)[] }
  libraries: Library[]
  assetIndex: AssetIndex
  assetsId: string
  clientDownload: { url: string; sha1: string; size: number } | null
  javaMajor: number
  logging: any
  releaseTime?: string
}

const versionCache = new Map<string, VersionJson>()
let manifestCache: { at: number; data: Manifest } | null = null

export async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': 'CLAUDEMINE/0.1 (personal launcher)' } })
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${url}`)
  return (await res.json()) as T
}

export async function getManifest(force = false): Promise<Manifest> {
  if (!force && manifestCache && Date.now() - manifestCache.at < 10 * 60 * 1000) {
    return manifestCache.data
  }
  const data = await fetchJson<Manifest>(MANIFEST_URL)
  manifestCache = { at: Date.now(), data }
  return data
}

export async function listVersions(includeSnapshots = true): Promise<McVersion[]> {
  const manifest = await getManifest()
  return manifest.versions
    .filter((v) => includeSnapshots || v.type === 'release')
    .map((v) => ({ id: v.id, type: v.type, releaseTime: v.releaseTime, url: v.url }))
}

export async function getVersionJson(id: string, force = false): Promise<VersionJson> {
  if (!force && versionCache.has(id)) return versionCache.get(id)!
  const manifest = await getManifest()
  const entry = manifest.versions.find((v) => v.id === id)
  if (!entry) throw new Error(`Версия ${id} не найдена`)
  const json = await fetchJson<VersionJson>(entry.url)
  versionCache.set(id, json)
  return json
}

/** Read a locally installed (loader) version json, e.g. from the game dir. */
function readLocalVersionJson(gameDir: string, id: string): VersionJson | null {
  const file = path.join(gameDir, 'versions', id, `${id}.json`)
  if (fs.existsSync(file)) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf-8')) as VersionJson
    } catch {
      return null
    }
  }
  return null
}

function mergeVersions(parent: VersionJson, child: VersionJson): VersionJson {
  const libs = [...(child.libraries ?? [])]
  const seen = new Set(libs.map((l) => l.name.split('@')[0]))
  for (const l of parent.libraries ?? []) {
    if (!seen.has(l.name.split('@')[0])) libs.push(l)
  }
  return {
    ...parent,
    ...child,
    id: child.id ?? parent.id,
    mainClass: child.mainClass ?? parent.mainClass,
    libraries: libs,
    arguments: {
      game: [...(parent.arguments?.game ?? []), ...(child.arguments?.game ?? [])],
      jvm: [...(parent.arguments?.jvm ?? []), ...(child.arguments?.jvm ?? [])]
    },
    assetIndex: child.assetIndex ?? parent.assetIndex,
    assets: child.assets ?? parent.assets,
    downloads: child.downloads ?? parent.downloads,
    javaVersion: child.javaVersion ?? parent.javaVersion,
    minecraftArguments: child.minecraftArguments ?? parent.minecraftArguments
  }
}

/** Resolve a version with `inheritsFrom`, reading local loader profiles. */
export async function resolveVersion(
  id: string,
  gameDir?: string,
  depth = 0
): Promise<VersionJson> {
  if (depth > 6) throw new Error('Слишком глубокая цепочка наследования версий')
  let json: VersionJson | null = null
  if (gameDir) json = readLocalVersionJson(gameDir, id)
  if (!json) json = await getVersionJson(id)
  if (json.inheritsFrom) {
    const parent = await resolveVersion(json.inheritsFrom, gameDir, depth + 1)
    return mergeVersions(parent, json)
  }
  return json
}

export function ruleApplies(rules: Rule[] | undefined, features: Record<string, boolean> = {}): boolean {
  if (!rules || rules.length === 0) return true
  let allowed = false
  for (const rule of rules) {
    const os = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux'
    let matches = true
    if (rule.os?.name && rule.os.name !== os) matches = false
    if (rule.os?.arch && rule.os.arch !== process.arch && !rule.os.arch.startsWith(process.arch)) {
      // allow amd64/arm64 comparison
      if (!(rule.os.arch === 'x86' && process.arch === 'ia32')) matches = false
    }
    if (rule.features) {
      for (const [k, v] of Object.entries(rule.features)) {
        if ((features[k] ?? false) !== v) matches = false
      }
    }
    if (matches) allowed = rule.action === 'allow'
  }
  return allowed
}

export function libraryPathFromName(name: string): string {
  // group:artifact:version[:classifier][@ext]
  const [coordsRaw, ext] = name.split('@')
  const parts = coordsRaw.split(':')
  const [group, artifact, version, classifier] = parts
  const ext2 = ext || 'jar'
  const groupPath = group.replace(/\./g, '/')
  const file = `${artifact}-${version}${classifier ? '-' + classifier : ''}.${ext2}`
  return `${groupPath}/${artifact}/${version}/${file}`
}

/** Resolve a native classifier mapping like "natives-windows" -> "natives-windows". */
export function nativeClassifier(natives: Record<string, string> | undefined): string | undefined {
  if (!natives) return undefined
  const os = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux'
  return natives[os]?.replace('${arch}', process.arch === 'ia32' ? '32' : '64')
}

// ---------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------

export async function listLoaderVersions(kind: LoaderKind, mcVersion: string): Promise<LoaderVersionInfo[]> {
  switch (kind) {
    case 'vanilla':
      return []
    case 'fabric': {
      const data = await fetchJson<{ loader: { version: string; stable: boolean } }[]>(
        `https://meta.fabricmc.net/v2/versions/loader/${mcVersion}`
      )
      return data.map((d) => ({ version: d.loader.version, stable: d.loader.stable }))
    }
    case 'quilt': {
      const data = await fetchJson<{ loader: { version: string } }[]>(
        `https://meta.quiltmc.org/v3/versions/loader/${mcVersion}`
      )
      return data.map((d) => ({ version: d.loader.version, stable: true }))
    }
    case 'forge': {
      const xml = await fetchText('https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml')
      const versions = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1])
      const prefix = `${mcVersion}-`
      const filtered = versions.filter((v) => v.startsWith(prefix)).map((v) => v.slice(prefix.length))
      let recommended = ''
      try {
        const promos = await fetchJson<{ promos: Record<string, string> }>(
          'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
        )
        recommended = promos.promos[`${mcVersion}-recommended`] ?? promos.promos[`${mcVersion}-latest`] ?? ''
      } catch {
        /* ignore */
      }
      return filtered
        .reverse()
        .map((v) => ({ version: v, stable: recommended === '' ? true : v === recommended }))
    }
    case 'neoforge': {
      const data = await fetchJson<{ versions: string[] }>(
        'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge'
      )
      const mcShort = mcVersion.replace(/^1\./, '')
      const filtered = data.versions
        .filter((v) => {
          // NeoForge 1.20.2+ uses <mcMinor>.<mcPatch>.<build>
          const parts = v.split('.')
          if (parts.length < 3) return false
          const minor = parts[0]
          const patch = parts[1]
          const mcParts = mcShort.split('.')
          if (mcParts.length === 2) return minor === mcParts[0] && patch === mcParts[1]
          return minor === mcParts[0]
        })
        .reverse()
      return filtered.map((v, i) => ({ version: v, stable: i < Math.max(1, filtered.length * 0.3) }))
    }
    default:
      return []
  }
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${url}`)
  return res.text()
}

/** Fabric/Quilt: fetch a loader profile json and store it in the game dir. */
async function installFabricLike(
  kind: 'fabric' | 'quilt',
  mcVersion: string,
  loaderVersion: string,
  gameDir: string
): Promise<string> {
  const base =
    kind === 'fabric'
      ? `https://meta.fabricmc.net/v2/versions/loader/${mcVersion}/${loaderVersion}/profile/json`
      : `https://meta.quiltmc.org/v3/versions/loader/${mcVersion}/${loaderVersion}/profile/json`
  const profile = await fetchJson<VersionJson>(base)
  const id = profile.id
  const dir = ensureDir(path.join(gameDir, 'versions', id))
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(profile, null, 2), 'utf-8')
  return id
}

export interface ForgeInstallResult {
  versionId: string
}

/** Forge/NeoForge: run the official installer jar with --installClient. */
async function installForgeLike(
  kind: 'forge' | 'neoforge',
  mcVersion: string,
  loaderVersion: string,
  gameDir: string,
  javaExe: string,
  onLog: (line: string) => void
): Promise<ForgeInstallResult> {
  const { spawn } = await import('node:child_process')
  const cache = ensureDir(path.join(paths.cacheDir, 'installers'))
  const full = kind === 'forge' ? `${mcVersion}-${loaderVersion}` : loaderVersion
  const fileName = `${kind}-${full}-installer.jar`
  const dest = path.join(cache, fileName)
  const url =
    kind === 'forge'
      ? `https://maven.minecraftforge.net/net/minecraftforge/forge/${full}/forge-${full}-installer.jar`
      : `https://maven.neoforged.net/releases/net/neoforged/neoforge/${loaderVersion}/neoforge-${loaderVersion}-installer.jar`

  if (!fs.existsSync(dest)) {
    onLog(`Скачивание установщика ${kind}...`)
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Не удалось скачать установщик ${kind} (HTTP ${res.status})`)
    const buf = Buffer.from(await res.arrayBuffer())
    fs.writeFileSync(dest, buf)
  }

  const versionId = kind === 'forge' ? `${mcVersion}-forge-${loaderVersion}` : `neoforge-${loaderVersion}`
  onLog(`Запуск официального установщика ${kind}...`)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(javaExe, ['-jar', dest, '--installClient', gameDir], { cwd: gameDir })
    child.stdout.on('data', (d) => onLog(String(d).trim()))
    child.stderr.on('data', (d) => onLog(String(d).trim()))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Установщик ${kind} завершился с кодом ${code}`))
    })
  })

  // Discover the actual produced version id.
  const versionsDir = path.join(gameDir, 'versions')
  if (fs.existsSync(versionsDir)) {
    const candidates = fs
      .readdirSync(versionsDir)
      .filter((d) => (kind === 'forge' ? d.includes('forge') && d.includes(mcVersion) : d.includes('neoforge')))
    if (candidates.length) return { versionId: candidates[candidates.length - 1] }
  }
  return { versionId }
}

export const loaderService = {
  listLoaderVersions,
  installFabricLike,
  installForgeLike,
  resolveVersion,
  getVersionJson,
  ruleApplies,
  libraryPathFromName,
  RESOURCES_BASE,
  LIBRARIES_BASE
}

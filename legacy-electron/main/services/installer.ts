import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { ensureDir, paths, safeJoin } from '../core/paths'
import {
  DownloadSession,
  isSatisfied,
  sha1File,
  PausedError,
  CancelledError,
  type DownloadItem
} from '../core/downloader'
import {
  getVersionJson,
  libraryPathFromName,
  ruleApplies,
  loaderService,
  type Library,
  type VersionJson
} from './versions'
import type { FileIssue, InstallProgress, Instance, VerifyResult } from '../../shared/types'

const execFileAsync = promisify(execFile)

const MOJANG_RUNTIME_ALL =
  'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json'

export interface InstallControl {
  pause(): void
  resume(): Promise<void>
  cancel(): void
  isPaused(): boolean
}

export interface InstallCallbacks {
  onProgress(p: Omit<InstallProgress, 'taskId' | 'instanceId'>): void
  onLog(line: string): void
  control: InstallControl
}

function platformKey(): string {
  if (process.arch === 'arm64') return 'windows-arm64'
  return 'windows-x64'
}

async function extractZip(src: string, dest: string, exclude: string[] = []): Promise<void> {
  ensureDir(dest)
  const script = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead('${src.replace(/'/g, "''")}')
foreach ($entry in $zip.Entries) {
  if ($entry.FullName -eq '' -or $entry.Name -eq '') { continue }
  $skip = $false
  foreach ($ex in @(${exclude.map((e) => `'${e}'`).join(',')})) { if ($entry.FullName.StartsWith($ex)) { $skip = $true; break } }
  if ($skip) { continue }
  $target = Join-Path '${dest.replace(/'/g, "''")}' $entry.FullName
  $dir = Split-Path $target -Parent
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
}
$zip.Dispose()
`
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    timeout: 120000,
    windowsHide: true
  })
}

// ---------------------------------------------------------------------------
// File enumeration
// ---------------------------------------------------------------------------

interface Plan {
  items: DownloadItem[]
  natives: { jar: DownloadItem; excludes: string[]; dir: string }[]
  assetIndexDest: string
  clientJar?: DownloadItem
}

async function computeLibraryItems(
  libraries: Library[],
  gameDir: string
): Promise<{ items: DownloadItem[]; natives: Plan['natives'] }> {
  const items: DownloadItem[] = []
  const natives: Plan['natives'] = []
  for (const lib of libraries) {
    if (!ruleApplies(lib.rules)) continue
    const artifact = lib.downloads?.artifact
    if (artifact?.url) {
      const rel = artifact.path ?? libraryPathFromName(lib.name)
      items.push({
        url: artifact.url,
        dest: safeJoin(gameDir, 'libraries', ...rel.split('/')),
        sha1: artifact.sha1,
        size: artifact.size
      })
    } else if (lib.url) {
      const rel = libraryPathFromName(lib.name)
      items.push({
        url: `${lib.url.replace(/\/$/, '')}/${rel}`,
        dest: safeJoin(gameDir, 'libraries', ...rel.split('/'))
      })
    }
    // Natives
    const osName = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux'
    const classifierTpl = lib.natives?.[osName]
    if (classifierTpl) {
      const classifier = classifierTpl.replace('${arch}', process.arch === 'ia32' ? '32' : '64')
      const native = lib.downloads?.classifiers?.[classifier]
      if (native?.url) {
        const rel = native.path ?? libraryPathFromName(`${lib.name.split('@')[0]}:${classifier}`)
        const jarItem: DownloadItem = {
          url: native.url,
          dest: safeJoin(gameDir, 'libraries', ...rel.split('/')),
          sha1: native.sha1,
          size: native.size
        }
        items.push(jarItem)
        natives.push({
          jar: jarItem,
          excludes: lib.extract?.exclude ?? ['META-INF/'],
          dir: path.join(gameDir, 'natives')
        })
      }
    }
  }
  return { items, natives }
}

async function computeAssetItems(
  version: VersionJson,
  gameDir: string,
  addItem: (i: DownloadItem) => void
): Promise<string | null> {
  if (!version.assetIndex) return null
  const indexDest = safeJoin(gameDir, 'assets', 'indexes', `${version.assetIndex.id}.json`)
  addItem({
    url: version.assetIndex.url,
    dest: indexDest,
    sha1: version.assetIndex.sha1,
    size: version.assetIndex.size
  })
  return version.assetIndex.id
}

/** Build the full download plan for a resolved version. */
async function buildPlan(version: VersionJson, gameDir: string): Promise<Plan> {
  const items: DownloadItem[] = []
  const libs = await computeLibraryItems(version.libraries ?? [], gameDir)
  items.push(...libs.items)

  let clientJar: DownloadItem | undefined
  if (version.downloads?.client?.url) {
    clientJar = {
      url: version.downloads.client.url,
      dest: safeJoin(gameDir, 'versions', version.id, `${version.id}.jar`),
      sha1: version.downloads.client.sha1,
      size: version.downloads.client.size
    }
    items.push(clientJar)
  }

  const indexId = await computeAssetItems(version, gameDir, (i) => items.push(i))
  return {
    items,
    natives: libs.natives,
    assetIndexDest: indexId ? safeJoin(gameDir, 'assets', 'indexes', `${indexId}.json`) : '',
    clientJar
  }
}

/** After the asset index json is present, enumerate every asset object. */
async function assetObjectItems(indexDest: string, gameDir: string): Promise<DownloadItem[]> {
  if (!indexDest || !fs.existsSync(indexDest)) return []
  const index = JSON.parse(await fsp.readFile(indexDest, 'utf-8')) as {
    objects: Record<string, { hash: string; size: number }>
  }
  const items: DownloadItem[] = []
  const seen = new Set<string>()
  for (const obj of Object.values(index.objects)) {
    if (seen.has(obj.hash)) continue
    seen.add(obj.hash)
    const sub = obj.hash.slice(0, 2)
    items.push({
      url: `https://resources.download.minecraft.net/${sub}/${obj.hash}`,
      dest: safeJoin(gameDir, 'assets', 'objects', sub, obj.hash),
      sha1: obj.hash,
      size: obj.size
    })
  }
  return items
}

// ---------------------------------------------------------------------------
// Java runtime download (Mojang official runtime)
// ---------------------------------------------------------------------------

export async function downloadJavaRuntime(
  component: string,
  onLog: (l: string) => void
): Promise<string> {
  const plat = platformKey()
  const all = (await (await fetch(MOJANG_RUNTIME_ALL)).json()) as any
  const entry = all?.[plat]?.[component]?.[0]
  if (!entry) throw new Error(`Java-рантайм ${component} недоступен для ${plat}`)
  const manifestUrl = entry.manifest.url
  const manifest = (await (await fetch(manifestUrl)).json()) as any
  const destRoot = path.join(paths.userData, 'runtime', component)
  await fsp.rm(destRoot, { recursive: true, force: true })
  ensureDir(destRoot)

  const items: DownloadItem[] = []
  const execFiles: string[] = []
  for (const [rel, info] of Object.entries<any>(manifest.files)) {
    if (info.type !== 'file') continue
    const download = info.downloads?.raw
    if (!download?.url) continue
    const target = safeJoin(destRoot, ...rel.split('/'))
    items.push({ url: download.url, dest: target, sha1: download.sha1, size: download.size })
    if (info.executable) execFiles.push(target)
  }
  onLog(`Загрузка Java (${component}) — ${items.length} файлов...`)
  const session = new DownloadSession(items, { concurrency: 16 })
  await session.run()
  onLog('Java-рантайм установлен.')
  return path.join(destRoot, 'bin', 'java.exe')
}

// ---------------------------------------------------------------------------
// Main install pipeline
// ---------------------------------------------------------------------------

export interface InstallOptions {
  /** Provide a pre-resolved version, otherwise pkg resolves it. */
  version?: VersionJson
  onLog?: (line: string) => void
  onProgress: (p: Omit<InstallProgress, 'taskId' | 'instanceId'>) => void
  /** Called with a control object once the pipeline is ready. */
  registerControl?: (c: InstallControl) => void
}

interface InternalState {
  session: DownloadSession | null
  paused: boolean
  cancelled: boolean
}

/**
 * Install / repair a full Minecraft instance (base game + loader).
 * Downloads everything into the instance's own game directory.
 */
export async function installInstance(
  instance: Instance,
  opts: InstallOptions
): Promise<{ launchVersion: string; javaPath?: string }> {
  const gameDir = instance.gameDir
  ensureDir(gameDir)
  const log = opts.onLog ?? (() => {})
  const state: InternalState = { session: null, paused: false, cancelled: false }
  let resumeResolvers: (() => void)[] = []
  const waitForResume = (): Promise<void> =>
    new Promise<void>((resolve) => {
      resumeResolvers.push(resolve)
    })
  const signalResume = (): void => {
    const rs = resumeResolvers
    resumeResolvers = []
    for (const r of rs) r()
  }

  const emit = (
    phase: InstallProgress['phase'],
    progress: number,
    message: string,
    extra: Partial<InstallProgress> = {}
  ): void => {
    opts.onProgress({
      phase,
      progress: Math.max(0, Math.min(1, progress)),
      message,
      speed: extra.speed ?? 0,
      eta: extra.eta ?? 0,
      current: extra.current ?? 0,
      total: extra.total ?? 0,
      error: extra.error
    })
  }

  const control: InstallControl = {
    pause: () => {
      state.paused = true
      state.session?.pause()
    },
    resume: async () => {
      state.paused = false
      signalResume()
    },
    cancel: () => {
      state.cancelled = true
      state.session?.cancel()
      signalResume()
    },
    isPaused: () => state.paused
  }
  opts.registerControl?.(control)

  const runDownloads = async (items: DownloadItem[], phase: InstallProgress['phase'], prefix: string): Promise<void> => {
    if (!items.length) return
    const session = new DownloadSession(items, {
      concurrency: 12,
      onProgress: (s) => {
        const frac = s.totalBytes > 0 ? s.doneBytes / s.totalBytes : s.doneFiles / Math.max(1, s.totalFiles)
        emit(phase, frac, `${prefix} — ${s.doneFiles}/${s.totalFiles} (${s.speed > 0 ? formatSpeed(s.speed) : '...'})`, {
          speed: s.speed,
          eta: s.eta,
          current: s.doneBytes,
          total: s.totalBytes
        })
      }
    })
    state.session = session
    while (true) {
      if (state.cancelled) throw new CancelledError('cancelled')
      try {
        await session.run()
        break
      } catch (err) {
        if (err instanceof PausedError || state.paused) {
          // Keep partial files; wait until the user resumes.
          await waitForResume()
          if (state.cancelled) throw new CancelledError('cancelled')
          continue
        }
        throw err
      }
    }
    state.session = null
  }

  // 1) Resolve version
  emit('manifest', 0.02, 'Получение манифеста версии...')
  let version = opts.version
  if (!version) {
    version = await loaderService.resolveVersion(instance.mcVersion, gameDir)
  }
  log(`Версия: ${instance.mcVersion} (${instance.loader})`)

  // 2) Loader install (Forge / NeoForge need the official installer)
  if ((instance.loader === 'forge' || instance.loader === 'neoforge') && instance.loaderVersion) {
    emit('loader', 0.05, `Установка загрузчика ${instance.loader}...`)
    const java = instance.javaPath ?? (await resolveJava(instance))
    const result = await loaderService.installForgeLike(
      instance.loader,
      instance.mcVersion,
      instance.loaderVersion,
      gameDir,
      java,
      (line) => {
        log(line)
        emit('loader', 0.1, `Установщик ${instance.loader}: ${line.slice(0, 80)}`)
      }
    )
    version = await loaderService.resolveVersion(result.versionId, gameDir)
    log(`Загрузчик установлен: ${result.versionId}`)
  } else if ((instance.loader === 'fabric' || instance.loader === 'quilt') && instance.loaderVersion) {
    emit('loader', 0.05, `Установка загрузчика ${instance.loader}...`)
    const id = await loaderService.installFabricLike(
      instance.loader,
      instance.mcVersion,
      instance.loaderVersion,
      gameDir
    )
    version = await loaderService.resolveVersion(id, gameDir)
    log(`Загрузчик установлен: ${id}`)
  }

  const launchVersion = version.id

  // 3) Base files (client, libraries, natives)
  emit('client', 0.1, 'Подготовка списка файлов...')
  const plan = await buildPlan(version, gameDir)
  await runDownloads(plan.items, 'client', 'Загрузка клиента и библиотек')

  // 4) Natives extraction
  if (plan.natives.length) {
    emit('libraries', 0.5, 'Распаковка нативных библиотек...')
    const nativesDir = path.join(gameDir, 'natives')
    ensureDir(nativesDir)
    for (const nat of plan.natives) {
      try {
        await extractZip(nat.jar.dest, nativesDir, nat.excludes)
      } catch (err) {
        log(`Не удалось распаковать native ${path.basename(nat.jar.dest)}: ${String(err)}`)
      }
    }
  }

  // 5) Assets
  emit('assets', 0.55, 'Подготовка ресурсов...')
  const assetItems = await assetObjectItems(plan.assetIndexDest, gameDir)
  await runDownloads(assetItems, 'assets', 'Загрузка ресурсов')

  // 6) Java
  let javaPath = instance.javaPath
  if (!javaPath) {
    emit('java', 0.9, 'Проверка Java...')
    javaPath = await resolveJava(instance, log)
  }

  emit('done', 1, 'Установка завершена')
  return { launchVersion, javaPath }
}

async function resolveJava(instance: Instance, log: (l: string) => void = () => {}): Promise<string> {
  const { detectJava, pickJava } = await import('./system')
  const versionJson = await loaderService.resolveVersion(instance.mcVersion, instance.gameDir).catch(() => null)
  const major = versionJson?.javaVersion?.majorVersion ?? 17
  const detected = await detectJava()
  const picked = pickJava(major, detected)
  if (picked) {
    log(`Используется Java ${picked.version} (${picked.path})`)
    return picked.path
  }
  const component = versionJson?.javaVersion?.component ?? 'java-runtime-gamma'
  log(`Подходящая Java не найдена, скачивание рантайма Mojang (${component})...`)
  return downloadJavaRuntime(component, log)
}

function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec > 1048576) return `${(bytesPerSec / 1048576).toFixed(1)} МБ/с`
  if (bytesPerSec > 1024) return `${(bytesPerSec / 1024).toFixed(0)} КБ/с`
  return `${bytesPerSec.toFixed(0)} Б/с`
}

// ---------------------------------------------------------------------------
// Verification & repair
// ---------------------------------------------------------------------------

export async function verifyInstance(instance: Instance, repair = false): Promise<VerifyResult> {
  const gameDir = instance.gameDir
  const issues: FileIssue[] = []
  let checked = 0
  let version: VersionJson
  try {
    version = await loaderService.resolveVersion(
      instance.launchVersion ?? instance.mcVersion,
      gameDir
    )
  } catch {
    version = await loaderService.resolveVersion(instance.mcVersion, gameDir)
  }

  const plan = await buildPlan(version, gameDir)
  const assetItems = await assetObjectItems(plan.assetIndexDest, gameDir)
  const all = [...plan.items, ...assetItems]
  const missing: DownloadItem[] = []

  for (const item of all) {
    checked++
    if (await isSatisfied(item)) continue
    const exists = fs.existsSync(item.dest)
    issues.push({
      path: item.dest,
      reason: !exists ? 'missing' : item.sha1 ? 'hash_mismatch' : 'size_mismatch',
      expected: item.sha1 ?? (item.size != null ? String(item.size) : undefined)
    })
    if (repair) missing.push(item)
  }

  if (repair && missing.length) {
    const session = new DownloadSession(missing, { concurrency: 12, skipExisting: false })
    await session.run()
  }

  return { ok: issues.length === 0, checked, issues }
}

export async function findLaunchVersion(instance: Instance): Promise<string> {
  if (instance.launchVersion) {
    const localJson = path.join(instance.gameDir, 'versions', instance.launchVersion, `${instance.launchVersion}.json`)
    if (fs.existsSync(localJson)) return instance.launchVersion
  }
  return instance.mcVersion
}

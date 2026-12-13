import fs from 'node:fs'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { ensureDir, safeJoin } from '../core/paths'
import { ruleApplies, type ArgumentObject, type VersionJson } from './versions'
import { loaderService } from './versions'
import { authService } from './auth'
import { getSettings } from '../core/store'
import type { Account, Instance, LaunchResult } from '../../shared/types'

export interface LaunchCallbacks {
  onLog(line: string): void
  onExit(code: number | null): void
}

const running = new Map<string, ChildProcess>()

export function runningProcesses(): number[] {
  return [...running.values()].map((c) => c.pid ?? 0).filter(Boolean)
}

function classpathDirs(version: VersionJson): string {
  const sep = process.platform === 'win32' ? ';' : ':'
  return sep
}

async function buildClasspath(version: VersionJson, gameDir: string): Promise<string> {
  const sep = process.platform === 'win32' ? ';' : ':'
  const entries: string[] = []
  for (const lib of version.libraries ?? []) {
    if (!ruleApplies(lib.rules)) continue
    if (lib.natives && Object.keys(lib.natives).length) continue
    const artifact = lib.downloads?.artifact
    if (artifact?.path) {
      entries.push(safeJoin(gameDir, 'libraries', ...artifact.path.split('/')))
    } else if (artifact?.url) {
      entries.push(safeJoin(gameDir, 'libraries', ...loaderService.libraryPathFromName(lib.name).split('/')))
    } else if (lib.url) {
      entries.push(safeJoin(gameDir, 'libraries', ...loaderService.libraryPathFromName(lib.name).split('/')))
    }
  }
  const jar = safeJoin(gameDir, 'versions', version.id, `${version.id}.jar`)
  if (fs.existsSync(jar)) entries.push(jar)
  return entries.join(sep)
}

function substitute(arg: string, vars: Record<string, string>): string {
  return arg.replace(/\$\{([^}]+)\}/g, (m, key) => vars[key] ?? m)
}

function flattenArgs(arr: (string | ArgumentObject)[] | undefined, features: Record<string, boolean>): string[] {
  const out: string[] = []
  for (const a of arr ?? []) {
    if (typeof a === 'string') out.push(a)
    else if (ruleApplies(a.rules, features)) {
      out.push(...(Array.isArray(a.value) ? a.value : [a.value]))
    }
  }
  return out
}

export async function launchInstance(
  instance: Instance,
  account: Account,
  cb: LaunchCallbacks
): Promise<LaunchResult> {
  const gameDir = instance.gameDir
  ensureDir(gameDir)
  const settings = getSettings()

  const version = await loaderService.resolveVersion(instance.launchVersion ?? instance.mcVersion, gameDir)

  // Java
  const java =
    instance.javaPath ??
    settings.javaPath ??
    (await (async () => {
      const { detectJava, pickJava } = await import('./system')
      const major = version.javaVersion?.majorVersion ?? 17
      const picked = pickJava(major, await detectJava())
      if (!picked) throw new Error('Не найдена подходящая Java. Установите Java 17+ или используйте установку рантайма.')
      return picked.path
    })())

  // Auth
  let accessToken = '0'
  let userType = 'legacy'
  if (account.kind === 'microsoft') {
    const { token } = await authService.getValidAccessToken(account.id)
    accessToken = token
    userType = 'msa'
  }

  const classpath = await buildClasspath(version, gameDir)
  const nativesDir = safeJoin(gameDir, 'natives')
  const assetsDir = safeJoin(gameDir, 'assets')

  const vars: Record<string, string> = {
    auth_player_name: account.username,
    version_name: version.id,
    game_directory: gameDir,
    assets_root: assetsDir,
    assets_index_name: version.assets ?? version.assetIndex?.id ?? 'legacy',
    auth_uuid: account.uuid,
    auth_access_token: accessToken,
    auth_session: accessToken,
    user_type: userType,
    version_type: version.type ?? 'release',
    clientid: 'claudemine',
    auth_xuid: '0',
    user_properties: '{}',
    resolution_width: '1280',
    resolution_height: '720',
    natives_directory: nativesDir,
    launcher_name: 'CLAUDEMINE',
    launcher_version: '0.1.0',
    classpath,
    classpath_separator: classpathDirs(version),
    library_directory: safeJoin(gameDir, 'libraries'),
    primary_jar: safeJoin(gameDir, 'versions', version.id, `${version.id}.jar`)
  }

  const features: Record<string, boolean> = {
    is_demo_user: false,
    has_custom_resolution: false,
    has_quick_plays_support: false,
    is_quick_play_singleplayer: false,
    is_quick_play_multiplayer: false,
    is_quick_play_realms: false
  }

  const ramMb = Math.max(512, instance.ramMb || settings.defaultRamMb)
  const jvmArgs: string[] = [`-Xmx${ramMb}M`, `-Xms${Math.min(ramMb, 1024)}M`]
  jvmArgs.push('-Dfile.encoding=UTF-8')
  jvmArgs.push('-Dminecraft.launcher.brand=CLAUDEMINE', '-Dminecraft.launcher.version=0.1.0')
  if (instance.jvmArgs?.trim()) jvmArgs.push(...instance.jvmArgs.trim().split(/\s+/))

  let hasCp = false
  if (version.arguments?.jvm?.length) {
    const jvm = flattenArgs(version.arguments.jvm, features).map((a) => substitute(a, vars))
    if (jvm.includes('-cp') || jvm.includes('-classpath')) hasCp = true
    jvmArgs.push(...jvm)
  }
  if (!hasCp) {
    jvmArgs.push(`-Djava.library.path=${nativesDir}`, '-cp', classpath)
  }

  let gameArgs: string[]
  if (version.arguments?.game?.length) {
    gameArgs = flattenArgs(version.arguments.game, features).map((a) => substitute(a, vars))
  } else if (version.minecraftArguments) {
    gameArgs = version.minecraftArguments.split(/\s+/).map((a) => substitute(a, vars))
  } else {
    gameArgs = []
  }

  const fullArgs = [...jvmArgs, version.mainClass ?? 'net.minecraft.client.main.Main', ...gameArgs]
  cb.onLog(`Запуск: ${java} ${fullArgs.slice(0, 6).join(' ')} ...`)

  const logDir = path.join(gameDir, 'logs')
  ensureDir(logDir)
  const launchLog = path.join(logDir, 'claudemine-launch.log')
  const stream = fs.createWriteStream(launchLog, { flags: 'a' })
  stream.write(`\n===== CLAUDEMINE launch ${new Date().toISOString()} =====\n`)

  const child = spawn(java, fullArgs, { cwd: gameDir, windowsHide: false })
  running.set(instance.id, child)

  const relay = (data: Buffer): void => {
    const text = data.toString('utf-8')
    stream.write(text)
    for (const line of text.split(/\r?\n/)) {
      if (line.trim()) cb.onLog(line)
    }
  }
  child.stdout?.on('data', relay)
  child.stderr?.on('data', relay)
  child.on('error', (err) => {
    cb.onLog(`Ошибка процесса: ${String(err)}`)
  })
  child.on('close', (code) => {
    running.delete(instance.id)
    stream.write(`\n===== Процесс завершён (код ${code}) =====\n`)
    stream.end()
    cb.onExit(code)
  })

  return { instanceId: instance.id, pid: child.pid ?? 0, startedAt: Date.now(), command: `${java} ${fullArgs.join(' ')}` }
}

export function killInstance(instanceId: string): void {
  const child = running.get(instanceId)
  if (child) {
    child.kill()
    running.delete(instanceId)
  }
}

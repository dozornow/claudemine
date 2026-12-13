import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { ensureDir, paths } from '../core/paths'
import type {
  GraphicsProfile,
  JavaInstallation,
  Recommendation,
  SystemInfo
} from '../../shared/types'

const execFileAsync = promisify(execFile)

async function powershell(script: string, timeout = 8000): Promise<any> {
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    )
    const text = stdout.trim()
    if (!text) return null
    return JSON.parse(text)
  } catch {
    return null
  }
}

const PS_GPU = `Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion,VideoProcessor | ConvertTo-Json -Compress`
const PS_DISK = `Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,Size,FreeSpace | ConvertTo-Json -Compress`
const PS_OS = `Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,OSArchitecture | ConvertTo-Json -Compress`
const PS_CPU = `Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed,LoadPercentage | ConvertTo-Json -Compress`
const PS_TEMP = `try { Get-CimInstance -Namespace root/OpenHardwareMonitor -Class Sensor -ErrorAction Stop | Where-Object { $_.SensorType -eq 'Temperature' } | Select-Object Name,Value | ConvertTo-Json -Compress } catch { $null }`

let prevCpuTimes: { idle: number; total: number } | null = null

function cpuUsage(): number {
  const cpus = os.cpus()
  let idle = 0
  let total = 0
  for (const c of cpus) {
    idle += c.times.idle
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq
  }
  if (!prevCpuTimes) {
    prevCpuTimes = { idle, total }
    return 0
  }
  const idleDelta = idle - prevCpuTimes.idle
  const totalDelta = total - prevCpuTimes.total
  prevCpuTimes = { idle, total }
  if (totalDelta <= 0) return 0
  return Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100))
}

// --- Java detection -------------------------------------------------------

const JAVA_DIRS_WINDOWS = [
  'C:\\Program Files\\Java',
  'C:\\Program Files\\Eclipse Adoptium',
  'C:\\Program Files\\Microsoft',
  'C:\\Program Files\\Zulu',
  'C:\\Program Files\\Amazon Corretto',
  'C:\\Program Files\\BellSoft',
  'C:\\Program Files\\Semeru',
  'C:\\Program Files\\Liberica',
  'C:\\Program Files (x86)\\Java'
]

function javaHomeCandidates(): string[] {
  const set = new Set<string>()
  if (process.env.JAVA_HOME) set.add(process.env.JAVA_HOME)
  for (const base of JAVA_DIRS_WINDOWS) {
    try {
      if (!fs.existsSync(base)) continue
      for (const entry of fs.readdirSync(base)) {
        const p = path.join(base, entry)
        if (fs.existsSync(path.join(p, 'bin', 'java.exe'))) set.add(p)
        // JDK often nests one level (e.g. jdk-17/bin)
        try {
          for (const sub of fs.readdirSync(p)) {
            const sp = path.join(p, sub)
            if (fs.existsSync(path.join(sp, 'bin', 'java.exe'))) set.add(sp)
          }
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }
  // Mojang bundled runtimes
  const minecraftRuntimes = path.join(process.env.APPDATA ?? '', '.minecraft', 'runtime')
  if (fs.existsSync(minecraftRuntimes)) {
    for (const comp of fs.readdirSync(minecraftRuntimes)) {
      const base = path.join(minecraftRuntimes, comp)
      for (const plat of fs.readdirSync(base)) {
        const p = path.join(base, plat, comp)
        if (fs.existsSync(path.join(p, 'bin', 'java.exe'))) set.add(p)
      }
    }
  }
  // CLAUDEMINE-managed runtimes
  const managed = path.join(paths.userData, 'runtime')
  if (fs.existsSync(managed)) {
    for (const comp of fs.readdirSync(managed)) {
      const p = path.join(managed, comp)
      if (fs.existsSync(path.join(p, 'bin', 'java.exe'))) set.add(p)
    }
  }
  return [...set]
}

async function probeJava(javaExe: string): Promise<JavaInstallation | null> {
  try {
    const { stderr, stdout } = await execFileAsync(javaExe, ['-XshowSettings:properties', '-version'], {
      timeout: 8000,
      windowsHide: true
    }).catch((e: any) => ({ stdout: e.stdout ?? '', stderr: e.stderr ?? '' }))
    const text = `${stdout}\n${stderr}`
    const versionMatch = text.match(/java\.version\s*=\s*([\d._]+)/)
    const vendorMatch = text.match(/java\.vendor\s*=\s*(.+)/)
    const archMatch = text.match(/os\.arch\s*=\s*(\S+)/)
    const version = versionMatch?.[1] ?? ''
    let major = 0
    if (version.startsWith('1.')) major = Number(version.split('.')[1])
    else major = Number(version.split('.')[0]) || 0
    if (!version) return null
    return {
      path: javaExe,
      version,
      major,
      vendor: vendorMatch?.[1]?.trim(),
      arch: archMatch?.[1]?.trim()
    }
  } catch {
    return null
  }
}

let javaCache: { at: number; data: JavaInstallation[] } | null = null

export async function detectJava(force = false): Promise<JavaInstallation[]> {
  if (!force && javaCache && Date.now() - javaCache.at < 60_000) return javaCache.data
  const results: JavaInstallation[] = []
  const seen = new Set<string>()
  for (const home of javaHomeCandidates()) {
    const exe = path.join(home, 'bin', 'java.exe')
    if (seen.has(exe)) continue
    seen.add(exe)
    const info = await probeJava(exe)
    if (info) results.push(info)
  }
  // PATH java
  try {
    const { stdout } = await execFileAsync('where', ['java'], { timeout: 4000, windowsHide: true })
    for (const line of stdout.split(/\r?\n/)) {
      const p = line.trim()
      if (p && !seen.has(p)) {
        seen.add(p)
        const info = await probeJava(p)
        if (info) results.push(info)
      }
    }
  } catch {
    /* no PATH java */
  }
  results.sort((a, b) => b.major - a.major)
  javaCache = { at: Date.now(), data: results }
  return results
}

// --- Full system info -----------------------------------------------------

let cachedStatic: Partial<SystemInfo> | null = null

export async function getSystemInfo(withLive = true): Promise<SystemInfo> {
  if (!cachedStatic) {
    const gpuRaw = await powershell(PS_GPU)
    const gpus = (Array.isArray(gpuRaw) ? gpuRaw : gpuRaw ? [gpuRaw] : []).map((g: any) => ({
      model: g.Name ?? 'Unknown GPU',
      vendor: /nvidia/i.test(g.Name ?? '')
        ? 'NVIDIA'
        : /amd|radeon/i.test(g.Name ?? '')
          ? 'AMD'
          : /intel/i.test(g.Name ?? '')
            ? 'Intel'
            : 'Unknown',
      vramMb: g.AdapterRAM ? Math.round(g.AdapterRAM / 1048576) : undefined
    }))

    const disksRaw = await powershell(PS_DISK)
    const disks = (Array.isArray(disksRaw) ? disksRaw : disksRaw ? [disksRaw] : []).map((d: any) => ({
      mount: d.DeviceID ?? '?',
      totalGb: Math.round((d.Size ?? 0) / 1073741824),
      freeGb: Math.round((d.FreeSpace ?? 0) / 1073741824)
    }))

    const osRaw = await powershell(PS_OS)
    const cpuRaw = await powershell(PS_CPU)
    const cpuFirst = Array.isArray(cpuRaw) ? cpuRaw[0] : cpuRaw

    cachedStatic = {
      gpu: gpus,
      disks,
      os: {
        platform: 'Windows',
        release: osRaw?.Caption ?? `${os.type()} ${os.release()}`,
        version: osRaw?.Version ?? os.release(),
        arch: osRaw?.OSArchitecture ?? os.arch(),
        hostname: os.hostname()
      },
      cpu: {
        model: cpuFirst?.Name ?? os.cpus()[0]?.model ?? 'Unknown CPU',
        cores: cpuFirst?.NumberOfCores ?? os.cpus().length,
        threads: cpuFirst?.NumberOfLogicalProcessors ?? os.cpus().length,
        speedGhz: Math.round(((cpuFirst?.MaxClockSpeed ?? os.cpus()[0]?.speed ?? 0) / 1000) * 10) / 10,
        usagePercent: cpuUsage()
      }
    }
  }

  const totalMb = Math.round(os.totalmem() / 1048576)
  const freeMb = Math.round(os.freemem() / 1048576)
  const cpu = { ...cachedStatic.cpu! }
  if (withLive) cpu.usagePercent = Math.round(cpuUsage())

  let gpus = cachedStatic.gpu!.map((g) => ({ ...g }))
  let uptimeSec = Math.round(os.uptime())

  if (withLive) {
    const temp = await powershell(PS_TEMP, 4000)
    if (Array.isArray(temp) && temp.length) {
      const cpuTemp = temp.find((t: any) => /cpu|package/i.test(t.Name ?? ''))
      const gpuTemp = temp.find((t: any) => /gpu|core/i.test(t.Name ?? ''))
      if (cpuTemp) (cachedStatic.cpu as any).temperatureC = Math.round(cpuTemp.Value)
      if (gpuTemp) {
        const idx = gpus.findIndex((g) => /nvidia|amd|radeon|intel/i.test(g.vendor))
        if (idx >= 0) gpus[idx] = { ...gpus[idx], temperatureC: Math.round(gpuTemp.Value) }
      }
    }
  }

  // Reload CPU load from Windows for accuracy when available
  if (withLive) {
    const cpuRaw = await powershell(PS_CPU, 5000)
    const c = Array.isArray(cpuRaw) ? cpuRaw[0] : cpuRaw
    if (c?.LoadPercentage != null) cpu.usagePercent = c.LoadPercentage
  }

  const java = await detectJava()

  return {
    cpu,
    gpu: gpus.length ? gpus : [{ model: 'Не обнаружено', vendor: 'Unknown' }],
    memory: { totalMb, freeMb, usedPercent: Math.round(((totalMb - freeMb) / totalMb) * 100) },
    disks: cachedStatic.disks!,
    os: cachedStatic.os!,
    java: { detected: java },
    uptimeSec
  }
}

export function recommend(profile: GraphicsProfile, totalRamMb: number, cpuThreads: number): Recommendation {
  const usable = Math.max(2048, Math.floor(totalRamMb * 0.5))
  const cap = 16384
  let ramMb = 4096
  const reason: string[] = []
  switch (profile) {
    case 'max_fps':
      ramMb = Math.min(cap, Math.max(3072, Math.floor(totalRamMb * 0.4)))
      reason.push('Профиль «Максимальный FPS»: умеренное выделение RAM, агрессивная оптимизация.')
      break
    case 'low_end':
      ramMb = Math.min(cap, Math.max(2048, Math.min(4096, Math.floor(totalRamMb * 0.35))))
      reason.push('Слабый ПК: минимально достаточный объём памяти, чтобы ОС оставалось свободное место.')
      break
    case 'beautiful':
      ramMb = Math.min(cap, Math.max(6144, Math.floor(totalRamMb * 0.6)))
      reason.push('Красивая графика и шейдеры требуют больше памяти и ресурсов.')
      break
    case 'balanced':
    default:
      ramMb = Math.min(cap, Math.max(4096, usable))
      reason.push('Сбалансированный профиль: разумный компромисс между стабильностью и качеством.')
      break
  }
  // Round to 512MB
  ramMb = Math.round(ramMb / 512) * 512
  if (ramMb > usable) {
    ramMb = Math.round(usable / 512) * 512
    reason.push(`Ограничено ~50% доступной памяти (${totalRamMb} МБ всего).`)
  }

  const g1 = cpuThreads >= 4
  const jvmArgs = [
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:G1NewSizePercent=30',
    '-XX:G1MaxNewSizePercent=40',
    '-XX:G1HeapRegionSize=8M',
    '-XX:G1ReservePercent=20',
    '-XX:G1HeapWastePercent=5',
    '-XX:G1MixedGCCountTarget=4',
    '-XX:InitiatingHeapOccupancyPercent=15',
    '-XX:G1MixedGCLiveThresholdPercent=90',
    '-XX:G1RSetUpdatingPauseTimePercent=5',
    '-XX:SurvivorRatio=32',
    '-XX:+PerfDisableSharedMem',
    '-XX:MaxTenuringThreshold=1'
  ]
    .filter(Boolean)
    .join(' ')
  if (!g1) reason.push('У процессора мало потоков — используется консервативный пресет G1GC.')

  const maxFps = profile === 'max_fps' ? 'unlimited' : profile === 'beautiful' ? 120 : 260
  const renderDistance = profile === 'beautiful' ? 16 : profile === 'low_end' ? 6 : profile === 'max_fps' ? 8 : 12
  const simulationDistance = Math.max(5, Math.min(renderDistance, 12))

  return {
    ramMb,
    jvmArgs,
    graphicsProfile: profile,
    reason,
    renderDistance,
    simulationDistance,
    maxFps
  }
}

export function pickJava(mcJavaMajor: number, detected: JavaInstallation[]): JavaInstallation | undefined {
  const exact = detected.find((j) => j.major === mcJavaMajor)
  if (exact) return exact
  const atLeast = detected.filter((j) => j.major >= mcJavaMajor).sort((a, b) => a.major - b.major)[0]
  return atLeast ?? detected[0]
}

/** Cheap live metrics (no PowerShell) for frequent polling. */
export function getLightMetrics(): SystemInfo | null {
  if (!cachedStatic) return null
  const totalMb = Math.round(os.totalmem() / 1048576)
  const freeMb = Math.round(os.freemem() / 1048576)
  return {
    cpu: { ...cachedStatic.cpu!, usagePercent: Math.round(cpuUsage()) },
    gpu: cachedStatic.gpu!.map((g) => ({ ...g })),
    memory: { totalMb, freeMb, usedPercent: Math.round(((totalMb - freeMb) / totalMb) * 100) },
    disks: cachedStatic.disks!,
    os: cachedStatic.os!,
    java: { detected: javaCache?.data ?? [] },
    uptimeSec: Math.round(os.uptime())
  }
}

/** Safe cleanup: only launcher-managed caches/temp, never system or user files. */
export async function cleanup(
  targets: ('logs' | 'cache' | 'temp')[]
): Promise<{ freedBytes: number; removed: string[] }> {
  const removed: string[] = []
  let freed = 0
  const dirs: string[] = []
  if (targets.includes('cache')) dirs.push(path.join(paths.cacheDir, 'installers'))
  if (targets.includes('temp')) dirs.push(path.join(paths.cacheDir, 'tmp'))

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue
    for (const entry of fs.readdirSync(dir)) {
      const p = path.join(dir, entry)
      try {
        const st = fs.statSync(p)
        if (st.isFile()) {
          freed += st.size
          fs.rmSync(p)
          removed.push(p)
        } else if (st.isDirectory()) {
          freed += dirSize(p)
          fs.rmSync(p, { recursive: true, force: true })
          removed.push(p)
        }
      } catch {
        /* ignore */
      }
    }
  }
  return { freedBytes: freed, removed }
}

function dirSize(dir: string): number {
  let size = 0
  try {
    for (const entry of fs.readdirSync(dir)) {
      const p = path.join(dir, entry)
      const st = fs.statSync(p)
      size += st.isDirectory() ? dirSize(p) : st.size
    }
  } catch {
    /* ignore */
  }
  return size
}

ensureDir(paths.cacheDir)

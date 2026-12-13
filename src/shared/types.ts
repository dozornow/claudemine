/**
 * CLAUDEMINE — shared domain types.
 * Used by both the Electron main process (backend) and the renderer (UI).
 */

export type LoaderKind = 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge'

export type AccountKind = 'microsoft' | 'offline'

export interface Account {
  id: string
  kind: AccountKind
  /** Minecraft profile name (nickname). */
  username: string
  /** Minecraft account UUID (undashed). */
  uuid: string
  /** Microsoft account display name, when known. */
  displayName?: string
  /** Skin texture URL when known. */
  skinUrl?: string
  /** Encrypted-at-rest token bundle. Never sent to the renderer in full. */
  hasTokens: boolean
  /** Epoch ms. */
  expiresAt?: number
  addedAt: number
  lastUsed?: number
}

export interface InstalledMod {
  id: string
  name: string
  fileName: string
  /** Modrinth version id or CurseForge file id. */
  versionId: string
  versionNumber: string
  source: 'modrinth' | 'curseforge' | 'manual' | 'local'
  projectId?: string
  iconUrl?: string
  enabled: boolean
  sizeBytes?: number
  installedAt: number
  dependencies?: string[]
}

export interface Instance {
  id: string
  name: string
  mcVersion: string
  loader: LoaderKind
  loaderVersion?: string
  /** Resolved version profile id to launch (e.g. fabric-loader-0.15-x-1.20.1). */
  launchVersion?: string
  /** Absolute path to the game directory for this instance. */
  gameDir: string
  javaPath?: string
  ramMb: number
  jvmArgs: string
  /** Optional dedicated graphics/settings recommendations. */
  graphicsProfile?: GraphicsProfile
  mods: InstalledMod[]
  /** Set when this instance is one of the shipped presets. */
  preset?: string
  createdAt: number
  updatedAt: number
  lastLaunched?: number
  totalPlaytimeMs?: number
  launchCount?: number
  installed: boolean
}

export type GraphicsProfile = 'max_fps' | 'balanced' | 'beautiful' | 'low_end'

export interface McVersion {
  id: string
  type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha'
  releaseTime: string
  url: string
}

export interface LoaderVersionInfo {
  version: string
  stable: boolean
}

export type InstallPhase =
  | 'queued'
  | 'manifest'
  | 'client'
  | 'libraries'
  | 'assets'
  | 'loader'
  | 'java'
  | 'mods'
  | 'verify'
  | 'done'
  | 'error'
  | 'cancelled'
  | 'paused'

export interface InstallProgress {
  taskId: string
  instanceId: string
  phase: InstallPhase
  /** 0..1 overall. */
  progress: number
  /** Human readable current step. */
  message: string
  /** bytes/sec, when downloading. */
  speed: number
  /** estimated seconds remaining, when known. */
  eta: number
  /** downloaded / total bytes for the current phase. */
  current: number
  total: number
  error?: string
}

export interface FileIssue {
  path: string
  reason: 'missing' | 'size_mismatch' | 'hash_mismatch'
  expected?: string
  actual?: string
}

export interface VerifyResult {
  ok: boolean
  checked: number
  issues: FileIssue[]
}

export interface SearchHit {
  id: string
  source: 'modrinth' | 'curseforge'
  name: string
  slug: string
  description: string
  iconUrl?: string
  downloads: number
  categories: string[]
  loaders: string[]
  gameVersions: string[]
  author?: string
  updated?: string
}

export interface ModVersion {
  id: string
  name: string
  versionNumber: string
  gameVersions: string[]
  loaders: string[]
  downloads: number
  datePublished: string
  files: ModFile[]
  dependencies: ModDependency[]
}

export interface ModFile {
  url: string
  fileName: string
  size: number
  primary: boolean
  hashes?: Record<string, string>
}

export interface ModDependency {
  projectId: string
  versionId?: string
  dependencyType: 'required' | 'optional' | 'incompatible' | 'embedded'
}

export interface ModConflict {
  kind: 'missing_dependency' | 'duplicate' | 'incompatible'
  mods: string[]
  message: string
  suggestion?: string
}

export interface BuildPreset {
  id: string
  name: string
  description: string
  loader: LoaderKind
  projects: PresetProject[]
  notes: string[]
  /** 'modrinth' (download by slug) or 'local' (copy files from a folder). */
  kind?: 'modrinth' | 'local'
  mcVersion?: string
  sourceDir?: string
  mods?: string[]
  shaderpacks?: string[]
  resourcepacks?: string[]
  /** Whether the local preset also copies options.txt / config. */
  copiesConfig?: boolean
}

export interface PresetProject {
  /** Modrinth slug. */
  slug: string
  name: string
  reason: string
  optional?: boolean
}

export type LanRole = 'idle' | 'host' | 'guest'

export type LanState =
  | 'idle'
  | 'scanning'
  | 'hosting'
  | 'connecting'
  | 'connected'
  | 'relaying'
  | 'error'

export interface LanWorld {
  /** LAN world name from the multicast announcement. */
  motd: string
  hostIp: string
  port: number
  /** Optional player count if known. */
  players?: number
}

export interface LanPeer {
  id: string
  name: string
  role: 'host' | 'guest'
  connected: boolean
  rttMs?: number
}

export interface LanRoom {
  id: string
  code: string
  worldName: string
  hostName: string
  mcVersion?: string
  localPort: number
  state: LanState
  players: number
  network: 'lan' | 'direct' | 'relay'
  peers: LanPeer[]
  createdAt: number
}

export interface SystemInfo {
  cpu: {
    model: string
    cores: number
    threads: number
    speedGhz: number
    usagePercent: number
  }
  gpu: {
    model: string
    vendor: string
    vramMb?: number
    usagePercent?: number
    temperatureC?: number
  }[]
  memory: {
    totalMb: number
    freeMb: number
    usedPercent: number
  }
  disks: {
    mount: string
    totalGb: number
    freeGb: number
  }[]
  os: {
    platform: string
    release: string
    version: string
    arch: string
    hostname: string
  }
  java: {
    detected: JavaInstallation[]
  }
  uptimeSec: number
}

export interface JavaInstallation {
  path: string
  version: string
  major: number
  vendor?: string
  arch?: string
}

export interface Recommendation {
  ramMb: number
  javaPath?: string
  jvmArgs: string
  graphicsProfile: GraphicsProfile
  reason: string[]
  renderDistance: number
  simulationDistance: number
  maxFps: number | 'unlimited'
}

export interface LogFile {
  name: string
  path: string
  sizeBytes: number
  modified: number
  kind: 'latest' | 'archive' | 'crash' | 'launcher'
}

export interface CrashAnalysis {
  logName: string
  level: 'ok' | 'warning' | 'crash'
  summary: string
  findings: {
    severity: 'info' | 'warn' | 'error'
    title: string
    detail: string
    fix?: string
  }[]
  culpritMods: string[]
}

export interface Screenshot {
  name: string
  path: string
  instanceId?: string
  sizeBytes: number
  modified: number
  width?: number
  height?: number
}

export interface AppSettings {
  language: 'ru' | 'en'
  theme: 'dark' | 'light' | 'system' | 'gray'
  accent: string
  installRoot: string
  defaultRamMb: number
  maxConcurrentDownloads: number
  autoUpdate: boolean
  checkModUpdates: boolean
  notifications: {
    installFinished: boolean
    modUpdates: boolean
    installErrors: boolean
    lanInvites: boolean
  }
  showSnapshots: boolean
  javaPath?: string
  closeToTray: boolean
  maxDownloadThreads: number
  /** Optional self-hosted relay for internet play when direct/UPnP fails. */
  lanRelayHost?: string
  lanRelayPort?: number
}

export interface UpdateInfo {
  version: string
  date: string
  notes: string
  channel: 'stable' | 'beta'
}

export interface LauncherUpdateState {
  status: 'idle' | 'checking' | 'available' | 'current' | 'error'
  info?: UpdateInfo
  currentVersion: string
  message?: string
}

export interface LaunchResult {
  instanceId: string
  pid: number
  startedAt: number
  command: string
}

export interface NotificationPayload {
  id: string
  kind: 'success' | 'error' | 'info' | 'warning' | 'lan'
  title: string
  message: string
  at: number
  actionLabel?: string
  action?: string
}

/** Result wrapper for all IPC calls. */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string }

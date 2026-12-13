import type {
  Account,
  AppSettings,
  BuildPreset,
  CrashAnalysis,
  InstallProgress,
  Instance,
  JavaInstallation,
  LanRoom,
  LanWorld,
  LaunchResult,
  LauncherUpdateState,
  LoaderKind,
  LoaderVersionInfo,
  LogFile,
  McVersion,
  ModConflict,
  ModVersion,
  NotificationPayload,
  Recommendation,
  Screenshot,
  SearchHit,
  SystemInfo,
  UpdateInfo,
  VerifyResult,
  GraphicsProfile
} from './types'

/** All IPC channel names, grouped by domain module. */
export const CH = {
  app: {
    info: 'app:info',
    minimize: 'app:minimize',
    maximize: 'app:maximize',
    close: 'app:close',
    openExternal: 'app:openExternal',
    openPath: 'app:openPath',
    revealPath: 'app:revealPath',
    pickDirectory: 'app:pickDirectory',
    pickFile: 'app:pickFile',
    saveFile: 'app:saveFile',
    checkUpdates: 'app:checkUpdates',
    changelog: 'app:changelog',
    shell: 'app:shell'
  },
  settings: {
    get: 'settings:get',
    set: 'settings:set'
  },
  accounts: {
    list: 'accounts:list',
    addOffline: 'accounts:addOffline',
    msStart: 'accounts:msStart',
    msPoll: 'accounts:msPoll',
    msCancel: 'accounts:msCancel',
    remove: 'accounts:remove',
    setDefault: 'accounts:setDefault',
    refresh: 'accounts:refresh',
    getDefault: 'accounts:getDefault'
  },
  versions: {
    list: 'versions:list',
    loaders: 'versions:loaders'
  },
  install: {
    start: 'install:start',
    pause: 'install:pause',
    resume: 'install:resume',
    cancel: 'install:cancel',
    verify: 'install:verify',
    repair: 'install:repair',
    active: 'install:active'
  },
  instances: {
    list: 'instances:list',
    create: 'instances:create',
    update: 'instances:update',
    remove: 'instances:remove',
    duplicate: 'instances:duplicate',
    rename: 'instances:rename',
    export: 'instances:export',
    import: 'instances:import',
    launch: 'instances:launch',
    running: 'instances:running',
    kill: 'instances:kill'
  },
  mods: {
    search: 'mods:search',
    project: 'mods:project',
    versions: 'mods:versions',
    install: 'mods:install',
    uninstall: 'mods:uninstall',
    toggle: 'mods:toggle',
    conflicts: 'mods:conflicts',
    presets: 'mods:presets',
    installPreset: 'mods:installPreset'
  },
  lan: {
    scanStart: 'lan:scanStart',
    scanStop: 'lan:scanStop',
    worlds: 'lan:worlds',
    host: 'lan:host',
    join: 'lan:join',
    leave: 'lan:leave',
    getRoom: 'lan:getRoom',
    detect: 'lan:detect'
  },
  system: {
    info: 'system:info',
    metrics: 'system:metrics',
    java: 'system:java',
    recommend: 'system:recommend',
    cleanup: 'system:cleanup'
  },
  logs: {
    list: 'logs:list',
    read: 'logs:read',
    analyze: 'logs:analyze',
    clear: 'logs:clear'
  },
  screenshots: {
    list: 'screenshots:list',
    openFolder: 'screenshots:openFolder',
    reveal: 'screenshots:reveal'
  }
} as const

/** Push events (main -> renderer). */
export const EV = {
  installProgress: 'ev:installProgress',
  launchState: 'ev:launchState',
  lanWorlds: 'ev:lanWorlds',
  lanRoom: 'ev:lanRoom',
  metrics: 'ev:metrics',
  notification: 'ev:notification',
  updateState: 'ev:updateState',
  accountsChanged: 'ev:accountsChanged',
  instancesChanged: 'ev:instancesChanged'
} as const

export interface AppInfo {
  name: string
  version: string
  electron: string
  node: string
  chrome: string
  platform: string
  isDev: boolean
  userData: string
}

export interface DeviceCodeChallenge {
  flowId: string
  userCode: string
  verificationUri: string
  message: string
  expiresIn: number
  interval: number
}

export interface CreateInstanceInput {
  name: string
  mcVersion: string
  loader: LoaderKind
  loaderVersion?: string
  gameDir: string
  ramMb: number
  jvmArgs?: string
  javaPath?: string
  autoInstall?: boolean
}

export interface LaunchStateEvent {
  instanceId: string
  status: 'preparing' | 'launching' | 'running' | 'exited' | 'crashed'
  pid?: number
  exitCode?: number
  at: number
}

export interface InstallPresetInput {
  instanceId: string
  preset: string
  acceptedProjects: string[]
}

export interface InstallLocalPresetInput {
  instanceId: string
  presetId: string
}

export interface AddLocalFolderInput {
  name?: string
  gameDir: string
  mcVersion?: string
  loader?: string
  loaderVersion?: string
  launchVersion?: string
  ramMb?: number
}

export interface ModSearchQuery {
  query: string
  source?: 'modrinth' | 'curseforge'
  mcVersion?: string
  loader?: LoaderKind
  categories?: string[]
  offset?: number
  limit?: number
  sort?: 'relevance' | 'downloads' | 'updated' | 'newest'
}

/**
 * The complete API surface exposed on `window.claudemine`.
 * Every method maps to a backend module in the Electron main process.
 */
export interface ClaudemineApi {
  app: {
    info(): Promise<AppInfo>
    minimize(): void
    maximize(): void
    close(): void
    openExternal(url: string): Promise<void>
    openPath(path: string): Promise<void>
    revealPath(path: string): Promise<void>
    pickDirectory(title?: string, defaultPath?: string): Promise<string | null>
    pickFile(filters?: { name: string; extensions: string[] }[]): Promise<string | null>
    saveFile(defaultName?: string): Promise<string | null>
    checkUpdates(): Promise<LauncherUpdateState>
    changelog(): Promise<UpdateInfo[]>
  }
  settings: {
    get(): Promise<AppSettings>
    set(patch: Partial<AppSettings>): Promise<AppSettings>
  }
  accounts: {
    list(): Promise<Account[]>
    addOffline(username: string): Promise<Account>
    msStart(): Promise<DeviceCodeChallenge>
    msPoll(flowId: string): Promise<Account | null>
    msCancel(flowId: string): Promise<void>
    remove(id: string): Promise<void>
    setDefault(id: string): Promise<void>
    refresh(id: string): Promise<Account>
    getDefault(): Promise<Account | null>
  }
  versions: {
    list(): Promise<McVersion[]>
    loaders(kind: LoaderKind, mcVersion: string): Promise<LoaderVersionInfo[]>
  }
  install: {
    start(input: CreateInstanceInput): Promise<string>
    pause(taskId: string): Promise<void>
    resume(taskId: string): Promise<void>
    cancel(taskId: string): Promise<void>
    verify(instanceId: string, repair?: boolean): Promise<VerifyResult>
    repair(instanceId: string): Promise<VerifyResult>
    active(): Promise<InstallProgress[]>
  }
  instances: {
    list(): Promise<Instance[]>
    create(input: CreateInstanceInput): Promise<Instance>
    update(id: string, patch: Partial<Instance>): Promise<Instance>
    remove(id: string): Promise<void>
    duplicate(id: string, name?: string): Promise<Instance>
    rename(id: string, name: string): Promise<Instance>
    export(id: string, dest?: string): Promise<string>
    import(src?: string): Promise<Instance>
    launch(id: string): Promise<LaunchResult>
    running(): Promise<number[]>
    kill(id: string): Promise<void>
    addLocalFolder(input: AddLocalFolderInput): Promise<Instance>
  }
  mods: {
    search(q: ModSearchQuery): Promise<SearchHit[]>
    project(id: string, source?: 'modrinth' | 'curseforge'): Promise<ModVersion>
    versions(projectId: string, mcVersion: string, loader: LoaderKind): Promise<ModVersion[]>
    install(input: {
      instanceId: string
      projectId: string
      versionId?: string
      source?: 'modrinth' | 'curseforge'
    }): Promise<string[]>
    uninstall(instanceId: string, modId: string): Promise<void>
    toggle(instanceId: string, modId: string, enabled: boolean): Promise<void>
    conflicts(instanceId: string): Promise<ModConflict[]>
    presets(): Promise<BuildPreset[]>
    installPreset(input: InstallPresetInput): Promise<{ installed: string[]; skipped: string[] }>
    installLocalPreset(input: InstallLocalPresetInput): Promise<{ installed: string[]; skipped: string[] }>
  }
  lan: {
    scanStart(): Promise<void>
    scanStop(): Promise<void>
    detect(): Promise<LanWorld[]>
    host(world: LanWorld, mcVersion?: string): Promise<LanRoom>
    join(code: string, mcVersion?: string): Promise<LanRoom>
    leave(): Promise<void>
    getRoom(): Promise<LanRoom | null>
  }
  system: {
    info(): Promise<SystemInfo>
    metrics(): Promise<SystemInfo>
    java(): Promise<JavaInstallation[]>
    recommend(profile: GraphicsProfile): Promise<Recommendation>
    cleanup(targets: ('logs' | 'cache' | 'temp')[]): Promise<{ freedBytes: number; removed: string[] }>
  }
  logs: {
    list(instanceId?: string): Promise<LogFile[]>
    read(path: string, tailLines?: number): Promise<string>
    analyze(path: string): Promise<CrashAnalysis>
    clear(): Promise<void>
  }
  screenshots: {
    list(instanceId?: string): Promise<Screenshot[]>
    openFolder(instanceId?: string): Promise<void>
    reveal(path: string): Promise<void>
  }
  /** Subscribe helpers return an unsubscribe function. */
  on: {
    installProgress(cb: (p: InstallProgress) => void): () => void
    launchState(cb: (s: LaunchStateEvent) => void): () => void
    lanWorlds(cb: (w: LanWorld[]) => void): () => void
    lanRoom(cb: (r: LanRoom | null) => void): () => void
    metrics(cb: (m: SystemInfo) => void): () => void
    notification(cb: (n: NotificationPayload) => void): () => void
    updateState(cb: (s: LauncherUpdateState) => void): () => void
    accountsChanged(cb: (a: Account[]) => void): () => void
    instancesChanged(cb: (i: Instance[]) => void): () => void
  }
}

declare global {
  interface Window {
    claudemine: ClaudemineApi
  }
}

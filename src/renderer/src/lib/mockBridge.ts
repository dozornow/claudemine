// Dev-only mock of window.claudemine so the real UI can render in a plain
// browser (used for capturing screenshots). Not shipped in the app bundle.
import type { ClaudemineApi } from '@shared/ipc'
import type {
  Account,
  AppSettings,
  BuildPreset,
  CrashAnalysis,
  Instance,
  InstalledMod,
  JavaInstallation,
  LanRoom,
  LanWorld,
  LogFile,
  McVersion,
  ModVersion,
  Recommendation,
  SearchHit,
  SystemInfo
} from '@shared/types'

type AnyFn = (...args: any[]) => any

const now = Date.now()
const H = 3600_000
const D = 24 * H

const comfortMods = [
  'cloth-config-fabric-26.3.161.jar',
  'continuity-3.0.1+26.3.jar',
  'entityculling-fabric-1.12.3-mc26.3.jar',
  'entity_model_features-3.3.16-26.3-fabric.jar',
  'entity_texture_features-7.2.9-26.3-fabric.jar',
  'fabric-api-0.169.0+26.3.jar',
  'fallingleaves-2.0.9+26.3.jar',
  'ferritecore-9.0.0-fabric.jar',
  'ImmediatelyFast-Fabric-1.17.1+26.3.jar',
  'iris-fabric-1.12.3+mc26.3.jar',
  'lambdynamiclights-4.13.1+26.3.jar',
  'modmenu-21.0.3.jar',
  'naturalmotionblur-1.4.5+mc26.3.jar',
  'placeholder-api-3.2.0+26.3.jar',
  'punchy-3.2c-fabric-26.3.jar',
  'sodium-fabric-0.9.3+mc26.3.jar',
  'yet_another_config_lib_v3-3.9.12+26.3-fabric.jar'
]

function modFromFile(file: string, i: number): InstalledMod {
  return {
    id: `m${i}`,
    name: file.replace(/\.jar$/, '').replace(/[-_]/g, ' '),
    fileName: file,
    versionId: '',
    versionNumber: 'локально',
    source: 'local',
    enabled: true,
    installedAt: now - D,
    sizeBytes: 40_000 + i * 9000
  }
}

const account: Account = {
  id: 'ms:demo',
  kind: 'microsoft',
  username: 'dozornow',
  uuid: '069a79f444e94726a5befca90e38aaf5',
  hasTokens: true,
  expiresAt: now + 20 * H,
  addedAt: now - 30 * D,
  lastUsed: now - 2 * H
}

const instances: Instance[] = [
  {
    id: 'i-comfort',
    name: 'Комфортная красивая игра',
    mcVersion: '26.3',
    loader: 'fabric',
    loaderVersion: '0.20.1',
    launchVersion: 'fabric-loader-0.20.1-26.3',
    gameDir: 'E:\\mine\\instance-1797103494508',
    ramMb: 8192,
    jvmArgs: '',
    graphicsProfile: 'beautiful',
    mods: comfortMods.map(modFromFile),
    preset: 'comfort',
    createdAt: now - 20 * D,
    updatedAt: now - H,
    lastLaunched: now - 2 * H,
    totalPlaytimeMs: 12 * H + 34 * 60_000,
    launchCount: 27,
    installed: true
  },
  {
    id: 'i-graphics',
    name: 'Красивая графика 1.20.1',
    mcVersion: '1.20.1',
    loader: 'fabric',
    loaderVersion: '0.15.11',
    launchVersion: 'fabric-loader-0.15.11-1.20.1',
    gameDir: 'C:\\Users\\Player\\AppData\\Roaming\\.claudemine\\krasivaya-grafika-1-20-1',
    ramMb: 6144,
    jvmArgs: '-XX:+UseG1GC',
    graphicsProfile: 'beautiful',
    mods: ['sodium-fabric-0.5.8.jar', 'iris-fabric-1.6.10.jar', 'entityculling-fabric-1.6.6.jar', 'immediatelyfast-fabric-1.2.21.jar', 'lambdynamiclights-2.3.4.jar', 'continuity-3.0.0.jar'].map(
      modFromFile
    ),
    createdAt: now - 40 * D,
    updatedAt: now - 5 * D,
    lastLaunched: now - 6 * D,
    totalPlaytimeMs: 60 * H,
    launchCount: 143,
    installed: true
  },
  {
    id: 'i-vanilla',
    name: 'Ванилла 1.21.4',
    mcVersion: '1.21.4',
    loader: 'vanilla',
    gameDir: 'C:\\Users\\Player\\AppData\\Roaming\\.claudemine\\vanilla-1-21-4',
    ramMb: 4096,
    jvmArgs: '',
    mods: [],
    createdAt: now - 8 * D,
    updatedAt: now - 8 * D,
    totalPlaytimeMs: 5 * H,
    launchCount: 9,
    installed: true
  }
]

const presets: BuildPreset[] = [
  {
    id: 'graphics',
    name: 'Красивая графика',
    description: 'Sodium, Iris, шейдеры и визуальные улучшения для красивой картинки.',
    loader: 'fabric',
    kind: 'modrinth',
    notes: [],
    projects: [
      { slug: 'sodium', name: 'Sodium', reason: 'Быстрый рендерер.' },
      { slug: 'iris', name: 'Iris Shaders', reason: 'Поддержка шейдеров.' },
      { slug: 'entityculling', name: 'Entity Culling', reason: 'Отсекает невидимое.' },
      { slug: 'immediatelyfast', name: 'ImmediatelyFast', reason: 'Ускоряет рендер.' }
    ]
  },
  {
    id: 'fps',
    name: 'Максимальный FPS',
    description: 'Оптимизация для слабых ПК и максимальной частоты кадров.',
    loader: 'fabric',
    kind: 'modrinth',
    notes: [],
    projects: [
      { slug: 'sodium', name: 'Sodium', reason: 'Главный ускоритель.' },
      { slug: 'lithium', name: 'Lithium', reason: 'Оптимизация логики.' },
      { slug: 'ferrite-core', name: 'FerriteCore', reason: 'Меньше памяти.' },
      { slug: 'modernfix', name: 'ModernFix', reason: 'Быстрый запуск.' }
    ]
  },
  {
    id: 'balanced',
    name: 'Нормальная игра',
    description: 'Сбалансированная сборка на каждый день.',
    loader: 'fabric',
    kind: 'modrinth',
    notes: [],
    projects: [
      { slug: 'sodium', name: 'Sodium', reason: 'Производительность.' },
      { slug: 'lithium', name: 'Lithium', reason: 'Оптимизация.' },
      { slug: 'modmenu', name: 'Mod Menu', reason: 'Список модов в игре.' }
    ]
  },
  {
    id: 'comfort',
    name: 'Комфортная красивая игра',
    description: 'Личная сборка: производительные моды, шейдеры и ресурспаки.',
    loader: 'fabric',
    kind: 'local',
    mcVersion: '26.3',
    sourceDir: 'E:\\mine\\instance-1797103494508',
    copiesConfig: true,
    notes: [],
    projects: [],
    mods: comfortMods,
    shaderpacks: ['Bliss_v2.1.2_Chocapic13_Shaders_edit.zip', 'ComplementaryReimagined_r5.10.1.zip', 'photon_v1.4.zip'],
    resourcepacks: ['Enchantment Outlines.zip', 'FreshAnimations_v1.11.2_26.1+.zip', 'Recolourful Containers 3.1.4 (1.19.4+).zip']
  }
]

const javaList: JavaInstallation[] = [
  { path: 'C:\\Program Files\\Java\\jdk-25.0.5.0.3\\bin\\java.exe', version: '25.0.5', major: 25, vendor: 'Oracle Corporation' },
  { path: 'C:\\Program Files\\Java\\jdk-17\\bin\\java.exe', version: '17.0.19', major: 17, vendor: 'Eclipse Adoptium' },
  { path: 'C:\\Program Files\\Java\\jre-1.8\\bin\\java.exe', version: '1.8.0_401', major: 8, vendor: 'Oracle Corporation' }
]

const systemInfo: SystemInfo = {
  cpu: { model: 'Intel(R) Xeon(R) CPU E31220 @ 3.10GHz', cores: 4, threads: 4, speedGhz: 3.1, usagePercent: 24 },
  gpu: [{ model: 'NVIDIA GeForce GTX 1050 Ti', vendor: 'NVIDIA', vramMb: 4096, temperatureC: 52 }],
  memory: { totalMb: 8174, freeMb: 3810, usedPercent: 53 },
  disks: [
    { mount: 'C:', totalGb: 111, freeGb: 42 },
    { mount: 'E:', totalGb: 119, freeGb: 45 }
  ],
  os: { platform: 'Windows', release: 'Windows 10 Pro', version: '10.0.19045', arch: '64-bit', hostname: 'DESKTOP-4GAGK0K' },
  java: { detected: javaList },
  uptimeSec: 40120
}

const versions: McVersion[] = ['26.4', '26.3', '1.21.8', '1.21.4', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2'].map(
  (id, i) => ({ id, type: 'release', releaseTime: new Date(now - i * 30 * D).toISOString(), url: '' })
)

const searchHits: SearchHit[] = [
  { id: 'sodium', source: 'modrinth', name: 'Sodium', slug: 'sodium', description: 'Современный рендерер, резко повышающий производительность и FPS.', downloads: 42_000_000, categories: ['optimization'], loaders: ['fabric', 'neoforge'], gameVersions: ['26.3', '1.21.4'] },
  { id: 'iris', source: 'modrinth', name: 'Iris Shaders', slug: 'iris', description: 'Полноценная поддержка шейдеров, совместимая с Sodium.', downloads: 24_000_000, categories: ['shaders'], loaders: ['fabric', 'neoforge'], gameVersions: ['26.3', '1.21.4'] },
  { id: 'lithium', source: 'modrinth', name: 'Lithium', slug: 'lithium', description: 'Оптимизация логики, физики и игрового цикла без потери поведения.', downloads: 31_000_000, categories: ['optimization'], loaders: ['fabric', 'quilt'], gameVersions: ['26.3', '1.21.4'] },
  { id: 'jei', source: 'modrinth', name: 'Just Enough Items', slug: 'jei', description: 'Просмотр рецептов и предметов — незаменимый помощник.', downloads: 120_000_000, categories: ['utility'], loaders: ['fabric', 'forge'], gameVersions: ['1.21.4', '1.20.1'] },
  { id: 'create', source: 'modrinth', name: 'Create', slug: 'create', description: 'Механизмы, конвейеры и техника в стиле стимпанк.', downloads: 55_000_000, categories: ['technology'], loaders: ['fabric', 'forge'], gameVersions: ['1.20.1'] },
  { id: 'fabric-api', source: 'modrinth', name: 'Fabric API', slug: 'fabric-api', description: 'Основная библиотека, необходимая большинству Fabric-модов.', downloads: 210_000_000, categories: ['library'], loaders: ['fabric'], gameVersions: ['26.3', '1.21.4'] }
]

const logs: LogFile[] = [
  { name: 'latest.log', path: 'E:\\mine\\instance-1797103494508\\logs\\latest.log', sizeBytes: 284_512, modified: now - 2 * H, kind: 'latest' },
  { name: '2026-12-12-1.log.gz', path: 'E:\\mine\\instance-1797103494508\\logs\\2026-12-12-1.log.gz', sizeBytes: 96_112, modified: now - D, kind: 'archive' },
  { name: 'crash-2026-12-10_21.14.02-client.txt', path: 'E:\\mine\\instance-1797103494508\\crash-reports\\crash-2026-12-10_21.14.02-client.txt', sizeBytes: 41_233, modified: now - 3 * D, kind: 'crash' }
]

const sampleLog = `[21:14:02] [main/INFO]: Loading Minecraft 26.3 with Fabric Loader 0.20.1
[21:14:02] [main/INFO]: Loading 17 mods:
\t- fabric-api 0.169.0+26.3
\t- sodium 0.9.3+mc26.3
\t- iris 1.12.3+mc26.3
\t- lithium 0.14.2
[21:14:03] [main/INFO]: SpongePowered MIXIN Subsystem started
[21:14:06] [Render thread/INFO]: OpenGL 4.6.0 NVIDIA 551.86
[21:14:07] [Render thread/INFO]: Backend library: LWJGL 3.3.3
[21:14:09] [Render thread/INFO]: Sodium config loaded
[21:14:12] [Render thread/INFO]: Loaded 1147 recipes, 3 mods contributed
[21:14:15] [Render thread/WARN]: Shader pack loaded with warnings
[21:14:20] [Render thread/INFO]: Starting integrated minecraft server version 26.3
[21:14:26] [Server thread/INFO]: Preparing spawn area: 82%
[21:14:31] [Render thread/INFO]: Setting user: dozornow
[21:14:33] [Render thread/INFO]: Time elapsed: 18542 ms
[21:15:01] [Render thread/INFO]: FPS: 142 (avg 138)`

const analysis: CrashAnalysis = {
  logName: 'crash-2026-12-10_21.14.02-client.txt',
  level: 'crash',
  summary: 'java.lang.OutOfMemoryError: Java heap space',
  findings: [
    { severity: 'error', title: 'Не хватает оперативной памяти', detail: 'Игра вылетела из-за нехватки RAM (OutOfMemoryError).', fix: 'Увеличьте выделяемую память в настройках сборки на 1–2 ГБ.' },
    { severity: 'warn', title: 'Шейдеры требуют больше памяти', detail: 'С загруженным шейдерпаком потребление памяти растёт.', fix: 'Для шейдеров рекомендуется 8+ ГБ RAM.' }
  ],
  culpritMods: []
}

const recommendation: Recommendation = {
  ramMb: 8192,
  jvmArgs: '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:G1NewSizePercent=30',
  graphicsProfile: 'balanced',
  reason: ['Сбалансированный профиль: разумный компромисс между стабильностью и качеством.', 'Включён сборщик мусора G1GC.'],
  renderDistance: 12,
  simulationDistance: 10,
  maxFps: 260
}

const lanRoom: LanRoom = {
  id: 'room1',
  code: 'CM1-eyJ2IjoxLCJpcCI6Ijg1LjE0My4xMi4xOTAiLCJwb3J0Ijo0OTc4Mi4wLCJ0b2siOiJhMWIyYzNkNCJ9',
  worldName: 'Мир dozornow',
  hostName: 'dozornow',
  mcVersion: '26.3',
  localPort: 49782,
  state: 'connected',
  players: 2,
  network: 'direct',
  peers: [
    { id: 'host', name: 'dozornow', role: 'host', connected: true },
    { id: 'me', name: 'Второй игрок', role: 'guest', connected: true }
  ],
  createdAt: now - 20 * 60_000
}

// --- tiny event bus ---------------------------------------------------------
const subscribers: Record<string, AnyFn[]> = {}
function on(ev: string, cb: AnyFn): () => void {
  ;(subscribers[ev] ||= []).push(cb)
  return () => {
    subscribers[ev] = (subscribers[ev] || []).filter((f) => f !== cb)
  }
}
function emit(ev: string, payload: unknown): void {
  for (const cb of subscribers[ev] || []) cb(payload)
}

const settings: AppSettings = {
  language: 'ru',
  theme: 'dark',
  accent: 'violet',
  installRoot: 'C:\\Users\\Player\\AppData\\Roaming\\.claudemine',
  defaultRamMb: 8192,
  maxConcurrentDownloads: 8,
  autoUpdate: true,
  checkModUpdates: true,
  notifications: { installFinished: true, modUpdates: true, installErrors: true, lanInvites: true },
  showSnapshots: false,
  javaPath: 'C:\\Program Files\\Java\\jdk-25.0.5.0.3\\bin\\java.exe',
  closeToTray: true,
  maxDownloadThreads: 8
}

export function installMockBridge(): void {
  // allow ?theme=gray for a themed screenshot
  const themeParam = new URLSearchParams(location.search).get('theme')
  if (themeParam) settings.theme = themeParam as AppSettings['theme']

  const ok = <T>(v: T): Promise<T> => Promise.resolve(v)
  const api: Record<string, any> = {
    app: {
      info: () =>
        ok({
          name: 'CLAUDEMINE',
          version: '0.1.0',
          electron: 'tauri 2',
          node: 'rust',
          chrome: 'webview2',
          platform: 'win32',
          isDev: false,
          userData: 'C:\\Users\\Player\\AppData\\Roaming\\claudemine'
        }),
      minimize: () => {},
      maximize: () => {},
      close: () => {},
      openExternal: () => ok(undefined),
      openPath: () => ok(undefined),
      revealPath: () => ok(undefined),
      pickDirectory: () => ok(null),
      pickFile: () => ok(null),
      saveFile: () => ok(null),
      checkUpdates: () => ok({ status: 'current', currentVersion: '0.1.0', message: 'Установлена последняя версия.' }),
      changelog: () =>
        ok([
          {
            version: '0.1.0',
            date: '2026-12-13',
            channel: 'stable',
            notes:
              'Первый релиз CLAUDEMINE.\n• Установка Minecraft (Vanilla/Fabric/Quilt/Forge/NeoForge)\n• Моды через Modrinth\n• Готовые сборки, включая «Комфортную красивую игру»\n• Совместная игра, оптимизация ПК, темы (тёмная/светлая/серая)'
          }
        ])
    },
    settings: { get: () => ok(settings), set: (p: Partial<AppSettings>) => ok(Object.assign(settings, p)) },
    accounts: {
      list: () => ok([account]),
      getDefault: () => ok(account),
      addOffline: (u: string) => ok({ ...account, username: u, kind: 'offline' }),
      msStart: () => ok({ flowId: 'f', userCode: 'ABCD-EFGH', verificationUri: 'https://microsoft.com/link', message: '', expiresIn: 900, interval: 5 }),
      msPoll: () => ok(account),
      msCancel: () => ok(undefined),
      remove: () => ok(undefined),
      setDefault: () => ok(undefined),
      refresh: () => ok(account)
    },
    versions: {
      list: () => ok(versions),
      loaders: () => ok([{ version: '0.20.1', stable: true }, { version: '0.19.2', stable: true }, { version: '0.16.10', stable: true }])
    },
    install: {
      start: () => ok('task1'),
      pause: () => ok(undefined),
      resume: () => ok(undefined),
      cancel: () => ok(undefined),
      verify: () => ok({ ok: true, checked: 512, issues: [] }),
      repair: () => ok({ ok: true, checked: 512, issues: [] }),
      active: () => ok([])
    },
    instances: {
      list: () => ok(instances),
      create: () => ok(instances[2]),
      update: () => ok(instances[0]),
      remove: () => ok(undefined),
      duplicate: () => ok(instances[1]),
      rename: (id: string, name: string) => ok({ ...instances[0], name }),
      export: () => ok('exported.json'),
      import: () => ok(instances[2]),
      launch: () => ok({ instanceId: 'i-comfort', pid: 4242, startedAt: now, command: 'java ...' }),
      running: () => ok([]),
      kill: () => ok(undefined),
      addLocalFolder: () => ok(instances[0])
    },
    mods: {
      search: () => ok(searchHits),
      project: () => ok({} as ModVersion),
      versions: () => ok([{ id: 'v1', name: 'Sodium', versionNumber: '0.9.3+mc26.3', gameVersions: ['26.3'], loaders: ['fabric'], downloads: 1000, datePublished: '', files: [], dependencies: [] }]),
      install: () => ok(['Sodium']),
      uninstall: () => ok(undefined),
      toggle: () => ok(undefined),
      conflicts: () => ok([]),
      presets: () => ok(presets),
      installPreset: () => ok({ installed: ['Sodium', 'Iris'], skipped: [] }),
      installLocalPreset: () => ok({ installed: comfortMods, skipped: [] })
    },
    lan: {
      scanStart: () => {
        setTimeout(() => emit('lanWorlds', [{ motd: 'Мир dozornow', hostIp: '192.168.1.42', port: 49782 }]), 400)
        return ok(undefined)
      },
      scanStop: () => ok(undefined),
      detect: () => ok([] as LanWorld[]),
      host: () => ok(lanRoom),
      join: () => ok(lanRoom),
      leave: () => ok(undefined),
      getRoom: () => ok(null)
    },
    system: {
      info: () => ok(systemInfo),
      metrics: () => ok(systemInfo),
      java: () => ok(javaList),
      recommend: () => ok(recommendation),
      cleanup: () => ok({ freedBytes: 512 * 1024 * 1024, removed: [] })
    },
    logs: {
      list: () => ok(logs),
      read: () => ok(sampleLog),
      analyze: () => ok(analysis),
      clear: () => ok(undefined)
    },
    screenshots: { list: () => ok([]), openFolder: () => ok(undefined), reveal: () => ok(undefined) },
    on: {
      installProgress: (cb: AnyFn) => on('installProgress', cb),
      launchState: (cb: AnyFn) => on('launchState', cb),
      lanWorlds: (cb: AnyFn) => on('lanWorlds', cb),
      lanRoom: (cb: AnyFn) => on('lanRoom', cb),
      metrics: (cb: AnyFn) => on('metrics', cb),
      notification: (cb: AnyFn) => on('notification', cb),
      updateState: (cb: AnyFn) => on('updateState', cb),
      accountsChanged: (cb: AnyFn) => on('accountsChanged', cb),
      instancesChanged: (cb: AnyFn) => on('instancesChanged', cb)
    }
  }

  ;(window as unknown as { claudemine: ClaudemineApi }).claudemine = api as unknown as ClaudemineApi
  _setInterval(() => emit('metrics', systemInfo), 4000)
}

// avoid TS complaining about missing types in some environments
function _setInterval(fn: () => void, ms: number): void {
  window.setInterval(fn, ms)
}

import { modrinthService } from './mods'
import { getInstance } from './instances'
import type { BuildPreset } from '../../shared/types'

/**
 * The three shipped presets. Slugs are real Modrinth project slugs.
 * Each is resolved against the instance's Minecraft version + loader at
 * install time; anything without a compatible version is skipped rather
 * than force-installed.
 */
export const PRESETS: BuildPreset[] = [
  {
    id: 'graphics',
    name: 'Красивая графика',
    description:
      'Максимум визуального качества: производительный рендер, шейдеры, динамическое освещение и мелкие визуальные улучшения.',
    loader: 'fabric',
    notes: [
      'Sodium + Iris дают высокий FPS и полную поддержку шейдеров.',
      'Для шейдеров положите папку шейдерпака в .minecraft/shaderpacks.',
      'Рекомендуется выделить от 6 ГБ RAM и использовать профиль «Красивая графика».'
    ],
    projects: [
      { slug: 'sodium', name: 'Sodium', reason: 'Быстрый и качественный рендерер.' },
      { slug: 'iris', name: 'Iris Shaders', reason: 'Поддержка шейдеров (совместим с Sodium).' },
      { slug: 'entityculling', name: 'Entity Culling', reason: 'Отсекает невидимые сущности.' },
      { slug: 'immediatelyfast', name: 'ImmediatelyFast', reason: 'Ускоряет immediate-рендеринг.' },
      { slug: 'lambdynamiclights', name: 'LambDynamicLights', reason: 'Динамическое освещение.' },
      { slug: 'continuity', name: 'Continuity', reason: 'Связанные текстуры для ресурс-паков.' },
      { slug: 'fallingleaves', name: 'Falling Leaves', reason: 'Красивое падение листвы.' }
    ]
  },
  {
    id: 'fps',
    name: 'Максимальный FPS',
    description:
      'Для слабых компьютеров: максимальная частота кадров и минимальное потребление памяти.',
    loader: 'fabric',
    notes: [
      'Только оптимизация — без тяжёлой графики.',
      'Отлично подходит для ноутбуков и старых ПК.',
      'Используйте профиль «Максимальный FPS» и 3–4 ГБ RAM.'
    ],
    projects: [
      { slug: 'sodium', name: 'Sodium', reason: 'Главный ускоритель рендеринга.' },
      { slug: 'lithium', name: 'Lithium', reason: 'Оптимизация логики и физики.' },
      { slug: 'ferrite-core', name: 'FerriteCore', reason: 'Снижает потребление памяти.' },
      { slug: 'modernfix', name: 'ModernFix', reason: 'Ускоряет запуск и снижает лаги.' },
      { slug: 'entityculling', name: 'Entity Culling', reason: 'Не рендерит скрытые сущности.' },
      { slug: 'immediatelyfast', name: 'ImmediatelyFast', reason: 'Ускоряет рендеринг интерфейса и мира.' },
      { slug: 'krypton', name: 'Krypton', reason: 'Оптимизация сетевого стека.' },
      { slug: 'moreculling', name: 'More Culling', reason: 'Дополнительная отсечка невидимого.' }
    ]
  },
  {
    id: 'balanced',
    name: 'Нормальная игра',
    description: 'Сбалансированная сборка на каждый день: оптимизация + умеренная графика и удобства.',
    loader: 'fabric',
    notes: [
      'Подходит для большинства ПК.',
      'Шейдеры поддерживаются, но включены как опция.',
      'Стабильна при длительных сессиях.'
    ],
    projects: [
      { slug: 'sodium', name: 'Sodium', reason: 'Базовая производительность.' },
      { slug: 'lithium', name: 'Lithium', reason: 'Оптимизация серверной логики.' },
      { slug: 'iris', name: 'Iris Shaders', reason: 'Поддержка шейдеров (опционально).', optional: true },
      { slug: 'entityculling', name: 'Entity Culling', reason: 'Меньше лишнего рендера.' },
      { slug: 'immediatelyfast', name: 'ImmediatelyFast', reason: 'Плавнее интерфейс.' },
      { slug: 'modmenu', name: 'Mod Menu', reason: 'Удобный список модов в игре.' },
      { slug: 'cloth-config', name: 'Cloth Config', reason: 'Конфигурация модов (зависимость).' }
    ]
  }
]

export const presetService = {
  list(): BuildPreset[] {
    return PRESETS
  },

  /**
   * Install every accepted project of a preset that has a version compatible
   * with the instance. Reports what was installed and what was skipped.
   */
  async install(
    instanceId: string,
    presetId: 'graphics' | 'fps' | 'balanced',
    acceptedProjects: string[]
  ): Promise<{ installed: string[]; skipped: string[] }> {
    const preset = PRESETS.find((p) => p.id === presetId)
    if (!preset) throw new Error('Пресет не найден')
    const instance = getInstance(instanceId)
    if (!instance) throw new Error('Сборка не найдена')

    const installed: string[] = []
    const skipped: string[] = []
    const accepted = new Set(acceptedProjects)

    for (const project of preset.projects) {
      if (!accepted.has(project.slug) && !accepted.has(project.name)) {
        skipped.push(project.name)
        continue
      }
      try {
        const versions = await modrinthService.getVersions(project.slug, instance.mcVersion, instance.loader)
        if (!versions.length) {
          skipped.push(`${project.name} — нет версии под ${instance.mcVersion}/${instance.loader}`)
          continue
        }
        const names = await modrinthService.install(instanceId, project.slug, versions[0].id)
        installed.push(...names)
      } catch (err) {
        skipped.push(`${project.name} — ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    return { installed, skipped }
  }
}

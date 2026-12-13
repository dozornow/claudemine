import React, { useEffect, useState } from 'react'
import { PageHeader, Card, SectionTitle } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { Badge, Progress, Skeleton, Stat } from '../components/ui/Feedback'
import { Segmented, Select, Slider } from '../components/ui/Controls'
import { useToast } from '../components/ui/Toast'
import { useApp } from '../state/store'
import { formatBytes } from '../lib/format'
import type { GraphicsProfile, JavaInstallation, Recommendation, SystemInfo } from '@shared/types'

const PROFILES: { value: GraphicsProfile; label: string; icon: string; hint: string }[] = [
  { value: 'max_fps', label: 'Максимальный FPS', icon: 'bolt', hint: 'Для слабых ПК и киберспорта' },
  { value: 'balanced', label: 'Сбалансированный', icon: 'balance', hint: 'Для повседневной игры' },
  { value: 'beautiful', label: 'Красивая графика', icon: 'auto_awesome', hint: 'Шейдеры и высокий FPS' },
  { value: 'low_end', label: 'Слабый ПК', icon: 'battery_saver', hint: 'Минимум нагрузки' }
]

export default function Optimizer(): JSX.Element {
  const toast = useToast()
  const { instances, refreshInstances } = useApp()
  const [info, setInfo] = useState<SystemInfo | null>(null)
  const [profile, setProfile] = useState<GraphicsProfile>('balanced')
  const [rec, setRec] = useState<Recommendation | null>(null)
  const [loading, setLoading] = useState(true)
  const [targetInstance, setTargetInstance] = useState('')
  const [java, setJava] = useState<JavaInstallation[]>([])
  const [cleaning, setCleaning] = useState(false)

  useEffect(() => {
    window.claudemine.system
      .info()
      .then((i) => {
        setInfo(i)
        setJava(i.java.detected)
      })
      .finally(() => setLoading(false))
    const unsub = window.claudemine.on.metrics(setInfo)
    return unsub
  }, [])

  useEffect(() => {
    window.claudemine.system.recommend(profile).then(setRec).catch(() => {})
  }, [profile])

  useEffect(() => {
    if (!targetInstance && instances[0]) setTargetInstance(instances[0].id)
  }, [instances, targetInstance])

  const instance = instances.find((i) => i.id === targetInstance)

  const applyRecommendation = async (): Promise<void> => {
    if (!rec || !instance) return
    try {
      await window.claudemine.instances.update(instance.id, {
        ramMb: rec.ramMb,
        jvmArgs: rec.jvmArgs,
        javaPath: rec.javaPath ?? instance.javaPath,
        graphicsProfile: rec.graphicsProfile
      })
      toast.push({ kind: 'success', title: 'Настройки применены', message: `${instance.name}: ${formatBytes(rec.ramMb * 1048576, 0)} RAM` })
      void refreshInstances()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка', message: String(err) })
    }
  }

  const runCleanup = async (): Promise<void> => {
    setCleaning(true)
    try {
      const res = await window.claudemine.system.cleanup(['cache', 'temp'])
      toast.push({ kind: 'success', title: 'Очистка завершена', message: `Освобождено ${formatBytes(res.freedBytes)}` })
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка', message: String(err) })
    } finally {
      setCleaning(false)
    }
  }

  return (
    <div className="pb-8">
      <PageHeader title="Оптимизация ПК" subtitle="Анализ системы и автоматическая настройка Minecraft" icon="speed">
        <Button variant="outlined" icon="cleaning_services" loading={cleaning} size="sm" onClick={runCleanup}>
          Очистить кэш
        </Button>
      </PageHeader>

      {loading || !info ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <Skeleton className="h-56 lg:col-span-2" />
          <Skeleton className="h-56" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <Card className="p-6 xl:col-span-2">
              <SectionTitle icon="memory" title="Конфигурация компьютера" subtitle={info.os.release} />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SpecRow icon="developer_board" title="Процессор" value={info.cpu.model} sub={`${info.cpu.cores} ядер · ${info.cpu.threads} потоков · ${info.cpu.speedGhz} ГГц`} meter={info.cpu.usagePercent} />
                {info.gpu.map((g, i) => (
                  <SpecRow key={i} icon="videocam" title="Видеокарта" value={g.model} sub={`${g.vendor}${g.vramMb ? ` · ${g.vramMb} МБ VRAM` : ''}`} />
                ))}
                <SpecRow
                  icon="memory"
                  title="Оперативная память"
                  value={`${(info.memory.totalMb / 1024).toFixed(1)} ГБ`}
                  sub={`Свободно ${(info.memory.freeMb / 1024).toFixed(1)} ГБ`}
                  meter={info.memory.usedPercent}
                />
                <SpecRow icon="desktop_windows" title="Операционная система" value={info.os.platform} sub={`${info.os.arch} · ${info.os.hostname}`} />
              </div>

              <div className="mt-5">
                <div className="mb-2 m3-label">Диски</div>
                <div className="flex flex-col gap-3">
                  {info.disks.map((d) => {
                    const used = d.totalGb > 0 ? ((d.totalGb - d.freeGb) / d.totalGb) * 100 : 0
                    return (
                      <div key={d.mount}>
                        <div className="mb-1 flex justify-between text-xs text-on-surface-variant">
                          <span className="font-medium text-on-surface">{d.mount}</span>
                          <span>
                            {d.freeGb} ГБ свободно из {d.totalGb} ГБ
                          </span>
                        </div>
                        <Progress value={used / 100} />
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="mt-5">
                <div className="mb-2 m3-label">Установленные Java</div>
                <div className="flex flex-wrap gap-2">
                  {java.length === 0 && (
                    <Badge tone="warning" icon="warning">Java не найдена — будет скачан рантайм Mojang</Badge>
                  )}
                  {java.map((j) => (
                    <Badge key={j.path} tone={j.major >= 17 ? 'success' : 'neutral'} icon="coffee">
                      Java {j.major} {j.vendor ? `· ${j.vendor.split(' ')[0]}` : ''}
                    </Badge>
                  ))}
                </div>
              </div>
            </Card>

            <Card className="p-6">
              <SectionTitle icon="monitor_heart" title="Мониторинг" subtitle="В реальном времени" />
              <div className="flex flex-col gap-4">
                <Meter icon="developer_board" label="Загрузка CPU" value={info.cpu.usagePercent} />
                <Meter icon="memory" label="Использование RAM" value={info.memory.usedPercent} />
                {info.gpu.some((g) => g.temperatureC != null) && (
                  <>
                    <div className="flex items-center justify-between rounded-m3-md bg-surface-container-high/60 p-3 text-sm">
                      <span className="flex items-center gap-2 text-on-surface-variant">
                        <Icon name="thermostat" className="text-[18px]" /> Температура GPU
                      </span>
                      <span className="font-medium text-on-surface">{info.gpu.find((g) => g.temperatureC != null)?.temperatureC}°C</span>
                    </div>
                  </>
                )}
                <div className="rounded-m3-md bg-surface-container-high/60 p-3 text-xs text-on-surface-variant">
                  <Icon name="info" className="mr-1 text-[14px]" />
                  Температуры CPU/GPU доступны, только если запущен монитор оборудования (например, OpenHardwareMonitor).
                </div>
              </div>
            </Card>
          </div>

          <Card className="mt-6 p-6">
            <SectionTitle
              icon="auto_fix_high"
              title="Рекомендуемые настройки"
              subtitle="Подбор RAM, JVM и графики под вашу конфигурацию"
            />
            <div className="mb-5 flex flex-wrap gap-2">
              <Segmented value={profile} onChange={(v) => setProfile(v as GraphicsProfile)} options={PROFILES.map((p) => ({ value: p.value, label: p.label, icon: p.icon }))} />
            </div>

            {rec && (
              <>
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <Stat icon="memory" label="Выделить RAM" value={formatBytes(rec.ramMb * 1048576, 0)} />
                  <Stat icon="visibility" label="Прорисовка" value={`${rec.renderDistance} чанков`} tone="secondary" />
                  <Stat icon="hub" label="Симуляция" value={`${rec.simulationDistance} чанков`} tone="tertiary" />
                  <Stat icon="speedometer" label="Макс. FPS" value={rec.maxFps === 'unlimited' ? 'Без лимита' : String(rec.maxFps)} />
                </div>

                <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="rounded-m3-md bg-surface-container-high/50 p-4">
                    <div className="mb-2 flex items-center gap-2 text-sm font-medium text-on-surface">
                      <Icon name="terminal" className="text-[18px] text-primary" /> Аргументы JVM
                    </div>
                    <pre className="whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-on-surface-variant">{rec.jvmArgs}</pre>
                  </div>
                  <div className="rounded-m3-md bg-surface-container-high/50 p-4">
                    <div className="mb-2 flex items-center gap-2 text-sm font-medium text-on-surface">
                      <Icon name="lightbulb" className="text-[18px] text-tertiary" /> Почему так
                    </div>
                    <ul className="flex flex-col gap-1.5 text-xs text-on-surface-variant">
                      {rec.reason.map((r, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Icon name="check" className="mt-0.5 text-[14px] text-primary" />
                          {r}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-end gap-3">
                  <Select
                    label="Применить к сборке"
                    value={targetInstance}
                    onChange={(v) => setTargetInstance(v)}
                    options={instances.map((i) => ({ value: i.id, label: i.name }))}
                    className="w-[260px]"
                  />
                  <Button icon="auto_fix_high" disabled={!instance} onClick={applyRecommendation}>
                    Применить рекомендации
                  </Button>
                  {instance && (
                    <span className="text-xs text-on-surface-variant">
                      Сейчас: {formatBytes(instance.ramMb * 1048576, 0)} RAM
                    </span>
                  )}
                </div>
              </>
            )}
          </Card>

          <Card className="mt-6 p-6">
            <SectionTitle icon="tune" title="Ручная настройка памяти" subtitle="Тонкая регулировка выбранной сборки" />
            {instance ? (
              <div className="max-w-xl">
                <Slider
                  label={`RAM для «${instance.name}»`}
                  value={instance.ramMb}
                  min={1024}
                  max={16384}
                  step={512}
                  onChange={async (v) => {
                    await window.claudemine.instances.update(instance.id, { ramMb: v })
                    void refreshInstances()
                  }}
                  format={(v) => formatBytes(v * 1048576, 0)}
                />
              </div>
            ) : (
              <div className="text-sm text-on-surface-variant">Нет сборок для настройки.</div>
            )}
          </Card>
        </>
      )}
    </div>
  )
}

function SpecRow({ icon, title, value, sub, meter }: { icon: string; title: string; value: string; sub?: string; meter?: number }): JSX.Element {
  return (
    <div className="rounded-m3-md bg-surface-container-high/50 p-4">
      <div className="flex items-center gap-2 text-on-surface-variant">
        <Icon name={icon} className="text-[18px]" />
        <span className="text-[11px] uppercase tracking-wide">{title}</span>
      </div>
      <div className="mt-1.5 truncate text-sm font-semibold text-on-surface" title={value}>
        {value}
      </div>
      {sub && <div className="text-[11px] text-on-surface-variant">{sub}</div>}
      {meter != null && (
        <div className="mt-2">
          <Progress value={meter / 100} />
        </div>
      )}
    </div>
  )
}

function Meter({ icon, label, value }: { icon: string; label: string; value: number }): JSX.Element {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs text-on-surface-variant">
        <span className="flex items-center gap-2">
          <Icon name={icon} className="text-[16px]" /> {label}
        </span>
        <span className="font-medium text-on-surface">{Math.round(value)}%</span>
      </div>
      <Progress value={value / 100} />
    </div>
  )
}

void IconButton

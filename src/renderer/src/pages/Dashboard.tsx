import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useApp } from '../state/store'
import { Card, SectionTitle } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { PlayerHead } from '../components/ui/Avatar'
import { Badge, Progress, Stat } from '../components/ui/Feedback'
import { Select } from '../components/ui/Controls'
import { useToast } from '../components/ui/Toast'
import { formatBytes, formatDuration, formatRelative, loaderLabel } from '../lib/format'
import type { BuildPreset, SystemInfo, UpdateInfo } from '@shared/types'

export default function Dashboard(): JSX.Element {
  const nav = useNavigate()
  const toast = useToast()
  const { defaultAccount, instances, settings, installs, launchStates } = useApp()
  const [selectedId, setSelectedId] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [metrics, setMetrics] = useState<SystemInfo | null>(null)
  const [presets, setPresets] = useState<BuildPreset[]>([])
  const [updates, setUpdates] = useState<UpdateInfo[]>([])

  const installed = useMemo(() => instances.filter((i) => i.installed), [instances])
  const current = instances.find((i) => i.id === selectedId) ?? installed[0] ?? instances[0]

  useEffect(() => {
    if (!selectedId && instances[0]) setSelectedId(instances[0].id)
  }, [instances, selectedId])

  useEffect(() => {
    window.claudemine.mods.presets().then(setPresets).catch(() => {})
    window.claudemine.app.changelog().then(setUpdates).catch(() => {})
    window.claudemine.system.info().then(setMetrics).catch(() => {})
    const unsub = window.claudemine.on.metrics(setMetrics)
    return unsub
  }, [])

  const activeInstall = Object.values(installs).find(
    (i) => i.phase !== 'done' && i.phase !== 'error' && i.phase !== 'cancelled'
  )
  const launchState = current ? launchStates[current.id] : undefined

  const play = async (): Promise<void> => {
    if (!current) {
      nav('/install')
      return
    }
    setBusy(true)
    try {
      await window.claudemine.instances.launch(current.id)
      toast.push({ kind: 'success', title: 'Запуск Minecraft', message: `${current.name} запускается...` })
    } catch (err) {
      toast.push({
        kind: 'error',
        title: 'Не удалось запустить',
        message: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setBusy(false)
    }
  }

  const ramPercent = metrics ? metrics.memory.usedPercent / 100 : 0

  return (
    <div className="flex flex-col gap-6 pb-8">
      {/* Hero */}
      <Card elevated className="relative overflow-hidden">
        <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-primary/20 blur-[90px]" />
        <div className="relative flex flex-col gap-6 p-6 lg:flex-row lg:items-center">
          <div className="flex flex-1 items-center gap-5">
            <div className="relative">
              <PlayerHead account={defaultAccount} size={84} className="rounded-m3-lg shadow-lg" />
              <span
                className={`absolute -bottom-1 -right-1 h-5 w-5 rounded-m3-full border-2 border-surface ${
                  defaultAccount ? 'bg-primary' : 'bg-outline'
                }`}
              />
            </div>
            <div className="min-w-0">
              <div className="text-xs uppercase tracking-wider text-on-surface-variant">Добро пожаловать</div>
              <h1 className="m3-display text-3xl text-on-surface">
                {defaultAccount?.username ?? 'Гость'}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {current ? (
                  <>
                    <Badge tone="primary" icon="sports_esports">
                      {current.mcVersion}
                    </Badge>
                    <Badge tone="secondary" icon="extension">
                      {loaderLabel(current.loader)}
                    </Badge>
                    <Badge tone={current.installed ? 'success' : 'warning'} icon={current.installed ? 'check_circle' : 'schedule'}>
                      {current.installed ? 'Установлена' : 'Не установлена'}
                    </Badge>
                  </>
                ) : (
                  <Badge tone="warning" icon="info">
                    Нет созданных сборок
                  </Badge>
                )}
              </div>
            </div>
          </div>

          <div className="flex w-full flex-col gap-3 lg:w-[360px]">
            {instances.length > 1 && (
              <Select
                value={selectedId}
                onChange={(v) => setSelectedId(v)}
                options={instances.map((i) => ({ value: i.id, label: `${i.name} · ${i.mcVersion}` }))}
              />
            )}
            <Button
              size="lg"
              icon={launchState?.status === 'running' ? 'stop' : 'play_arrow'}
              loading={busy}
              onClick={play}
              className="h-14 text-lg"
            >
              {launchState?.status === 'running' ? 'Игра запущена' : 'Играть'}
            </Button>
            <div className="flex gap-2">
              <Button variant="tonal" icon="tune" fullWidth onClick={() => nav('/builds')}>
                Сборки
              </Button>
              <Button variant="outlined" icon="add" fullWidth onClick={() => nav('/install')}>
                Установить
              </Button>
            </div>
          </div>
        </div>

        {activeInstall && (
          <div className="relative border-t border-outline-variant/30 bg-surface-container-low/60 px-6 py-4">
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 text-on-surface">
                <Icon name="progress_activity" className="animate-spin text-[18px] text-primary" />
                {activeInstall.message}
              </span>
              <span className="text-on-surface-variant">{Math.round(activeInstall.progress * 100)}%</span>
            </div>
            <Progress value={activeInstall.progress} />
          </div>
        )}
      </Card>

      {/* Stats row */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat
          icon="memory"
          label="ОЗУ системы"
          value={metrics ? `${(metrics.memory.totalMb / 1024).toFixed(1)} ГБ · ${metrics.memory.usedPercent}%` : '—'}
        />
        <Stat
          icon="developer_board"
          label="Процессор"
          value={metrics ? `${metrics.cpu.threads} потоков · ${metrics.cpu.usagePercent}%` : '—'}
          tone="secondary"
        />
        <Stat
          icon="schedule"
          label="Последний запуск"
          value={current?.lastLaunched ? formatRelative(current.lastLaunched) : 'ещё не запускалась'}
          tone="tertiary"
        />
        <Stat
          icon="timelapse"
          label="Время в игре"
          value={current ? formatDuration(current.totalPlaytimeMs ?? 0) : '—'}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Co-op card */}
        <Card className="p-5 xl:col-span-2">
          <SectionTitle
            icon="wifi_tethering"
            title="Совместная игра"
            subtitle="Подключение к миру второго игрока"
            action={
              <Link to="/lan">
                <Button variant="text" trailingIcon="arrow_forward" size="sm">
                  Открыть
                </Button>
              </Link>
            }
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-center gap-3 rounded-m3-md bg-surface-container-high/60 p-4">
              <span className="flex h-12 w-12 items-center justify-center rounded-m3-full bg-primary/15 text-primary">
                <Icon name="hub" className="text-[24px]" />
              </span>
              <div>
                <div className="text-sm font-medium text-on-surface">LAN-комната</div>
                <div className="text-xs text-on-surface-variant">Не активна</div>
              </div>
            </div>
            <div className="flex items-center gap-3 rounded-m3-md bg-surface-container-high/60 p-4">
              <span className="flex h-12 w-12 items-center justify-center rounded-m3-full bg-secondary/15 text-secondary">
                <Icon name="person_add" className="text-[24px]" />
              </span>
              <div>
                <div className="text-sm font-medium text-on-surface">Второй игрок</div>
                <div className="text-xs text-on-surface-variant">Ожидание приглашения</div>
              </div>
            </div>
          </div>
        </Card>

        {/* Quick perf */}
        <Card className="p-5">
          <SectionTitle icon="speed" title="Производительность" />
          <div className="flex flex-col gap-4">
            <div>
              <div className="mb-1 flex justify-between text-xs text-on-surface-variant">
                <span>Использование ОЗУ</span>
                <span>{Math.round(ramPercent * 100)}%</span>
              </div>
              <Progress value={ramPercent} />
            </div>
            {current && (
              <div className="flex items-center justify-between rounded-m3-md bg-surface-container-high/60 p-3 text-sm">
                <span className="flex items-center gap-2 text-on-surface-variant">
                  <Icon name="memory" className="text-[18px]" /> Выделено RAM
                </span>
                <span className="font-medium text-on-surface">{formatBytes(current.ramMb * 1048576, 0)}</span>
              </div>
            )}
            <Button variant="tonal" icon="tune" fullWidth onClick={() => nav('/optimizer')}>
              Быстрая настройка
            </Button>
          </div>
        </Card>
      </div>

      {/* Presets */}
      <div>
        <SectionTitle
          icon="auto_awesome"
          title="Готовые сборки"
          subtitle="Одним нажатием установите сбалансированный набор модов"
          action={
            <Link to="/mods">
              <Button variant="text" trailingIcon="arrow_forward" size="sm">
                Все сборки
              </Button>
            </Link>
          }
        />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {presets.map((p) => (
            <Card key={p.id} interactive onClick={() => nav('/mods')} className="p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-m3-md bg-gradient-to-br from-primary/25 to-secondary/20 text-primary">
                  <Icon name={p.id === 'graphics' ? 'auto_awesome' : p.id === 'fps' ? 'bolt' : 'balance'} className="text-[24px]" />
                </span>
                <div>
                  <div className="font-semibold text-on-surface">{p.name}</div>
                  <div className="text-[11px] text-on-surface-variant">{p.projects.length} модов · {loaderLabel(p.loader)}</div>
                </div>
              </div>
              <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-on-surface-variant">{p.description}</p>
            </Card>
          ))}
        </div>
      </div>

      {/* Updates */}
      <Card className="p-5">
        <SectionTitle icon="new_releases" title="Обновления лаунчера" subtitle="История версий и изменения" />
        <div className="flex flex-col gap-3">
          {updates.map((u) => (
            <div key={u.version} className="rounded-m3-md border border-outline-variant/40 bg-surface-container-high/40 p-4">
              <div className="flex items-center gap-2">
                <Badge tone={u.channel === 'stable' ? 'primary' : 'warning'}>{u.version}</Badge>
                <span className="text-xs text-on-surface-variant">{u.date}</span>
              </div>
              <pre className="mt-2 whitespace-pre-wrap font-sans text-xs leading-relaxed text-on-surface-variant">{u.notes}</pre>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}

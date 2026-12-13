import React, { useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader, Card, SectionTitle } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { Select, Slider, TextField, Switch } from '../components/ui/Controls'
import { Badge, EmptyState, Progress, Spinner } from '../components/ui/Feedback'
import { useToast } from '../components/ui/Toast'
import { useApp } from '../state/store'
import { formatBytes, formatEta, formatSpeed, loaderLabel } from '../lib/format'
import type { InstallProgress, LoaderKind, LoaderVersionInfo, McVersion } from '@shared/types'

const LOADERS: { value: LoaderKind; label: string; hint: string }[] = [
  { value: 'vanilla', label: 'Vanilla', hint: 'Официальная игра без модов' },
  { value: 'fabric', label: 'Fabric', hint: 'Лёгкий, лучшая поддержка модов' },
  { value: 'quilt', label: 'Quilt', hint: 'Форк Fabric с новыми возможностями' },
  { value: 'forge', label: 'Forge', hint: 'Классический загрузчик модов' },
  { value: 'neoforge', label: 'NeoForge', hint: 'Современный форк Forge' }
]

export default function Install(): JSX.Element {
  const toast = useToast()
  const { settings, installs, instances, refreshInstances } = useApp()

  const [versions, setVersions] = useState<McVersion[]>([])
  const [showSnapshots, setShowSnapshots] = useState(false)
  const [name, setName] = useState('Моя сборка')
  const [mcVersion, setMcVersion] = useState('')
  const [loader, setLoader] = useState<LoaderKind>('vanilla')
  const [loaderVersion, setLoaderVersion] = useState('')
  const [loaderVersions, setLoaderVersions] = useState<LoaderVersionInfo[]>([])
  const [loadingLoaders, setLoadingLoaders] = useState(false)
  const [installRoot, setInstallRoot] = useState('')
  const [ram, setRam] = useState(4096)
  const [starting, setStarting] = useState(false)
  const taskRef = useRef<string | null>(null)
  const [myTask, setMyTask] = useState<string | null>(null)

  useEffect(() => {
    window.claudemine.versions
      .list()
      .then((v) => {
        setVersions(v)
        const releases = v.filter((x) => x.type === 'release')
        if (releases[0]) setMcVersion(releases[0].id)
      })
      .catch((e) => toast.push({ kind: 'error', title: 'Не удалось загрузить версии', message: String(e) }))
  }, [toast])

  useEffect(() => {
    if (settings) {
      setInstallRoot(settings.installRoot)
      setRam(settings.defaultRamMb)
    }
  }, [settings])

  useEffect(() => {
    if (!mcVersion || loader === 'vanilla') {
      setLoaderVersions([])
      setLoaderVersion('')
      return
    }
    let cancelled = false
    setLoadingLoaders(true)
    window.claudemine.versions
      .loaders(loader, mcVersion)
      .then((list) => {
        if (cancelled) return
        setLoaderVersions(list)
        setLoaderVersion(list[0]?.version ?? '')
      })
      .catch(() => setLoaderVersions([]))
      .finally(() => !cancelled && setLoadingLoaders(false))
    return () => {
      cancelled = true
    }
  }, [loader, mcVersion])

  const versionOptions = useMemo(() => {
    const filtered = showSnapshots ? versions : versions.filter((v) => v.type === 'release')
    return filtered.slice(0, 400).map((v) => ({
      value: v.id,
      label: `${v.id}${v.type === 'release' ? '' : ` · ${v.type}`}`
    }))
  }, [versions, showSnapshots])

  const pickDisk = async (): Promise<void> => {
    const dir = await window.claudemine.app.pickDirectory('Выберите диск или папку установки', installRoot)
    if (dir) setInstallRoot(dir)
  }

  const start = async (): Promise<void> => {
    if (!mcVersion) return
    setStarting(true)
    try {
      const taskId = await window.claudemine.install.start({
        name,
        mcVersion,
        loader,
        loaderVersion: loader === 'vanilla' ? undefined : loaderVersion,
        gameDir: installRoot,
        ramMb: ram
      })
      taskRef.current = taskId
      setMyTask(taskId)
      toast.push({ kind: 'info', title: 'Установка началась', message: `${name} · ${mcVersion}${loader !== 'vanilla' ? ' / ' + loaderLabel(loader) : ''}` })
      void refreshInstances()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setStarting(false)
    }
  }

  const myInstall: InstallProgress | undefined = myTask ? installs[myTask] : undefined
  const activeList = Object.values(installs).filter((i) => i.phase !== 'done' && i.phase !== 'cancelled')

  return (
    <div className="pb-8">
      <PageHeader title="Установка Minecraft" subtitle="Создайте новую сборку с нужной версией и загрузчиком" icon="download">
        <Button variant="text" icon="refresh" size="sm" onClick={() => window.claudemine.versions.list().then(setVersions)}>
          Обновить список версий
        </Button>
      </PageHeader>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="p-6 xl:col-span-2">
          <SectionTitle icon="tune" title="Параметры сборки" subtitle="Все файлы будут установлены в выбранную папку" />

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <TextField label="Название сборки" icon="label" value={name} onChange={(e) => setName(e.target.value)} placeholder="Например: Совместная 1.20.1" />

            <Select
              label="Версия Minecraft"
              value={mcVersion}
              onChange={(v) => setMcVersion(v)}
              options={versionOptions}
            />

            <Select
              label="Загрузчик модов"
              value={loader}
              onChange={(v) => setLoader(v as LoaderKind)}
              options={LOADERS.map((l) => ({ value: l.value, label: l.label }))}
            />

            {loader === 'vanilla' ? (
              <div className="flex items-end">
                <div className="flex h-11 w-full items-center gap-2 rounded-m3-sm border border-outline-variant bg-surface-container-high px-4 text-sm text-on-surface-variant">
                  <Icon name="info" className="text-[18px]" />
                  Официальная игра без модов
                </div>
              </div>
            ) : (
              <Select
                label="Версия загрузчика"
                value={loaderVersion}
                onChange={(v) => setLoaderVersion(v)}
                options={
                  loadingLoaders
                    ? [{ value: '', label: 'Загрузка...' }]
                    : loaderVersions.length
                      ? loaderVersions.map((lv) => ({
                          value: lv.version,
                          label: `${lv.version}${lv.stable ? ' · рекомендуется' : ''}`
                        }))
                      : [{ value: '', label: 'Нет версий для этой версии MC' }]
                }
              />
            )}
          </div>

          <div className="mt-5">
            <span className="mb-1.5 block text-xs text-on-surface-variant">Папка установки (диск)</span>
            <div className="flex gap-2">
              <div className="flex h-11 flex-1 items-center gap-2 truncate rounded-m3-sm border border-outline-variant bg-surface-container-high px-3 text-sm text-on-surface">
                <Icon name="folder" className="text-[20px] text-on-surface-variant" />
                <span className="truncate">{installRoot}</span>
              </div>
              <Button variant="tonal" icon="folder_open" onClick={pickDisk}>
                Обзор
              </Button>
            </div>
            <p className="mt-1.5 text-xs text-on-surface-variant">
              Игровая директория: <span className="font-mono">{installRoot}\{name.replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase()}</span>
            </p>
          </div>

          <div className="mt-5">
            <Slider
              label="Выделяемая оперативная память"
              value={ram}
              min={1024}
              max={16384}
              step={512}
              onChange={setRam}
              format={(v) => formatBytes(v * 1048576, 0)}
            />
          </div>

          <div className="mt-6 flex items-center justify-between">
            <label className="flex items-center gap-3 text-sm text-on-surface-variant">
              <Switch checked={showSnapshots} onChange={setShowSnapshots} />
              Показывать снапшоты
            </label>
            <Button
              size="lg"
              icon="rocket_launch"
              loading={starting}
              disabled={!mcVersion || (loader !== 'vanilla' && !loaderVersion)}
              onClick={start}
            >
              Установить
            </Button>
          </div>
        </Card>

        <div className="flex flex-col gap-6">
          <Card className="p-5">
            <SectionTitle icon="downloading" title="Ход загрузки" />
            {myInstall ? (
              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <Badge tone={myInstall.phase === 'done' ? 'success' : myInstall.phase === 'error' ? 'error' : 'primary'}>
                    {phaseLabel(myInstall.phase)}
                  </Badge>
                  <span className="text-sm font-medium text-on-surface">{Math.round(myInstall.progress * 100)}%</span>
                </div>
                <Progress value={myInstall.progress} />
                <div className="text-xs text-on-surface-variant">{myInstall.message}</div>
                {myInstall.speed > 0 && (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-m3-sm bg-surface-container-high/60 p-2">
                      <div className="text-on-surface-variant">Скорость</div>
                      <div className="font-medium text-on-surface">{formatSpeed(myInstall.speed)}</div>
                    </div>
                    <div className="rounded-m3-sm bg-surface-container-high/60 p-2">
                      <div className="text-on-surface-variant">Осталось</div>
                      <div className="font-medium text-on-surface">{formatEta(myInstall.eta)}</div>
                    </div>
                  </div>
                )}
                {myInstall.error && <div className="rounded-m3-sm bg-error/10 p-3 text-xs text-error">{myInstall.error}</div>}
                <div className="flex gap-2">
                  {myInstall.phase === 'paused' ? (
                    <Button variant="tonal" icon="play_arrow" fullWidth onClick={() => window.claudemine.install.resume(myInstall.taskId)}>
                      Продолжить
                    </Button>
                  ) : (
                    <Button
                      variant="tonal"
                      icon="pause"
                      fullWidth
                      disabled={myInstall.phase === 'done' || myInstall.phase === 'error' || myInstall.phase === 'cancelled'}
                      onClick={() => window.claudemine.install.pause(myInstall.taskId)}
                    >
                      Пауза
                    </Button>
                  )}
                  <Button
                    variant="danger"
                    icon="cancel"
                    disabled={myInstall.phase === 'done' || myInstall.phase === 'cancelled'}
                    onClick={() => window.claudemine.install.cancel(myInstall.taskId)}
                  >
                    Отмена
                  </Button>
                </div>
              </div>
            ) : (
              <EmptyState icon="cloud_download" title="Нет активной установки" description="Настройте параметры и нажмите «Установить»." />
            )}
          </Card>

          {activeList.length > 1 && (
            <Card className="p-5">
              <SectionTitle icon="list" title="Другие задачи" />
              <div className="flex flex-col gap-3">
                {activeList.filter((a) => a.taskId !== myTask).map((a) => (
                  <div key={a.taskId} className="flex flex-col gap-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-on-surface">{a.message}</span>
                      <span className="text-on-surface-variant">{Math.round(a.progress * 100)}%</span>
                    </div>
                    <Progress value={a.progress} />
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="p-5">
            <SectionTitle icon="inventory_2" title="Последние сборки" />
            <div className="flex flex-col gap-2">
              {instances.slice(0, 4).map((i) => (
                <div key={i.id} className="flex items-center gap-3 rounded-m3-md bg-surface-container-high/50 p-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-m3-md bg-primary/15 text-primary">
                    <Icon name={i.installed ? 'check_circle' : 'schedule'} className="text-[18px]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-on-surface">{i.name}</div>
                    <div className="text-[11px] text-on-surface-variant">
                      {i.mcVersion} · {loaderLabel(i.loader)}
                    </div>
                  </div>
                </div>
              ))}
              {instances.length === 0 && <div className="text-sm text-on-surface-variant">Пока нет сборок.</div>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}

function phaseLabel(phase: InstallProgress['phase']): string {
  const map: Record<InstallProgress['phase'], string> = {
    queued: 'В очереди',
    manifest: 'Манифест',
    client: 'Клиент и библиотеки',
    libraries: 'Библиотеки',
    assets: 'Ресурсы',
    loader: 'Загрузчик',
    java: 'Java',
    mods: 'Моды',
    verify: 'Проверка',
    done: 'Готово',
    error: 'Ошибка',
    cancelled: 'Отменено',
    paused: 'Пауза'
  }
  return map[phase]
}

void Spinner
void IconButton

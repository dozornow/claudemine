import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { PageHeader, Card, SectionTitle } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { Badge, EmptyState, Skeleton, Spinner } from '../components/ui/Feedback'
import { Dialog } from '../components/ui/Dialog'
import { Segmented, Select, Switch, TextField } from '../components/ui/Controls'
import { useToast } from '../components/ui/Toast'
import { useApp } from '../state/store'
import { formatNumber, loaderLabel } from '../lib/format'
import type { BuildPreset, ModConflict, ModVersion, SearchHit } from '@shared/types'

type Tab = 'search' | 'installed' | 'presets' | 'conflicts'

export default function Mods(): JSX.Element {
  const toast = useToast()
  const { instances, refreshInstances } = useApp()
  const [instanceId, setInstanceId] = useState<string>('')
  const [tab, setTab] = useState<Tab>('search')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchHit[]>([])
  const [loading, setLoading] = useState(false)
  const [installing, setInstalling] = useState<string | null>(null)
  const [presets, setPresets] = useState<BuildPreset[]>([])
  const [presetDialog, setPresetDialog] = useState<BuildPreset | null>(null)
  const [accepted, setAccepted] = useState<Record<string, boolean>>({})
  const [conflicts, setConflicts] = useState<ModConflict[]>([])
  const [checking, setChecking] = useState(false)
  const [applyingLocal, setApplyingLocal] = useState<string | null>(null)
  const [copyingLocal, setCopyingLocal] = useState<string | null>(null)
  const [versionDialog, setVersionDialog] = useState<{ hit: SearchHit; versions: ModVersion[] } | null>(null)

  const instance = useMemo(() => instances.find((i) => i.id === instanceId) ?? instances[0], [instances, instanceId])

  useEffect(() => {
    if (!instanceId && instances[0]) setInstanceId(instances[0].id)
  }, [instances, instanceId])

  useEffect(() => {
    window.claudemine.mods.presets().then(setPresets).catch(() => {})
  }, [])

  const doSearch = useCallback(async () => {
    if (!instance) return
    setLoading(true)
    try {
      const hits = await window.claudemine.mods.search({
        query,
        mcVersion: instance.mcVersion,
        loader: instance.loader,
        limit: 24
      })
      setResults(hits)
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка поиска', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setLoading(false)
    }
  }, [instance, query, toast])

  useEffect(() => {
    if (tab === 'search' && instance) void doSearch()
  }, [tab, instance?.id])

  const installMod = async (hit: SearchHit, versionId?: string): Promise<void> => {
    if (!instance) return
    setInstalling(hit.id)
    try {
      const names = await window.claudemine.mods.install({ instanceId: instance.id, projectId: hit.id, versionId })
      toast.push({ kind: 'success', title: 'Установлено', message: names.join(', ') })
      void refreshInstances()
      setVersionDialog(null)
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка установки', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setInstalling(null)
    }
  }

  const openVersions = async (hit: SearchHit): Promise<void> => {
    if (!instance) return
    try {
      const versions = await window.claudemine.mods.versions(hit.id, instance.mcVersion, instance.loader)
      setVersionDialog({ hit, versions })
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка', message: String(err) })
    }
  }

  const checkConflicts = async (): Promise<void> => {
    if (!instance) return
    setChecking(true)
    try {
      const list = await window.claudemine.mods.conflicts(instance.id)
      setConflicts(list)
      toast.push({
        kind: list.length ? 'warning' : 'success',
        title: list.length ? 'Найдены конфликты' : 'Конфликтов нет',
        message: list.length ? `${list.length} проблем(ы)` : 'Все зависимости на месте'
      })
      void refreshInstances()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка', message: String(err) })
    } finally {
      setChecking(false)
    }
  }

  const applyLocal = async (p: BuildPreset): Promise<void> => {
    if (!p.sourceDir) return
    setApplyingLocal(p.id)
    try {
      const inst = await window.claudemine.instances.addLocalFolder({
        name: p.name,
        gameDir: p.sourceDir,
        mcVersion: p.mcVersion,
        ramMb: 8192
      })
      toast.push({ kind: 'success', title: 'Сборка добавлена', message: `${inst.name} (${inst.mcVersion}) готова к запуску` })
      await refreshInstances()
      setInstanceId(inst.id)
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setApplyingLocal(null)
    }
  }

  const copyLocal = async (p: BuildPreset): Promise<void> => {
    if (!instance) return
    setCopyingLocal(p.id)
    try {
      const res = await window.claudemine.mods.installLocalPreset({ instanceId: instance.id, presetId: p.id })
      toast.push({
        kind: 'success',
        title: 'Файлы скопированы',
        message: `Скопировано: ${res.installed.length}, пропущено: ${res.skipped.length}`
      })
      void refreshInstances()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка копирования', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setCopyingLocal(null)
    }
  }

  if (instances.length === 0) {
    return (
      <div className="pb-8">
        <PageHeader title="Моды и сборки" icon="extension" />
        <EmptyState icon="deployed_code" title="Нет сборок" description="Сначала создайте сборку в разделе «Установка»." />
      </div>
    )
  }

  return (
    <div className="pb-8">
      <PageHeader title="Моды и сборки" subtitle="Поиск и установка модов через Modrinth с проверкой совместимости" icon="extension">
        <Select
          value={instance?.id ?? ''}
          onChange={(v) => setInstanceId(v)}
          options={instances.map((i) => ({ value: i.id, label: `${i.name} · ${i.mcVersion}` }))}
          className="w-[260px]"
        />
      </PageHeader>

      <div className="mb-5">
        <Segmented
          value={tab}
          onChange={(v) => setTab(v as Tab)}
          options={[
            { value: 'search', label: 'Поиск модов', icon: 'search' },
            { value: 'installed', label: 'Установленные', icon: 'extension' },
            { value: 'presets', label: 'Готовые сборки', icon: 'auto_awesome' },
            { value: 'conflicts', label: 'Конфликты', icon: 'report' }
          ]}
        />
      </div>

      {instance && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-on-surface-variant">
          <Icon name="info" className="text-[16px]" />
          Совместимость: <Badge tone="primary">{instance.mcVersion}</Badge> <Badge tone="secondary">{loaderLabel(instance.loader)}</Badge>
        </div>
      )}

      {tab === 'search' && (
        <>
          <Card className="mb-5 p-4">
            <div className="flex gap-2">
              <TextField
                icon="search"
                placeholder="Название мода, например: Sodium, JEI, Create..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && doSearch()}
                className="flex-1"
              />
              <Button icon="search" onClick={doSearch} loading={loading}>
                Найти
              </Button>
            </div>
          </Card>

          {loading ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-40" />
              ))}
            </div>
          ) : results.length === 0 ? (
            <EmptyState icon="search" title="Ничего не найдено" description="Попробуйте другой запрос или проверьте фильтры версии/загрузчика." />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {results.map((hit) => (
                <Card key={hit.id} className="flex flex-col p-4">
                  <div className="flex items-start gap-3">
                    {hit.iconUrl ? (
                      <img src={hit.iconUrl} alt="" className="h-12 w-12 rounded-m3-md object-cover" />
                    ) : (
                      <span className="flex h-12 w-12 items-center justify-center rounded-m3-md bg-surface-container-high text-on-surface-variant">
                        <Icon name="extension" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold text-on-surface">{hit.name}</div>
                      <div className="text-[11px] text-on-surface-variant">{formatNumber(hit.downloads)} загрузок</div>
                    </div>
                  </div>
                  <p className="mt-3 line-clamp-3 flex-1 text-xs leading-relaxed text-on-surface-variant">{hit.description}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {hit.categories.slice(0, 3).map((c) => (
                      <Badge key={c} tone="neutral">{c}</Badge>
                    ))}
                  </div>
                  <div className="mt-4 flex gap-2">
                    <Button
                      size="sm"
                      icon="download"
                      fullWidth
                      loading={installing === hit.id}
                      onClick={() => installMod(hit)}
                    >
                      Установить
                    </Button>
                    <IconButton icon="list" label="Выбрать версию" variant="outlined" onClick={() => openVersions(hit)} />
                  </div>
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {tab === 'installed' && instance && (
        <Card className="p-5">
          <SectionTitle icon="extension" title={`Установленные моды (${instance.mods.length})`} subtitle="Включение, отключение и удаление" />
          {instance.mods.length === 0 ? (
            <EmptyState icon="extension_off" title="Модов нет" description="Установите моды во вкладке «Поиск модов»." />
          ) : (
            <div className="flex flex-col gap-2">
              {instance.mods.map((m) => (
                <div key={m.id} className="flex items-center gap-3 rounded-m3-md bg-surface-container-high/50 p-3">
                  {m.iconUrl ? (
                    <img src={m.iconUrl} alt="" className="h-10 w-10 rounded-m3-sm object-cover" />
                  ) : (
                    <span className="flex h-10 w-10 items-center justify-center rounded-m3-sm bg-surface-container-highest text-on-surface-variant">
                      <Icon name="extensions" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-on-surface">{m.name}</div>
                    <div className="truncate text-[11px] text-on-surface-variant">
                      {m.versionNumber} · {m.source === 'modrinth' ? 'Modrinth' : m.source === 'local' ? 'Локально' : m.source === 'manual' ? 'Вручную' : 'CurseForge'}
                    </div>
                  </div>
                  <Switch
                    checked={m.enabled}
                    onChange={(v) => window.claudemine.mods.toggle(instance.id, m.id, v).then(() => refreshInstances())}
                  />
                  <IconButton
                    icon="delete"
                    size="sm"
                    label="Удалить"
                    className="hover:!bg-error/15 hover:!text-error"
                    onClick={() => window.claudemine.mods.uninstall(instance.id, m.id).then(() => refreshInstances())}
                  />
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === 'presets' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {presets.map((p) => (
            <Card key={p.id} elevated className="flex flex-col p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-m3-lg bg-gradient-to-br from-primary/25 to-secondary/20 text-primary">
                  <Icon
                    name={
                      p.kind === 'local'
                        ? 'landscape'
                        : p.id === 'graphics'
                          ? 'auto_awesome'
                          : p.id === 'fps'
                            ? 'bolt'
                            : 'balance'
                    }
                    className="text-[26px]"
                  />
                </span>
                <div>
                  <div className="m3-title-md text-on-surface">{p.name}</div>
                  <div className="text-[11px] text-on-surface-variant">
                    {p.kind === 'local'
                      ? `${p.mods?.length ?? 0} модов · ${p.shaderpacks?.length ?? 0} шейдеров · ${p.resourcepacks?.length ?? 0} ресурспаков`
                      : `${loaderLabel(p.loader)} · ${p.projects.length} модов`}
                  </div>
                </div>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-on-surface-variant">{p.description}</p>

              {p.kind === 'local' && p.mcVersion && instance && instance.mcVersion !== p.mcVersion && (
                <div className="mt-3 rounded-m3-sm bg-tertiary/10 p-2 text-[11px] text-on-surface-variant">
                  Сборка для Minecraft {p.mcVersion} + Fabric. Текущая сборка: {instance.mcVersion}.
                </div>
              )}

              <div className="m3-scroll mt-4 flex max-h-40 flex-1 flex-col gap-1 text-xs">
                {p.kind === 'local' ? (
                  <>
                    {(p.mods ?? []).map((m) => (
                      <div key={m} className="flex items-start gap-2 text-on-surface-variant">
                        <Icon name="extension" className="mt-0.5 text-[14px] text-primary" />
                        <span className="truncate">{m}</span>
                      </div>
                    ))}
                    {(p.shaderpacks ?? []).map((s) => (
                      <div key={s} className="flex items-start gap-2 text-on-surface-variant">
                        <Icon name="wb_sunny" className="mt-0.5 text-[14px] text-secondary" />
                        <span className="truncate">{s}</span>
                      </div>
                    ))}
                    {(p.resourcepacks ?? []).map((r) => (
                      <div key={r} className="flex items-start gap-2 text-on-surface-variant">
                        <Icon name="palette" className="mt-0.5 text-[14px] text-tertiary" />
                        <span className="truncate">{r}</span>
                      </div>
                    ))}
                  </>
                ) : (
                  p.projects.map((proj) => (
                    <div key={proj.slug} className="flex items-start gap-2 text-on-surface-variant">
                      <Icon name="check_circle" className="mt-0.5 text-[14px] text-primary" />
                      <span>
                        <span className="text-on-surface">{proj.name}</span> — {proj.reason}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {p.kind === 'local' ? (
                <div className="mt-5 flex flex-col gap-2">
                  <Button icon="playlist_add" loading={applyingLocal === p.id} onClick={() => applyLocal(p)}>
                    Добавить как готовую сборку
                  </Button>
                  <Button
                    variant="tonal"
                    icon="content_copy"
                    disabled={!instance}
                    loading={copyingLocal === p.id}
                    onClick={() => copyLocal(p)}
                  >
                    Скопировать моды в выбранную сборку
                  </Button>
                </div>
              ) : (
                <Button
                  className="mt-5"
                  icon="auto_awesome"
                  disabled={!instance}
                  onClick={() => {
                    setPresetDialog(p)
                    setAccepted(Object.fromEntries(p.projects.map((x) => [x.slug, true])))
                  }}
                >
                  Применить к сборке
                </Button>
              )}
            </Card>
          ))}
        </div>
      )}

      {tab === 'conflicts' && instance && (
        <Card className="p-5">
          <SectionTitle
            icon="report"
            title="Проверка конфликтов"
            subtitle="Дубликаты и отсутствующие зависимости"
            action={
              <Button variant="tonal" icon="health_and_safety" loading={checking} onClick={checkConflicts}>
                Проверить
              </Button>
            }
          />
          {conflicts.length === 0 ? (
            <EmptyState icon="verified" title="Конфликтов не обнаружено" description="Запустите проверку, чтобы проанализировать зависимости модов." />
          ) : (
            <div className="flex flex-col gap-2">
              {conflicts.map((c, i) => (
                <div key={i} className="flex items-start gap-3 rounded-m3-md bg-error/10 p-3">
                  <Icon name={c.kind === 'duplicate' ? 'content_copy' : 'link_off'} className="mt-0.5 text-[20px] text-error" />
                  <div>
                    <div className="text-sm font-medium text-on-surface">{c.message}</div>
                    {c.suggestion && <div className="text-xs text-on-surface-variant">{c.suggestion}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Version picker */}
      <Dialog
        open={!!versionDialog}
        onClose={() => setVersionDialog(null)}
        title={`Версии: ${versionDialog?.hit.name ?? ''}`}
        icon="list"
        width="max-w-2xl"
      >
        {versionDialog && (
          <div className="flex flex-col gap-2">
            {versionDialog.versions.length === 0 && (
              <div className="text-sm text-on-surface-variant">Нет версий, совместимых с {instance?.mcVersion}/{instance?.loader}.</div>
            )}
            {versionDialog.versions.slice(0, 20).map((v) => (
              <div key={v.id} className="flex items-center gap-3 rounded-m3-md bg-surface-container-high/50 p-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-on-surface">{v.versionNumber}</div>
                  <div className="text-[11px] text-on-surface-variant">
                    {v.loaders.join(', ')} · {v.gameVersions.slice(0, 4).join(', ')}
                  </div>
                </div>
                <Button size="sm" icon="download" onClick={() => versionDialog && installMod(versionDialog.hit, v.id)}>
                  Установить
                </Button>
              </div>
            ))}
          </div>
        )}
      </Dialog>

      {/* Preset consent dialog */}
      <Dialog
        open={!!presetDialog}
        onClose={() => setPresetDialog(null)}
        title={`Сборка «${presetDialog?.name ?? ''}»`}
        icon="auto_awesome"
        width="max-w-xl"
        actions={
          <>
            <Button variant="text" onClick={() => setPresetDialog(null)}>Отмена</Button>
            <Button
              icon="auto_awesome"
              onClick={async () => {
                if (!presetDialog || !instance) return
                const chosen = Object.entries(accepted).filter(([, v]) => v).map(([k]) => k)
                try {
                  const res = await window.claudemine.mods.installPreset({ instanceId: instance.id, preset: presetDialog.id, acceptedProjects: chosen })
                  toast.push({
                    kind: 'success',
                    title: 'Сборка применена',
                    message: `Установлено: ${res.installed.length}, пропущено: ${res.skipped.length}`
                  })
                  setPresetDialog(null)
                  void refreshInstances()
                } catch (err) {
                  toast.push({ kind: 'error', title: 'Ошибка', message: err instanceof Error ? err.message : String(err) })
                }
              }}
            >
              Установить выбранные
            </Button>
          </>
        }
      >
        {presetDialog && (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-on-surface-variant">
              Отметьте моды, которые хотите установить. Версии автоматически подбираются под {instance?.mcVersion}/{instance?.loader}. Зависимости будут установлены автоматически.
            </p>
            <div className="flex flex-col gap-2">
              {presetDialog.projects.map((p) => (
                <label key={p.slug} className="flex items-center gap-3 rounded-m3-md bg-surface-container-high/50 p-3">
                  <Switch checked={!!accepted[p.slug]} onChange={(v) => setAccepted((a) => ({ ...a, [p.slug]: v }))} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-on-surface">{p.name}</div>
                    <div className="text-[11px] text-on-surface-variant">{p.reason}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>
        )}
      </Dialog>

      {installing && (
        <div className="fixed bottom-6 left-6 z-[80] m3-glass-strong flex items-center gap-3 rounded-m3-lg px-4 py-3 text-sm">
          <Spinner size={18} /> Установка мода...
        </div>
      )}
    </div>
  )
}

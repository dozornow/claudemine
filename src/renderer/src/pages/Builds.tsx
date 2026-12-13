import React, { useState } from 'react'
import { PageHeader, Card, SectionTitle } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { Badge, EmptyState, Progress, Stat } from '../components/ui/Feedback'
import { Dialog } from '../components/ui/Dialog'
import { Slider, TextField } from '../components/ui/Controls'
import { useToast } from '../components/ui/Toast'
import { useApp } from '../state/store'
import { formatBytes, formatDuration, formatRelative, loaderLabel } from '../lib/format'
import type { Instance } from '@shared/types'

export default function Builds(): JSX.Element {
  const toast = useToast()
  const { instances, installs, refreshInstances, launchStates } = useApp()
  const [editing, setEditing] = useState<Instance | null>(null)
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [verifyState, setVerifyState] = useState<Record<string, { busy: boolean; text?: string }>>({})

  const launch = async (inst: Instance): Promise<void> => {
    if (!inst.installed) {
      toast.push({ kind: 'warning', title: 'Сборка не установлена', message: 'Сначала завершите установку.' })
      return
    }
    try {
      await window.claudemine.instances.launch(inst.id)
      toast.push({ kind: 'success', title: 'Запуск', message: inst.name })
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка запуска', message: err instanceof Error ? err.message : String(err) })
    }
  }

  const verify = async (inst: Instance, repair: boolean): Promise<void> => {
    setVerifyState((s) => ({ ...s, [inst.id]: { busy: true, text: 'Проверка файлов...' } }))
    try {
      const res = repair ? await window.claudemine.install.repair(inst.id) : await window.claudemine.install.verify(inst.id)
      const text = res.ok
        ? `Проверено ${res.checked} файлов — всё в порядке`
        : `Найдено проблем: ${res.issues.length}. Запустите восстановление.`
      setVerifyState((s) => ({ ...s, [inst.id]: { busy: false, text } }))
      toast.push({
        kind: res.ok ? 'success' : 'warning',
        title: repair ? 'Восстановление завершено' : 'Проверка завершена',
        message: text
      })
    } catch (err) {
      setVerifyState((s) => ({ ...s, [inst.id]: { busy: false, text: 'Ошибка проверки' } }))
      toast.push({ kind: 'error', title: 'Ошибка', message: err instanceof Error ? err.message : String(err) })
    }
  }

  const remove = async (inst: Instance): Promise<void> => {
    try {
      await window.claudemine.instances.remove(inst.id)
      toast.push({ kind: 'info', title: 'Сборка удалена', message: `${inst.name} и её файлы удалены` })
      void refreshInstances()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка', message: String(err) })
    }
  }

  const duplicate = async (inst: Instance): Promise<void> => {
    try {
      await window.claudemine.instances.duplicate(inst.id)
      toast.push({ kind: 'success', title: 'Сборка скопирована', message: inst.name })
      void refreshInstances()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка', message: String(err) })
    }
  }

  const doRename = async (): Promise<void> => {
    if (!renameId) return
    await window.claudemine.instances.rename(renameId, renameValue)
    setRenameId(null)
    void refreshInstances()
  }

  const exportBuild = async (inst: Instance): Promise<void> => {
    try {
      const dest = await window.claudemine.instances.export(inst.id)
      toast.push({ kind: 'success', title: 'Экспорт завершён', message: dest })
    } catch (err) {
      toast.push({ kind: 'error', title: 'Экспорт не выполнен', message: String(err) })
    }
  }

  const importBuild = async (): Promise<void> => {
    try {
      const inst = await window.claudemine.instances.import()
      toast.push({ kind: 'success', title: 'Сборка импортирована', message: inst.name })
      void refreshInstances()
    } catch (err) {
      toast.push({ kind: 'error', title: 'Импорт не выполнен', message: String(err) })
    }
  }

  return (
    <div className="pb-8">
      <PageHeader title="Мои сборки" subtitle="Изолированные профили с отдельными модами и настройками" icon="deployed_code">
        <Button variant="tonal" icon="upload_file" size="sm" onClick={importBuild}>
          Импорт
        </Button>
      </PageHeader>

      {instances.length === 0 ? (
        <EmptyState
          icon="deployed_code"
          title="Сборок пока нет"
          description="Создайте первую сборку в разделе «Установка» — она появится здесь и будет полностью изолирована."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {instances.map((inst) => {
            const install = Object.values(installs).find((i) => i.instanceId === inst.id)
            const vs = verifyState[inst.id]
            const ls = launchStates[inst.id]
            return (
              <Card key={inst.id} elevated className="flex flex-col p-5">
                <div className="flex items-start gap-4">
                  <span className="flex h-14 w-14 items-center justify-center rounded-m3-lg bg-gradient-to-br from-primary/25 to-secondary/20 text-primary">
                    <Icon name="deployed_code" className="text-[28px]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <h3 className="m3-title-md truncate text-on-surface">{inst.name}</h3>
                      {ls?.status === 'running' && <Badge tone="success" icon="play_circle">В игре</Badge>}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      <Badge tone="primary" icon="sports_esports">{inst.mcVersion}</Badge>
                      <Badge tone="secondary" icon="extension">{loaderLabel(inst.loader)}</Badge>
                      <Badge tone={inst.installed ? 'success' : 'warning'} icon={inst.installed ? 'check_circle' : 'schedule'}>
                        {inst.installed ? 'Готова' : 'Не установлена'}
                      </Badge>
                      <Badge tone="neutral" icon="extension">{inst.mods.length} модов</Badge>
                    </div>
                  </div>
                  <IconButton icon="more_vert" size="sm" label="Экспорт" onClick={() => exportBuild(inst)} />
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <Stat icon="memory" label="RAM" value={formatBytes(inst.ramMb * 1048576, 0)} />
                  <Stat icon="timelapse" label="В игре" value={formatDuration(inst.totalPlaytimeMs ?? 0)} tone="secondary" />
                  <Stat icon="repeat" label="Запусков" value={String(inst.launchCount ?? 0)} tone="tertiary" />
                  <Stat icon="schedule" label="Последний" value={formatRelative(inst.lastLaunched)} />
                </div>

                {install && install.phase !== 'done' && install.phase !== 'error' && (
                  <div className="mt-4">
                    <Progress value={install.progress} />
                    <div className="mt-1 text-xs text-on-surface-variant">{install.message}</div>
                  </div>
                )}
                {vs?.text && <div className="mt-3 rounded-m3-sm bg-surface-container-high/60 p-2 text-xs text-on-surface-variant">{vs.text}</div>}

                <div className="mt-5 flex flex-wrap gap-2">
                  <Button icon="play_arrow" onClick={() => launch(inst)} disabled={!inst.installed}>
                    Играть
                  </Button>
                  <Button variant="tonal" icon="tune" onClick={() => setEditing(inst)}>
                    Настройки
                  </Button>
                  <IconButton icon="shield" label="Проверить файлы" variant="outlined" onClick={() => verify(inst, false)} />
                  <IconButton icon="build" label="Восстановить" variant="outlined" onClick={() => verify(inst, true)} />
                  <IconButton icon="content_copy" label="Копировать" variant="outlined" onClick={() => duplicate(inst)} />
                  <IconButton
                    icon="drive_file_rename_outline"
                    label="Переименовать"
                    variant="outlined"
                    onClick={() => {
                      setRenameId(inst.id)
                      setRenameValue(inst.name)
                    }}
                  />
                  <IconButton icon="folder_open" label="Открыть папку" variant="outlined" onClick={() => window.claudemine.app.openPath(inst.gameDir)} />
                  <IconButton
                    icon="delete"
                    label="Удалить"
                    variant="outlined"
                    className="hover:!bg-error/15 hover:!text-error"
                    onClick={() => remove(inst)}
                  />
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* Edit dialog */}
      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={`Настройки: ${editing?.name ?? ''}`}
        icon="tune"
        actions={
          <>
            <Button variant="text" onClick={() => setEditing(null)}>Отмена</Button>
            <Button
              icon="save"
              onClick={async () => {
                if (!editing) return
                await window.claudemine.instances.update(editing.id, {
                  ramMb: editing.ramMb,
                  jvmArgs: editing.jvmArgs,
                  javaPath: editing.javaPath
                })
                toast.push({ kind: 'success', title: 'Сохранено', message: editing.name })
                setEditing(null)
                void refreshInstances()
              }}
            >
              Сохранить
            </Button>
          </>
        }
      >
        {editing && (
          <div className="flex flex-col gap-5">
            <Slider
              label="Оперативная память"
              value={editing.ramMb}
              min={1024}
              max={16384}
              step={512}
              onChange={(v) => setEditing({ ...editing, ramMb: v })}
              format={(v) => formatBytes(v * 1048576, 0)}
            />
            <TextField
              label="Дополнительные аргументы JVM"
              icon="code"
              value={editing.jvmArgs}
              onChange={(e) => setEditing({ ...editing, jvmArgs: e.target.value })}
              placeholder="-XX:+UseG1GC ..."
            />
            <TextField
              label="Путь к Java (необязательно)"
              icon="coffee"
              value={editing.javaPath ?? ''}
              onChange={(e) => setEditing({ ...editing, javaPath: e.target.value })}
              placeholder="C:\\Program Files\\Java\\jdk-17\\bin\\java.exe"
            />
            <div className="rounded-m3-md bg-surface-container-high/60 p-3 text-xs text-on-surface-variant">
              <div className="font-medium text-on-surface">Игровая директория</div>
              <div className="mt-1 break-all font-mono">{editing.gameDir}</div>
            </div>
          </div>
        )}
      </Dialog>

      {/* Rename dialog */}
      <Dialog
        open={!!renameId}
        onClose={() => setRenameId(null)}
        title="Переименовать сборку"
        icon="drive_file_rename_outline"
        actions={
          <>
            <Button variant="text" onClick={() => setRenameId(null)}>Отмена</Button>
            <Button icon="check" onClick={doRename}>Сохранить</Button>
          </>
        }
      >
        <TextField label="Новое название" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} />
      </Dialog>
    </div>
  )
}

import React, { useEffect, useState } from 'react'
import { PageHeader, Card, SectionTitle } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { Segmented, Slider, Switch, TextField } from '../components/ui/Controls'
import { useToast } from '../components/ui/Toast'
import { useApp } from '../state/store'
import { ACCENTS, useTheme, type ThemeMode } from '../theme/ThemeProvider'
import { formatBytes } from '../lib/format'
import type { AppSettings, UpdateInfo } from '@shared/types'

export default function Settings(): JSX.Element {
  const toast = useToast()
  const { settings, setSettings, appInfo } = useApp()
  const theme = useTheme()
  const [draft, setDraft] = useState<AppSettings | null>(settings)
  const [changelog, setChangelog] = useState<UpdateInfo[]>([])
  const [updateMsg, setUpdateMsg] = useState('')
  const [checking, setChecking] = useState(false)

  useEffect(() => setDraft(settings), [settings])
  useEffect(() => {
    window.claudemine.app.changelog().then(setChangelog).catch(() => {})
  }, [])

  const save = async (patch: Partial<AppSettings>): Promise<void> => {
    const next = await window.claudemine.settings.set(patch)
    setSettings(next)
    setDraft(next)
  }

  const pickRoot = async (): Promise<void> => {
    const dir = await window.claudemine.app.pickDirectory('Папка для установки сборок', draft?.installRoot)
    if (dir) await save({ installRoot: dir })
  }

  const pickJava = async (): Promise<void> => {
    const file = await window.claudemine.app.pickFile([{ name: 'java.exe', extensions: ['exe'] }])
    if (file) await save({ javaPath: file })
  }

  const checkUpdates = async (): Promise<void> => {
    setChecking(true)
    try {
      const state = await window.claudemine.app.checkUpdates()
      setUpdateMsg(state.message ?? (state.status === 'available' ? `Доступна версия ${state.info?.version}` : 'Установлена последняя версия'))
    } finally {
      setChecking(false)
    }
  }

  if (!draft) return <div />

  return (
    <div className="pb-8">
      <PageHeader title="Настройки" subtitle="Язык, тема, установка, загрузки и уведомления" icon="settings" />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-6">
          <SectionTitle icon="palette" title="Внешний вид" />
          <div className="flex flex-col gap-5">
            <div>
              <div className="mb-2 text-xs text-on-surface-variant">Тема</div>
              <Segmented
                value={theme.mode}
                onChange={(v) => theme.setMode(v as ThemeMode)}
                options={[
                  { value: 'dark', label: 'Тёмная', icon: 'dark_mode' },
                  { value: 'light', label: 'Светлая', icon: 'light_mode' },
                  { value: 'gray', label: 'Серая', icon: 'gradient' },
                  { value: 'system', label: 'Системная', icon: 'contrast' }
                ]}
              />
            </div>
            <div>
              <div className="mb-2 text-xs text-on-surface-variant">Акцентный цвет</div>
              <div className="flex flex-wrap gap-3">
                {ACCENTS.map((a) => (
                  <button
                    key={a.id}
                    title={a.name}
                    onClick={() => theme.setAccent(a.id)}
                    className={`m3-focus h-10 w-10 rounded-m3-full transition-transform hover:scale-110 ${
                      theme.accent === a.id ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : ''
                    }`}
                    style={{ background: `hsl(${a.hue} 70% 60%)` }}
                  />
                ))}
              </div>
            </div>
            <div>
              <div className="mb-2 text-xs text-on-surface-variant">Язык</div>
              <Segmented
                value={draft.language}
                onChange={(v) => save({ language: v as 'ru' | 'en' })}
                options={[
                  { value: 'ru', label: 'Русский' },
                  { value: 'en', label: 'English' }
                ]}
              />
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <SectionTitle icon="folder" title="Установка и память" />
          <div className="flex flex-col gap-5">
            <div>
              <span className="mb-1.5 block text-xs text-on-surface-variant">Папка для сборок</span>
              <div className="flex gap-2">
                <div className="flex h-11 flex-1 items-center gap-2 truncate rounded-m3-sm border border-outline-variant bg-surface-container-high px-3 text-xs">
                  <Icon name="folder" className="text-[18px] text-on-surface-variant" />
                  <span className="truncate">{draft.installRoot}</span>
                </div>
                <Button variant="tonal" icon="folder_open" onClick={pickRoot}>Обзор</Button>
              </div>
            </div>
            <Slider
              label="Память по умолчанию"
              value={draft.defaultRamMb}
              min={1024}
              max={16384}
              step={512}
              onChange={(v) => setDraft({ ...draft, defaultRamMb: v })}
              format={(v) => formatBytes(v * 1048576, 0)}
            />
            <div className="flex gap-2">
              <Button variant="tonal" size="sm" icon="save" onClick={() => save({ defaultRamMb: draft.defaultRamMb })}>
                Сохранить память
              </Button>
            </div>
            <div>
              <span className="mb-1.5 block text-xs text-on-surface-variant">Путь к Java (необязательно)</span>
              <div className="flex gap-2">
                <div className="flex h-11 flex-1 items-center gap-2 truncate rounded-m3-sm border border-outline-variant bg-surface-container-high px-3 text-xs">
                  <Icon name="coffee" className="text-[18px] text-on-surface-variant" />
                  <span className="truncate">{draft.javaPath ?? 'Автоматически'}</span>
                </div>
                <Button variant="tonal" icon="folder_open" onClick={pickJava}>Выбрать</Button>
                {draft.javaPath && <IconButton icon="close" label="Сбросить" variant="outlined" onClick={() => save({ javaPath: undefined })} />}
              </div>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <SectionTitle icon="download" title="Загрузки" />
          <div className="flex flex-col gap-5">
            <Slider
              label="Потоки загрузки"
              value={draft.maxConcurrentDownloads}
              min={1}
              max={32}
              onChange={(v) => setDraft({ ...draft, maxConcurrentDownloads: v })}
            />
            <ToggleRow
              icon="update"
              title="Автоматическая проверка обновлений"
              description="Проверять обновления лаунчера при запуске"
              checked={draft.autoUpdate}
              onChange={(v) => save({ autoUpdate: v })}
            />
            <ToggleRow
              icon="extension"
              title="Следить за обновлениями модов"
              description="Проверять новые версии установленных модов"
              checked={draft.checkModUpdates}
              onChange={(v) => save({ checkModUpdates: v })}
            />
            <ToggleRow
              icon="science"
              title="Показывать снапшоты"
              description="Включать промежуточные версии Minecraft в список"
              checked={draft.showSnapshots}
              onChange={(v) => save({ showSnapshots: v })}
            />
            <Button variant="tonal" size="sm" icon="save" onClick={() => save({ maxConcurrentDownloads: draft.maxConcurrentDownloads })}>
              Применить потоки
            </Button>
          </div>
        </Card>

        <Card className="p-6">
          <SectionTitle icon="notifications" title="Уведомления" />
          <div className="flex flex-col gap-4">
            <ToggleRow
              icon="task_alt"
              title="Завершение установки"
              checked={draft.notifications.installFinished}
              onChange={(v) => save({ notifications: { ...draft.notifications, installFinished: v } })}
            />
            <ToggleRow
              icon="extension"
              title="Обновления модов"
              checked={draft.notifications.modUpdates}
              onChange={(v) => save({ notifications: { ...draft.notifications, modUpdates: v } })}
            />
            <ToggleRow
              icon="error"
              title="Ошибки установки"
              checked={draft.notifications.installErrors}
              onChange={(v) => save({ notifications: { ...draft.notifications, installErrors: v } })}
            />
            <ToggleRow
              icon="wifi_tethering"
              title="Приглашения в LAN-комнаты"
              checked={draft.notifications.lanInvites}
              onChange={(v) => save({ notifications: { ...draft.notifications, lanInvites: v } })}
            />
          </div>
        </Card>

        <Card className="p-6">
          <SectionTitle icon="dns" title="LAN и Relay" subtitle="Для игры через интернет при строгом NAT" />
          <div className="flex flex-col gap-4">
            <TextField
              label="Relay-сервер (хост)"
              icon="dns"
              value={draft.lanRelayHost ?? ''}
              onChange={(e) => setDraft({ ...draft, lanRelayHost: e.target.value })}
              placeholder="например, relay.mydomain.com"
            />
            <TextField
              label="Порт relay-сервера"
              icon="numbers"
              type="number"
              value={String(draft.lanRelayPort ?? '')}
              onChange={(e) => setDraft({ ...draft, lanRelayPort: Number(e.target.value) || undefined })}
              placeholder="25566"
            />
            <Button variant="tonal" size="sm" icon="save" onClick={() => save({ lanRelayHost: draft.lanRelayHost, lanRelayPort: draft.lanRelayPort })}>
              Сохранить relay
            </Button>
            <p className="text-xs text-on-surface-variant">
              Relay используется только если прямое соединение и UPnP недоступны. Свой relay можно запустить командой
              <span className="mx-1 rounded bg-surface-container-high px-1.5 py-0.5 font-mono">npm run relay</span>.
            </p>
          </div>
        </Card>

        <Card className="p-6">
          <SectionTitle icon="info" title="О лаунчере" />
          <div className="flex flex-col gap-3 text-sm">
            <Row label="Версия" value={appInfo?.version ?? '—'} />
            <Row label="Electron" value={appInfo?.electron ?? '—'} />
            <Row label="Node" value={appInfo?.node ?? '—'} />
            <Row label="Chrome" value={appInfo?.chrome ?? '—'} />
            <Row label="Платформа" value={`${appInfo?.platform ?? ''}`} />
            <div className="mt-2 rounded-m3-md bg-surface-container-high/50 p-3">
              <div className="mb-1 flex items-center gap-2 text-xs font-medium text-on-surface">
                <Icon name="new_releases" className="text-[16px] text-primary" /> Обновления
              </div>
              <div className="text-xs text-on-surface-variant">{updateMsg || 'Нажмите «Проверить обновления».'}</div>
            </div>
            <Button variant="tonal" icon="refresh" loading={checking} onClick={checkUpdates}>
              Проверить обновления
            </Button>
          </div>
        </Card>
      </div>

      <Card className="mt-6 p-6">
        <SectionTitle icon="history" title="История версий" subtitle="Что нового в CLAUDEMINE" />
        <div className="flex flex-col gap-3">
          {changelog.map((c) => (
            <div key={c.version} className="rounded-m3-md border border-outline-variant/40 bg-surface-container-high/40 p-4">
              <div className="flex items-center gap-2">
                <span className="rounded-m3-full bg-primary/15 px-2.5 py-1 text-[11px] font-medium text-primary">{c.version}</span>
                <span className="text-xs text-on-surface-variant">{c.date}</span>
              </div>
              <pre className="mt-2 whitespace-pre-wrap font-sans text-xs leading-relaxed text-on-surface-variant">{c.notes}</pre>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}

function ToggleRow({ icon, title, description, checked, onChange }: { icon: string; title: string; description?: string; checked: boolean; onChange(v: boolean): void }): JSX.Element {
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-10 w-10 items-center justify-center rounded-m3-md bg-surface-container-high text-on-surface-variant">
        <Icon name={icon} className="text-[20px]" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-on-surface">{title}</div>
        {description && <div className="text-xs text-on-surface-variant">{description}</div>}
      </div>
      <Switch checked={checked} onChange={onChange} />
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="flex items-center justify-between border-b border-outline-variant/20 pb-2 text-sm">
      <span className="text-on-surface-variant">{label}</span>
      <span className="font-medium text-on-surface">{value}</span>
    </div>
  )
}

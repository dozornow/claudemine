import React, { useEffect, useRef, useState } from 'react'
import { PageHeader, Card, SectionTitle } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { Badge, EmptyState, Spinner, Stat } from '../components/ui/Feedback'
import { Dialog } from '../components/ui/Dialog'
import { TextField } from '../components/ui/Controls'
import { PlayerBody, PlayerHead } from '../components/ui/Avatar'
import { useToast } from '../components/ui/Toast'
import { useApp } from '../state/store'
import { formatDuration, formatRelative } from '../lib/format'
import type { Account } from '@shared/types'
import type { DeviceCodeChallenge } from '@shared/ipc'

export default function Profile(): JSX.Element {
  const toast = useToast()
  const { accounts, defaultAccount, instances } = useApp()
  const [showMs, setShowMs] = useState(false)
  const [showOffline, setShowOffline] = useState(false)
  const [offlineName, setOfflineName] = useState('')
  const [challenge, setChallenge] = useState<DeviceCodeChallenge | null>(null)
  const [polling, setPolling] = useState(false)
  const pollRef = useRef(false)

  const totalPlaytime = instances.reduce((a, i) => a + (i.totalPlaytimeMs ?? 0), 0)
  const totalLaunches = instances.reduce((a, i) => a + (i.launchCount ?? 0), 0)
  const totalMods = instances.reduce((a, i) => a + i.mods.length, 0)

  useEffect(() => {
    return () => {
      pollRef.current = false
    }
  }, [])

  const startMs = async (): Promise<void> => {
    setShowMs(true)
    try {
      const ch = await window.claudemine.accounts.msStart()
      setChallenge(ch)
      setPolling(true)
      pollRef.current = true
      await window.claudemine.app.openExternal(ch.verificationUri)
      pollLoop(ch)
    } catch (err) {
      setShowMs(false)
      toast.push({ kind: 'error', title: 'Ошибка входа', message: err instanceof Error ? err.message : String(err) })
    }
  }

  const pollLoop = async (ch: DeviceCodeChallenge): Promise<void> => {
    const interval = Math.max(3, ch.interval) * 1000
    const deadline = Date.now() + ch.expiresIn * 1000
    while (pollRef.current && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, interval))
      if (!pollRef.current) return
      try {
        const acc = await window.claudemine.accounts.msPoll(ch.flowId)
        if (acc) {
          pollRef.current = false
          setPolling(false)
          setShowMs(false)
          setChallenge(null)
          toast.push({ kind: 'success', title: 'Вход выполнен', message: `Профиль: ${acc.username}` })
          return
        }
      } catch (err) {
        pollRef.current = false
        setPolling(false)
        toast.push({ kind: 'error', title: 'Ошибка входа', message: err instanceof Error ? err.message : String(err) })
        return
      }
    }
  }

  const cancelMs = async (): Promise<void> => {
    pollRef.current = false
    if (challenge) await window.claudemine.accounts.msCancel(challenge.flowId)
    setPolling(false)
    setShowMs(false)
    setChallenge(null)
  }

  const addOffline = async (): Promise<void> => {
    try {
      const acc = await window.claudemine.accounts.addOffline(offlineName)
      setShowOffline(false)
      setOfflineName('')
      toast.push({ kind: 'success', title: 'Локальный профиль создан', message: acc.username })
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка', message: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <div className="pb-8">
      <PageHeader title="Профиль игрока" subtitle="Аккаунты Microsoft и локальные профили" icon="account_circle">
        <Button variant="outlined" icon="person_add" size="sm" onClick={() => setShowOffline(true)}>
          Локальный профиль
        </Button>
        <Button icon="login" size="sm" onClick={startMs}>
          Войти через Microsoft
        </Button>
      </PageHeader>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card elevated className="relative overflow-hidden p-6">
          <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-primary/20 blur-[80px]" />
          <div className="relative flex flex-col items-center text-center">
            <PlayerBody account={defaultAccount} height={180} />
            <h2 className="m3-display mt-2 text-2xl text-on-surface">{defaultAccount?.username ?? 'Гость'}</h2>
            <div className="mt-2 flex items-center gap-2">
              {defaultAccount ? (
                <Badge tone={defaultAccount.kind === 'microsoft' ? 'primary' : 'secondary'} icon={defaultAccount.kind === 'microsoft' ? 'verified' : 'person'}>
                  {defaultAccount.kind === 'microsoft' ? 'Microsoft' : 'Локальный'}
                </Badge>
              ) : (
                <Badge tone="warning" icon="info">Профиль не выбран</Badge>
              )}
            </div>
            {defaultAccount && (
              <div className="mt-3 w-full rounded-m3-md bg-surface-container-high/60 p-3 text-left">
                <div className="text-[11px] uppercase tracking-wide text-on-surface-variant">UUID</div>
                <div className="mt-0.5 break-all font-mono text-[11px] text-on-surface">{defaultAccount.uuid}</div>
              </div>
            )}
          </div>
        </Card>

        <div className="flex flex-col gap-6 xl:col-span-2">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat icon="timelapse" label="Всего в игре" value={formatDuration(totalPlaytime)} />
            <Stat icon="rocket_launch" label="Запусков" value={String(totalLaunches)} tone="secondary" />
            <Stat icon="extension" label="Модов" value={String(totalMods)} tone="tertiary" />
            <Stat icon="deployed_code" label="Сборок" value={String(instances.length)} />
          </div>

          <Card className="p-5">
            <SectionTitle icon="manage_accounts" title="Аккаунты" subtitle="Можно хранить несколько профилей" />
            {accounts.length === 0 ? (
              <EmptyState icon="person_off" title="Нет аккаунтов" description="Войдите через Microsoft или создайте локальный профиль." />
            ) : (
              <div className="flex flex-col gap-2">
                {accounts.map((a) => (
                  <AccountRow
                    key={a.id}
                    account={a}
                    isDefault={defaultAccount?.id === a.id}
                    onSetDefault={() => window.claudemine.accounts.setDefault(a.id)}
                    onRefresh={() => window.claudemine.accounts.refresh(a.id).then(() => toast.push({ kind: 'success', title: 'Сессия обновлена', message: a.username })).catch((e) => toast.push({ kind: 'error', title: 'Ошибка', message: String(e) }))}
                    onRemove={() => window.claudemine.accounts.remove(a.id)}
                  />
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5">
            <SectionTitle icon="history" title="История запусков" subtitle="Последние сессии по сборкам" />
            {instances.filter((i) => i.lastLaunched).length === 0 ? (
              <div className="text-sm text-on-surface-variant">Сборки ещё не запускались.</div>
            ) : (
              <div className="flex flex-col gap-2">
                {instances
                  .filter((i) => i.lastLaunched)
                  .sort((a, b) => (b.lastLaunched ?? 0) - (a.lastLaunched ?? 0))
                  .map((i) => (
                    <div key={i.id} className="flex items-center gap-3 rounded-m3-md bg-surface-container-high/50 p-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-m3-sm bg-primary/15 text-primary">
                        <Icon name="sports_esports" className="text-[18px]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-on-surface">{i.name}</div>
                        <div className="text-[11px] text-on-surface-variant">
                          {i.mcVersion} · {i.launchCount} запусков · {formatDuration(i.totalPlaytimeMs ?? 0)}
                        </div>
                      </div>
                      <span className="text-[11px] text-on-surface-variant">{formatRelative(i.lastLaunched)}</span>
                    </div>
                  ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Microsoft login dialog */}
      <Dialog
        open={showMs}
        onClose={cancelMs}
        title="Вход через Microsoft"
        icon="login"
        dismissible={false}
        actions={<Button variant="text" onClick={cancelMs}>Отмена</Button>}
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-on-surface-variant">
            Откроется страница Microsoft. Введите показанный ниже код и подтвердите вход. Лаунчер не получает ваш пароль.
          </p>
          {challenge ? (
            <>
              <div className="flex items-center justify-center gap-3 rounded-m3-lg border border-primary/40 bg-primary/10 p-5">
                <span className="font-mono text-3xl font-bold tracking-[0.2em] text-primary">{challenge.userCode}</span>
                <IconButton icon="content_copy" label="Копировать код" onClick={() => navigator.clipboard.writeText(challenge.userCode)} />
              </div>
              <Button
                variant="outlined"
                icon="open_in_new"
                fullWidth
                onClick={() => window.claudemine.app.openExternal(challenge.verificationUri)}
              >
                Открыть страницу входа
              </Button>
              <div className="flex items-center justify-center gap-2 text-xs text-on-surface-variant">
                {polling && <Spinner size={14} />} Ожидание подтверждения...
              </div>
            </>
          ) : (
            <div className="flex items-center justify-center py-6">
              <Spinner size={28} className="text-primary" />
            </div>
          )}
        </div>
      </Dialog>

      {/* Offline dialog */}
      <Dialog
        open={showOffline}
        onClose={() => setShowOffline(false)}
        title="Локальный профиль"
        icon="person_add"
        actions={
          <>
            <Button variant="text" onClick={() => setShowOffline(false)}>Отмена</Button>
            <Button icon="check" onClick={addOffline} disabled={!offlineName.trim()}>Создать</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <TextField label="Ник" icon="badge" value={offlineName} onChange={(e) => setOfflineName(e.target.value)} placeholder="Player123" />
          <div className="rounded-m3-md bg-tertiary/10 p-3 text-xs text-on-surface-variant">
            <div className="flex items-center gap-2 font-medium text-tertiary">
              <Icon name="info" className="text-[16px]" /> Для одиночной игры и локальных серверов
            </div>
            <p className="mt-1 leading-relaxed">
              Локальный профиль подходит для игры в одиночку, на своём сервере и в LAN. Для официальных серверов
              (Hypixel и т. п.) нужен вход через Microsoft с купленной игрой.
            </p>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

function AccountRow({
  account,
  isDefault,
  onSetDefault,
  onRefresh,
  onRemove
}: {
  account: Account
  isDefault: boolean
  onSetDefault(): void
  onRefresh(): void
  onRemove(): void
}): JSX.Element {
  return (
    <div className={`flex items-center gap-3 rounded-m3-md p-3 ${isDefault ? 'bg-primary/10 ring-1 ring-primary/30' : 'bg-surface-container-high/50'}`}>
      <PlayerHead account={account} size={44} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-on-surface">{account.username}</span>
          {isDefault && <Badge tone="primary" icon="star">Основной</Badge>}
        </div>
        <div className="truncate text-[11px] text-on-surface-variant">
          {account.kind === 'microsoft' ? 'Microsoft' : 'Локальный'} · {account.uuid}
        </div>
      </div>
      {!isDefault && (
        <IconButton icon="star_border" label="Сделать основным" variant="outlined" onClick={onSetDefault} />
      )}
      {account.kind === 'microsoft' && <IconButton icon="refresh" label="Обновить сессию" variant="outlined" onClick={onRefresh} />}
      <IconButton icon="delete" label="Удалить" variant="outlined" className="hover:!bg-error/15 hover:!text-error" onClick={onRemove} />
    </div>
  )
}

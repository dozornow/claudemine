import React, { useEffect, useState } from 'react'
import { PageHeader, Card, SectionTitle } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { Badge, EmptyState, Spinner } from '../components/ui/Feedback'
import { TextField } from '../components/ui/Controls'
import { useToast } from '../components/ui/Toast'
import { useApp } from '../state/store'
import type { LanRoom, LanWorld } from '@shared/types'

export default function Lan(): JSX.Element {
  const toast = useToast()
  const { defaultAccount, instances } = useApp()
  const [worlds, setWorlds] = useState<LanWorld[]>([])
  const [room, setRoom] = useState<LanRoom | null>(null)
  const [scanning, setScanning] = useState(false)
  const [code, setCode] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [busy, setBusy] = useState(false)
  const mcVersion = instances[0]?.mcVersion ?? ''

  useEffect(() => {
    const u1 = window.claudemine.on.lanWorlds(setWorlds)
    const u2 = window.claudemine.on.lanRoom(setRoom)
    window.claudemine.lan.getRoom().then(setRoom).catch(() => {})
    return () => {
      u1()
      u2()
    }
  }, [])

  useEffect(() => {
    window.claudemine.lan
      .scanStart()
      .then(() => setScanning(true))
      .catch(() => {})
    return () => {
      void window.claudemine.lan.scanStop()
    }
  }, [])

  const toggleScan = async (): Promise<void> => {
    if (scanning) {
      await window.claudemine.lan.scanStop()
      setScanning(false)
    } else {
      await window.claudemine.lan.scanStart()
      setScanning(true)
    }
  }

  const host = async (world: LanWorld): Promise<void> => {
    setBusy(true)
    try {
      const r = await window.claudemine.lan.host(world, mcVersion)
      setRoom(r)
      toast.push({ kind: 'success', title: 'Комната создана', message: `Мир «${world.motd}» доступен для подключения` })
    } catch (err) {
      toast.push({ kind: 'error', title: 'Не удалось создать комнату', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const join = async (): Promise<void> => {
    if (!code.trim()) return
    setConnecting(true)
    try {
      const r = await window.claudemine.lan.join(code.trim(), mcVersion)
      setRoom(r)
      toast.push({ kind: 'success', title: 'Подключение', message: `Подключитесь в игре к 127.0.0.1:${r.localPort}` })
    } catch (err) {
      toast.push({ kind: 'error', title: 'Не удалось подключиться', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setConnecting(false)
    }
  }

  const leave = async (): Promise<void> => {
    await window.claudemine.lan.leave()
    setRoom(null)
  }

  const copy = async (text: string, label: string): Promise<void> => {
    await navigator.clipboard.writeText(text)
    toast.push({ kind: 'info', title: 'Скопировано', message: label })
  }

  const networkLabel: Record<LanRoom['network'], { text: string; tone: 'primary' | 'secondary' | 'warning' }> = {
    lan: { text: 'Локальная сеть', tone: 'primary' },
    direct: { text: 'Интернет (прямое соединение)', tone: 'secondary' },
    relay: { text: 'Через relay', tone: 'warning' }
  }

  return (
    <div className="pb-8">
      <PageHeader
        title="Совместная игра"
        subtitle="Играйте в мире друг друга через локальную сеть или интернет"
        icon="wifi_tethering"
      >
        <Button variant="text" icon={scanning ? 'stop_circle' : 'search'} size="sm" onClick={toggleScan}>
          {scanning ? 'Остановить поиск' : 'Искать миры'}
        </Button>
      </PageHeader>

      {room && (
        <Card elevated className="mb-6 overflow-hidden">
          <div className="flex flex-col gap-4 p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                <span className="flex h-14 w-14 items-center justify-center rounded-m3-lg bg-gradient-to-br from-primary/25 to-secondary/20 text-primary">
                  <Icon name="hub" className="text-[28px]" />
                </span>
                <div>
                  <div className="m3-title-md text-on-surface">{room.worldName}</div>
                  <div className="text-xs text-on-surface-variant">Хост: {room.hostName} · {room.mcVersion}</div>
                </div>
              </div>
              <Badge tone={networkLabel[room.network].tone} icon="wifi">
                {networkLabel[room.network].text}
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <InfoTile icon="circle" label="Статус" value={room.state === 'connected' ? 'Подключено' : room.state === 'hosting' ? 'Хостинг' : 'Ожидание'} />
              <InfoTile icon="group" label="Игроков" value={String(room.players)} />
              <InfoTile icon="sports_esports" label="Версия" value={room.mcVersion || '—'} />
              <InfoTile icon="lan" label="Порт" value={String(room.localPort)} />
            </div>

            <div>
              <div className="mb-1.5 text-xs text-on-surface-variant">
                {room.network === 'lan' || room.network === 'direct' ? 'Код приглашения (отправьте второму игроку)' : 'Код комнаты'}
              </div>
              <div className="flex gap-2">
                <div className="flex h-11 flex-1 items-center gap-2 overflow-hidden rounded-m3-sm border border-outline-variant bg-surface-container-high px-3">
                  <Icon name="key" className="text-[18px] text-on-surface-variant" />
                  <span className="truncate font-mono text-xs text-on-surface">{room.code}</span>
                </div>
                <Button variant="tonal" icon="content_copy" onClick={() => copy(room.code, 'Код комнаты скопирован')}>
                  Копировать
                </Button>
                <Button variant="outlined" icon="share" onClick={() => copy(room.code, 'Код готов к отправке')}>
                  Пригласить
                </Button>
              </div>
            </div>

            <div className="rounded-m3-md bg-primary/10 p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-primary">
                <Icon name="sports_esports" className="text-[18px]" />
                {room.network === 'lan' || room.network === 'direct' ? 'Инструкция для второго игрока' : 'Инструкция для игрока'}
              </div>
              <ol className="mt-2 list-inside list-decimal space-y-1 text-xs text-on-surface-variant">
                {room.network === 'lan' || room.network === 'direct' ? (
                  <>
                    <li>Оба игрока запускают Minecraft одной версии ({room.mcVersion}).</li>
                    <li>Второй игрок в лаунчере вставляет код комнаты и нажимает «Подключиться».</li>
                    <li>В игре: Сетевая игра → Прямое подключение → адрес появится после подключения.</li>
                  </>
                ) : (
                  <>
                    <li>Второй игрок вставляет код комнаты и нажимает «Подключиться».</li>
                    <li>Соединение идёт через relay-сервер (укажите его в Настройках).</li>
                    <li>В игре: Прямое подключение → 127.0.0.1:{room.localPort}.</li>
                  </>
                )}
              </ol>
            </div>

            <div className="flex gap-2">
              <Button variant="danger" icon="logout" onClick={leave}>
                Закрыть комнату
              </Button>
            </div>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <SectionTitle
            icon="travel_explore"
            title="Найденные LAN-миры"
            subtitle={scanning ? 'Поиск в локальной сети...' : 'Поиск остановлен'}
            action={scanning ? <Spinner size={18} className="text-primary" /> : undefined}
          />
          {worlds.length === 0 ? (
            <EmptyState
              icon="portable_wifi_off"
              title="Миры не обнаружены"
              description="Откройте свой мир в Minecraft и выберите «Открыть для сети» в меню паузы (Esc). Мир появится здесь."
            />
          ) : (
            <div className="flex flex-col gap-2">
              {worlds.map((w) => (
                <div key={`${w.hostIp}:${w.port}`} className="flex items-center gap-3 rounded-m3-md bg-surface-container-high/50 p-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-m3-sm bg-primary/15 text-primary">
                    <Icon name="public" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-on-surface">{w.motd}</div>
                    <div className="text-[11px] text-on-surface-variant">
                      {w.hostIp}:{w.port}
                    </div>
                  </div>
                  <Button size="sm" icon="send" disabled={busy} onClick={() => host(w)}>
                    Создать комнату
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <SectionTitle icon="login" title="Подключиться к комнате" subtitle="Вставьте код, полученный от второго игрока" />
          <div className="flex flex-col gap-3">
            <TextField
              icon="key"
              placeholder="CM1-..."
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && join()}
            />
            <Button icon="login" loading={connecting} onClick={join} disabled={!code.trim()}>
              Подключиться
            </Button>
            <div className="rounded-m3-md bg-surface-container-high/50 p-3 text-xs text-on-surface-variant">
              <div className="flex items-center gap-2 font-medium text-on-surface">
                <Icon name="lock" className="text-[16px]" /> Безопасность
              </div>
              <p className="mt-1 leading-relaxed">
                Соединение защищено общим секретом из кода комнаты. Посторонние без кода подключиться не смогут.
                Для интернет-игры лаунчер автоматически открывает порт (UPnP); если роутер не поддерживает UPnP,
                используется relay-сервер из настроек.
              </p>
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}

function InfoTile({ icon, label, value }: { icon: string; label: string; value: string }): JSX.Element {
  return (
    <div className="flex items-center gap-2 rounded-m3-md bg-surface-container-high/60 p-3">
      <Icon name={icon} className="text-[18px] text-on-surface-variant" />
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-wide text-on-surface-variant">{label}</div>
        <div className="truncate text-sm font-medium text-on-surface">{value}</div>
      </div>
    </div>
  )
}

void IconButton

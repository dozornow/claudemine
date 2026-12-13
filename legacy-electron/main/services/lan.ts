import dgram from 'node:dgram'
import net from 'node:net'
import os from 'node:os'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import { getSettings } from '../core/store'
import { addPortMapping, removePortMapping, localIpv4 } from './upnp'
import type { LanRoom, LanWorld, LanState } from '../../shared/types'

const LAN_MULTICAST_ADDR = '224.0.2.60'
const LAN_MULTICAST_PORT = 4445

interface RoomCodePayload {
  v: 1
  ip: string
  port: number
  tok: string
  name: string
  ver: string
  network: 'lan' | 'direct' | 'relay'
  relay?: { host: string; port: number; room: string }
}

function encodeCode(payload: RoomCodePayload): string {
  return `CM1-${Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url')}`
}

function decodeCode(code: string): RoomCodePayload {
  const clean = code.trim().replace(/^CM1-/, '')
  const json = Buffer.from(clean, 'base64url').toString('utf-8')
  const parsed = JSON.parse(json) as RoomCodePayload
  if (!parsed?.ip || !parsed?.port) throw new Error('Неверный код комнаты')
  return parsed
}

const HANDSHAKE = 'CLAUDEMINE1'

/**
 * LAN / co-op networking.
 *
 * - Discovers worlds opened to LAN via Minecraft's UDP multicast beacon.
 * - Hosts a real TCP tunnel: external clients are piped to the local
 *   Minecraft LAN port, guarded by a shared-secret handshake.
 * - Opens the port automatically through UPnP where possible, and supports
 *   a self-hosted relay server as a fallback for strict NATs.
 */
class LanService extends EventEmitter {
  private worldSock: dgram.Socket | null = null
  private worlds = new Map<string, LanWorld>()
  private room: LanRoom | null = null

  private hostServer: net.Server | null = null
  private hostToken = ''
  private hostTargetPort = 0
  private hostExternalPort = 0
  private nativeSockets = new Set<net.Socket>()

  private guestServer: net.Server | null = null
  private guestSockets = new Set<net.Socket>()
  private guestTarget: RoomCodePayload | null = null

  private state: LanState = 'idle'

  getState(): LanState {
    return this.state
  }

  private setState(s: LanState): void {
    this.state = s
    this.emit('state', s)
  }

  // --- Discovery ----------------------------------------------------------

  startScan(): void {
    if (this.worldSock) return
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    this.worldSock = sock
    sock.on('error', () => {
      /* ignore */
    })
    sock.on('message', (msg, rinfo) => {
      const text = msg.toString('utf-8')
      const motd = text.match(/\[MOTD\](.*?)\[\/MOTD\]/s)?.[1] ?? 'Неизвестный мир'
      const port = Number(text.match(/\[AD\](\d+)\[\/AD\]/)?.[1] ?? 0)
      if (!port) return
      const key = `${rinfo.address}:${port}`
      this.worlds.set(key, { motd: motd.trim(), hostIp: rinfo.address, port })
      this.emit('worlds', this.listWorlds())
    })
    try {
      sock.bind(LAN_MULTICAST_PORT, () => {
        try {
          sock.addMembership(LAN_MULTICAST_ADDR)
          sock.setBroadcast(true)
        } catch {
          /* ignore */
        }
      })
    } catch {
      /* ignore */
    }
    this.setState('scanning')
  }

  stopScan(): void {
    if (this.worldSock) {
      try {
        this.worldSock.close()
      } catch {
        /* ignore */
      }
      this.worldSock = null
    }
    if (!this.room) this.setState('idle')
  }

  listWorlds(): LanWorld[] {
    return [...this.worlds.values()]
  }

  // --- Hosting ------------------------------------------------------------

  async host(world: LanWorld, mcVersion = '', hostName = 'Игрок'): Promise<LanRoom> {
    await this.stopHosting()
    this.hostToken = crypto.randomBytes(4).toString('hex')
    this.hostTargetPort = world.port

    this.hostServer = net.createServer((socket) => this.acceptHostClient(socket))
    await new Promise<void>((resolve, reject) => {
      this.hostServer!.once('error', reject)
      this.hostServer!.listen(0, '0.0.0.0', () => resolve())
    })
    const addr = this.hostServer!.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    this.hostExternalPort = port

    let network: LanRoom['network'] = 'lan'
    let codeIp = localIpv4()[0] ?? '127.0.0.1'
    let relay: RoomCodePayload['relay'] | undefined

    // Try to open the port for internet play.
    const lanIp = localIpv4()[0]
    if (lanIp) {
      this.setState('connecting')
      const map = await addPortMapping({
        externalPort: port,
        internalPort: port,
        internalIp: lanIp,
        protocol: 'TCP',
        description: `CLAUDEMINE ${world.motd}`.slice(0, 60)
      })
      if (map.ok && map.externalIp) {
        network = 'direct'
        codeIp = map.externalIp
      } else {
        const settings = getSettings()
        if (settings.lanRelayHost && settings.lanRelayPort) {
          network = 'relay'
          codeIp = settings.lanRelayHost
          relay = { host: settings.lanRelayHost, port: settings.lanRelayPort, room: this.hostToken }
        }
      }
    }

    const code = encodeCode({
      v: 1,
      ip: codeIp,
      port,
      tok: this.hostToken,
      name: world.motd,
      ver: mcVersion,
      network,
      relay
    })

    this.room = {
      id: this.hostToken,
      code,
      worldName: world.motd,
      hostName,
      mcVersion,
      localPort: port,
      state: network === 'lan' ? 'hosting' : 'connected',
      players: 1,
      network,
      peers: [],
      createdAt: Date.now()
    }
    this.setState('hosting')
    this.emitRoom()
    return this.room
  }

  private acceptHostClient(socket: net.Socket): void {
    let buffered = Buffer.alloc(0)
    let handshook = false
    const onData = (chunk: Buffer): void => {
      if (handshook) return
      buffered = Buffer.concat([buffered, chunk])
      const idx = buffered.indexOf(0x0a)
      if (idx < 0) {
        if (buffered.length > 256) socket.destroy()
        return
      }
      const line = buffered.slice(0, idx).toString('utf-8').trim()
      const rest = buffered.slice(idx + 1)
      socket.removeListener('data', onData)
      if (line !== `${HANDSHAKE} ${this.hostToken}`) {
        socket.destroy()
        return
      }
      handshook = true
      // Connect to the local Minecraft LAN port and pipe both ways.
      const upstream = net.connect(this.hostTargetPort, '127.0.0.1')
      if (rest.length) upstream.write(rest)
      upstream.on('connect', () => {
        socket.pipe(upstream)
        upstream.pipe(socket)
        if (this.room) {
          this.room.players = this.nativeSockets.size + 2
          this.room.peers = [
            ...this.room.peers.filter((p) => p.role === 'host'),
            {
              id: crypto.randomUUID(),
              name: 'Гость',
              role: 'guest',
              connected: true
            }
          ]
          this.emitRoom()
        }
      })
      const cleanup = (): void => {
        this.nativeSockets.delete(socket)
        upstream.destroy()
        socket.destroy()
      }
      upstream.on('error', cleanup)
      socket.on('close', () => upstream.destroy())
      upstream.on('close', () => socket.destroy())
      this.nativeSockets.add(socket)
    }
    socket.on('data', onData)
    socket.on('error', () => socket.destroy())
    socket.setTimeout(15000, () => socket.destroy())
  }

  // --- Joining ------------------------------------------------------------

  async join(code: string, mcVersion = ''): Promise<LanRoom> {
    await this.stopGuesting()
    const payload = decodeCode(code)
    this.guestTarget = payload

    // Local entry point the Minecraft client connects to.
    const preferredLocalPort = 25565
    this.guestServer = net.createServer((socket) => this.acceptGuestClient(socket))
    const listenPort = await new Promise<number>((resolve) => {
      const tryListen = (p: number): void => {
        this.guestServer!.once('error', () => tryListen(0))
        this.guestServer!.listen(p, '127.0.0.1', () => {
          const a = this.guestServer!.address()
          resolve(typeof a === 'object' && a ? a.port : p)
        })
      }
      tryListen(preferredLocalPort)
    })

    this.room = {
      id: crypto.randomUUID(),
      code,
      worldName: payload.name,
      hostName: payload.name,
      mcVersion: mcVersion || payload.ver,
      localPort: listenPort,
      state: 'connecting',
      players: 2,
      network: payload.network,
      peers: [
        { id: 'host', name: payload.name, role: 'host', connected: false },
        { id: 'me', name: 'Я', role: 'guest', connected: true }
      ],
      createdAt: Date.now()
    }
    this.setState('connecting')
    this.emitRoom()
    return this.room
  }

  private acceptGuestClient(socket: net.Socket): void {
    const target = this.guestTarget
    if (!target) {
      socket.destroy()
      return
    }
    const tryConnect = (host: string, port: number, onFail: () => void): void => {
      const upstream = net.connect(port, host)
      const fail = (): void => {
        upstream.destroy()
        onFail()
      }
      upstream.once('error', fail)
      upstream.setTimeout(8000, fail)
      upstream.once('connect', () => {
        upstream.setTimeout(0)
        upstream.removeListener('error', fail)
        upstream.write(`${HANDSHAKE} ${target.tok}\n`)
        socket.pipe(upstream)
        upstream.pipe(socket)
        this.markConnected()
      })
    }

    const relayFallback = (): void => {
      if (target.relay) {
        const upstream = net.connect(target.relay.port, target.relay.host)
        upstream.once('connect', () => {
          upstream.write(`JOIN ${target.relay!.room}\n`)
          socket.pipe(upstream)
          upstream.pipe(socket)
          this.markConnected()
        })
        upstream.once('error', () => socket.destroy())
      } else {
        socket.destroy()
      }
    }

    tryConnect(target.ip, target.port, relayFallback)
    this.guestSockets.add(socket)
    socket.on('close', () => this.guestSockets.delete(socket))
  }

  private markConnected(): void {
    if (!this.room) return
    this.room.state = 'connected'
    this.setConnected()
    this.emitRoom()
  }

  private setConnected(): void {
    if (this.room) this.room.state = 'connected'
    this.setState('connected')
  }

  private emitRoom(): void {
    this.emit('room', this.room)
  }

  getRoom(): LanRoom | null {
    return this.room
  }

  async leave(): Promise<void> {
    await this.stopHosting()
    await this.stopGuesting()
    this.room = null
    this.setState(this.worldSock ? 'scanning' : 'idle')
    this.emit('room', null)
  }

  private async stopHosting(): Promise<void> {
    for (const s of this.nativeSockets) s.destroy()
    this.nativeSockets.clear()
    if (this.hostServer) {
      await new Promise<void>((resolve) => this.hostServer!.close(() => resolve()))
      this.hostServer = null
    }
    if (this.hostExternalPort) {
      await removePortMapping(this.hostExternalPort, 'TCP').catch(() => {})
      this.hostExternalPort = 0
    }
    if (this.room?.network !== 'relay') {
      /* room cleared by caller */
    }
  }

  private async stopGuesting(): Promise<void> {
    for (const s of this.guestSockets) s.destroy()
    this.guestSockets.clear()
    if (this.guestServer) {
      await new Promise<void>((resolve) => this.guestServer!.close(() => resolve()))
      this.guestServer = null
    }
    this.guestTarget = null
  }
}

export const lanService = new LanService()

/**
 * Standalone relay server (run with `npm run relay`).
 * Pairs HOST/JOIN clients by room id and pipes bytes between them.
 * Useful when both players are behind symmetric NAT without UPnP.
 */
export function startRelayServer(port: number): net.Server {
  const rooms = new Map<string, net.Socket>()
  const server = net.createServer((socket) => {
    socket.once('data', (chunk) => {
      const line = chunk.toString('utf-8').split('\n')[0].trim()
      const [cmd, room] = line.split(/\s+/)
      if (cmd === 'HOST' && room) {
        rooms.set(room, socket)
        socket.on('close', () => rooms.delete(room))
        socket.on('error', () => socket.destroy())
      } else if (cmd === 'JOIN' && room) {
        const host = rooms.get(room)
        if (!host) {
          socket.destroy()
          return
        }
        rooms.delete(room)
        const rest = chunk.slice(chunk.indexOf(0x0a) + 1)
        if (rest.length) host.write(rest)
        host.pipe(socket)
        socket.pipe(host)
        const close = (): void => {
          host.destroy()
          socket.destroy()
        }
        socket.on('close', close)
        host.on('close', close)
        socket.on('error', close)
        host.on('error', close)
      } else {
        socket.destroy()
      }
    })
    socket.on('error', () => socket.destroy())
  })
  server.listen(port, '0.0.0.0')
  return server
}

void os

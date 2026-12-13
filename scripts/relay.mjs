#!/usr/bin/env node
/**
 * CLAUDEMINE relay server.
 *
 * Run with:  node scripts/relay.mjs [port]   (default 25566)
 *
 * Pairs a HOST and a JOIN client by room id and pipes bytes between them.
 * Needed only when both players are behind strict NAT without UPnP.
 * Protocol: the first line from each client is "HOST <room>" or "JOIN <room>".
 */
import net from 'node:net'

const port = Number(process.argv[2]) || Number(process.env.RELAY_PORT) || 25566
const rooms = new Map()
let connections = 0

const server = net.createServer((socket) => {
  connections++
  socket.setTimeout(30000, () => socket.destroy())
  socket.once('data', (chunk) => {
    socket.setTimeout(0)
    const first = chunk.toString('utf-8')
    const line = first.split('\n')[0].trim()
    const [cmd, room] = line.split(/\s+/)
    if (!room) {
      socket.destroy()
      return
    }
    if (cmd === 'HOST') {
      // Replace any stale host for this room.
      const existing = rooms.get(room)
      if (existing) existing.destroy()
      rooms.set(room, socket)
      console.log(`[relay] host registered room=${room}`)
      socket.on('close', () => rooms.delete(room))
      socket.on('error', () => socket.destroy())
    } else if (cmd === 'JOIN') {
      const host = rooms.get(room)
      if (!host || host.destroyed) {
        console.log(`[relay] join failed, no host for room=${room}`)
        socket.destroy()
        return
      }
      rooms.delete(room)
      const rest = chunk.slice(chunk.indexOf(0x0a) + 1)
      if (rest.length) host.write(rest)
      host.pipe(socket)
      socket.pipe(host)
      const close = () => {
        host.destroy()
        socket.destroy()
      }
      socket.on('close', close)
      host.on('close', close)
      socket.on('error', close)
      host.on('error', close)
      console.log(`[relay] paired room=${room}`)
    } else {
      socket.destroy()
    }
  })
  socket.on('error', () => socket.destroy())
})

server.on('listening', () => {
  console.log(`CLAUDEMINE relay listening on 0.0.0.0:${port}`)
  console.log('Set this host/port in the launcher: Настройки → LAN и Relay.')
})
server.on('error', (err) => {
  console.error('[relay] error:', err.message)
  process.exit(1)
})

setInterval(() => {
  console.log(`[relay] status: rooms=${rooms.size} connections=${connections}`)
}, 60000).unref()

server.listen(port, '0.0.0.0')

// Generates CLAUDEMINE icons in a Claude-like style (coral starburst on cream).
import zlib from 'node:zlib'
import fs from 'node:fs'
import path from 'node:path'

const OUT = path.resolve('src-tauri/icons')
fs.mkdirSync(OUT, { recursive: true })

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const t = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
  return Buffer.concat([len, t, data, crc])
}
function encodePng(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  }
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))])
}

// --- Claude-like starburst -------------------------------------------------
const CREAM = [0.941, 0.933, 0.902] // #F0EEE6
const CORAL = [0.851, 0.467, 0.341] // #D97757
const N = 9 // number of petals

function roundRectAlpha(x, y, r) {
  const ax = Math.abs(x)
  const ay = Math.abs(y)
  const lim = 1 - r
  if (ax <= lim || ay <= lim) return ax <= 1 && ay <= 1 ? 1 : 0
  const dx = ax - lim
  const dy = ay - lim
  return dx * dx + dy * dy <= r * r ? 1 : 0
}

function render(size) {
  const ss = 4
  const S = size * ss
  const acc = new Float32Array(size * size * 4)
  const sector = (Math.PI * 2) / N

  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const x = ((px + 0.5) / S) * 2 - 1
      const y = ((py + 0.5) / S) * 2 - 1
      let r = 0,
        g = 0,
        b = 0,
        a = 0

      const bg = roundRectAlpha(x, y, 0.44)
      if (bg > 0) {
        ;[r, g, b] = CREAM
        a = 1
      }

      const rad = Math.hypot(x, y)
      const ang = Math.atan2(y, x)
      // distance to nearest petal centre line
      let d = ((ang % sector) + sector) % sector
      d = Math.abs(d - sector / 2)
      // petals taper: wider near centre, narrower at tips
      const half = 0.19 - 0.07 * rad
      const tip = 0.92 - 0.04 * Math.max(0, (rad - 0.55) / 0.37) // rounded tips
      let petal = 0
      if (rad > 0.06 && rad < tip && d < half) {
        // soften edges slightly
        const edge = Math.min(1, (half - d) / 0.03, (tip - rad) / 0.04, (rad - 0.06) / 0.03)
        petal = Math.max(0, Math.min(1, edge))
      }
      if (rad < 0.13) petal = Math.max(petal, 1 - rad / 0.13) // central hub

      if (petal > 0) {
        r = r + (CORAL[0] - r) * petal
        g = g + (CORAL[1] - g) * petal
        b = b + (CORAL[2] - b) * petal
        a = Math.max(a, petal)
      }

      const i = (Math.floor(py / ss) * size + Math.floor(px / ss)) * 4
      acc[i] += r
      acc[i + 1] += g
      acc[i + 2] += b
      acc[i + 3] += a
    }
  }

  const n = ss * ss
  const out = Buffer.alloc(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    out[i * 4] = Math.round(Math.min(1, acc[i * 4] / n) * 255)
    out[i * 4 + 1] = Math.round(Math.min(1, acc[i * 4 + 1] / n) * 255)
    out[i * 4 + 2] = Math.round(Math.min(1, acc[i * 4 + 2] / n) * 255)
    out[i * 4 + 3] = Math.round(Math.min(1, acc[i * 4 + 3] / n) * 255)
  }
  return out
}

function writePng(name, size) {
  const png = encodePng(size, size, render(size))
  fs.writeFileSync(path.join(OUT, name), png)
  return png
}

writePng('32x32.png', 32)
writePng('128x128.png', 128)
writePng('128x128@2x.png', 256)
writePng('icon.png', 512)

// --- proper multi-size ICO with uncompressed 32-bit BMP entries -----------
// (NSIS and the GNU resource embedder reliably accept BMP-based ICOs.)
function dibEntry(size) {
  const rgba = render(size)
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8) // XOR + AND height
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  header.writeUInt32LE(0, 16) // BI_RGB
  const xor = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    const srcY = size - 1 - y
    for (let x = 0; x < size; x++) {
      const si = (srcY * size + x) * 4
      const di = (y * size + x) * 4
      xor[di] = rgba[si + 2]
      xor[di + 1] = rgba[si + 1]
      xor[di + 2] = rgba[si]
      xor[di + 3] = rgba[si + 3]
    }
  }
  const maskRow = Math.ceil(size / 32) * 4
  const and = Buffer.alloc(maskRow * size, 0)
  return Buffer.concat([header, xor, and])
}

function buildIco() {
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const images = sizes.map((s) => dibEntry(s))
  const count = sizes.length
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(count, 4)
  let offset = 6 + 16 * count
  const entries = []
  for (let i = 0; i < count; i++) {
    const size = sizes[i]
    const data = images[i]
    const e = Buffer.alloc(16)
    e[0] = size >= 256 ? 0 : size
    e[1] = size >= 256 ? 0 : size
    e[2] = 0
    e[3] = 0
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(data.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += data.length
    entries.push(e)
  }
  return Buffer.concat([header, ...entries, ...images])
}

fs.writeFileSync(path.join(OUT, 'icon.ico'), buildIco())
console.log('Claude-style icons (BMP ICO) written to', OUT)
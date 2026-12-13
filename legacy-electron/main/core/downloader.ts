import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { ensureDir } from './paths'

export interface DownloadItem {
  url: string
  dest: string
  sha1?: string
  size?: number
  /** Alternate URLs to try if the primary fails. */
  mirrors?: string[]
}

export interface DownloadStats {
  doneFiles: number
  totalFiles: number
  doneBytes: number
  totalBytes: number
  speed: number
  eta: number
}

class PausedError extends Error {}
class CancelledError extends Error {}

export function sha1File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha1')
    const stream = fs.createReadStream(file)
    stream.on('error', reject)
    stream.on('data', (c) => hash.update(c))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

export async function fileSize(file: string): Promise<number> {
  try {
    const st = await fsp.stat(file)
    return st.size
  } catch {
    return -1
  }
}

/** True when the file already exists with the expected size/hash. */
export async function isSatisfied(item: DownloadItem): Promise<boolean> {
  const size = await fileSize(item.dest)
  if (size < 0) return false
  if (item.size != null && size !== item.size) return false
  if (item.sha1) {
    const actual = await sha1File(item.dest)
    return actual.toLowerCase() === item.sha1.toLowerCase()
  }
  return true
}

/**
 * Resumable, pausable, cancellable download of a single file.
 * A partial `.part` file is kept on pause so a resume continues with a
 * HTTP Range request instead of starting over.
 */
async function downloadOne(
  item: DownloadItem,
  signal: AbortSignal,
  onBytes: (delta: number) => void,
  onTotal: (total: number) => void
): Promise<void> {
  ensureDir(path.dirname(item.dest))
  const part = `${item.dest}.part`

  const urls = [item.url, ...(item.mirrors ?? [])]
  let lastErr: unknown = null

  for (const url of urls) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      let start = 0
      try {
        if (fs.existsSync(part)) start = (await fileSize(part)) || 0
        const headers: Record<string, string> = {}
        if (start > 0) headers['Range'] = `bytes=${start}-`
        const res = await fetch(url, { signal, headers })
        if (!res.ok && res.status !== 206) {
          throw new Error(`HTTP ${res.status}`)
        }
        const lenHeader = res.headers.get('content-length')
        const contentLength = lenHeader ? Number(lenHeader) : 0
        const total = start + contentLength
        onTotal(total)

        if (start > 0 && res.status !== 206) {
          // Server ignored Range; restart from scratch.
          start = 0
          await fsp.rm(part, { force: true })
        }

        const stream = fs.createWriteStream(part, { flags: start > 0 ? 'a' : 'w' })
        const reader = res.body?.getReader()
        if (!reader) throw new Error('No response body')

        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (signal.aborted) {
              stream.destroy()
              throw new DOMException('aborted', 'AbortError')
            }
            onBytes(value.byteLength)
            if (!stream.write(Buffer.from(value))) {
              await new Promise<void>((r) => stream.once('drain', () => r()))
            }
          }
          await new Promise<void>((resolve, reject) => {
            stream.end((err?: Error | null) => (err ? reject(err) : resolve()))
          })
        } catch (err) {
          stream.destroy()
          throw err
        }

        await fsp.rm(item.dest, { force: true })
        await fsp.rename(part, item.dest)

        if (item.sha1) {
          const actual = await sha1File(item.dest)
          if (actual.toLowerCase() !== item.sha1.toLowerCase()) {
            throw new Error(`Hash mismatch for ${item.dest}`)
          }
        }
        return
      } catch (err) {
        if (signal.aborted) throw err
        if (err instanceof DOMException && err.name === 'AbortError') throw err
        lastErr = err
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 250 * attempt + Math.floor(Math.random() * 250)))
        }
      }
    }
  }
  throw new Error(`Не удалось скачать ${item.url}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`)
}

export interface SessionOptions {
  concurrency?: number
  onProgress?: (stats: DownloadStats) => void
  /** Skip files that already satisfy size/hash. */
  skipExisting?: boolean
}

/**
 * Downloads a batch of files with bounded concurrency, live speed/ETA
 * reporting, and pause/resume/cancel.
 */
export class DownloadSession {
  private items: DownloadItem[]
  private concurrency: number
  private onProgress: (s: DownloadStats) => void
  private skipExisting: boolean

  private paused = false
  private cancelled = false
  private controller = new AbortController()
  private doneBytes = 0
  private totalBytes = 0
  private doneFiles = 0
  private knownTotals = new Map<string, number>()
  private sampleBytes = 0
  private sampleAt = Date.now()
  private speed = 0
  private tickTimer: NodeJS.Timeout | null = null

  constructor(items: DownloadItem[], opts: SessionOptions = {}) {
    this.items = items
    this.concurrency = Math.max(1, opts.concurrency ?? 8)
    this.onProgress = opts.onProgress ?? (() => {})
    this.skipExisting = opts.skipExisting ?? true
    for (const it of items) this.totalBytes += it.size ?? 0
  }

  private emit(): void {
    const now = Date.now()
    const dt = (now - this.sampleAt) / 1000
    if (dt >= 0.5) {
      this.speed = (this.doneBytes - this.sampleBytes) / dt
      this.sampleBytes = this.doneBytes
      this.sampleAt = now
    }
    const remaining = Math.max(0, this.totalBytes - this.doneBytes)
    const eta = this.speed > 1 ? remaining / this.speed : 0
    this.onProgress({
      doneFiles: this.doneFiles,
      totalFiles: this.items.length,
      doneBytes: this.doneBytes,
      totalBytes: this.totalBytes,
      speed: this.speed,
      eta
    })
  }

  private startTicker(): void {
    if (this.tickTimer) return
    this.tickTimer = setInterval(() => this.emit(), 700)
  }

  private stopTicker(): void {
    if (this.tickTimer) clearInterval(this.tickTimer)
    this.tickTimer = null
  }

  pause(): void {
    if (this.paused) return
    this.paused = true
    this.controller.abort()
    this.controller = new AbortController()
    this.stopTicker()
  }

  cancel(): void {
    this.cancelled = true
    this.paused = false
    this.controller.abort()
    this.stopTicker()
  }

  isPaused(): boolean {
    return this.paused
  }

  async resume(): Promise<void> {
    if (!this.paused || this.cancelled) return
    this.paused = false
    await this.run()
  }

  async run(): Promise<void> {
    this.startTicker()
    const queue = [...this.items]
    let index = 0
    const errors: Error[] = []

    const worker = async (): Promise<void> => {
      while (true) {
        if (this.paused || this.cancelled) return
        const i = index++
        if (i >= queue.length) return
        const item = queue[i]
        try {
          if (this.skipExisting && !item.sha1) {
            const sz = await fileSize(item.dest)
            if (sz >= 0 && (item.size == null || sz === item.size)) {
              this.doneFiles++
              this.doneBytes += sz
              this.emit()
              continue
            }
          } else if (this.skipExisting && item.sha1) {
            const sz = await fileSize(item.dest)
            if (sz === (item.size ?? -2)) {
              const h = await sha1File(item.dest).catch(() => '')
              if (h.toLowerCase() === item.sha1.toLowerCase()) {
                this.doneFiles++
                this.doneBytes += sz
                this.emit()
                continue
              }
            }
          }
          await downloadOne(
            item,
            this.controller.signal,
            (delta) => {
              this.doneBytes += delta
            },
            (total) => {
              const prev = this.knownTotals.get(item.dest) ?? 0
              if (total > 0 && total !== prev) {
                this.totalBytes += total - prev
                this.knownTotals.set(item.dest, total)
              }
            }
          )
          this.doneFiles++
          this.emit()
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return
          if (this.paused || this.cancelled) return
          errors.push(err instanceof Error ? err : new Error(String(err)))
          // continue with other files; callers can inspect failures via result
          this.doneFiles++
          this.emit()
        }
      }
    }

    const workers = Array.from({ length: Math.min(this.concurrency, queue.length) }, () => worker())
    await Promise.all(workers)
    this.stopTicker()

    if (this.cancelled) throw new CancelledError('cancelled')
    if (this.paused) throw new PausedError('paused')
    this.emit()
    if (errors.length) throw errors[0]
  }
}

export { PausedError, CancelledError }

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { paths, ensureDir } from '../core/paths'
import { getInstance, listInstances } from './instances'
import type { CrashAnalysis, LogFile } from '../../shared/types'

async function dirFiles(
  dir: string,
  kind: (name: string, full: string) => LogFile['kind'] | null
): Promise<LogFile[]> {
  const out: LogFile[] = []
  try {
    const entries = await fsp.readdir(dir)
    for (const entry of entries) {
      const full = path.join(dir, entry)
      const st = await fsp.stat(full).catch(() => null)
      if (!st?.isFile()) continue
      const k = kind(entry, full)
      if (!k) continue
      out.push({ name: entry, path: full, sizeBytes: st.size, modified: st.mtimeMs, kind: k })
    }
  } catch {
    /* ignore */
  }
  return out
}

function classify(name: string): LogFile['kind'] | null {
  const lower = name.toLowerCase()
  if (lower === 'latest.log') return 'latest'
  if (lower.endsWith('.log.gz') || /^\d{4}-\d{2}-\d{2}/.test(lower)) return 'archive'
  if (lower.endsWith('.log')) return 'launcher'
  return null
}

export const logsService = {
  async list(instanceId?: string): Promise<LogFile[]> {
    const result: LogFile[] = []
    if (instanceId) {
      const inst = getInstance(instanceId)
      if (inst) {
        const logsDir = path.join(inst.gameDir, 'logs')
        result.push(...(await dirFiles(logsDir, classify)))
        const crashDir = path.join(inst.gameDir, 'crash-reports')
        result.push(
          ...(await dirFiles(crashDir, (name) =>
            name.toLowerCase().endsWith('.txt') ? 'crash' : null
          ))
        )
      }
    } else {
      for (const inst of listInstances()) {
        const logsDir = path.join(inst.gameDir, 'logs')
        const files = await dirFiles(logsDir, classify)
        result.push(...files)
        const crashDir = path.join(inst.gameDir, 'crash-reports')
        result.push(...(await dirFiles(crashDir, (n) => (n.toLowerCase().endsWith('.txt') ? 'crash' : null))))
      }
      ensureDir(paths.logsDir)
      result.push(...(await dirFiles(paths.logsDir, (n) => (n.endsWith('.log') ? 'launcher' : null))))
    }
    return result.sort((a, b) => b.modified - a.modified)
  },

  async read(file: string, tailLines = 500): Promise<string> {
    const st = await fsp.stat(file).catch(() => null)
    if (!st) throw new Error('Файл не найден')
    const maxBytes = 1024 * 1024 // cap at 1MB read
    if (st.size <= maxBytes) {
      return fsp.readFile(file, 'utf-8')
    }
    const fh = await fsp.open(file, 'r')
    try {
      const start = Math.max(0, st.size - maxBytes)
      const buf = Buffer.alloc(maxBytes)
      await fh.read(buf, 0, maxBytes, start)
      const text = buf.toString('utf-8')
      const lines = text.split(/\r?\n/)
      return lines.slice(Math.max(0, lines.length - tailLines)).join('\n')
    } finally {
      await fh.close()
    }
  },

  async analyze(file: string): Promise<CrashAnalysis> {
    const text = await this.read(file, 5000)
    const lines = text.split(/\r?\n/)
    const findings: CrashAnalysis['findings'] = []
    const culpritMods = new Set<string>()
    let level: CrashAnalysis['level'] = 'ok'
    let summary = 'Явных ошибок не обнаружено.'

    const push = (severity: 'info' | 'warn' | 'error', title: string, detail: string, fix?: string): void => {
      findings.push({ severity, title, detail, fix })
      if (severity === 'error') level = 'crash'
      else if (severity === 'warn' && level === 'ok') level = 'warning'
    }

    // Collect mod jars referenced in the log
    for (const line of lines) {
      const m = line.match(/mods[\\/]([A-Za-z0-9_\-\.]+\.jar)/)
      if (m) culpritMods.add(m[1])
      const mf = line.match(/Mod File:\s*(.+\.jar)/i)
      if (mf) culpritMods.add(path.basename(mf[1].trim()))
    }

    const tests: { re: RegExp; fn: (m: RegExpMatchArray) => void }[] = [
      {
        re: /java\.lang\.OutOfMemoryError/i,
        fn: () =>
          push(
            'error',
            'Не хватает оперативной памяти',
            'Игра вылетела из-за нехватки RAM (OutOfMemoryError).',
            'Увеличьте выделяемую память в настройках сборки (Настройки → Память) на 1–2 ГБ.'
          )
      },
      {
        re: /UnsupportedClassVersionError|class file version (\d+)/i,
        fn: (m) =>
          push(
            'error',
            'Неподходящая версия Java',
            `Игра запущена на неправильной версии Java (${m[0]}).`,
            'Выберите корректную Java: 1.16–1.17 — Java 8/16, 1.18–1.20 — Java 17, 1.20.5+ — Java 21.'
          )
      },
      {
        re: /Pixel format not accelerated|WGL.*failed|Failed to create window/i,
        fn: () =>
          push(
            'error',
            'Проблема с видеодрайвером',
            'Не удалось создать окно/контекст OpenGL.',
            'Обновите драйверы видеокарты. Для ноутбуков принудительно выберите дискретную GPU.'
          )
      },
      {
        re: /Missing or unsupported mandatory dependencies|requires .* which is missing/i,
        fn: (m) =>
          push(
            'error',
            'Отсутствует зависимость мода',
            `Мод требует отсутствующую зависимость: ${m[0].slice(0, 160)}`,
            'Откройте «Моды» → «Проверить конфликты» и установите недостающие зависимости.'
          )
      },
      {
        re: /Incompatible mod set|ModResolutionException|DuplicateModsFoundException/i,
        fn: () =>
          push(
            'error',
            'Конфликт модов',
            'Набор модов несовместим или содержит дубликаты.',
            'Проверьте конфликты в разделе «Моды» и удалите несовместимые/повторяющиеся моды.'
          )
      },
      {
        re: /Mixin apply.*failed|Mixin transformation of .* failed/i,
        fn: (m) =>
          push(
            'error',
            'Ошибка миксинов (несовместимость модов)',
            m[0].slice(0, 200),
            'Один из модов несовместим с текущей версией. Обновите или удалите конфликтующий мод.'
          )
      },
      {
        re: /NoClassDefFoundError|ClassNotFoundException/i,
        fn: (m) =>
          push(
            'warn',
            'Отсутствует класс',
            `${m[0]} — обычно означает повреждённый или неполный мод/библиотеку.`,
            'Запустите «Проверку целостности» и восстановление сборки.'
          )
      },
      {
        re: /Failed to download|Couldn't download|Unable to access.*https/i,
        fn: () =>
          push('warn', 'Ошибка загрузки ресурсов', 'Не удалось скачать часть файлов.', 'Проверьте интернет-соединение и повторите установку/проверку.')
      },
      {
        re: /EXCEPTION_ACCESS_VIOLATION|# A fatal error has been detected/i,
        fn: () =>
          push(
            'error',
            'Критическая ошибка JVM',
            'Аварийное завершение виртуальной машины (обычно драйвер GPU или native-библиотека).',
            'Обновите драйверы GPU, уберите конфликтующие native-моды, попробуйте другую версию Java.'
          )
      },
      {
        re: /--accessToken|Invalid session|Authentication servers are down/i,
        fn: () =>
          push('warn', 'Проблема с авторизацией', 'Сессия входа недействительна.', 'Войдите в аккаунт Microsoft заново во вкладке «Профиль».')
      }
    ]

    for (const { re, fn } of tests) {
      const m = text.match(re)
      if (m) fn(m)
    }

    if ((level as string) === 'crash') {
      const crashLine = lines.find((l) => /Caused by:|Exception|Error:/i.test(l) && l.length < 220)
      summary = crashLine ? crashLine.trim() : 'Обнаружены ошибки, приводящие к вылету.'
    } else if ((level as string) === 'warning') {
      summary = 'Обнаружены предупреждения, стоит проверить.'
    }

    return { logName: path.basename(file), level, summary, findings, culpritMods: [...culpritMods].slice(0, 12) }
  },

  async clear(): Promise<void> {
    ensureDir(paths.logsDir)
    const files = await dirFiles(paths.logsDir, () => 'launcher')
    for (const f of files) await fsp.rm(f.path, { force: true }).catch(() => {})
  }
}

export function ensureDirSync(dir: string): void {
  ensureDir(dir)
}

// keep fs import used
void fs

import React, { useEffect, useState } from 'react'
import { PageHeader, Card, SectionTitle } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { Badge, EmptyState, Spinner } from '../components/ui/Feedback'
import { Select } from '../components/ui/Controls'
import { useToast } from '../components/ui/Toast'
import { useApp } from '../state/store'
import { formatBytes, formatDate } from '../lib/format'
import type { CrashAnalysis, LogFile } from '@shared/types'

export default function Logs(): JSX.Element {
  const toast = useToast()
  const { instances } = useApp()
  const [scope, setScope] = useState<string>('all')
  const [logs, setLogs] = useState<LogFile[]>([])
  const [selected, setSelected] = useState<LogFile | null>(null)
  const [content, setContent] = useState('')
  const [loading, setLoading] = useState(false)
  const [analysis, setAnalysis] = useState<CrashAnalysis | null>(null)
  const [analyzing, setAnalyzing] = useState(false)

  const load = async (): Promise<void> => {
    const list = await window.claudemine.logs.list(scope === 'all' ? undefined : scope)
    setLogs(list)
    if (list[0]) select(list[0])
  }

  useEffect(() => {
    void load()
  }, [scope])

  const select = async (file: LogFile): Promise<void> => {
    setSelected(file)
    setAnalysis(null)
    setLoading(true)
    try {
      setContent(await window.claudemine.logs.read(file.path, 1500))
    } catch (err) {
      setContent(`Не удалось прочитать файл: ${String(err)}`)
    } finally {
      setLoading(false)
    }
  }

  const analyze = async (): Promise<void> => {
    if (!selected) return
    setAnalyzing(true)
    try {
      setAnalysis(await window.claudemine.logs.analyze(selected.path))
    } catch (err) {
      toast.push({ kind: 'error', title: 'Ошибка анализа', message: String(err) })
    } finally {
      setAnalyzing(false)
    }
  }

  const kindLabel: Record<LogFile['kind'], string> = {
    latest: 'latest.log',
    archive: 'Архив',
    crash: 'Crash-report',
    launcher: 'Лаунчер'
  }

  return (
    <div className="pb-8">
      <PageHeader title="Логи и вылеты" subtitle="Просмотр журналов Minecraft и анализ причин вылетов" icon="terminal">
        <Select
          value={scope}
          onChange={(v) => setScope(v)}
          options={[{ value: 'all', label: 'Все сборки' }, ...instances.map((i) => ({ value: i.id, label: i.name }))]}
          className="w-[220px]"
        />
        <Button variant="text" icon="refresh" size="sm" onClick={load}>
          Обновить
        </Button>
      </PageHeader>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[320px_1fr]">
        <Card className="flex max-h-[75vh] flex-col overflow-hidden">
          <div className="border-b border-outline-variant/30 p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-on-surface">
              <Icon name="folder_open" className="text-[18px] text-primary" /> Файлы журналов
            </div>
          </div>
          <div className="m3-scroll flex-1 p-2">
            {logs.length === 0 ? (
              <div className="p-4 text-xs text-on-surface-variant">Журналы не найдены. Запустите игру, чтобы они появились.</div>
            ) : (
              logs.map((f) => (
                <button
                  key={f.path}
                  onClick={() => select(f)}
                  className={`m3-focus mb-1 flex w-full items-center gap-3 rounded-m3-md p-2.5 text-left transition ${
                    selected?.path === f.path ? 'bg-secondary-container' : 'hover:bg-on-surface/8'
                  }`}
                >
                  <Icon
                    name={f.kind === 'crash' ? 'bug_report' : 'description'}
                    className={`text-[20px] ${f.kind === 'crash' ? 'text-error' : 'text-on-surface-variant'}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-on-surface">{f.name}</div>
                    <div className="text-[10px] text-on-surface-variant">
                      {formatBytes(f.sizeBytes)} · {formatDate(f.modified)}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </Card>

        <div className="flex flex-col gap-4">
          {selected && (
            <Card className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Badge tone={selected.kind === 'crash' ? 'error' : 'neutral'}>{kindLabel[selected.kind]}</Badge>
                  <span className="text-sm font-medium text-on-surface">{selected.name}</span>
                </div>
                <div className="flex gap-2">
                  <Button variant="tonal" size="sm" icon="troubleshoot" loading={analyzing} onClick={analyze}>
                    Анализ причин
                  </Button>
                  <IconButton icon="folder_open" label="Открыть папку" variant="outlined" onClick={() => window.claudemine.app.revealPath(selected.path)} />
                </div>
              </div>
            </Card>
          )}

          {analysis && (
            <Card className="p-5">
              <SectionTitle icon="troubleshoot" title="Анализ" subtitle={analysis.summary} />
              <div className="mb-3 flex items-center gap-2">
                <Badge tone={analysis.level === 'crash' ? 'error' : analysis.level === 'warning' ? 'warning' : 'success'} icon={analysis.level === 'crash' ? 'error' : analysis.level === 'warning' ? 'warning' : 'check_circle'}>
                  {analysis.level === 'crash' ? 'Вылет' : analysis.level === 'warning' ? 'Предупреждения' : 'Всё чисто'}
                </Badge>
                {analysis.culpritMods.length > 0 && <Badge tone="neutral" icon="extension">Возможные моды: {analysis.culpritMods.slice(0, 4).join(', ')}</Badge>}
              </div>
              {analysis.findings.length === 0 ? (
                <div className="text-sm text-on-surface-variant">Проблем не обнаружено.</div>
              ) : (
                <div className="flex flex-col gap-2">
                  {analysis.findings.map((f, i) => (
                    <div
                      key={i}
                      className={`rounded-m3-md p-3 ${f.severity === 'error' ? 'bg-error/10' : f.severity === 'warn' ? 'bg-tertiary/10' : 'bg-surface-container-high/50'}`}
                    >
                      <div className="flex items-center gap-2 text-sm font-medium text-on-surface">
                        <Icon name={f.severity === 'error' ? 'error' : f.severity === 'warn' ? 'warning' : 'info'} className={`text-[18px] ${f.severity === 'error' ? 'text-error' : f.severity === 'warn' ? 'text-tertiary' : 'text-secondary'}`} />
                        {f.title}
                      </div>
                      <div className="mt-1 text-xs text-on-surface-variant">{f.detail}</div>
                      {f.fix && (
                        <div className="mt-2 flex items-start gap-2 rounded-m3-sm bg-primary/10 p-2 text-xs text-primary">
                          <Icon name="lightbulb" className="mt-0.5 text-[15px]" />
                          <span>{f.fix}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          <Card className="flex min-h-[320px] flex-1 flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-outline-variant/30 p-3">
              <span className="text-xs text-on-surface-variant">{selected?.path ?? 'Файл не выбран'}</span>
              {loading && <Spinner size={16} className="text-primary" />}
            </div>
            <pre className="m3-scroll flex-1 overflow-auto p-4 font-mono text-[11px] leading-relaxed text-on-surface-variant">
              {content || (selected ? '' : 'Выберите журнал слева')}
            </pre>
          </Card>
        </div>
      </div>
    </div>
  )
}

import React, { useEffect, useState } from 'react'
import { PageHeader, Card, SectionTitle } from '../components/ui/Card'
import { Button, IconButton } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { EmptyState } from '../components/ui/Feedback'
import { Dialog } from '../components/ui/Dialog'
import { Select } from '../components/ui/Controls'
import { useApp } from '../state/store'
import { formatBytes, formatDate, mediaUrl } from '../lib/format'
import type { Screenshot } from '@shared/types'

export default function Screenshots(): JSX.Element {
  const { instances } = useApp()
  const [scope, setScope] = useState('all')
  const [items, setItems] = useState<Screenshot[]>([])
  const [preview, setPreview] = useState<Screenshot | null>(null)

  const load = async (): Promise<void> => {
    setItems(await window.claudemine.screenshots.list(scope === 'all' ? undefined : scope))
  }

  useEffect(() => {
    void load()
  }, [scope])

  return (
    <div className="pb-8">
      <PageHeader title="Скриншоты" subtitle="Галерея снимков из ваших миров" icon="photo_library">
        <Select
          value={scope}
          onChange={(v) => setScope(v)}
          options={[{ value: 'all', label: 'Все сборки' }, ...instances.map((i) => ({ value: i.id, label: i.name }))]}
          className="w-[200px]"
        />
        <Button variant="tonal" icon="folder_open" size="sm" onClick={() => window.claudemine.screenshots.openFolder(scope === 'all' ? undefined : scope)}>
          Открыть папку
        </Button>
      </PageHeader>

      {items.length === 0 ? (
        <EmptyState
          icon="photo_camera"
          title="Скриншотов пока нет"
          description="Делайте снимки в игре клавишей F2 — они появятся здесь."
        />
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((s) => (
            <Card key={s.path} interactive className="group overflow-hidden" onClick={() => setPreview(s)}>
              <div className="aspect-video overflow-hidden bg-surface-container-high">
                <img
                  src={mediaUrl(s.path)}
                  alt={s.name}
                  loading="lazy"
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                />
              </div>
              <div className="p-3">
                <div className="truncate text-xs font-medium text-on-surface">{s.name}</div>
                <div className="text-[10px] text-on-surface-variant">
                  {formatBytes(s.sizeBytes)} · {formatDate(s.modified)}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={!!preview} onClose={() => setPreview(null)} title={preview?.name} icon="image" width="max-w-4xl">
        {preview && (
          <div className="flex flex-col gap-3">
            <img src={mediaUrl(preview.path)} alt={preview.name} className="max-h-[60vh] w-full rounded-m3-md object-contain bg-black/40" />
            <div className="flex items-center justify-between text-xs text-on-surface-variant">
              <span>
                {formatBytes(preview.sizeBytes)} · {formatDate(preview.modified)}
              </span>
              <div className="flex gap-2">
                <Button variant="outlined" size="sm" icon="folder_open" onClick={() => window.claudemine.screenshots.reveal(preview.path)}>
                  Показать в папке
                </Button>
              </div>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  )
}

void SectionTitle
void IconButton
void Icon

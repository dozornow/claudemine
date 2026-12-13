import crypto from 'node:crypto'
import { EV } from '../broadcast'
import { broadcast } from '../broadcast'
import { installInstance, type InstallControl } from './installer'
import { createInstance, getInstance, updateInstance } from './instances'
import { notify } from './notify'
import { getSettings } from '../core/store'
import { CancelledError } from '../core/downloader'
import type { InstallProgress } from '../../shared/types'
import type { CreateInstanceInput } from '../../shared/ipc'

interface Task {
  taskId: string
  instanceId: string
  control: InstallControl | null
  progress: InstallProgress
  logs: string[]
}

const tasks = new Map<string, Task>()

function emit(t: Task): void {
  broadcast(EV.installProgress, t.progress)
}

export function getActive(): InstallProgress[] {
  return [...tasks.values()].map((t) => t.progress)
}

export function startInstall(input: CreateInstanceInput): string {
  const instance = createInstance(input)
  const taskId = crypto.randomUUID()
  const settings = getSettings()

  const task: Task = {
    taskId,
    instanceId: instance.id,
    control: null,
    logs: [],
    progress: {
      taskId,
      instanceId: instance.id,
      phase: 'queued',
      progress: 0,
      message: 'Подготовка...',
      speed: 0,
      eta: 0,
      current: 0,
      total: 0
    }
  }
  tasks.set(taskId, task)
  emit(task)

  void (async () => {
    try {
      const result = await installInstance(instance, {
        onProgress: (p) => {
          task.progress = { taskId, instanceId: instance.id, ...p }
          emit(task)
        },
        onLog: (line) => {
          task.logs.push(line)
          if (task.logs.length > 400) task.logs.shift()
        },
        registerControl: (c) => {
          task.control = c
        }
      })
      updateInstance(instance.id, {
        installed: true,
        launchVersion: result.launchVersion,
        javaPath: instance.javaPath ?? result.javaPath
      })
      task.progress.phase = 'done'
      task.progress.progress = 1
      task.progress.message = 'Установка завершена'
      emit(task)
      if (settings.notifications.installFinished) {
        notify({
          kind: 'success',
          title: 'Установка завершена',
          message: `${instance.name} (${instance.mcVersion}${instance.loader !== 'vanilla' ? ' / ' + instance.loader : ''}) готова к запуску.`
        })
      }
      broadcast(EV.instancesChanged, [])
    } catch (err) {
      if (err instanceof CancelledError) {
        task.progress.phase = 'cancelled'
        task.progress.message = 'Установка отменена'
      } else {
        task.progress.phase = 'error'
        task.progress.error = err instanceof Error ? err.message : String(err)
        task.progress.message = 'Ошибка установки'
        if (settings.notifications.installErrors) {
          notify({ kind: 'error', title: 'Ошибка установки', message: task.progress.error })
        }
      }
      emit(task)
      broadcast(EV.instancesChanged, [])
    } finally {
      setTimeout(() => tasks.delete(taskId), 8000)
    }
  })()

  return taskId
}

export function pauseInstall(taskId: string): void {
  tasks.get(taskId)?.control?.pause()
}

export function resumeInstall(taskId: string): void {
  void tasks.get(taskId)?.control?.resume()
}

export function cancelInstall(taskId: string): void {
  tasks.get(taskId)?.control?.cancel()
}

export function taskExists(taskId: string): boolean {
  return tasks.has(taskId)
}

void getInstance

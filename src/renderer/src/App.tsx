import React from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { TitleBar } from './components/layout/TitleBar'
import { Sidebar } from './components/layout/Sidebar'
import { Icon } from './components/ui/Icon'
import { ClaudeMark } from './components/ui/ClaudeMark'
import { Spinner } from './components/ui/Feedback'
import { useApp, useAppEvents } from './state/store'
import Dashboard from './pages/Dashboard'
import Install from './pages/Install'
import Builds from './pages/Builds'
import Mods from './pages/Mods'
import Lan from './pages/Lan'
import Optimizer from './pages/Optimizer'
import Logs from './pages/Logs'
import Screenshots from './pages/Screenshots'
import Profile from './pages/Profile'
import Settings from './pages/Settings'

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }
  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-4 p-10 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-m3-full bg-error/15 text-error">
            <Icon name="bug_report" className="text-[32px]" />
          </span>
          <h2 className="m3-title-lg">Что-то пошло не так</h2>
          <p className="max-w-md text-sm text-on-surface-variant">{this.state.error.message}</p>
          <button
            className="rounded-m3-full bg-primary px-5 py-2 text-sm font-medium text-on-primary"
            onClick={() => this.setState({ error: null })}
          >
            Попробовать снова
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

function Splash(): JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 bg-surface">
      <div className="relative flex h-20 w-20 items-center justify-center">
        <span className="absolute inset-0 animate-ping rounded-m3-xl bg-primary/20" />
        <span className="relative flex h-20 w-20 items-center justify-center rounded-m3-xl bg-[#F0EEE6] shadow-2xl shadow-primary/30">
          <ClaudeMark className="h-12 w-12 text-[#D97757]" />
        </span>
      </div>
      <div className="text-center">
        <div className="m3-title-lg tracking-wide">CLAUDEMINE</div>
        <div className="mt-1 flex items-center justify-center gap-2 text-xs text-on-surface-variant">
          <Spinner size={14} /> Загрузка лаунчера...
        </div>
      </div>
    </div>
  )
}

export default function App(): JSX.Element {
  useAppEvents()
  const ready = useApp((s) => s.ready)

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-surface text-on-surface">
      <TitleBar />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar />
        <main className="m3-scroll relative flex-1 bg-surface">
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="absolute -right-40 -top-40 h-[420px] w-[420px] rounded-full bg-primary/10 blur-[120px]" />
            <div className="absolute -bottom-40 left-20 h-[360px] w-[360px] rounded-full bg-secondary/10 blur-[120px]" />
          </div>
          <div className="relative mx-auto h-full max-w-[1400px] px-8 py-6">
            <ErrorBoundary>
              {ready ? (
                <Routes>
                  <Route path="/" element={<Navigate to="/dashboard" replace />} />
                  <Route path="/dashboard" element={<Dashboard />} />
                  <Route path="/install" element={<Install />} />
                  <Route path="/builds" element={<Builds />} />
                  <Route path="/mods" element={<Mods />} />
                  <Route path="/lan" element={<Lan />} />
                  <Route path="/optimizer" element={<Optimizer />} />
                  <Route path="/logs" element={<Logs />} />
                  <Route path="/screenshots" element={<Screenshots />} />
                  <Route path="/profile" element={<Profile />} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="*" element={<Navigate to="/dashboard" replace />} />
                </Routes>
              ) : (
                <Splash />
              )}
            </ErrorBoundary>
          </div>
        </main>
      </div>
    </div>
  )
}

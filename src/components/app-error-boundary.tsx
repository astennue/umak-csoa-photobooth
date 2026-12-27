'use client'

import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { AlertTriangle, RefreshCw, Home } from 'lucide-react'

interface AppErrorBoundaryProps {
  children: ReactNode
}

interface AppErrorBoundaryState {
  error: Error | null
}

/**
 * Client-side error boundary around the whole app.
 *
 * Without this, ANY uncaught render/lifecycle error replaces the entire app
 * with Next.js's dead-end "Application error" white page (what the user saw
 * after pressing Finish Session). With it, the user gets a branded recovery
 * screen with Reload / Back to Dashboard actions, and the actual error is
 * reported to /api/client-error-logs so crashes on guest/kiosk devices can be
 * diagnosed from the server logs instead of an unreachable browser console.
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  constructor(props: AppErrorBoundaryProps) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Always keep the full detail in the browser console.
    console.error('[AppErrorBoundary]', error, info.componentStack)

    // Fire-and-forget report to the server (best effort — never throws).
    try {
      const payload = {
        message: String(error?.message || '').slice(0, 1000),
        stack: String(error?.stack || '').slice(0, 6000),
        componentStack: String(info?.componentStack || '').slice(0, 6000),
        url: typeof window !== 'undefined' ? window.location.href : '',
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        reportedAt: new Date().toISOString(),
      }
      fetch('/api/client-error-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => { /* reporting is best effort */ })
    } catch {
      /* never let reporting break the fallback UI */
    }
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-50 via-white to-teal-50 dark:from-gray-950 dark:via-gray-900 dark:to-emerald-950/40 p-4">
        <div className="w-full max-w-md rounded-2xl border border-emerald-100 dark:border-emerald-900/40 bg-white/90 dark:bg-gray-950/90 shadow-lg p-6 text-center">
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50">
            <AlertTriangle className="size-6 text-red-600 dark:text-red-400" aria-hidden="true" />
          </div>
          <h1 className="text-lg font-semibold text-foreground">Something went wrong</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            The app hit an unexpected error and recovered safely. Your session data is
            untouched — reload to continue, or go back to the dashboard and resume the
            session from there.
          </p>
          <div className="mt-5 flex flex-col sm:flex-row gap-2 justify-center">
            <Button
              onClick={() => window.location.reload()}
              className="gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 text-white hover:from-emerald-700 hover:to-teal-700"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              Reload page
            </Button>
            <Button
              variant="outline"
              onClick={() => { window.location.href = '/' }}
              className="gap-2"
            >
              <Home className="size-4" aria-hidden="true" />
              Back to Dashboard
            </Button>
          </div>
          <details className="mt-5 text-left">
            <summary className="cursor-pointer text-xs text-muted-foreground select-none">
              Technical details (for support)
            </summary>
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 text-[11px] leading-relaxed text-muted-foreground">
              {error.message}
              {error.stack ? `\n\n${error.stack.slice(0, 1500)}` : ''}
            </pre>
          </details>
        </div>
      </div>
    )
  }
}

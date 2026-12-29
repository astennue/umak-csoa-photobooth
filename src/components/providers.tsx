'use client'

import { ThemeProvider } from 'next-themes'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SessionProvider } from 'next-auth/react'
import { useEffect } from 'react'
import { useState } from 'react'

/**
 * Window-level error capture — catches what React boundaries cannot:
 * uncaught exceptions in event handlers, async callbacks, promises, and
 * third-party scripts. Reports are forwarded to the same /api/client-error-logs
 * sink the AppErrorBoundary uses, so kiosk/guest device failures are always
 * diagnosable from server logs.
 *
 * Guardrails: identical messages are throttled to one report per 10s and the
 * page caps at 20 reports per load, so a genuinely looping error can never
 * create a report flood (which would then trip the sink's rate limiter).
 */
function GlobalErrorListeners() {
  useEffect(() => {
    const lastReportAt = new Map<string, number>()
    let reportCount = 0

    const report = (kind: string, errorLike: unknown) => {
      try {
        const err = errorLike as { message?: string; stack?: string; reason?: unknown } | undefined
        const message = String(err?.message || (err as any)?.reason?.message || errorLike || 'unknown error').slice(0, 1000)
        const now = Date.now()
        const last = lastReportAt.get(message) ?? 0
        if (now - last < 10_000 || reportCount >= 20) return
        lastReportAt.set(message, now)
        reportCount += 1

        const payload = {
          message: `[${kind}] ${message}`,
          stack: String(err?.stack || '').slice(0, 6000),
          url: window.location.href,
          userAgent: navigator.userAgent,
          reportedAt: new Date().toISOString(),
        }
        fetch('/api/client-error-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: true,
        }).catch(() => { /* best effort */ })
      } catch {
        /* never let reporting break the app */
      }
    }

    const onError = (e: ErrorEvent) => report('window-error', e.error ?? e.message)
    const onRejection = (e: PromiseRejectionEvent) => report('unhandled-rejection', e.reason)

    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])

  return null
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000,
            retry: 1,
          },
        },
      })
  )

  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <SessionProvider>
        <QueryClientProvider client={queryClient}>
          <GlobalErrorListeners />
          {children}
        </QueryClientProvider>
      </SessionProvider>
    </ThemeProvider>
  )
}

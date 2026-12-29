'use client'

import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { AlertTriangle, RefreshCw, Home } from 'lucide-react'

/**
 * Route-segment error page (complements the global AppErrorBoundary).
 *
 * Next.js calls this when a route segment fails to render or its data fetch
 * throws during navigation — cases the client boundary may not see. The
 * report is forwarded to /api/client-error-logs so kiosk/guest device
 * failures are diagnosable from server logs. The previous behavior (an
 * unbranded framework error screen) is preserved nowhere — this replaces it
 * with a branded, recoverable one.
 */
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('[RouteError]', error)
    try {
      const payload = {
        message: String(error?.message || '').slice(0, 1000),
        stack: String(error?.stack || '').slice(0, 6000),
        digest: String(error?.digest || '').slice(0, 200),
        componentStack: 'route-segment-error',
        url: typeof window !== 'undefined' ? window.location.href : '',
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        reportedAt: new Date().toISOString(),
      }
      fetch('/api/client-error-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => { /* best effort */ })
    } catch {
      /* never let reporting break the fallback UI */
    }
  }, [error])

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-emerald-100 dark:border-emerald-900/40 bg-white/90 dark:bg-gray-950/90 shadow-lg p-6 text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50">
          <AlertTriangle className="size-6 text-red-600 dark:text-red-400" aria-hidden="true" />
        </div>
        <h1 className="text-lg font-semibold text-foreground">This section could not load</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          A section of the app failed to render. Nothing was lost — retry the
          section, reload the page, or return to the dashboard.
        </p>
        {error?.digest ? (
          <p className="mt-2 font-mono text-[11px] text-muted-foreground">
            Error ID: {error.digest}
          </p>
        ) : null}
        <div className="mt-5 flex flex-col sm:flex-row gap-2 justify-center">
          <Button
            onClick={() => reset()}
            className="gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 text-white hover:from-emerald-700 hover:to-teal-700"
          >
            <RefreshCw className="size-4" aria-hidden="true" />
            Try again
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
      </div>
    </div>
  )
}

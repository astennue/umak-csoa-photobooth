import Link from 'next/link'
import { Camera } from 'lucide-react'

/**
 * Branded 404 page. Without this, a bad link or stale bookmark showed the
 * framework's plain "404 This page could not be found" text; now guests and
 * operators get the same branded recovery experience as the rest of the app.
 */
export default function NotFound() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-50 via-white to-teal-50 dark:from-gray-950 dark:via-gray-900 dark:to-emerald-950/40 p-4">
      <div className="w-full max-w-md rounded-2xl border border-emerald-100 dark:border-emerald-900/40 bg-white/90 dark:bg-gray-950/90 shadow-lg p-8 text-center">
        <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-950/50">
          <Camera className="size-7 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        </div>
        <p className="text-sm font-semibold uppercase tracking-widest text-emerald-700/70 dark:text-emerald-400/70">
          404
        </p>
        <h1 className="mt-1 text-xl font-semibold text-foreground">Page not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you are looking for does not exist or may have been moved.
          If you followed a QR code link, ask the photobooth operator for a fresh
          scan — old share links expire by design.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center justify-center rounded-md bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-2 text-sm font-medium text-white shadow hover:from-emerald-700 hover:to-teal-700"
        >
          Back to Dashboard
        </Link>
      </div>
    </div>
  )
}

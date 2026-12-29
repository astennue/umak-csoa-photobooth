/**
 * Structured JSON logger for server-side observability.
 *
 * Professional-tier rationale: plain console.log lines are hard to grep and
 * impossible to correlate. Every log line is a single-line JSON object with a
 * timestamp, level, event name and structured fields, so Vercel runtime logs
 * (or any log drain / aggregator added later) can be filtered and queried.
 *
 * Usage:
 *   logEvent('info', 'photo-share.uploaded', { sessionId, bytes })
 *   logEvent('error', 'health.check_failed', { error: '...' })
 *
 * Additive by design — existing console.error/console.warn call sites are
 * untouched; new instrumentation adopts this helper.
 */

export type LogLevel = 'info' | 'warn' | 'error'

const LEVEL_TO_CONSOLE: Record<LogLevel, 'log' | 'warn' | 'error'> = {
  info: 'log',
  warn: 'warn',
  error: 'error',
}

export function logEvent(level: LogLevel, event: string, fields?: Record<string, unknown>) {
  const entry: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(fields ?? {}),
  }
  try {
    // Redact anything that looks like a secret value in the fields map.
    for (const key of Object.keys(entry)) {
      if (/pass|secret|token|key|password|credential/i.test(key)) {
        entry[key] = '[redacted]'
      }
    }
    // eslint-disable-next-line no-console
    console[LEVEL_TO_CONSOLE[level]](JSON.stringify(entry))
  } catch {
    // Logging must never throw.
  }
}

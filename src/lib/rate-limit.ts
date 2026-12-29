/**
 * Lightweight in-memory rate limiter (sliding-window) for API route hardening.
 *
 * Professional-tier rationale:
 *  - Public/unauthenticated endpoints (e.g. the client error report sink) and
 *    expensive endpoints (base64 photo uploads, outbound email) must not be
 *    allowed to be hammered by a misbehaving client, a runaway loop, or an
 *    abusive script. This limiter caps request rates per client IP + route.
 *
 * Scope note (documented honestly): on serverless platforms like Vercel each
 * function instance keeps its own in-memory buckets, so this is a per-instance
 * guard — it stops runaway loops and accidental floods (which is exactly how
 * this app has failed before, e.g. the photo-shares upload retry loop), and
 * raises the bar against abuse. For strictly global quotas a shared store
 * (Upstash/Redis) can be added later without changing the call sites.
 *
 * Additive by design: routes that do not call checkRateLimit() keep their
 * exact previous behavior.
 */

interface Bucket {
  /** Timestamps (ms) of accepted requests inside the current window. */
  timestamps: number[]
}

const buckets = new Map<string, Bucket>()

/** At most one sweep per minute so hot paths never pay cleanup cost. */
let lastSweep = 0
function sweepExpired(now: number, windowMs: number) {
  if (now - lastSweep < 60_000) return
  lastSweep = now
  for (const [key, bucket] of buckets) {
    if (
      bucket.timestamps.length === 0 ||
      now - bucket.timestamps[bucket.timestamps.length - 1] > windowMs * 10
    ) {
      buckets.delete(key)
    }
  }
}

export interface RateLimitOptions {
  /** Stable route-scoped key, e.g. "photo-shares:post". */
  key: string
  /** Max accepted requests per IP inside the window. */
  limit: number
  /** Window length in ms. */
  windowMs: number
}

export interface RateLimitResult {
  ok: boolean
  limit: number
  remaining: number
  /** Seconds the client should wait before retrying (0 when allowed). */
  retryAfterSeconds: number
}

/** Best-effort client IP: Vercel forwards x-forwarded-for; fall back to x-real-ip. */
export function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for')
  if (xff) {
    const first = xff.split(',')[0]?.trim()
    if (first) return first
  }
  return req.headers.get('x-real-ip') || 'unknown-ip'
}

export function checkRateLimit(req: Request, opts: RateLimitOptions): RateLimitResult {
  const now = Date.now()
  sweepExpired(now, opts.windowMs)

  const key = `${opts.key}:${getClientIp(req)}`
  const bucket = buckets.get(key) ?? { timestamps: [] }
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < opts.windowMs)

  const ok = bucket.timestamps.length < opts.limit
  if (ok) bucket.timestamps.push(now)
  buckets.set(key, bucket)

  const oldest = bucket.timestamps[0] ?? now
  const retryAfterSeconds = ok
    ? 0
    : Math.max(1, Math.ceil((oldest + opts.windowMs - now) / 1000))

  return {
    ok,
    limit: opts.limit,
    remaining: Math.max(0, opts.limit - bucket.timestamps.length),
    retryAfterSeconds,
  }
}

/**
 * Standard 429 response for a blocked request. JSON body matches the app-wide
 * { success: false, error } convention so existing client error handling
 * renders it as a normal failure message.
 */
export function rateLimitResponse(result: RateLimitResult): Response {
  return new Response(
    JSON.stringify({
      success: false,
      error: `Too many requests. Please wait ${result.retryAfterSeconds}s and try again.`,
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(result.retryAfterSeconds),
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': String(result.remaining),
      },
    },
  )
}

import { db } from '@/lib/db'
import { errorResponse } from '@/lib/api-utils'
import { getAuthContext } from '@/lib/auth'
import { isSupabaseConfigured } from '@/lib/supabase-storage'
import { getEmailDeliveryStatus } from '@/lib/mailer'
import { getRealtimeStatus } from '@/lib/realtime'
import { logEvent } from '@/lib/logger'
import { NextResponse } from 'next/server'

/**
 * GET /api/health — System Health diagnostics.
 *
 * Two modes (professional-grade observability with no data leakage):
 *  - Public  (unauthenticated): minimal safe payload — overall status +
 *    database reachability. Safe for uptime monitors and status pages.
 *    Previously this endpoint exposed user/org counts and the super admin
 *    email to ANY caller; that information now requires sign-in below.
 *  - Detailed (?detailed=1 with a signed-in session): full diagnostics —
 *    record counts, super-admin bootstrap state, storage/email/realtime
 *    readiness, deployment build info. Used by the dashboard System Health
 *    panel. All pre-existing fields (counts, superAdmin*) are preserved here
 *    for backward compatibility with operator tooling.
 *
 * Always answers 200 when the database is reachable, 503 when it is not —
 * same contract as before, plus Cache-Control: no-store.
 */
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const startedAt = performance.now()

  // ── Database reachability (latency-measured) ────────────────────────────
  let dbLatencyMs: number | null = null
  try {
    const pingStart = performance.now()
    await db.$queryRaw`SELECT 1`
    dbLatencyMs = Math.round((performance.now() - pingStart) * 10) / 10
  } catch (error: any) {
    logEvent('error', 'health.database_unreachable', { error: String(error?.message || error) })
    return errorResponse(`Database connection failed: ${error.message}`, 503)
  }

  const wantsDetailed = new URL(request.url).searchParams.has('detailed')

  // Auth check for detailed mode (never throws — returns nulls when signed out)
  let authed = false
  let isSuperAdminRole = false
  try {
    const ctx = await getAuthContext()
    authed = Boolean(ctx.userId)
    isSuperAdminRole = ctx.role === 'SUPER_ADMIN'
  } catch {
    authed = false
  }

  // ── Minimal, always-safe payload ────────────────────────────────────────
  const baseData: Record<string, unknown> = {
    status: 'healthy',
    checks: {
      database: { status: 'ok', latencyMs: dbLatencyMs },
    },
    timestamp: new Date().toISOString(),
  }

  if (!wantsDetailed || !authed) {
    return NextResponse.json({ success: true, data: baseData }, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    })
  }

  // ── Detailed diagnostics (signed-in operators) ──────────────────────────
  const degraded: string[] = []

  // Record counts + super-admin bootstrap state (preserved legacy fields)
  let counts = { users: 0, organizations: 0, events: 0 }
  let superAdmin: { email: string; active: boolean; role: string } | null = null
  try {
    const [userCount, orgCount, eventCount, superAdminRow] = await Promise.all([
      db.user.count(),
      db.organization.count(),
      db.event.count(),
      db.user.findFirst({
        where: { role: 'SUPER_ADMIN' },
        select: { email: true, active: true, role: true },
      }),
    ])
    counts = { users: userCount, organizations: orgCount, events: eventCount }
    superAdmin = superAdminRow
  } catch (error: any) {
    degraded.push('counters')
    logEvent('warn', 'health.counters_failed', { error: String(error?.message || error) })
  }

  // Photo storage readiness (Supabase Storage for shares/boomerangs)
  let storageConfigured = false
  try {
    storageConfigured = await isSupabaseConfigured()
    if (!storageConfigured) degraded.push('photo-storage')
  } catch {
    degraded.push('photo-storage')
  }

  // Email delivery readiness (SMTP row + Resend key)
  let email: { smtpConfigured: boolean; resendConfigured: boolean } = {
    smtpConfigured: false,
    resendConfigured: false,
  }
  try {
    email = await getEmailDeliveryStatus()
    if (!email.smtpConfigured && !email.resendConfigured) degraded.push('email-delivery')
  } catch {
    degraded.push('email-delivery')
  }

  // Realtime (WebSocket mini-service) reachability
  let realtime: { reachable: boolean } = { reachable: false }
  try {
    realtime = await getRealtimeStatus()
    if (!realtime.reachable) degraded.push('realtime')
  } catch {
    degraded.push('realtime')
  }

  const data = {
    ...baseData,
    // Legacy fields preserved for operator tooling (never exposed publicly)
    counts,
    superAdminExists: !!superAdmin,
    superAdminActive: superAdmin?.active ?? false,
    superAdminEmail: isSuperAdminRole ? (superAdmin?.email ?? null) : null,
    checks: {
      database: { status: 'ok', latencyMs: dbLatencyMs },
      storage: { status: storageConfigured ? 'ok' : 'unconfigured', configured: storageConfigured },
      email: {
        status: email.smtpConfigured || email.resendConfigured ? 'ok' : 'unconfigured',
        smtpConfigured: email.smtpConfigured,
        resendConfigured: email.resendConfigured,
      },
      realtime: { status: realtime.reachable ? 'ok' : 'unreachable', reachable: realtime.reachable },
    },
    // Deployment/build identity (Vercel injects these at runtime)
    deployment: {
      gitCommit: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
      region: process.env.VERCEL_REGION ?? null,
      environment: process.env.NODE_ENV ?? null,
    },
    uptimeSeconds: Math.round(process.uptime()),
    degraded,
  }

  logEvent('info', 'health.detailed_report', { degraded })

  return NextResponse.json({ success: true, data }, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  })
}

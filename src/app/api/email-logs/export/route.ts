import { NextRequest } from 'next/server'
import { errorResponse } from '@/lib/api-utils'
import { getAuthContext, getOrgScope } from '@/lib/auth'
import { db } from '@/lib/db'
import { logEvent } from '@/lib/logger'
import { csvResponse, iso } from '@/lib/csv'

/**
 * GET /api/email-logs/export — CSV export of the email delivery log.
 *
 * Lets coordinators reconcile delivery outside the app ("did guest X get their
 * photos?") and gives SUPER_ADMINs a traceable record for email support tickets.
 * RBAC: email logs live under sessions which live under events, so the export
 * follows the same organization scoping as the rest of the app:
 *   - SUPER_ADMIN  → all email logs
 *   - ORG_ADMIN / FACILITATOR → only logs of their organization's sessions
 * Honors ?status= (QUEUED | SENT | FAILED). Row-capped.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401)
    }

    const searchParams = new URL(request.url).searchParams
    const status = searchParams.get('status') || ''

    const where: any = {}
    if (status) where.status = status

    const orgScope = getOrgScope(ctx)
    if (orgScope) {
      where.emailSession = { event: { organizationId: orgScope } }
    }

    const logs = await db.emailLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        emailSession: {
          select: { guestName: true, event: { select: { name: true } } },
        },
      },
    })

    const header = [
      'Email Log ID',
      'To',
      'Subject',
      'Status',
      'Error',
      'Event',
      'Session Guest',
      'Created At',
    ]

    logEvent('info', 'email_logs.export', { rows: logs.length, role: ctx.role, status: status || null })

    return csvResponse(
      'email-logs',
      header,
      logs.map((l) => [
        l.id,
        l.to,
        l.subject,
        l.status,
        l.error ?? '',
        l.emailSession?.event?.name ?? '',
        l.emailSession?.guestName ?? '',
        iso(l.createdAt),
      ])
    )
  } catch (err: any) {
    logEvent('error', 'email_logs.export_failed', { error: String(err?.message || err) })
    return errorResponse(err.message, 500)
  }
}

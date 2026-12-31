import { NextRequest } from 'next/server'
import { errorResponse } from '@/lib/api-utils'
import { getAuthContext, isSuperAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import { logEvent } from '@/lib/logger'
import { csvResponse, iso } from '@/lib/csv'

/**
 * GET /api/audit/export — CSV export of the audit trail.
 *
 * SUPER_ADMIN only (identical gate to GET /api/audit) — the audit trail is the
 * system's accountability record and must not leave the org's control through a
 * lesser role. Honors the same filters as the list API (?organizationId=,
 * ?eventId=, ?action=, ?entityType=) so what you see is what you export.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401)
    }
    if (!isSuperAdmin(ctx)) {
      return errorResponse('Only Super Admins can export audit logs', 403)
    }

    const searchParams = new URL(request.url).searchParams
    const organizationId = searchParams.get('organizationId') || ''
    const eventId = searchParams.get('eventId') || ''
    const action = searchParams.get('action') || ''
    const entityType = searchParams.get('entityType') || ''

    const where: any = {}
    if (organizationId) where.organizationId = organizationId
    if (eventId) where.eventId = eventId
    if (action) where.action = action
    if (entityType) where.entityType = entityType

    const logs = await db.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { name: true, email: true, role: true } },
        organization: { select: { name: true } },
        auditLogEvent: { select: { name: true } },
        auditLogSession: { select: { guestName: true } },
      },
    })

    const header = [
      'Timestamp',
      'Action',
      'Entity Type',
      'Entity ID',
      'Organization',
      'Event',
      'Session Guest',
      'Performed By',
      'Performer Role',
      'Details',
    ]

    logEvent('info', 'audit.export', { rows: logs.length, role: ctx.role })

    return csvResponse(
      'audit-log',
      header,
      logs.map((l) => [
        iso(l.createdAt),
        l.action,
        l.entityType,
        l.entityId ?? '',
        l.organization?.name ?? '',
        l.auditLogEvent?.name ?? '',
        l.auditLogSession?.guestName ?? '',
        l.performedBy ?? l.user?.name ?? '',
        l.user?.role ?? '',
        l.details ?? '',
      ])
    )
  } catch (err: any) {
    logEvent('error', 'audit.export_failed', { error: String(err?.message || err) })
    return errorResponse(err.message, 500)
  }
}

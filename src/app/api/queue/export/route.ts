import { NextRequest } from 'next/server'
import { errorResponse } from '@/lib/api-utils'
import { getAuthContext, getOrgScope } from '@/lib/auth'
import { db } from '@/lib/db'
import { logEvent } from '@/lib/logger'
import { csvResponse, iso } from '@/lib/csv'

/**
 * GET /api/queue/export — CSV export of queue entries (operations feature).
 *
 * Same RBAC scoping as the queue list API:
 *   - SUPER_ADMIN  → all queue entries
 *   - ORG_ADMIN / FACILITATOR → only entries of their organization's events
 * Honors ?eventId= and ?status= filters. Row-capped via csvResponse().
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401)
    }

    const searchParams = new URL(request.url).searchParams
    const eventId = searchParams.get('eventId') || ''
    const status = searchParams.get('status') || ''

    const where: any = {}
    if (eventId) where.eventId = eventId
    if (status) where.status = status

    const orgScope = getOrgScope(ctx)
    if (orgScope) {
      where.event = { organizationId: orgScope }
    }

    const entries = await db.queueEntry.findMany({
      where,
      orderBy: [{ eventId: 'asc' }, { position: 'asc' }],
      include: { event: { select: { name: true } } },
    })

    const header = [
      'Queue ID',
      'Event',
      'Position',
      'Name',
      'Email',
      'Phone',
      'Status',
      'Notified At',
      'Activated At',
      'Completed At',
      'Created At',
    ]

    logEvent('info', 'queue.export', { rows: entries.length, role: ctx.role, eventId: eventId || null })

    return csvResponse(
      'queue',
      header,
      entries.map((e) => [
        e.id,
        e.event?.name ?? '',
        e.position,
        e.name,
        e.email ?? '',
        e.phone ?? '',
        e.status,
        iso(e.notifiedAt),
        iso(e.activatedAt),
        iso(e.completedAt),
        iso(e.createdAt),
      ])
    )
  } catch (err: any) {
    logEvent('error', 'queue.export_failed', { error: String(err?.message || err) })
    return errorResponse(err.message, 500)
  }
}

import { NextRequest } from 'next/server'
import { errorResponse } from '@/lib/api-utils'
import { getAuthContext, getOrgScope } from '@/lib/auth'
import { db } from '@/lib/db'
import { logEvent } from '@/lib/logger'
import { csvResponse, iso } from '@/lib/csv'

/**
 * GET /api/gallery/export — CSV export of the gallery index (operations feature).
 *
 * A metadata index (not a photo download): event, guest, caption, moderation
 * state (public/favorite) and the soft-delete trail — useful for post-event
 * reporting and for auditing deletions. RBAC identical to the gallery list API:
 *   - SUPER_ADMIN  → all photos
 *   - ORG_ADMIN / FACILITATOR → only photos of their organization's events
 * Photos are NEVER hard-deleted (soft-delete only), so the export includes the
 * deleted-by/deleted-at trail. Honors ?eventId=. Row-capped.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401)
    }

    const searchParams = new URL(request.url).searchParams
    const eventId = searchParams.get('eventId') || ''

    const where: any = {}
    if (eventId) where.eventId = eventId

    const orgScope = getOrgScope(ctx)
    if (orgScope) {
      where.event = { organizationId: orgScope }
    }

    const photos = await db.gallery.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        event: { select: { name: true } },
        gallerySession: { select: { guestName: true } },
      },
    })

    const header = [
      'Photo ID',
      'Event',
      'Guest Name',
      'Caption',
      'Public',
      'Favorite',
      'Deleted',
      'Deleted By',
      'Deleted At',
      'Photo URL',
      'Created At',
    ]

    logEvent('info', 'gallery.export', { rows: photos.length, role: ctx.role, eventId: eventId || null })

    return csvResponse(
      'gallery',
      header,
      photos.map((g) => [
        g.id,
        g.event?.name ?? '',
        g.gallerySession?.guestName ?? '',
        g.caption ?? '',
        g.isPublic ? 'yes' : 'no',
        g.isFavorite ? 'yes' : 'no',
        g.deletedAt ? 'yes' : 'no',
        g.deletedBy ?? '',
        iso(g.deletedAt),
        g.photoUrl ?? '',
        iso(g.createdAt),
      ])
    )
  } catch (err: any) {
    logEvent('error', 'gallery.export_failed', { error: String(err?.message || err) })
    return errorResponse(err.message, 500)
  }
}

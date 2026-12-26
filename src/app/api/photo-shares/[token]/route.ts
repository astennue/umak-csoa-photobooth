import { NextRequest } from 'next/server'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { db } from '@/lib/db'

/**
 * GET /api/photo-shares/[token] — PUBLIC endpoint (no auth).
 *
 * Landing view for guests who scan the QR code on their printed photo strip.
 * Returns the digital copy URL while the share is valid; an "expired" flag otherwise.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params

    const share = await db.photoShare.findUnique({
      where: { token },
      include: {
        shareSession: {
          select: {
            guestName: true,
            event: { select: { name: true } },
            template: { select: { name: true } },
          },
        },
      },
    })

    if (!share || share.revoked) {
      return errorResponse('Share not found', 404)
    }

    const expired = share.expiresAt ? share.expiresAt.getTime() < Date.now() : false

    // Fire-and-forget view counter (never block the response)
    if (!expired) {
      db.photoShare
        .update({ where: { id: share.id }, data: { viewCount: { increment: 1 } } })
        .catch(() => {})
    }

    return successResponse({
      token: share.token,
      photoUrl: expired ? null : share.photoUrl,
      mediaType: share.mediaType,
      expired,
      expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
      createdAt: share.createdAt.toISOString(),
      guestName: share.shareSession?.guestName ?? null,
      eventName: share.shareSession?.event?.name ?? null,
      templateName: share.shareSession?.template?.name ?? null,
    })
  } catch (err: any) {
    console.error('[PhotoShares GET] Error:', err)
    return errorResponse(err.message || 'Failed to get photo share', 500)
  }
}

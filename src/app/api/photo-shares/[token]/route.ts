import { NextRequest } from 'next/server'
import { randomUUID } from 'crypto'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { getAuthContext } from '@/lib/auth'
import { db } from '@/lib/db'
import { uploadFile, isSupabaseConfigured } from '@/lib/supabase-storage'

/**
 * GET /api/photo-shares/[token] — PUBLIC endpoint (no auth).
 *
 * Landing view for guests who scan the QR code on their printed photo strip.
 * Returns the digital copy URL while the share is valid; an "expired" flag otherwise.
 */
export async function GET(
  request: NextRequest,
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

    // ── Boomerang companion lookup (video share linked to the same session) ──
    // When the share belongs to a session, try to surface the matching boomerang
    // video share so the guest landing page can offer a ping-pong preview too.
    let boomerangUrl: string | null = null
    let boomerangPhotoUrl: string | null = null
    if (share.sessionId) {
      const videoShare = await db.photoShare.findFirst({
        where: {
          sessionId: share.sessionId,
          mediaType: 'video',
          revoked: false,
        },
        orderBy: { createdAt: 'desc' },
      })
      if (videoShare) {
        const videoExpired = videoShare.expiresAt
          ? videoShare.expiresAt.getTime() < Date.now()
          : false
        if (!videoExpired) {
          boomerangUrl = `${request.nextUrl.origin}/s/${videoShare.token}`
          boomerangPhotoUrl = videoShare.photoUrl
        }
      }
    }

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
      boomerangUrl,
      boomerangPhotoUrl,
    })
  } catch (err: any) {
    console.error('[PhotoShares GET] Error:', err)
    return errorResponse(err.message || 'Failed to get photo share', 500)
  }
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024 // 8 MB (mirrors POST /api/photo-shares)

/**
 * PATCH /api/photo-shares/[token] — replace the share's photo (auth required).
 *
 * Body: { photoDataUrl: string } — a `data:image/...;base64,...` data URL.
 * Mirrors the validation + upload approach of POST /api/photo-shares
 * (same regex, same 8 MB cap, same Supabase "shares" bucket + filename pattern).
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Authentication required', 401)
    }

    const { token } = await params

    const body = await request.json()
    const { photoDataUrl } = body as { photoDataUrl?: string }

    // Validate the dataUrl (same pattern as POST /api/photo-shares)
    if (
      !photoDataUrl ||
      typeof photoDataUrl !== 'string' ||
      !photoDataUrl.startsWith('data:image/')
    ) {
      return errorResponse('A valid image dataUrl is required', 400)
    }
    const match = photoDataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/)
    if (!match) {
      return errorResponse('Unsupported image dataUrl format (use PNG or JPEG)', 400)
    }
    const mimeType = match[1]
    const buffer = Buffer.from(match[2], 'base64')
    if (buffer.length > MAX_IMAGE_BYTES) {
      return errorResponse('Image too large (max 8 MB)', 400)
    }

    const share = await db.photoShare.findUnique({ where: { token } })
    if (!share) {
      return errorResponse('Share not found', 404)
    }

    // Supabase Storage is required — the digital copy must be publicly reachable
    const supabaseReady = await isSupabaseConfigured()
    if (!supabaseReady) {
      return errorResponse('Storage not configured — cannot save share', 503)
    }

    // Upload to storage (same filename pattern as POST /api/photo-shares)
    const ext = mimeType === 'image/png' ? '.png' : '.jpg'
    const filename = `${Date.now()}-${randomUUID().slice(0, 8)}${ext}`
    const result = await uploadFile(buffer, filename, 'shares', mimeType)

    const updated = await db.photoShare.update({
      where: { token },
      data: { photoUrl: result.url },
    })

    return successResponse({
      token: updated.token,
      photoUrl: updated.photoUrl,
      mediaType: updated.mediaType,
    })
  } catch (err: any) {
    console.error('[PhotoShares PATCH] Error:', err)
    return errorResponse(err.message || 'Failed to update photo share', 500)
  }
}

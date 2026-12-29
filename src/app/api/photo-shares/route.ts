import { NextRequest } from 'next/server'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { getAuthContext } from '@/lib/auth'
import { db } from '@/lib/db'
import { uploadFile, isSupabaseConfigured } from '@/lib/supabase-storage'
import { randomUUID } from 'crypto'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

/**
 * POST /api/photo-shares — create a digital-copy share (photo or boomerang video).
 *
 * Body: { mediaType?: 'photo' | 'video' (default 'photo'), photoDataUrl?, videoDataUrl?, sessionId? }
 * - photo: { photoDataUrl } — a compact JPEG/PNG/WebP image dataUrl (max 8 MB)
 * - video: { videoDataUrl } — a `data:video/webm;base64,...` string (max 25 MB)
 *
 * 1. Uploads the media to Supabase Storage ("shares" bucket) → public URL
 * 2. Reads the admin-configured expiration (AppSetting "photo_share_expiration_hours")
 * 3. Creates a PhotoShare row with a short unique token and the appropriate mediaType
 *
 * The client then encodes `${origin}/s/${token}` as a QR code printed on the strip.
 */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024 // 8 MB
const MAX_VIDEO_BYTES = 25 * 1024 * 1024 // 25 MB

export async function POST(request: NextRequest) {
  // Rate limit: base64 media uploads are expensive (up to 25 MB payloads) —
  // a runaway client loop or abusive script must not flood the storage/log pipeline.
  const rl = checkRateLimit(request, { key: 'photo-shares:post', limit: 20, windowMs: 60_000 })
  if (!rl.ok) return rateLimitResponse(rl)

  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Authentication required', 401)
    }

    const body = await request.json()
    const {
      mediaType = 'photo',
      photoDataUrl,
      videoDataUrl,
      sessionId,
    } = body as {
      mediaType?: string
      photoDataUrl?: string
      videoDataUrl?: string
      sessionId?: string
    }

    const isVideo = mediaType === 'video'
    const isPhoto = mediaType === 'photo' || mediaType === undefined
    if (!isVideo && !isPhoto) {
      return errorResponse("mediaType must be 'photo' or 'video'", 400)
    }

    let mimeType: string
    let buffer: Buffer
    let filename: string

    if (isVideo) {
      // ── Boomerang video (mp4 preferred / webm fallback) ─────────────
      if (!videoDataUrl || typeof videoDataUrl !== 'string' || !videoDataUrl.startsWith('data:video/')) {
        return errorResponse('A valid video dataUrl is required', 400)
      }
      // MediaRecorder Blobs carry codec params in their type (e.g.
      // "video/mp4;codecs=avc1.42E01E"), so the dataUrl may include them.
      const videoMatch = videoDataUrl.match(/^data:(video\/(?:webm|mp4))(?:;[^;]+)*;base64,(.+)$/) as RegExpMatchArray | null
      if (!videoMatch) {
        return errorResponse('Unsupported video dataUrl format (use video/mp4 or video/webm)', 400)
      }
      const actualMime = videoMatch[1]
      buffer = Buffer.from(videoMatch[2], 'base64')
      if (buffer.length > MAX_VIDEO_BYTES) {
        return errorResponse('Video too large (max 25 MB)', 413)
      }
      // Store with the ACTUAL recorded MIME type — the storage layer self-heals
      // the bucket's MIME allowlist when a type is rejected (see uploadFile).
      mimeType = actualMime
      filename = `${Date.now()}-${randomUUID().slice(0, 8)}${actualMime === 'video/mp4' ? '.mp4' : '.webm'}`
    } else {
      // ── Static photo strip ──────────────────────────────────────────
      if (!photoDataUrl || typeof photoDataUrl !== 'string' || !photoDataUrl.startsWith('data:image/')) {
        return errorResponse('A valid image dataUrl is required', 400)
      }
      const match = photoDataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/)
      if (!match) {
        return errorResponse('Unsupported image dataUrl format (use PNG or JPEG)', 400)
      }
      mimeType = match[1]
      buffer = Buffer.from(match[2], 'base64')
      if (buffer.length > MAX_IMAGE_BYTES) {
        return errorResponse('Image too large (max 8 MB)', 400)
      }
      const ext = mimeType === 'image/png' ? '.png' : '.jpg'
      filename = `${Date.now()}-${randomUUID().slice(0, 8)}${ext}`
    }

    // Supabase Storage is required — the digital copy must be publicly reachable
    const supabaseReady = await isSupabaseConfigured()
    if (!supabaseReady) {
      return errorResponse('Storage not configured — cannot save share', 503)
    }

    // Resolve expiration setting (hours). 0 = never expires. Default: 7 days.
    let hours = 168
    try {
      const setting = await db.appSetting.findUnique({ where: { key: 'photo_share_expiration_hours' } })
      if (setting) {
        const parsed = parseInt(setting.value, 10)
        if (!Number.isNaN(parsed) && parsed >= 0) hours = parsed
      }
    } catch {
      // fall back to default
    }
    const expiresAt = hours > 0 ? new Date(Date.now() + hours * 3600 * 1000) : null

    // Optional session link (adds guest/event context on the share page)
    // Typed as the Prisma result so the reassignment below type-checks.
    let session: Awaited<ReturnType<typeof db.session.findUnique>> = null
    if (sessionId && typeof sessionId === 'string') {
      session = await db.session.findUnique({
        where: { id: sessionId },
        include: { event: { select: { id: true, name: true, organizationId: true } } },
      })
    }

    // Upload to storage
    const result = await uploadFile(buffer, filename, 'shares', mimeType)

    // Create share record with a short unique token (retry on collision)
    let created: Awaited<ReturnType<typeof db.photoShare.create>> | null = null
    for (let attempt = 0; attempt < 3 && !created; attempt++) {
      const token = generateToken()
      try {
        created = await db.photoShare.create({
          data: {
            token,
            photoUrl: result.url,
            mediaType: isVideo ? 'video' : 'photo',
            sessionId: session?.id ?? null,
            expiresAt,
          },
        })
      } catch (err: any) {
        // Unique violation → regenerate token; anything else rethrows
        if (!String(err?.code || '').includes('P2002')) throw err
      }
    }
    if (!created) return errorResponse('Failed to generate a unique share token', 500)

    const origin = request.nextUrl.origin
    return successResponse(
      {
        token: created.token,
        shareUrl: `${origin}/s/${created.token}`,
        photoUrl: created.photoUrl,
        mediaType: created.mediaType,
        expiresAt: created.expiresAt ? created.expiresAt.toISOString() : null,
        expirationHours: hours,
      },
      201
    )
  } catch (err: any) {
    console.error('[PhotoShares POST] Error:', err)
    return errorResponse(err.message || 'Failed to create photo share', 500)
  }
}

function generateToken(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < 12; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)]
  }
  return out
}

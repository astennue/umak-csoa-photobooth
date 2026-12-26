import { NextRequest } from 'next/server'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { getAuthContext } from '@/lib/auth'
import { db } from '@/lib/db'
import { uploadFile, isSupabaseConfigured } from '@/lib/supabase-storage'
import { randomUUID } from 'crypto'

/**
 * POST /api/photo-shares — create a digital-copy share for a photo strip.
 *
 * Body: { photoDataUrl, sessionId? }
 *
 * 1. Uploads the photo (compact JPEG dataUrl) to Supabase Storage → public URL
 * 2. Reads the admin-configured expiration (AppSetting "photo_share_expiration_hours")
 * 3. Creates a PhotoShare row with a short unique token
 *
 * The client then encodes `${origin}/?scan=${token}` as a QR code printed on the strip.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Authentication required', 401)
    }

    const body = await request.json()
    const { photoDataUrl, sessionId } = body as {
      photoDataUrl?: string
      sessionId?: string
    }

    if (!photoDataUrl || typeof photoDataUrl !== 'string' || !photoDataUrl.startsWith('data:image/')) {
      return errorResponse('A valid image dataUrl is required', 400)
    }

    // Decode the dataUrl
    const match = photoDataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/)
    if (!match) {
      return errorResponse('Unsupported image dataUrl format (use PNG or JPEG)', 400)
    }
    const mimeType = match[1]
    const buffer = Buffer.from(match[2], 'base64')
    if (buffer.length > 8 * 1024 * 1024) {
      return errorResponse('Image too large (max 8 MB)', 400)
    }

    // Supabase Storage is required — the digital copy must be publicly reachable
    const supabaseReady = await isSupabaseConfigured()
    if (!supabaseReady) {
      return errorResponse('Photo sharing requires Supabase Storage to be configured', 503)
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
    let session = null
    if (sessionId && typeof sessionId === 'string') {
      session = await db.session.findUnique({
        where: { id: sessionId },
        include: { event: { select: { id: true, name: true, organizationId: true } } },
      })
    }

    // Upload to storage
    const ext = mimeType === 'image/png' ? '.png' : '.jpg'
    const filename = `${Date.now()}-${randomUUID().slice(0, 8)}${ext}`
    const result = await uploadFile(buffer, filename, 'shares', mimeType)

    // Create share record with a short unique token (retry on collision)
    let created = null
    for (let attempt = 0; attempt < 3 && !created; attempt++) {
      const token = generateToken()
      try {
        created = await db.photoShare.create({
          data: {
            token,
            photoUrl: result.url,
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

    return successResponse(
      {
        token: created.token,
        photoUrl: created.photoUrl,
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

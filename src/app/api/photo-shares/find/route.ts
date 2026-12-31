import { NextRequest } from 'next/server'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { db } from '@/lib/db'
import { checkRateLimit } from '@/lib/rate-limit'

/**
 * POST /api/photo-shares/find — PUBLIC guest self-service endpoint (no auth).
 *
 * "Find my photos" on the guest scan page: a guest who lost their QR code can
 * look up their own digital copies by the exact email OR exact name they gave
 * at the booth. Privacy posture is deliberately conservative:
 *   - ONLY exact matches are returned (no partial/fuzzy matching, so nobody can
 *     enumerate other guests by typing fragments).
 *   - Only shares that are NOT revoked and NOT expired are returned.
 *   - Results are capped, and the whole endpoint is rate-limited per IP
 *     (5 lookups per minute) so it cannot be mass-scraped.
 *   - No contact details, session IDs, or internal IDs are exposed — just the
 *     same public view URLs a QR scan would give.
 */
const MAX_RESULTS = 20

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export async function POST(request: NextRequest) {
  try {
    const rl = checkRateLimit(request, { key: 'photo-shares:find', limit: 5, windowMs: 60_000 })
    if (!rl.ok) {
      return errorResponse(
        `Too many lookups — please wait ${rl.retryAfterSeconds}s and try again.`,
        429
      )
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return errorResponse('Invalid request body', 400)
    }
    const payload = (body ?? {}) as { email?: unknown; name?: unknown }
    const email = clean(payload.email).toLowerCase()
    const name = clean(payload.name)

    if (!email && !name) {
      return errorResponse('Enter the email or the exact name you gave at the booth.', 400)
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return errorResponse('That email address does not look valid.', 400)
    }
    if (name && name.length < 2) {
      return errorResponse('Enter your full name as you gave it at the booth.', 400)
    }

    // Exact-match only (case-insensitive). Email and name are OR-combined when
    // both are provided — each branch is already an exact identifier match.
    const sessionWhere = email && name
      ? { OR: [{ guestEmail: email }, { guestName: name }] }
      : email
        ? { guestEmail: email }
        : { guestName: name }

    const shares = await db.photoShare.findMany({
      where: {
        revoked: false,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        shareSession: sessionWhere,
      },
      include: {
        shareSession: {
          select: {
            guestName: true,
            event: { select: { name: true } },
            template: { select: { name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_RESULTS,
    })

    // Prefer one photo entry per session: a session can have a photo share AND
    // a boomerang video share — the landing page already shows the companion
    // video, so listing both would duplicate the guest's photos in the results.
    const seenSessions = new Set<string>()
    const results = shares
      .filter((s) => {
        if (!s.sessionId) return true
        if (seenSessions.has(s.sessionId)) return false
        seenSessions.add(s.sessionId)
        return true
      })
      .map((s) => ({
        token: s.token,
        mediaType: s.mediaType,
        guestName: s.shareSession?.guestName ?? null,
        eventName: s.shareSession?.event?.name ?? null,
        templateName: s.shareSession?.template?.name ?? null,
        createdAt: s.createdAt.toISOString(),
        expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
      }))

    return successResponse({ results, count: results.length })
  } catch (err) {
    console.error('[photo-shares/find] Error:', err)
    return errorResponse('Lookup failed — please try again in a moment.', 500)
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { getAuthContext } from '@/lib/auth'
import { sendMail } from '@/lib/mailer'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

/**
 * POST /api/email/send
 *
 * Delegates actual delivery to the shared mailer (src/lib/mailer.ts):
 *   Priority 1: SMTP (EmailConfig DB table)
 *   Priority 2: Resend (RESEND_API_KEY env)
 *   Priority 3: QUEUED EmailLog row
 *
 * Response shape preserved for successful sends:
 *   { success: true, data: { success: true, messageId, provider } }
 *
 * When the email could NOT actually be delivered (both providers failed or
 * are unconfigured), the response is now truthfully a failure instead of the
 * previous fake success:
 *   { success: false, queued: true, error: "...", data: { success: false, queued: true, ... } }
 * The client checks `json.success || json.data?.success`, so the failure is
 * correctly surfaced in the UI.
 */
export async function POST(request: NextRequest) {
  // Rate limit: outbound email delivery is the most abuse-worthy resource in
  // the system — cap per-client sends to a generous operator-safe ceiling.
  const rl = checkRateLimit(request, { key: 'email-send:post', limit: 10, windowMs: 60_000 })
  if (!rl.ok) return rateLimitResponse(rl)

  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401)
    }

    const body = await request.json()
    const { to, subject, message, photoDataUrl, templateName, sessionId, videoUrl, photoUrl } = body as {
      to: string
      subject: string
      message: string
      photoDataUrl: string
      templateName?: string
      sessionId?: string
      videoUrl?: string
      photoUrl?: string
    }

    // Validate required fields
    if (!to || typeof to !== 'string' || to.trim() === '') {
      return errorResponse('Recipient email is required', 400)
    }
    if (!subject || typeof subject !== 'string' || subject.trim() === '') {
      return errorResponse('Subject is required', 400)
    }
    if (!message || typeof message !== 'string') {
      return errorResponse('Message is required', 400)
    }
    if (!photoDataUrl || typeof photoDataUrl !== 'string') {
      return errorResponse('Photo data is required', 400)
    }

    const result = await sendMail({
      to,
      subject,
      text: message,
      photoDataUrl,
      templateName,
      sessionId,
      videoUrl,
      photoUrl,
    })

    if (result.sent) {
      return successResponse({
        success: true,
        messageId: result.messageId,
        provider: result.provider,
      }, 200)
    }

    // Could not deliver — surface the failure truthfully (no more fake success).
    const note = 'Email saved to queue but could not be sent — check SMTP settings'
    return NextResponse.json({
      success: false,
      queued: true,
      error: note,
      data: {
        success: false,
        queued: true,
        messageId: result.messageId,
        provider: result.provider,
        error: result.error,
        note,
      },
    }, { status: 200 })
  } catch (err: any) {
    return errorResponse(err.message || 'Internal server error', 500)
  }
}

/**
 * GET /api/email/send — recent EmailLog rows (limit 50, newest first).
 * Makes queued/failed emails observable for admins.
 */
export async function GET() {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401)
    }

    const logs = await db.emailLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    })

    return successResponse({ logs }, 200, { total: logs.length })
  } catch (err: any) {
    return errorResponse(err.message || 'Failed to load email logs', 500)
  }
}

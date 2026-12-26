import { successResponse, errorResponse } from '@/lib/api-utils'
import { getAuthContext, isSuperAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import { sendMail } from '@/lib/mailer'

/**
 * POST /api/email/queued — SUPER_ADMIN only.
 *
 * Gives QUEUED emails a second chance: retries all QUEUED EmailLog rows older
 * than 1 minute by re-calling sendMail with whatever can be reconstructed from
 * the stored row (to / subject / photoUrl). The original row is then marked
 * SENT or FAILED. If the row has no usable photo payload or URL (e.g. only the
 * truncated `dataurl:...` placeholder), it is marked FAILED with error
 * 'cannot reconstruct body'.
 */
export async function POST() {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Authentication required', 401)
    }
    if (!isSuperAdmin(ctx)) {
      return errorResponse('Only SUPER_ADMIN can retry queued emails', 403)
    }

    const cutoff = new Date(Date.now() - 60_000) // older than 1 minute

    const queued = await db.emailLog.findMany({
      where: { status: 'QUEUED', createdAt: { lt: cutoff } },
      orderBy: { createdAt: 'asc' },
      take: 20, // bounded batch per invocation
    })

    let sent = 0
    let failed = 0
    const results: { id: string; to: string; status: string; error?: string }[] = []

    for (const log of queued) {
      // Reconstruct what we can from the stored row.
      let photoDataUrl: string | undefined
      let photoUrl: string | undefined

      const storedPhotoUrl = log.photoUrl
      if (storedPhotoUrl) {
        if (
          /^data:image\/[a-zA-Z+.-]+;base64,/.test(storedPhotoUrl) &&
          !storedPhotoUrl.includes('...(truncated)')
        ) {
          // A full data URL was stored — can be re-attached.
          photoDataUrl = storedPhotoUrl
        } else if (/^https?:\/\//i.test(storedPhotoUrl)) {
          // A real photo URL was stored — include it as a clickable link.
          photoUrl = storedPhotoUrl
        }
      }

      if (!photoDataUrl && !photoUrl) {
        // No usable photo payload/URL and the original message body was never
        // persisted — we cannot reconstruct a meaningful email.
        await db.emailLog.update({
          where: { id: log.id },
          data: { status: 'FAILED', error: 'cannot reconstruct body' },
        })
        failed++
        results.push({ id: log.id, to: log.to, status: 'FAILED', error: 'cannot reconstruct body' })
        continue
      }

      try {
        // skipLog: sendMail must not create duplicate rows — we update the
        // original QUEUED row below instead.
        const result = await sendMail({
          to: log.to,
          subject: log.subject,
          text: 'Here is your photo from the UMak CSOA Photobooth! (Retried from the email queue.)',
          photoDataUrl,
          photoUrl,
          sessionId: log.sessionId ?? undefined,
          skipLog: true,
        })

        if (result.sent) {
          await db.emailLog.update({
            where: { id: log.id },
            data: { status: 'SENT', error: null },
          })
          sent++
          results.push({ id: log.id, to: log.to, status: 'SENT', error: undefined })
        } else {
          await db.emailLog.update({
            where: { id: log.id },
            data: { status: 'FAILED', error: result.error || 'Retry failed' },
          })
          failed++
          results.push({ id: log.id, to: log.to, status: 'FAILED', error: result.error })
        }
      } catch (retryErr: any) {
        const error = retryErr?.message || 'Retry failed'
        await db.emailLog.update({
          where: { id: log.id },
          data: { status: 'FAILED', error },
        })
        failed++
        results.push({ id: log.id, to: log.to, status: 'FAILED', error })
      }
    }

    return successResponse({
      retried: queued.length,
      sent,
      failed,
      results,
    })
  } catch (err: any) {
    return errorResponse(err.message || 'Failed to retry queued emails', 500)
  }
}

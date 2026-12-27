import { NextRequest } from 'next/server'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { getAuthContext } from '@/lib/auth'
import { db } from '@/lib/db'
import { sendMail } from '@/lib/mailer'

/**
 * POST /api/settings/email/test — Send a test email through the REAL delivery
 * chain used in production (shared mailer): SMTP (EmailConfig) → Resend → queue.
 *
 * Previously this route only tested raw SMTP and hard-failed when SMTP was not
 * configured, giving no way to verify the Resend fallback. Now it exercises the
 * exact same code path real emails take and reports which provider delivered.
 */
export async function POST(request: NextRequest) {
  try {
    const authContext = await getAuthContext()
    if (!authContext.userId) {
      return errorResponse('Authentication required', 401)
    }

    const body = await request.json().catch(() => ({}))
    const { testEmail } = body as { testEmail?: string }

    // Default recipient: configured from_email, else smtp_user, else the sender
    const configs = await db.emailConfig.findMany()
    const configMap: Record<string, string> = {}
    for (const c of configs) {
      configMap[c.key] = c.value
    }
    const recipient = (testEmail && testEmail.trim()) || configMap['from_email'] || configMap['smtp_user']
    if (!recipient) {
      return errorResponse(
        'No recipient available. Provide a test email address, or configure From Email / SMTP User first.',
        400
      )
    }

    const html = `
      <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e5e7eb;">
        <div style="background: linear-gradient(135deg, #011a14 0%, #064e3b 100%); padding: 24px 32px; text-align: center;">
          <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 700;">UMak CSOA Photobooth</h1>
        </div>
        <div style="padding: 24px 32px;">
          <h2 style="color: #064e3b; font-size: 18px; margin: 0 0 12px;">Test Email Successful</h2>
          <p style="color: #374151; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
            If you received this email, your email configuration is working correctly. Photo strip emails will be sent using the same delivery chain.
          </p>
          <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px; margin: 16px 0;">
            <p style="color: #166534; font-size: 14px; margin: 0;"><strong>Delivery chain:</strong> SMTP → Resend → queue</p>
          </div>
        </div>
        <div style="background: #f9fafb; padding: 16px 32px; text-align: center; border-top: 1px solid #e5e7eb;">
          <p style="color: #9ca3af; font-size: 12px; margin: 0;">
            UMak CSOA Photobooth Management System
          </p>
        </div>
      </div>
    `

    const result = await sendMail({
      to: recipient,
      subject: 'UMak CSOA Photobooth — Test Email',
      html,
      text: 'Test email from UMak CSOA Photobooth. If you received this, email delivery is working.',
    })

    if (result.sent) {
      return successResponse({
        success: true,
        messageId: result.messageId,
        provider: result.provider,
        message: `Test email sent to ${recipient} via ${result.provider === 'smtp' ? 'SMTP' : 'Resend'}`,
      })
    }

    return errorResponse(
      result.error ||
        'Email could not be sent — neither SMTP nor Resend is configured. It was saved to the email queue instead.',
      400
    )
  } catch (err: any) {
    console.error('[Email Test] Error:', err)
    return errorResponse(
      err.message || 'Failed to send test email',
      500
    )
  }
}

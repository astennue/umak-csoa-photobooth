import nodemailer from 'nodemailer'
import { Resend } from 'resend'
import { db } from '@/lib/db'

/**
 * Shared server-side mailer.
 *
 * Delivery priority:
 *   1. SMTP via nodemailer (config loaded from the EmailConfig DB table —
 *      keys: smtp_host, smtp_port, smtp_user, smtp_pass, from_name, from_email).
 *   2. Resend HTTP API (only when RESEND_API_KEY env var is set) — fallback.
 *   3. QUEUED EmailLog row (observable in EmailLog; can be retried later via
 *      POST /api/email/queued).
 *
 * sendMail() NEVER throws. Every attempt is logged to the EmailLog table:
 *   - successful send  -> status 'SENT'
 *   - SMTP failure     -> status 'FAILED' (with the error message)
 *   - Resend failure   -> status 'FAILED' (with the error message)
 *   - both unavailable -> status 'QUEUED'
 */

export interface SendMailOptions {
  to: string
  subject: string
  /** Pre-built HTML body. When omitted, a branded default template is built from `text` / `templateName`. */
  html?: string
  /** Plain-text body (also used as the text part of the email). */
  text?: string
  /** Base64 data URL of the photo to attach inline (kept under a size cap). */
  photoDataUrl?: string
  /** Public URL of the photo — included in the body as a clickable link and stored in EmailLog.photoUrl. */
  photoUrl?: string
  /** Public URL of the video — included in the body as a clickable link. */
  videoUrl?: string
  /** Optional Session id, stored on the EmailLog row. */
  sessionId?: string
  /** Optional template display name shown in the default email header. */
  templateName?: string
  /** When true, no EmailLog rows are written by sendMail (caller owns logging — used by the retry endpoint). */
  skipLog?: boolean
}

export type SendMailProvider = 'smtp' | 'resend' | 'queued'

export interface SendMailResult {
  sent: boolean
  provider: SendMailProvider
  messageId?: string
  /** Present when sent === false (or queued) describing why. */
  error?: string
}

/** Photos larger than this are not attached (links are used instead). */
const MAX_PHOTO_ATTACHMENT_BYTES = 8 * 1024 * 1024
/** Boomerang videos larger than this are not attached (links are used instead). */
const MAX_VIDEO_ATTACHMENT_BYTES = 20 * 1024 * 1024

/**
 * Downloads the boomerang video server-side from its public share URL so it
 * can be ATTACHED to the email (guests receive the actual .mp4/.webm file,
 * not just a link — many guests miss link-only emails).
 * Returns null on any failure — the link remains in the body either way.
 */
async function fetchVideoAttachment(
  videoUrl: string
): Promise<{ buffer: Buffer; filename: string; contentType: string } | null> {
  try {
    if (!/^https?:\/\//i.test(videoUrl)) return null
    const res = await fetch(videoUrl, { signal: AbortSignal.timeout(15000) })
    if (!res.ok) return null
    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim()
    const urlLooksVideo = /\.(mp4|webm)(\?|$)/i.test(videoUrl)
    if (!contentType.startsWith('video/') && !urlLooksVideo) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length === 0 || buf.length > MAX_VIDEO_ATTACHMENT_BYTES) return null
    const ext = contentType.includes('webm') || /\.webm(\?|$)/i.test(videoUrl) ? 'webm' : 'mp4'
    return {
      buffer: buf,
      filename: `boomerang-${Date.now()}.${ext}`,
      contentType: contentType || (ext === 'mp4' ? 'video/mp4' : 'video/webm'),
    }
  } catch {
    return null
  }
}

// ─── Resend client (lazy) ─────────────────────────────────────────────────
// API key priority: EmailConfig DB row (resend_api_key) → RESEND_API_KEY env.
function getResendClient(dbApiKey?: string): Resend | null {
  const apiKey = (dbApiKey && dbApiKey.trim()) || process.env.RESEND_API_KEY
  if (!apiKey || apiKey === 're_xxxxx' || apiKey.trim() === '') {
    return null
  }
  return new Resend(apiKey)
}

// ─── SMTP config from EmailConfig table ───────────────────────────────────
export interface SmtpSettings {
  smtpHost?: string
  smtpPort: number
  smtpUser?: string
  smtpPass?: string
  fromName: string
  fromEmail?: string
  /** Resend API key stored in EmailConfig (falls back to RESEND_API_KEY env). */
  resendApiKey?: string
  /** Verified sender address for Resend (falls back to fromEmail, then onboarding@resend.dev). */
  resendFrom?: string
}

async function loadEmailConfig(): Promise<SmtpSettings> {
  const configs = await db.emailConfig.findMany()
  const configMap: Record<string, string> = {}
  for (const c of configs) {
    configMap[c.key] = c.value
  }

  const smtpHost = configMap['smtp_host']
  const smtpPort = parseInt(configMap['smtp_port'] || '587', 10)
  const smtpUser = configMap['smtp_user']
  const smtpPass = configMap['smtp_pass']
  const fromName = configMap['from_name'] || 'UMak CSOA Photobooth'
  const fromEmail = configMap['from_email'] || smtpUser
  const resendApiKey = configMap['resend_api_key']
  const resendFrom = configMap['resend_from']

  return { smtpHost, smtpPort, smtpUser, smtpPass, fromName, fromEmail, resendApiKey, resendFrom }
}

/**
 * Non-sending readiness report for the System Health panel.
 * Reports which delivery paths are configured right now (SMTP row in
 * EmailConfig table, Resend key in DB row or RESEND_API_KEY env) without
 * touching any credentials in the response.
 */
export async function getEmailDeliveryStatus(): Promise<{
  smtpConfigured: boolean
  resendConfigured: boolean
}> {
  let smtpConfigured = false
  let resendConfigured = false
  try {
    const s = await loadEmailConfig()
    smtpConfigured = Boolean(s.smtpHost && s.smtpUser && s.smtpPass)
    const key = (s.resendApiKey && s.resendApiKey.trim()) || process.env.RESEND_API_KEY
    resendConfigured = Boolean(key && key.trim() !== '' && key !== 're_xxxxx')
  } catch {
    // Config table unavailable — both report unconfigured; caller shows degraded.
  }
  return { smtpConfigured, resendConfigured }
}

// ─── dataUrl parsing ──────────────────────────────────────────────────────
function parseDataUrl(dataUrl: string): { buffer: Buffer; mimeType: string; extension: string } {
  const matches = dataUrl.match(/^data:(image\/[a-zA-Z+.-]+);base64,(.+)$/)
  if (!matches) {
    throw new Error('Invalid dataUrl format. Expected data:image/...;base64,...')
  }

  const mimeType = matches[1]
  const base64Data = matches[2]
  const buffer = Buffer.from(base64Data, 'base64')

  const mimeToExt: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
  }
  const extension = mimeToExt[mimeType] || 'png'

  return { buffer, mimeType, extension }
}

// ─── HTML helpers ─────────────────────────────────────────────────────────
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Branded default email body — mirrors the template previously inlined in /api/email/send. */
function buildDefaultHtml(opts: SendMailOptions, hasInlinePhoto: boolean): string {
  const message = opts.text || 'Here is your photo from the UMak CSOA Photobooth!'
  const links: { label: string; url: string }[] = []
  if (opts.photoUrl) links.push({ label: 'Download your photo', url: opts.photoUrl })
  if (opts.videoUrl) links.push({ label: 'View / download your boomerang video', url: opts.videoUrl })

  const linksHtml = links.length
    ? `<div style="text-align:center; margin: 20px 0 0;">
        ${links
          .map(
            (l) =>
              `<p style="margin: 8px 0;"><a href="${escapeHtml(l.url)}" style="color:#064e3b; font-weight:600; text-decoration:underline;">${l.label}</a></p>`
          )
          .join('')}
      </div>`
    : ''

  return `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e5e7eb;">
      <div style="background: linear-gradient(135deg, #011a14 0%, #064e3b 100%); padding: 24px 32px; text-align: center;">
        <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 700;">UMak CSOA Photobooth</h1>
        ${opts.templateName ? `<p style="color: #6ee7b7; margin: 4px 0 0; font-size: 14px;">Template: ${escapeHtml(opts.templateName)}</p>` : ''}
      </div>
      <div style="padding: 24px 32px;">
        <p style="color: #374151; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
          ${message.replace(/\n/g, '<br/>')}
        </p>
        ${
          hasInlinePhoto
            ? `<div style="text-align: center; margin: 24px 0;">
          <img
            src="cid:photobooth-photo"
            alt="Your Photobooth Photo"
            style="max-width: 100%; border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.15);"
          />
        </div>`
            : ''
        }
        ${linksHtml}
        <p style="color: #6b7280; font-size: 13px; text-align: center; margin: 16px 0 0;">
          This photo was captured at a UMak CSOA event. Enjoy your memory!
        </p>
      </div>
      <div style="background: #f9fafb; padding: 16px 32px; text-align: center; border-top: 1px solid #e5e7eb;">
        <p style="color: #9ca3af; font-size: 12px; margin: 0;">
          UMak CSOA Photobooth Management System
        </p>
      </div>
    </div>
  `
}

// ─── EmailLog helper (never throws) ───────────────────────────────────────
async function logEmail(data: {
  to: string
  subject: string
  status: string
  photoUrl?: string | null
  error?: string | null
  sessionId?: string | null
}): Promise<string | null> {
  try {
    const row = await db.emailLog.create({
      data: {
        to: data.to,
        subject: data.subject,
        status: data.status,
        photoUrl: data.photoUrl ?? null,
        error: data.error ?? null,
        sessionId: data.sessionId?.trim() || null,
      },
    })
    return row.id
  } catch (logErr: any) {
    console.warn('[Mailer] Failed to write EmailLog row:', logErr?.message || logErr)
    return null
  }
}

// ─── sendMail ─────────────────────────────────────────────────────────────
export async function sendMail(opts: SendMailOptions): Promise<SendMailResult> {
  const to = (opts.to || '').trim()
  const subject = (opts.subject || '').trim()

  // Parse the photo dataUrl (best-effort — an unparseable photo degrades to links only)
  let photo: { buffer: Buffer; mimeType: string; extension: string } | null = null
  if (opts.photoDataUrl) {
    try {
      photo = parseDataUrl(opts.photoDataUrl)
    } catch {
      photo = null
    }
  }
  const attachPhoto = !!photo && photo.buffer.length <= MAX_PHOTO_ATTACHMENT_BYTES
  const fileName = `photobooth-photo-${Date.now()}.${photo?.extension || 'png'}`

  // Boomerang video attachment — fetched server-side from the public share URL
  // (keeps request bodies small AND guarantees the guest receives the file).
  let videoAttachment: { buffer: Buffer; filename: string; contentType: string } | null = null
  if (opts.videoUrl) {
    videoAttachment = await fetchVideoAttachment(opts.videoUrl)
  }

  const html = opts.html ?? buildDefaultHtml(opts, attachPhoto)
  const text = opts.text || 'Here is your photo from the UMak CSOA Photobooth!'

  let lastError: string | undefined

  // ─── Priority 1: SMTP (from EmailConfig DB table) ────────────────────────
  let smtpSettings: SmtpSettings | null = null
  try {
    smtpSettings = await loadEmailConfig()
  } catch (cfgErr: any) {
    console.warn('[Mailer] Failed to load EmailConfig:', cfgErr?.message || cfgErr)
  }

  const smtpConfigured = !!(smtpSettings && smtpSettings.smtpHost && smtpSettings.smtpUser && smtpSettings.smtpPass)

  if (smtpConfigured && smtpSettings) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpSettings.smtpHost,
        port: smtpSettings.smtpPort,
        secure: smtpSettings.smtpPort === 465,
        auth: {
          user: smtpSettings.smtpUser as string,
          pass: smtpSettings.smtpPass as string,
        },
      })

      const attachments = [
        ...(attachPhoto && photo
          ? [
              {
                filename: fileName,
                content: photo.buffer,
                contentType: photo.mimeType,
                cid: 'photobooth-photo', // Referenced in HTML as <img src="cid:photobooth-photo" />
              },
              {
                filename: fileName,
                content: photo.buffer,
                contentType: photo.mimeType,
                disposition: 'attachment',
              },
            ]
          : []),
        ...(videoAttachment
          ? [
              {
                filename: videoAttachment.filename,
                content: videoAttachment.buffer,
                contentType: videoAttachment.contentType,
                disposition: 'attachment',
              },
            ]
          : []),
      ]

      const info = await transporter.sendMail({
        from: `"${smtpSettings.fromName}" <${smtpSettings.fromEmail}>`,
        to,
        subject,
        html,
        text,
        attachments,
      })

      const messageId = info.messageId || 'sent-via-smtp'
      if (!opts.skipLog) {
        await logEmail({
          to,
          subject,
          status: 'SENT',
          photoUrl: opts.photoUrl ?? (attachPhoto ? `attachment:${fileName}` : null),
          sessionId: opts.sessionId,
        })
      }
      return { sent: true, provider: 'smtp', messageId }
    } catch (smtpErr: any) {
      lastError = smtpErr?.message || 'SMTP send failed'
      console.warn('[Mailer] SMTP send failed:', lastError)
      if (!opts.skipLog) {
        await logEmail({
          to,
          subject,
          status: 'FAILED',
          error: lastError,
          sessionId: opts.sessionId,
        })
      }
      // Fall through to Resend
    }
  }

  // ─── Priority 2: Resend fallback ─────────────────────────────────────────
  // Sender priority: EmailConfig resend_from → from_email → onboarding@resend.dev
  const resendFromAddr =
    (smtpSettings?.resendFrom && smtpSettings.resendFrom.trim()) ||
    (smtpSettings?.fromEmail && smtpSettings.fromEmail.trim()) ||
    'onboarding@resend.dev'
  const resend = getResendClient(smtpSettings?.resendApiKey)
  if (resend) {
    try {
      const emailResult = await resend.emails.send({
        from: `${smtpSettings?.fromName || 'UMak CSOA Photobooth'} <${resendFromAddr}>`,
        to,
        subject,
        html,
        text,
        attachments: [
          ...(attachPhoto && photo
            ? [
                {
                  filename: fileName,
                  content: photo.buffer,
                  contentType: photo.mimeType,
                },
              ]
            : []),
          ...(videoAttachment
            ? [
                {
                  filename: videoAttachment.filename,
                  content: videoAttachment.buffer,
                  contentType: videoAttachment.contentType,
                },
              ]
            : []),
        ],
      })

      // The Resend SDK does NOT throw on API errors — it returns { data, error }.
      // A response with .error set must be treated as a failed send.
      const apiError = (emailResult as any)?.error
      if (apiError) {
        const errMessage =
          typeof apiError === 'object'
            ? (apiError.message || apiError.name || JSON.stringify(apiError))
            : String(apiError)
        lastError = `Resend API error: ${errMessage}`
        console.warn('[Mailer] Resend API rejected the email:', lastError)
        if (!opts.skipLog) {
          await logEmail({
            to,
            subject,
            status: 'FAILED',
            error: lastError,
            sessionId: opts.sessionId,
          })
        }
        // Fall through to queue
      } else {
        const messageId = emailResult.data?.id || 'sent-via-resend'
        if (!opts.skipLog) {
          await logEmail({
            to,
            subject,
            status: 'SENT',
            photoUrl: opts.photoUrl ?? (attachPhoto ? `attachment:${fileName}` : null),
            sessionId: opts.sessionId,
          })
        }
        return { sent: true, provider: 'resend', messageId }
      }
    } catch (resendErr: any) {
      lastError = resendErr?.message || 'Resend send failed'
      console.warn('[Mailer] Resend send failed:', lastError)
      if (!opts.skipLog) {
        await logEmail({
          to,
          subject,
          status: 'FAILED',
          error: lastError,
          sessionId: opts.sessionId,
        })
      }
      // Fall through to queue
    }
  }

  // ─── Priority 3: Database queue (EmailLog status QUEUED) ─────────────────
  const queuedPhotoUrl =
    opts.photoUrl ??
    (photo ? `dataurl:${photo.mimeType};base64,...(truncated)` : null)

  // No provider was even attempted — record why so QUEUED rows are self-explanatory.
  if (!lastError) {
    const reasons: string[] = []
    if (!smtpConfigured) reasons.push('SMTP not configured')
    if (!resend) reasons.push('Resend not configured')
    lastError = reasons.length ? reasons.join('; ') : undefined
  }

  const queuedLogId = opts.skipLog
    ? null
    : await logEmail({
        to,
        subject,
        status: 'QUEUED',
        photoUrl: queuedPhotoUrl,
        error: lastError,
        sessionId: opts.sessionId,
      })

  return {
    sent: false,
    provider: 'queued',
    messageId: queuedLogId ?? undefined,
    error:
      lastError ||
      'Email could not be sent — SMTP and Resend are both unavailable or not configured. Saved to the email queue.',
  }
}

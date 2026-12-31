'use client'

import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import QRCodeLib from 'qrcode'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Download, QrCode, Clock, AlertCircle, Loader2, ChevronDown, ChevronUp, Search, UserSearch } from 'lucide-react'
import { createReversedClipUrl, createPingPongPlayer } from '@/lib/boomerang'
import { SocialShareBar } from '@/components/social-share-bar'

interface ShareData {
  token: string
  photoUrl: string | null
  mediaType?: string | null // "photo" | "video" (boomerang webm)
  expired: boolean
  expiresAt: string | null
  createdAt: string
  guestName: string | null
  eventName: string | null
  templateName: string | null
  /** Guest landing URL for the matching boomerang video share (same session), if any. */
  boomerangUrl?: string | null
  /** Direct URL of the matching boomerang video (same session), if any. */
  boomerangPhotoUrl?: string | null
}

/**
 * True boomerang playback: plays the clip forward, then plays a reversed copy,
 * then loops — ping-pong. While the reversed clip is being generated the forward
 * video simply loops so something is always visible; if reversal fails we keep
 * the plain loop forever (graceful degradation).
 */
/** Derive the download file extension from the stored video URL (.mp4 / .webm). */
function videoExt(url: string | null | undefined): string {
  return /\.mp4(\?|$)/i.test(url ?? '') ? '.mp4' : '.webm'
}

function BoomerangPlayer({
  src,
  className,
  "aria-label": ariaLabel,
}: {
  src: string
  className?: string
  'aria-label'?: string
}) {
  const forwardRef = useRef<HTMLVideoElement>(null)
  const reverseRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    let cancelled = false
    let destroyPlayer: (() => void) | null = null
    let reversedUrl: string | null = null

    ;(async () => {
      // Best-effort reversed clip generation (may take a moment or fail).
      const reversed = await createReversedClipUrl(src, { maxWidth: 480 })
      if (cancelled) {
        if (reversed) URL.revokeObjectURL(reversed.url)
        return
      }
      if (!reversed || !forwardRef.current || !reverseRef.current) {
        // Reversal failed — keep the plain forward loop.
        return
      }
      reversedUrl = reversed.url
      reverseRef.current.src = reversedUrl
      destroyPlayer = createPingPongPlayer(forwardRef.current, reverseRef.current)
    })()

    return () => {
      cancelled = true
      if (destroyPlayer) destroyPlayer()
      if (reversedUrl) URL.revokeObjectURL(reversedUrl)
    }
  }, [src])

  return (
    <div className={`relative ${className ?? ''}`} role="img" aria-label={ariaLabel}>
      {/* Forward clip — visible; loops while the reversed copy is pending */}
      <video
        ref={forwardRef}
        src={src}
        autoPlay
        loop
        muted
        playsInline
        className="w-full h-auto rounded-md bg-black"
      />
      {/* Reversed clip — hidden; the ping-pong player toggles visibility */}
      <video
        ref={reverseRef}
        muted
        playsInline
        className="w-full h-auto rounded-md bg-black"
        style={{ display: 'none' }}
      />
    </div>
  )
}

/** One "find my photos" result row (public data only — no emails or IDs). */
interface FindResult {
  token: string
  mediaType?: string | null
  guestName: string | null
  eventName: string | null
  templateName: string | null
  createdAt: string
  expiresAt: string | null
}

/**
 * Public landing page for guests who scan the QR code printed on their photo strip.
 * Rendered from the root route via `/?scan=<token>` — no login required.
 */
export default function PhotoShareView({ token }: { token: string }) {
  const [share, setShare] = useState<ShareData | null>(null)
  const [status, setStatus] = useState<'loading' | 'ok' | 'not-found'>('loading')
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)

  // ── "Find my photos" self-service (guest lost their QR code) ──
  const [findOpen, setFindOpen] = useState(false)
  const [findEmail, setFindEmail] = useState('')
  const [findName, setFindName] = useState('')
  const [findStatus, setFindStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [findError, setFindError] = useState('')
  const [findResults, setFindResults] = useState<FindResult[]>([])

  const runFind = async () => {
    setFindStatus('loading')
    setFindError('')
    try {
      const res = await fetch('/api/photo-shares/find', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: findEmail, name: findName }),
      })
      const json = await res.json()
      const payload = json?.data ?? json
      if (!res.ok) {
        setFindError(payload?.error || 'Lookup failed — please try again.')
        setFindStatus('error')
        setFindResults([])
        return
      }
      setFindResults(Array.isArray(payload?.results) ? payload.results : [])
      setFindStatus('done')
    } catch {
      setFindError('Network error — please check your connection and try again.')
      setFindStatus('error')
      setFindResults([])
    }
  }

  // Generate a QR code encoding this page's URL so guests can re-open the share
  // later (e.g. from a printed handout). Silently skipped on failure.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const url = window.location.href
        const dataUrl = await QRCodeLib.toDataURL(url, {
          margin: 1,
          width: 200,
          color: { dark: '#064e3b', light: '#ffffff' },
        })
        if (!cancelled) setQrDataUrl(dataUrl)
      } catch {
        /* generation failed — render nothing */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/photo-shares/${encodeURIComponent(token)}`)
        if (cancelled) return
        if (!res.ok) {
          setStatus('not-found')
          return
        }
        const json = await res.json()
        if (cancelled) return
        setShare(json.data ?? json)
        setStatus('ok')
      } catch {
        if (!cancelled) setStatus('not-found')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [token])

  const expired = share?.expired

  // Canonical guest URL + caption for the social share bar. The QR code encodes
  // /?scan=<token>, so that is the URL friends should receive too.
  const shareUrl =
    typeof window !== 'undefined' && share
      ? `${window.location.origin}/?scan=${encodeURIComponent(share.token)}`
      : ''
  const shareCaption = share
    ? `My photobooth strip${share.eventName ? ` from ${share.eventName}` : ''} at the UMak CSOA Photobooth!`
    : 'My photobooth strip from the UMak CSOA Photobooth!'

  const qrSection = qrDataUrl ? (
    <div className="flex flex-col items-center gap-2">
      <div className="bg-white rounded-xl p-3 shadow-lg">
        <img
          src={qrDataUrl}
          alt="QR code linking back to this digital copy page"
          className="size-28"
        />
      </div>
      <p className="text-[11px] text-emerald-200/70 text-center">Scan to open this page again</p>
    </div>
  ) : null

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-br from-emerald-900 via-emerald-800 to-emerald-950">
      {/* Header */}
      <header className="flex items-center justify-center gap-3 py-6 px-4">
        <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-white ring-2 ring-emerald-400/40 shadow-lg p-1.5">
          <Image
            src="/umak-csoa-logo.png"
            alt="UMak CSOA"
            fill
            sizes="48px"
            className="object-contain p-1"
          />
        </div>
        <div>
          <p className="text-lg font-bold text-white leading-tight">UMak CSOA</p>
          <p className="text-xs text-emerald-300/80">Photobooth Digital Copy</p>
        </div>
      </header>

      {/* Main content */}
      <main className="flex-1 flex items-start justify-center px-4 pb-8">
        {status === 'loading' && (
          <div className="flex flex-col items-center gap-3 mt-16" role="status" aria-label="Loading">
            <Loader2 className="size-8 text-emerald-300 animate-spin" />
            <p className="text-sm text-white/60">
              {share?.mediaType === 'video' ? 'Loading your boomerang...' : 'Loading your photo strip...'}
            </p>
          </div>
        )}

        {status === 'not-found' && (
          <Card className="w-full max-w-sm mt-16 bg-white/95 border-0">
            <CardContent className="pt-6 pb-6 flex flex-col items-center gap-3 text-center">
              <div className="rounded-full bg-red-100 p-3">
                <AlertCircle className="size-8 text-red-600" />
              </div>
              <h1 className="text-lg font-bold text-stone-900">Photo not found</h1>
              <p className="text-sm text-stone-600">
                This QR code link doesn&apos;t match any photo strip. Please check that you
                scanned the complete code, or ask the photobooth staff for help.
              </p>
            </CardContent>
          </Card>
        )}

        {status === 'ok' && expired && (
          <Card className="w-full max-w-sm mt-16 bg-white/95 border-0">
            <CardContent className="pt-6 pb-6 flex flex-col items-center gap-3 text-center">
              <div className="rounded-full bg-amber-100 p-3">
                <Clock className="size-8 text-amber-600" />
              </div>
              <h1 className="text-lg font-bold text-stone-900">This link has expired</h1>
              <p className="text-sm text-stone-600">
                {share?.expiresAt
                  ? `The digital copy was available until ${new Date(share.expiresAt).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}.`
                  : 'The digital copy is no longer available.'}
                <br />
                If you still need your photos, please contact the photobooth staff or the event
                organizer.
              </p>
            </CardContent>
          </Card>
        )}

        {status === 'ok' && !expired && share?.photoUrl && share?.mediaType === 'video' && (
          <div className="w-full max-w-sm flex flex-col gap-4">
            <Card className="bg-white border-0 shadow-2xl">
              <CardContent className="p-4">
                {/* Boomerang video — true ping-pong (forward then reversed) playback */}
                <BoomerangPlayer
                  src={share.photoUrl}
                  aria-label={`Boomerang video${share.guestName ? ` of ${share.guestName}` : ''}`}
                />
              </CardContent>
            </Card>

            <div className="flex flex-col gap-2">
              <Button
                asChild
                size="lg"
                className="bg-emerald-500 hover:bg-emerald-400 text-white font-semibold gap-2"
              >
                <a href={share.photoUrl} download={`boomerang-${share.token}${videoExt(share.photoUrl)}`} target="_blank" rel="noopener noreferrer">
                  <Download className="size-5" />
                  Save my boomerang video
                </a>
              </Button>
              <p className="text-[11px] text-emerald-200/70 text-center">
                <QrCode className="inline size-3 -mt-0.5 mr-1" />
                {share.expiresAt
                  ? `Available until ${new Date(share.expiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
                  : 'Keep this link safe — you can come back anytime'}
              </p>
            </div>

            {shareUrl && (
              <SocialShareBar
                shareUrl={shareUrl}
                caption={shareCaption}
                photoUrl={share.photoUrl}
                photoFileName={`boomerang-${share.token}${videoExt(share.photoUrl)}`}
              />
            )}

            {qrSection}

            {(share.guestName || share.eventName) && (
              <p className="text-xs text-white/50 text-center">
                {[share.guestName, share.eventName].filter(Boolean).join(' • ')}
              </p>
            )}
          </div>
        )}

        {status === 'ok' && !expired && share?.photoUrl && share?.mediaType !== 'video' && (
          <div className="w-full max-w-sm flex flex-col gap-4">
            <Card className="bg-white border-0 shadow-2xl">
              <CardContent className="p-4">
                <img
                  src={share.photoUrl}
                  alt={`Photo strip${share.guestName ? ` of ${share.guestName}` : ''}`}
                  className="w-full h-auto rounded-md"
                />
              </CardContent>
            </Card>

            <div className="flex flex-col gap-2">
              <Button
                asChild
                size="lg"
                className="bg-emerald-500 hover:bg-emerald-400 text-white font-semibold gap-2"
              >
                <a href={share.photoUrl} download={`photobooth-strip-${share.token}.jpg`} target="_blank" rel="noopener noreferrer">
                  <Download className="size-5" />
                  Save my photo strip
                </a>
              </Button>
              <p className="text-[11px] text-emerald-200/70 text-center">
                <QrCode className="inline size-3 -mt-0.5 mr-1" />
                {share.expiresAt
                  ? `Available until ${new Date(share.expiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
                  : 'Keep this link safe — you can come back anytime'}
              </p>
            </div>

            {shareUrl && (
              <SocialShareBar
                shareUrl={shareUrl}
                caption={shareCaption}
                photoUrl={share.photoUrl}
                photoFileName={`photobooth-strip-${share.token}.jpg`}
              />
            )}

            {/* Boomerang companion video from the same session (if any) */}
            {share.boomerangPhotoUrl && (
              <Card className="bg-white border-0 shadow-2xl">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-bold text-stone-900">Boomerang</CardTitle>
                </CardHeader>
                <CardContent className="pt-0 flex flex-col gap-3">
                  <BoomerangPlayer
                    src={share.boomerangPhotoUrl}
                    aria-label={`Boomerang video${share.guestName ? ` of ${share.guestName}` : ''}`}
                  />
                  <Button
                    asChild
                    className="bg-emerald-500 hover:bg-emerald-400 text-white font-semibold gap-2"
                  >
                    <a
                      href={share.boomerangPhotoUrl}
                      download={`boomerang-${share.token}${videoExt(share.boomerangPhotoUrl)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Download className="size-4" />
                      Save my boomerang
                    </a>
                  </Button>
                </CardContent>
              </Card>
            )}

            {qrSection}

            {(share.guestName || share.eventName) && (
              <p className="text-xs text-white/50 text-center">
                {[share.guestName, share.eventName].filter(Boolean).join(' • ')}
              </p>
            )}
          </div>
        )}
      </main>

      {/* Find my photos — guest self-service, available from every page state
          (a guest with a broken or expired QR can still recover their photos). */}
      {status !== 'loading' && (
        <section className="w-full max-w-sm mx-auto px-4 pb-8" aria-label="Find my photos">
          <div className="rounded-xl bg-white/10 border border-white/15 overflow-hidden">
            <button
              type="button"
              className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left"
              onClick={() => setFindOpen((v) => !v)}
              aria-expanded={findOpen}
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-white">
                <UserSearch className="size-4 text-emerald-300" />
                Not your photo? Find my photos
              </span>
              {findOpen ? (
                <ChevronUp className="size-4 text-emerald-300" />
              ) : (
                <ChevronDown className="size-4 text-emerald-300" />
              )}
            </button>
            {findOpen && (
              <div className="px-4 pb-4 flex flex-col gap-3 border-t border-white/10">
                <p className="text-[11px] text-emerald-200/70 pt-3">
                  Enter the exact email or full name you gave at the booth — we only show exact
                  matches, so nobody else can find your photos.
                </p>
                <input
                  type="email"
                  value={findEmail}
                  onChange={(e) => setFindEmail(e.target.value)}
                  placeholder="Email used at the booth"
                  aria-label="Email used at the booth"
                  className="h-10 rounded-lg bg-white text-sm text-stone-900 placeholder:text-stone-400 px-3 outline-none focus:ring-2 focus:ring-emerald-400"
                />
                <input
                  type="text"
                  value={findName}
                  onChange={(e) => setFindName(e.target.value)}
                  placeholder="Full name used at the booth"
                  aria-label="Full name used at the booth"
                  className="h-10 rounded-lg bg-white text-sm text-stone-900 placeholder:text-stone-400 px-3 outline-none focus:ring-2 focus:ring-emerald-400"
                />
                <Button
                  onClick={runFind}
                  disabled={findStatus === 'loading' || (!findEmail.trim() && !findName.trim())}
                  className="bg-emerald-500 hover:bg-emerald-400 text-white font-semibold gap-2"
                >
                  {findStatus === 'loading' ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Search className="size-4" />
                  )}
                  Find my photos
                </Button>
                {findError && (
                  <p className="text-xs text-red-300" role="alert">
                    {findError}
                  </p>
                )}
                {findStatus === 'done' && findResults.length === 0 && !findError && (
                  <p className="text-xs text-emerald-200/70">
                    No active digital copies matched. Double-check the spelling, or ask the
                    photobooth staff for help.
                  </p>
                )}
                {findResults.length > 0 && (
                  <ul className="flex flex-col gap-2">
                    {findResults.map((r) => (
                      <li key={r.token}>
                        <a
                          href={`/?scan=${encodeURIComponent(r.token)}`}
                          className="flex items-center justify-between gap-2 rounded-lg bg-white/95 px-3 py-2.5 text-left hover:bg-white transition-colors"
                        >
                          <span className="flex flex-col">
                            <span className="text-sm font-semibold text-stone-900">
                              {r.mediaType === 'video' ? 'Boomerang' : 'Photo strip'}
                              {r.templateName ? ` — ${r.templateName}` : ''}
                            </span>
                            <span className="text-[11px] text-stone-500">
                              {[r.guestName, r.eventName].filter(Boolean).join(' • ') ||
                                'Your digital copy'}
                            </span>
                          </span>
                          <span className="text-xs font-semibold text-emerald-700">Open</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Sticky footer */}
      <footer className="mt-auto border-t border-white/10 py-4 px-4">
        <p className="text-xs text-white/40 text-center">
          <span className="text-emerald-400">&copy;</span>{' '}
          {new Date().getFullYear()} UMak CSOA &mdash; Center for Student Organization and Activities.
          University of Makati.
        </p>
      </footer>
    </div>
  )
}

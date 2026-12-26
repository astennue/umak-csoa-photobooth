'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Download, QrCode, Clock, AlertCircle, Loader2 } from 'lucide-react'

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
}

/**
 * Public landing page for guests who scan the QR code printed on their photo strip.
 * Rendered from the root route via `/?scan=<token>` — no login required.
 */
export default function PhotoShareView({ token }: { token: string }) {
  const [share, setShare] = useState<ShareData | null>(null)
  const [status, setStatus] = useState<'loading' | 'ok' | 'not-found'>('loading')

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
            <p className="text-sm text-white/60">Loading your photo strip...</p>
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
                {/* Boomerang video — looping, muted, autoplay */}
                <video
                  src={share.photoUrl}
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="w-full h-auto rounded-md bg-black"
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
                <a href={share.photoUrl} download={`boomerang-${share.token}.webm`} target="_blank" rel="noopener noreferrer">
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

            {(share.guestName || share.eventName) && (
              <p className="text-xs text-white/50 text-center">
                {[share.guestName, share.eventName].filter(Boolean).join(' • ')}
              </p>
            )}
          </div>
        )}
      </main>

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

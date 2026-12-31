'use client'

import { useCallback, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Check, Facebook, Instagram, MessageCircle, Share2, Twitter } from 'lucide-react'

/**
 * Guest-facing social sharing bar for the photo share / QR scan page.
 *
 * Additive by design: purely presentational — the page keeps working exactly
 * as before when this bar fails to render or a share target is blocked.
 *
 * Platform notes (why this is not five identical <a> tags):
 *  - WhatsApp / Facebook / X support URL-intent sharing and open in one tap.
 *  - Instagram deliberately exposes NO web share intent, so the standard
 *    approach is used instead: save the photo to the device, copy the caption,
 *    then open Instagram ready to post.
 *  - On phones the Web Share API sheet lets the guest pick ANY installed app
 *    (Messenger, Viber, Telegram, iMessage...) — and when the browser supports
 *    file sharing, the actual photo file is handed to the target app.
 */
export function SocialShareBar({
  shareUrl,
  caption,
  photoUrl,
  photoFileName,
}: {
  /** Absolute URL of the guest's digital copy page (what friends should open). */
  shareUrl: string
  /** Pre-filled share text — includes the event name when known. */
  caption: string
  /** Direct photo URL, used by the Instagram helper and file-level Web Share. */
  photoUrl?: string | null
  /** Suggested download filename for the Instagram helper. */
  photoFileName?: string
}) {
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)

  const fullText = `${caption} ${shareUrl}`

  const openIntent = useCallback((url: string) => {
    try {
      window.open(url, '_blank', 'noopener,noreferrer,width=640,height=560')
    } catch {
      /* popup blocked — the guest can still copy the link via Web Share */
    }
  }, [])

  /** Fetch the photo as a File (needed for IG save + file-level Web Share). */
  const fetchPhotoFile = useCallback(async (): Promise<File | null> => {
    if (!photoUrl) return null
    try {
      const res = await fetch(photoUrl, { mode: 'cors' })
      if (!res.ok) return null
      const blob = await res.blob()
      const name = photoFileName || 'photobooth-strip.jpg'
      const type = blob.type || 'image/jpeg'
      return new File([blob], name, { type })
    } catch {
      return null
    }
  }, [photoUrl, photoFileName])

  const copyCaption = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(fullText)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      /* clipboard unavailable (insecure context) — ignore silently */
    }
  }, [fullText])

  /** Instagram helper: save photo + copy caption + open Instagram. */
  const shareToInstagram = useCallback(async () => {
    setBusy(true)
    try {
      const file = await fetchPhotoFile()
      if (file) {
        try {
          const url = URL.createObjectURL(file)
          const a = document.createElement('a')
          a.href = url
          a.download = file.name
          document.body.appendChild(a)
          a.click()
          a.remove()
          setTimeout(() => URL.revokeObjectURL(url), 10_000)
        } catch {
          /* download failed — still copy the caption and open Instagram */
        }
      }
      await copyCaption()
      try {
        window.open('https://www.instagram.com/', '_blank', 'noopener,noreferrer')
      } catch {
        /* ignore */
      }
    } finally {
      setBusy(false)
    }
  }, [fetchPhotoFile, copyCaption])

  /** Native share sheet (mobile) — falls back to copying the caption. */
  const nativeShare = useCallback(async () => {
    const file = typeof navigator.canShare === 'function' && photoUrl ? await fetchPhotoFile() : null
    try {
      if (file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text: caption, title: 'UMak CSOA Photobooth' })
        return
      }
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: 'UMak CSOA Photobooth', text: caption, url: shareUrl })
        return
      }
    } catch (err: unknown) {
      // AbortError = guest dismissed the sheet — not a failure.
      if ((err as Error)?.name === 'AbortError') return
    }
    await copyCaption()
  }, [caption, shareUrl, photoUrl, fetchPhotoFile, copyCaption])

  const btn =
    'flex-1 min-w-[110px] gap-1.5 text-white font-medium text-xs sm:text-sm h-9 px-3 rounded-lg'

  return (
    <div className="flex flex-col gap-1.5" data-testid="social-share-bar">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-200/80 text-center">
        Share the memories
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          className={`${btn} bg-[#25D366] hover:bg-[#1fb857]`}
          onClick={() => openIntent(`https://wa.me/?text=${encodeURIComponent(fullText)}`)}
          aria-label="Share on WhatsApp"
        >
          <MessageCircle className="size-4" />
          WhatsApp
        </Button>
        <Button
          className={`${btn} bg-[#1877F2] hover:bg-[#145dbf]`}
          onClick={() =>
            openIntent(
              `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}&quote=${encodeURIComponent(caption)}`
            )
          }
          aria-label="Share on Facebook"
        >
          <Facebook className="size-4" />
          Facebook
        </Button>
        <Button
          className={`${btn} bg-black hover:bg-stone-800`}
          onClick={() =>
            openIntent(
              `https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(caption)}`
            )
          }
          aria-label="Share on X (Twitter)"
        >
          <Twitter className="size-4" />
          X
        </Button>
        <Button
          className={`${btn} bg-gradient-to-r from-[#833AB4] via-[#FD1D1D] to-[#FCB045] hover:opacity-90`}
          onClick={shareToInstagram}
          disabled={busy}
          aria-label="Post on Instagram (saves the photo and opens Instagram)"
        >
          <Instagram className="size-4" />
          Instagram
        </Button>
        {'share' in navigator && (
          <Button
            className={`${btn} bg-emerald-600 hover:bg-emerald-500`}
            onClick={nativeShare}
            aria-label="More share options"
          >
            <Share2 className="size-4" />
            More
          </Button>
        )}
      </div>
      {copied && (
        <p className="text-[11px] text-emerald-300 text-center" role="status">
          <Check className="inline size-3 -mt-0.5 mr-1" />
          Caption copied — ready to paste
        </p>
      )}
    </div>
  )
}

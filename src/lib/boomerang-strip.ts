/**
 * Composited "boomerang strip" video renderer — pure canvas logic, no React.
 *
 * Records a video of the TEMPLATE exactly as shown on the kiosk FINAL screen:
 *   - the template strip design as the background
 *   - each photo placeholder filled with its per-frame boomerang clip playing
 *     forward-then-reversed (ping-pong), all slots driven by ONE shared clock
 *     so they play simultaneously ("sabay-sabay")
 *   - the digital-copy QR drawn into the qr-type placeholder
 *   - the template overlay on top
 *
 * The resulting blob is what gets downloaded, uploaded to the QR scan page,
 * and attached to emails — so guests always get "the one in the template".
 *
 * Output is intentionally small (≤ ~3 MB) so it passes Vercel's ~4.5 MB
 * request-body limit when uploaded as a base64 JSON dataUrl.
 */

import {
  parsePlaceholders,
  normalizePlaceholders,
  getQrPlaceholder,
  loadImage,
  DEFAULT_STRIP_WIDTH,
  DEFAULT_STRIP_HEIGHT,
  type PlaceholderDef,
} from '@/lib/composite'
import { pickRecorderMime } from '@/lib/boomerang'

export interface BoomerangStripSlot {
  /** Forward clip URL (blob object URL or dataUrl). */
  src: string
  /** Optional reversed copy — enables true ping-pong inside the slot. */
  reversedSrc?: string | null
}

export interface BoomerangStripOptions {
  stripUrl?: string | null
  overlayUrl?: string | null
  placeholdersRaw: string | null | undefined
  /** One slot per PHOTO placeholder, in placeholder order. */
  slots: BoomerangStripSlot[]
  /** QR image (dataUrl) drawn into the template's qr-type placeholder. */
  qrDataUrl?: string | null
  /** Canvas width cap — height follows the strip aspect. Default 480. */
  maxWidth?: number
  /** Recording frame rate. Default 15. */
  fps?: number
  /** Video bitrate. Default 1_000_000 (~1 MB per 8 s — stays small). */
  videoBitsPerSecond?: number
  /** How many forward+reverse passes to record. Default 2. */
  cycles?: number
  /** Progress callback 0..1 (best effort). */
  onProgress?: (p: number) => void
}

export interface BoomerangStripResult {
  blob: Blob
  url: string
  width: number
  height: number
  durationSeconds: number
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Seek a video element; resolves once the frame is available (or on timeout). */
function seekTo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      video.removeEventListener('seeked', done)
      resolve()
    }
    video.addEventListener('seeked', done)
    try {
      video.currentTime = time
    } catch {
      done()
    }
    setTimeout(done, 500)
  })
}

/** Wait for a video's metadata (duration / dimensions); null on failure. */
function loadVideo(src: string, timeoutMs = 8000): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      video.removeEventListener('loadeddata', onOk)
      video.removeEventListener('loadedmetadata', onMeta)
      video.removeEventListener('error', onErr)
      resolve(ok ? video : null)
    }
    const onOk = () => finish(true)
    // loadedmetadata is enough for duration + dimensions, but loadeddata also
    // guarantees a drawable first frame — accept whichever comes first.
    const onMeta = () => finish(true)
    const onErr = () => finish(false)
    const timer = setTimeout(() => finish(video.readyState >= 1), timeoutMs)
    video.addEventListener('loadeddata', onOk)
    video.addEventListener('loadedmetadata', onMeta)
    video.addEventListener('error', onErr)
    video.src = src
  })
}

/** Cover-fit draw of a video frame into a placeholder rect (rounded clip). */
function drawVideoIntoPlaceholder(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  ph: PlaceholderDef,
  stripW: number,
  stripH: number
) {
  const px = (ph.x / 100) * stripW
  const py = (ph.y / 100) * stripH
  const pw = (ph.width / 100) * stripW
  const phh = (ph.height / 100) * stripH
  const br = Math.min(ph.borderRadius ?? 0, pw / 2, phh / 2)

  if (pw < 2 || phh < 2) return

  ctx.save()
  if (br > 0) {
    ctx.beginPath()
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(px, py, pw, phh, br)
    } else {
      ctx.rect(px, py, pw, phh)
    }
    ctx.clip()
  }

  const vw = video.videoWidth || pw
  const vh = video.videoHeight || phh
  const vAspect = vw / vh
  const slotAspect = pw / phh
  let sx = 0
  let sy = 0
  let sw = vw
  let sh = vh
  if (vAspect > slotAspect) {
    sw = vh * slotAspect
    sx = (vw - sw) / 2
  } else {
    sh = vw / slotAspect
    sy = (vh - sh) / 2
  }

  ctx.drawImage(video, sx, sy, sw, sh, px, py, pw, phh)
  ctx.restore()
}

/** Contain-fit draw of the QR into its placeholder (mirrors composite.ts). */
function drawQrImage(
  ctx: CanvasRenderingContext2D,
  qr: HTMLImageElement,
  ph: PlaceholderDef,
  stripW: number,
  stripH: number
) {
  const px = (ph.x / 100) * stripW
  const py = (ph.y / 100) * stripH
  const pw = (ph.width / 100) * stripW
  const phh = (ph.height / 100) * stripH
  if (pw < 2 || phh < 2) return

  ctx.save()
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(px, py, pw, phh)
  const padX = pw * 0.04
  const padY = phh * 0.04
  const innerW = Math.max(1, pw - padX * 2)
  const innerH = Math.max(1, phh - padY * 2)
  const imgW = qr.naturalWidth || qr.width
  const imgH = qr.naturalHeight || qr.height
  const scale = Math.min(innerW / imgW, innerH / imgH)
  const dw = imgW * scale
  const dh = imgH * scale
  ctx.drawImage(qr, px + (pw - dw) / 2, py + (phh - dh) / 2, dw, dh)
  ctx.restore()
}

/**
 * Renders the composited template boomerang video.
 *
 * All slots are driven by one shared wall-clock: for slot i with clip duration
 * d_i, position = t mod (2·d_i) — the first half plays the forward clip, the
 * second half plays the reversed clip (ping-pong). Slots without a reversed
 * copy simply loop their forward clip. Every slot restarts together, keeping
 * the whole strip in sync for the entire recording.
 *
 * Returns null when there is nothing to render (no clips / no canvas) —
 * callers should fall back to the raw recorded clip.
 */
export async function renderBoomerangStripVideo(
  opts: BoomerangStripOptions
): Promise<BoomerangStripResult | null> {
  const maxWidth = opts.maxWidth ?? 480
  const fps = Math.min(30, Math.max(6, opts.fps ?? 15))
  const bitrate = opts.videoBitsPerSecond ?? 1_000_000
  const cycles = Math.min(4, Math.max(1, opts.cycles ?? 2))

  try {
    if (typeof document === 'undefined') return null
    const slots = opts.slots ?? []
    if (!slots.some((s) => !!s?.src)) return null

    const placeholders = normalizePlaceholders(parsePlaceholders(opts.placeholdersRaw))
    const photoPhs = placeholders.filter((p) => p.type !== 'qr')
    if (photoPhs.length === 0) return null

    // ── Template artwork ────────────────────────────────────────────────
    let stripImg: HTMLImageElement | null = null
    let stripW = DEFAULT_STRIP_WIDTH
    let stripH = DEFAULT_STRIP_HEIGHT
    if (opts.stripUrl) {
      try {
        stripImg = await loadImage(opts.stripUrl)
        stripW = stripImg.naturalWidth || DEFAULT_STRIP_WIDTH
        stripH = stripImg.naturalHeight || DEFAULT_STRIP_HEIGHT
      } catch {
        stripImg = null
      }
    }
    let overlayImg: HTMLImageElement | null = null
    if (opts.overlayUrl) {
      try {
        overlayImg = await loadImage(opts.overlayUrl)
      } catch {
        overlayImg = null
      }
    }
    let qrImg: HTMLImageElement | null = null
    const qrPh = getQrPlaceholder(placeholders)
    if (qrPh && opts.qrDataUrl) {
      try {
        qrImg = await loadImage(opts.qrDataUrl)
      } catch {
        qrImg = null
      }
    }

    // Canvas size — strip aspect scaled to maxWidth (even dimensions).
    const scale = Math.min(1, maxWidth / stripW)
    const W = Math.max(2, 2 * Math.round((stripW * scale) / 2))
    const H = Math.max(2, 2 * Math.round((stripH * scale) / 2))

    // ── Load slot videos ────────────────────────────────────────────────
    interface SlotTrack {
      forward: HTMLVideoElement
      reversed: HTMLVideoElement | null
      duration: number
      ph: PlaceholderDef
    }
    const tracks: SlotTrack[] = []
    for (let i = 0; i < photoPhs.length && i < slots.length; i++) {
      const slotSrc = slots[i]?.src
      if (!slotSrc) continue
      const forward = await loadVideo(slotSrc)
      if (!forward) continue
      const duration =
        Number.isFinite(forward.duration) && forward.duration > 0.05 ? forward.duration : 0
      if (!duration) continue
      let reversed: HTMLVideoElement | null = null
      const reversedSrc = slots[i]?.reversedSrc
      if (reversedSrc) {
        reversed = await loadVideo(reversedSrc)
        if (reversed && !(Number.isFinite(reversed.duration) && reversed.duration > 0.05)) {
          reversed = null
        }
      }
      tracks.push({ forward, reversed, duration, ph: photoPhs[i] })
    }
    if (tracks.length === 0) return null

    // ── Timing: shared cycle = one full forward+reverse of the LONGEST clip ──
    const maxDur = Math.max(...tracks.map((t) => t.duration))
    const cycle = 2 * maxDur
    const total = cycles * cycle

    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    // Manual capture mode: with an automatic captureStream(fps) the browser
    // can commit a capture BETWEEN our awaits (e.g. right after slot A is
    // drawn but before slot B) — recordings end up full of half-drawn frames.
    // captureStream(0) + requestFrame() commits exactly ONE capture per fully
    // composed frame, at the moment we choose.
    const stream = canvas.captureStream(0)
    const captureTrack = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined
    const supportsManualCapture = typeof captureTrack?.requestFrame === 'function'
    let autoStream: MediaStream | null = null
    if (!supportsManualCapture) {
      // Older browsers: fall back to automatic capture (previous behavior)
      stream.getTracks().forEach((t) => t.stop())
      autoStream = canvas.captureStream(fps)
    }
    const activeStream = autoStream ?? stream
    const requestFrame = () => {
      if (supportsManualCapture) {
        try {
          captureTrack?.requestFrame()
        } catch {
          /* ignore */
        }
      }
    }
    const mimeType = pickRecorderMime()
    const recorder = new MediaRecorder(activeStream, { mimeType, videoBitsPerSecond: bitrate })

    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data)
    }
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve()
    })

    const frames = Math.max(1, Math.round(total * fps))
    const step = total / frames

    recorder.start()
    const startedAt = performance.now()

    for (let f = 0; f <= frames; f++) {
      const t = Math.min(total, f * step)

      // 1. Seek EVERY track first — the awaits here are safe because the
      //    canvas still holds the previous COMPLETE frame, so even if the
      //    browser captures during this phase it captures a good frame.
      interface FrameTarget {
        el: HTMLVideoElement
        ph: PlaceholderDef
      }
      const frameTargets: FrameTarget[] = []
      for (const track of tracks) {
        const d = track.duration
        let el: HTMLVideoElement
        let time: number
        if (track.reversed) {
          const local = t % (2 * d)
          if (local < d) {
            el = track.forward
            time = local
          } else {
            el = track.reversed
            time = local - d
          }
        } else {
          el = track.forward
          time = t % d
        }
        time = Math.min(Math.max(0, time), Math.max(0, d - 0.01))
        // Skip redundant seeks (already showing the wanted frame)
        if (Math.abs(el.currentTime - time) > 0.02) {
          await seekTo(el, time)
        }
        frameTargets.push({ el, ph: track.ph })
      }

      // 2. Compose the ENTIRE frame in ONE synchronous block — no awaits —
      //    so an automatic capture can never see a half-drawn canvas.
      //    White base + strip design
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, W, H)
      if (stripImg) {
        try {
          ctx.drawImage(stripImg, 0, 0, W, H)
        } catch {
          /* skip background on failure */
        }
      }
      // Each slot — ping-pong phase from the SHARED clock
      for (const target of frameTargets) {
        if (target.el.readyState >= 2) {
          drawVideoIntoPlaceholder(ctx, target.el, target.ph, W, H)
        }
      }
      // QR placeholder
      if (qrPh && qrImg) {
        drawQrImage(ctx, qrImg, qrPh, W, H)
      }
      // Overlay on top
      if (overlayImg) {
        try {
          ctx.drawImage(overlayImg, 0, 0, W, H)
        } catch {
          /* skip overlay on failure */
        }
      }

      // 3. Commit exactly one capture for this fully-composed frame
      requestFrame()

      opts.onProgress?.(f / frames)

      // Wall-clock pacing keeps the output duration faithful even when
      // seeks are slow (the recorder simply captures fewer unique frames).
      const target = startedAt + (f * 1000) / fps
      const wait = target - performance.now()
      if (wait > 0) await sleep(wait)
    }

    recorder.stop()
    await stopped
    activeStream.getTracks().forEach((t) => t.stop())

    const blob = new Blob(chunks, { type: mimeType.split(';')[0] })
    if (blob.size === 0) return null
    return { blob, url: URL.createObjectURL(blob), width: W, height: H, durationSeconds: total }
  } catch {
    return null
  }
}

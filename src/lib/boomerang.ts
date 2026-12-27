/**
 * Pure browser helpers for the photobooth kiosk:
 *
 * 1. Boomerang — recording what the guest actually sees (mirrored video and/or
 *    the virtual-background composite canvas), generating a reversed copy for
 *    ping-pong playback, and a small player that loops forward + reversed.
 *
 * 2. Direct print — @page-sized HTML generation per media size, localStorage
 *    preference persistence, and a block-proof hidden-<iframe> print path
 *    (no popups, no document.write).
 */

/* ------------------------------------------------------------------ */
/*  Boomerang helpers                                                  */
/* ------------------------------------------------------------------ */

export interface MirrorCanvasStream {
  stream: MediaStream
  stop: () => void
}

/**
 * Best supported MediaRecorder mimeType for boomerang recordings.
 *
 * MP4 (H.264) is preferred: Supabase Storage (free tier) REJECTS uploads of
 * the video/webm MIME type, so recording real MP4 bytes lets the boomerang
 * upload + play back end-to-end. Older browsers fall back to WebM — those
 * bytes still upload (relabeled) and browsers sniff + play them.
 */
export function pickRecorderMime(): string {
  const candidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime
    } catch {
      /* keep trying */
    }
  }
  return 'video/webm'
}

/** Extension for a recorded boomerang blob ('.mp4' or '.webm'). */
export function boomerangExtensionForMime(mime: string): string {
  return mime.includes('mp4') ? '.mp4' : '.webm'
}

/**
 * Builds a MediaStream from a <video> element by drawing each frame (with an
 * optional horizontal mirror flip) into an offscreen canvas. Use this when
 * there is no virtual-background composite canvas — it guarantees the mirror
 * flip is baked into the recording, matching what the guest sees on screen.
 *
 * The returned `stop()` must be called when recording ends to release the
 * rAF loop and the canvas capture track.
 */
export function createMirrorCanvasStream(
  video: HTMLVideoElement,
  opts: { mirrored?: boolean; fps?: number; width?: number; height?: number } = {}
): MirrorCanvasStream | null {
  try {
    const mirrored = opts.mirrored ?? true
    const fps = opts.fps ?? 30
    const w = opts.width || video.videoWidth || 1280
    const h = opts.height || video.videoHeight || 720

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    const stream = canvas.captureStream(fps)
    let stopped = false
    let raf = 0

    const draw = () => {
      if (stopped) return
      if (video.readyState >= 2) {
        ctx.save()
        if (mirrored) {
          ctx.translate(w, 0)
          ctx.scale(-1, 1)
        }
        ctx.drawImage(video, 0, 0, w, h)
        ctx.restore()
      }
      raf = requestAnimationFrame(draw)
    }

    const stop = () => {
      stopped = true
      if (raf) cancelAnimationFrame(raf)
      try {
        stream.getTracks().forEach((t) => t.stop())
      } catch {
        /* ignore */
      }
    }

    if (video.readyState >= 2) {
      draw()
    } else {
      const onReady = () => {
        video.removeEventListener('loadeddata', onReady)
        if (!stopped) draw()
      }
      video.addEventListener('loadeddata', onReady)
    }

    return { stream, stop }
  } catch {
    return null
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Seek a video element and resolve once the frame is actually available. */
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
    // Safety net — never hang the reversal loop on a stalled seek.
    setTimeout(done, 600)
  })
}

/**
 * MediaRecorder-produced WebM blobs often report `duration === Infinity`
 * (Chrome). Seek far past the end to force the browser to compute the real
 * duration, then restore the playhead.
 */
function resolveVideoDuration(video: HTMLVideoElement): Promise<number> {
  if (Number.isFinite(video.duration) && video.duration > 0) {
    return Promise.resolve(video.duration)
  }
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      resolve(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0)
    }
    const onTimeUpdate = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        video.removeEventListener('timeupdate', onTimeUpdate)
        try {
          video.currentTime = 0
        } catch {
          /* ignore */
        }
        finish()
      }
    }
    video.addEventListener('timeupdate', onTimeUpdate)
    try {
      video.currentTime = 1e101 // forces duration computation
    } catch {
      finish()
    }
    setTimeout(finish, 3000)
  })
}

export interface ReversedClipResult {
  blob: Blob
  url: string
}

/**
 * Produces a reversed copy of a recorded WebM by seeking backwards through
 * the source clip and re-encoding captured frames into a second WebM.
 *
 * Runs at reduced resolution (default 480px wide) and ~20fps — quality is
 * fine for the ping-pong preview; the forward clip keeps full quality.
 * Driven by wall-clock pacing so the reversed clip has the same duration as
 * the original (it does NOT rely on realtime playback speed).
 *
 * Returns null on any failure — callers should degrade gracefully to a plain
 * forward loop.
 */
export async function createReversedClipUrl(
  url: string,
  opts: { fps?: number; maxWidth?: number } = {}
): Promise<ReversedClipResult | null> {
  const fps = opts.fps ?? 20
  const maxW = opts.maxWidth ?? 480

  try {
    const video = document.createElement('video')
    video.src = url
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'

    await new Promise<void>((resolve, reject) => {
      const onOk = () => {
        cleanup()
        resolve()
      }
      const onErr = () => {
        cleanup()
        reject(new Error('Failed to load video for reversal'))
      }
      const timeout = setTimeout(() => {
        cleanup()
        reject(new Error('Timed out loading video for reversal'))
      }, 10000)
      const cleanup = () => {
        clearTimeout(timeout)
        video.removeEventListener('loadeddata', onOk)
        video.removeEventListener('error', onErr)
      }
      video.addEventListener('loadeddata', onOk)
      video.addEventListener('error', onErr)
    })

    const duration = await resolveVideoDuration(video)
    if (!duration || duration <= 0) return null

    const vw = video.videoWidth || maxW
    const vh = video.videoHeight || Math.round((maxW * 16) / 9)
    const scale = Math.min(1, maxW / vw)
    const w = Math.max(2, 2 * Math.round((vw * scale) / 2))
    const h = Math.max(2, 2 * Math.round((vh * scale) / 2))

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    const stream = canvas.captureStream(fps)
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
      ? 'video/webm;codecs=vp8'
      : 'video/webm'
    const recorder = new MediaRecorder(stream, { mimeType })

    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data)
    }
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve()
    })

    const frames = Math.max(1, Math.round(duration * fps))
    const step = duration / frames

    recorder.start()
    const startedAt = performance.now()

    for (let i = frames; i >= 0; i--) {
      const t = Math.min(Math.max(0, i * step), Math.max(0, duration - 0.001))
      await seekTo(video, t)
      if (video.readyState >= 2) {
        ctx.drawImage(video, 0, 0, w, h)
      }
      // Wall-clock pacing keeps the output duration faithful.
      const target = startedAt + (frames - i) * (1000 / fps)
      const wait = target - performance.now()
      if (wait > 0) await sleep(wait)
    }

    recorder.stop()
    await stopped
    stream.getTracks().forEach((t) => t.stop())

    const blob = new Blob(chunks, { type: 'video/webm' })
    if (blob.size === 0) return null
    return { blob, url: URL.createObjectURL(blob) }
  } catch {
    return null
  }
}

/**
 * Ping-pong playback: alternates two <video> elements (forward clip A and
 * reversed clip B) — when A ends, B plays from the start (which is A's last
 * frame, backwards); when B ends, A plays again — looping forever.
 *
 * The helper directly toggles `style.display` and drives playback; the React
 * component just stacks the two videos and calls the returned cleanup when it
 * unmounts or the URLs change.
 */
export function createPingPongPlayer(
  videoA: HTMLVideoElement,
  videoB: HTMLVideoElement
): () => void {
  let destroyed = false

  const show = (a: boolean) => {
    videoA.style.display = a ? 'block' : 'none'
    videoB.style.display = a ? 'none' : 'block'
  }

  const playSafely = (v: HTMLVideoElement, fallbackTo?: HTMLVideoElement) => {
    const p = v.play()
    if (p) p.catch(() => fallbackTo?.play().catch(() => {}))
  }

  const onEndedA = () => {
    if (destroyed || !videoB.src) return
    show(false)
    videoB.currentTime = 0
    playSafely(videoB, videoA)
  }

  const onEndedB = () => {
    if (destroyed) return
    show(true)
    videoA.currentTime = 0
    playSafely(videoA)
  }

  videoA.addEventListener('ended', onEndedA)
  videoB.addEventListener('ended', onEndedB)

  // Kick off the forward clip.
  videoA.loop = false
  show(true)
  videoA.currentTime = 0
  playSafely(videoA)

  return () => {
    destroyed = true
    videoA.removeEventListener('ended', onEndedA)
    videoB.removeEventListener('ended', onEndedB)
    try {
      videoA.pause()
      videoB.pause()
    } catch {
      /* ignore */
    }
  }
}

/** `boomerang-YYYYMMDD-HHmmss.webm` (or `.mp4` when recorded as MP4) */
export function makeBoomerangFilename(now: Date = new Date(), ext = '.webm'): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const stamp =
    `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}` +
    `-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  return `boomerang-${stamp}${ext}`
}

/** Trigger a browser download for a Blob (used for the boomerang WebM). */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // Give the browser a moment to start the download before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/**
 * Convert a Blob (e.g. the recorded boomerang WebM) into a base64 data URL —
 * used when uploading the boomerang to /api/photo-shares as a videoDataUrl.
 */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'))
    reader.readAsDataURL(blob)
  })
}

/* ------------------------------------------------------------------ */
/*  Print helpers                                                      */
/* ------------------------------------------------------------------ */

export type PrintMediaSize = '2x6' | '4x6-single' | '4x6-double' | 'a6'

export interface PrintOptions {
  media: PrintMediaSize
  copies: number
}

export const DEFAULT_PRINT_OPTIONS: PrintOptions = {
  media: '4x6-single',
  copies: 1,
}

export const PRINT_MEDIA_LABELS: Record<PrintMediaSize, string> = {
  '2x6': '2×6 Strip',
  '4x6-single': '4×6 — Single Strip',
  '4x6-double': '4×6 — Double Strip',
  a6: 'A6',
}

const PRINT_COPIES_MIN = 1
const PRINT_COPIES_MAX = 5
const VALID_MEDIA: PrintMediaSize[] = ['2x6', '4x6-single', '4x6-double', 'a6']

export function printPrefsKey(templateId?: string | null): string {
  return templateId ? `umak-print-prefs-${templateId}` : 'umak-print-prefs-free'
}

/** Load remembered print prefs for a template (or free mode). Falls back to defaults. */
export function loadPrintPrefs(templateId?: string | null): PrintOptions {
  try {
    const raw = window.localStorage.getItem(printPrefsKey(templateId))
    if (!raw) return { ...DEFAULT_PRINT_OPTIONS }
    const parsed = JSON.parse(raw) as Partial<PrintOptions>
    const media = VALID_MEDIA.includes(parsed.media as PrintMediaSize)
      ? (parsed.media as PrintMediaSize)
      : DEFAULT_PRINT_OPTIONS.media
    const copies =
      typeof parsed.copies === 'number' && parsed.copies >= PRINT_COPIES_MIN && parsed.copies <= PRINT_COPIES_MAX
        ? Math.round(parsed.copies)
        : DEFAULT_PRINT_OPTIONS.copies
    return { media, copies }
  } catch {
    return { ...DEFAULT_PRINT_OPTIONS }
  }
}

/** Persist print prefs per template id (silently ignored on failure). */
export function savePrintPrefs(templateId: string | null | undefined, options: PrintOptions): void {
  try {
    window.localStorage.setItem(printPrefsKey(templateId), JSON.stringify(options))
  } catch {
    /* ignore */
  }
}

/** Page size for @page CSS per media option. */
function pageSizeFor(media: PrintMediaSize): string {
  switch (media) {
    case '2x6':
      return '2in 6in'
    case '4x6-single':
    case '4x6-double':
      return '4in 6in'
    case 'a6':
      return '105mm 148mm'
  }
}

/** One printed page's inner content for the given media option. */
function pageContentFor(dataUrl: string, media: PrintMediaSize): string {
  switch (media) {
    case '2x6':
      // Full-bleed strip — image spans the whole 2in × 6in page.
      return `<img src="${dataUrl}" style="width:100%;height:auto;display:block;" alt="" />`
    case '4x6-single':
      // Strip centered on a 4in × 6in page at its exact 2in width.
      return (
        `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;">` +
        `<img src="${dataUrl}" style="width:2in;height:auto;display:block;" alt="" />` +
        `</div>`
      )
    case '4x6-double':
      // Two strips on one 4in × 6in page (side by side, small gap) — two
      // physical 2×6 souvenirs per sheet, centered vertically.
      return (
        `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;gap:0.05in;">` +
        `<img src="${dataUrl}" style="width:1.95in;height:auto;display:block;" alt="" />` +
        `<img src="${dataUrl}" style="width:1.95in;height:auto;display:block;" alt="" />` +
        `</div>`
      )
    case 'a6':
      // Strip centered on A6 (105mm × 148mm), contained within the page.
      return (
        `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;">` +
        `<img src="${dataUrl}" style="max-width:96%;max-height:96%;width:auto;height:auto;display:block;" alt="" />` +
        `</div>`
      )
  }
}

/**
 * Builds the complete print document for the composite image and options.
 * One DOM "page" per copy so the browser dialog's default page count matches
 * the requested copies (browsers can't set the copies count programmatically).
 */
export function buildPrintHtml(dataUrl: string, options: PrintOptions): string {
  const copies = Math.min(
    PRINT_COPIES_MAX,
    Math.max(PRINT_COPIES_MIN, Math.round(options.copies || 1))
  )
  const media = VALID_MEDIA.includes(options.media) ? options.media : DEFAULT_PRINT_OPTIONS.media
  const size = pageSizeFor(media)

  const pages = Array.from({ length: copies }, () => {
    return `<div class="print-page">${pageContentFor(dataUrl, media)}</div>`
  }).join('\n')

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>UMak CSOA Photobooth Print</title>
<style>
  @page { size: ${size}; margin: 0; }
  html, body { margin: 0; padding: 0; background: #ffffff; }
  .print-page {
    page-break-after: always;
    break-after: page;
    width: ${size.split(' ')[0]};
    height: ${size.split(' ')[1]};
    overflow: hidden;
    position: relative;
    background: #ffffff;
  }
  .print-page:last-child { page-break-after: auto; break-after: auto; }
  img {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
</style>
</head>
<body>
${pages}
</body>
</html>`
}

/**
 * Prints a full HTML document via a hidden, off-screen <iframe>.
 * Block-proof: no popup, no window.open, no document.write on the main
 * document. Resolves once the print dialog has been invoked; the iframe is
 * removed after a generous delay so the browser can finish spooling.
 */
export function printViaHiddenIframe(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const iframe = document.createElement('iframe')
      iframe.setAttribute('aria-hidden', 'true')
      iframe.setAttribute('title', 'Print frame')
      iframe.style.position = 'fixed'
      iframe.style.right = '0'
      iframe.style.bottom = '0'
      iframe.style.width = '0'
      iframe.style.height = '0'
      iframe.style.border = '0'
      iframe.style.visibility = 'hidden'

      let printRequested = false

      const removeLater = (delayMs: number) => {
        setTimeout(() => {
          try {
            iframe.remove()
          } catch {
            /* ignore */
          }
        }, delayMs)
      }

      const doPrint = () => {
        try {
          const win = iframe.contentWindow
          if (!win) throw new Error('Print frame is unavailable')
          win.focus()
          printRequested = true
          win.print() // NOTE: blocks until the dialog is dismissed in some browsers
          resolve()
          removeLater(60_000)
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Failed to open print dialog'))
        }
      }

      iframe.onload = () => {
        try {
          const doc = iframe.contentDocument
          if (!doc) {
            doPrint()
            return
          }
          // Wait for all images (the composite dataUrl) to be ready.
          const images = Array.from(doc.images)
          const allReady = Promise.all(
            images.map(
              (img) =>
                new Promise<void>((res) => {
                  if (img.complete) {
                    res()
                    return
                  }
                  img.onload = () => res()
                  img.onerror = () => res()
                  setTimeout(res, 5000)
                })
            )
          )
          allReady.then(() => setTimeout(doPrint, 100))
        } catch {
          doPrint()
        }
      }

      document.body.appendChild(iframe)
      iframe.srcdoc = html
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to prepare print'))
    }
  })
}

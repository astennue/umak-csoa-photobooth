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
 * The output duration is PINNED to ~10 seconds (targetDurationSeconds, default
 * 10) regardless of how long the raw recordings are: every ping-pong pass is
 * squeezed into a fixed real-time window via playbackRate (mild speed-up ≤
 * 2.5×), so a 4s clip and a 10s clip both produce a ~10s boomerang. Output is
 * intentionally small (≤ ~3 MB) so it passes Vercel's ~4.5 MB request-body
 * limit when uploaded as a base64 JSON dataUrl.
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
  /** Target OUTPUT duration in seconds — the video is trimmed/sped to fit.
   *  Default 10 (user requirement: the boomerang must be ~10 seconds). */
  targetDurationSeconds?: number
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

/**
 * MediaRecorder-produced WebM blobs can report `duration === Infinity` even
 * after metadata loads (Chrome). Seek far past the end to force the browser
 * to compute the real duration (same trick as resolveVideoDuration in
 * boomerang.ts), then restore the playhead. Returns 0 when the duration
 * cannot be determined — callers skip such tracks.
 */
function fixVideoDuration(video: HTMLVideoElement): Promise<number> {
  if (Number.isFinite(video.duration) && video.duration > 0) {
    return Promise.resolve(video.duration)
  }
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      video.removeEventListener('durationchange', finish)
      const d = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
      try {
        video.currentTime = 0
      } catch {
        /* ignore */
      }
      resolve(d)
    }
    video.addEventListener('durationchange', finish)
    try {
      video.currentTime = 1e101 // forces duration computation
    } catch {
      finish()
    }
    setTimeout(finish, 2000)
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
 * The output duration is pinned to `targetDurationSeconds` (default 10s).
 * All slots share one wall-clock: each ping-pong pass lasts exactly
 * w = target / (2·cycles) real seconds, and each slot shows a media window of
 * its clip during that pass at playbackRate = mediaWindow / w (clamped so the
 * speed-up never exceeds 2.5×; longer clips keep only their last window — the
 * capture moment lives at the END of each recording). Slots without a
 * reversed copy simply loop their forward clip at the same rate. Phase
 * switches land on identical frames (a forward pass ends on the exact frame a
 * reverse pass starts on), so the bounce looks seamless.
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
  const target = Math.min(30, Math.max(4, opts.targetDurationSeconds ?? 10))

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
      /** Media window shown per pass: [mediaFrom, mediaTo] inside the clip. */
      mediaFrom: number
      mediaTo: number
      /** playbackRate that squeezes the media window into one real-time pass. */
      rate: number
      ph: PlaceholderDef
      /** Last applied phase index (-1 = playback not started yet). */
      phase: number
    }
    const tracks: SlotTrack[] = []
    for (let i = 0; i < photoPhs.length && i < slots.length; i++) {
      const slotSrc = slots[i]?.src
      if (!slotSrc) continue
      const forward = await loadVideo(slotSrc)
      if (!forward) continue
      const duration = await fixVideoDuration(forward)
      if (!duration) continue
      let reversed: HTMLVideoElement | null = null
      const reversedSrc = slots[i]?.reversedSrc
      if (reversedSrc) {
        reversed = await loadVideo(reversedSrc)
        if (reversed && !(await fixVideoDuration(reversed))) {
          reversed = null
        }
      }
      tracks.push({
        forward,
        reversed,
        duration,
        mediaFrom: 0,
        mediaTo: duration,
        rate: 1,
        ph: photoPhs[i],
        phase: -1,
      })
    }
    if (tracks.length === 0) return null

    // ── Timing: the OUTPUT is pinned to ~targetDurationSeconds ──────────
    // One real-time "pass" lasts w seconds and shows a media window of the
    // clip at playbackRate = mediaWindow / w, so:
    //   total = cycles · 2 · w = targetDurationSeconds   (exact)
    // Clips longer than 2.5·w keep only their LAST 2.5·w seconds — the capture
    // moment (flash + pose) lives at the END of each recording — so the
    // speed-up never exceeds 2.5×.
    const w = target / (2 * cycles) // real seconds per pass
    const maxMediaPerPass = 2.5 * w
    for (const track of tracks) {
      const d = track.duration
      const mediaWindow = Math.min(d, maxMediaPerPass)
      track.mediaFrom = Math.max(0, d - mediaWindow)
      track.mediaTo = d
      track.rate = Math.min(8, Math.max(0.25, mediaWindow / w))
    }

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

    const frames = Math.max(1, Math.round(target * fps))
    const step = target / frames
    const totalPhases = cycles * 2

    recorder.start()
    const startedAt = performance.now()

    // PLAYBACK MODE (default): the slot videos PLAY at their compressed rate
    // and each paced iteration just drawImage()s their CURRENT frame — no
    // per-frame seeks. This keeps the render loop in real time so the recorded
    // duration matches the target. (The old seek-every-track-every-frame loop
    // was the cause of multi-minute outputs: each await-seek pushed the
    // recorder's clock out, and MediaRecorder timestamps frames when they are
    // actually committed.) If the browser refuses playback (autoplay policy),
    // we degrade to the classic SEEK MODE below.
    let playMode = true
    for (const track of tracks) {
      try {
        track.forward.currentTime = track.mediaFrom
      } catch {
        /* ignore */
      }
      track.forward.playbackRate = track.rate
      try {
        const p = track.forward.play()
        if (p) p.catch(() => { playMode = false })
      } catch {
        playMode = false
      }
    }

    for (let f = 0; f <= frames; f++) {
      const t = Math.min(target, f * step)
      const phase = Math.min(totalPhases - 1, Math.floor(t / w))
      const local = t - phase * w // 0..w — progress within the current pass
      // Running behind schedule? Skip fine-grained sync work this frame so
      // the output duration stays faithful (slower devices just record fewer
      // unique frames instead of a longer video).
      const behind = performance.now() - startedAt > (f + 1) * step * 1000

      interface FrameTarget {
        el: HTMLVideoElement
        ph: PlaceholderDef
      }
      const frameTargets: FrameTarget[] = []

      if (playMode) {
        // 1. Keep every track's phase + media time in sync with the clock.
        for (const track of tracks) {
          if (!track.reversed) {
            // Forward-only track: loop the whole clip at the track rate.
            if (track.phase < 0) {
              track.phase = 0
              track.forward.loop = true
              try { track.forward.currentTime = 0 } catch { /* ignore */ }
              const p = track.forward.play()
              if (p) p.catch(() => { playMode = false })
            } else if (track.forward.paused && !behind) {
              const p = track.forward.play()
              if (p) p.catch(() => { playMode = false })
            }
          } else if (track.phase !== phase) {
            // Phase switch — pause the outgoing element, seek + play the
            // incoming one. Boundary frames match (a forward pass ends on the
            // exact frame the reverse pass starts on), so any seek lag is
            // visually seamless.
            track.phase = phase
            const incoming = phase % 2 === 1 ? track.reversed : track.forward
            const outgoing = phase % 2 === 1 ? track.forward : track.reversed
            if (outgoing) {
              try { outgoing.pause() } catch { /* ignore */ }
            }
            const startMedia = phase % 2 === 1 ? 0 : track.mediaFrom
            try { incoming.currentTime = startMedia } catch { /* ignore */ }
            incoming.playbackRate = track.rate
            const p = incoming.play()
            if (p) p.catch(() => { playMode = false })
          } else if (!behind) {
            // Drift correction — realign media time with the shared clock.
            const el = phase % 2 === 1 ? track.reversed : track.forward
            const expected =
              phase % 2 === 1
                ? Math.min(local * track.rate, track.duration - 0.01)
                : Math.min(track.mediaFrom + local * track.rate, track.mediaTo - 0.01)
            if (Math.abs(el.currentTime - expected) > 0.35) {
              try { el.currentTime = expected } catch { /* ignore */ }
            }
          }
        }
        // 2. Active element per slot for this frame.
        for (const track of tracks) {
          const el = track.reversed && phase % 2 === 1 ? track.reversed : track.forward
          frameTargets.push({ el, ph: track.ph })
        }
      } else {
        // SEEK MODE (fallback): position every track by seeking each frame.
        for (const track of tracks) {
          let el: HTMLVideoElement
          let media: number
          if (track.reversed) {
            if (phase % 2 === 1) {
              el = track.reversed
              media = Math.min(local * track.rate, track.duration - 0.01)
            } else {
              el = track.forward
              media = Math.min(track.mediaFrom + local * track.rate, track.mediaTo - 0.01)
            }
          } else {
            el = track.forward
            media = (t * track.rate) % track.duration
          }
          media = Math.min(Math.max(0, media), Math.max(0, track.duration - 0.01))
          // Skip redundant seeks (already showing the wanted frame); skip all
          // seeks when behind schedule to keep the output duration faithful.
          if (!behind && Math.abs(el.currentTime - media) > 0.02) {
            await seekTo(el, media)
          }
          frameTargets.push({ el, ph: track.ph })
        }
      }

      // 3. Compose the ENTIRE frame in ONE synchronous block — no awaits —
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
      for (const frameTarget of frameTargets) {
        if (frameTarget.el.readyState >= 2) {
          drawVideoIntoPlaceholder(ctx, frameTarget.el, frameTarget.ph, W, H)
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

      // 4. Commit exactly one capture for this fully-composed frame
      requestFrame()

      opts.onProgress?.(f / frames)

      // Wall-clock pacing keeps the output duration faithful.
      const paceAt = startedAt + (f * 1000) / fps
      const wait = paceAt - performance.now()
      if (wait > 0) await sleep(wait)
    }

    // Settle playback before stopping the recorder.
    for (const track of tracks) {
      try { track.forward.pause() } catch { /* ignore */ }
      if (track.reversed) {
        try { track.reversed.pause() } catch { /* ignore */ }
      }
    }

    recorder.stop()
    await stopped
    activeStream.getTracks().forEach((t) => t.stop())

    const blob = new Blob(chunks, { type: mimeType.split(';')[0] })
    if (blob.size === 0) return null
    return { blob, url: URL.createObjectURL(blob), width: W, height: H, durationSeconds: target }
  } catch {
    return null
  }
}

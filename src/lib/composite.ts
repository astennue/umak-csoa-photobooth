/**
 * Photo strip composite generation — pure canvas logic, no React deps.
 * Extracted from live-display.tsx so it is unit-testable and reusable.
 */

export interface PlaceholderDef {
  x: number
  y: number
  width: number
  height: number
  borderRadius?: number
  /** Optional slot kind. Absent/anything else means 'photo' (legacy templates keep working). */
  type?: 'photo' | 'qr'
}

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

export const DEFAULT_STRIP_WIDTH = 600
export const DEFAULT_STRIP_HEIGHT = 1800
export const MAX_CANVAS_PIXELS = 16_000_000 // 16 megapixels max to avoid browser memory issues

/* ------------------------------------------------------------------ */
/*  Parse placeholders JSON safely                                     */
/* ------------------------------------------------------------------ */

export function parsePlaceholders(raw: string | null | undefined): PlaceholderDef[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed
        .filter((p): p is PlaceholderDef => !!p && typeof p === 'object')
        .map((p) => ({
          ...p,
          // Preserve the `type` field (contract: absent => 'photo')
          type: p.type === 'qr' ? 'qr' : 'photo',
        }))
    }
    return []
  } catch {
    return []
  }
}

/* ------------------------------------------------------------------ */
/*  Find the first QR-type placeholder (or null)                       */
/* ------------------------------------------------------------------ */

export function getQrPlaceholder(placeholders: PlaceholderDef[]): PlaceholderDef | null {
  return placeholders.find((p) => p.type === 'qr') ?? null
}

/* ------------------------------------------------------------------ */
/*  Normalize placeholders: detect legacy pixel-based values (any     */
/*  value > 100) and convert to percentages relative to default size. */
/* ------------------------------------------------------------------ */

export function normalizePlaceholders(list: PlaceholderDef[]): PlaceholderDef[] {
  const looksPixelBased = list.some(
    (p) => p.x > 100 || p.y > 100 || p.width > 100 || p.height > 100
  )
  if (!looksPixelBased) return list
  // Spread (`...p`) preserves the optional `type` field untouched.
  return list.map((p) => ({
    ...p,
    x: Math.min(100, (p.x / DEFAULT_STRIP_WIDTH) * 100),
    y: Math.min(100, (p.y / DEFAULT_STRIP_HEIGHT) * 100),
    width: Math.min(100 - (p.x / DEFAULT_STRIP_WIDTH) * 100, (p.width / DEFAULT_STRIP_WIDTH) * 100),
    height: Math.min(100 - (p.y / DEFAULT_STRIP_HEIGHT) * 100, (p.height / DEFAULT_STRIP_HEIGHT) * 100),
  }))
}

/* ------------------------------------------------------------------ */
/*  Load an image (handles both dataUrl and HTTP URLs)                  */
/* ------------------------------------------------------------------ */

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    // Only set crossOrigin for HTTP/HTTPS URLs (not dataUrls)
    if (src.startsWith('http://') || src.startsWith('https://')) {
      img.crossOrigin = 'anonymous'
    }
    img.onload = () => resolve(img)
    img.onerror = (e) =>
      reject(new Error(`Failed to load image: ${src.substring(0, 80)}`))
    img.src = src
  })
}

/* ------------------------------------------------------------------ */
/*  Draw a captured photo into its placeholder slot (cover-fit,       */
/*  center-crop)                                                       */
/* ------------------------------------------------------------------ */

export function drawPhotoIntoPlaceholder(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  ph: PlaceholderDef,
  stripW: number,
  stripH: number
) {
  const px = (ph.x / 100) * stripW
  const py = (ph.y / 100) * stripH
  const pw = (ph.width / 100) * stripW
  const phh = (ph.height / 100) * stripH
  const br = Math.min(ph.borderRadius ?? 0, pw / 2, phh / 2)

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

  // Cover-fit: center crop the image to fill the placeholder
  const imgW = img.naturalWidth || img.width
  const imgH = img.naturalHeight || img.height
  const imgAspect = imgW / imgH
  const slotAspect = pw / phh
  let sx = 0,
    sy = 0,
    sw = imgW,
    sh = imgH
  if (imgAspect > slotAspect) {
    sw = imgH * slotAspect
    sx = (imgW - sw) / 2
  } else {
    sh = imgW / slotAspect
    sy = (imgH - sh) / 2
  }

  ctx.drawImage(img, sx, sy, sw, sh, px, py, pw, phh)
  ctx.restore()
}

/* ------------------------------------------------------------------ */
/*  Draw a QR code into a qr-type placeholder: contain-fit with ~4%   */
/*  inner padding on white (QRs must never be cropped or darkened).    */
/* ------------------------------------------------------------------ */

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r)
  } else {
    ctx.rect(x, y, w, h)
  }
}

export function drawQrIntoPlaceholder(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  ph: PlaceholderDef,
  stripW: number,
  stripH: number
) {
  const px = (ph.x / 100) * stripW
  const py = (ph.y / 100) * stripH
  const pw = (ph.width / 100) * stripW
  const phh = (ph.height / 100) * stripH
  const br = Math.min(ph.borderRadius ?? 0, pw / 2, phh / 2)

  ctx.save()
  // White background first — QRs need white padding to stay scannable
  ctx.fillStyle = '#ffffff'
  traceRoundedRect(ctx, px, py, pw, phh, br)
  ctx.fill()
  if (br > 0) {
    traceRoundedRect(ctx, px, py, pw, phh, br)
    ctx.clip()
  }

  // Contain-fit (never crop the QR) with ~4% inner padding
  const padX = pw * 0.04
  const padY = phh * 0.04
  const innerW = Math.max(1, pw - padX * 2)
  const innerH = Math.max(1, phh - padY * 2)
  const imgW = img.naturalWidth || img.width
  const imgH = img.naturalHeight || img.height
  const scale = Math.min(innerW / imgW, innerH / imgH)
  const dw = imgW * scale
  const dh = imgH * scale

  ctx.drawImage(img, px + (pw - dw) / 2, py + (phh - dh) / 2, dw, dh)
  ctx.restore()
}

/* ------------------------------------------------------------------ */
/*  Draw an empty QR placeholder box (dashed border + 'QR' text) so    */
/*  designers still see the slot in previews when no QR is provided.   */
/* ------------------------------------------------------------------ */

export function drawQrPlaceholderBox(
  ctx: CanvasRenderingContext2D,
  ph: PlaceholderDef,
  stripW: number,
  stripH: number
) {
  const px = (ph.x / 100) * stripW
  const py = (ph.y / 100) * stripH
  const pw = (ph.width / 100) * stripW
  const phh = (ph.height / 100) * stripH
  const br = Math.min(ph.borderRadius ?? 0, pw / 2, phh / 2)

  ctx.save()
  // Light background
  ctx.fillStyle = '#fafaf9' // stone-50
  traceRoundedRect(ctx, px, py, pw, phh, br)
  ctx.fill()
  // Dashed border
  ctx.strokeStyle = 'rgba(28, 25, 23, 0.3)' // stone-900 @ 30%
  ctx.lineWidth = Math.max(1.5, Math.round(stripW * 0.004))
  ctx.setLineDash([Math.max(6, stripW * 0.014), Math.max(4, stripW * 0.01)])
  traceRoundedRect(ctx, px, py, pw, phh, br)
  ctx.stroke()
  ctx.setLineDash([])
  // 'QR' label centered
  ctx.fillStyle = 'rgba(28, 25, 23, 0.4)'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const fontSize = Math.round(Math.min(phh * 0.22, pw * 0.28, stripW * 0.05))
  ctx.font = `700 ${Math.max(10, fontSize)}px system-ui, -apple-system, sans-serif`
  ctx.fillText('QR', px + pw / 2, py + phh / 2)
  ctx.restore()
}

/* ------------------------------------------------------------------ */
/*  Build the composite strip: draw strip background, photos into     */
/*  photo placeholders, QR into qr placeholders (when provided), then  */
/*  optional overlay. Returns a PNG dataUrl.                           */
/* ------------------------------------------------------------------ */

export async function buildComposite(opts: {
  stripUrl?: string | null
  overlayUrl?: string | null
  placeholdersRaw: string | null | undefined
  photos: string[]
  /** Optional QR image (dataUrl) drawn into the template's qr-type placeholder. */
  qrDataUrl?: string | null
}): Promise<string> {
  const { stripUrl, overlayUrl, placeholdersRaw, photos, qrDataUrl } = opts
  const placeholders = normalizePlaceholders(parsePlaceholders(placeholdersRaw))
  if (placeholders.length === 0) {
    throw new Error('Template has no placeholders')
  }
  // Only photo-type slots consume captured photos (qr slots do not)
  const photoPlaceholders = placeholders.filter((p) => p.type !== 'qr')
  if (photoPlaceholders.length === 0) {
    throw new Error('Template has no photo placeholders')
  }
  if (photos.length < photoPlaceholders.length) {
    throw new Error('Not all photo slots are filled yet')
  }

  let stripW = DEFAULT_STRIP_WIDTH
  let stripH = DEFAULT_STRIP_HEIGHT

  // If template has strip image, load it first to get dimensions
  if (stripUrl) {
    try {
      const stripImg = await loadImage(stripUrl)
      stripW = stripImg.naturalWidth || DEFAULT_STRIP_WIDTH
      stripH = stripImg.naturalHeight || DEFAULT_STRIP_HEIGHT
    } catch {
      // use defaults
    }
  }

  // Clamp canvas size to avoid browser memory issues
  const totalPixels = stripW * stripH
  if (totalPixels > MAX_CANVAS_PIXELS) {
    const scale = Math.sqrt(MAX_CANVAS_PIXELS / totalPixels)
    stripW = Math.round(stripW * scale)
    stripH = Math.round(stripH * scale)
  }

  const canvas = document.createElement('canvas')
  canvas.width = stripW
  canvas.height = stripH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Failed to get canvas context')

  // White background
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, stripW, stripH)

  // Strip template image as background
  if (stripUrl) {
    try {
      const stripImg = await loadImage(stripUrl)
      ctx.drawImage(stripImg, 0, 0, stripW, stripH)
    } catch {
      // skip background
    }
  }

  // Load ALL captured photos first, then draw them
  const photoResults: (HTMLImageElement | null)[] = []
  for (let i = 0; i < photoPlaceholders.length; i++) {
    const photoSrc = photos[i]
    if (!photoSrc) {
      photoResults.push(null)
      continue
    }
    try {
      photoResults.push(await loadImage(photoSrc))
    } catch {
      photoResults.push(null)
    }
  }

  // Draw each photo into its (photo-type) placeholder
  for (let i = 0; i < photoResults.length; i++) {
    const img = photoResults[i]
    if (!img) continue
    drawPhotoIntoPlaceholder(ctx, img, photoPlaceholders[i], stripW, stripH)
  }

  // Draw the QR into a qr-type placeholder (or a designer-facing empty box)
  const qrPh = getQrPlaceholder(placeholders)
  if (qrPh) {
    let qrDrawn = false
    if (qrDataUrl) {
      try {
        const qrImg = await loadImage(qrDataUrl)
        drawQrIntoPlaceholder(ctx, qrImg, qrPh, stripW, stripH)
        qrDrawn = true
      } catch {
        // fall through to the empty placeholder box
      }
    }
    if (!qrDrawn) {
      drawQrPlaceholderBox(ctx, qrPh, stripW, stripH)
    }
  }

  // Draw overlay if exists
  if (overlayUrl) {
    try {
      const overlayImg = await loadImage(overlayUrl)
      ctx.drawImage(overlayImg, 0, 0, stripW, stripH)
    } catch {
      // Skip overlay if it fails
    }
  }

  // Export — may throw if the canvas is tainted (CORS)
  return canvas.toDataURL('image/png')
}

/* ------------------------------------------------------------------ */
/*  Convert any image dataUrl to a compact JPEG dataUrl (for uploads) */
/* ------------------------------------------------------------------ */

export async function toJpegDataUrl(
  src: string,
  quality = 0.92,
  maxLongSide = 1400
): Promise<string> {
  const img = await loadImage(src)
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  let w = iw
  let h = ih
  const longSide = Math.max(w, h)
  if (longSide > maxLongSide) {
    const scale = maxLongSide / longSide
    w = Math.round(w * scale)
    h = Math.round(h * scale)
  }
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Failed to get canvas context')
  // JPEG has no alpha — paint white behind first
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)
  return canvas.toDataURL('image/jpeg', quality)
}

/* ------------------------------------------------------------------ */
/*  Append a QR footer (digital-copy link) below the photo strip.     */
/*  Returns a PNG dataUrl of the extended strip.                       */
/* ------------------------------------------------------------------ */

export async function appendQrFooter(opts: {
  photoDataUrl: string
  qrDataUrl: string
  caption?: string
}): Promise<string> {
  const caption = opts.caption ?? 'Scan to save your digital copy'
  const photo = await loadImage(opts.photoDataUrl)
  const qr = await loadImage(opts.qrDataUrl)

  const w = photo.naturalWidth || photo.width
  const h = photo.naturalHeight || photo.height

  // Footer proportions relative to strip width
  const qrSize = Math.round(w * 0.2) // 20% of strip width
  const padTop = Math.round(w * 0.035)
  const captionH = Math.round(w * 0.075)
  const padBottom = Math.round(w * 0.03)
  const footerH = padTop + qrSize + captionH + padBottom

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h + footerH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Failed to get canvas context')

  // Original strip on top
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h + footerH)
  ctx.drawImage(photo, 0, 0, w, h)

  // Thin divider
  const divH = Math.max(2, Math.round(w * 0.004))
  ctx.fillStyle = 'rgba(0,0,0,0.12)'
  ctx.fillRect(0, h, w, divH)

  // QR centered
  const qrX = Math.round((w - qrSize) / 2)
  const qrY = h + padTop
  // White card behind the QR for scannability
  const cardPad = Math.round(qrSize * 0.08)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(qrX - cardPad, qrY - cardPad, qrSize + cardPad * 2, qrSize + cardPad * 2)
  ctx.drawImage(qr, qrX, qrY, qrSize, qrSize)

  // Caption
  ctx.fillStyle = '#1c1917'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const fontSize = Math.round(w * 0.052)
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`
  ctx.fillText(caption, w / 2, qrY + qrSize + captionH * 0.55)

  return canvas.toDataURL('image/png')
}

'use client'

import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import {
  Camera,
  CameraOff,
  Upload,
  X,
  Sparkles,
  Download,
  Trash2,
  Timer,
  Maximize2,
  Minimize2,
  ImagePlus,
  RotateCcw,
  ArrowLeft,
  Radio,
  AlertCircle,
  LayoutTemplate,
  Play,
  Square,
  Mail,
  Printer,
  RefreshCw,
  Video,
  Send,
  Check,
  Ban,
  QrCode,
  Copy,
  Loader2,
  CircleCheck,
  Hourglass,
  Frame,
  Clapperboard,
} from 'lucide-react'
import QRCodeLib from 'qrcode'
import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import { useAppStore } from '@/lib/store'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  parsePlaceholders,
  buildComposite,
  toJpegDataUrl,
  appendQrFooter,
  getQrPlaceholder,
  type PlaceholderDef,
} from '@/lib/composite'
import {
  createMirrorCanvasStream,
  createReversedClipUrl,
  createPingPongPlayer,
  downloadBlob,
  makeBoomerangFilename,
  buildPrintHtml,
  printViaHiddenIframe,
  loadPrintPrefs,
  savePrintPrefs,
  blobToDataUrl,
  pickRecorderMime,
  DEFAULT_PRINT_OPTIONS,
  PRINT_MEDIA_LABELS,
  type PrintOptions,
  type PrintMediaSize,
} from '@/lib/boomerang'
import { renderBoomerangStripVideo } from '@/lib/boomerang-strip'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

type BackgroundType = 'none' | 'blur' | 'color' | 'gradient' | 'custom'

interface BackgroundOption {
  id: string
  type: BackgroundType
  label: string
  value: string
  preview: string
}

interface CapturedPhoto {
  id: string
  dataUrl: string
  timestamp: number
}

interface TemplateData {
  id: string
  name: string
  description?: string | null
  stripImageUrl?: string | null
  frameUrl?: string | null
  overlayUrl?: string | null
  placeholders?: string | null
  layout?: string | null
  captureMode?: string | null
  captureDelay?: number | null
  includeGif?: boolean
  printAuto?: boolean
  emailAuto?: boolean
  emailStatic?: boolean
  emailBoomerang?: boolean
  retakeLimit?: number
  qrCode?: boolean
  active?: boolean
  event?: { id: string; name: string }
}

/* ------------------------------------------------------------------ */
/*  Guided flow (queue / Go-Live session mode) — stage machine         */
/* ------------------------------------------------------------------ */

type GuidedStage =
  | 'TEMPLATE_SELECT'
  | 'AWAITING_CONFIRM'
  | 'START_COUNTDOWN'
  | 'CAPTURING'
  | 'PREVIEW'
  | 'FINAL'

interface LiveFlowSettings {
  countdown: number
  templateTimeout: number
  maxRetakes: number
}

const DEFAULT_LIVE_FLOW_SETTINGS: LiveFlowSettings = {
  countdown: 5,
  templateTimeout: 0,
  maxRetakes: 2,
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Source crop + destination mapping for object-cover style canvas drawing. */
function drawCover(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  mirrored: boolean
) {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return
  const scale = Math.max(dstW / srcW, dstH / srcH)
  const drawW = srcW * scale
  const drawH = srcH * scale
  const dx = (dstW - drawW) / 2
  const dy = (dstH - drawH) / 2
  ctx.save()
  if (mirrored) {
    ctx.translate(dstW, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(src, dx, dy, drawW, drawH)
  ctx.restore()
}

/* ------------------------------------------------------------------ */
/*  Built-in backgrounds                                               */
/* ------------------------------------------------------------------ */

const BUILT_IN_BACKGROUNDS: BackgroundOption[] = [
  { id: 'none', type: 'none', label: 'Original', value: '', preview: 'bg-stone-600' },
  { id: 'blur', type: 'blur', label: 'Blur', value: '', preview: 'bg-stone-500 blur-sm' },
  { id: 'color-emerald', type: 'color', label: 'Emerald', value: '#065f46', preview: 'bg-emerald-700' },
  { id: 'color-navy', type: 'color', label: 'Navy', value: '#1e3a5f', preview: 'bg-blue-900' },
  { id: 'color-burgundy', type: 'color', label: 'Burgundy', value: '#7f1d1d', preview: 'bg-red-900' },
  { id: 'color-charcoal', type: 'color', label: 'Charcoal', value: '#1c1917', preview: 'bg-stone-900' },
  { id: 'color-ivory', type: 'color', label: 'Ivory', value: '#fefce8', preview: 'bg-yellow-50' },
  { id: 'grad-sunset', type: 'gradient', label: 'Sunset', value: 'linear-gradient(135deg, #92400e 0%, #dc2626 100%)', preview: 'bg-gradient-to-br from-amber-800 to-red-700' },
  { id: 'grad-ocean', type: 'gradient', label: 'Ocean', value: 'linear-gradient(135deg, #0e7490 0%, #1e40af 100%)', preview: 'bg-gradient-to-br from-cyan-700 to-blue-900' },
  { id: 'grad-forest', type: 'gradient', label: 'Forest', value: 'linear-gradient(135deg, #065f46 0%, #1a2e05 100%)', preview: 'bg-gradient-to-br from-emerald-800 to-lime-950' },
  { id: 'grad-royal', type: 'gradient', label: 'Royal', value: 'linear-gradient(135deg, #581c87 0%, #831843 100%)', preview: 'bg-gradient-to-br from-purple-900 to-pink-900' },
  { id: 'grad-gold', type: 'gradient', label: 'Gold', value: 'linear-gradient(135deg, #92400e 0%, #ca8a04 100%)', preview: 'bg-gradient-to-br from-amber-800 to-yellow-600' },
]

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const DEFAULT_VIDEO_WIDTH = 1280
const DEFAULT_VIDEO_HEIGHT = 720

/* ------------------------------------------------------------------ */
/*  Main Component — Photo Booth Kiosk                                 */
/*  Strategy: VIDEO is always the primary display.                     */
/*  Canvas overlays ONLY when virtual background is active.            */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* FrameBoomerangVideo — one template slot playing a ping-pong boomerang */
/* ------------------------------------------------------------------ */

/**
 * A single per-frame boomerang clip rendered inside a template photo slot.
 * Plays forward, then reversed, forever (true "boomerang" motion) via
 * createPingPongPlayer. Degrades to a plain forward loop when the reversed
 * clip is missing (best-effort generation can fail on slow devices).
 *
 * `onRegister` hands the slot's two <video> elements to the parent so the
 * FINAL-stage sync controller can start/reset ALL slots simultaneously
 * ("sabay-sabay" playback).
 */
function FrameBoomerangVideo({
  src,
  reversedSrc,
  onRegister,
}: {
  src: string
  reversedSrc?: string | null
  onRegister?: (a: HTMLVideoElement, b: HTMLVideoElement | null) => void
}) {
  const aRef = useRef<HTMLVideoElement>(null)
  const bRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const a = aRef.current
    const b = bRef.current
    if (!a || !b || !reversedSrc) return
    const destroy = createPingPongPlayer(a, b)
    return destroy
  }, [src, reversedSrc])

  // Register the video elements with the parent's sync controller.
  // onRegister is kept in a ref and the effect only depends on the CLIPS so a
  // new inline callback identity (parent re-render) cannot re-trigger the
  // registration. Re-registering on every parent render used to feed an
  // infinite setState loop (React error #185 "Maximum update depth exceeded")
  // that crashed the app when Finish Session was pressed at the FINAL stage.
  const onRegisterRef = useRef(onRegister)
  useEffect(() => {
    onRegisterRef.current = onRegister
  })
  useEffect(() => {
    const a = aRef.current
    if (!a) return
    onRegisterRef.current?.(a, reversedSrc ? bRef.current : null)
  }, [src, reversedSrc])

  return (
    <>
      <video
        ref={aRef}
        src={src}
        autoPlay
        loop={!reversedSrc}
        muted
        playsInline
        className="absolute inset-0 w-full h-full object-cover"
      />
      {reversedSrc && (
        <video
          ref={bRef}
          src={reversedSrc}
          muted
          playsInline
          className="absolute inset-0 w-full h-full object-cover"
          style={{ display: 'none' }}
        />
      )}
    </>
  )
}

export default function LiveDisplay() {
  const { setCurrentPage, activeSession, setActiveSession, selectedEventId } = useAppStore()

  // ── Camera state ──
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [modelLoading, setModelLoading] = useState(false)
  const [segmentationReady, setSegmentationReady] = useState(false)
  const [segmentationError, setSegmentationError] = useState(false)
  const [segmentationMaskFailed, setSegmentationMaskFailed] = useState(false)

  // ── Background state ──
  const [selectedBg, setSelectedBg] = useState<string>('none')
  const [customBackgrounds, setCustomBackgrounds] = useState<BackgroundOption[]>([])

  // ── Photo booth state ──
  const [capturedPhotos, setCapturedPhotos] = useState<CapturedPhoto[]>([])
  const [showGallery, setShowGallery] = useState(false)
  const [selectedPhoto, setSelectedPhoto] = useState<CapturedPhoto | null>(null)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [mirrorVideo, setMirrorVideo] = useState(true)
  const [timerMode, setTimerMode] = useState<0 | 3 | 5 | 10>(0)

  // ── Template state ──
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateData | null>(null)
  const [templatePhotos, setTemplatePhotos] = useState<string[]>([]) // dataUrls for template placeholder slots
  const [autoCapturing, setAutoCapturing] = useState(false)
  const [autoCaptureCancelled, setAutoCaptureCancelled] = useState(false)
  const [compositeImage, setCompositeImage] = useState<string | null>(null)
  const [showComposite, setShowComposite] = useState(false)
  const [boomerangBlob, setBoomerangBlob] = useState<Blob | null>(null)
  const [boomerangUrl, setBoomerangUrl] = useState<string | null>(null)
  const [boomerangReversedUrl, setBoomerangReversedUrl] = useState<string | null>(null)
  const [boomerangReversing, setBoomerangReversing] = useState(false)
  const [recordingBoomerang, setRecordingBoomerang] = useState(false)
  const [guestEmail, setGuestEmail] = useState('')
  const [showEmailInput, setShowEmailInput] = useState(false)
  const [sendingEmail, setSendingEmail] = useState(false)
  const [printingPhoto, setPrintingPhoto] = useState(false)
  const [autoCaptureStep, setAutoCaptureStep] = useState(0)
  const [autoCaptureTotal, setAutoCaptureTotal] = useState(0)
  const [showTemplateModal, setShowTemplateModal] = useState(false)

  // ── QR digital-copy share state ──
  const [shareInfo, setShareInfo] = useState<{ token: string; shareUrl: string; expiresAt: string | null } | null>(null)
  const [shareQrDataUrl, setShareQrDataUrl] = useState<string | null>(null)
  const [creatingShare, setCreatingShare] = useState(false)

  // ── Finish Session state ──
  const [finishingSession, setFinishingSession] = useState(false)
  const [showFinishConfirm, setShowFinishConfirm] = useState(false)

  // ── Guided flow state (stage machine) ──
  const [guidedStage, setGuidedStage] = useState<GuidedStage | null>(null)
  const [liveFlowSettings, setLiveFlowSettings] = useState<LiveFlowSettings>(DEFAULT_LIVE_FLOW_SETTINGS)
  const [templateSelectRemaining, setTemplateSelectRemaining] = useState<number | null>(null)
  const [templateTimeUp, setTemplateTimeUp] = useState(false)
  const [startCountdownRemaining, setStartCountdownRemaining] = useState<number | null>(null)
  const [eventName, setEventName] = useState<string | null>(null)
  // Slot-indexed captured photos for the guided flow (null = slot not yet filled)
  const [guidedPhotos, setGuidedPhotos] = useState<(string | null)[]>([])
  const [activeSlotIdx, setActiveSlotIdx] = useState<number | null>(null)
  const [frameCountdown, setFrameCountdown] = useState<number | null>(null)
  const [frameNumber, setFrameNumber] = useState(0)
  const [frameTotal, setFrameTotal] = useState(0)
  const [slotFlash, setSlotFlash] = useState(false)
  const [retakesUsed, setRetakesUsed] = useState(0)
  const [showRetakeDialog, setShowRetakeDialog] = useState(false)
  const [retakeMode, setRetakeMode] = useState<'whole' | 'specific' | null>(null)
  const [retakeSelectedSlots, setRetakeSelectedSlots] = useState<number[]>([])
  const [stripImgDims, setStripImgDims] = useState<{ w: number; h: number }>({ w: 600, h: 1800 })
  const [stripBox, setStripBox] = useState<{ w: number; h: number } | null>(null)
  const [boomerangUploading, setBoomerangUploading] = useState(false)
  const [boomerangShareUrl, setBoomerangShareUrl] = useState<string | null>(null)

  // ── Composited TEMPLATE boomerang (the strip design with every slot's
  //    ping-pong clip inside it + the QR). This is what gets downloaded,
  //    uploaded to the QR scan page, and attached to emails — so guests
  //    always receive "the one in the template". Falls back to the raw
  //    whole-session clip when rendering fails. ──
  const [boomerangStripBlob, setBoomerangStripBlob] = useState<Blob | null>(null)
  const [boomerangStripUrl, setBoomerangStripUrl] = useState<string | null>(null)
  const [boomerangStripState, setBoomerangStripState] = useState<'idle' | 'building' | 'ready' | 'failed'>('idle')
  const boomerangStripStateRef = useRef<'idle' | 'building' | 'ready' | 'failed'>('idle')
  const boomerangStripPromiseRef = useRef<Promise<Blob | null> | null>(null)

  /** Update the strip state in both the ref (for non-React reads) and React. */
  const updateStripState = useCallback(
    (s: 'idle' | 'building' | 'ready' | 'failed') => {
      boomerangStripStateRef.current = s
      setBoomerangStripState(s)
    },
    []
  )

  // ── Per-frame boomerang clips (guided flow) — slot-indexed ping-pong videos ──
  const [frameBoomerangs, setFrameBoomerangs] = useState<Record<number, { url: string; reversedUrl: string | null }>>({})
  // ── Flying photo animation: captured photo falls from the live feed into its template slot ──
  const [flyPhoto, setFlyPhoto] = useState<{ src: string; from: { left: number; top: number; width: number; height: number }; to: { left: number; top: number; width: number; height: number } } | null>(null)
  const [flyLanded, setFlyLanded] = useState(false)
  // ── FINAL stage: letterboxed box for the boomerang strip (template with videos) ──
  const [finalStripBox, setFinalStripBox] = useState<{ w: number; h: number } | null>(null)

  // ── Print options state (media size + copies; remembered per template) ──
  const [showPrintOptions, setShowPrintOptions] = useState(false)
  const [printMedia, setPrintMedia] = useState<PrintMediaSize>(DEFAULT_PRINT_OPTIONS.media)
  const [printCopies, setPrintCopies] = useState<number>(DEFAULT_PRINT_OPTIONS.copies)

  const allBackgrounds = useMemo(
    () => [...BUILT_IN_BACKGROUNDS, ...customBackgrounds],
    [customBackgrounds]
  )

  // ── Derived: is a virtual background active? ──
  const currentBg = allBackgrounds.find((b) => b.id === selectedBg)
  const isVirtualBgActive = currentBg && currentBg.type !== 'none'

  // ── Guided flow: active whenever a queue/Go-Live session is live ──
  // (free capture mode — no session — keeps the old full-screen camera UI)
  // NOTE: explicit `boolean` annotation so TypeScript does NOT narrow
  // `activeSession` to null inside the non-guided JSX branches.
  const guidedMode: boolean = !!activeSession

  // ── Template derived values ──
  const templatePlaceholders = useMemo(
    () => parsePlaceholders(selectedTemplate?.placeholders ?? null),
    [selectedTemplate?.placeholders]
  )
  // QR-type placeholders do NOT consume captured photos — only photo-type slots do.
  const photoPlaceholders = useMemo(
    () => templatePlaceholders.filter((p) => p.type !== 'qr'),
    [templatePlaceholders]
  )
  const hasQrPlaceholder = useMemo(
    () => getQrPlaceholder(templatePlaceholders) !== null,
    [templatePlaceholders]
  )
  const isAutoCapture = selectedTemplate?.captureMode === 'auto'
  const captureDelay = selectedTemplate?.captureDelay ?? 3
  const allSlotsFilled = selectedTemplate
    ? photoPlaceholders.length > 0 && templatePhotos.length >= photoPlaceholders.length
    : false

  // ── Fetch templates ──
  const { data: templatesData } = useQuery({
    queryKey: ['templates-live'],
    queryFn: async () => {
      const res = await fetch('/api/templates?limit=100')
      if (!res.ok) throw new Error('Failed to fetch templates')
      const json = await res.json()
      return json.data ?? json
    },
    staleTime: 30000,
  })

  const templates: TemplateData[] = useMemo(() => {
    if (!templatesData) return []
    if (Array.isArray(templatesData)) return templatesData.filter((t: TemplateData) => t.active !== false)
    return []
  }, [templatesData])

  // ── Auto-select template from store (set by Templates page "Use Template" button) ──
  const selectedTemplateIdFromStore = useAppStore((s) => s.selectedTemplateId)
  const setSelectedTemplateIdInStore = useAppStore((s) => s.setSelectedTemplateId)
  useEffect(() => {
    if (selectedTemplateIdFromStore && templates.length > 0 && !selectedTemplate) {
      const found = templates.find((t) => t.id === selectedTemplateIdFromStore)
      if (found) {
        setSelectedTemplate(found)
        setTemplatePhotos([])
        setShowComposite(false)
        setCompositeImage(null)
        toast.success('Template loaded', { description: `Using "${found.name}"` })
      }
      // Clear the store so it doesn't re-apply on every re-render
      setSelectedTemplateIdInStore(null)
    }
  }, [selectedTemplateIdFromStore, templates, selectedTemplate])

  // ── Auto-populate guest email from active session ──
  useEffect(() => {
    if (activeSession?.guestEmail && !guestEmail) {
      setGuestEmail(activeSession.guestEmail)
    }
  }, [activeSession?.guestEmail])

  // ── Device heartbeat (industry-tier device management) ──
  // When this screen is bound to a registered device (via ?device=<id> in the
  // URL, remembered in localStorage), ping the heartbeat API every 30 seconds
  // so the Devices page shows a true LIVE connection. Status: BUSY while a
  // session is in progress, ONLINE when idle.
  const [heartbeatDeviceId, setHeartbeatDeviceId] = useState<string | null>(null)
  useEffect(() => {
    try {
      const url = new URL(window.location.href)
      const param = url.searchParams.get('device')
      if (param) {
        localStorage.setItem('pb_bound_device_id', param)
        setHeartbeatDeviceId(param)
      } else {
        setHeartbeatDeviceId(localStorage.getItem('pb_bound_device_id'))
      }
    } catch {
      // localStorage/URL unavailable — heartbeat stays disabled
    }
  }, [])
  const heartbeatStatusRef = useRef<'ONLINE' | 'BUSY'>('ONLINE')
  useEffect(() => {
    heartbeatStatusRef.current = guidedStage && guidedStage !== 'FINAL' ? 'BUSY' : 'ONLINE'
  }, [guidedStage])
  useEffect(() => {
    if (!heartbeatDeviceId) return
    let cancelled = false
    const ping = async () => {
      try {
        await fetch('/api/devices/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId: heartbeatDeviceId, status: heartbeatStatusRef.current }),
        })
      } catch {
        // best-effort — heartbeat failures are non-fatal
      }
    }
    ping()
    const interval = setInterval(() => { if (!cancelled) ping() }, 30_000)
    return () => { cancelled = true; clearInterval(interval) }
  }, [heartbeatDeviceId])

  // ── Load remembered print prefs whenever the template (or free mode) changes ──
  useEffect(() => {
    const prefs = loadPrintPrefs(selectedTemplate?.id ?? null)
    setPrintMedia(prefs.media)
    setPrintCopies(prefs.copies)
    setShowPrintOptions(false)
  }, [selectedTemplate?.id])

  // ── Refs ──
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const personCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const bgImageRef = useRef<HTMLImageElement | null>(null)
  const animFrameRef = useRef<number>(0)
  const segmenterRef = useRef<any>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lastSegmentTimeRef = useRef<number>(0)
  const cameraActiveRef = useRef<boolean>(false)
  const canvasSizeRef = useRef<{ w: number; h: number }>({
    w: DEFAULT_VIDEO_WIDTH,
    h: DEFAULT_VIDEO_HEIGHT,
  })
  const selectedBgRef = useRef<string>(selectedBg)
  const allBackgroundsRef = useRef<BackgroundOption[]>(allBackgrounds)
  const mirrorVideoRef = useRef<boolean>(mirrorVideo)
  const isVirtualBgActiveRef = useRef<boolean>(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const maskFailCountRef = useRef(0)
  const segmentationMaskFailedRef = useRef(false)
  const autoCaptureCancelledRef = useRef(false)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const recordedChunksRef = useRef<Blob[]>([])
  const compositeCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const boomerangDiscardRef = useRef(false)
  const boomerangTokenRef = useRef(0)
  const pingPongVideoARef = useRef<HTMLVideoElement>(null)
  const pingPongVideoBRef = useRef<HTMLVideoElement>(null)

  // ── Guided flow refs ──
  const guidedPhotosRef = useRef<(string | null)[]>([])
  const guidedCaptureCancelledRef = useRef(false)
  const guidedCaptureStartedRef = useRef(false)
  const guidedTemplateSelectAutoRef = useRef(false)
  const manualCaptureResolveRef = useRef<(() => void) | null>(null)
  const slotCanvasRef = useRef<HTMLCanvasElement>(null)
  const slotAnimRef = useRef<number>(0)
  const stripStageAreaRef = useRef<HTMLDivElement>(null)
  const guidedBoomerangStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // ── Two-panel capture layout: big live feed on the right (2/3 of the screen) ──
  const liveFeedAreaRef = useRef<HTMLDivElement>(null)
  const liveFeedCanvasRef = useRef<HTMLCanvasElement>(null)
  // ── Per-frame boomerang clip object URLs (slot-indexed) ──
  const frameClipUrlsRef = useRef<Record<number, { url: string; reversedUrl: string | null }>>({})
  // Currently-running per-frame recorder (stopped on capture cancel)
  const activeFrameClipRecorderRef = useRef<{ stop: () => Promise<Blob | null> } | null>(null)
  // ── FINAL stage boomerang strip letterbox area ──
  const finalBoomerangStageRef = useRef<HTMLDivElement>(null)
  // ── True while a captured photo is mid-"fall" into its slot (not yet landed) ──
  const flyPendingRef = useRef(false)

  // ── Keep refs in sync ──
  useEffect(() => { cameraActiveRef.current = cameraActive }, [cameraActive])
  useEffect(() => { selectedBgRef.current = selectedBg }, [selectedBg])
  useEffect(() => { allBackgroundsRef.current = allBackgrounds }, [allBackgrounds])
  useEffect(() => { mirrorVideoRef.current = mirrorVideo }, [mirrorVideo])
  useEffect(() => { isVirtualBgActiveRef.current = !!isVirtualBgActive }, [isVirtualBgActive])
  useEffect(() => { autoCaptureCancelledRef.current = autoCaptureCancelled }, [autoCaptureCancelled])

  // ── Initialize MediaPipe segmentation ──
  useEffect(() => {
    let cancelled = false

    async function initSegmentation() {
      try {
        setModelLoading(true)
        setSegmentationError(false)

        const visionModule = await import('@mediapipe/tasks-vision')
        const { FilesetResolver, ImageSegmenter } = visionModule

        if (cancelled) return

        const vision = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
        )

        if (cancelled) return

        let segmenter
        try {
          segmenter = await ImageSegmenter.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            outputCategoryMask: true,
            outputConfidenceMasks: false,
          })
        } catch {
          if (cancelled) return
          segmenter = await ImageSegmenter.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            outputCategoryMask: true,
            outputConfidenceMasks: false,
          })
        }

        if (cancelled) {
          segmenter.close()
          return
        }

        segmenterRef.current = segmenter
        setSegmentationReady(true)
        setSegmentationError(false)
        setModelLoading(false)
      } catch (err) {
        console.warn('Segmentation init failed:', err)
        if (!cancelled) {
          setModelLoading(false)
          setSegmentationReady(false)
          setSegmentationError(true)
        }
      }
    }

    initSegmentation()

    return () => {
      cancelled = true
      if (segmenterRef.current) {
        try { segmenterRef.current.close() } catch { /* ignore */ }
        segmenterRef.current = null
      }
    }
  }, [])

  // ── Load background image + reset mask state when BG changes ──
  useEffect(() => {
    maskFailCountRef.current = 0
    segmentationMaskFailedRef.current = false
    setSegmentationMaskFailed(false)
    maskCanvasRef.current = null

    const bg = allBackgrounds.find((b) => b.id === selectedBg)
    if (bg?.type === 'custom') {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.src = bg.value
      img.onload = () => { bgImageRef.current = img }
      img.onerror = () => { bgImageRef.current = null }
    } else {
      bgImageRef.current = null
    }
  }, [selectedBg, allBackgrounds])

  // ── Ensure offscreen canvases ──
  const ensureOffscreenCanvas = useCallback(
    (ref: React.MutableRefObject<HTMLCanvasElement | null>) => {
      const { w, h } = canvasSizeRef.current
      if (!ref.current || ref.current.width !== w || ref.current.height !== h) {
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        ref.current = c
      }
      return ref.current
    },
    []
  )

  // ── Draw background ──
  const drawBackground = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const bg = allBackgroundsRef.current.find((b) => b.id === selectedBgRef.current)
      if (!bg || bg.type === 'none') {
        ctx.fillStyle = '#0c0a09'
        ctx.fillRect(0, 0, width, height)
        return
      }

      if (bg.type === 'blur') {
        ctx.save()
        ctx.filter = 'blur(16px) brightness(0.7)'
        if (videoRef.current && videoRef.current.readyState >= 2) {
          if (mirrorVideoRef.current) {
            ctx.translate(width, 0)
            ctx.scale(-1, 1)
          }
          ctx.drawImage(videoRef.current, 0, 0, width, height)
        }
        ctx.filter = 'none'
        ctx.restore()
      } else if (bg.type === 'color') {
        ctx.fillStyle = bg.value
        ctx.fillRect(0, 0, width, height)
      } else if (bg.type === 'gradient') {
        const colors = bg.value.match(/#[0-9a-fA-F]{6}/g)
        if (colors && colors.length >= 2) {
          const g = ctx.createLinearGradient(0, 0, width, height)
          const step = 1 / (colors.length - 1)
          colors.forEach((c: string, i: number) => {
            g.addColorStop(Math.min(i * step, 1), c)
          })
          ctx.fillStyle = g
        } else {
          ctx.fillStyle = '#1c1917'
        }
        ctx.fillRect(0, 0, width, height)
      } else if (bg.type === 'custom' && bgImageRef.current) {
        const img = bgImageRef.current
        const imgAspect = img.width / img.height
        const canvasAspect = width / height
        let drawW: number, drawH: number, drawX: number, drawY: number
        if (imgAspect > canvasAspect) {
          drawH = height
          drawW = height * imgAspect
          drawX = (width - drawW) / 2
          drawY = 0
        } else {
          drawW = width
          drawH = width / imgAspect
          drawX = 0
          drawY = (height - drawH) / 2
        }
        ctx.drawImage(img, drawX, drawY, drawW, drawH)
      } else {
        ctx.fillStyle = '#0c0a09'
        ctx.fillRect(0, 0, width, height)
      }
    },
    []
  )

  // ── Process segmentation mask ──
  // CRITICAL: We try SYNCHRONOUS strategies first because the WebGL framebuffer
  // can be recycled by the next segmentForVideo() call before async strategies resolve.
  // Only fall back to async createImageBitmap if sync methods fail.
  const processMaskAsync = useCallback(
    async (categoryMask: any, width: number, height: number): Promise<HTMLCanvasElement | null> => {
      try {
        const maskCanvas = ensureOffscreenCanvas(maskCanvasRef)
        const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true })
        if (!maskCtx) {
          maskCanvasRef.current = null
          return null
        }

        maskCtx.clearRect(0, 0, width, height)

        let drawSucceeded = false

        // === SYNCHRONOUS STRATEGIES (tried first — no await, no WebGL recycling risk) ===

        // Strategy 0: Official MediaPipe API — MPMask.getAsUint8Array()
        // This is the documented readback method for tasks-vision 0.10.x and works
        // with both GPU (WebGL→CPU transfer) and CPU delegates. The raw mask is
        // resized (nearest-neighbor) to the full frame size as it is written.
        if (!drawSucceeded && typeof categoryMask?.getAsUint8Array === 'function') {
          try {
            const raw = categoryMask.getAsUint8Array()
            const mw = categoryMask.width || width
            const mh = categoryMask.height || height
            if (raw instanceof Uint8Array && raw.length >= mw * mh && mw > 0 && mh > 0) {
              const imgData = maskCtx.createImageData(width, height)
              const out = imgData.data
              for (let y = 0; y < height; y++) {
                const sy = Math.min(mh - 1, Math.floor((y * mh) / height))
                for (let x = 0; x < width; x++) {
                  const sx = Math.min(mw - 1, Math.floor((x * mw) / width))
                  const v = raw[sy * mw + sx]
                  const i = (y * width + x) * 4
                  out[i] = v
                  out[i + 1] = v
                  out[i + 2] = v
                  out[i + 3] = 255
                }
              }
              maskCtx.putImageData(imgData, 0, 0)
              drawSucceeded = true
            }
          } catch { /* fallthrough */ }
        }

        // Strategy 1: Synchronous drawImage from categoryMask directly (MPImage is a valid ImageBitmapSource)
        if (!drawSucceeded) {
          try {
            maskCtx.drawImage(categoryMask, 0, 0, width, height)
            // Verify pixels were actually drawn
            const testPixel = maskCtx.getImageData(0, 0, 1, 1).data
            if (testPixel[3] > 0 || testPixel[0] > 0 || testPixel[1] > 0 || testPixel[2] > 0) {
              drawSucceeded = true
            }
          } catch { /* fallthrough */ }
        }

        // Strategy 2: Synchronous drawImage from categoryMask.canvas
        if (!drawSucceeded && categoryMask?.canvas) {
          try {
            maskCtx.drawImage(categoryMask.canvas, 0, 0, width, height)
            const testPixel = maskCtx.getImageData(0, 0, 1, 1).data
            if (testPixel[3] > 0 || testPixel[0] > 0 || testPixel[1] > 0 || testPixel[2] > 0) {
              drawSucceeded = true
            }
          } catch { /* fallthrough */ }
        }

        // Strategy 3: Try MPImage's getImageData() method (synchronous)
        if (!drawSucceeded) {
          try {
            if (typeof categoryMask?.getImageData === 'function') {
              const imgData = categoryMask.getImageData()
              maskCtx.putImageData(imgData, 0, 0)
              drawSucceeded = true
            }
          } catch { /* fallthrough */ }
        }

        // Strategy 4: Try using categoryMask as raw typed array with width/height (synchronous)
        if (!drawSucceeded) {
          try {
            const maskWidth = categoryMask?.width ?? width
            const maskHeight = categoryMask?.height ?? height
            const rawData = categoryMask?.data ?? categoryMask
            if (
              (rawData instanceof Uint8Array ||
                rawData instanceof Uint8ClampedArray ||
                rawData instanceof Float32Array) &&
              rawData.length >= maskWidth * maskHeight
            ) {
              const imgData = maskCtx.createImageData(maskWidth, maskHeight)
              for (let i = 0; i < maskWidth * maskHeight; i++) {
                const val = rawData instanceof Float32Array
                  ? Math.round(rawData[i] * 255)
                  : rawData[i]
                imgData.data[i * 4] = val
                imgData.data[i * 4 + 1] = val
                imgData.data[i * 4 + 2] = val
                imgData.data[i * 4 + 3] = 255
              }
              maskCtx.putImageData(imgData, 0, 0)
              drawSucceeded = true
            }
          } catch { /* fallthrough */ }
        }

        // === ASYNC STRATEGIES (fallback — may fail if WebGL framebuffer is recycled) ===

        // Strategy 5: Use createImageBitmap on categoryMask.canvas
        if (!drawSucceeded && categoryMask?.canvas) {
          try {
            const bitmap = await createImageBitmap(categoryMask.canvas)
            maskCtx.drawImage(bitmap, 0, 0, width, height)
            bitmap.close()
            const testPixel = maskCtx.getImageData(0, 0, 1, 1).data
            if (testPixel[3] > 0 || testPixel[0] > 0 || testPixel[1] > 0 || testPixel[2] > 0) {
              drawSucceeded = true
            }
          } catch { /* fallthrough */ }
        }

        // Strategy 6: Use createImageBitmap on categoryMask directly
        if (!drawSucceeded) {
          try {
            const bitmap = await createImageBitmap(categoryMask)
            maskCtx.drawImage(bitmap, 0, 0, width, height)
            bitmap.close()
            const testPixel = maskCtx.getImageData(0, 0, 1, 1).data
            if (testPixel[3] > 0 || testPixel[0] > 0 || testPixel[1] > 0 || testPixel[2] > 0) {
              drawSucceeded = true
            }
          } catch { /* fallthrough */ }
        }

        if (!drawSucceeded) {
          console.warn('processMaskAsync: Could not extract data from categoryMask — all strategies failed')
          maskCanvasRef.current = null
          return null
        }

        const maskData = maskCtx.getImageData(0, 0, width, height)
        const pixels = maskData.data

        let maxVal = 0
        for (let i = 0; i < Math.min(pixels.length, 1600); i += 4) {
          if (pixels[i] > maxVal) maxVal = pixels[i]
        }

        const needsScaling = maxVal <= 1

        let personPixelCount = 0
        for (let i = 0; i < pixels.length; i += 4) {
          const category = needsScaling ? pixels[i] * 255 : pixels[i]
          // MediaPipe selfie segmentation category mask convention:
          //   category 0   = BACKGROUND
          //   non-zero     = PERSON (foreground)
          // Earlier this was inverted (category 0 treated as person), which painted
          // the background effect ONTO the subject — reported by the client as
          // "baliktad" (backwards). Fixed: non-zero = person.
          const isPerson = category !== 0
          if (isPerson) personPixelCount++
          pixels[i] = 255
          pixels[i + 1] = 255
          pixels[i + 2] = 255
          pixels[i + 3] = isPerson ? 255 : 0
        }

        if (personPixelCount === 0) {
          console.warn('processMaskAsync: No person pixels detected in mask — mask is invalid')
          maskCanvasRef.current = null
          return null
        }

        maskCtx.putImageData(maskData, 0, 0)
        return maskCanvas
      } catch (err) {
        console.warn('processMaskAsync: Unexpected error:', err)
        maskCanvasRef.current = null
        return null
      }
    },
    [ensureOffscreenCanvas]
  )

  // ── Draw background + full video (no masking) ──
  const drawBgPlusVideo = useCallback(
    (ctx: CanvasRenderingContext2D, video: HTMLVideoElement, width: number, height: number) => {
      ctx.clearRect(0, 0, width, height)
      drawBackground(ctx, width, height)
      ctx.save()
      ctx.globalAlpha = 1
      if (mirrorVideoRef.current) {
        ctx.translate(width, 0)
        ctx.scale(-1, 1)
      }
      ctx.drawImage(video, 0, 0, width, height)
      ctx.restore()
    },
    [drawBackground]
  )

  // ── Main render loop — ONLY runs when virtual BG is active ──
  const renderFrame = useCallback(() => {
    if (!cameraActiveRef.current || !isVirtualBgActiveRef.current) return

    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas) {
      animFrameRef.current = requestAnimationFrame(renderFrame)
      return
    }

    if (video.readyState < 2) {
      animFrameRef.current = requestAnimationFrame(renderFrame)
      return
    }

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const width = canvas.width
    const height = canvas.height

    if (!segmenterRef.current || !segmentationReady) {
      drawBgPlusVideo(ctx, video, width, height)
      animFrameRef.current = requestAnimationFrame(renderFrame)
      return
    }

    const now = performance.now()
    const maskCanvas: HTMLCanvasElement | null = maskCanvasRef.current

    if (now - lastSegmentTimeRef.current > 66) {
      try {
        const result = segmenterRef.current.segmentForVideo(video, now)
        lastSegmentTimeRef.current = now
        if (result && result.categoryMask) {
          // Fire-and-forget async processing — double-buffer pattern:
          // render loop reads from maskCanvasRef.current while async updates it
          processMaskAsync(result.categoryMask, width, height).then(mask => {
            if (mask) {
              maskCanvasRef.current = mask
              maskFailCountRef.current = 0
              if (segmentationMaskFailedRef.current) {
                segmentationMaskFailedRef.current = false
                setSegmentationMaskFailed(false)
              }
            } else {
              maskFailCountRef.current++
              if (maskFailCountRef.current > 10 && !segmentationMaskFailedRef.current) {
                segmentationMaskFailedRef.current = true
                setSegmentationMaskFailed(true)
              }
            }
          }).catch(() => {
            maskFailCountRef.current++
            if (maskFailCountRef.current > 10 && !segmentationMaskFailedRef.current) {
              segmentationMaskFailedRef.current = true
              setSegmentationMaskFailed(true)
            }
          })
        }
      } catch {
        maskFailCountRef.current++
        if (maskFailCountRef.current > 10 && !segmentationMaskFailedRef.current) {
          segmentationMaskFailedRef.current = true
          setSegmentationMaskFailed(true)
        }
      }
    }

    if (maskCanvas) {
      const personCanvas = ensureOffscreenCanvas(personCanvasRef)
      const personCtx = personCanvas.getContext('2d')
      if (personCtx) {
        personCtx.clearRect(0, 0, width, height)
        personCtx.drawImage(maskCanvas, 0, 0, width, height)

        personCtx.globalCompositeOperation = 'source-in'
        personCtx.save()
        if (mirrorVideoRef.current) {
          personCtx.translate(width, 0)
          personCtx.scale(-1, 1)
        }
        personCtx.drawImage(video, 0, 0, width, height)
        personCtx.restore()
        personCtx.globalCompositeOperation = 'source-over'

        ctx.clearRect(0, 0, width, height)
        drawBackground(ctx, width, height)
        ctx.drawImage(personCanvas, 0, 0, width, height)
      } else {
        drawBgPlusVideo(ctx, video, width, height)
      }
    } else {
      drawBgPlusVideo(ctx, video, width, height)
    }

    animFrameRef.current = requestAnimationFrame(renderFrame)
  }, [segmentationReady, drawBackground, drawBgPlusVideo, processMaskAsync, ensureOffscreenCanvas])

  // ── Start/stop render loop ──
  useEffect(() => {
    if (cameraActive && isVirtualBgActive) {
      let retryTimer: ReturnType<typeof setTimeout> | null = null

      const setCanvasSize = () => {
        const video = videoRef.current
        const canvas = canvasRef.current
        if (!video || !canvas) return false

        if (video.readyState >= 2 && video.videoWidth > 0) {
          canvas.width = video.videoWidth
          canvas.height = video.videoHeight
          canvasSizeRef.current = { w: video.videoWidth, h: video.videoHeight }
          maskCanvasRef.current = null
          personCanvasRef.current = null
          return true
        }

        canvas.width = DEFAULT_VIDEO_WIDTH
        canvas.height = DEFAULT_VIDEO_HEIGHT
        canvasSizeRef.current = { w: DEFAULT_VIDEO_WIDTH, h: DEFAULT_VIDEO_HEIGHT }
        maskCanvasRef.current = null
        personCanvasRef.current = null
        return true
      }

      const sizeSet = setCanvasSize()

      if (!sizeSet || (videoRef.current && videoRef.current.readyState < 2)) {
        retryTimer = setTimeout(() => {
          setCanvasSize()
          const video = videoRef.current
          if (video && video.readyState >= 2 && video.videoWidth > 0) {
            const canvas = canvasRef.current
            if (canvas) {
              canvas.width = video.videoWidth
              canvas.height = video.videoHeight
              canvasSizeRef.current = { w: video.videoWidth, h: video.videoHeight }
              maskCanvasRef.current = null
              personCanvasRef.current = null
            }
          }
        }, 500)
      }

      animFrameRef.current = requestAnimationFrame(renderFrame)

      return () => {
        if (retryTimer) clearTimeout(retryTimer)
        if (animFrameRef.current) {
          cancelAnimationFrame(animFrameRef.current)
          animFrameRef.current = 0
        }
      }
    }
    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current)
        animFrameRef.current = 0
      }
    }
  }, [cameraActive, isVirtualBgActive, renderFrame])

  // ── Start camera ──
  const startCamera = useCallback(async () => {
    setCameraError(null)

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera is not supported in this environment.')
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      })
      streamRef.current = stream
      setCameraActive(true)
    } catch (err) {
      let message = 'An unexpected error occurred while accessing the camera.'
      if (err instanceof DOMException) {
        switch (err.name) {
          case 'NotAllowedError':
            message = 'Camera access denied. Please allow camera permissions and try again.'
            break
          case 'NotFoundError':
            message = 'No camera found. Please connect a camera and try again.'
            break
          case 'NotReadableError':
            message = 'Camera is already in use by another application.'
            break
          case 'OverconstrainedError':
            message = 'Camera does not support the requested resolution.'
            break
          default:
            message = `Camera error: ${err.message}`
        }
      }
      setCameraError(message)
      setCameraActive(false)
    }
  }, [])

  // ── Attach stream to video when cameraActive ──
  useEffect(() => {
    if (!cameraActive) return

    const video = videoRef.current
    const stream = streamRef.current
    if (!video || !stream) return

    video.srcObject = stream
    video.play().catch(() => {
      video.muted = true
      video.play().catch(() => {
        setCameraError('Failed to start video playback. Please try again.')
        setCameraActive(false)
      })
    })
  }, [cameraActive])

  // ── Stop camera ──
  const stopCamera = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current)
      animFrameRef.current = 0
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    maskCanvasRef.current = null
    personCanvasRef.current = null
    maskFailCountRef.current = 0
    segmentationMaskFailedRef.current = false
    setSegmentationMaskFailed(false)
    setCameraActive(false)
    // NOTE: intentionally do NOT reset selectedBg here — preserve the user's
    // background choice across camera restarts.
  }, [])

  // ── Cleanup on unmount ──
  useEffect(() => {
    return () => {
      cameraActiveRef.current = false
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop())
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null
      }
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current)
      }
    }
  }, [])

  // ── Capture a single photo from video/canvas and return dataUrl ──
  const captureSinglePhoto = useCallback((): string | null => {
    const video = videoRef.current
    if (!video || !cameraActive) return null

    try {
      if (isVirtualBgActiveRef.current && canvasRef.current) {
        return canvasRef.current.toDataURL('image/png')
      } else {
        const tempCanvas = document.createElement('canvas')
        tempCanvas.width = video.videoWidth || DEFAULT_VIDEO_WIDTH
        tempCanvas.height = video.videoHeight || DEFAULT_VIDEO_HEIGHT
        const tempCtx = tempCanvas.getContext('2d')
        if (tempCtx) {
          if (mirrorVideo) {
            tempCtx.translate(tempCanvas.width, 0)
            tempCtx.scale(-1, 1)
          }
          tempCtx.drawImage(video, 0, 0, tempCanvas.width, tempCanvas.height)
          return tempCanvas.toDataURL('image/png')
        }
      }
    } catch {
      toast.error('Failed to capture photo')
    }
    return null
  }, [cameraActive, mirrorVideo])

  // ── Take photo (non-template mode) ──
  const capturePhoto = useCallback(() => {
    const dataUrl = captureSinglePhoto()
    if (!dataUrl) return

    setCapturing(true)
    const photo: CapturedPhoto = {
      id: `photo-${Date.now()}`,
      dataUrl,
      timestamp: Date.now(),
    }
    setCapturedPhotos((prev) => [photo, ...prev])
    toast.success('Photo captured!', { duration: 2000 })
    setTimeout(() => setCapturing(false), 400)
  }, [captureSinglePhoto])

  // ── Take photo for template mode (fills a slot) ──
  const captureTemplatePhoto = useCallback((): string | null => {
    const dataUrl = captureSinglePhoto()
    if (!dataUrl) return null

    setCapturing(true)
    setTemplatePhotos((prev) => [...prev, dataUrl])
    toast.success(`Photo ${templatePhotos.length + 1}/${photoPlaceholders.length} captured!`, { duration: 1500 })
    setTimeout(() => setCapturing(false), 400)
    return dataUrl
  }, [captureSinglePhoto, templatePhotos.length, photoPlaceholders.length])

  // ── Countdown + capture (manual mode) ──
  const startCapture = useCallback(() => {
    // Template mode
    if (selectedTemplate) {
      if (isAutoCapture) {
        startAutoCapture()
        return
      }
      // Manual template capture
      if (allSlotsFilled) {
        toast.info('All slots filled! Generating composite...')
        generateComposite()
        return
      }
      if (timerMode === 0) {
        captureTemplatePhoto()
        return
      }
      setCountdown(timerMode)
      let remaining = timerMode
      const interval = setInterval(() => {
        remaining -= 1
        if (remaining <= 0) {
          clearInterval(interval)
          setCountdown(null)
          captureTemplatePhoto()
        } else {
          setCountdown(remaining)
        }
      }, 1000)
      return
    }

    // Non-template mode
    if (timerMode === 0) {
      capturePhoto()
      return
    }

    setCountdown(timerMode)
    let remaining = timerMode
    const interval = setInterval(() => {
      remaining -= 1
      if (remaining <= 0) {
        clearInterval(interval)
        setCountdown(null)
        capturePhoto()
      } else {
        setCountdown(remaining)
      }
    }, 1000)
  }, [timerMode, capturePhoto, captureTemplatePhoto, selectedTemplate, isAutoCapture, allSlotsFilled])

  // ── Auto-capture mode ──
  const startAutoCapture = useCallback(() => {
    if (!selectedTemplate || !isAutoCapture) return
    // Only photo-type slots are captured (qr placeholders are filled at composite time)
    const placeholders = parsePlaceholders(selectedTemplate.placeholders).filter((p) => p.type !== 'qr')
    if (placeholders.length === 0) return

    // Reset template photos for fresh auto capture
    setTemplatePhotos([])
    setAutoCapturing(true)
    setAutoCaptureCancelled(false)
    setAutoCaptureStep(0)
    setAutoCaptureTotal(placeholders.length)

    const delay = selectedTemplate.captureDelay ?? 3

    const captureSequence = async () => {
      for (let i = 0; i < placeholders.length; i++) {
        if (autoCaptureCancelledRef.current) break

        setAutoCaptureStep(i + 1)

        // Show countdown (3 seconds)
        for (let c = 3; c > 0; c--) {
          if (autoCaptureCancelledRef.current) break
          setCountdown(c)
          await new Promise((r) => setTimeout(r, 1000))
        }
        setCountdown(null)

        if (autoCaptureCancelledRef.current) break

        // Capture
        const dataUrl = captureSinglePhoto()
        if (dataUrl) {
          setTemplatePhotos((prev) => [...prev, dataUrl])
          setCapturing(true)
          setTimeout(() => setCapturing(false), 400)
        }

        // Wait between captures (if not last)
        if (i < placeholders.length - 1 && !autoCaptureCancelledRef.current) {
          await new Promise((r) => setTimeout(r, delay * 1000))
        }
      }

      setAutoCapturing(false)
      if (!autoCaptureCancelledRef.current) {
        toast.success('Shoot Complete!', { duration: 3000 })
      }
    }

    captureSequence()
  }, [selectedTemplate, isAutoCapture, captureSinglePhoto])

  // ── Cancel auto-capture ──
  const cancelAutoCapture = useCallback(() => {
    setAutoCaptureCancelled(true)
    autoCaptureCancelledRef.current = true
    setAutoCapturing(false)
    setCountdown(null)
    toast.info('Auto-capture cancelled')
  }, [])

  // ── Create digital-copy share + embed QR on the strip ──
  // If the template defines a qr-type placeholder, the QR is drawn INSIDE that
  // placeholder (via buildComposite's qrDataUrl option); otherwise a QR footer
  // band is appended below the strip. Returns the final image (with QR) — or
  // the clean image if sharing fails, so print/email/download is never blocked.
  const createShareWithQr = useCallback(
    async (cleanDataUrl: string, photosOverride?: string[]): Promise<string> => {
      if (!selectedTemplate) return cleanDataUrl
      setCreatingShare(true)
      try {
        // 1. Compact JPEG version for the upload (digital copy)
        const jpeg = await toJpegDataUrl(cleanDataUrl, 0.92)

        // 2. Create the share record (server applies the admin-set expiration)
        const res = await fetch('/api/photo-shares', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ photoDataUrl: jpeg, sessionId: activeSession?.id }),
        })
        const json = await res.json()
        const payload = json?.data ?? json
        if (!res.ok || !payload?.token) {
          throw new Error(payload?.error || 'Share creation failed')
        }

        // 3. Build the guest URL + render it as a QR code
        const shareUrl = `${window.location.origin}/?scan=${payload.token}`
        const qrDataUrl = await QRCodeLib.toDataURL(shareUrl, {
          margin: 1,
          width: 480,
          errorCorrectionLevel: 'M',
          color: { dark: '#000000', light: '#ffffff' },
        })

        setShareInfo({ token: payload.token, shareUrl, expiresAt: payload.expiresAt ?? null })
        setShareQrDataUrl(qrDataUrl)

        // 4. Final image: QR inside the template's qr placeholder when one
        //    exists, else the legacy footer band below the strip.
        let finalImage: string
        if (hasQrPlaceholder) {
          finalImage = await buildComposite({
            stripUrl: selectedTemplate.stripImageUrl || selectedTemplate.frameUrl || null,
            overlayUrl: selectedTemplate.overlayUrl || null,
            placeholdersRaw: selectedTemplate.placeholders,
            photos: photosOverride ?? templatePhotos,
            qrDataUrl,
          })
        } else {
          finalImage = await appendQrFooter({ photoDataUrl: cleanDataUrl, qrDataUrl })
        }

        setCompositeImage(finalImage)

        // Best-effort: replace the stored digital copy with the FINAL image
        // (the one with the QR code baked in) so guests scanning the QR see
        // exactly what was printed — photostrip WITH the QR code.
        ;(async () => {
          try {
            const jpegFinal = await toJpegDataUrl(finalImage, 0.92)
            await fetch(`/api/photo-shares/${encodeURIComponent(payload.token)}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ photoDataUrl: jpegFinal }),
            })
          } catch {
            /* best effort — the clean copy remains if the update fails */
          }
        })()

        toast.success('QR code added — guests can scan to save their digital copy', { duration: 4000 })
        return finalImage
      } catch (err: any) {
        console.warn('[QR share] Failed, continuing without QR:', err)
        toast.warning(`QR digital copy unavailable: ${err?.message || 'share failed'}`, { duration: 5000 })
        return cleanDataUrl
      } finally {
        setCreatingShare(false)
      }
    },
    [selectedTemplate, activeSession?.id, hasQrPlaceholder, templatePhotos]
  )

  // ── Generate composite image ──
  const generateComposite = useCallback(() => {
    if (!selectedTemplate) return
    const placeholders = parsePlaceholders(selectedTemplate.placeholders)
    // Only photo-type placeholders consume captures — qr placeholders are
    // filled at composite time with the QR code, not with a photo.
    const photoSlots = placeholders.filter((p) => p.type !== 'qr')
    if (photoSlots.length === 0 || templatePhotos.length < photoSlots.length) {
      toast.error('Not all photo slots are filled yet')
      return
    }

    const runComposite = async () => {
      // Shared, pure-canvas implementation (see src/lib/composite.ts)
      const cleanDataUrl = await buildComposite({
        stripUrl: selectedTemplate.stripImageUrl || selectedTemplate.frameUrl || null,
        overlayUrl: selectedTemplate.overlayUrl || null,
        placeholdersRaw: selectedTemplate.placeholders,
        photos: templatePhotos,
      })

      // Show the result immediately
      setCompositeImage(cleanDataUrl)
      setShowComposite(true)

      // QR digital-copy flow (per-template toggle; default ON)
      if (selectedTemplate.qrCode !== false) {
        const finalImage = await createShareWithQr(cleanDataUrl)
        onCompositeReady(finalImage)
      } else {
        onCompositeReady(cleanDataUrl)
      }
    }

    runComposite().catch((err: unknown) => {
      console.error('[generateComposite] Error:', err)
      const msg = String((err as Error)?.message || '')
      if (msg.includes('CORS') || msg.toLowerCase().includes('taint')) {
        toast.error('Failed to export composite image. This may be a CORS issue with the template image.')
      } else {
        toast.error('Failed to generate composite image')
      }
    })
  }, [selectedTemplate, templatePhotos])

  // ── Called when composite is ready — auto-print/email ──
  const onCompositeReady = useCallback((dataUrl: string) => {
    if (!selectedTemplate) return

    // Auto-print
    if (selectedTemplate.printAuto) {
      handlePrint(dataUrl)
    }

    // Auto-email
    if (selectedTemplate.emailAuto) {
      if (guestEmail.trim()) {
        handleEmail(guestEmail.trim(), dataUrl)
      } else {
        setShowEmailInput(true)
      }
    }
  }, [selectedTemplate, guestEmail])

  // ── Check if all slots filled (auto-generate composite) ──
  // NOTE: skipped in guided mode (active session) — the guided stage machine
  // builds the composite itself after the capture sequence completes.
  useEffect(() => {
    if (!selectedTemplate || !allSlotsFilled || autoCapturing || guidedMode) return
    // Small delay to let state settle
    const timer = setTimeout(() => {
      generateComposite()
    }, 600)
    return () => clearTimeout(timer)
  }, [templatePhotos.length, allSlotsFilled, selectedTemplate, autoCapturing, generateComposite])

  // ── Boomerang recording ──
  // Records what the guest actually sees:
  //  - virtual BG active -> captureStream from the composite canvas (canvasRef),
  //    so the background + mirror flip are baked in;
  //  - otherwise -> a per-frame mirrored offscreen canvas stream (see
  //    createMirrorCanvasStream in src/lib/boomerang.ts), so the mirror flip is
  //    always baked in even though the raw stream is unmirrored.
  const startBoomerangRecording = useCallback(() => {
    setRecordingBoomerang(true)
    recordedChunksRef.current = []
    boomerangDiscardRef.current = false
    boomerangTokenRef.current += 1

    let mirrorLoop: { stream: MediaStream; stop: () => void } | null = null
    let sourceStream: MediaStream | null = null

    try {
      if (isVirtualBgActiveRef.current && canvasRef.current) {
        sourceStream = canvasRef.current.captureStream(30)
      } else if (videoRef.current && videoRef.current.readyState >= 2) {
        mirrorLoop = createMirrorCanvasStream(videoRef.current, {
          mirrored: mirrorVideoRef.current,
          fps: 30,
        })
        sourceStream = mirrorLoop?.stream ?? streamRef.current
      } else {
        sourceStream = streamRef.current
      }

      if (!sourceStream) throw new Error('No video source available')

      // MP4 first (Supabase rejects webm uploads); webm fallback for old browsers
      const recorderMime = pickRecorderMime()
      const mediaRecorder = new MediaRecorder(sourceStream, {
        mimeType: recorderMime,
      })

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          recordedChunksRef.current.push(e.data)
        }
      }

      mediaRecorder.onstop = () => {
        // Release the mirror draw loop + canvas capture track.
        try { mirrorLoop?.stop() } catch { /* ignore */ }

        const discard = boomerangDiscardRef.current
        boomerangDiscardRef.current = false
        const blob = new Blob(discard ? [] : recordedChunksRef.current, { type: recorderMime })

        if (discard || blob.size === 0) {
          setRecordingBoomerang(false)
          return
        }

        setBoomerangBlob(blob)
        const url = URL.createObjectURL(blob)
        setBoomerangUrl(url)
        setRecordingBoomerang(false)
        toast.success('Boomerang recorded!', { duration: 2000 })

        // Generate the reversed copy for ping-pong preview (best effort —
        // falls back to a plain forward loop if it fails).
        const recordingToken = boomerangTokenRef.current
        setBoomerangReversing(true)
        createReversedClipUrl(url)
          .then((reversed) => {
            if (boomerangDiscardRef.current || recordingToken !== boomerangTokenRef.current) {
              if (reversed) URL.revokeObjectURL(reversed.url)
              return
            }
            setBoomerangReversedUrl(reversed?.url ?? null)
          })
          .finally(() => setBoomerangReversing(false))
      }

      mediaRecorderRef.current = mediaRecorder
      mediaRecorder.start()

      // Stop after 3 seconds
      setTimeout(() => {
        if (mediaRecorder.state === 'recording') {
          mediaRecorder.stop()
        }
      }, 3000)
    } catch {
      try { mirrorLoop?.stop() } catch { /* ignore */ }
      toast.error('Failed to start boomerang recording')
      setRecordingBoomerang(false)
    }
  }, [])

  // ── Download photo ──
  const downloadPhoto = useCallback((photo: CapturedPhoto) => {
    const link = document.createElement('a')
    link.download = `photobooth-${new Date(photo.timestamp).toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`
    link.href = photo.dataUrl
    link.click()
    toast.success('Photo downloaded!')
  }, [])

  // ── Download composite ──
  const downloadComposite = useCallback(() => {
    if (!compositeImage) return
    const link = document.createElement('a')
    link.download = `photobooth-strip-${Date.now()}.png`
    link.href = compositeImage
    link.click()
    toast.success('Photo strip downloaded!')
  }, [compositeImage])

  // ── Delete photo ──
  const deletePhoto = useCallback((photoId: string) => {
    setCapturedPhotos((prev) => prev.filter((p) => p.id !== photoId))
    if (selectedPhoto?.id === photoId) setSelectedPhoto(null)
    toast.success('Photo deleted')
  }, [selectedPhoto])

  // ── Handle print ──
  // Sends the print job to /api/print (archives + audit-logs) and then opens
  // the browser print dialog via a hidden <iframe> (block-proof — no popups).
  // `options` is optional: when omitted, the remembered per-template prefs
  // (localStorage `umak-print-prefs-${templateId}`) or defaults are used.
  const handlePrint = useCallback(async (dataUrl?: string, options?: PrintOptions) => {
    const photoData = dataUrl ?? compositeImage
    if (!photoData) return

    const prefs = options ?? loadPrintPrefs(selectedTemplate?.id ?? null)
    // Remember the choice for this template so auto-print reuses it.
    if (selectedTemplate?.id) {
      savePrintPrefs(selectedTemplate.id, prefs)
    }

    setPrintingPhoto(true)
    try {
      const res = await fetch('/api/print', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          photoDataUrl: photoData,
          templateName: selectedTemplate?.name,
          templateId: selectedTemplate?.id,
          eventId: activeSession?.eventId ?? selectedEventId ?? undefined,
          copies: prefs.copies,
          sessionId: activeSession?.id,
        }),
      })
      const json = await res.json()
      if (json.success || json.data?.success) {
        toast.success('Print job sent!', { duration: 2000 })
        // Reliability tracking: PATCH the persisted PrintJob row through its
        // lifecycle (PRINTING → DONE/FAILED) so staff can audit print health.
        const printJobId: string | undefined = json?.data?.printJobId ?? json?.printJobId
        const patchPrintJob = (status: 'PRINTING' | 'DONE' | 'FAILED', error?: string) => {
          if (!printJobId) return Promise.resolve()
          return fetch(`/api/print/${printJobId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status, ...(error ? { error } : {}) }),
          }).catch(() => { /* status tracking is best-effort */ })
        }
        await patchPrintJob('PRINTING')
        // Open the print dialog with correctly sized @page CSS via a hidden iframe.
        try {
          await printViaHiddenIframe(buildPrintHtml(photoData, prefs))
          patchPrintJob('DONE')
        } catch (printErr) {
          console.warn('[handlePrint] Print dialog failed:', printErr)
          patchPrintJob('FAILED', printErr instanceof Error ? printErr.message : 'Print dialog failed')
          toast.error('Could not open the print dialog. The print job is still archived.')
        }
      } else {
        const errMsg = typeof json.error === 'string'
          ? json.error
          : (json.error?.message || json.error?.error || JSON.stringify(json.error) || 'Unknown error')
        toast.error('Print failed: ' + errMsg)
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Failed to send print job'
      toast.error('Print failed: ' + errMsg)
    } finally {
      setPrintingPhoto(false)
    }
  }, [compositeImage, selectedTemplate?.name, selectedTemplate?.id, activeSession?.id, selectedEventId])

  // ── Confirm print from the options panel (persists prefs, then prints) ──
  const confirmPrintOptions = useCallback(() => {
    const opts: PrintOptions = { media: printMedia, copies: printCopies }
    savePrintPrefs(selectedTemplate?.id ?? null, opts)
    setShowPrintOptions(false)
    handlePrint(undefined, opts)
  }, [printMedia, printCopies, selectedTemplate?.id, handlePrint])

  // ── Download boomerang — prefers the composited TEMPLATE version (the
  //    strip design with every slot's ping-pong clip playing inside it);
  //    falls back to the raw whole-session clip when rendering failed. ──
  const downloadBoomerang = useCallback(() => {
    const blob = boomerangStripBlob ?? boomerangBlob
    if (!blob) return
    const ext = blob.type.includes('mp4') ? '.mp4' : '.webm'
    downloadBlob(blob, makeBoomerangFilename(new Date(), ext))
    toast.success(boomerangStripBlob ? 'Template boomerang downloaded!' : 'Boomerang downloaded!')
  }, [boomerangStripBlob, boomerangBlob])

  // ── Handle email ──
  const handleEmail = useCallback(async (email: string, dataUrl?: string) => {
    const photoData = dataUrl ?? compositeImage
    if (!photoData || !email) return

    setSendingEmail(true)
    try {
      const res = await fetch('/api/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: email,
          subject: `Your UMak CSOA Photobooth Photo${selectedTemplate ? ` - ${selectedTemplate.name}` : ''}${activeSession?.guestName ? ` (${activeSession.guestName})` : ''}`,
          message: activeSession?.guestName
            ? `Hi ${activeSession.guestName}! Here is your photo from the UMak CSOA Photobooth. Enjoy your memory!`
            : 'Here is your photo from the UMak CSOA Photobooth! Enjoy your memory!',
          photoDataUrl: photoData,
          // Include the boomerang video link (renders as a "View your video"
          // button in the branded email) whenever it has been uploaded.
          videoUrl: boomerangShareUrl ?? undefined,
          templateName: selectedTemplate?.name,
          sessionId: activeSession?.id,
        }),
      })
      const json = await res.json()
      if (json.success || json.data?.success) {
        toast.success('Photo sent to email!', { duration: 3000 })
        setShowEmailInput(false)
      } else {
        const errMsg = typeof json.error === 'string'
          ? json.error
          : (json.error?.message || json.error?.error || JSON.stringify(json.error) || 'Unknown error')
        toast.error('Email failed: ' + errMsg)
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Failed to send email'
      toast.error('Email failed: ' + errMsg)
    } finally {
      setSendingEmail(false)
    }
  }, [compositeImage, selectedTemplate, activeSession?.id, boomerangShareUrl])

  // ── Copy digital-copy link ──
  const copyShareLink = useCallback(async () => {
    if (!shareInfo) return
    try {
      await navigator.clipboard.writeText(shareInfo.shareUrl)
      toast.success('Digital copy link copied!')
    } catch {
      toast.error('Could not copy the link')
    }
  }, [shareInfo])

  // ── Upload the composited TEMPLATE boomerang as a video share (idempotent) ──
  // Uploads once; afterwards the QR scan page + emails can reference it.
  // Prefers the composited template strip video (what the guest sees + downloads
  // on the kiosk) and falls back to the raw whole-session clip. The composited
  // render is small (~1-3 MB) so it fits within serverless body limits.
  // Declared BEFORE finishSession so the finish path can await it safely.
  const uploadBoomerangShare = useCallback(async (): Promise<string | null> => {
    if (boomerangShareUrl) return boomerangShareUrl
    // Give the preview/FINAL-stage build effect a beat to start the composited
    // render (it runs after the next paint — the email flow awaits us in the
    // same tick that enters FINAL, so the promise may not exist yet).
    const waitStart = performance.now() + 5000
    while (boomerangStripStateRef.current === 'idle' && performance.now() < waitStart) {
      await new Promise((r) => setTimeout(r, 100))
    }
    // Wait for the composited template render attempt (if one is in flight)
    let stripBlob = boomerangStripBlob
    if (!stripBlob && boomerangStripPromiseRef.current) {
      try { stripBlob = await boomerangStripPromiseRef.current } catch { stripBlob = null }
    }
    const blob = stripBlob ?? boomerangBlob
    if (!blob) return null
    setBoomerangUploading(true)
    try {
      const videoDataUrl = await blobToDataUrl(blob)
      const res = await fetch('/api/photo-shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaType: 'video', videoDataUrl, sessionId: activeSession?.id }),
      })
      const json = await res.json()
      const payload = json?.data ?? json
      if (!res.ok || !payload?.shareUrl) {
        throw new Error(payload?.error || 'Boomerang upload failed')
      }
      setBoomerangShareUrl(payload.shareUrl)
      return payload.shareUrl as string
    } catch (err: any) {
      toast.error(`Boomerang upload failed: ${err?.message || 'unknown error'}`, { duration: 5000 })
      return null
    } finally {
      setBoomerangUploading(false)
    }
  }, [boomerangBlob, boomerangStripBlob, boomerangShareUrl, activeSession?.id])

  // ── Finish Session: archive composite to gallery + mark session COMPLETED ──
  const finishSession = useCallback(async () => {
    setShowFinishConfirm(false)
    setFinishingSession(true)
    try {
      const eventId = activeSession?.eventId ?? selectedEventId
      const caption = `${activeSession?.guestName || 'Guest'} — ${selectedTemplate?.name || 'Photostrip'}`

      // 1. Archive the final composite to the event gallery (if one exists)
      if (compositeImage) {
        if (!eventId) {
          toast.error(
            'No event is linked to this session — the photo cannot be archived. Select an event or finish the session from the Sessions page.',
            { duration: 6000 }
          )
          setFinishingSession(false)
          return
        }
        // Compact JPEG keeps the upload payload small
        const jpeg = await toJpegDataUrl(compositeImage, 0.92)
        const res = await fetch('/api/gallery', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            photoDataUrl: jpeg,
            eventId,
            sessionId: activeSession?.id,
            caption,
          }),
        })
        const json = await res.json()
        const payload = json?.data ?? json
        if (!res.ok) {
          throw new Error(payload?.error || 'Failed to save photo to gallery')
        }
      }

      // 2. Mark the session COMPLETED (IN_PROGRESS -> COMPLETED is allowed)
      if (activeSession) {
        const res = await fetch(`/api/sessions/${activeSession.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'COMPLETED' }),
        })
        const json = await res.json()
        if (!res.ok) {
          throw new Error(json?.error || 'Failed to complete session')
        }
      }

      // 3. Success feedback
      toast.success(
        compositeImage ? 'Session completed — photo saved to gallery' : 'Session completed',
        { duration: 4000 }
      )

      // 4. Clear session/template from the store and return to the queue
      setActiveSession(null)
      setSelectedTemplateIdInStore(null)
      setSelectedTemplate(null)
      setTemplatePhotos([])
      setCompositeImage(null)
      setShowComposite(false)
      setShareInfo(null)
      setShareQrDataUrl(null)
      setShowPrintOptions(false)
      // Guided flow cleanup
      setGuidedStage(null)
      setGuidedPhotos([])
      guidedPhotosRef.current = []
      setRetakesUsed(0)
      setRetakeMode(null)
      setRetakeSelectedSlots([])
      setShowRetakeDialog(false)
      setTemplateTimeUp(false)
      setTemplateSelectRemaining(null)
      setStartCountdownRemaining(null)
      setActiveSlotIdx(null)
      setFrameCountdown(null)
      setBoomerangShareUrl(null)
      setBoomerangUploading(false)
      // Give the composited boomerang a last chance to reach the scan page:
      // when finishing straight from the PREVIEW the strip build may still be
      // in flight (or queued). Await it briefly, then best-effort upload.
      // Both are failure-tolerant — session completion is never blocked.
      try {
        if (
          boomerangStripStateRef.current === 'building' &&
          boomerangStripPromiseRef.current
        ) {
          await Promise.race([
            boomerangStripPromiseRef.current,
            new Promise((resolve) => setTimeout(resolve, 12000)),
          ])
        }
      } catch { /* never block finish on the boomerang */ }
      try {
        await uploadBoomerangShare()
      } catch { /* best-effort — local/dev without storage simply skips */ }
      // Discard the composited template boomerang + revoke its blob URL
      setBoomerangStripBlob(null)
      updateStripState('idle')
      boomerangStripPromiseRef.current = null
      // Reset the per-blob upload latch for the next guest
      boomerangUploadFailedKeyRef.current = null
      if (boomerangStripUrl) {
        URL.revokeObjectURL(boomerangStripUrl)
        setBoomerangStripUrl(null)
      }
      // Discard any in-flight boomerang recording + revoke blob URLs
      boomerangDiscardRef.current = true
      if (mediaRecorderRef.current?.state === 'recording') {
        try { mediaRecorderRef.current.stop() } catch { /* ignore */ }
      }
      mediaRecorderRef.current = null
      if (boomerangReversedUrl) {
        URL.revokeObjectURL(boomerangReversedUrl)
        setBoomerangReversedUrl(null)
      }
      setCurrentPage('queue')
    } catch (err: any) {
      console.error('[finishSession] Error:', err)
      toast.error(`Failed to finish session: ${err?.message || 'unknown error'}`, { duration: 6000 })
    } finally {
      setFinishingSession(false)
    }
  }, [
    compositeImage,
    activeSession,
    selectedEventId,
    selectedTemplate?.name,
    boomerangReversedUrl,
    boomerangStripUrl,
    updateStripState,
    setActiveSession,
    setSelectedTemplateIdInStore,
    setCurrentPage,
    uploadBoomerangShare,
  ])

  // Show Finish Session when a session is active; in free mode only when a
  // composite exists AND an event is selected (otherwise archiving is impossible).
  const showFinishSession = !!activeSession || (!!compositeImage && !!selectedEventId)

  // ── Retake ──
  const retakePhotos = useCallback(() => {
    setTemplatePhotos([])
    setCompositeImage(null)
    setShowComposite(false)
    setShareInfo(null)
    setShareQrDataUrl(null)
    setCreatingShare(false)
    setShowPrintOptions(false)
    setBoomerangBlob(null)
    if (boomerangUrl) {
      URL.revokeObjectURL(boomerangUrl)
      setBoomerangUrl(null)
    }
    setBoomerangStripBlob(null)
    updateStripState('idle')
    boomerangStripPromiseRef.current = null
    if (boomerangStripUrl) {
      URL.revokeObjectURL(boomerangStripUrl)
      setBoomerangStripUrl(null)
    }
    // Cancel an in-flight boomerang recording so it can't resurrect after retake
    boomerangDiscardRef.current = true
    if (mediaRecorderRef.current?.state === 'recording') {
      try { mediaRecorderRef.current.stop() } catch { /* ignore */ }
    }
    mediaRecorderRef.current = null
    if (boomerangReversedUrl) {
      URL.revokeObjectURL(boomerangReversedUrl)
      setBoomerangReversedUrl(null)
    }
    setAutoCapturing(false)
    setAutoCaptureCancelled(false)
    autoCaptureCancelledRef.current = false
  }, [boomerangUrl, boomerangReversedUrl, boomerangStripUrl, updateStripState])

  // ── Select template ──
  const selectTemplate = useCallback((template: TemplateData | null) => {
    setSelectedTemplate(template)
    setTemplatePhotos([])
    setCompositeImage(null)
    setShowComposite(false)
    setShareInfo(null)
    setShareQrDataUrl(null)
    setCreatingShare(false)
    setShowPrintOptions(false)
    setBoomerangBlob(null)
    if (boomerangUrl) {
      URL.revokeObjectURL(boomerangUrl)
      setBoomerangUrl(null)
    }
    setBoomerangStripBlob(null)
    updateStripState('idle')
    boomerangStripPromiseRef.current = null
    if (boomerangStripUrl) {
      URL.revokeObjectURL(boomerangStripUrl)
      setBoomerangStripUrl(null)
    }
    boomerangDiscardRef.current = true
    if (mediaRecorderRef.current?.state === 'recording') {
      try { mediaRecorderRef.current.stop() } catch { /* ignore */ }
    }
    mediaRecorderRef.current = null
    if (boomerangReversedUrl) {
      URL.revokeObjectURL(boomerangReversedUrl)
      setBoomerangReversedUrl(null)
    }
  }, [boomerangUrl, boomerangReversedUrl, boomerangStripUrl, updateStripState])

  // ── Ping-pong boomerang playback ──
  // Once both clips exist (forward WebM + reversed WebM), alternate them:
  // forward plays, then the reversed copy plays, looping forever. When the
  // reversed clip is unavailable the forward <video> simply loops on its own.
  // Runs on the legacy composite dialog AND the guided FINAL stage.
  useEffect(() => {
    if (!showComposite && guidedStage !== 'FINAL') return
    if (!boomerangUrl || !boomerangReversedUrl) return
    const videoA = pingPongVideoARef.current
    const videoB = pingPongVideoBRef.current
    if (!videoA || !videoB) return
    const destroy = createPingPongPlayer(videoA, videoB)
    return destroy
  }, [showComposite, guidedStage, boomerangUrl, boomerangReversedUrl])

  // ── FINAL-stage slot sync ("sabay-sabay" boomerangs) ──
  // Every template slot's boomerang is registered here, then the controller
  // starts ALL slots together and re-aligns them on every shared cycle
  // boundary (one full forward+reverse of the longest clip), so the whole
  // strip plays in sync instead of each slot drifting on its own clock.
  const finalSlotVideosRef = useRef<Map<number, { a: HTMLVideoElement; b: HTMLVideoElement | null }>>(new Map())
  const [finalSlotsRegistered, setFinalSlotsRegistered] = useState(0)

  const registerFinalSlotVideo = useCallback(
    (idx: number, a: HTMLVideoElement | null, b: HTMLVideoElement | null) => {
      if (!a) {
        // Only bump the counter when something actually changed — identical
        // re-registrations must not re-render the parent (React #185 guard).
        if (finalSlotVideosRef.current.has(idx)) {
          finalSlotVideosRef.current.delete(idx)
          setFinalSlotsRegistered((n) => n + 1)
        }
      } else {
        const prev = finalSlotVideosRef.current.get(idx)
        if (prev && prev.a === a && prev.b === b) return // no-op re-registration
        finalSlotVideosRef.current.set(idx, { a, b })
        setFinalSlotsRegistered((n) => n + 1)
      }
    },
    []
  )

  useEffect(() => {
    if (guidedStage !== 'FINAL') return
    const entries = Array.from(finalSlotVideosRef.current.entries()).filter(
      ([i]) => !!frameBoomerangs[i]
    )
    if (entries.length === 0) return
    let destroyed = false
    let resetInterval: ReturnType<typeof setInterval> | null = null

    const start = async () => {
      // Wait until every forward clip reports its duration (max ~4 s)
      const deadline = performance.now() + 4000
      while (performance.now() < deadline) {
        const allReady = entries.every(
          ([, { a }]) => Number.isFinite(a.duration) && a.duration > 0.05
        )
        if (allReady) break
        await new Promise((r) => setTimeout(r, 100))
      }
      if (destroyed) return
      const durations = entries.map(([, { a }]) =>
        Number.isFinite(a.duration) && a.duration > 0.05 ? a.duration : 3
      )
      const cycleMs = 2 * Math.max(...durations) * 1000

      const resetAll = () => {
        for (const [, { a, b }] of entries) {
          try {
            a.pause()
            if (b) {
              b.pause()
              b.currentTime = 0
              b.style.display = 'none'
              a.style.display = 'block'
              a.loop = false
            } else {
              a.loop = true
            }
            a.currentTime = 0
            const p = a.play()
            if (p) p.catch(() => {})
          } catch {
            /* ignore */
          }
        }
      }

      // Kick every slot off at the same instant…
      resetAll()
      // …and re-align on every shared cycle boundary so they stay in sync.
      resetInterval = setInterval(resetAll, cycleMs)
    }
    start()
    return () => {
      destroyed = true
      if (resetInterval) clearInterval(resetInterval)
    }
  }, [guidedStage, finalSlotsRegistered, frameBoomerangs])

  // ── Custom background upload ──
  const handleCustomBgUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (!file.type.startsWith('image/')) {
      toast.error('Please upload an image file')
      return
    }

    if (file.size > 10 * 1024 * 1024) {
      toast.error('Image must be less than 10MB')
      return
    }

    const reader = new FileReader()
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string
      const newBg: BackgroundOption = {
        id: `custom-${Date.now()}`,
        type: 'custom',
        label: file.name.replace(/\.[^/.]+$/, '').slice(0, 12),
        value: dataUrl,
        preview: 'bg-stone-500',
      }
      setCustomBackgrounds((prev) => [...prev, newBg])
      setSelectedBg(newBg.id)
      toast.success(`Background "${newBg.label}" added`)
    }
    reader.readAsDataURL(file)

    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }, [])

  // ── Remove custom background ──
  const removeCustomBg = useCallback(
    (bgId: string) => {
      setCustomBackgrounds((prev) => prev.filter((b) => b.id !== bgId))
      if (selectedBg === bgId) setSelectedBg('none')
    },
    [selectedBg]
  )

  // ── Fullscreen toggle ──
  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {})
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {})
    }
  }, [])

  // ── Timer mode cycle ──
  const cycleTimer = useCallback(() => {
    const modes: (0 | 3 | 5 | 10)[] = [0, 3, 5, 10]
    const currentIdx = modes.indexOf(timerMode)
    setTimerMode(modes[(currentIdx + 1) % modes.length])
  }, [timerMode])

  /* ================================================================== */
  /*  GUIDED FLOW (queue / Go-Live session mode) — stage machine        */
  /*  TEMPLATE_SELECT → AWAITING_CONFIRM → START_COUNTDOWN →            */
  /*  CAPTURING → PREVIEW → FINAL                                       */
  /* ================================================================== */

  const retakeLimit = selectedTemplate?.retakeLimit ?? liveFlowSettings.maxRetakes
  const canRetakeNow = retakesUsed < retakeLimit
  const stripUrl = selectedTemplate?.stripImageUrl || selectedTemplate?.frameUrl || null
  const activeSlotPh = activeSlotIdx !== null ? photoPlaceholders[activeSlotIdx] ?? null : null

  // ── Fetch live-flow settings once per session (fail-soft to defaults) ──
  useEffect(() => {
    if (!activeSession) return
    let cancelled = false
    fetch('/api/settings/live-flow')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json?.data) return
        const d = json.data
        setLiveFlowSettings({
          countdown: typeof d.countdown === 'number' ? d.countdown : DEFAULT_LIVE_FLOW_SETTINGS.countdown,
          templateTimeout: typeof d.templateTimeout === 'number' ? d.templateTimeout : DEFAULT_LIVE_FLOW_SETTINGS.templateTimeout,
          maxRetakes: typeof d.maxRetakes === 'number' ? d.maxRetakes : DEFAULT_LIVE_FLOW_SETTINGS.maxRetakes,
        })
      })
      .catch(() => { /* fail-soft: keep defaults */ })
    return () => { cancelled = true }
  }, [activeSession?.id])

  // ── Resolve the event name for the guided header ──
  useEffect(() => {
    if (!activeSession?.eventId) {
      setEventName(null)
      return
    }
    let cancelled = false
    fetch(`/api/events/${activeSession.eventId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (!cancelled) setEventName(json?.data?.name ?? null) })
      .catch(() => { if (!cancelled) setEventName(null) })
    return () => { cancelled = true }
  }, [activeSession?.eventId])

  // ── Guided mode: start the camera automatically when the session goes live ──
  useEffect(() => {
    if (guidedMode && !cameraActive && !cameraError) startCamera()
  }, [guidedMode, cameraActive, cameraError, startCamera])

  // ── Init the guided stage machine when a session goes live ──
  useEffect(() => {
    if (guidedMode && guidedStage === null) {
      guidedTemplateSelectAutoRef.current = true
      setGuidedStage('TEMPLATE_SELECT')
      setTemplateTimeUp(false)
      setTemplateSelectRemaining(liveFlowSettings.templateTimeout > 0 ? liveFlowSettings.templateTimeout : null)
    }
    if (!guidedMode && guidedStage !== null) {
      setGuidedStage(null)
    }
     
  }, [guidedMode, guidedStage])

  // ── Start the template idle timer once settings arrive (if not started) ──
  useEffect(() => {
    if (
      guidedStage === 'TEMPLATE_SELECT' &&
      !templateTimeUp &&
      templateSelectRemaining === null &&
      liveFlowSettings.templateTimeout > 0
    ) {
      setTemplateSelectRemaining(liveFlowSettings.templateTimeout)
    }
  }, [guidedStage, templateTimeUp, templateSelectRemaining, liveFlowSettings.templateTimeout])

  // ── Template select idle countdown tick ──
  useEffect(() => {
    if (guidedStage !== 'TEMPLATE_SELECT' || templateTimeUp) return
    if (templateSelectRemaining === null) return
    if (templateSelectRemaining <= 0) {
      setTemplateTimeUp(true)
      return
    }
    const t = setTimeout(() => {
      setTemplateSelectRemaining((r) => (r === null ? null : r - 1))
    }, 1000)
    return () => clearTimeout(t)
  }, [guidedStage, templateTimeUp, templateSelectRemaining])

  // ── A template pre-selected from the Templates page auto-advances ──
  useEffect(() => {
    if (!guidedMode || guidedStage !== 'TEMPLATE_SELECT' || !selectedTemplate) return
    if (!guidedTemplateSelectAutoRef.current) return
    guidedTemplateSelectAutoRef.current = false
    const n = parsePlaceholders(selectedTemplate.placeholders).filter((p) => p.type !== 'qr').length
    if (guidedPhotosRef.current.length !== n) {
      guidedPhotosRef.current = new Array(n).fill(null)
      setGuidedPhotos([...guidedPhotosRef.current])
    }
    setGuidedStage('AWAITING_CONFIRM')
     
  }, [guidedMode, guidedStage, selectedTemplate])

  // ── Load the strip image natural dimensions (aspect-correct display) ──
  useEffect(() => {
    if (!stripUrl) {
      const layout = (selectedTemplate?.layout ?? '').toLowerCase()
      if (layout.includes('4x6') || layout.includes('6x4')) {
        setStripImgDims({ w: 1800, h: 1200 })
      } else {
        setStripImgDims({ w: 600, h: 1800 })
      }
      return
    }
    let cancelled = false
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (cancelled) return
      setStripImgDims({ w: img.naturalWidth || 600, h: img.naturalHeight || 1800 })
    }
    img.onerror = () => {
      if (cancelled) return
      setStripImgDims({ w: 600, h: 1800 })
    }
    img.src = stripUrl
    return () => { cancelled = true }
  }, [stripUrl, selectedTemplate?.layout])

  // ── Letterbox the strip display rect inside the stage area ──
  useEffect(() => {
    const el = stripStageAreaRef.current
    if (!el) {
      setStripBox(null)
      return
    }
    const update = () => {
      const cw = el.clientWidth
      const ch = el.clientHeight
      if (cw <= 0 || ch <= 0) return
      const aspect = stripImgDims.w / Math.max(1, stripImgDims.h)
      let w = ch * aspect
      let h = ch
      if (w > cw) {
        w = cw
        h = cw / aspect
      }
      setStripBox({ w: Math.max(40, Math.floor(w)), h: Math.max(40, Math.floor(h)) })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [guidedStage, stripImgDims])

  // ── Letterbox the FINAL-stage boomerang strip inside its column ──
  useEffect(() => {
    const el = finalBoomerangStageRef.current
    if (!el) {
      setFinalStripBox(null)
      return
    }
    const update = () => {
      const cw = el.clientWidth
      const ch = el.clientHeight
      if (cw <= 0 || ch <= 0) return
      const aspect = stripImgDims.w / Math.max(1, stripImgDims.h)
      let w = ch * aspect
      let h = ch
      if (w > cw) {
        w = cw
        h = cw / aspect
      }
      setFinalStripBox({ w: Math.max(40, Math.floor(w)), h: Math.max(40, Math.floor(h)) })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [guidedStage, stripImgDims])

  // ── Pixel dimensions for the live slot canvas (matches the slot aspect) ──
  const slotCanvasPixelSize = useMemo(() => {
    if (!activeSlotPh) return { w: 320, h: 240 }
    const aspectWH =
      (stripImgDims.w * (activeSlotPh.width / 100)) /
      Math.max(1, stripImgDims.h * (activeSlotPh.height / 100))
    const w = 480
    const h = Math.min(1280, Math.max(2, Math.round(w / Math.max(0.05, aspectWH))))
    return { w, h }
  }, [activeSlotPh, stripImgDims])

  // ── Draw the composed live camera feed into a target canvas ──
  // (the small in-slot preview AND the big right-panel live feed)
  const drawLiveInto = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const cw = canvas.width
    const ch = canvas.height
    ctx.clearRect(0, 0, cw, ch)
    if (isVirtualBgActiveRef.current && canvasRef.current && cameraActiveRef.current) {
      // Virtual background active — the composite canvas already has the
      // background + mirror flip baked in.
      drawCover(ctx, canvasRef.current, canvasRef.current.width, canvasRef.current.height, cw, ch, false)
    } else if (videoRef.current && videoRef.current.readyState >= 2 && cameraActiveRef.current) {
      drawCover(
        ctx,
        videoRef.current,
        videoRef.current.videoWidth || DEFAULT_VIDEO_WIDTH,
        videoRef.current.videoHeight || DEFAULT_VIDEO_HEIGHT,
        cw,
        ch,
        mirrorVideoRef.current
      )
    } else {
      ctx.fillStyle = '#0c0a09'
      ctx.fillRect(0, 0, cw, ch)
    }
  }, [])

  const drawSlotLive = useCallback(() => {
    drawLiveInto(slotCanvasRef.current)
    drawLiveInto(liveFeedCanvasRef.current)
  }, [drawLiveInto])

  // ── Slot live-feed render loop (CAPTURING + START_COUNTDOWN only) ──
  useEffect(() => {
    if (guidedStage !== 'CAPTURING' && guidedStage !== 'START_COUNTDOWN') return
    const loop = () => {
      drawSlotLive()
      slotAnimRef.current = requestAnimationFrame(loop)
    }
    slotAnimRef.current = requestAnimationFrame(loop)
    return () => {
      if (slotAnimRef.current) {
        cancelAnimationFrame(slotAnimRef.current)
        slotAnimRef.current = 0
      }
    }
  }, [guidedStage, drawSlotLive])

  // ── Guided boomerang recording (whole capture stage, hard cap 10s) ──
  const stopGuidedBoomerangRecording = useCallback(() => {
    if (guidedBoomerangStopTimerRef.current) {
      clearTimeout(guidedBoomerangStopTimerRef.current)
      guidedBoomerangStopTimerRef.current = null
    }
    const rec = mediaRecorderRef.current
    if (rec && rec.state === 'recording') {
      try { rec.stop() } catch { /* ignore */ }
    }
  }, [])

  const startGuidedBoomerangRecording = useCallback(() => {
    // Guided flow ALWAYS records a boomerang — the final screen shows the
    // boomerang version alongside the static one and emails/downloads it
    // (user requirement). The includeGif template flag only gates the
    // legacy free-mode record button, not this guided pipeline.
    if (!selectedTemplate) return
    setRecordingBoomerang(true)
    recordedChunksRef.current = []
    boomerangDiscardRef.current = false
    boomerangTokenRef.current += 1

    let mirrorLoop: { stream: MediaStream; stop: () => void } | null = null
    let sourceStream: MediaStream | null = null

    try {
      // Prefer the composed canvas stream (background + mirror baked in);
      // otherwise use the offscreen mirrored canvas so the flip is recorded.
      if (isVirtualBgActiveRef.current && canvasRef.current) {
        sourceStream = canvasRef.current.captureStream(30)
      } else if (videoRef.current && videoRef.current.readyState >= 2) {
        mirrorLoop = createMirrorCanvasStream(videoRef.current, {
          mirrored: mirrorVideoRef.current,
          fps: 30,
        })
        sourceStream = mirrorLoop?.stream ?? streamRef.current
      } else {
        sourceStream = streamRef.current
      }
      if (!sourceStream) throw new Error('No video source available')

      // MP4 first (Supabase rejects webm uploads); webm fallback for old browsers
      const guidedRecorderMime = pickRecorderMime()
      const mediaRecorder = new MediaRecorder(sourceStream, {
        mimeType: guidedRecorderMime,
      })
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data)
      }
      mediaRecorder.onstop = () => {
        try { mirrorLoop?.stop() } catch { /* ignore */ }
        const discard = boomerangDiscardRef.current
        boomerangDiscardRef.current = false
        const blob = new Blob(discard ? [] : recordedChunksRef.current, { type: guidedRecorderMime })
        if (discard || blob.size === 0) {
          setRecordingBoomerang(false)
          return
        }
        setBoomerangBlob(blob)
        const url = URL.createObjectURL(blob)
        setBoomerangUrl(url)
        setRecordingBoomerang(false)
        // Ping-pong reversed copy (best effort — falls back to forward loop).
        // Reduced width/fps so the reversal of a ~10s clip finishes quickly.
        const recordingToken = boomerangTokenRef.current
        setBoomerangReversing(true)
        createReversedClipUrl(url, { maxWidth: 360, fps: 16 })
          .then((reversed) => {
            if (boomerangDiscardRef.current || recordingToken !== boomerangTokenRef.current) {
              if (reversed) URL.revokeObjectURL(reversed.url)
              return
            }
            setBoomerangReversedUrl(reversed?.url ?? null)
          })
          .finally(() => setBoomerangReversing(false))
      }
      mediaRecorderRef.current = mediaRecorder
      mediaRecorder.start()
      // Hard cap the recording at 10 seconds (matches the delivered boomerang
      // duration — the composited template video is pinned to ~10s too).
      guidedBoomerangStopTimerRef.current = setTimeout(() => {
        guidedBoomerangStopTimerRef.current = null
        const rec = mediaRecorderRef.current
        if (rec && rec.state === 'recording') {
          try { rec.stop() } catch { /* ignore */ }
        }
      }, 10000)
    } catch {
      try { mirrorLoop?.stop() } catch { /* ignore */ }
      setRecordingBoomerang(false)
    }
  }, [selectedTemplate])

  // ── Write a captured frame into a guided slot (and sync templatePhotos) ──
  const setSlotPhoto = useCallback((idx: number, dataUrl: string) => {
    const next = [...guidedPhotosRef.current]
    while (next.length <= idx) next.push(null)
    next[idx] = dataUrl
    guidedPhotosRef.current = next
    setGuidedPhotos(next)
    setTemplatePhotos(next.filter((p): p is string => !!p))
  }, [])

  // ── Manual capture: the capture button resolves the waiting sequence ──
  const pressGuidedCapture = useCallback(() => {
    const resolve = manualCaptureResolveRef.current
    manualCaptureResolveRef.current = null
    resolve?.()
  }, [])

  // ── Cancel the guided capture sequence (back to AWAITING_CONFIRM) ──
  const cancelGuidedCapture = useCallback(() => {
    guidedCaptureCancelledRef.current = true
    pressGuidedCapture()
    stopGuidedBoomerangRecording()
    // Stop the in-flight per-frame clip recorder (its blob is discarded)
    try { activeFrameClipRecorderRef.current?.stop() } catch { /* ignore */ }
    activeFrameClipRecorderRef.current = null
    setFrameCountdown(null)
    setActiveSlotIdx(null)
    guidedCaptureStartedRef.current = false
    setGuidedStage('AWAITING_CONFIRM')
    toast.info('Capture cancelled')
  }, [pressGuidedCapture, stopGuidedBoomerangRecording])

  // ── Build the composite for the guided flow (legacy auto-email skipped —
  //    the guided FINAL stage uses emailStatic/emailBoomerang instead) ──
  const generateGuidedComposite = useCallback(async () => {
    if (!selectedTemplate) return
    // Wait for any in-flight photo "fall" animation to land so every slot
    // is actually filled before building the composite (bounded wait).
    const deadline = Date.now() + 3000
    while (flyPendingRef.current && Date.now() < deadline) {
      await sleepMs(100)
    }
    const photos = guidedPhotosRef.current.filter((p): p is string => !!p)
    try {
      const cleanDataUrl = await buildComposite({
        stripUrl: selectedTemplate.stripImageUrl || selectedTemplate.frameUrl || null,
        overlayUrl: selectedTemplate.overlayUrl || null,
        placeholdersRaw: selectedTemplate.placeholders,
        photos,
      })
      let finalImage = cleanDataUrl
      if (selectedTemplate.qrCode !== false) {
        finalImage = await createShareWithQr(cleanDataUrl, photos)
      }
      setCompositeImage(finalImage)
      if (selectedTemplate.printAuto) {
        handlePrint(finalImage)
      }
    } catch (err: unknown) {
      console.error('[generateGuidedComposite] Error:', err)
      const msg = String((err as Error)?.message || '')
      if (msg.includes('CORS') || msg.toLowerCase().includes('taint')) {
        toast.error('Failed to build the photo strip (CORS issue with the template image).')
      } else {
        toast.error('Failed to build the photo strip')
      }
    } finally {
      guidedCaptureStartedRef.current = false
      setGuidedStage('PREVIEW')
    }
  }, [selectedTemplate, createShareWithQr, handlePrint])

  // ── Per-frame boomerang clip recorder ─────────────────────────────────
  // Records a short clip around a single frame's countdown + capture so the
  // FINAL screen can play a ping-pong video INSIDE each template slot.
  // Uses its own MediaRecorder + chunks (independent from the whole-session
  // boomerang recorder that shares mediaRecorderRef/recordedChunksRef).
  const startFrameClipRecorder = useCallback((): { stop: () => Promise<Blob | null> } => {
    let mirrorLoop: { stream: MediaStream; stop: () => void } | null = null
    let sourceStream: MediaStream | null = null
    try {
      if (isVirtualBgActiveRef.current && canvasRef.current) {
        // Virtual background active — the composite canvas already has the
        // background + mirror flip baked in.
        sourceStream = canvasRef.current.captureStream(30)
      } else if (videoRef.current && videoRef.current.readyState >= 2) {
        mirrorLoop = createMirrorCanvasStream(videoRef.current, {
          mirrored: mirrorVideoRef.current,
          fps: 30,
        })
        sourceStream = mirrorLoop?.stream ?? null
      }
      if (!sourceStream) {
        return { stop: async () => null }
      }

      // Per-frame clips: MP4 first (Supabase rejects webm uploads)
      const frameRecorderMime = pickRecorderMime()
      const recorder = new MediaRecorder(sourceStream, { mimeType: frameRecorderMime })
      const chunks: Blob[] = []
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data)
      }
      recorder.start(500) // timeslice keeps chunks flowing on long frames
      // Safety cap: a single frame clip never exceeds ~10s (long manual waits)
      const safetyStop = setTimeout(() => {
        try { if (recorder.state === 'recording') recorder.stop() } catch { /* ignore */ }
      }, 10000)

      return {
        stop: () =>
          new Promise<Blob | null>((resolve) => {
            const finish = () => {
              clearTimeout(safetyStop)
              try { mirrorLoop?.stop() } catch { /* ignore */ }
              const blob = new Blob(chunks, { type: frameRecorderMime })
              resolve(blob.size > 0 ? blob : null)
            }
            if (recorder.state === 'inactive') {
              finish()
              return
            }
            recorder.onstop = finish
            try { recorder.stop() } catch { finish() }
          }),
      }
    } catch {
      try { mirrorLoop?.stop() } catch { /* ignore */ }
      return { stop: async () => null }
    }
  }, [])

  // ── Store a finished per-frame clip (best-effort reversed copy) ──
  const storeFrameClip = useCallback((idx: number, blob: Blob) => {
    const url = URL.createObjectURL(blob)
    const entry: { url: string; reversedUrl: string | null } = { url, reversedUrl: null }
    frameClipUrlsRef.current[idx] = entry
    setFrameBoomerangs({ ...frameClipUrlsRef.current })
    // Ping-pong reversed copy (best effort — the slot falls back to forward loop)
    createReversedClipUrl(url, { maxWidth: 360, fps: 16 })
      .then((reversed) => {
        entry.reversedUrl = reversed?.url ?? null
        setFrameBoomerangs({ ...frameClipUrlsRef.current })
      })
      .catch(() => {
        /* keep the forward loop */
      })
  }, [])

  // ── Drop per-frame clips for the given slots (used on retakes) ──
  const clearFrameClipsFor = useCallback((slots: number[]) => {
    for (const idx of slots) {
      const old = frameClipUrlsRef.current[idx]
      if (old) {
        try { URL.revokeObjectURL(old.url) } catch { /* ignore */ }
        if (old.reversedUrl) {
          try { URL.revokeObjectURL(old.reversedUrl) } catch { /* ignore */ }
        }
        delete frameClipUrlsRef.current[idx]
      }
    }
    setFrameBoomerangs({ ...frameClipUrlsRef.current })
  }, [])

  // ── Flying-photo animation: the captured photo "falls" from the big live ──
  //    feed on the right into its template placeholder on the left. Falls back ──
  //    to the instant swap when geometry is unavailable. ──
  const animatePhotoIntoSlot = useCallback(
    (idx: number, dataUrl: string) => {
      const fromEl = liveFeedAreaRef.current
      const slotEl = stripStageAreaRef.current?.querySelector<HTMLElement>(`[data-slot="${idx}"]`)
      if (!fromEl || !slotEl || typeof window === 'undefined') {
        setSlotPhoto(idx, dataUrl)
        setSlotFlash(true)
        setTimeout(() => setSlotFlash(false), 350)
        return
      }
      const from = fromEl.getBoundingClientRect()
      const to = slotEl.getBoundingClientRect()
      if (from.width < 2 || to.width < 2) {
        setSlotPhoto(idx, dataUrl)
        setSlotFlash(true)
        setTimeout(() => setSlotFlash(false), 350)
        return
      }
      setFlyLanded(false)
      setFlyPhoto({
        src: dataUrl,
        from: { left: from.left, top: from.top, width: from.width, height: from.height },
        to: { left: to.left, top: to.top, width: to.width, height: to.height },
      })
      flyPendingRef.current = true
      // Trigger the transition on the next paint
      setTimeout(() => setFlyLanded(true), 40)
      // Land: fill the slot for real + flash + clear the flying overlay
      setTimeout(() => {
        setSlotPhoto(idx, dataUrl)
        setSlotFlash(true)
        setTimeout(() => setSlotFlash(false), 350)
        setFlyPhoto(null)
        setFlyLanded(false)
        flyPendingRef.current = false
      }, 820)
    },
    [setSlotPhoto]
  )

  // ── The guided capture sequence (auto timer or manual button per frame) ──
  const runGuidedCapture = useCallback(async (slots: number[]) => {
    if (!selectedTemplate || slots.length === 0) {
      guidedCaptureStartedRef.current = false
      setGuidedStage('PREVIEW')
      return
    }
    const isAuto = selectedTemplate.captureMode === 'auto'
    const delay = Math.max(1, Math.min(15, selectedTemplate.captureDelay ?? 3))

    guidedCaptureCancelledRef.current = false
    setFrameTotal(slots.length)
    setFrameNumber(0)
    setActiveSlotIdx(slots[0])
    startGuidedBoomerangRecording()
    // Retaken slots get fresh per-frame boomerang clips
    clearFrameClipsFor(slots)

    for (let i = 0; i < slots.length; i++) {
      const idx = slots[i]
      if (guidedCaptureCancelledRef.current) break
      setActiveSlotIdx(idx)
      setFrameNumber(i + 1)
      // Per-frame boomerang clip (records this frame's countdown + capture)
      const frameClipRecorder = startFrameClipRecorder()
      activeFrameClipRecorderRef.current = frameClipRecorder

      if (isAuto) {
        // Per-frame countdown (template.captureDelay) shown on the active slot
        for (let c = delay; c > 0; c--) {
          if (guidedCaptureCancelledRef.current) break
          setFrameCountdown(c)
          await sleepMs(1000)
        }
        setFrameCountdown(null)
      } else {
        // Manual mode — wait for the facilitator to press the capture button
        setFrameCountdown(null)
        await new Promise<void>((resolve) => { manualCaptureResolveRef.current = resolve })
      }

      if (guidedCaptureCancelledRef.current) break

      const dataUrl = captureSinglePhoto()
      if (dataUrl) {
        // The photo visibly "falls" from the live feed into its template slot
        animatePhotoIntoSlot(idx, dataUrl)
        toast.success(`Frame ${i + 1}/${slots.length} captured!`, { duration: 1200 })
      } else {
        toast.error(`Frame ${i + 1}: camera not ready — frame skipped`)
      }

      // Stop this frame's clip a beat AFTER the capture so the pose is in it
      const clipStopDelay = dataUrl ? 700 : 100
      setTimeout(() => {
        frameClipRecorder.stop().then((blob) => {
          if (blob && !guidedCaptureCancelledRef.current) {
            storeFrameClip(idx, blob)
          } else if (blob) {
            try { URL.revokeObjectURL(URL.createObjectURL(blob)) } catch { /* ignore */ }
          }
        })
      }, clipStopDelay)

      // Brief settle pause between frames
      if (i < slots.length - 1) {
        await sleepMs(450)
      }
    }

    setFrameCountdown(null)
    setActiveSlotIdx(null)

    if (guidedCaptureCancelledRef.current) {
      guidedCaptureStartedRef.current = false
      stopGuidedBoomerangRecording()
      return
    }

    stopGuidedBoomerangRecording()
    // Give the recorder a beat to flush the final chunks before preview
    await sleepMs(250)
    await generateGuidedComposite()
  }, [selectedTemplate, captureSinglePhoto, setSlotPhoto, startGuidedBoomerangRecording, stopGuidedBoomerangRecording, generateGuidedComposite, startFrameClipRecorder, storeFrameClip, clearFrameClipsFor, animatePhotoIntoSlot])

  // ── Kick off the capture sequence when entering the CAPTURING stage ──
  useEffect(() => {
    if (guidedStage !== 'CAPTURING' || guidedCaptureStartedRef.current) return
    guidedCaptureStartedRef.current = true
    if (guidedPhotosRef.current.length !== photoPlaceholders.length) {
      guidedPhotosRef.current = new Array(photoPlaceholders.length).fill(null)
      setGuidedPhotos([...guidedPhotosRef.current])
    }
    const slots = photoPlaceholders
      .map((_, i) => i)
      .filter((i) => !guidedPhotosRef.current[i])
    if (slots.length === 0) {
      guidedCaptureStartedRef.current = false
      setGuidedStage('PREVIEW')
      return
    }
    runGuidedCapture(slots)
     
  }, [guidedStage, runGuidedCapture, photoPlaceholders.length])

  // ── START_COUNTDOWN tick → CAPTURING ──
  useEffect(() => {
    if (guidedStage !== 'START_COUNTDOWN') return
    setActiveSlotIdx(0)
    const total = liveFlowSettings.countdown
    if (total <= 0) {
      setStartCountdownRemaining(null)
      setGuidedStage('CAPTURING')
      return
    }
    let r = total
    setStartCountdownRemaining(r)
    const iv = setInterval(() => {
      r -= 1
      if (r <= 0) {
        clearInterval(iv)
        setStartCountdownRemaining(null)
        setGuidedStage('CAPTURING')
      } else {
        setStartCountdownRemaining(r)
      }
    }, 1000)
    return () => clearInterval(iv)
  }, [guidedStage, liveFlowSettings.countdown])

  // ── Guided template selection (Stage 1) ──
  const guidedSelectTemplate = useCallback((tpl: TemplateData | null) => {
    selectTemplate(tpl)
    setRetakesUsed(0)
    setRetakeMode(null)
    setRetakeSelectedSlots([])
    setShowRetakeDialog(false)
    if (tpl) {
      const n = parsePlaceholders(tpl.placeholders).filter((p) => p.type !== 'qr').length
      guidedPhotosRef.current = new Array(n).fill(null)
      setGuidedPhotos([...guidedPhotosRef.current])
      setGuidedStage('AWAITING_CONFIRM')
    } else {
      guidedPhotosRef.current = []
      setGuidedPhotos([])
      setTemplateTimeUp(false)
      setTemplateSelectRemaining(liveFlowSettings.templateTimeout > 0 ? liveFlowSettings.templateTimeout : null)
      setGuidedStage('TEMPLATE_SELECT')
    }
  }, [selectTemplate, liveFlowSettings.templateTimeout])

  // ── 'Change template' back button (Stage 2 → Stage 1) ──
  const backToTemplateSelect = useCallback(() => {
    guidedTemplateSelectAutoRef.current = false
    setTemplateTimeUp(false)
    setTemplateSelectRemaining(liveFlowSettings.templateTimeout > 0 ? liveFlowSettings.templateTimeout : null)
    setGuidedStage('TEMPLATE_SELECT')
  }, [liveFlowSettings.templateTimeout])

  // ── Begin a retake (whole session or specific frames) — counts as 1 ──
  const beginGuidedRetake = useCallback((mode: 'whole' | 'specific', selected: number[]) => {
    setShowRetakeDialog(false)
    setRetakeMode(null)
    setRetakeSelectedSlots([])
    setRetakesUsed((n) => n + 1)
    if (activeSession?.id) {
      // Persist the retake increment server-side (best-effort)
      fetch(`/api/sessions/${activeSession.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ retakeUsed: true }),
      }).catch(() => { /* server tracks it; local state already incremented */ })
    }
    // Clear previous outputs (composite/QR/boomerang)
    retakePhotos()
    if (mode === 'whole') {
      guidedPhotosRef.current = guidedPhotosRef.current.map(() => null)
    } else {
      guidedPhotosRef.current = guidedPhotosRef.current.map((p, i) => (selected.includes(i) ? null : p))
    }
    setGuidedPhotos([...guidedPhotosRef.current])
    setTemplatePhotos(guidedPhotosRef.current.filter((p): p is string => !!p))
    setGuidedStage('CAPTURING')
  }, [activeSession?.id, retakePhotos])

  // ── Build the composited TEMPLATE boomerang video when the preview or the
  //    FINAL stage is reached: template design + each slot's ping-pong clip +
  //    QR + overlay. Building at PREVIEW matters because the facilitator may
  //    press Finish Session straight from the preview — the guest's scan page
  //    and email must still carry the boomerang in that case. Built once per
  //    stage entry (retakes reset the state to idle, which re-arms the build). ──
  useEffect(() => {
    if (guidedStage !== 'FINAL' && guidedStage !== 'PREVIEW') return
    // At PREVIEW let the QR digital-copy share attempt settle first so the
    // boomerang embeds the QR whenever one is available (compositeImage is
    // set once the share flow has finished — success or fallback).
    if (guidedStage === 'PREVIEW' && creatingShare) return
    if (guidedStage === 'PREVIEW' && !compositeImage) return
    if (boomerangStripState !== 'idle') return
    const slotCount = photoPlaceholders.length
    const slots = Array.from({ length: slotCount }, (_, i) => ({
      src: frameBoomerangs[i]?.url ?? '',
      reversedSrc: frameBoomerangs[i]?.reversedUrl ?? null,
    }))
    if (!slots.some((s) => s.src)) {
      updateStripState('failed')
      return
    }
    updateStripState('building')
    const buildPromise = renderBoomerangStripVideo({
      stripUrl: selectedTemplate?.stripImageUrl || selectedTemplate?.frameUrl || null,
      overlayUrl: selectedTemplate?.overlayUrl || null,
      placeholdersRaw: selectedTemplate?.placeholders ?? null,
      slots,
      qrDataUrl: shareQrDataUrl,
      maxWidth: 480,
      fps: 15,
      videoBitsPerSecond: 1_000_000,
      cycles: 2,
      // Delivered boomerang (download / scan page / email) must be ~10s
      // regardless of how long the raw recordings are.
      targetDurationSeconds: 10,
    })
      .then((result) => result?.blob ?? null)
      .catch((err: unknown) => {
        // Log so headless/kiosk render failures are diagnosable from Vercel logs
        console.warn('[BoomerangStrip] render failed:', err)
        return null
      })
    boomerangStripPromiseRef.current = buildPromise
    ;(async () => {
      const blob = await buildPromise
      if (blob) {
        setBoomerangStripBlob(blob)
        setBoomerangStripUrl(URL.createObjectURL(blob))
        updateStripState('ready')
        toast.success('Template boomerang ready — download, scan page, and email use it', { duration: 3000 })
      } else {
        updateStripState('failed')
      }
    })()
  }, [guidedStage, boomerangStripState, frameBoomerangs, photoPlaceholders.length, selectedTemplate, shareQrDataUrl, creatingShare, compositeImage, updateStripState])

  // ── Auto-upload the boomerang as soon as the preview or the FINAL stage is ──
  //    reached so the QR scan page always includes the boomerang (guests scan
  //    after finishing — including sessions finished straight from preview). ──
  //    A per-blob failure latch stops the effect from retry-looping when the
  //    upload endpoint keeps failing (e.g. storage outage or dev without
  //    Supabase): one attempt per unique blob identity, and the direct email
  //    path can still re-attempt explicitly via uploadBoomerangShare().
  const boomerangUploadFailedKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (guidedStage !== 'FINAL' && guidedStage !== 'PREVIEW') return
    if (boomerangStripState === 'building') return // wait for the template render
    if (!boomerangBlob && !boomerangStripBlob) return
    if (boomerangShareUrl || boomerangUploading) return
    const attemptKey = `${boomerangStripBlob?.size ?? 0}:${boomerangBlob?.size ?? 0}`
    if (boomerangUploadFailedKeyRef.current === attemptKey) return // already tried this blob
    // Latch SYNCHRONOUSLY before the request so concurrent effect runs
    // (re-renders during the upload, React StrictMode double-mount) can't
    // stack up parallel attempts. Cleared on success; a different blob
    // (e.g. the composited strip replacing the raw clip) gets a fresh try.
    boomerangUploadFailedKeyRef.current = attemptKey
    let cancelled = false
    ;(async () => {
      const url = await uploadBoomerangShare()
      if (cancelled) return
      if (url) {
        boomerangUploadFailedKeyRef.current = null
        toast.success('Boomerang uploaded — the QR scan page now includes it', { duration: 2500 })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [guidedStage, boomerangStripState, boomerangBlob, boomerangStripBlob, boomerangShareUrl, boomerangUploading, uploadBoomerangShare])

  // ── Boomerang email: ensure the webm is uploaded, then mail the link ──
  const emailBoomerangToGuest = useCallback(async (email: string) => {
    if (!boomerangBlob || !email) return
    setBoomerangUploading(true)
    try {
      // 1. Ensure the boomerang webm is uploaded as a video share
      //    (uploadBoomerangShare is idempotent — reuses an existing upload)
      const shareUrl = await uploadBoomerangShare()
      if (!shareUrl) throw new Error('Boomerang upload failed')

      // 2. Email the share link to the guest (mailer renders links as buttons)
      const mailRes = await fetch('/api/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: email,
          subject: 'Your boomerang video!',
          message:
            (activeSession?.guestName ? `Hi ${activeSession.guestName}! ` : '') +
            'Here is your boomerang video from the UMak CSOA Photobooth. ' +
            `Download it here: ${shareUrl}`,
          photoDataUrl: compositeImage ?? '',
          videoUrl: shareUrl,
          templateName: selectedTemplate?.name,
          sessionId: activeSession?.id,
        }),
      })
      const mailJson = await mailRes.json()
      if (mailJson?.success || mailJson?.data?.success) {
        toast.success('Boomerang video sent to email!', { duration: 3000 })
      } else {
        const errMsg =
          typeof mailJson?.error === 'string'
            ? mailJson.error
            : (mailJson?.error?.message || mailJson?.data?.error || mailJson?.data?.note || 'Email could not be sent')
        toast.error(`Email could not be sent: ${errMsg}`, { duration: 6000 })
      }
    } catch (err: any) {
      // Upload failed — keep the download-only fallback and surface the reason
      toast.error(`Boomerang email skipped: ${err?.message || 'upload failed'}`, { duration: 6000 })
    } finally {
      setBoomerangUploading(false)
    }
  }, [boomerangBlob, activeSession, compositeImage, selectedTemplate?.name, boomerangShareUrl, boomerangUploading, uploadBoomerangShare])

  // ── 'Looks good!' → FINAL (+ honest auto-emails per template config) ──
  // Sequenced so the boomerang upload FINISHES before the photo email is sent:
  // the photo email then carries the boomerang link (and the mailer attaches
  // the video file server-side) instead of always racing it with a null URL.
  const enterFinalStage = useCallback(async () => {
    setGuidedStage('FINAL')
    const email = guestEmail.trim()
    if (!email) return
    // 1. Upload the boomerang first (composited template version preferred)
    if (boomerangBlob && selectedTemplate?.emailBoomerang !== false) {
      await uploadBoomerangShare()
    }
    // 2. Photo email — now includes the boomerang link + attachment
    if (compositeImage && selectedTemplate?.emailStatic !== false) {
      await handleEmail(email, compositeImage)
    }
    // 3. Dedicated boomerang email (when the template wants both)
    if (boomerangBlob && selectedTemplate?.emailBoomerang !== false) {
      await emailBoomerangToGuest(email)
    }
  }, [guestEmail, compositeImage, selectedTemplate, boomerangBlob, handleEmail, emailBoomerangToGuest, uploadBoomerangShare])

  // ── Template timer staff helpers ──
  const extendTemplateTimer = useCallback(() => {
    setTemplateTimeUp(false)
    setTemplateSelectRemaining(30)
  }, [])

  const useFirstAvailableTemplate = useCallback(() => {
    if (templates.length === 0) {
      toast.error('No templates are available')
      return
    }
    guidedSelectTemplate(templates[0])
  }, [templates, guidedSelectTemplate])

  // ── Strip renderer shared by stages 2/3/4 — the strip design image is the
  //    show; the live camera feed renders INSIDE the active photo slot. ──
  const renderGuidedStrip = (opts: { live: boolean }) => {
    const stripStyle: React.CSSProperties = stripBox
      ? { width: stripBox.w, height: stripBox.h }
      : { width: 170, height: 510 }
    return (
      <div
        className="relative shadow-2xl overflow-hidden bg-stone-800 rounded-md ring-1 ring-white/10"
        style={stripStyle}
      >
        {stripUrl ? (
          <img
            src={stripUrl}
            alt={`${selectedTemplate?.name ?? 'Template'} photo strip design`}
            className="absolute inset-0 w-full h-full object-contain"
            draggable={false}
          />
        ) : (
          <div className="absolute inset-0 bg-stone-800" />
        )}
        {photoPlaceholders.map((ph, i) => {
          const filled = !!guidedPhotos[i]
          const isActive = opts.live && activeSlotIdx === i && !filled
          return (
            <div
              key={i}
              data-slot={i}
              className="absolute overflow-hidden"
              style={{
                left: `${ph.x}%`,
                top: `${ph.y}%`,
                width: `${ph.width}%`,
                height: `${ph.height}%`,
                borderRadius: `${ph.borderRadius ?? 0}px`,
                backgroundColor: filled || isActive || ph.type === 'qr' ? 'transparent' : 'rgba(0,0,0,0.35)',
                border:
                  ph.type === 'qr'
                    ? '2px solid rgba(45,212,191,0.7)'
                    : filled
                      ? '2px solid rgba(52,211,153,0.9)'
                      : isActive
                        ? '2px solid rgba(255,255,255,0.9)'
                        : '1px solid rgba(255,255,255,0.25)',
              }}
            >
              {ph.type === 'qr' ? (
                <span className="w-full h-full flex flex-col items-center justify-center text-white/70 gap-0.5">
                  <QrCode className="size-4" />
                  <span className="text-[9px] font-bold tracking-wide">QR</span>
                </span>
              ) : filled ? (
                <>
                  <img
                    src={guidedPhotos[i] ?? undefined}
                    alt={`Captured frame ${i + 1}`}
                    className="absolute inset-0 w-full h-full object-cover"
                    draggable={false}
                  />
                  <span className="absolute top-1 right-1 size-5 rounded-full bg-emerald-500 border-2 border-white flex items-center justify-center shadow-md">
                    <Check className="size-3 text-white" />
                  </span>
                </>
              ) : isActive ? (
                <>
                  {/* Live camera feed composed INSIDE the active slot */}
                  <canvas
                    ref={slotCanvasRef}
                    width={slotCanvasPixelSize.w}
                    height={slotCanvasPixelSize.h}
                    className="absolute inset-0 w-full h-full"
                  />
                  {frameCountdown !== null && (
                    <span className="absolute inset-0 flex items-center justify-center">
                      <span className="size-12 md:size-16 rounded-full bg-black/70 border-4 border-white/70 flex items-center justify-center text-2xl md:text-4xl font-black text-white tabular-nums">
                        {frameCountdown}
                      </span>
                    </span>
                  )}
                  {slotFlash && <span className="absolute inset-0 bg-white" />}
                </>
              ) : (
                <span className="w-full h-full flex items-center justify-center text-white/60 text-lg font-bold">
                  {i + 1}
                </span>
              )}
            </div>
          )
        })}
      </div>
    )
  }

  // ── FINAL stage: the template strip with a PING-PONG BOOMERANG VIDEO in ──
  //    each photo slot (per-frame clips recorded during capture). The QR slot ──
  //    renders the real digital-copy QR code. Falls back to the static photo ──
  //    when a clip is unavailable. ──
  const renderBoomerangStrip = (box: { w: number; h: number }) => (
    <div
      className="relative shadow-2xl overflow-hidden bg-stone-800 rounded-md ring-1 ring-purple-400/30"
      style={{ width: box.w, height: box.h }}
    >
      {stripUrl ? (
        <img
          src={stripUrl}
          alt={`${selectedTemplate?.name ?? 'Template'} photo strip design`}
          className="absolute inset-0 w-full h-full object-contain"
          draggable={false}
        />
      ) : (
        <div className="absolute inset-0 bg-stone-800" />
      )}
      {photoPlaceholders.map((ph, i) => {
        const clip = frameBoomerangs[i]
        const photo = guidedPhotos[i]
        return (
          <div
            key={i}
            className="absolute overflow-hidden"
            style={{
              left: `${ph.x}%`,
              top: `${ph.y}%`,
              width: `${ph.width}%`,
              height: `${ph.height}%`,
              borderRadius: `${ph.borderRadius ?? 0}px`,
              border: ph.type === 'qr' ? '2px solid rgba(45,212,191,0.7)' : '1px solid rgba(255,255,255,0.25)',
            }}
          >
            {ph.type === 'qr' ? (
              shareQrDataUrl ? (
                <img
                  src={shareQrDataUrl}
                  alt="Digital copy QR code"
                  className="absolute inset-0 w-full h-full object-contain bg-white"
                  draggable={false}
                />
              ) : (
                <span className="w-full h-full flex flex-col items-center justify-center text-white/70 gap-0.5">
                  <QrCode className="size-4" />
                  <span className="text-[9px] font-bold tracking-wide">QR</span>
                </span>
              )
            ) : clip ? (
              <FrameBoomerangVideo
                src={clip.url}
                reversedSrc={clip.reversedUrl}
                onRegister={(a, b) => registerFinalSlotVideo(i, a, b)}
              />
            ) : photo ? (
              <img
                src={photo}
                alt={`Captured frame ${i + 1}`}
                className="absolute inset-0 w-full h-full object-cover"
                draggable={false}
              />
            ) : (
              <span className="w-full h-full flex items-center justify-center text-white/60 text-lg font-bold">
                {i + 1}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )

  return (
    <div ref={containerRef} className="absolute inset-0 flex flex-col bg-black">
      {/* ── Main Camera View ── */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        <video
          ref={videoRef}
          className="absolute inset-0 w-full h-full object-cover"
          style={{
            transform: mirrorVideo ? 'scaleX(-1)' : 'none',
            zIndex: guidedMode ? -3 : !cameraActive ? -1 : isVirtualBgActive ? 0 : 1,
            opacity: guidedMode ? 0 : cameraActive ? 1 : 0,
            pointerEvents: cameraActive ? 'auto' : 'none',
          }}
          playsInline
          muted
        />

        <canvas
          ref={canvasRef}
          className="absolute inset-0 w-full h-full object-cover"
          style={{
            zIndex: guidedMode ? -3 : isVirtualBgActive && cameraActive ? 1 : -1,
            opacity: guidedMode ? 0 : 1,
            display: isVirtualBgActive && cameraActive ? 'block' : 'none',
            pointerEvents: 'none',
          }}
        />

        {cameraError ? (
          /* Camera error state */
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-stone-950 z-[2]">
            {/* Top bar with Back button so the user is never stuck */}
            <div className="absolute top-0 left-0 right-0 flex items-center justify-between p-3 bg-gradient-to-b from-black/70 to-transparent z-10">
              <Button
                variant="ghost"
                size="sm"
                className="text-white/80 hover:text-white hover:bg-white/20 gap-2"
                onClick={() => setCurrentPage('dashboard')}
              >
                <ArrowLeft className="size-4" />
                <span className="text-sm">Back</span>
              </Button>
              <div className="flex items-center gap-2">
                <Radio className="size-4 text-emerald-400" />
                <span className="text-sm font-semibold text-white">Live Display</span>
              </div>
              <div className="w-16" />
            </div>
            <div className="size-20 rounded-full bg-red-500/10 flex items-center justify-center mb-4">
              <CameraOff className="size-10 text-red-400" />
            </div>
            <p className="text-base font-medium text-red-300 mb-2">{cameraError}</p>
            <Button
              variant="outline"
              className="mt-2 text-white border-white/20 hover:bg-white/10"
              onClick={() => { setCameraError(null); startCamera() }}
            >
              Try Again
            </Button>
          </div>
        ) : guidedMode ? (
          /* ══════════════════════════════════════════════════════════════
             GUIDED FLOW — queue / Go-Live session mode stage machine
             (free capture mode without a session keeps the old UI below)
             ══════════════════════════════════════════════════════════════ */
          <div className="absolute inset-0 z-10 flex flex-col bg-stone-950">
            {/* Guided header — guest + event + stage controls */}
            <div className="flex items-center justify-between gap-3 px-3 py-2.5 border-b border-white/10 bg-black/50 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex items-center gap-1.5 rounded-full bg-red-600 px-3 py-1 shrink-0">
                  <span className="inline-block h-2 w-2 rounded-full bg-white animate-pulse" />
                  <span className="text-xs font-bold text-white">LIVE</span>
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white truncate leading-tight">
                    {activeSession?.guestName || 'Guest'}
                  </p>
                  <p className="text-[11px] text-stone-400 truncate">
                    {eventName || 'Photobooth session'}
                    {selectedTemplate ? ` — ${selectedTemplate.name}` : ''}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-white/80 hover:text-white hover:bg-white/20 h-9 w-9 rounded-full"
                  onClick={() => setMirrorVideo(!mirrorVideo)}
                  title={mirrorVideo ? 'Unmirror' : 'Mirror'}
                >
                  <RotateCcw className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-white/80 hover:text-white hover:bg-white/20 h-9 w-9 rounded-full"
                  onClick={toggleFullscreen}
                  title="Fullscreen"
                >
                  {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
                </Button>
                {showFinishSession && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-white/80 hover:text-emerald-400 hover:bg-white/20 h-9 w-9 rounded-full"
                    onClick={() => setShowFinishConfirm(true)}
                    disabled={finishingSession}
                    title="Finish session — save to gallery and complete"
                  >
                    {finishingSession ? <Loader2 className="size-4 animate-spin" /> : <CircleCheck className="size-4" />}
                  </Button>
                )}
              </div>
            </div>

            {/* ── Stage 1: TEMPLATE_SELECT — full-screen template picker ── */}
            {guidedStage === 'TEMPLATE_SELECT' && (
              <div className="relative flex-1 min-h-0 flex flex-col">
                <div className="px-4 pt-4 pb-2 text-center shrink-0">
                  <h2 className="text-xl md:text-2xl font-bold text-white flex items-center justify-center gap-2">
                    <LayoutTemplate className="size-5 text-emerald-400" />
                    Choose your template
                  </h2>
                  <p className="text-sm text-stone-400 mt-1">
                    Welcome{activeSession?.guestName ? `, ${activeSession.guestName}` : ''}
                    {eventName ? ` to ${eventName}` : ''} — pick the photo strip design you want.
                  </p>
                  {liveFlowSettings.templateTimeout > 0 && !templateTimeUp && templateSelectRemaining !== null && (
                    <div className="inline-flex items-center gap-1.5 mt-2 rounded-full bg-amber-500/20 border border-amber-500/40 px-3 py-1">
                      <Hourglass className="size-3.5 text-amber-300" />
                      <span className="text-xs font-semibold text-amber-200 tabular-nums">
                        Time to choose: {templateSelectRemaining}s
                      </span>
                    </div>
                  )}
                </div>

                <div
                  className="flex-1 min-h-0 overflow-y-auto px-4 pb-4"
                  style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.15) transparent' }}
                >
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 pb-2 max-w-5xl mx-auto">
                    {templates.map((tpl) => {
                      const isActive = selectedTemplate?.id === tpl.id
                      const phCount = parsePlaceholders(tpl.placeholders).filter((p) => p.type !== 'qr').length
                      return (
                        <button
                          key={tpl.id}
                          onClick={() => guidedSelectTemplate(tpl)}
                          className={`flex flex-col rounded-xl border-2 p-3 transition-all duration-150 cursor-pointer text-left ${
                            isActive
                              ? 'border-emerald-400 bg-emerald-400/10 shadow-lg shadow-emerald-400/10'
                              : 'border-white/10 bg-white/5 hover:bg-white/10 hover:border-white/20'
                          }`}
                        >
                          <div
                            className="w-full rounded-lg overflow-hidden border border-white/10 bg-stone-800 mb-2 relative flex items-center justify-center"
                            style={{ aspectRatio: '2/3' }}
                          >
                            {tpl.stripImageUrl ? (
                              <img
                                src={tpl.stripImageUrl}
                                alt={tpl.name}
                                className="max-w-full max-h-full w-auto h-auto object-contain"
                              />
                            ) : (
                              <LayoutTemplate className="size-8 text-white/20" />
                            )}
                            {isActive && (
                              <div className="absolute top-1.5 right-1.5 size-5 rounded-full bg-emerald-500 flex items-center justify-center shadow-md">
                                <Check className="size-3 text-white" />
                              </div>
                            )}
                            {tpl.captureMode === 'auto' && (
                              <div className="absolute top-1.5 left-1.5 flex items-center gap-0.5 rounded-full bg-amber-500/90 px-1.5 py-0.5">
                                <Play className="size-2.5 text-white" />
                                <span className="text-[9px] font-bold text-white">AUTO</span>
                              </div>
                            )}
                          </div>
                          <span className="text-sm font-medium text-white truncate">{tpl.name}</span>
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            {tpl.layout && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/10 text-stone-300">{tpl.layout}</span>
                            )}
                            <span
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                                tpl.captureMode === 'auto' ? 'bg-amber-500/20 text-amber-300' : 'bg-white/10 text-stone-400'
                              }`}
                            >
                              {tpl.captureMode === 'auto' ? 'Auto' : 'Manual'}
                            </span>
                            {phCount > 0 && (
                              <span className="text-[10px] text-stone-500">
                                {phCount} photo{phCount > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                          {tpl.description && (
                            <p className="text-[11px] text-stone-500 mt-1 line-clamp-2">{tpl.description}</p>
                          )}
                        </button>
                      )
                    })}
                  </div>

                  {templates.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-12 text-center">
                      <LayoutTemplate className="size-12 text-stone-600 mb-3" />
                      <p className="text-sm text-stone-400">No templates available</p>
                      <p className="text-xs text-stone-500 mt-1">Please ask the facilitator to create a template first.</p>
                    </div>
                  )}
                </div>

                {/* Time is up overlay — staff continue controls */}
                {templateTimeUp && (
                  <div className="absolute inset-0 z-20 bg-black/90 backdrop-blur-sm flex flex-col items-center justify-center gap-4 p-6 text-center">
                    <div className="size-20 rounded-full bg-amber-500/15 border-2 border-amber-500/40 flex items-center justify-center">
                      <Hourglass className="size-10 text-amber-400" />
                    </div>
                    <h3 className="text-xl font-bold text-white">Time is up</h3>
                    <p className="text-sm text-stone-400 max-w-sm">
                      Please ask the facilitator to continue.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2 mt-2">
                      <Button
                        onClick={extendTemplateTimer}
                        variant="outline"
                        className="gap-2 border-white/20 text-white hover:bg-white/10"
                      >
                        <Hourglass className="size-4" />
                        Extend 30 seconds
                      </Button>
                      <Button
                        onClick={useFirstAvailableTemplate}
                        className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
                        disabled={templates.length === 0}
                      >
                        <Clapperboard className="size-4" />
                        Use first available template
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── Stage 2: AWAITING_CONFIRM — facilitator starts the shoot ── */}
            {guidedStage === 'AWAITING_CONFIRM' && selectedTemplate && (
              <div className="flex-1 min-h-0 flex flex-col items-center">
                <div ref={stripStageAreaRef} className="flex-1 min-h-0 w-full flex items-center justify-center p-3 md:p-5">
                  {renderGuidedStrip({ live: false })}
                </div>
                <div className="shrink-0 w-full px-4 pb-4 pt-1 flex flex-col items-center gap-3 bg-gradient-to-t from-black/60 to-transparent">
                  <p className="text-sm text-stone-300 flex items-center gap-2">
                    <Loader2 className="size-4 animate-spin text-emerald-400" />
                    Waiting for facilitator to start...
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Button
                      size="lg"
                      onClick={() => setGuidedStage('START_COUNTDOWN')}
                      className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-base px-8 h-12 rounded-full shadow-lg shadow-emerald-900/50"
                    >
                      <Clapperboard className="size-5" />
                      Facilitator: Start Photoshoot
                    </Button>
                    <Button
                      size="lg"
                      variant="outline"
                      onClick={backToTemplateSelect}
                      className="gap-2 border-white/20 text-white hover:bg-white/10 h-12 px-6 rounded-full"
                    >
                      <ArrowLeft className="size-4" />
                      Change template
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* ── Stage 3: START_COUNTDOWN — template preview left, live feed right ── */}
            {guidedStage === 'START_COUNTDOWN' && selectedTemplate && (
              <div className="flex-1 min-h-0 w-full flex flex-col lg:flex-row gap-3 p-3 md:p-4">
                {/* LEFT: template preview panel (~1/3) */}
                <div className="w-full lg:w-1/3 xl:w-[30%] h-48 lg:h-auto min-h-0 flex flex-col rounded-xl border border-white/10 bg-stone-900/80 p-2">
                  <p className="text-[11px] font-semibold text-white flex items-center gap-1.5 px-1 pb-1 shrink-0">
                    <LayoutTemplate className="size-3.5 text-emerald-400" />
                    Template preview
                  </p>
                  <div ref={stripStageAreaRef} className="relative flex-1 min-h-0 w-full flex items-center justify-center">
                    {renderGuidedStrip({ live: true })}
                  </div>
                </div>

                {/* RIGHT: big live camera feed (~2/3) with the get-ready countdown */}
                <div className="flex-1 min-h-0 flex flex-col gap-2">
                  <div className="shrink-0 flex items-center justify-center">
                    <div className="rounded-full bg-black/70 border border-white/15 px-4 py-1.5 flex items-center gap-2">
                      <Clapperboard className="size-3.5 text-emerald-400" />
                      <span className="text-sm font-semibold text-white">Get ready — photoshoot starting</span>
                    </div>
                  </div>
                  <div
                    ref={liveFeedAreaRef}
                    className="relative flex-1 min-h-0 rounded-xl overflow-hidden bg-black ring-1 ring-white/10"
                  >
                    <canvas
                      ref={liveFeedCanvasRef}
                      width={960}
                      height={540}
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                    {startCountdownRemaining !== null && startCountdownRemaining > 0 && (
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
                        <div className="size-28 md:size-40 rounded-full bg-black/70 backdrop-blur-sm border-4 border-white/40 flex items-center justify-center">
                          <span className="text-6xl md:text-8xl font-black text-white tabular-nums">
                            {startCountdownRemaining}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-stone-400 text-center shrink-0">
                    Smile! The capture will start automatically.
                  </p>
                </div>
              </div>
            )}

            {/* ── Stage 4: CAPTURING — template preview left, live feed right (~2/3).
                Each captured photo animates and "falls" into its template slot. ── */}
            {guidedStage === 'CAPTURING' && selectedTemplate && (
              <div className="flex-1 min-h-0 w-full flex flex-col lg:flex-row gap-3 p-3 md:p-4">
                {/* LEFT: template preview panel (~1/3) — captured photos land here */}
                <div className="w-full lg:w-1/3 xl:w-[30%] h-48 lg:h-auto min-h-0 flex flex-col rounded-xl border border-white/10 bg-stone-900/80 p-2">
                  <p className="text-[11px] font-semibold text-white flex items-center gap-1.5 px-1 pb-1 shrink-0">
                    <LayoutTemplate className="size-3.5 text-emerald-400" />
                    Template preview
                  </p>
                  <div ref={stripStageAreaRef} className="relative flex-1 min-h-0 w-full flex items-center justify-center">
                    {renderGuidedStrip({ live: true })}
                  </div>
                </div>

                {/* RIGHT: big live camera feed (~2/3) while taking pictures */}
                <div className="flex-1 min-h-0 flex flex-col gap-2">
                  <div className="shrink-0 flex items-center justify-center">
                    <div className="rounded-full bg-black/70 border border-white/15 px-4 py-1.5 flex items-center gap-2">
                      <Frame className="size-3.5 text-emerald-400" />
                      <span className="text-sm font-semibold text-white tabular-nums">
                        Frame {Math.max(1, frameNumber)} / {frameTotal}
                      </span>
                      <span className="text-[10px] text-stone-400 uppercase tracking-wide">
                        {selectedTemplate.captureMode === 'auto' ? 'Auto' : 'Manual'}
                      </span>
                      {recordingBoomerang && (
                        <span className="flex items-center gap-1 text-[10px] text-red-400 font-bold uppercase">
                          <span className="size-1.5 rounded-full bg-red-500 animate-pulse" />
                          REC
                        </span>
                      )}
                    </div>
                  </div>
                  <div
                    ref={liveFeedAreaRef}
                    className="relative flex-1 min-h-0 rounded-xl overflow-hidden bg-black ring-1 ring-white/10"
                  >
                    <canvas
                      ref={liveFeedCanvasRef}
                      width={960}
                      height={540}
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                    {frameCountdown !== null && (
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                        <div className="size-28 md:size-40 rounded-full bg-black/70 backdrop-blur-sm border-4 border-white/50 flex items-center justify-center">
                          <span className="text-6xl md:text-8xl font-black text-white tabular-nums">
                            {frameCountdown}
                          </span>
                        </div>
                      </div>
                    )}
                    {slotFlash && <span className="absolute inset-0 bg-white" />}
                  </div>
                  <div className="shrink-0 flex flex-col items-center gap-2">
                    <div className="flex items-center gap-4">
                      {selectedTemplate.captureMode === 'auto' ? (
                        <button
                          onClick={cancelGuidedCapture}
                          className="size-14 rounded-full bg-red-600 border-4 border-red-400 hover:border-red-300 transition-all duration-150 active:scale-95 shadow-xl shadow-red-900/40 flex items-center justify-center"
                          aria-label="Cancel capture"
                        >
                          <Ban className="size-6 text-white" />
                        </button>
                      ) : (
                        <>
                          <button
                            onClick={pressGuidedCapture}
                            className="size-16 rounded-full bg-white border-4 border-white/60 hover:border-white transition-all duration-150 active:scale-95 shadow-xl shadow-white/20"
                            aria-label="Capture frame now"
                          />
                          <button
                            onClick={cancelGuidedCapture}
                            className="size-12 rounded-full bg-red-600/80 border-2 border-red-400 hover:border-red-300 flex items-center justify-center"
                            aria-label="Cancel capture"
                          >
                            <Ban className="size-5 text-white" />
                          </button>
                        </>
                      )}
                    </div>
                    <p className="text-[11px] text-stone-400">
                      {selectedTemplate.captureMode === 'auto'
                        ? 'Automatic capture — hold your pose!'
                        : 'Press the white button to take each frame'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ── Stage 5: PREVIEW — composite + retake choice ── */}
            {guidedStage === 'PREVIEW' && (
              <div className="flex-1 min-h-0 w-full overflow-y-auto flex flex-col items-center justify-center gap-4 p-4">
                <h2 className="text-xl md:text-2xl font-bold text-white flex items-center gap-2">
                  <Frame className="size-5 text-emerald-400" />
                  Your photo strip is ready!
                </h2>
                {creatingShare ? (
                  <div className="flex items-center gap-2 text-sm text-stone-400">
                    <Loader2 className="size-4 animate-spin" />
                    Adding QR digital copy...
                  </div>
                ) : compositeImage ? (
                  <div className="rounded-xl border border-white/10 bg-stone-900 p-2 flex items-center justify-center">
                    <img
                      src={compositeImage}
                      alt="Photo strip composite"
                      className="max-w-full max-h-[50vh] w-auto h-auto"
                    />
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2">
                    <p className="text-sm text-stone-400">The composite image is not available yet.</p>
                    <Button
                      variant="outline"
                      onClick={generateGuidedComposite}
                      className="gap-2 border-white/20 text-white hover:bg-white/10"
                    >
                      <RefreshCw className="size-4" />
                      Try building it again
                    </Button>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button
                    size="lg"
                    onClick={enterFinalStage}
                    disabled={!compositeImage}
                    className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-6 h-11 rounded-full"
                  >
                    <Check className="size-5" />
                    Looks good!
                  </Button>
                  {canRetakeNow ? (
                    <Button
                      size="lg"
                      variant="outline"
                      onClick={() => {
                        setRetakeMode(null)
                        setRetakeSelectedSlots([])
                        setShowRetakeDialog(true)
                      }}
                      className="gap-2 border-white/20 text-white hover:bg-white/10 h-11 px-5 rounded-full"
                    >
                      <RefreshCw className="size-4" />
                      Retake
                    </Button>
                  ) : (
                    <span className="text-xs text-amber-300 bg-amber-500/15 border border-amber-500/30 rounded-full px-3 py-2">
                      Retake limit reached ({retakeLimit})
                    </span>
                  )}
                  {showFinishSession && (
                    <Button
                      size="lg"
                      onClick={() => setShowFinishConfirm(true)}
                      disabled={finishingSession}
                      className="gap-2 bg-stone-700 hover:bg-stone-600 text-white h-11 px-5 rounded-full"
                    >
                      {finishingSession ? <Loader2 className="size-4 animate-spin" /> : <CircleCheck className="size-4" />}
                      Finish Session
                    </Button>
                  )}
                </div>
                <p className="text-[11px] text-stone-500">
                  Retakes used: {retakesUsed} / {retakeLimit}
                </p>
              </div>
            )}

            {/* ── Stage 6: FINAL — composite + boomerang + QR + actions ── */}
            {guidedStage === 'FINAL' && (
              <div className="flex-1 min-h-0 w-full overflow-y-auto p-4">
                <div className="max-w-6xl mx-auto flex flex-col gap-4">
                  <h2 className="text-xl md:text-2xl font-bold text-white text-center flex items-center justify-center gap-2">
                    <CircleCheck className="size-6 text-emerald-400" />
                    All done — enjoy your photos!
                  </h2>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
                    {/* 1. Static composite */}
                    <div className="rounded-xl border border-white/10 bg-stone-900 p-4 flex flex-col items-center gap-3">
                      <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                        <Frame className="size-3.5 text-emerald-400" />
                        Photo strip
                      </p>
                      {compositeImage ? (
                        <img
                          src={compositeImage}
                          alt="Photo strip composite"
                          className="max-h-[38vh] w-auto h-auto rounded"
                        />
                      ) : (
                        <div className="h-[38vh] flex items-center text-sm text-stone-500">Composite unavailable</div>
                      )}
                      <Button
                        size="sm"
                        onClick={downloadComposite}
                        disabled={!compositeImage}
                        className="gap-1.5 bg-white text-black hover:bg-stone-200"
                      >
                        <Download className="size-4" />
                        Download Photo
                      </Button>
                    </div>

                    {/* 2. Boomerang strip — the TEMPLATE with a ping-pong video
                          recorded per frame inside each photo slot (the QR slot
                          shows the real digital-copy QR). The full-session
                          boomerang video below is the download/email source. */}
                    <div className="rounded-xl border border-white/10 bg-stone-900 p-4 flex flex-col items-center gap-3">
                      <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                        <Video className="size-3.5 text-purple-400" />
                        Boomerang strip
                      </p>
                      <div
                        ref={finalBoomerangStageRef}
                        className="relative w-full h-[38vh] min-h-[220px] flex items-center justify-center"
                      >
                        {finalStripBox && renderBoomerangStrip(finalStripBox)}
                      </div>

                      {/* Preview of what will be downloaded/uploaded/emailed:
                          the composited TEMPLATE boomerang when ready, else
                          the raw whole-session clip (ping-pong when reversed) */}
                      {boomerangStripUrl ? (
                        <div className="relative w-full max-w-[180px] bg-black rounded-lg overflow-hidden flex items-center justify-center">
                          <video
                            src={boomerangStripUrl}
                            autoPlay
                            loop
                            muted
                            playsInline
                            className="max-h-28 w-auto"
                          />
                        </div>
                      ) : boomerangStripState === 'building' ? (
                        <p className="text-[11px] text-purple-300 flex items-center gap-1.5">
                          <Loader2 className="size-3 animate-spin" />
                          Building template boomerang...
                        </p>
                      ) : boomerangUrl ? (
                        <div className="relative w-full max-w-[180px] bg-black rounded-lg overflow-hidden flex items-center justify-center">
                          <video
                            ref={pingPongVideoARef}
                            src={boomerangUrl}
                            autoPlay
                            loop={!boomerangReversedUrl}
                            muted
                            playsInline
                            className="max-h-28 w-auto"
                          />
                          {boomerangReversedUrl && (
                            <video
                              ref={pingPongVideoBRef}
                              src={boomerangReversedUrl}
                              muted
                              playsInline
                              className="absolute inset-0 w-full h-full object-contain"
                              style={{ display: 'none' }}
                            />
                          )}
                        </div>
                      ) : recordingBoomerang ? (
                        <p className="text-[11px] text-stone-400 flex items-center gap-1.5">
                          <Loader2 className="size-3 animate-spin" />
                          Finishing boomerang...
                        </p>
                      ) : (
                        <span className="text-[11px] text-stone-500">No full-session boomerang recorded</span>
                      )}
                      <Button
                        size="sm"
                        onClick={downloadBoomerang}
                        disabled={!boomerangStripBlob && !boomerangBlob}
                        className="gap-1.5 bg-purple-600 hover:bg-purple-700 text-white"
                      >
                        <Download className="size-4" />
                        Download Boomerang (template)
                      </Button>
                      {boomerangUploading && (
                        <p className="text-[11px] text-stone-400 flex items-center gap-1.5">
                          <Loader2 className="size-3 animate-spin" />
                          Uploading boomerang...
                        </p>
                      )}
                      {!boomerangUploading && boomerangShareUrl && (
                        <p className="text-[10px] text-stone-500 truncate max-w-full">{boomerangShareUrl}</p>
                      )}
                    </div>

                    {/* 3. QR digital copy */}
                    <div className="rounded-xl border border-white/10 bg-stone-900 p-4 flex flex-col items-center gap-3">
                      <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                        <QrCode className="size-3.5 text-teal-400" />
                        Scan for digital copy
                      </p>
                      {shareQrDataUrl ? (
                        <img
                          src={shareQrDataUrl}
                          alt="QR code for digital copy"
                          className="size-40 rounded-lg bg-white p-2"
                        />
                      ) : (
                        <div className="h-40 flex items-center text-xs text-stone-500 text-center px-4">
                          {selectedTemplate?.qrCode === false
                            ? 'QR sharing is disabled for this template'
                            : 'QR digital copy unavailable'}
                        </div>
                      )}
                      {shareInfo && (
                        <>
                          <p className="text-[10px] text-stone-400 break-all text-center">{shareInfo.shareUrl}</p>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={copyShareLink}
                            className="gap-1 text-[11px] border-white/20 text-white hover:bg-white/10"
                          >
                            <Copy className="size-3" />
                            Copy link
                          </Button>
                          {shareInfo.expiresAt && (
                            <p className="text-[10px] text-stone-500">
                              Valid until{' '}
                              {new Date(shareInfo.expiresAt).toLocaleString(undefined, {
                                dateStyle: 'medium',
                                timeStyle: 'short',
                              })}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Email + print + finish actions */}
                  <div className="rounded-xl border border-white/10 bg-stone-900 p-4 flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex-1 min-w-[220px] relative">
                        <Mail className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-white/40" />
                        <Input
                          type="email"
                          placeholder="Guest email (for photo + boomerang)"
                          value={guestEmail}
                          onChange={(e) => setGuestEmail(e.target.value)}
                          className="h-9 text-sm bg-white/10 border-white/20 text-white placeholder:text-white/40 pl-7"
                        />
                      </div>
                      <Button
                        size="sm"
                        onClick={() => {
                          if (guestEmail.trim() && compositeImage) {
                            handleEmail(guestEmail.trim(), compositeImage)
                          } else {
                            setShowEmailInput(true)
                          }
                        }}
                        disabled={sendingEmail}
                        className="gap-1.5 bg-stone-700 hover:bg-stone-600 text-white h-9"
                      >
                        <Mail className="size-4" />
                        {sendingEmail ? 'Sending...' : 'Email Photo'}
                      </Button>
                      {boomerangBlob && (
                        <Button
                          size="sm"
                          onClick={() => {
                            const e = guestEmail.trim()
                            if (e) {
                              emailBoomerangToGuest(e)
                            } else {
                              setShowEmailInput(true)
                            }
                          }}
                          disabled={boomerangUploading || sendingEmail}
                          className="gap-1.5 bg-purple-600 hover:bg-purple-700 text-white h-9"
                        >
                          <Video className="size-4" />
                          {boomerangUploading ? 'Uploading...' : 'Email Boomerang'}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        onClick={() => setShowPrintOptions((v) => !v)}
                        disabled={printingPhoto || !compositeImage}
                        aria-expanded={showPrintOptions}
                        className="gap-1.5 bg-stone-700 hover:bg-stone-600 text-white h-9"
                      >
                        <Printer className="size-4" />
                        {printingPhoto ? 'Printing...' : 'Print'}
                      </Button>
                      {showFinishSession && (
                        <Button
                          size="sm"
                          onClick={() => setShowFinishConfirm(true)}
                          disabled={finishingSession}
                          className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white h-9"
                        >
                          {finishingSession ? <Loader2 className="size-4 animate-spin" /> : <CircleCheck className="size-4" />}
                          Finish Session
                        </Button>
                      )}
                    </div>

                    {/* Print options panel — same options as the legacy dialog */}
                    {showPrintOptions && (
                      <div className="rounded-lg border border-white/10 bg-stone-950 p-3">
                        <p className="text-xs font-medium text-white flex items-center gap-1.5 mb-2">
                          <Printer className="size-3.5 text-emerald-400" />
                          Print options
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <p className="text-[10px] text-stone-400 mb-1">Media size</p>
                            <Select
                              value={printMedia}
                              onValueChange={(v) => setPrintMedia(v as PrintMediaSize)}
                            >
                              <SelectTrigger className="h-8 text-xs bg-white/10 border-white/20 text-white">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="bg-stone-900 border-white/10 text-white">
                                {(Object.keys(PRINT_MEDIA_LABELS) as PrintMediaSize[]).map((size) => (
                                  <SelectItem key={size} value={size} className="text-xs">
                                    {PRINT_MEDIA_LABELS[size]}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div>
                            <p className="text-[10px] text-stone-400 mb-1">Copies</p>
                            <Select
                              value={String(printCopies)}
                              onValueChange={(v) => setPrintCopies(Math.max(1, Math.min(5, Number(v) || 1)))}
                            >
                              <SelectTrigger className="h-8 text-xs bg-white/10 border-white/20 text-white">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="bg-stone-900 border-white/10 text-white">
                                {[1, 2, 3, 4, 5].map((n) => (
                                  <SelectItem key={n} value={String(n)} className="text-xs">
                                    {n} {n === 1 ? 'copy' : 'copies'}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          onClick={confirmPrintOptions}
                          disabled={printingPhoto || !compositeImage}
                          className="mt-2 w-full gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          <Printer className="size-4" />
                          {printingPhoto ? 'Printing...' : 'Print now'}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ── Flying photo: a captured frame animates from the big live feed
                  (right) into its template placeholder (left) as it "falls" in ── */}
            {flyPhoto && (
              <img
                src={flyPhoto.src}
                alt="Captured frame flying into the template"
                draggable={false}
                className="fixed z-50 rounded-md shadow-2xl pointer-events-none object-cover ring-2 ring-white/70"
                style={{
                  left: flyLanded ? flyPhoto.to.left : flyPhoto.from.left,
                  top: flyLanded ? flyPhoto.to.top : flyPhoto.from.top,
                  width: flyLanded ? flyPhoto.to.width : flyPhoto.from.width,
                  height: flyLanded ? flyPhoto.to.height : flyPhoto.from.height,
                  transition:
                    'left 750ms cubic-bezier(0.3, 0.6, 0.4, 1), ' +
                    'top 750ms cubic-bezier(0.45, 0.05, 0.75, 0.6), ' +
                    'width 750ms cubic-bezier(0.3, 0.6, 0.4, 1), ' +
                    'height 750ms cubic-bezier(0.3, 0.6, 0.4, 1)',
                }}
              />
            )}

            {/* Camera warming-up overlay for guided stages (after template select) */}
            {!cameraActive && guidedStage !== null && guidedStage !== 'TEMPLATE_SELECT' && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/85">
                <Loader2 className="size-8 text-emerald-400 animate-spin" />
                <p className="text-sm text-stone-300">Preparing camera...</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={startCamera}
                  className="border-white/20 text-white hover:bg-white/10"
                >
                  Retry camera
                </Button>
              </div>
            )}
          </div>
        ) : !cameraActive ? (
          /* Camera off — big start button */
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-stone-950 z-[2]">
            <div className="absolute top-0 left-0 right-0 flex items-center justify-between p-3 bg-gradient-to-b from-black/70 to-transparent z-10">
              <Button
                variant="ghost"
                size="sm"
                className="text-white/80 hover:text-white hover:bg-white/20 gap-2"
                onClick={() => setCurrentPage('dashboard')}
              >
                <ArrowLeft className="size-4" />
                <span className="text-sm">Back</span>
              </Button>
              <div className="flex items-center gap-2">
                <Radio className="size-4 text-emerald-400" />
                <span className="text-sm font-semibold text-white">Live Display</span>
              </div>
              <div className="w-16" />
            </div>
            <div className="size-32 rounded-full bg-emerald-500/10 flex items-center justify-center mb-6 border-2 border-emerald-500/30">
              <Camera className="size-16 text-emerald-400" />
            </div>
            <h2 className="text-2xl font-bold text-white mb-2">Ready to Shoot?</h2>
            <p className="text-stone-400 mb-8 text-center max-w-sm">
              Start your camera to begin taking photos with virtual backgrounds
            </p>
            <Button
              size="lg"
              onClick={startCamera}
              className="gap-3 bg-emerald-600 hover:bg-emerald-700 text-white text-lg px-8 h-14 rounded-full shadow-lg shadow-emerald-900/50"
            >
              <Camera className="size-5" />
              Start Camera
            </Button>
            <Button
              variant="outline"
              size="lg"
              onClick={() => setShowTemplateModal(true)}
              className="gap-2 border-white/20 text-white hover:bg-white/10 hover:text-white text-sm px-6 h-12 rounded-full"
            >
              <LayoutTemplate className="size-4" />
              Choose Template
              {selectedTemplate && (
                <span className="text-emerald-400 text-xs font-medium">({selectedTemplate.name})</span>
              )}
            </Button>
          </div>
        ) : (
          <>
            {/* Countdown overlay */}
            <AnimatePresence>
              {countdown !== null && countdown > 0 && (
                <motion.div
                  key="countdown"
                  initial={{ opacity: 0, scale: 0.5 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 1.5 }}
                  className="absolute inset-0 flex items-center justify-center z-30 pointer-events-none"
                >
                  <div className="size-40 rounded-full bg-black/60 backdrop-blur-sm flex items-center justify-center border-4 border-white/30">
                    <span className="text-8xl font-black text-white tabular-nums">{countdown}</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Capture flash */}
            {capturing && (
              <div className="absolute inset-0 bg-white/90 animate-pulse pointer-events-none z-20" />
            )}

            {/* Template placeholder overlay on camera */}
            {selectedTemplate && templatePlaceholders.length > 0 && !showComposite && (
              <div className="absolute inset-0 z-[3] pointer-events-none">
                {templatePlaceholders.map((ph: PlaceholderDef, i: number) => {
                  const isQrSlot = ph.type === 'qr'
                  // Photos fill photo-type slots sequentially (qr slots are skipped)
                  const photoIdx = templatePlaceholders
                    .slice(0, i)
                    .filter((p) => p.type !== 'qr').length
                  const filled = !isQrSlot && photoIdx < templatePhotos.length
                  return (
                    <div
                      key={i}
                      className="absolute border-2 border-dashed overflow-hidden"
                      style={{
                        left: `${ph.x}%`,
                        top: `${ph.y}%`,
                        width: `${ph.width}%`,
                        height: `${ph.height}%`,
                        borderColor: isQrSlot
                          ? 'rgba(45, 212, 191, 0.8)'
                          : filled
                            ? 'rgba(52, 211, 153, 0.9)'
                            : 'rgba(255, 255, 255, 0.5)',
                        borderRadius: `${ph.borderRadius ?? 0}px`,
                        backgroundColor: filled ? 'transparent' : 'rgba(0, 0, 0, 0.25)',
                      }}
                    >
                      {isQrSlot ? (
                        <span className="w-full h-full flex flex-col items-center justify-center text-white/70 gap-0.5">
                          <QrCode className="size-5" />
                          <span className="text-[10px] font-bold tracking-wide">QR</span>
                        </span>
                      ) : filled ? (
                        <>
                          {/* Show the actual captured photo in the slot */}
                          <img
                            src={templatePhotos[photoIdx]}
                            alt={`Captured photo ${photoIdx + 1}`}
                            className="absolute inset-0 w-full h-full object-cover"
                            draggable={false}
                          />
                          {/* Check badge */}
                          <span className="absolute top-1 right-1 size-6 rounded-full bg-emerald-500 border-2 border-white flex items-center justify-center shadow-md">
                            <Check className="size-3.5 text-white" />
                          </span>
                        </>
                      ) : (
                        <span className="w-full h-full flex items-center justify-center text-white/70 text-lg font-bold">
                          {photoIdx + 1}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Auto-capture progress indicator */}
            {autoCapturing && (
              <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[5] pointer-events-none">
                <div className="rounded-full bg-black/70 backdrop-blur-sm px-5 py-2 flex items-center gap-2">
                  <span className="text-sm font-medium text-white">
                    Auto Capture {autoCaptureStep}/{autoCaptureTotal}
                  </span>
                </div>
              </div>
            )}

            {/* Top bar overlay */}
            <div className="absolute top-0 left-0 right-0 flex items-center justify-between p-3 z-10 bg-gradient-to-b from-black/50 to-transparent">
              {/* Left: Back + Live indicator */}
              <div className="flex items-center gap-3 flex-wrap">
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-white/80 hover:text-white hover:bg-white/20 h-9 w-9 rounded-full"
                  onClick={stopCamera}
                  title="Back to Dashboard"
                >
                  <ArrowLeft className="size-4" />
                </Button>
                <div className="flex items-center gap-1.5 rounded-full bg-red-600 px-3 py-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-white animate-pulse" />
                  <span className="text-xs font-bold text-white">LIVE</span>
                </div>
                {modelLoading && (
                  <div className="flex items-center gap-1.5 rounded-full bg-amber-500/80 px-3 py-1">
                    <Sparkles className="size-3 text-white animate-spin" />
                    <span className="text-xs font-medium text-white">AI Loading...</span>
                  </div>
                )}
                {!modelLoading && segmentationReady && !isVirtualBgActive && !segmentationError && (
                  <div className="flex items-center gap-1.5 rounded-full bg-emerald-600/60 px-3 py-1">
                    <Sparkles className="size-3 text-white" />
                    <span className="text-xs font-medium text-white">AI Ready</span>
                  </div>
                )}
                {segmentationReady && isVirtualBgActive && !segmentationMaskFailed && (
                  <div className="flex items-center gap-1.5 rounded-full bg-emerald-500/80 px-3 py-1">
                    <Sparkles className="size-3 text-white" />
                    <span className="text-xs font-medium text-white">AI Background</span>
                  </div>
                )}
                {!modelLoading && segmentationError && (
                  <div className="flex items-center gap-1.5 rounded-full bg-red-600/80 px-3 py-1" title="Person will not be separated from background">
                    <AlertCircle className="size-3 text-red-200" />
                    <span className="text-xs font-medium text-red-200">AI Failed</span>
                  </div>
                )}
                {segmentationMaskFailed && !segmentationError && (
                  <div className="flex items-center gap-1.5 rounded-full bg-red-500/80 px-3 py-1">
                    <AlertCircle className="size-3 text-red-200" />
                    <span className="text-xs font-medium text-red-200">AI Separation Failed</span>
                  </div>
                )}
                {/* Template indicator & info bar */}
                {selectedTemplate && (
                  <div className="flex items-center gap-1.5 rounded-full bg-emerald-700/80 px-3 py-1">
                    <LayoutTemplate className="size-3 text-white" />
                    <span className="text-xs font-medium text-white">{selectedTemplate.name}</span>
                    {selectedTemplate.layout && (
                      <span className="text-[10px] font-semibold text-emerald-200 bg-emerald-900/60 rounded px-1">
                        {selectedTemplate.layout}
                      </span>
                    )}
                    <span className="text-[10px] font-medium text-emerald-200">
                      {selectedTemplate.captureMode === 'auto' ? 'Auto' : 'Manual'}
                    </span>
                    <span className="text-xs text-emerald-200">
                      {templatePhotos.length}/{photoPlaceholders.length}
                    </span>
                  </div>
                )}
                {/* Active session indicator */}
                {activeSession && (
                  <div className="flex items-center gap-1.5 rounded-full bg-teal-700/80 px-3 py-1">
                    <span className="text-xs font-medium text-white">{activeSession.guestName}</span>
                    {activeSession.guestEmail && (
                      <span className="text-[10px] text-teal-200 truncate max-w-[120px]">{activeSession.guestEmail}</span>
                    )}
                  </div>
                )}
                {/* Choose Template button */}
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-white/80 hover:text-white hover:bg-white/20 h-9 w-9 rounded-full"
                  onClick={() => setShowTemplateModal(true)}
                  title="Choose Template"
                >
                  <LayoutTemplate className="size-4" />
                </Button>
              </div>

              {/* Top-right controls */}
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-white/80 hover:text-white hover:bg-white/20 h-9 w-9 rounded-full"
                  onClick={() => setMirrorVideo(!mirrorVideo)}
                  title={mirrorVideo ? 'Unmirror' : 'Mirror'}
                >
                  <RotateCcw className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-white/80 hover:text-white hover:bg-white/20 h-9 w-9 rounded-full"
                  onClick={toggleFullscreen}
                >
                  {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-white/80 hover:text-red-400 hover:bg-white/20 h-9 w-9 rounded-full"
                  onClick={stopCamera}
                >
                  <CameraOff className="size-4" />
                </Button>
              </div>
            </div>

            {/* Bottom strip — Background + Template selector + Controls */}
            <div className="absolute bottom-0 left-0 right-0 z-10 bg-gradient-to-t from-black/70 via-black/40 to-transparent pt-16 pb-3 px-3">
              {/* Capture button area + timer */}
              <div className="flex items-center justify-center gap-4 mb-3">
                {/* Timer button */}
                {!autoCapturing && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-white/80 hover:text-white hover:bg-white/20 h-10 w-10 rounded-full"
                    onClick={cycleTimer}
                    title={`Timer: ${timerMode === 0 ? 'Off' : `${timerMode}s`}`}
                  >
                    {timerMode === 0 ? <Timer className="size-5" /> : (
                      <span className="text-sm font-bold">{timerMode}s</span>
                    )}
                  </Button>
                )}

                {/* Capture / Auto-capture button */}
                {autoCapturing ? (
                  <button
                    onClick={cancelAutoCapture}
                    className="relative size-20 rounded-full bg-red-600 border-4 border-red-400 hover:border-red-300 transition-all duration-150 active:scale-95 shadow-xl shadow-red-900/40 flex items-center justify-center"
                    aria-label="Cancel Auto-Capture"
                  >
                    <Ban className="size-8 text-white" />
                  </button>
                ) : isAutoCapture && selectedTemplate && !allSlotsFilled ? (
                  <button
                    onClick={startCapture}
                    disabled={countdown !== null || capturing}
                    className="relative size-20 rounded-full bg-emerald-600 border-4 border-emerald-400 hover:border-emerald-300 transition-all duration-150 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed shadow-xl shadow-emerald-900/40 flex items-center justify-center gap-1"
                    aria-label="Start Shoot"
                  >
                    <Play className="size-8 text-white" />
                  </button>
                ) : selectedTemplate && allSlotsFilled ? (
                  <button
                    onClick={generateComposite}
                    disabled={countdown !== null || capturing}
                    className="relative size-20 rounded-full bg-emerald-600 border-4 border-emerald-400 hover:border-emerald-300 transition-all duration-150 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed shadow-xl shadow-emerald-900/40 flex items-center justify-center"
                    aria-label="Generate Composite"
                  >
                    <LayoutTemplate className="size-8 text-white" />
                  </button>
                ) : (
                  <button
                    onClick={startCapture}
                    disabled={countdown !== null || capturing}
                    className="relative size-20 rounded-full bg-white border-4 border-white/50 hover:border-white transition-all duration-150 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed shadow-xl shadow-white/20"
                    aria-label="Take Photo"
                  >
                    <div className="absolute inset-1 rounded-full bg-white hover:bg-emerald-100 transition-colors" />
                  </button>
                )}

                {/* Gallery button */}
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-white/80 hover:text-white hover:bg-white/20 h-10 w-10 rounded-full relative"
                  onClick={() => setShowGallery(!showGallery)}
                >
                  <ImagePlus className="size-5" />
                  {capturedPhotos.length > 0 && (
                    <span className="absolute -top-1 -right-1 size-5 rounded-full bg-emerald-500 text-white text-[10px] font-bold flex items-center justify-center">
                      {capturedPhotos.length}
                    </span>
                  )}
                </Button>

                {/* Finish Session button — archives composite + completes session */}
                {showFinishSession && (
                  <Button
                    size="sm"
                    onClick={() => setShowFinishConfirm(true)}
                    disabled={finishingSession}
                    className="h-10 gap-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white px-4 shadow-lg shadow-emerald-900/40"
                    title="Save photo to gallery and complete the session"
                  >
                    {finishingSession ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <CircleCheck className="size-4" />
                    )}
                    <span className="text-sm font-semibold">Finish Session</span>
                  </Button>
                )}
              </div>

              {/* Guest email input + boomerang button (free mode + template mode) */}
              <div className="flex items-center gap-2 mb-2 px-1">
                <div className="flex-1 relative">
                  <Mail className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-white/40" />
                  <Input
                    type="email"
                    placeholder={activeSession?.guestEmail || "Guest email (optional)"}
                    value={guestEmail}
                    onChange={(e) => setGuestEmail(e.target.value)}
                    className="h-8 text-xs bg-white/10 border-white/20 text-white placeholder:text-white/40 pl-7 pr-2 rounded-lg"
                  />
                </div>
                {selectedTemplate?.includeGif && allSlotsFilled && !boomerangBlob && (
                    <Button
                      size="sm"
                      onClick={startBoomerangRecording}
                      disabled={recordingBoomerang}
                      className="h-8 text-xs gap-1 bg-purple-600 hover:bg-purple-700 text-white"
                    >
                      {recordingBoomerang ? (
                        <>
                          <Square className="size-3 animate-pulse" />
                          <span>Rec...</span>
                        </>
                      ) : (
                        <>
                          <Video className="size-3" />
                          <span>Boomerang</span>
                        </>
                      )}
                    </Button>
                )}
              </div>

              {/* Template selector strip */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1 mb-2 scrollbar-thin">
                <div className="flex items-center gap-1 mr-1">
                  <LayoutTemplate className="size-3 text-white/40" />
                  <span className="text-[10px] text-white/40 whitespace-nowrap">Templates</span>
                </div>
                {/* No Template option */}
                <button
                  onClick={() => selectTemplate(null)}
                  className={`shrink-0 flex flex-col items-center gap-1 rounded-xl p-1.5 w-14 transition-all duration-150 cursor-pointer ${
                    !selectedTemplate
                      ? 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-black bg-white/20'
                      : 'hover:bg-white/10 bg-transparent'
                  }`}
                >
                  <div className="size-8 rounded-lg overflow-hidden flex items-center justify-center border border-white/20 bg-stone-700">
                    <X className="size-3 text-white/60" />
                  </div>
                  <span className="text-[9px] leading-tight text-white/60 truncate w-full text-center">
                    None
                  </span>
                </button>
                {/* Template thumbnails */}
                {templates.map((tpl) => {
                  const isActive = selectedTemplate?.id === tpl.id
                  return (
                    <button
                      key={tpl.id}
                      onClick={() => selectTemplate(tpl)}
                      className={`shrink-0 flex flex-col items-center gap-1 rounded-xl p-1.5 w-14 transition-all duration-150 cursor-pointer ${
                        isActive
                          ? 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-black bg-white/20'
                          : 'hover:bg-white/10 bg-transparent'
                      }`}
                      title={`${tpl.name}${tpl.captureMode === 'auto' ? ' (Auto)' : ''}`}
                    >
                      <div className="size-8 rounded-lg overflow-hidden flex items-center justify-center border border-white/20 bg-stone-700 relative">
                        {tpl.stripImageUrl ? (
                          <img
                            src={tpl.stripImageUrl}
                            alt={tpl.name}
                            className="absolute inset-0.5 size-7 object-cover rounded"
                          />
                        ) : (
                          <LayoutTemplate className="size-4 text-white/60" />
                        )}
                        {tpl.captureMode === 'auto' && (
                          <div className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-amber-400 border border-black" />
                        )}
                      </div>
                      <span className="text-[9px] leading-tight text-white/60 truncate w-full text-center">
                        {tpl.name}
                      </span>
                    </button>
                  )
                })}
              </div>

              {/* Background strip */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-thin">
                {allBackgrounds.map((bg) => {
                  const isActive = selectedBg === bg.id
                  const isCustom = bg.type === 'custom'
                  return (
                    <div key={bg.id} className="relative group shrink-0">
                      <button
                        onClick={() => setSelectedBg(bg.id)}
                        className={`
                          relative flex flex-col items-center gap-1 rounded-xl p-1.5 w-16
                          transition-all duration-150 cursor-pointer
                          ${isActive
                            ? 'ring-2 ring-white ring-offset-2 ring-offset-black bg-white/20'
                            : 'hover:bg-white/10 bg-transparent'
                          }
                        `}
                        title={bg.label}
                      >
                        <div
                          className={`
                            size-10 rounded-lg overflow-hidden flex items-center justify-center
                            border border-white/20 relative
                            ${bg.preview}
                          `}
                        >
                          {bg.type === 'none' && <Camera className="size-4 text-white/60" />}
                          {bg.type === 'blur' && <Sparkles className="size-4 text-white/80" />}
                          {isCustom && bg.value && (
                            <img
                              src={bg.value}
                              alt=""
                              className="absolute inset-0.5 size-9 object-cover rounded"
                            />
                          )}
                        </div>
                        <span className="text-[10px] leading-tight text-white/60 group-hover:text-white/90 truncate w-full text-center">
                          {bg.label}
                        </span>
                      </button>
                      {isCustom && (
                        <button
                          onClick={(e) => { e.stopPropagation(); removeCustomBg(bg.id) }}
                          className="absolute -top-1 -right-1 size-4 rounded-full bg-red-600 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-10"
                        >
                          <X className="size-2.5" />
                        </button>
                      )}
                    </div>
                  )
                })}
                {/* Upload button in strip */}
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="shrink-0 flex flex-col items-center gap-1 rounded-xl p-1.5 w-16 transition-all duration-150 cursor-pointer hover:bg-white/10"
                >
                  <div className="size-10 rounded-lg overflow-hidden flex items-center justify-center border-2 border-dashed border-white/30">
                    <Upload className="size-4 text-white/50" />
                  </div>
                  <span className="text-[10px] leading-tight text-white/40 truncate w-full text-center">
                    Upload
                  </span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleCustomBgUpload}
                />
              </div>
            </div>
          </>
        )}
      </div>

      {/* ── Photo Gallery Panel ── */}
      <AnimatePresence>
        {showGallery && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.3 }}
            className="overflow-hidden bg-stone-950 border-t border-white/10"
          >
            <div className="p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-white">
                  Captured Photos ({capturedPhotos.length})
                </h3>
                <div className="flex items-center gap-2">
                  {capturedPhotos.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-400 hover:text-red-300 hover:bg-red-500/10 text-xs h-7"
                      onClick={() => { setCapturedPhotos([]); setSelectedPhoto(null) }}
                    >
                      Clear All
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-white/60 hover:text-white hover:bg-white/10 text-xs h-7"
                    onClick={() => setShowGallery(false)}
                  >
                    Close
                  </Button>
                </div>
              </div>

              {capturedPhotos.length === 0 ? (
                <p className="text-center text-stone-500 text-sm py-6">
                  No photos yet. Capture some!
                </p>
              ) : (
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {capturedPhotos.map((photo) => (
                    <div
                      key={photo.id}
                      className={`shrink-0 relative group rounded-lg overflow-hidden cursor-pointer transition-all ${
                        selectedPhoto?.id === photo.id
                          ? 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-stone-950'
                          : 'ring-1 ring-white/10 hover:ring-white/30'
                      }`}
                      onClick={() => setSelectedPhoto(selectedPhoto?.id === photo.id ? null : photo)}
                    >
                      <img
                        src={photo.dataUrl}
                        alt={`Photo ${new Date(photo.timestamp).toLocaleTimeString()}`}
                        className="size-24 object-cover"
                      />
                      <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1">
                        <button
                          onClick={(e) => { e.stopPropagation(); downloadPhoto(photo) }}
                          className="size-7 rounded-full bg-white/20 flex items-center justify-center text-white hover:bg-white/30"
                        >
                          <Download className="size-3" />
                        </button>
                        <button
                          onClick={(e) => { e.stopPropagation(); deletePhoto(photo.id) }}
                          className="size-7 rounded-full bg-red-500/50 flex items-center justify-center text-white hover:bg-red-500/70"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {selectedPhoto && (
                <div className="mt-3 flex items-center gap-3 p-3 rounded-lg bg-white/5">
                  <img
                    src={selectedPhoto.dataUrl}
                    alt="Selected"
                    className="size-16 object-cover rounded-lg"
                  />
                  <div className="flex-1">
                    <p className="text-xs text-stone-400">
                      {new Date(selectedPhoto.timestamp).toLocaleString()}
                    </p>
                    <div className="flex gap-2 mt-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-white/60 hover:text-white hover:bg-white/10 text-xs h-7 gap-1"
                        onClick={() => downloadPhoto(selectedPhoto)}
                      >
                        <Download className="size-3" />
                        Download
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-red-400 hover:text-red-300 hover:bg-red-500/10 text-xs h-7 gap-1"
                        onClick={() => deletePhoto(selectedPhoto.id)}
                      >
                        <Trash2 className="size-3" />
                        Delete
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Composite Result Modal (legacy free-capture mode only — the guided
          flow uses its own PREVIEW / FINAL stage screens) ── */}
      <Dialog open={showComposite && !guidedMode} onOpenChange={setShowComposite}>
        <DialogContent className="bg-stone-950 border-white/10 text-white max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-white">Photo Strip Ready!</DialogTitle>
            <DialogDescription className="text-stone-400">
              Your photo strip has been generated. Download, print, or email it.
            </DialogDescription>
          </DialogHeader>

          {/* Composite image preview */}
          {compositeImage && (
            <div className="rounded-lg overflow-hidden border border-white/10 bg-stone-900 flex items-center justify-center p-2">
              <img
                src={compositeImage}
                alt="Photo strip composite"
                className="max-w-full max-h-[50vh] w-auto h-auto"
              />
            </div>
          )}

          {/* QR digital-copy share */}
          {selectedTemplate?.qrCode !== false && (
            <div className="mt-2 rounded-lg border border-white/10 bg-stone-900 p-3">
              {creatingShare ? (
                <div className="flex items-center gap-2 text-xs text-stone-400">
                  <Loader2 className="size-3.5 animate-spin" />
                  Preparing QR digital copy...
                </div>
              ) : shareInfo ? (
                <div className="flex items-center gap-3">
                  <img
                    src={shareQrDataUrl ?? ''}
                    alt="QR code for digital copy"
                    className="size-20 rounded-md bg-white p-1 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-white flex items-center gap-1.5">
                      <QrCode className="size-3.5 text-emerald-400" />
                      Scan for digital copy
                    </p>
                    <p className="text-[11px] text-stone-400 truncate mt-0.5">{shareInfo.shareUrl}</p>
                    <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 text-[11px] border-white/20 text-white hover:bg-white/10"
                        onClick={copyShareLink}
                      >
                        <Copy className="size-3" />
                        Copy link
                      </Button>
                      <span className="text-[10px] text-stone-500">
                        {shareInfo.expiresAt
                          ? `Valid until ${new Date(shareInfo.expiresAt).toLocaleString(undefined, {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}`
                          : 'Link never expires'}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-stone-500">
                  QR digital copy unavailable for this strip (offline or storage not configured).
                </p>
              )}
            </div>
          )}

          {/* Boomerang section — ping-pong preview + download */}
          {boomerangUrl && boomerangBlob && (
            <div className="rounded-lg overflow-hidden border border-white/10 bg-stone-900 mt-2">
              <div className="relative flex items-center justify-center bg-black">
                {/* Forward clip (full quality) — loops on its own when the reversed copy is unavailable */}
                <video
                  ref={pingPongVideoARef}
                  src={boomerangUrl}
                  autoPlay
                  loop={!boomerangReversedUrl}
                  muted
                  playsInline
                  className="w-full h-auto max-h-[30vh] object-contain"
                />
                {/* Reversed clip — stacked on top; the ping-pong player toggles visibility */}
                {boomerangReversedUrl && (
                  <video
                    ref={pingPongVideoBRef}
                    src={boomerangReversedUrl}
                    muted
                    playsInline
                    className="absolute inset-0 w-full h-full object-contain"
                    style={{ display: 'none' }}
                  />
                )}
              </div>
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <p className="text-xs text-stone-400 flex items-center gap-1.5">
                  <Video className="size-3.5 text-purple-400" />
                  Boomerang{boomerangReversedUrl ? ' (loop)' : ''}
                  {boomerangReversing && (
                    <span className="inline-flex items-center gap-1 text-stone-500">
                      <Loader2 className="size-3 animate-spin" />
                      preparing loop...
                    </span>
                  )}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 text-[11px] border-white/20 text-white hover:bg-white/10"
                  onClick={downloadBoomerang}
                >
                  <Download className="size-3" />
                  Download
                </Button>
              </div>
            </div>
          )}

          {/* Email input (shown if auto-email needs it) */}
          {showEmailInput && (
            <div className="flex items-center gap-2 mt-2">
              <Input
                type="email"
                placeholder="Enter email address"
                value={guestEmail}
                onChange={(e) => setGuestEmail(e.target.value)}
                className="h-9 text-sm bg-white/10 border-white/20 text-white placeholder:text-white/40"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && guestEmail.trim() && compositeImage) {
                    handleEmail(guestEmail.trim(), compositeImage)
                  }
                }}
              />
              <Button
                size="sm"
                onClick={() => {
                  if (guestEmail.trim() && compositeImage) {
                    handleEmail(guestEmail.trim(), compositeImage)
                  }
                }}
                disabled={!guestEmail.trim() || sendingEmail}
                className="h-9 gap-1 bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
              >
                <Send className="size-3" />
                {sendingEmail ? 'Sending...' : 'Send'}
              </Button>
            </div>
          )}

          {/* Print options panel — opened by the Print button; confirm prints */}
          {showPrintOptions && (
            <div className="mt-2 rounded-lg border border-white/10 bg-stone-900 p-3">
              <p className="text-xs font-medium text-white flex items-center gap-1.5 mb-2">
                <Printer className="size-3.5 text-emerald-400" />
                Print options
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-[10px] text-stone-400 mb-1">Media size</p>
                  <Select
                    value={printMedia}
                    onValueChange={(v) => setPrintMedia(v as PrintMediaSize)}
                  >
                    <SelectTrigger className="h-8 text-xs bg-white/10 border-white/20 text-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-stone-900 border-white/10 text-white">
                      {(Object.keys(PRINT_MEDIA_LABELS) as PrintMediaSize[]).map((size) => (
                        <SelectItem key={size} value={size} className="text-xs">
                          {PRINT_MEDIA_LABELS[size]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <p className="text-[10px] text-stone-400 mb-1">Copies</p>
                  <Select
                    value={String(printCopies)}
                    onValueChange={(v) => setPrintCopies(Math.max(1, Math.min(5, Number(v) || 1)))}
                  >
                    <SelectTrigger className="h-8 text-xs bg-white/10 border-white/20 text-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-stone-900 border-white/10 text-white">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <SelectItem key={n} value={String(n)} className="text-xs">
                          {n} {n === 1 ? 'copy' : 'copies'}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button
                size="sm"
                onClick={confirmPrintOptions}
                disabled={printingPhoto || !compositeImage}
                className="mt-2 w-full gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <Printer className="size-4" />
                {printingPhoto ? 'Printing...' : 'Print now'}
              </Button>
            </div>
          )}

          {/* Action buttons */}
          <div className="flex flex-wrap gap-2 mt-2">
            <Button
              size="sm"
              onClick={downloadComposite}
              className="gap-1.5 bg-white text-black hover:bg-stone-200"
            >
              <Download className="size-4" />
              Download
            </Button>
            <Button
              size="sm"
              onClick={() => setShowPrintOptions((v) => !v)}
              disabled={printingPhoto || !compositeImage}
              aria-expanded={showPrintOptions}
              className="gap-1.5 bg-stone-700 hover:bg-stone-600 text-white"
            >
              <Printer className="size-4" />
              {printingPhoto ? 'Printing...' : 'Print'}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (guestEmail.trim() && compositeImage) {
                  handleEmail(guestEmail.trim(), compositeImage)
                } else {
                  setShowEmailInput(true)
                }
              }}
              disabled={sendingEmail}
              className="gap-1.5 bg-stone-700 hover:bg-stone-600 text-white"
            >
              <Mail className="size-4" />
              {sendingEmail ? 'Sending...' : 'Email'}
            </Button>
            <Button
              size="sm"
              onClick={retakePhotos}
              variant="outline"
              className="gap-1.5 border-white/20 text-white hover:bg-white/10"
            >
              <RefreshCw className="size-4" />
              Retake
            </Button>
            {showFinishSession && (
              <Button
                size="sm"
                onClick={() => setShowFinishConfirm(true)}
                disabled={finishingSession}
                className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                title="Save photo to gallery and complete the session"
              >
                {finishingSession ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <CircleCheck className="size-4" />
                )}
                Finish Session
              </Button>
            )}
          </div>

          {/* Template info badges */}
          {selectedTemplate && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {selectedTemplate.captureMode === 'auto' && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  Auto-Capture
                </span>
              )}
              {selectedTemplate.includeGif && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30">
                  Boomerang
                </span>
              )}
              {selectedTemplate.printAuto && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30">
                  Auto-Print
                </span>
              )}
              {selectedTemplate.emailAuto && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  Auto-Email
                </span>
              )}
              {selectedTemplate.qrCode !== false && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/30">
                  QR Share
                </span>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Template Selection Modal ── */}
      <Dialog open={showTemplateModal} onOpenChange={setShowTemplateModal}>
        <DialogContent className="bg-stone-950 border-white/10 text-white max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="text-white flex items-center gap-2">
              <LayoutTemplate className="size-5" />
              Choose Template
            </DialogTitle>
            <DialogDescription className="text-stone-400">
              Select a photo strip template for your session. Each template defines the layout and capture mode.
            </DialogDescription>
          </DialogHeader>

          {/* Template grid */}
          <div className="flex-1 min-h-0 overflow-y-auto pr-1 -mr-1" style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.15) transparent' }}>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pb-2">
              {/* No Template option */}
              <button
                onClick={() => {
                  selectTemplate(null)
                  setShowTemplateModal(false)
                  toast.info('Template removed')
                }}
                className={`flex flex-col rounded-xl border-2 p-3 transition-all duration-150 cursor-pointer text-left ${
                  !selectedTemplate
                    ? 'border-emerald-400 bg-emerald-400/10 shadow-lg shadow-emerald-400/10'
                    : 'border-white/10 bg-white/5 hover:bg-white/10 hover:border-white/20'
                }`}
              >
                <div className="aspect-[2/3] w-full rounded-lg overflow-hidden flex items-center justify-center border border-white/10 bg-stone-800 mb-2 relative">
                  <X className="size-8 text-white/30" />
                  {!selectedTemplate && (
                    <div className="absolute top-1.5 right-1.5 size-5 rounded-full bg-emerald-500 flex items-center justify-center">
                      <Check className="size-3 text-white" />
                    </div>
                  )}
                </div>
                <span className="text-sm font-medium text-white truncate">No Template</span>
                <span className="text-[11px] text-stone-400 mt-0.5">Free capture mode</span>
              </button>

              {/* Template cards */}
              {templates.map((tpl) => {
                const isActive = selectedTemplate?.id === tpl.id
                // "N photos" label counts only photo-type slots (qr slots excluded)
                const phCount = parsePlaceholders(tpl.placeholders).filter((p) => p.type !== 'qr').length
                return (
                  <button
                    key={tpl.id}
                    onClick={() => {
                      selectTemplate(tpl)
                      setShowTemplateModal(false)
                      toast.success(`Template "${tpl.name}" selected`)
                    }}
                    className={`flex flex-col rounded-xl border-2 p-3 transition-all duration-150 cursor-pointer text-left ${
                      isActive
                        ? 'border-emerald-400 bg-emerald-400/10 shadow-lg shadow-emerald-400/10'
                        : 'border-white/10 bg-white/5 hover:bg-white/10 hover:border-white/20'
                    }`}
                  >
                    {/* Preview thumbnail */}
                    <div className="w-full rounded-lg overflow-hidden border border-white/10 bg-stone-800 mb-2 relative flex items-center justify-center" style={{ aspectRatio: '2/3' }}>
                      {tpl.stripImageUrl ? (
                        <img
                          src={tpl.stripImageUrl}
                          alt={tpl.name}
                          className="max-w-full max-h-full w-auto h-auto object-contain"
                        />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center">
                          <LayoutTemplate className="size-8 text-white/20" />
                        </div>
                      )}
                      {/* Active indicator */}
                      {isActive && (
                        <div className="absolute top-1.5 right-1.5 size-5 rounded-full bg-emerald-500 flex items-center justify-center shadow-md">
                          <Check className="size-3 text-white" />
                        </div>
                      )}
                      {/* Auto badge */}
                      {tpl.captureMode === 'auto' && (
                        <div className="absolute top-1.5 left-1.5 flex items-center gap-0.5 rounded-full bg-amber-500/90 px-1.5 py-0.5">
                          <Play className="size-2.5 text-white" />
                          <span className="text-[9px] font-bold text-white">AUTO</span>
                        </div>
                      )}
                      {/* Inactive badge */}
                      {tpl.active === false && (
                        <div className="absolute bottom-1.5 left-1.5 flex items-center gap-0.5 rounded-full bg-red-600/90 px-1.5 py-0.5">
                          <Ban className="size-2.5 text-white" />
                          <span className="text-[9px] font-bold text-white">OFF</span>
                        </div>
                      )}
                    </div>
                    {/* Template info */}
                    <span className="text-sm font-medium text-white truncate">{tpl.name}</span>
                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                      {tpl.layout && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/10 text-stone-300">
                          {tpl.layout}
                        </span>
                      )}
                      <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                        tpl.captureMode === 'auto'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-white/10 text-stone-400'
                      }`}>
                        {tpl.captureMode === 'auto' ? 'Auto' : 'Manual'}
                      </span>
                      {phCount > 0 && (
                        <span className="text-[10px] text-stone-500">
                          {phCount} photo{phCount > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    {/* Description */}
                    {tpl.description && (
                      <p className="text-[11px] text-stone-500 mt-1 line-clamp-2">{tpl.description}</p>
                    )}
                  </button>
                )
              })}
            </div>

            {/* Empty state */}
            {templates.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <LayoutTemplate className="size-12 text-stone-600 mb-3" />
                <p className="text-sm text-stone-400">No templates available</p>
                <p className="text-xs text-stone-500 mt-1">Create templates from the Templates page first.</p>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Guided Retake Choice (Stage 5) — whole session or specific frames ── */}
      <Dialog
        open={showRetakeDialog}
        onOpenChange={(open) => {
          setShowRetakeDialog(open)
          if (!open) {
            setRetakeMode(null)
            setRetakeSelectedSlots([])
          }
        }}
      >
        <DialogContent className="bg-stone-950 border-white/10 text-white max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-white flex items-center gap-2">
              <RefreshCw className="size-4" />
              Retake photos
            </DialogTitle>
            <DialogDescription className="text-stone-400">
              Retakes used: {retakesUsed} of {retakeLimit}. Choose what to retake.
            </DialogDescription>
          </DialogHeader>

          {retakeMode === null && (
            <div className="flex flex-col gap-2">
              <Button
                onClick={() => beginGuidedRetake('whole', [])}
                className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <RefreshCw className="size-4" />
                Retake Whole Session
              </Button>
              <Button
                onClick={() => setRetakeMode('specific')}
                variant="outline"
                className="gap-2 border-white/20 text-white hover:bg-white/10"
              >
                <Frame className="size-4" />
                Retake Specific Frames
              </Button>
              <Button
                onClick={() => setShowRetakeDialog(false)}
                variant="ghost"
                className="text-stone-400 hover:text-white"
              >
                Cancel
              </Button>
            </div>
          )}

          {retakeMode === 'specific' && (
            <div className="flex flex-col gap-3">
              <p className="text-xs text-stone-400">
                Select the frames to capture again — all other frames are kept.
              </p>
              <div className="grid grid-cols-3 gap-2 max-h-64 overflow-y-auto">
                {guidedPhotos.map((photo, i) =>
                  photo ? (
                    <button
                      key={i}
                      onClick={() =>
                        setRetakeSelectedSlots((prev) =>
                          prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]
                        )
                      }
                      className={`relative rounded-lg overflow-hidden border-2 cursor-pointer ${
                        retakeSelectedSlots.includes(i)
                          ? 'border-amber-400 ring-2 ring-amber-400/40'
                          : 'border-white/15 hover:border-white/40'
                      }`}
                      aria-pressed={retakeSelectedSlots.includes(i)}
                      aria-label={`Select frame ${i + 1} for retake`}
                    >
                      <img src={photo} alt={`Frame ${i + 1}`} className="w-full h-auto object-cover" />
                      <span
                        className={`absolute top-1 right-1 size-5 rounded-full flex items-center justify-center ${
                          retakeSelectedSlots.includes(i)
                            ? 'bg-amber-400 text-black'
                            : 'bg-black/60 text-white'
                        }`}
                      >
                        {retakeSelectedSlots.includes(i) ? (
                          <Check className="size-3" />
                        ) : (
                          <span className="text-[10px] font-bold">{i + 1}</span>
                        )}
                      </span>
                    </button>
                  ) : null
                )}
              </div>
              <Button
                onClick={() => beginGuidedRetake('specific', retakeSelectedSlots)}
                disabled={retakeSelectedSlots.length === 0}
                className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <Clapperboard className="size-4" />
                Retake {retakeSelectedSlots.length} frame{retakeSelectedSlots.length === 1 ? '' : 's'}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Finish Session Confirmation ── */}
      <AlertDialog open={showFinishConfirm} onOpenChange={setShowFinishConfirm}>
        <AlertDialogContent className="bg-stone-950 border-white/10 text-white">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white">Finish Session?</AlertDialogTitle>
            <AlertDialogDescription className="text-stone-400">
              {compositeImage
                ? 'The photo strip will be saved to the event gallery and the session will be marked COMPLETED. This cannot be undone.'
                : 'The session will be marked COMPLETED with no photo archived. This cannot be undone.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-white/20 text-white hover:bg-white/10">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={finishSession}
              disabled={finishingSession}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {finishingSession ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Finishing...
                </>
              ) : (
                'Finish Session'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

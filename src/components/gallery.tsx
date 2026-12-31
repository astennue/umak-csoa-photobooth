'use client'

import { useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import { format, formatDistanceToNow } from 'date-fns'
import {
  ImageIcon,
  ImagePlus,
  Heart,
  Upload,
  Globe,
  Lock,
  Filter,
  Link2,
  Loader2,
  X,
  Eye,
  Download,
  Trash2,
  RotateCcw,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'

// Types
interface GalleryItem {
  id: string
  eventId: string
  sessionId: string | null
  photoUrl: string
  thumbnailUrl: string | null
  caption: string | null
  isPublic: boolean
  isFavorite: boolean
  deletedAt: string | null
  deletedBy: string | null
  createdAt: string
  event: { id: string; name: string }
  gallerySession: { id: string; guestName: string } | null
}

interface EventOption {
  id: string
  name: string
}

interface SessionOption {
  id: string
  guestName: string
  eventId: string
}

const MAX_IMAGE_EDGE = 1600

/**
 * Downscale an image dataUrl so its longest edge is at most `maxEdge` px,
 * keeping payloads reasonable for the POST /api/gallery photoDataUrl upload.
 */
function downscaleImage(dataUrl: string, outputMime: string, maxEdge = MAX_IMAGE_EDGE): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, maxEdge / Math.max(img.width, img.height))
      const width = Math.max(1, Math.round(img.width * scale))
      const height = Math.max(1, Math.round(img.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('Canvas is not supported in this browser.'))
        return
      }
      ctx.drawImage(img, 0, 0, width, height)
      resolve(canvas.toDataURL(outputMime, 0.85))
    }
    img.onerror = () => reject(new Error('Could not read the selected image file.'))
    img.src = dataUrl
  })
}

/**
 * Tile image with graceful fallbacks: try thumbnailUrl first, then photoUrl,
 * and finally render a proper placeholder instead of a broken/blank tile.
 */
function PhotoImage({
  thumbnailUrl,
  photoUrl,
  caption,
  className,
  altLabel,
}: {
  thumbnailUrl: string | null
  photoUrl: string
  caption: string | null
  className?: string
  altLabel?: string
}) {
  const candidates: string[] = [thumbnailUrl, photoUrl].filter(
    (s): s is string => typeof s === 'string' && s.trim() !== ''
  )
  const [candidateIndex, setCandidateIndex] = useState(0)
  const [failed, setFailed] = useState(false)

  if (failed || candidates.length === 0) {
    return (
      <div
        role="img"
        aria-label={caption || altLabel || 'Image unavailable'}
        className={`flex h-full w-full flex-col items-center justify-center gap-2 bg-muted text-muted-foreground ${className || ''}`}
      >
        <ImageIcon className="size-8 opacity-50" aria-hidden="true" />
        <span className="text-xs">Image unavailable</span>
      </div>
    )
  }

  return (
    <img
      src={candidates[candidateIndex]}
      alt={caption || altLabel || 'Gallery photo'}
      className={className}
      loading="lazy"
      onError={() => {
        if (candidateIndex < candidates.length - 1) {
          setCandidateIndex((i) => i + 1)
        } else {
          setFailed(true)
        }
      }}
    />
  )
}

export default function GalleryPage() {
  const queryClient = useQueryClient()
  const { data: session } = useSession()
  const currentRole = (session?.user as any)?.role as string | undefined
  const currentOrgId = (session?.user as any)?.organizationId as string | undefined

  // State
  const [page, setPage] = useState(1)
  const [eventId, setEventId] = useState<string>('all')
  const [sessionId, setSessionId] = useState<string>('all')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const [selectedPhoto, setSelectedPhoto] = useState<GalleryItem | null>(null)
  // SUPER_ADMIN-only view of soft-deleted photos (permanent log / oversight)
  const [showDeleted, setShowDeleted] = useState(false)

  // Upload form state
  const [formEventId, setFormEventId] = useState('')
  const [formSessionId, setFormSessionId] = useState('')
  const [formPhotoUrl, setFormPhotoUrl] = useState('')
  const [formCaption, setFormCaption] = useState('')
  const [formIsPublic, setFormIsPublic] = useState(true)
  const [formIsFavorite, setFormIsFavorite] = useState(false)

  // File upload state
  const [uploadMode, setUploadMode] = useState<'file' | 'url'>('file')
  const [formPhotoDataUrl, setFormPhotoDataUrl] = useState('')
  const [formFileName, setFormFileName] = useState('')
  const [isProcessingFile, setIsProcessingFile] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const isSuperAdminRole = currentRole === 'SUPER_ADMIN'

  // Fetch gallery
  const {
    data: galleryData,
    isLoading,
    isError,
    error: galleryError,
    refetch: refetchGallery,
  } = useQuery({
    queryKey: ['gallery', page, eventId, sessionId, currentRole, currentOrgId, showDeleted],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), limit: '20', includePrivate: 'true' })
      if (eventId && eventId !== 'all') params.set('eventId', eventId)
      if (sessionId && sessionId !== 'all') params.set('sessionId', sessionId)
      if (currentRole) params.set('userRole', currentRole)
      if (currentOrgId) params.set('userOrgId', currentOrgId)
      if (isSuperAdminRole && showDeleted) params.set('includeDeleted', 'true')
      const res = await fetch(`/api/gallery?${params}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to fetch gallery')
      return json
    },
    retry: 2,
  })

  // Fetch events for filters - scoped to org
  const { data: eventsData } = useQuery({
    queryKey: ['events-list', currentRole, currentOrgId],
    queryFn: async () => {
      const params = new URLSearchParams({ limit: '100' })
      if (currentRole) params.set('userRole', currentRole)
      if (currentOrgId) params.set('userOrgId', currentOrgId)
      const res = await fetch(`/api/events?${params.toString()}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      return json
    },
    retry: 2,
  })

  // Fetch sessions for filters (filtered by event)
  const { data: sessionsData } = useQuery({
    queryKey: ['sessions-list', eventId, currentRole, currentOrgId],
    queryFn: async () => {
      const params = new URLSearchParams({ limit: '100' })
      if (eventId && eventId !== 'all') params.set('eventId', eventId)
      if (currentRole) params.set('userRole', currentRole)
      if (currentOrgId) params.set('userOrgId', currentOrgId)
      const res = await fetch(`/api/sessions?${params}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      return json
    },
    retry: 2,
  })

  // Fetch sessions for form (filtered by selected form event)
  const { data: formSessionsData } = useQuery({
    queryKey: ['form-sessions', formEventId, currentRole, currentOrgId],
    queryFn: async () => {
      if (!formEventId) return { data: [] }
      const params = new URLSearchParams({ eventId: formEventId, limit: '100' })
      if (currentRole) params.set('userRole', currentRole)
      if (currentOrgId) params.set('userOrgId', currentOrgId)
      const res = await fetch(`/api/sessions?${params}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      return json
    },
    enabled: !!formEventId,
    retry: 2,
  })

  const events: EventOption[] = eventsData?.data ?? []
  const sessions: SessionOption[] = sessionsData?.data ?? []
  const formSessions: SessionOption[] = formSessionsData?.data ?? []
  const photos: GalleryItem[] = galleryData?.data ?? []
  const totalPages = galleryData?.total
    ? Math.ceil(galleryData.total / 20)
    : 1

  // Upload mutation
  const uploadMutation = useMutation({
    mutationFn: async (data: {
      eventId: string
      sessionId?: string
      photoUrl?: string
      photoDataUrl?: string
      thumbnailUrl?: string
      caption?: string
      isPublic: boolean
      isFavorite: boolean
    }) => {
      const res = await fetch('/api/gallery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, userRole: currentRole, userOrgId: currentOrgId }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to upload photo')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['gallery'] })
      toast.success('Photo uploaded', { description: 'The photo has been added to the gallery.' })
      resetForm()
      setUploadOpen(false)
    },
    onError: (err: Error) => {
      toast.error('Error', { description: err.message })
    },
  })

  // Toggle favorite mutation
  const favoriteMutation = useMutation({
    mutationFn: async ({ id, isFavorite }: { id: string; isFavorite: boolean }) => {
      const res = await fetch(`/api/gallery/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isFavorite }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to update')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['gallery'] })
    },
    onError: (err: Error) => {
      toast.error('Error', { description: err.message })
    },
  })

  // Soft-delete mutation — the photo is hidden from the org gallery but the
  // SUPER_ADMIN retains it permanently for logging and oversight.
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/gallery/${id}`, { method: 'DELETE' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to delete photo')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['gallery'] })
      setDetailOpen(false)
      toast.success('Photo deleted', {
        description: 'The photo is hidden from the gallery. The super admin retains a permanent copy for oversight.',
      })
    },
    onError: (err: Error) => {
      toast.error('Error', { description: err.message })
    },
  })

  // Restore mutation — SUPER_ADMIN only (undo soft-delete)
  const restoreMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/gallery/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restore: true }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to restore photo')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['gallery'] })
      setDetailOpen(false)
      toast.success('Photo restored', { description: 'The photo is visible in the gallery again.' })
    },
    onError: (err: Error) => {
      toast.error('Error', { description: err.message })
    },
  })

  // Download helper — works for both hosted URLs and data: URLs
  async function downloadPhoto(photo: GalleryItem) {
    try {
      const ext = photo.photoUrl.startsWith('data:image/png') ? 'png' : 'jpg'
      const fileName = `photobooth-${photo.gallerySession?.guestName || 'photo'}-${photo.id.slice(0, 8)}.${ext}`
      if (photo.photoUrl.startsWith('data:')) {
        const a = document.createElement('a')
        a.href = photo.photoUrl
        a.download = fileName
        document.body.appendChild(a)
        a.click()
        a.remove()
        return
      }
      const res = await fetch(photo.photoUrl)
      if (!res.ok) throw new Error(`Download failed (${res.status})`)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      toast.success('Download started', { description: fileName })
    } catch (err) {
      toast.error('Download failed', {
        description: err instanceof Error ? err.message : 'Could not download the photo.',
      })
    }
  }

  function resetForm() {
    setFormEventId('')
    setFormSessionId('')
    setFormPhotoUrl('')
    setFormCaption('')
    setFormIsPublic(true)
    setFormIsFavorite(false)
    setFormPhotoDataUrl('')
    setFormFileName('')
    setIsProcessingFile(false)
    setIsDragging(false)
    setUploadMode('file')
  }

  function handleFileSelected(file: File | null | undefined) {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('Unsupported file', { description: 'Please choose an image file (JPG, PNG, GIF or WebP).' })
      return
    }
    if (file.size > 20 * 1024 * 1024) {
      toast.error('File too large', { description: 'Please choose an image smaller than 20 MB.' })
      return
    }
    setIsProcessingFile(true)
    const reader = new FileReader()
    reader.onload = async () => {
      try {
        const rawDataUrl = reader.result as string
        // Preserve transparency for PNG/GIF sources; JPEG is much smaller for photos.
        const outputMime = file.type === 'image/png' || file.type === 'image/gif' ? 'image/png' : 'image/jpeg'
        const processed = await downscaleImage(rawDataUrl, outputMime)
        setFormPhotoDataUrl(processed)
        setFormFileName(file.name)
      } catch (err) {
        toast.error('Error', { description: err instanceof Error ? err.message : 'Failed to process image.' })
      } finally {
        setIsProcessingFile(false)
      }
    }
    reader.onerror = () => {
      setIsProcessingFile(false)
      toast.error('Error', { description: 'Failed to read the selected file.' })
    }
    reader.readAsDataURL(file)
  }

  function handleUpload() {
    if (!formEventId) {
      toast.error('Validation Error', { description: 'Event is required — photos are grouped by event.' })
      return
    }
    if (uploadMode === 'file' && !formPhotoDataUrl) {
      toast.error('Validation Error', { description: 'Please choose a photo file to upload.' })
      return
    }
    if (uploadMode === 'url' && !formPhotoUrl.trim()) {
      toast.error('Validation Error', { description: 'Photo URL is required.' })
      return
    }
    uploadMutation.mutate(
      uploadMode === 'file'
        ? {
            eventId: formEventId,
            sessionId: formSessionId || undefined,
            photoDataUrl: formPhotoDataUrl,
            caption: formCaption.trim() || undefined,
            isPublic: formIsPublic,
            isFavorite: formIsFavorite,
          }
        : {
            eventId: formEventId,
            sessionId: formSessionId || undefined,
            photoUrl: formPhotoUrl.trim(),
            thumbnailUrl: formPhotoUrl.trim(),
            caption: formCaption.trim() || undefined,
            isPublic: formIsPublic,
            isFavorite: formIsFavorite,
          }
    )
  }

  function openDetail(photo: GalleryItem) {
    setSelectedPhoto(photo)
    setDetailOpen(true)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Photo Gallery</h1>
          <p className="text-muted-foreground">Browse and manage photos from all events and sessions.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isSuperAdminRole && (
            <Button
              variant={showDeleted ? 'default' : 'outline'}
              className="gap-2"
              onClick={() => { setShowDeleted((v) => !v); setPage(1) }}
            >
              <Trash2 className="size-4" />
              {showDeleted ? 'Viewing deleted' : 'Show deleted'}
            </Button>
          )}
          <Button
            variant="outline"
            className="gap-2"
            onClick={() => {
              // Metadata index export (not a photo download) — post-event reporting.
              const params = new URLSearchParams()
              if (eventId && eventId !== 'all') params.set('eventId', eventId)
              const qs = params.toString()
              toast.success('Preparing your CSV export…', {
                description: 'The gallery index (event, guest, caption, deletion trail) downloads automatically.',
              })
              window.location.href = `/api/gallery/export${qs ? `?${qs}` : ''}`
            }}
          >
            <Download className="size-4" />
            Export CSV
          </Button>
          <Button onClick={() => setUploadOpen(true)} className="gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white">
            <Upload className="size-4" />
            Upload Photo
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2">
          <Filter className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium text-muted-foreground">Filters:</span>
        </div>
        <Select value={eventId} onValueChange={(val) => { setEventId(val); setSessionId('all'); setPage(1) }}>
          <SelectTrigger className="w-full sm:w-[200px]">
            <SelectValue placeholder="All Events" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Events</SelectItem>
            {events.map((e) => (
              <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={sessionId} onValueChange={(val) => { setSessionId(val); setPage(1) }}>
          <SelectTrigger className="w-full sm:w-[200px]">
            <SelectValue placeholder="All Sessions" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Sessions</SelectItem>
            {sessions.map((s) => (
              <SelectItem key={s.id} value={s.id}>{s.guestName}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        {(eventId !== 'all' || sessionId !== 'all') && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { setEventId('all'); setSessionId('all'); setPage(1) }}
            className="gap-1"
          >
            <X className="size-3" />
            Clear
          </Button>
        )}
      </div>

      {/* Photo Grid */}
      {isLoading ? (
        <div className="columns-2 md:columns-3 lg:columns-4 gap-4 space-y-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Card key={i} className="break-inside-avoid overflow-hidden">
              <Skeleton className="aspect-[4/3] w-full" />
              <div className="p-3 space-y-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </Card>
          ))}
        </div>
      ) : isError ? (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 sm:flex-row sm:items-center"
        >
          <div className="flex items-center gap-2">
            <X className="size-4 shrink-0 text-destructive" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium text-destructive">Failed to load the gallery.</p>
              <p className="text-xs text-destructive/80">
                {galleryError instanceof Error
                  ? galleryError.message
                  : 'An unexpected error occurred while fetching photos.'}
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetchGallery()}
            className="shrink-0"
          >
            Retry
          </Button>
        </div>
      ) : photos.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 px-6 text-center">
            <ImageIcon className="size-12 text-emerald-400/60 mb-4" />
            <h3 className="text-lg font-medium">No photos found</h3>
            <p className="text-sm text-muted-foreground mt-1 max-w-md">
              Photostrips are archived here automatically when a session is finished. You can also add
              photos manually using the button below, or adjust your filters to see more results.
            </p>
            <Button
              onClick={() => setUploadOpen(true)}
              className="mt-4 gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white"
            >
              <Upload className="size-4" />
              Upload Photo
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="columns-2 md:columns-3 lg:columns-4 gap-4 space-y-4">
          {photos.map((photo) => (
            <Card
              key={photo.id}
              className="break-inside-avoid overflow-hidden group cursor-pointer hover:shadow-md transition-shadow"
              onClick={() => openDetail(photo)}
            >
              <div className="relative aspect-[4/3] bg-muted overflow-hidden">
                <PhotoImage
                  thumbnailUrl={photo.thumbnailUrl}
                  photoUrl={photo.photoUrl}
                  caption={photo.caption}
                  className="object-cover w-full h-full group-hover:scale-105 transition-transform duration-300"
                />
                {/* Overlay on hover */}
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors" />
                {/* Favorite button */}
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className={`absolute top-2 right-2 size-8 rounded-full bg-black/40 hover:bg-black/60 ${
                          photo.isFavorite ? 'text-red-400' : 'text-white/70'
                        }`}
                        onClick={(e) => {
                          e.stopPropagation()
                          favoriteMutation.mutate({ id: photo.id, isFavorite: !photo.isFavorite })
                        }}
                      >
                        <Heart className={`size-4 ${photo.isFavorite ? 'fill-current' : ''}`} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{photo.isFavorite ? 'Remove from favorites' : 'Add to favorites'}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
                {/* Public/Private badge */}
                <Badge
                  variant="secondary"
                  className={`absolute top-2 left-2 text-xs gap-1 ${
                    photo.isPublic ? 'bg-green-500/80 text-white' : 'bg-gray-500/80 text-white'
                  }`}
                >
                  {photo.isPublic ? <Globe className="size-3" /> : <Lock className="size-3" />}
                  {photo.isPublic ? 'Public' : 'Private'}
                </Badge>
                {/* Soft-deleted badge (visible in the SUPER_ADMIN permanent log view) */}
                {photo.deletedAt && (
                  <Badge
                    variant="destructive"
                    className="absolute top-2 left-1/2 -translate-x-1/2 text-xs gap-1"
                  >
                    <Trash2 className="size-3" />
                    Deleted
                  </Badge>
                )}
                {/* Action buttons: download for everyone; delete for staff; restore for SUPER_ADMIN */}
                <div
                  className="absolute bottom-2 left-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity"
                  onClick={(e) => e.stopPropagation()}
                >
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 rounded-full bg-black/40 hover:bg-black/60 text-white/70"
                          onClick={() => downloadPhoto(photo)}
                          aria-label="Download photo"
                        >
                          <Download className="size-4" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Download photo</TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                  {photo.deletedAt ? (
                    isSuperAdminRole && (
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8 rounded-full bg-black/40 hover:bg-black/60 text-white/70"
                              onClick={() => restoreMutation.mutate(photo.id)}
                              aria-label="Restore photo"
                            >
                              <RotateCcw className="size-4" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Restore photo</TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    )
                  ) : (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8 rounded-full bg-black/40 hover:bg-black/60 text-white/70"
                            onClick={() => deleteMutation.mutate(photo.id)}
                            aria-label="Delete photo"
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Delete (hidden, kept for super admin log)</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  )}
                </div>
              </div>
              <CardContent className="p-3">
                {photo.caption && (
                  <p className="text-sm font-medium truncate">{photo.caption}</p>
                )}
                <div className="flex items-center justify-between mt-1">
                  <p className="text-xs text-muted-foreground truncate">{photo.event.name}</p>
                  {photo.gallerySession && (
                    <p className="text-xs text-muted-foreground truncate ml-2">{photo.gallerySession.guestName}</p>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 pt-4">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {page} of {totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      )}

      {/* Upload Photo Dialog */}
      <Dialog open={uploadOpen} onOpenChange={(open) => { if (!open) resetForm(); setUploadOpen(open) }}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>Upload Photo</DialogTitle>
            <DialogDescription>Add a new photo to the gallery.</DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[70vh]">
            <div className="grid gap-4 py-4 px-1">
              <div className="grid gap-2">
                <Label htmlFor="upload-event">Event *</Label>
                {events.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-muted-foreground/30 bg-muted/40 p-3 text-xs text-muted-foreground">
                    No events found yet. Create an event first — photos are grouped by event, so at
                    least one event is needed before uploading.
                  </div>
                ) : (
                  <>
                    <Select value={formEventId} onValueChange={(val) => { setFormEventId(val); setFormSessionId('') }}>
                      <SelectTrigger className="w-full max-w-full">
                        <SelectValue placeholder="Select an event" />
                      </SelectTrigger>
                      <SelectContent>
                        {events.map((e) => (
                          <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">Event is required — photos are grouped by event.</p>
                  </>
                )}
              </div>

              <div className="grid gap-2">
                <Label htmlFor="upload-session">Session (optional)</Label>
                <Select value={formSessionId} onValueChange={setFormSessionId} disabled={!formEventId}>
                  <SelectTrigger className="w-full max-w-full">
                    <SelectValue placeholder={formEventId ? 'Select a session' : 'Select an event first'} />
                  </SelectTrigger>
                  <SelectContent>
                    {formSessions.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.guestName}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label>Photo source *</Label>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setUploadMode('file')}
                    className={`gap-1.5 ${uploadMode === 'file' ? 'bg-background shadow-sm' : 'text-muted-foreground'}`}
                  >
                    <ImagePlus className="size-4" />
                    Upload file
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setUploadMode('url')}
                    className={`gap-1.5 ${uploadMode === 'url' ? 'bg-background shadow-sm' : 'text-muted-foreground'}`}
                  >
                    <Link2 className="size-4" />
                    Paste URL
                  </Button>
                </div>
              </div>

              {uploadMode === 'file' ? (
                <div className="grid gap-2">
                  <Label htmlFor="upload-file">Photo file *</Label>
                  <input
                    ref={fileInputRef}
                    id="upload-file"
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      handleFileSelected(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                  {formPhotoDataUrl ? (
                    <div className="relative overflow-hidden rounded-lg border">
                      <img
                        src={formPhotoDataUrl}
                        alt="Selected photo preview"
                        className="max-h-48 w-full bg-muted object-contain"
                      />
                      <Button
                        variant="destructive"
                        size="icon"
                        className="absolute top-2 right-2 size-8"
                        onClick={() => { setFormPhotoDataUrl(''); setFormFileName('') }}
                        aria-label="Remove selected photo"
                      >
                        <X className="size-4" />
                      </Button>
                      <p className="truncate bg-background p-2 text-xs text-muted-foreground">{formFileName}</p>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
                      onDragLeave={(e) => { e.preventDefault(); setIsDragging(false) }}
                      onDrop={(e) => {
                        e.preventDefault()
                        setIsDragging(false)
                        handleFileSelected(e.dataTransfer.files?.[0])
                      }}
                      className={`flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors hover:bg-muted/50 ${
                        isDragging ? 'border-emerald-500 bg-emerald-500/5' : 'border-muted-foreground/25'
                      }`}
                    >
                      {isProcessingFile ? (
                        <Loader2 className="size-6 animate-spin text-emerald-600" />
                      ) : (
                        <ImagePlus className="size-6 text-emerald-600" />
                      )}
                      <span className="text-sm font-medium">
                        {isProcessingFile ? 'Processing image…' : 'Click to choose an image, or drag and drop here'}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        JPG, PNG, GIF or WebP — automatically resized to max 1600px
                      </span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid gap-2">
                  <Label htmlFor="upload-url">Photo URL *</Label>
                  <Input
                    id="upload-url"
                    placeholder="https://example.com/photo.jpg"
                    value={formPhotoUrl}
                    onChange={(e) => setFormPhotoUrl(e.target.value)}
                  />
                </div>
              )}

              <div className="grid gap-2">
                <Label htmlFor="upload-caption">Caption</Label>
                <Input
                  id="upload-caption"
                  placeholder="A caption for the photo"
                  value={formCaption}
                  onChange={(e) => setFormCaption(e.target.value)}
                />
              </div>

              <div className="flex items-center justify-between">
                <Label htmlFor="upload-public">Public</Label>
                <Switch
                  id="upload-public"
                  checked={formIsPublic}
                  onCheckedChange={setFormIsPublic}
                />
              </div>

              <div className="flex items-center justify-between">
                <Label htmlFor="upload-favorite">Favorite</Label>
                <Switch
                  id="upload-favorite"
                  checked={formIsFavorite}
                  onCheckedChange={setFormIsFavorite}
                />
              </div>
            </div>
          </ScrollArea>
          <DialogFooter>
            <Button variant="outline" onClick={() => { resetForm(); setUploadOpen(false) }}>
              Cancel
            </Button>
            <Button
              onClick={handleUpload}
              disabled={
                uploadMutation.isPending ||
                isProcessingFile ||
                !formEventId ||
                (uploadMode === 'file' ? !formPhotoDataUrl : !formPhotoUrl.trim())
              }
              className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white"
            >
              {uploadMutation.isPending ? 'Uploading...' : 'Upload'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Photo Detail Dialog */}
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="sm:max-w-[600px]">
          {selectedPhoto && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Eye className="size-5" />
                  Photo Details
                </DialogTitle>
                <DialogDescription>
                  {selectedPhoto.caption || 'No caption provided'}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="relative aspect-[4/3] bg-muted rounded-lg overflow-hidden">
                  <PhotoImage
                    thumbnailUrl={selectedPhoto.thumbnailUrl}
                    photoUrl={selectedPhoto.photoUrl}
                    caption={selectedPhoto.caption}
                    altLabel="Gallery photo"
                    className="object-contain w-full h-full"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <span className="text-muted-foreground">Event</span>
                    <p className="font-medium">{selectedPhoto.event.name}</p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Session</span>
                    <p className="font-medium">{selectedPhoto.gallerySession?.guestName ?? 'None'}</p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Visibility</span>
                    <div className="mt-1">
                      <Badge variant={selectedPhoto.isPublic ? 'default' : 'secondary'} className="gap-1">
                        {selectedPhoto.isPublic ? <Globe className="size-3" /> : <Lock className="size-3" />}
                        {selectedPhoto.isPublic ? 'Public' : 'Private'}
                      </Badge>
                    </div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Favorite</span>
                    <div className="mt-1">
                      <Badge variant={selectedPhoto.isFavorite ? 'default' : 'secondary'} className="gap-1">
                        <Heart className={`size-3 ${selectedPhoto.isFavorite ? 'fill-current' : ''}`} />
                        {selectedPhoto.isFavorite ? 'Yes' : 'No'}
                      </Badge>
                    </div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Created</span>
                    <p className="font-medium">{format(new Date(selectedPhoto.createdAt), 'PPpp')}</p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Relative</span>
                    <p className="font-medium">{formatDistanceToNow(new Date(selectedPhoto.createdAt), { addSuffix: true })}</p>
                  </div>
                  {selectedPhoto.deletedAt && (
                    <div className="col-span-2">
                      <span className="text-muted-foreground">Deleted</span>
                      <p className="font-medium text-destructive">
                        {format(new Date(selectedPhoto.deletedAt), 'PPpp')}
                        {selectedPhoto.deletedBy ? ` by ${selectedPhoto.deletedBy}` : ''}
                      </p>
                    </div>
                  )}
                </div>
                {/* Detail dialog actions */}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    className="gap-2"
                    onClick={() => downloadPhoto(selectedPhoto)}
                  >
                    <Download className="size-4" />
                    Download
                  </Button>
                  {selectedPhoto.deletedAt ? (
                    isSuperAdminRole && (
                      <Button
                        variant="outline"
                        className="gap-2"
                        onClick={() => restoreMutation.mutate(selectedPhoto.id)}
                        disabled={restoreMutation.isPending}
                      >
                        <RotateCcw className="size-4" />
                        Restore
                      </Button>
                    )
                  ) : (
                    <Button
                      variant="destructive"
                      className="gap-2"
                      onClick={() => deleteMutation.mutate(selectedPhoto.id)}
                      disabled={deleteMutation.isPending}
                    >
                      <Trash2 className="size-4" />
                      Delete
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

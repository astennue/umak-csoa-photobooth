'use client'

import { useState, useMemo, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import { useAppStore } from '@/lib/store'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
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
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui/tabs'
import { Switch } from '@/components/ui/switch'
import {
  ListOrdered,
  Plus,
  LayoutGrid,
  TableIcon,
  Bell,
  Play,
  CheckCircle2,
  SkipForward,
  XCircle,
  Clock,
  User,
  Mail,
  Phone,
  Radio,
  Megaphone,
  ChevronUp,
  ChevronDown,
  Download,
} from 'lucide-react'
import {
  QUEUE_TRANSITIONS as STATUS_TRANSITIONS,
  QUEUE_STATUS_LABELS as STATUS_LABELS,
} from '@/lib/status'

// --- Types ---
interface QueueEvent {
  id: string
  name: string
}

interface QueueSession {
  id: string
  guestName: string
}

interface QueueEntry {
  id: string
  eventId: string
  sessionId: string | null
  position: number
  status: string
  name: string
  email: string | null
  phone: string | null
  notifiedAt: string | null
  activatedAt: string | null
  completedAt: string | null
  createdAt: string
  event: QueueEvent
  queueSession: QueueSession | null
}

interface EventOption {
  id: string
  name: string
}

interface PaginatedResponse {
  success: boolean
  data: QueueEntry[]
  total: number
  page: number
  limit: number
}

// --- Status helpers ---
// STATUS_TRANSITIONS / STATUS_LABELS are imported from '@/lib/status'
// (single source of truth shared with the API routes).

const BOARD_COLUMNS = [
  { key: 'WAITING', label: 'Waiting', statuses: ['WAITING', 'NOTIFIED'] },
  { key: 'ACTIVE', label: 'Active', statuses: ['ACTIVE'] },
  { key: 'COMPLETED', label: 'Completed', statuses: ['COMPLETED', 'SKIPPED', 'CANCELLED'] },
]

// localStorage key for the "Auto-notify next guest" toggle (default: off)
const AUTO_NOTIFY_KEY = 'umak-queue-auto-notify-next'
// Fetch limit for the queue board (server caps at 200)
const QUEUE_FETCH_LIMIT = 200

function QueueStatusBadge({ status }: { status: string }) {
  const colorClasses: Record<string, string> = {
    WAITING: 'bg-amber-100 text-amber-700 hover:bg-amber-100 dark:bg-amber-900/30 dark:text-amber-400 border border-amber-300 dark:border-amber-700',
    NOTIFIED: 'bg-cyan-100 text-cyan-700 hover:bg-cyan-100 dark:bg-cyan-900/30 dark:text-cyan-400 border border-cyan-300 dark:border-cyan-700',
    ACTIVE: 'bg-emerald-100 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-700',
    COMPLETED: 'bg-slate-100 text-slate-600 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 border border-slate-300 dark:border-slate-600',
    SKIPPED: 'bg-orange-100 text-orange-700 hover:bg-orange-100 dark:bg-orange-900/30 dark:text-orange-400 border border-orange-300 dark:border-orange-700',
    CANCELLED: 'bg-red-100 text-red-700 hover:bg-red-100 dark:bg-red-900/30 dark:text-red-400 border border-red-300 dark:border-red-700',
  }

  return (
    <Badge variant="secondary" className={colorClasses[status] || ''}>
      {STATUS_LABELS[status] || status}
    </Badge>
  )
}

// --- Time waiting helper ---
function getTimeWaiting(createdAt: string, completedAt: string | null, status: string): string {
  const end = completedAt
    ? new Date(completedAt)
    : new Date()
  const start = new Date(createdAt)
  const diffMs = end.getTime() - start.getTime()

  if (diffMs < 0) return '0m'
  const minutes = Math.floor(diffMs / 60000)
  const hours = Math.floor(minutes / 60)

  if (hours > 0) return `${hours}h ${minutes % 60}m`
  return `${minutes}m`
}

// --- Form state ---
interface QueueFormData {
  eventId: string
  name: string
  email: string
  phone: string
}

const emptyForm: QueueFormData = {
  eventId: '',
  name: '',
  email: '',
  phone: '',
}

// --- Reorder helpers ---
// Entries that can be reordered: anything still waiting in line (WAITING or
// NOTIFIED) — once active/completed the position is locked in.
function isReorderable(entry: QueueEntry): boolean {
  return entry.status === 'WAITING' || entry.status === 'NOTIFIED'
}

// 44px (h-11) square icon buttons keep the reorder controls touch-friendly.
function ReorderButtons({
  entry,
  onMove,
  canMoveUp,
  canMoveDown,
  disabled,
}: {
  entry: QueueEntry
  onMove: (entry: QueueEntry, dir: 1 | -1) => void
  canMoveUp: boolean
  canMoveDown: boolean
  disabled: boolean
}) {
  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        aria-label={`Move ${entry.name} up in queue`}
        title="Move up"
        disabled={!canMoveUp || disabled}
        onClick={() => onMove(entry, -1)}
        className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:pointer-events-none disabled:opacity-30"
      >
        <ChevronUp className="size-4" />
      </button>
      <button
        type="button"
        aria-label={`Move ${entry.name} down in queue`}
        title="Move down"
        disabled={!canMoveDown || disabled}
        onClick={() => onMove(entry, 1)}
        className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:pointer-events-none disabled:opacity-30"
      >
        <ChevronDown className="size-4" />
      </button>
    </div>
  )
}

// --- Per-entry action buttons (shared by table view + mobile card list) ---
// variant "table": right-aligned, compact, labels hidden below xl (desktop parity)
// variant "card" : wrapped row with always-visible labels (mobile card list)
function QueueEntryActions({
  entry,
  onStatusChange,
  variant = 'table',
}: {
  entry: QueueEntry
  onStatusChange: (id: string, status: string) => void
  variant?: 'table' | 'card'
}) {
  const transitions = STATUS_TRANSITIONS[entry.status] || []
  if (transitions.length === 0) {
    return <span className="text-xs text-muted-foreground">—</span>
  }
  const labelClass = variant === 'table' ? 'hidden xl:inline' : ''
  return (
    <div
      className={
        variant === 'table'
          ? 'flex items-center justify-end gap-1'
          : 'flex flex-wrap items-center gap-1.5'
      }
    >
      {transitions.includes('NOTIFIED') && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1 border-cyan-300 text-cyan-700 hover:bg-cyan-50 dark:border-cyan-700 dark:text-cyan-400 dark:hover:bg-cyan-950"
          onClick={() => onStatusChange(entry.id, 'NOTIFIED')}
        >
          <Bell className="size-3" />
          <span className={labelClass}>Notify</span>
        </Button>
      )}
      {transitions.includes('ACTIVE') && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1 border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-400 dark:hover:bg-emerald-950"
          onClick={() => onStatusChange(entry.id, 'ACTIVE')}
        >
          <Play className="size-3" />
          <span className={labelClass}>Activate</span>
        </Button>
      )}
      {transitions.includes('COMPLETED') && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1 border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-400 dark:hover:bg-slate-800"
          onClick={() => onStatusChange(entry.id, 'COMPLETED')}
        >
          <CheckCircle2 className="size-3" />
          <span className={labelClass}>Complete</span>
        </Button>
      )}
      {transitions.includes('SKIPPED') && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1 border-orange-300 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-400 dark:hover:bg-orange-950"
          onClick={() => onStatusChange(entry.id, 'SKIPPED')}
        >
          <SkipForward className="size-3" />
          <span className={labelClass}>Skip</span>
        </Button>
      )}
      {transitions.includes('CANCELLED') && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1 border-red-300 text-red-700 hover:bg-red-50 dark:border-red-700 dark:text-red-400 dark:hover:bg-red-950"
          onClick={() => onStatusChange(entry.id, 'CANCELLED')}
        >
          <XCircle className="size-3" />
          <span className={labelClass}>Cancel</span>
        </Button>
      )}
    </div>
  )
}

// --- Queue Card for Board View ---
function QueueCard({
  entry,
  onStatusChange,
  onGoLive,
  goLivePending,
  onMove,
  canMoveUp,
  canMoveDown,
  reorderPending,
}: {
  entry: QueueEntry
  onStatusChange: (id: string, status: string) => void
  onGoLive: (entry: QueueEntry) => void
  goLivePending: boolean
  onMove: (entry: QueueEntry, dir: 1 | -1) => void
  canMoveUp: boolean
  canMoveDown: boolean
  reorderPending: boolean
}) {
  const transitions = STATUS_TRANSITIONS[entry.status] || []
  const isTerminal = transitions.length === 0

  return (
    <Card className="mb-3 shadow-sm hover:shadow-md transition-shadow">
      <CardContent className="p-3">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-sm truncate">{entry.name}</p>
            <div className="flex items-center gap-1">
              <p className="text-xs text-muted-foreground">#{entry.position}</p>
              {isReorderable(entry) && (
                <ReorderButtons
                  entry={entry}
                  onMove={onMove}
                  canMoveUp={canMoveUp}
                  canMoveDown={canMoveDown}
                  disabled={reorderPending}
                />
              )}
            </div>
          </div>
          <QueueStatusBadge status={entry.status} />
        </div>

        {entry.email && (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
            <Mail className="size-3 shrink-0" />
            <span className="truncate">{entry.email}</span>
          </div>
        )}
        {entry.phone && (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
            <Phone className="size-3 shrink-0" />
            <span>{entry.phone}</span>
          </div>
        )}
        {entry.queueSession && (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
            <User className="size-3 shrink-0" />
            <span className="truncate">Session: {entry.queueSession.guestName}</span>
          </div>
        )}

        <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-3">
          <Clock className="size-3 shrink-0" />
          <span>Waiting: {getTimeWaiting(entry.createdAt, entry.completedAt, entry.status)}</span>
        </div>

        {/* Action Buttons */}
        {!isTerminal && (
          <div className="flex flex-wrap gap-1.5">
            {transitions.includes('ACTIVE') && (
              <Button
                size="sm"
                className="h-7 text-xs gap-1 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white"
                disabled={goLivePending}
                onClick={() => onGoLive(entry)}
              >
                <Radio className="size-3" />
                Go Live
              </Button>
            )}
            {transitions.includes('NOTIFIED') && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1 border-cyan-300 text-cyan-700 hover:bg-cyan-50 dark:border-cyan-700 dark:text-cyan-400 dark:hover:bg-cyan-950"
                onClick={() => onStatusChange(entry.id, 'NOTIFIED')}
              >
                <Bell className="size-3" />
                Notify
              </Button>
            )}
            {transitions.includes('ACTIVE') && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1 border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-400 dark:hover:bg-emerald-950"
                onClick={() => onStatusChange(entry.id, 'ACTIVE')}
              >
                <Play className="size-3" />
                Activate
              </Button>
            )}
            {transitions.includes('COMPLETED') && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1 border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-400 dark:hover:bg-slate-800"
                onClick={() => onStatusChange(entry.id, 'COMPLETED')}
              >
                <CheckCircle2 className="size-3" />
                Complete
              </Button>
            )}
            {transitions.includes('SKIPPED') && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1 border-orange-300 text-orange-700 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-400 dark:hover:bg-orange-950"
                onClick={() => onStatusChange(entry.id, 'SKIPPED')}
              >
                <SkipForward className="size-3" />
                Skip
              </Button>
            )}
            {transitions.includes('CANCELLED') && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1 border-red-300 text-red-700 hover:bg-red-50 dark:border-red-700 dark:text-red-400 dark:hover:bg-red-950"
                onClick={() => onStatusChange(entry.id, 'CANCELLED')}
              >
                <XCircle className="size-3" />
                Cancel
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// --- Main Component ---
export default function QueuePage() {
  const queryClient = useQueryClient()
  const store = useAppStore()
  const { selectedEventId } = useAppStore()
  const { data: session } = useSession()
  const currentRole = (session?.user as any)?.role as string | undefined
  const currentOrgId = (session?.user as any)?.organizationId as string | undefined

  // Filters & View
  const [eventFilter, setEventFilter] = useState<string>('all')
  const [viewMode, setViewMode] = useState<'board' | 'table'>('board')
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<QueueFormData>(emptyForm)
  const [submitting, setSubmitting] = useState(false)
  const [goLivePending, setGoLivePending] = useState(false)

  // Auto-notify next guest toggle (persisted in localStorage, default off)
  const [autoNotifyNext, setAutoNotifyNext] = useState(false)
  useEffect(() => {
    try {
      setAutoNotifyNext(localStorage.getItem(AUTO_NOTIFY_KEY) === 'true')
    } catch {
      // ignore
    }
  }, [])

  function handleToggleAutoNotify(checked: boolean) {
    setAutoNotifyNext(checked)
    try {
      localStorage.setItem(AUTO_NOTIFY_KEY, String(checked))
    } catch {
      // ignore
    }
  }

  // Build query params — fetch up to 200 entries for the board view
  const queryParams = new URLSearchParams()
  queryParams.set('page', '1')
  queryParams.set('limit', String(QUEUE_FETCH_LIMIT))
  const activeEventId = eventFilter === 'all' ? (selectedEventId || '') : eventFilter
  if (activeEventId) queryParams.set('eventId', activeEventId)
  if (currentRole) queryParams.set('userRole', currentRole)
  if (currentOrgId) queryParams.set('userOrgId', currentOrgId)

  // Fetch queue entries
  const { data: queueData, isLoading: queueLoading, isError: queueError, refetch: refetchQueue } = useQuery<PaginatedResponse>({
    queryKey: ['queue', activeEventId, currentRole, currentOrgId],
    queryFn: () => fetch(`/api/queue?${queryParams.toString()}`).then(r => r.json()),
    retry: 2,
    // Keep multiple operators' boards in sync (polling; no socket.io needed)
    refetchInterval: 15000,
  })

  // Fetch events for dropdowns - scoped to org
  const eventsParams = new URLSearchParams({ limit: '100' })
  if (currentRole) eventsParams.set('userRole', currentRole)
  if (currentOrgId) eventsParams.set('userOrgId', currentOrgId)

  const { data: eventsData } = useQuery<{ success: boolean; data: EventOption[] }>({
    queryKey: ['events-list', currentRole, currentOrgId],
    queryFn: () => fetch(`/api/events?${eventsParams.toString()}`).then(r => r.json()),
    retry: 2,
  })

  const events = eventsData?.data || []
  const entries = queueData?.data || []

  // Group entries for board view
  const boardGroups = useMemo(() => {
    const groups: Record<string, QueueEntry[]> = {
      WAITING: [],
      ACTIVE: [],
      COMPLETED: [],
    }
    entries.forEach((entry) => {
      if (entry.status === 'WAITING' || entry.status === 'NOTIFIED') {
        groups.WAITING.push(entry)
      } else if (entry.status === 'ACTIVE') {
        groups.ACTIVE.push(entry)
      } else {
        groups.COMPLETED.push(entry)
      }
    })
    return groups
  }, [entries])

  // Mutations
  const createMutation = useMutation({
    mutationFn: (data: QueueFormData) =>
      fetch('/api/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, userRole: currentRole, userOrgId: currentOrgId }),
      }).then(r => r.json()),
    onSuccess: (res) => {
      if (res.success) {
        toast.success('Added to queue', { description: `${res.data.name} has been added to the queue at position #${res.data.position}.` })
        queryClient.invalidateQueries({ queryKey: ['queue'] })
        setCreateOpen(false)
        setForm(emptyForm)
      } else {
        toast.error('Error', { description: res.error || 'Failed to add to queue' })
      }
      setSubmitting(false)
    },
    onError: () => {
      toast.error('Error', { description: 'Failed to add to queue' })
      setSubmitting(false)
    },
  })

  const patchStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      fetch(`/api/queue/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      }).then(r => r.json()),
    onSuccess: (res, variables) => {
      if (res.success) {
        toast.success('Status updated', { description: `Queue entry updated to ${STATUS_LABELS[res.data.status] || res.data.status}.` })
        queryClient.invalidateQueries({ queryKey: ['queue'] })
        // Auto-advance: when an entry is completed and auto-notify is enabled,
        // call the next guest for the currently selected event.
        if (variables?.status === 'COMPLETED' && autoNotifyNext && activeEventId) {
          callNextMutation.mutate()
        }
      } else {
        toast.error('Error', { description: res.error || 'Failed to update status' })
      }
    },
    onError: () => {
      toast.error('Error', { description: 'Failed to update status' })
    },
  })

  // Call Next: notify the lowest-position WAITING guest for the selected event
  const callNextMutation = useMutation({
    mutationFn: () =>
      fetch('/api/queue/call-next', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: activeEventId }),
      }).then(r => r.json()),
    onSuccess: (res) => {
      if (res.success) {
        // Surface the email notification result so staff know whether the
        // guest actually received the "you're next" email or only saw the
        // on-screen status change.
        const emailSent = res.data?.emailSent === true
        const emailError = res.data?.emailError
        if (emailSent) {
          toast.success('Next guest called', {
            description: `${res.data.name} is notified (position #${res.data.position}) — a notification email was sent. Use Go Live to start their session.`,
          })
        } else {
          toast.warning('Next guest called — email not sent', {
            description: `${res.data.name} is notified (position #${res.data.position}).${emailError ? ` Email: ${emailError}` : ' Email delivery is not configured — set up SMTP or Resend in Email Settings.'} Use Go Live to start their session.`,
          })
        }
        queryClient.invalidateQueries({ queryKey: ['queue'] })
      } else {
        toast.error('Error', { description: res.error || 'Failed to call next guest' })
      }
    },
    onError: () => {
      toast.error('Error', { description: 'Failed to call next guest' })
    },
  })

  // Reorder: swap positions with the adjacent waiting entry via PUT (position)
  const reorderMutation = useMutation({
    mutationFn: async ({ a, b }: { a: QueueEntry; b: QueueEntry }) => {
      const resA = await fetch(`/api/queue/${a.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ position: b.position }),
      }).then(r => r.json())
      if (!resA.success) throw new Error(resA.error || 'Failed to reorder queue')
      const resB = await fetch(`/api/queue/${b.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ position: a.position }),
      }).then(r => r.json())
      if (!resB.success) throw new Error(resB.error || 'Failed to reorder queue')
      return true
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['queue'] })
    },
    onError: (err: Error) => {
      toast.error('Error', { description: err.message || 'Failed to reorder queue' })
      queryClient.invalidateQueries({ queryKey: ['queue'] })
    },
  })

  // Handlers
  function handleCreate() {
    if (!form.eventId || !form.name.trim()) {
      toast.error('Validation Error', { description: 'Event and Name are required.' })
      return
    }
    setSubmitting(true)
    createMutation.mutate(form)
  }

  function handleStatusChange(id: string, status: string) {
    patchStatusMutation.mutate({ id, status })
  }

  // Find the adjacent waiting entry (same event, WAITING/NOTIFIED) in `dir`
  // direction for a position swap.
  function getReorderNeighbor(entry: QueueEntry, dir: 1 | -1): QueueEntry | null {
    const peers = entries
      .filter((e) => e.eventId === entry.eventId && isReorderable(e))
      .sort((a, b) => a.position - b.position)
    const idx = peers.findIndex((e) => e.id === entry.id)
    if (idx === -1) return null
    return peers[idx + dir] || null
  }

  function handleMove(entry: QueueEntry, dir: 1 | -1) {
    const neighbor = getReorderNeighbor(entry, dir)
    if (!neighbor) return
    reorderMutation.mutate({ a: entry, b: neighbor })
  }

  // Start Next Guest: atomically create an IN_PROGRESS session for the guest and
  // mark the queue entry ACTIVE via a single go-live endpoint (previously this
  // was two separate requests that could leave an orphan session behind).
  async function handleGoLive(entry: QueueEntry) {
    setGoLivePending(true)
    try {
      const res = await fetch(`/api/queue/${entry.id}/go-live`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const json = await res.json()
      if (!json.success) {
        toast.error('Error', { description: json.error || 'Failed to start guest session' })
        return
      }
      const { session } = json.data as { session: any; entry: any }

      // Set app context and navigate to the live display
      store.setActiveSession({
        id: session.id,
        guestName: session.guestName,
        guestEmail: session.guestEmail ?? null,
        eventId: session.eventId,
        templateId: session.templateId ?? null,
      })
      if (session.templateId) {
        store.setSelectedTemplateId(session.templateId)
      }
      store.setSelectedEventId(session.eventId)
      queryClient.invalidateQueries({ queryKey: ['queue'] })
      queryClient.invalidateQueries({ queryKey: ['sessions'] })
      toast.success('Guest is live!', { description: `Session for "${session.guestName}" started — opening Live Display.` })
      store.setCurrentPage('live-display')
    } catch {
      toast.error('Error', { description: 'Failed to start guest session' })
    } finally {
      setGoLivePending(false)
    }
  }

  function formatDate(dateStr: string | null) {
    if (!dateStr) return '—'
    return new Date(dateStr).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  // Column header color helper
  const columnHeaderColors: Record<string, string> = {
    WAITING: 'border-amber-300 dark:border-amber-700',
    ACTIVE: 'border-emerald-300 dark:border-emerald-700',
    COMPLETED: 'border-slate-300 dark:border-slate-600',
  }

  const columnCountBg: Record<string, string> = {
    WAITING: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
    ACTIVE: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
    COMPLETED: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Queue</h1>
          <p className="text-muted-foreground">Manage the photo session queue for your events.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => {
              // Export honors the active event filter — what you see is what you get.
              const params = new URLSearchParams()
              const scopeId = activeEventId || (eventFilter !== 'all' ? eventFilter : '')
              if (scopeId) params.set('eventId', scopeId)
              const qs = params.toString()
              toast.success('Preparing your CSV export…', {
                description: 'The download starts automatically and respects your current filters.',
              })
              window.location.href = `/api/queue/export${qs ? `?${qs}` : ''}`
            }}
          >
            <Download className="size-4 mr-2" />
            Export CSV
          </Button>
          <Button onClick={() => { setForm(emptyForm); setCreateOpen(true) }} className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white">
            <Plus className="size-4 mr-2" />
            Add to Queue
          </Button>
        </div>
      </div>

      {/* Filters & View Toggle */}
      <Card className="border-l-4 border-l-emerald-500">
        <CardContent className="p-4 space-y-4">
          {/* Call Next + Auto-notify controls */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
            <div className="flex items-center gap-3 flex-wrap">
              <Button
                onClick={() => callNextMutation.mutate()}
                disabled={!activeEventId || callNextMutation.isPending}
                className="h-11 gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white"
                aria-label="Call the next guest to the booth"
              >
                <Megaphone className="size-4" />
                Call Next Guest
              </Button>
              <div className="flex items-center gap-2">
                <Switch
                  id="auto-notify-next"
                  checked={autoNotifyNext}
                  onCheckedChange={handleToggleAutoNotify}
                  aria-label="Automatically notify the next guest when the active guest completes"
                />
                <Label
                  htmlFor="auto-notify-next"
                  className="text-xs text-muted-foreground cursor-pointer select-none"
                >
                  Auto-notify next guest
                </Label>
              </div>
            </div>
            {!activeEventId && (
              <p className="text-xs text-muted-foreground">Select an event to call the next guest.</p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-4 items-end">
            <div className="flex-1 min-w-0">
              <Label className="text-xs text-muted-foreground mb-1.5 block">Event</Label>
              <Select value={eventFilter} onValueChange={setEventFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="All Events" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Events</SelectItem>
                  {events.map((e) => (
                    <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Tabs value={viewMode} onValueChange={(v) => setViewMode(v as 'board' | 'table')} className="shrink-0">
              <TabsList className="h-9">
                <TabsTrigger value="board" className="gap-1.5 px-3">
                  <LayoutGrid className="size-3.5" />
                  Board
                </TabsTrigger>
                <TabsTrigger value="table" className="gap-1.5 px-3">
                  <TableIcon className="size-3.5" />
                  Table
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </CardContent>
      </Card>

      {/* Truncation hint — the board fetches up to 200 entries per event */}
      {queueData && queueData.total > entries.length && (
        <p className="text-xs text-muted-foreground">
          Showing first {entries.length} of {queueData.total} queue entries — use the event filter to narrow the list.
        </p>
      )}

      {/* Board View */}
      {viewMode === 'board' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {BOARD_COLUMNS.map((col) => {
            const colEntries = boardGroups[col.key] || []
            return (
              <div key={col.key} className="flex flex-col">
                <div className={`flex items-center justify-between mb-3 pb-2 border-b-2 ${columnHeaderColors[col.key]}`}>
                  <h3 className="font-semibold text-sm">{col.label}</h3>
                  <Badge variant="secondary" className={columnCountBg[col.key]}>
                    {colEntries.length}
                  </Badge>
                </div>
                <div className="flex-1 min-h-0">
                  {queueLoading ? (
                    <div className="space-y-3">
                      {Array.from({ length: 3 }).map((_, i) => (
                        <Skeleton key={i} className="h-28 w-full rounded-lg" />
                      ))}
                    </div>
                  ) : queueError ? (
                    <div className="flex flex-col items-center justify-center py-8 gap-3">
                      <p className="text-sm text-destructive">Failed to load queue.</p>
                      <Button variant="outline" size="sm" onClick={() => refetchQueue()}>
                        Retry
                      </Button>
                    </div>
                  ) : colEntries.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-8">
                      <div className="flex size-10 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/30 mb-2">
                        <ListOrdered className="size-5 text-emerald-600 dark:text-emerald-400" />
                      </div>
                      <p className="text-sm text-muted-foreground">No entries</p>
                    </div>
                  ) : (
                    <div className="max-h-[60vh] overflow-y-auto pr-1 space-y-0 scrollbar-thin">
                      {colEntries.map((entry) => (
                        <QueueCard
                          key={entry.id}
                          entry={entry}
                          onStatusChange={handleStatusChange}
                          onGoLive={handleGoLive}
                          goLivePending={goLivePending}
                          onMove={handleMove}
                          canMoveUp={!!getReorderNeighbor(entry, -1)}
                          canMoveDown={!!getReorderNeighbor(entry, 1)}
                          reorderPending={reorderMutation.isPending}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Table View */}
      {viewMode === 'table' && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ListOrdered className="size-4" />
              Queue Entries
              {queueData && (
                <span className="text-muted-foreground font-normal text-sm">
                  ({queueData.total} total)
                </span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {queueLoading ? (
              <div className="p-6 space-y-3">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : queueError ? (
              <div className="p-6 flex flex-col items-center gap-3">
                <p className="text-sm text-destructive">Failed to load queue entries.</p>
                <Button variant="outline" size="sm" onClick={() => refetchQueue()}>
                  Retry
                </Button>
              </div>
            ) : entries.length === 0 ? (
              <div className="p-6 text-center text-muted-foreground">
                <div className="flex size-10 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/30 mb-2 mx-auto">
                  <ListOrdered className="size-5 text-emerald-600 dark:text-emerald-400" />
                </div>
                <p className="text-muted-foreground">No queue entries found.</p>
                <p className="text-sm">Add someone to the queue to get started.</p>
              </div>
            ) : (
              <>
              {/* Table (md and up) — mobile gets the card list below */}
              <div className="hidden md:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16">#</TableHead>
                      <TableHead className="w-28">Order</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead className="hidden md:table-cell">Email</TableHead>
                      <TableHead className="hidden lg:table-cell">Phone</TableHead>
                      <TableHead>Event</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="hidden md:table-cell">Wait Time</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {entries.map((entry) => {
                      const transitions = STATUS_TRANSITIONS[entry.status] || []
                      const isTerminal = transitions.length === 0
                      return (
                        <TableRow key={entry.id} className="hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20">
                          <TableCell className="font-mono text-muted-foreground">
                            {entry.position}
                          </TableCell>
                          <TableCell>
                            {isReorderable(entry) ? (
                              <ReorderButtons
                                entry={entry}
                                onMove={handleMove}
                                canMoveUp={!!getReorderNeighbor(entry, -1)}
                                canMoveDown={!!getReorderNeighbor(entry, 1)}
                                disabled={reorderMutation.isPending}
                              />
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </TableCell>
                          <TableCell className="font-medium">{entry.name}</TableCell>
                          <TableCell className="hidden md:table-cell text-muted-foreground text-sm">
                            {entry.email || '—'}
                          </TableCell>
                          <TableCell className="hidden lg:table-cell text-muted-foreground text-sm">
                            {entry.phone || '—'}
                          </TableCell>
                          <TableCell className="text-sm">{entry.event?.name || '—'}</TableCell>
                          <TableCell>
                            <QueueStatusBadge status={entry.status} />
                          </TableCell>
                          <TableCell className="hidden md:table-cell text-muted-foreground text-sm">
                            {getTimeWaiting(entry.createdAt, entry.completedAt, entry.status)}
                          </TableCell>
                          <TableCell className="text-right">
                            <QueueEntryActions entry={entry} onStatusChange={handleStatusChange} />
                            {isTerminal && (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile card list (below md) — mirrors the table above */}
              <div className="md:hidden divide-y">
                {entries.map((entry) => (
                  <div key={entry.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium truncate">
                          <span className="font-mono text-muted-foreground mr-1.5">#{entry.position}</span>
                          {entry.name}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">{entry.event?.name || '—'}</p>
                      </div>
                      <QueueStatusBadge status={entry.status} />
                    </div>
                    <div className="space-y-1 text-xs text-muted-foreground">
                      {entry.email && <p className="truncate">{entry.email}</p>}
                      <p>Waiting: {getTimeWaiting(entry.createdAt, entry.completedAt, entry.status)}</p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {isReorderable(entry) && (
                        <ReorderButtons
                          entry={entry}
                          onMove={handleMove}
                          canMoveUp={!!getReorderNeighbor(entry, -1)}
                          canMoveDown={!!getReorderNeighbor(entry, 1)}
                          disabled={reorderMutation.isPending}
                        />
                      )}
                      <div className="flex-1 min-w-0 flex justify-end">
                        <QueueEntryActions
                          entry={entry}
                          onStatusChange={handleStatusChange}
                          variant="card"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* Add to Queue Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add to Queue</DialogTitle>
            <DialogDescription>Add a new person to the event queue.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="queue-event">Event *</Label>
              <Select value={form.eventId} onValueChange={(v) => setForm(f => ({ ...f, eventId: v }))}>
                <SelectTrigger id="queue-event">
                  <SelectValue placeholder="Select an event" />
                </SelectTrigger>
                <SelectContent>
                  {events.map((e) => (
                    <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="queue-name">Name *</Label>
              <Input
                id="queue-name"
                value={form.name}
                onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="Enter name"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="queue-email">Email</Label>
              <Input
                id="queue-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm(f => ({ ...f, email: e.target.value }))}
                placeholder="person@example.com"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="queue-phone">Phone</Label>
              <Input
                id="queue-phone"
                value={form.phone}
                onChange={(e) => setForm(f => ({ ...f, phone: e.target.value }))}
                placeholder="+1 (555) 000-0000"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button onClick={handleCreate} disabled={submitting || !form.eventId || !form.name.trim()} className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white">
              {submitting ? 'Adding...' : 'Add to Queue'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

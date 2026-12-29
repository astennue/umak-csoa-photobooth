'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import { formatDistanceToNow, format } from 'date-fns'
import {
  Monitor,
  Plus,
  Filter,
  X,
  Wifi,
  WifiOff,
  Loader2,
  AlertTriangle,
  Camera,
  Printer,
  Tablet,
  Activity,
  Eye,
  Pencil,
  Trash2,
  Images,
  ListOrdered,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

// Types
interface DeviceItem {
  id: string
  eventId: string
  name: string
  type: string
  status: string
  lastHeartbeat: string | null
  ipAddress: string | null
  firmware: string | null
  createdAt: string
  updatedAt?: string
  connectionState?: 'LIVE' | 'STALE' | 'NEVER'
  event: { id: string; name: string }
}

interface EventOption {
  id: string
  name: string
}

type DeviceStatus = 'ONLINE' | 'OFFLINE' | 'BUSY' | 'ERROR'
type DeviceType = 'PHOTOBOOTH' | 'PRINTER' | 'KIOSK'

const STATUS_CONFIG: Record<DeviceStatus, { label: string; dotClass: string; icon: React.ComponentType<{ className?: string }> }> = {
  ONLINE: {
    label: 'Online',
    dotClass: 'bg-green-500 animate-pulse',
    icon: Wifi,
  },
  OFFLINE: {
    label: 'Offline',
    dotClass: 'bg-gray-400 dark:bg-gray-500',
    icon: WifiOff,
  },
  BUSY: {
    label: 'Busy',
    dotClass: 'bg-amber-500',
    icon: Loader2,
  },
  ERROR: {
    label: 'Error',
    dotClass: 'bg-red-500 animate-pulse',
    icon: AlertTriangle,
  },
}

const TYPE_CONFIG: Record<DeviceType, { label: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }> = {
  PHOTOBOOTH: {
    label: 'Photobooth',
    badgeClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-400 border-violet-500/20',
    icon: Camera,
  },
  PRINTER: {
    label: 'Printer',
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-500/20',
    icon: Printer,
  },
  KIOSK: {
    label: 'Kiosk',
    badgeClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-400 border-orange-500/20',
    icon: Tablet,
  },
}

// Derived liveness from the heartbeat (server-provided connectionState when present)
const CONNECTION_CONFIG: Record<string, { label: string; dotClass: string; textClass: string; borderClass: string }> = {
  LIVE: {
    label: 'Live',
    dotClass: 'bg-emerald-500 animate-pulse',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    borderClass: 'border-l-emerald-500',
  },
  STALE: {
    label: 'Stale',
    dotClass: 'bg-amber-500',
    textClass: 'text-amber-600 dark:text-amber-400',
    borderClass: 'border-l-amber-500',
  },
  NEVER: {
    label: 'Never seen',
    dotClass: 'bg-gray-400 dark:bg-gray-500',
    textClass: 'text-muted-foreground',
    borderClass: 'border-l-gray-400 dark:border-l-gray-500',
  },
}

/** What this device type does in the system — shown in the detail dialog. */
const TYPE_FUNCTION: Record<DeviceType, string> = {
  PHOTOBOOTH: 'Runs the Live Display: captures guest photos, applies the event template, generates the strip and boomerang, and publishes QR shares.',
  PRINTER: 'Receives print jobs for the assigned event — strips and photos printed for guests during sessions.',
  KIOSK: 'Runs the queue display: registers guests, calls the next guest when the booth is free, and shows waiting position.',
}

export default function DevicesPage() {
  const queryClient = useQueryClient()
  const { data: session } = useSession()
  const currentRole = (session?.user as any)?.role as string | undefined
  const currentOrgId = (session?.user as any)?.organizationId as string | undefined
  const isFacilitatorRole = currentRole === 'FACILITATOR'

  // State
  const [page, setPage] = useState(1)
  const [filterEventId, setFilterEventId] = useState<string>('all')
  const [filterStatus, setFilterStatus] = useState<string>('all')
  const [filterType, setFilterType] = useState<string>('all')
  const [registerOpen, setRegisterOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const [selectedDevice, setSelectedDevice] = useState<DeviceItem | null>(null)

  // Form state (register)
  const [formEventId, setFormEventId] = useState('')
  const [formName, setFormName] = useState('')
  const [formType, setFormType] = useState<DeviceType>('PHOTOBOOTH')
  const [formStatus, setFormStatus] = useState<DeviceStatus>('OFFLINE')
  const [formIpAddress, setFormIpAddress] = useState('')
  const [formFirmware, setFormFirmware] = useState('')

  // Edit form state
  const [editEventId, setEditEventId] = useState('')
  const [editName, setEditName] = useState('')
  const [editType, setEditType] = useState<DeviceType>('PHOTOBOOTH')
  const [editStatus, setEditStatus] = useState<DeviceStatus>('OFFLINE')
  const [editIpAddress, setEditIpAddress] = useState('')
  const [editFirmware, setEditFirmware] = useState('')

  // Fetch devices - scoped to org
  const { data: devicesData, isLoading, isError, refetch: refetchDevices } = useQuery({
    queryKey: ['devices', page, filterEventId, filterStatus, filterType, currentRole, currentOrgId],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), limit: '10' })
      if (filterEventId && filterEventId !== 'all') params.set('eventId', filterEventId)
      if (filterStatus && filterStatus !== 'all') params.set('status', filterStatus)
      if (filterType && filterType !== 'all') params.set('type', filterType)
      if (currentRole) params.set('userRole', currentRole)
      if (currentOrgId) params.set('userOrgId', currentOrgId)
      const res = await fetch(`/api/devices?${params}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to fetch devices')
      return json
    },
    retry: 2,
  })

  // Fetch events - scoped to org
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

  const events: EventOption[] = eventsData?.data ?? []
  const devices: DeviceItem[] = devicesData?.data ?? []
  const totalPages = devicesData?.total ? Math.ceil(devicesData.total / 10) : 1

  // Register mutation
  const registerMutation = useMutation({
    mutationFn: async (data: {
      eventId: string
      name: string
      type: string
      status: string
      ipAddress?: string
      firmware?: string
    }) => {
      const res = await fetch('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, userRole: currentRole, userOrgId: currentOrgId }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to register device')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices'] })
      toast.success('Device registered', { description: 'The device has been registered successfully.' })
      resetForm()
      setRegisterOpen(false)
    },
    onError: (err: Error) => {
      toast.error('Error', { description: err.message })
    },
  })

  // Edit mutation
  const editMutation = useMutation({
    mutationFn: async (data: {
      id: string
      eventId: string
      name: string
      type: string
      status: string
      ipAddress?: string
      firmware?: string
    }) => {
      const res = await fetch(`/api/devices/${data.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: data.eventId,
          name: data.name,
          type: data.type,
          status: data.status,
          ipAddress: data.ipAddress,
          firmware: data.firmware,
        }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to update device')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices'] })
      queryClient.invalidateQueries({ queryKey: ['device-detail'] })
      toast.success('Device updated', { description: 'Changes have been saved.' })
      setEditOpen(false)
      setSelectedDevice(null)
    },
    onError: (err: Error) => {
      toast.error('Error', { description: err.message })
    },
  })

  // Delete mutation
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/devices/${id}`, { method: 'DELETE' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to delete device')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices'] })
      toast.success('Device deleted', { description: 'The device has been removed from the system.' })
      setDeleteOpen(false)
      setSelectedDevice(null)
    },
    onError: (err: Error) => {
      toast.error('Error', { description: err.message })
    },
  })

  // Full device detail (fresh data for the detail dialog)
  const detailQuery = useQuery({
    queryKey: ['device-detail', selectedDevice?.id],
    enabled: detailOpen && !!selectedDevice,
    queryFn: async () => {
      const res = await fetch(`/api/devices/${selectedDevice!.id}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to fetch device')
      return json.data as DeviceItem
    },
    retry: 2,
  })

  // Function-specific activity stats for the assigned event
  const fnStatsQuery = useQuery({
    queryKey: ['device-fn-stats', selectedDevice?.id, detailQuery.data?.type, detailQuery.data?.eventId],
    enabled: detailOpen && !!detailQuery.data,
    queryFn: async () => {
      const device = detailQuery.data!
      const type = device.type as DeviceType
      const eventId = device.eventId
      if (type === 'PHOTOBOOTH') {
        const res = await fetch(`/api/sessions?eventId=${eventId}&limit=5&page=1`)
        const json = await res.json()
        if (!json.success) throw new Error(json.error || 'Failed to fetch sessions')
        return { kind: 'sessions' as const, items: json.data as any[], total: (json.total as number) ?? json.data.length }
      }
      if (type === 'PRINTER') {
        const res = await fetch(`/api/print?eventId=${eventId}&limit=5&page=1`)
        const json = await res.json()
        if (!json.success) throw new Error(json.error || 'Failed to fetch print jobs')
        return { kind: 'prints' as const, items: json.data as any[], total: (json.total as number) ?? json.data.length }
      }
      const res = await fetch(`/api/queue?eventId=${eventId}&limit=5&page=1`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to fetch queue')
      return { kind: 'queue' as const, items: json.data as any[], total: (json.total as number) ?? json.data.length }
    },
    retry: 2,
  })

  function resetForm() {
    setFormEventId('')
    setFormName('')
    setFormType('PHOTOBOOTH')
    setFormStatus('OFFLINE')
    setFormIpAddress('')
    setFormFirmware('')
  }

  function handleRegister() {
    if (!formEventId || !formName.trim()) {
      toast.error('Validation Error', { description: 'Event and Device Name are required.' })
      return
    }
    registerMutation.mutate({
      eventId: formEventId,
      name: formName.trim(),
      type: formType,
      status: formStatus,
      ipAddress: formIpAddress.trim() || undefined,
      firmware: formFirmware.trim() || undefined,
    })
  }

  function openEdit(device: DeviceItem) {
    setSelectedDevice(device)
    setEditEventId(device.eventId)
    setEditName(device.name)
    setEditType(device.type as DeviceType)
    setEditStatus(device.status as DeviceStatus)
    setEditIpAddress(device.ipAddress || '')
    setEditFirmware(device.firmware || '')
    setEditOpen(true)
  }

  function handleSaveEdit() {
    if (!selectedDevice) return
    if (!editEventId || !editName.trim()) {
      toast.error('Validation Error', { description: 'Event and Device Name are required.' })
      return
    }
    editMutation.mutate({
      id: selectedDevice.id,
      eventId: editEventId,
      name: editName.trim(),
      type: editType,
      status: editStatus,
      ipAddress: editIpAddress.trim() || undefined,
      firmware: editFirmware.trim() || undefined,
    })
  }

  function hasActiveFilters() {
    return filterEventId !== 'all' || filterStatus !== 'all' || filterType !== 'all'
  }

  function clearFilters() {
    setFilterEventId('all')
    setFilterStatus('all')
    setFilterType('all')
    setPage(1)
  }

  // FACILITATOR: show restricted message
  if (isFacilitatorRole) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-4">
        <div className="rounded-full bg-emerald-100 dark:bg-emerald-900/30 p-4">
          <Monitor className="size-8 text-emerald-600 dark:text-emerald-400" />
        </div>
        <h2 className="text-xl font-semibold">Access Restricted</h2>
        <p className="text-muted-foreground text-center max-w-sm">
          Facilitators do not have access to device management. Contact your organization admin for assistance.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Devices</h1>
          <p className="text-muted-foreground">Register, monitor and manage photobooth devices.</p>
        </div>
        <Button onClick={() => setRegisterOpen(true)} className="gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white">
          <Plus className="size-4" />
          Register Device
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:flex-wrap">
        <div className="flex items-center gap-2">
          <Filter className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium text-muted-foreground">Filters:</span>
        </div>
        <Select value={filterEventId} onValueChange={(val) => { setFilterEventId(val); setPage(1) }}>
          <SelectTrigger className="w-full sm:w-[180px]">
            <SelectValue placeholder="All Events" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Events</SelectItem>
            {events.map((e) => (
              <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={filterStatus} onValueChange={(val) => { setFilterStatus(val); setPage(1) }}>
          <SelectTrigger className="w-full sm:w-[150px]">
            <SelectValue placeholder="All Statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            {Object.entries(STATUS_CONFIG).map(([key, cfg]) => (
              <SelectItem key={key} value={key}>{cfg.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={filterType} onValueChange={(val) => { setFilterType(val); setPage(1) }}>
          <SelectTrigger className="w-full sm:w-[150px]">
            <SelectValue placeholder="All Types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            {Object.entries(TYPE_CONFIG).map(([key, cfg]) => (
              <SelectItem key={key} value={key}>{cfg.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        {hasActiveFilters() && (
          <Button variant="ghost" size="sm" onClick={clearFilters} className="gap-1">
            <X className="size-3" />
            Clear
          </Button>
        )}
      </div>

      {/* Devices Grid */}
      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-4 space-y-3">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : isError ? (
        <Card className="border-destructive/50">
          <CardContent className="p-6 flex flex-col items-center gap-3">
            <p className="text-sm text-destructive">Failed to load devices.</p>
            <Button variant="outline" size="sm" onClick={() => refetchDevices()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : devices.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Monitor className="size-12 text-emerald-400/60 mb-4" />
            <h3 className="text-lg font-medium">No devices found</h3>
            <p className="text-sm text-muted-foreground mt-1">
              Register a device or adjust your filters to see results.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {devices.map((device) => {
            const statusConfig = STATUS_CONFIG[device.status as DeviceStatus] || STATUS_CONFIG.OFFLINE
            const typeConfig = TYPE_CONFIG[device.type as DeviceType] || TYPE_CONFIG.PHOTOBOOTH
            const StatusIcon = statusConfig.icon
            const TypeIcon = typeConfig.icon
            const connection = CONNECTION_CONFIG[device.connectionState || 'NEVER']

            return (
              <Card key={device.id} className={`hover:shadow-md transition-shadow border-l-4 ${connection.borderClass}`}>
                <CardContent className="p-4 space-y-3">
                  {/* Device name and actions */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className={`size-2.5 rounded-full shrink-0 ${connection.dotClass}`} />
                      <h3 className="font-medium truncate">{device.name}</h3>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        title="View details"
                        onClick={() => { setSelectedDevice(device); setDetailOpen(true) }}
                      >
                        <Eye className="size-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        title="Edit device"
                        onClick={() => openEdit(device)}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30"
                        title="Delete device"
                        onClick={() => { setSelectedDevice(device); setDeleteOpen(true) }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                    <Badge variant="outline" className={`${typeConfig.badgeClass} ml-1 shrink-0 gap-1`}>
                      <TypeIcon className="size-3" />
                      {typeConfig.label}
                    </Badge>
                  </div>

                  {/* Event name */}
                  <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <Activity className="size-3.5 shrink-0" />
                    <span className="truncate">{device.event.name}</span>
                  </div>

                  {/* Status + connection */}
                  <div className="flex items-center gap-3 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <StatusIcon className={`size-3.5 ${
                        device.status === 'ONLINE' ? 'text-green-500' :
                        device.status === 'OFFLINE' ? 'text-gray-400' :
                        device.status === 'BUSY' ? 'text-amber-500' :
                        'text-red-500'
                      }`} />
                      <span className="text-sm">{statusConfig.label}</span>
                    </div>
                    <Separator orientation="vertical" className="h-4" />
                    <span className={`text-xs font-medium ${connection.textClass}`}>
                      {connection.label}
                    </span>
                    {device.lastHeartbeat && (
                      <span className="text-xs text-muted-foreground">
                        · seen {formatDistanceToNow(new Date(device.lastHeartbeat), { addSuffix: true })}
                      </span>
                    )}
                  </div>

                  {/* Details */}
                  <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground pt-2 border-t">
                    {device.ipAddress && (
                      <div>
                        <span className="block text-muted-foreground/70">IP Address</span>
                        <span className="font-mono">{device.ipAddress}</span>
                      </div>
                    )}
                    {device.firmware && (
                      <div>
                        <span className="block text-muted-foreground/70">Firmware</span>
                        <span className="font-mono">{device.firmware}</span>
                      </div>
                    )}
                    {!device.ipAddress && !device.firmware && (
                      <div className="col-span-2 text-center italic">No details available</div>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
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

      {/* Register Device Dialog */}
      <Dialog open={registerOpen} onOpenChange={(open) => { if (!open) resetForm(); setRegisterOpen(open) }}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>Register Device</DialogTitle>
            <DialogDescription>Add a new device to the system.</DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[70vh]">
            <div className="grid gap-4 py-4 px-1">
              <div className="grid gap-2">
                <Label>Event *</Label>
                <Select value={formEventId} onValueChange={setFormEventId}>
                  <SelectTrigger>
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
                <Label htmlFor="reg-name">Device Name *</Label>
                <Input
                  id="reg-name"
                  placeholder="e.g., Booth 1 Main"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                />
              </div>

              <div className="grid gap-2">
                <Label>Type</Label>
                <Select value={formType} onValueChange={(val) => setFormType(val as DeviceType)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(TYPE_CONFIG).map(([key, cfg]) => (
                      <SelectItem key={key} value={key}>{cfg.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label>Status</Label>
                <Select value={formStatus} onValueChange={(val) => setFormStatus(val as DeviceStatus)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(STATUS_CONFIG).map(([key, cfg]) => (
                      <SelectItem key={key} value={key}>{cfg.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="reg-ip">IP Address</Label>
                <Input
                  id="reg-ip"
                  placeholder="192.168.1.100"
                  value={formIpAddress}
                  onChange={(e) => setFormIpAddress(e.target.value)}
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="reg-firmware">Firmware Version</Label>
                <Input
                  id="reg-firmware"
                  placeholder="v1.2.3"
                  value={formFirmware}
                  onChange={(e) => setFormFirmware(e.target.value)}
                />
              </div>
            </div>
          </ScrollArea>
          <DialogFooter>
            <Button variant="outline" onClick={() => { resetForm(); setRegisterOpen(false) }}>
              Cancel
            </Button>
            <Button onClick={handleRegister} disabled={registerMutation.isPending} className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white">
              {registerMutation.isPending ? 'Registering...' : 'Register'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Device Dialog */}
      <Dialog open={editOpen} onOpenChange={(open) => { if (!open) setSelectedDevice(null); setEditOpen(open) }}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>Edit Device</DialogTitle>
            <DialogDescription>
              Update the device configuration. Changes are recorded in the audit log.
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[70vh]">
            <div className="grid gap-4 py-4 px-1">
              <div className="grid gap-2">
                <Label>Event *</Label>
                <Select value={editEventId} onValueChange={setEditEventId}>
                  <SelectTrigger>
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
                <Label htmlFor="edit-name">Device Name *</Label>
                <Input
                  id="edit-name"
                  placeholder="e.g., Booth 1 Main"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                />
              </div>

              <div className="grid gap-2">
                <Label>Type</Label>
                <Select value={editType} onValueChange={(val) => setEditType(val as DeviceType)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(TYPE_CONFIG).map(([key, cfg]) => (
                      <SelectItem key={key} value={key}>{cfg.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label>Status</Label>
                <Select value={editStatus} onValueChange={(val) => setEditStatus(val as DeviceStatus)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(STATUS_CONFIG).map(([key, cfg]) => (
                      <SelectItem key={key} value={key}>{cfg.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="edit-ip">IP Address</Label>
                <Input
                  id="edit-ip"
                  placeholder="192.168.1.100"
                  value={editIpAddress}
                  onChange={(e) => setEditIpAddress(e.target.value)}
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="edit-firmware">Firmware Version</Label>
                <Input
                  id="edit-firmware"
                  placeholder="v1.2.3"
                  value={editFirmware}
                  onChange={(e) => setEditFirmware(e.target.value)}
                />
              </div>
            </div>
          </ScrollArea>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setSelectedDevice(null); setEditOpen(false) }}>
              Cancel
            </Button>
            <Button onClick={handleSaveEdit} disabled={editMutation.isPending} className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white">
              {editMutation.isPending ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Device Confirmation */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete device?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove <span className="font-medium text-foreground">
                {selectedDevice?.name || 'this device'}
              </span>{' '}
              from the system. The deletion is recorded in the audit log. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700 text-white"
              disabled={deleteMutation.isPending}
              onClick={(e) => {
                e.preventDefault()
                if (selectedDevice) deleteMutation.mutate(selectedDevice.id)
              }}
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete Device'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Device Detail Dialog */}
      <Dialog open={detailOpen} onOpenChange={(open) => { if (!open) setSelectedDevice(null); setDetailOpen(open) }}>
        <DialogContent className="sm:max-w-[600px]">
          {selectedDevice && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Monitor className="size-5" />
                  {detailQuery.data?.name || selectedDevice.name}
                </DialogTitle>
                <DialogDescription>
                  {TYPE_FUNCTION[(detailQuery.data?.type || selectedDevice.type) as DeviceType]}
                </DialogDescription>
              </DialogHeader>
              <ScrollArea className="max-h-[70vh] pr-2">
                <div className="space-y-4 py-2">
                  {/* Connection + status */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-lg border p-3">
                      <span className="text-xs text-muted-foreground">Connection</span>
                      <div className="flex items-center gap-2 mt-1">
                        <span className={`size-2 rounded-full ${CONNECTION_CONFIG[detailQuery.data?.connectionState || selectedDevice.connectionState || 'NEVER'].dotClass}`} />
                        <span className={`text-sm font-medium ${CONNECTION_CONFIG[detailQuery.data?.connectionState || selectedDevice.connectionState || 'NEVER'].textClass}`}>
                          {CONNECTION_CONFIG[detailQuery.data?.connectionState || selectedDevice.connectionState || 'NEVER'].label}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {detailQuery.data?.lastHeartbeat || selectedDevice.lastHeartbeat
                          ? `Last seen ${formatDistanceToNow(new Date((detailQuery.data?.lastHeartbeat || selectedDevice.lastHeartbeat)!), { addSuffix: true })}`
                          : 'No heartbeat received yet'}
                      </p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <span className="text-xs text-muted-foreground">Status</span>
                      <div className="flex items-center gap-2 mt-1">
                        {(() => {
                          const cfg = STATUS_CONFIG[(detailQuery.data?.status || selectedDevice.status) as DeviceStatus] || STATUS_CONFIG.OFFLINE
                          const Icon = cfg.icon
                          return (
                            <>
                              <Icon className="size-4" />
                              <span className="text-sm font-medium">{cfg.label}</span>
                            </>
                          )
                        })()}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {TYPE_CONFIG[(detailQuery.data?.type || selectedDevice.type) as DeviceType]?.label}
                      </p>
                    </div>
                  </div>

                  {/* Device info */}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    <div>
                      <span className="text-xs text-muted-foreground">Event</span>
                      <p className="font-medium">{detailQuery.data?.event?.name || selectedDevice.event.name}</p>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">IP Address</span>
                      <p className="font-mono text-xs break-all">{detailQuery.data?.ipAddress || selectedDevice.ipAddress || 'N/A'}</p>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">Firmware</span>
                      <p className="font-mono text-xs">{detailQuery.data?.firmware || selectedDevice.firmware || 'N/A'}</p>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">Registered</span>
                      <p className="text-xs">{format(new Date(detailQuery.data?.createdAt || selectedDevice.createdAt), 'PPp')}</p>
                    </div>
                    <div className="col-span-2">
                      <span className="text-xs text-muted-foreground">Device ID</span>
                      <p className="font-mono text-xs break-all">{selectedDevice.id}</p>
                    </div>
                  </div>

                  <Separator />

                  {/* Function-specific activity */}
                  <div>
                    <div className="flex items-center gap-1.5 mb-2">
                      {(() => {
                        const kind = fnStatsQuery.data?.kind
                        const Icon = kind === 'prints' ? Printer : kind === 'queue' ? ListOrdered : Images
                        return <Icon className="size-4 text-muted-foreground" />
                      })()}
                      <span className="text-sm font-medium">
                        {fnStatsQuery.data?.kind === 'prints'
                          ? 'Print activity for this event'
                          : fnStatsQuery.data?.kind === 'queue'
                            ? 'Queue activity for this event'
                            : 'Session activity for this event'}
                      </span>
                    </div>
                    {fnStatsQuery.isLoading ? (
                      <div className="space-y-2">
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-3/4" />
                      </div>
                    ) : fnStatsQuery.isError ? (
                      <p className="text-xs text-destructive">Failed to load activity.</p>
                    ) : fnStatsQuery.data ? (
                      <div className="space-y-2">
                        <Badge variant="outline" className="text-xs">
                          {fnStatsQuery.data.total} total{' '}
                          {fnStatsQuery.data.kind === 'prints'
                            ? 'print jobs'
                            : fnStatsQuery.data.kind === 'queue'
                              ? 'queue entries'
                              : 'sessions'}
                        </Badge>
                        {fnStatsQuery.data.items.length === 0 ? (
                          <p className="text-xs text-muted-foreground italic">No activity yet for this event.</p>
                        ) : (
                          <div className="divide-y rounded-lg border">
                            {fnStatsQuery.data.items.slice(0, 5).map((item: any) => (
                              <div key={item.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                                <span className="font-medium truncate">
                                  {fnStatsQuery.data?.kind === 'queue' ? item.name : item.guestName || 'Guest'}
                                </span>
                                <span className="flex items-center gap-2 text-muted-foreground shrink-0">
                                  {fnStatsQuery.data?.kind === 'queue' && (
                                    <span>#{item.position}</span>
                                  )}
                                  {fnStatsQuery.data?.kind === 'prints' && (
                                    <span>{item.copies}×</span>
                                  )}
                                  <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                    {item.status}
                                  </Badge>
                                  <span>{formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}</span>
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>
              </ScrollArea>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

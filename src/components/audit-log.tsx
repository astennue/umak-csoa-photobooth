'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSession } from 'next-auth/react'
import { format, formatDistanceToNow } from 'date-fns'
import {
  ScrollText,
  Filter,
  X,
  Eye,
  Plus,
  Pencil,
  Trash2,
  UserPlus,
  FileJson,
  Megaphone,
  Printer,
  LogIn,
  Copy,
  Check,
  Terminal,
  Download,
} from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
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

// Types
interface AuditItem {
  id: string
  organizationId: string | null
  eventId: string | null
  sessionId: string | null
  action: string
  entityType: string
  entityId: string | null
  details: string | null
  performedBy: string | null
  performedByName?: string | null
  performedByEmail?: string | null
  performedByRole?: string | null
  organizationName?: string | null
  eventName?: string | null
  sessionGuestName?: string | null
  sessionGuestEmail?: string | null
  createdAt: string
}

interface OrgOption {
  id: string
  name: string
}

interface EventOption {
  id: string
  name: string
}

// Action config
const ACTION_CONFIG: Record<string, { label: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }> = {
  CREATE: {
    label: 'Create',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/25 hover:bg-emerald-500/20',
    icon: Plus,
  },
  UPDATE: {
    label: 'Update',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/20',
    icon: Pencil,
  },
  DELETE: {
    label: 'Delete',
    badgeClass: 'bg-red-500/15 text-red-700 dark:text-red-400 border-red-500/20',
    icon: Trash2,
  },
  QUEUE_ADD: {
    label: 'Queue Add',
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-500/20',
    icon: UserPlus,
  },
  QUEUE_CALLED: {
    label: 'Queue Called',
    badgeClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-400 border-teal-500/20',
    icon: Megaphone,
  },
  PRINT_JOB_CREATED: {
    label: 'Print Job',
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-400 border-indigo-500/20',
    icon: Printer,
  },
  LOGIN: {
    label: 'Login',
    badgeClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-400 border-violet-500/20',
    icon: LogIn,
  },
}

/** Small inline copy-to-clipboard button used in the technical details section. */
function CopyBtn({ value }: { value: string | null | undefined }) {
  const [copied, setCopied] = useState(false)
  if (!value) return null
  return (
    <button
      type="button"
      aria-label="Copy value"
      className="inline-flex items-center text-muted-foreground hover:text-foreground transition-colors shrink-0"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          // clipboard unavailable — ignore
        }
      }}
    >
      {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
    </button>
  )
}

export default function AuditLogPage() {
  const { data: session } = useSession()
  const currentRole = (session?.user as any)?.role as string | undefined
  const currentOrgId = (session?.user as any)?.organizationId as string | undefined

  const isSuperAdmin = currentRole === 'SUPER_ADMIN'

  // State
  const [page, setPage] = useState(1)
  const [filterOrgId, setFilterOrgId] = useState<string>('all')
  const [filterEventId, setFilterEventId] = useState<string>('all')
  const [filterAction, setFilterAction] = useState<string>('all')
  const [filterEntityType, setFilterEntityType] = useState<string>('all')
  const [detailOpen, setDetailOpen] = useState(false)
  const [selectedLog, setSelectedLog] = useState<AuditItem | null>(null)

  // Fetch audit logs - scoped to org
  const { data: auditData, isLoading, isError, refetch: refetchAudit } = useQuery({
    queryKey: ['audit', page, filterOrgId, filterEventId, filterAction, filterEntityType, currentRole, currentOrgId],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), limit: '20' })
      if (filterOrgId && filterOrgId !== 'all') params.set('organizationId', filterOrgId)
      if (filterEventId && filterEventId !== 'all') params.set('eventId', filterEventId)
      if (filterAction && filterAction !== 'all') params.set('action', filterAction)
      if (filterEntityType && filterEntityType !== 'all') params.set('entityType', filterEntityType)
      if (currentRole) params.set('userRole', currentRole)
      if (currentOrgId) params.set('userOrgId', currentOrgId)
      const res = await fetch(`/api/audit?${params}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to fetch audit logs')
      return json
    },
    retry: 2,
  })

  // Fetch organizations for filter - scoped to org
  const { data: orgsData } = useQuery({
    queryKey: ['orgs-list', currentRole, currentOrgId],
    queryFn: async () => {
      const params = new URLSearchParams({ limit: '100' })
      if (currentRole) params.set('userRole', currentRole)
      if (currentOrgId) params.set('userOrgId', currentOrgId)
      const res = await fetch(`/api/organizations?${params.toString()}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      return json
    },
    retry: 2,
  })

  // Fetch events for filter - scoped to org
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

  const orgs: OrgOption[] = orgsData?.data ?? []
  const events: EventOption[] = eventsData?.data ?? []
  const logs: AuditItem[] = auditData?.data ?? []
  const totalPages = auditData?.total ? Math.ceil(auditData.total / 20) : 1

  // Extract unique entity types from data for filter
  const entityTypes = [...new Set(logs.map((l) => l.entityType).filter(Boolean))].sort()

  // Known action types for filter
  const actionTypes = Object.keys(ACTION_CONFIG)

  function hasActiveFilters() {
    return filterOrgId !== 'all' || filterEventId !== 'all' || filterAction !== 'all' || filterEntityType !== 'all'
  }

  function clearFilters() {
    setFilterOrgId('all')
    setFilterEventId('all')
    setFilterAction('all')
    setFilterEntityType('all')
    setPage(1)
  }

  function tryParseJson(str: string | null): string {
    if (!str) return ''
    try {
      return JSON.stringify(JSON.parse(str), null, 2)
    } catch {
      return str
    }
  }

  function parseDetails(str: string | null): Record<string, unknown> | null {
    if (!str) return null
    try {
      const parsed = JSON.parse(str)
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    } catch {
      return null
    }
  }

  // Human-readable "what happened" summary built from the action + entity + details JSON.
  function buildSummary(log: AuditItem): string {
    const d = parseDetails(log.details)
    const name = (d?.name as string) || ((d?.deleted as Record<string, unknown>)?.name as string) || ''
    const label = getActionConfig(log.action).label
    switch (log.action) {
      case 'CREATE':
        return `Created ${log.entityType}${name ? ` "${name}"` : ''}`
      case 'UPDATE': {
        const changed = d?.changed as Record<string, unknown> | undefined
        const fields = changed ? Object.keys(changed) : []
        return `Updated ${log.entityType}${name ? ` "${name}"` : ''}${fields.length ? ` (${fields.join(', ')})` : ''}`
      }
      case 'DELETE':
        return `Deleted ${log.entityType}${name ? ` "${name}"` : ''}`
      case 'QUEUE_ADD':
        return `Added${name ? ` "${name}"` : ' guest'} to queue${d?.position ? ` at position ${d.position}` : ''}`
      case 'QUEUE_CALLED':
        return `Called${name ? ` "${name}"` : ' next guest'}${d?.position ? ` (position ${d.position})` : ''}`
      case 'PRINT_JOB_CREATED':
        return `Created print job${d?.copies ? ` (${d.copies} cop${Number(d.copies) === 1 ? 'y' : 'ies'})` : ''}`
      case 'LOGIN':
        return 'Signed in'
      default:
        return `${label} — ${log.entityType}`
    }
  }

  function openDetail(log: AuditItem) {
    setSelectedLog(log)
    setDetailOpen(true)
  }

  function getActionConfig(action: string) {
    return ACTION_CONFIG[action] || {
      label: action,
      badgeClass: 'bg-gray-500/15 text-gray-700 dark:text-gray-400 border-gray-500/20',
      icon: FileJson,
    }
  }

  // SUPER_ADMIN only - other roles see restricted message
  if (!isSuperAdmin) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-4">
        <div className="rounded-full bg-emerald-100 dark:bg-emerald-900/30 p-4">
          <ScrollText className="size-8 text-emerald-600 dark:text-emerald-400" />
        </div>
        <h2 className="text-xl font-semibold">Access Restricted</h2>
        <p className="text-muted-foreground text-center max-w-sm">
          Only Super Administrators have access to the audit log. Contact your system administrator for assistance.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Audit Log</h1>
        <p className="text-muted-foreground">Review system activity and audit trails.</p>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:flex-wrap">
        <div className="flex items-center gap-2">
          <Filter className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium text-muted-foreground">Filters:</span>
        </div>

        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={async () => {
            // fetch→blob download (not window.location) so a 403 for non-super-admin
            // roles surfaces as a readable toast instead of a raw JSON tab.
            try {
              const params = new URLSearchParams()
              if (filterOrgId && filterOrgId !== 'all') params.set('organizationId', filterOrgId)
              if (filterEventId && filterEventId !== 'all') params.set('eventId', filterEventId)
              if (filterAction && filterAction !== 'all') params.set('action', filterAction)
              if (filterEntityType && filterEntityType !== 'all') params.set('entityType', filterEntityType)
              const qs = params.toString()
              toast.info('Preparing your CSV export…')
              const res = await fetch(`/api/audit/export${qs ? `?${qs}` : ''}`)
              if (!res.ok) {
                const body = await res.json().catch(() => null)
                throw new Error(body?.error || `Export failed (${res.status})`)
              }
              const blob = await res.blob()
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url
              a.download = `audit-log-export-${new Date().toISOString().slice(0, 10)}.csv`
              document.body.appendChild(a)
              a.click()
              a.remove()
              setTimeout(() => URL.revokeObjectURL(url), 10_000)
              toast.success('Audit log exported', { description: 'Check your downloads folder.' })
            } catch (err: any) {
              toast.error('Export failed', { description: err?.message || 'Unknown error' })
            }
          }}
        >
          <Download className="size-4 mr-2" />
          Export CSV
        </Button>

        {/* Org filter for SUPER_ADMIN (this page is SUPER_ADMIN only anyway) */}
        {(
          <Select value={filterOrgId} onValueChange={(val) => { setFilterOrgId(val); setPage(1) }}>
            <SelectTrigger className="w-full sm:w-[180px]">
              <SelectValue placeholder="All Orgs" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Organizations</SelectItem>
              {orgs.map((o) => (
                <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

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

        <Select value={filterAction} onValueChange={(val) => { setFilterAction(val); setPage(1) }}>
          <SelectTrigger className="w-full sm:w-[150px]">
            <SelectValue placeholder="All Actions" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Actions</SelectItem>
            {actionTypes.map((a) => (
              <SelectItem key={a} value={a}>{ACTION_CONFIG[a].label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={filterEntityType} onValueChange={(val) => { setFilterEntityType(val); setPage(1) }}>
          <SelectTrigger className="w-full sm:w-[160px]">
            <SelectValue placeholder="All Entity Types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Entity Types</SelectItem>
            {entityTypes.map((et) => (
              <SelectItem key={et} value={et}>{et}</SelectItem>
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

      {/* Table */}
      {isLoading ? (
        <Card>
          <CardContent className="p-0">
            <div className="divide-y">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="flex items-center gap-4 p-4">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-6 w-20 rounded-full" />
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-4 flex-1" />
                  <Skeleton className="h-4 w-24" />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : isError ? (
        <Card className="border-destructive/50">
          <CardContent className="p-6 flex flex-col items-center gap-3">
            <p className="text-sm text-destructive">Failed to load audit logs.</p>
            <Button variant="outline" size="sm" onClick={() => refetchAudit()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : logs.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <ScrollText className="size-12 text-emerald-400/60 mb-4" />
            <h3 className="text-lg font-medium">No audit logs found</h3>
            <p className="text-sm text-muted-foreground mt-1">
              Adjust your filters to see audit log entries.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            {/* Desktop table view */}
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[180px]">Timestamp</TableHead>
                    <TableHead className="w-[120px]">Action</TableHead>
                    <TableHead className="w-[180px]">Entity</TableHead>
                    <TableHead>Details</TableHead>
                    <TableHead className="w-[140px]">Performed By</TableHead>
                    <TableHead className="w-[50px]" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {logs.map((log) => {
                    const actionCfg = getActionConfig(log.action)
                    const ActionIcon = actionCfg.icon

                    return (
                      <TableRow
                        key={log.id}
                        className="cursor-pointer hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20"
                        onClick={() => openDetail(log)}
                      >
                        <TableCell className="text-sm">
                          <div>
                            <div className="font-medium">{format(new Date(log.createdAt), 'MMM d, yyyy')}</div>
                            <div className="text-xs text-muted-foreground">
                              {format(new Date(log.createdAt), 'HH:mm:ss')}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`gap-1 ${actionCfg.badgeClass}`}>
                            <ActionIcon className="size-3" />
                            {actionCfg.label}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div>
                            <div className="text-sm font-medium">{log.entityType}</div>
                            {log.entityId && (
                              <div className="text-xs text-muted-foreground font-mono truncate max-w-[150px]">
                                {log.entityId}
                              </div>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-[300px]">
                          <p className="text-xs text-muted-foreground truncate">
                            {buildSummary(log)}
                          </p>
                        </TableCell>
                        <TableCell className="text-sm">
                          {log.performedByName || log.performedBy || (
                            <span className="text-muted-foreground italic">System</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Button variant="ghost" size="icon" className="size-7" onClick={(e) => { e.stopPropagation(); openDetail(log) }}>
                            <Eye className="size-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>

            {/* Mobile timeline view */}
            <div className="md:hidden divide-y">
              {logs.map((log) => {
                const actionCfg = getActionConfig(log.action)
                const ActionIcon = actionCfg.icon

                return (
                  <div
                    key={log.id}
                    className="p-4 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20 cursor-pointer"
                    onClick={() => openDetail(log)}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <Badge variant="outline" className={`gap-1 text-xs ${actionCfg.badgeClass}`}>
                        <ActionIcon className="size-3" />
                        {actionCfg.label}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {formatDistanceToNow(new Date(log.createdAt), { addSuffix: true })}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-sm font-medium">{log.entityType}</span>
                      {log.entityId && (
                        <span className="text-xs text-muted-foreground font-mono truncate">
                          {log.entityId.substring(0, 12)}...
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-muted-foreground">
                        {format(new Date(log.createdAt), 'PPpp')}
                      </span>
                      {(log.performedByName || log.performedBy) && (
                        <span className="text-xs text-muted-foreground">
                          by {log.performedByName || log.performedBy}
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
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

      {/* Detail Dialog */}
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="sm:max-w-[640px]">
          {selectedLog && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Eye className="size-5" />
                  Audit Log Detail
                </DialogTitle>
                <DialogDescription>
                  What happened, with full technical trace below.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                {/* Human-readable summary */}
                <div className="rounded-lg border bg-muted/40 p-3">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    What happened
                  </span>
                  <p className="text-sm font-medium mt-1">{buildSummary(selectedLog)}</p>
                </div>

                {/* Human-readable context */}
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-muted-foreground">Timestamp</span>
                    <p className="font-medium">{format(new Date(selectedLog.createdAt), 'PPpp')}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(selectedLog.createdAt), { addSuffix: true })}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Action</span>
                    <div className="mt-1">
                      {(() => {
                        const cfg = getActionConfig(selectedLog.action)
                        const Icon = cfg.icon
                        return (
                          <Badge variant="outline" className={`gap-1 ${cfg.badgeClass}`}>
                            <Icon className="size-3" />
                            {cfg.label}
                          </Badge>
                        )
                      })()}
                    </div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Performed By</span>
                    <p className="font-medium">
                      {selectedLog.performedByName || selectedLog.performedBy || 'System'}
                    </p>
                    {selectedLog.performedByRole && (
                      <p className="text-xs text-muted-foreground">
                        {selectedLog.performedByRole.replaceAll('_', ' ')}
                        {selectedLog.performedByEmail ? ` · ${selectedLog.performedByEmail}` : ''}
                      </p>
                    )}
                  </div>
                  <div>
                    <span className="text-muted-foreground">Entity Type</span>
                    <p className="font-medium">{selectedLog.entityType}</p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Organization</span>
                    <p className="font-medium">
                      {selectedLog.organizationName || (
                        <span className="text-muted-foreground italic">N/A</span>
                      )}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Event</span>
                    <p className="font-medium">
                      {selectedLog.eventName || (
                        <span className="text-muted-foreground italic">N/A</span>
                      )}
                    </p>
                  </div>
                  <div className="col-span-2">
                    <span className="text-muted-foreground">Session</span>
                    <p className="font-medium">
                      {selectedLog.sessionGuestName ? (
                        <>
                          {selectedLog.sessionGuestName}
                          {selectedLog.sessionGuestEmail && (
                            <span className="text-xs text-muted-foreground"> · {selectedLog.sessionGuestEmail}</span>
                          )}
                        </>
                      ) : (
                        <span className="text-muted-foreground italic">N/A</span>
                      )}
                    </p>
                  </div>
                </div>

                {/* Technical details */}
                <div className="space-y-2 rounded-lg border">
                  <div className="flex items-center gap-1.5 px-3 pt-3">
                    <Terminal className="size-3.5 text-muted-foreground" />
                    <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      Technical Details
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 px-3 pb-3 text-xs">
                    {([
                      ['Entity ID', selectedLog.entityId],
                      ['Organization ID', selectedLog.organizationId],
                      ['Event ID', selectedLog.eventId],
                      ['Session ID', selectedLog.sessionId],
                      ['Performed By ID', selectedLog.performedByName ? null : selectedLog.performedBy],
                      ['Audit Entry ID', selectedLog.id],
                    ] as [string, string | null][]).map(([label, value]) =>
                      value ? (
                        <div key={label} className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground shrink-0">{label}</span>
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono truncate" title={value}>{value}</span>
                            <CopyBtn value={value} />
                          </span>
                        </div>
                      ) : null
                    )}
                  </div>
                  {selectedLog.details && (
                    <div className="relative border-t">
                      <div className="absolute right-2 top-2">
                        <CopyBtn value={tryParseJson(selectedLog.details)} />
                      </div>
                      <ScrollArea className="max-h-56">
                        <pre className="bg-muted rounded-b-lg p-3 pr-10 text-xs font-mono overflow-x-auto whitespace-pre-wrap break-all">
                          {tryParseJson(selectedLog.details)}
                        </pre>
                      </ScrollArea>
                    </div>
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

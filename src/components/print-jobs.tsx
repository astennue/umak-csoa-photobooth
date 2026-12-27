'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSession } from 'next-auth/react'
import { formatDistanceToNow } from 'date-fns'
import {
  Printer,
  Loader2,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
  ImageOff,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

interface PrintJobItem {
  id: string
  eventId: string | null
  sessionId: string | null
  templateId: string | null
  photoUrl: string
  mediaSize: string
  copies: number
  status: string
  error: string | null
  createdAt: string
  updatedAt: string
  event: { id: string; name: string } | null
}

interface PrintJobsResponse {
  success: boolean
  data: PrintJobItem[]
  meta?: {
    total: number
    statusCounts: { status: string; count: number }[]
  }
  total?: number
}

const STATUS_OPTIONS = ['all', 'PENDING', 'PRINTING', 'DONE', 'FAILED']

function StatusBadge({ status }: { status: string }) {
  switch (status) {
    case 'DONE':
      return (
        <Badge className="gap-1 bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800">
          <CheckCircle2 className="size-3" />
          Done
        </Badge>
      )
    case 'PRINTING':
      return (
        <Badge className="gap-1 bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800">
          <Loader2 className="size-3 animate-spin" />
          Printing
        </Badge>
      )
    case 'FAILED':
      return (
        <Badge variant="destructive" className="gap-1">
          <XCircle className="size-3" />
          Failed
        </Badge>
      )
    default:
      return (
        <Badge variant="secondary" className="gap-1">
          <Clock className="size-3" />
          Pending
        </Badge>
      )
  }
}

function Thumb({ url }: { url: string }) {
  if (!url || !url.startsWith('http')) {
    // data: URLs can also be rendered — only empty ones get the fallback
    if (url && url.startsWith('data:')) {
      return <img src={url} alt="Print job photo" className="h-12 w-16 rounded object-cover" />
    }
    return (
      <div className="flex h-12 w-16 items-center justify-center rounded bg-muted">
        <ImageOff className="size-4 text-muted-foreground" />
      </div>
    )
  }
  return <img src={url} alt="Print job photo" className="h-12 w-16 rounded object-cover" />
}

export default function PrintJobsPage() {
  const { data: session } = useSession()
  const currentRole = (session?.user as any)?.role as string | undefined
  const currentOrgId = (session?.user as any)?.organizationId as string | undefined

  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<string>('all')
  const [eventId, setEventId] = useState<string>('all')

  // Events for the filter dropdown
  const { data: eventsData } = useQuery({
    queryKey: ['events-list-print', currentRole, currentOrgId],
    queryFn: async () => {
      const params = new URLSearchParams({ limit: '100' })
      const res = await fetch(`/api/events?${params}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      return json
    },
    retry: 2,
  })
  const events: { id: string; name: string }[] = eventsData?.data ?? []

  const {
    data: jobsData,
    isLoading,
    isError,
    error,
    refetch,
    isRefetching,
  } = useQuery({
    queryKey: ['print-jobs', page, status, eventId],
    queryFn: async (): Promise<PrintJobsResponse> => {
      const params = new URLSearchParams({ page: String(page), limit: '20' })
      if (status !== 'all') params.set('status', status)
      if (eventId !== 'all') params.set('eventId', eventId)
      const res = await fetch(`/api/print?${params}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to fetch print jobs')
      return json
    },
    refetchInterval: 10000, // keep the board live — jobs update as printing progresses
    retry: 2,
  })

  const jobs: PrintJobItem[] = jobsData?.data ?? []
  const total = jobsData?.meta?.total ?? jobsData?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / 20))
  const statusCounts = jobsData?.meta?.statusCounts ?? []

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Print Jobs</h1>
          <p className="text-muted-foreground">
            Every print request is tracked here — pending, printing, done and failed — nothing is ever
            silently removed.
          </p>
        </div>
        <Button variant="outline" className="gap-2" onClick={() => refetch()} disabled={isRefetching}>
          {isRefetching ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          Refresh
        </Button>
      </div>

      {/* Status summary */}
      <div className="flex flex-wrap gap-2">
        {statusCounts.map((s) => (
          <Badge key={s.status} variant="outline" className="gap-1">
            {s.status}: {s.count}
          </Badge>
        ))}
        <Badge variant="outline" className="gap-1">
          Total: {total}
        </Badge>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1) }}>
          <SelectTrigger className="w-full sm:w-[180px]">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((s) => (
              <SelectItem key={s} value={s}>
                {s === 'all' ? 'All statuses' : s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={eventId} onValueChange={(v) => { setEventId(v); setPage(1) }}>
          <SelectTrigger className="w-full sm:w-[220px]">
            <SelectValue placeholder="All events" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All events</SelectItem>
            {events.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Jobs table */}
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : isError ? (
        <Card>
          <CardContent className="flex flex-col items-center py-10 text-center">
            <XCircle className="size-10 text-destructive mb-3" />
            <p className="font-medium">Failed to load print jobs</p>
            <p className="text-sm text-muted-foreground">{(error as Error)?.message}</p>
            <Button className="mt-4" variant="outline" onClick={() => refetch()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : jobs.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center py-12 text-center">
            <Printer className="size-12 text-muted-foreground/60 mb-4" />
            <h3 className="text-lg font-medium">No print jobs yet</h3>
            <p className="text-sm text-muted-foreground mt-1 max-w-md">
              When a guest prints their photostrip from the live display, the job appears here with
              live status tracking. Jobs are never deleted — failed jobs keep their error message for
              diagnosis.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Print queue</CardTitle>
            <CardDescription>
              Auto-refreshes every 10 seconds while printing is in progress.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="max-h-[540px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted/80 backdrop-blur">
                  <tr className="border-b text-left">
                    <th className="p-3 font-medium">Photo</th>
                    <th className="p-3 font-medium">Status</th>
                    <th className="p-3 font-medium">Size</th>
                    <th className="p-3 font-medium">Copies</th>
                    <th className="p-3 font-medium">Event</th>
                    <th className="p-3 font-medium">Created</th>
                    <th className="p-3 font-medium">Error</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr key={job.id} className="border-b last:border-0 hover:bg-muted/40">
                      <td className="p-3">
                        <Thumb url={job.photoUrl} />
                      </td>
                      <td className="p-3">
                        <StatusBadge status={job.status} />
                      </td>
                      <td className="p-3">{job.mediaSize}</td>
                      <td className="p-3">{job.copies}</td>
                      <td className="p-3 max-w-[160px] truncate">{job.event?.name ?? '—'}</td>
                      <td className="p-3 whitespace-nowrap">
                        {formatDistanceToNow(new Date(job.createdAt), { addSuffix: true })}
                      </td>
                      <td className="p-3 max-w-[220px]">
                        {job.error ? (
                          <span className="text-destructive text-xs" title={job.error}>
                            {job.error.slice(0, 80)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {page} of {totalPages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  )
}

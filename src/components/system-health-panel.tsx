'use client'

import { useQuery } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Activity,
  Database,
  HardDrive,
  Mail,
  RadioTower,
  Rocket,
} from 'lucide-react'

/**
 * System Health panel — industry-grade operations view for the dashboard.
 *
 * Polls GET /api/health?detailed=1 every 30 seconds and renders a live
 * readiness report: database latency, photo storage configuration, email
 * delivery paths, realtime service reachability, and the exact deployment
 * build. Deliberately read-only — an operator can spot a degraded subsystem
 * (e.g. "email delivery not configured") before guests ever notice it.
 */

interface HealthCheck {
  status: string
  latencyMs?: number
  configured?: boolean
  smtpConfigured?: boolean
  resendConfigured?: boolean
  reachable?: boolean
}

interface HealthData {
  status: string
  timestamp: string
  checks: {
    database: HealthCheck
    storage: HealthCheck
    email: HealthCheck
    realtime: HealthCheck
  }
  deployment?: {
    gitCommit: string | null
    region: string | null
    environment: string | null
  }
  uptimeSeconds?: number
  degraded?: string[]
}

type Tone = 'ok' | 'warn' | 'error'

const TONE_DOT: Record<Tone, string> = {
  ok: 'bg-emerald-500',
  warn: 'bg-amber-500',
  error: 'bg-red-500',
}

const TONE_BADGE: Record<Tone, string> = {
  ok: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  warn: 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  error: 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300 border-red-200 dark:border-red-800',
}

function StatusDot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
  return (
    <span className="relative flex size-2.5 shrink-0">
      {pulse && (
        <span
          className={`absolute inline-flex h-full w-full animate-ping rounded-full ${TONE_DOT[tone]} opacity-60`}
        />
      )}
      <span className={`relative inline-flex size-2.5 rounded-full ${TONE_DOT[tone]}`} />
    </span>
  )
}

function HealthRow({
  icon: Icon,
  title,
  tone,
  badge,
  detail,
}: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  tone: Tone
  badge: string
  detail: string
}) {
  return (
    <div className="flex items-center gap-3 py-2.5">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
        <Icon className="size-4 text-muted-foreground" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium">{title}</p>
          <Badge variant="outline" className={`h-5 px-1.5 text-[10px] font-semibold ${TONE_BADGE[tone]}`}>
            {badge}
          </Badge>
        </div>
        <p className="truncate text-xs text-muted-foreground">{detail}</p>
      </div>
      <StatusDot tone={tone} pulse={tone === 'error'} />
    </div>
  )
}

export function SystemHealthPanel() {
  const { data, isLoading, isError, dataUpdatedAt } = useQuery<{ success: boolean; data: HealthData }>({
    queryKey: ['system-health'],
    queryFn: () => fetch('/api/health?detailed=1').then((r) => r.json()),
    refetchInterval: 30_000,
    retry: 1,
    staleTime: 15_000,
  })

  const health = data?.data

  return (
    <Card className="shadow-sm">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <div className="flex items-center gap-2">
          <div className="flex size-9 items-center justify-center rounded-lg bg-gradient-to-br from-slate-600 to-slate-800 shadow-sm">
            <Activity className="size-4.5 text-white" />
          </div>
          <div>
            <CardTitle className="text-base">System Health</CardTitle>
            <CardDescription className="text-xs">
              Live subsystem readiness — auto-refreshes every 30s
            </CardDescription>
          </div>
        </div>
        {health?.deployment?.gitCommit ? (
          <Badge variant="outline" className="font-mono text-[10px] text-muted-foreground">
            {health.deployment.gitCommit.slice(0, 7)}
            {health.deployment.region ? ` · ${health.deployment.region}` : ''}
          </Badge>
        ) : null}
      </CardHeader>
      <CardContent className="pt-0">
        {isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 py-2">
                <Skeleton className="size-9 rounded-lg" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-3 w-44" />
                </div>
                <Skeleton className="size-2.5 rounded-full" />
              </div>
            ))}
          </div>
        ) : isError || !health ? (
          <HealthRow
            icon={Database}
            title="Health service"
            tone="error"
            badge="UNREACHABLE"
            detail="Could not load the health report — the dashboard will keep retrying."
          />
        ) : (
          <div className="divide-y divide-border/60">
            <HealthRow
              icon={Database}
              title="Database"
              tone="ok"
              badge={health.checks.database.latencyMs != null ? `${health.checks.database.latencyMs} ms` : 'OK'}
              detail="PostgreSQL reachable — sessions, queue and gallery reads/writes are live."
            />
            <HealthRow
              icon={HardDrive}
              title="Photo Storage"
              tone={health.checks.storage.configured ? 'ok' : 'warn'}
              badge={health.checks.storage.configured ? 'CONFIGURED' : 'NOT CONFIGURED'}
              detail={
                health.checks.storage.configured
                  ? 'Supabase Storage ready — digital copies and boomerang shares are enabled.'
                  : 'Supabase Storage is not configured — QR digital copies and boomerang sharing will fail.'
              }
            />
            <HealthRow
              icon={Mail}
              title="Email Delivery"
              tone={health.checks.email.smtpConfigured || health.checks.email.resendConfigured ? 'ok' : 'warn'}
              badge={
                health.checks.email.smtpConfigured && health.checks.email.resendConfigured
                  ? 'SMTP + RESEND'
                  : health.checks.email.smtpConfigured
                    ? 'SMTP'
                    : health.checks.email.resendConfigured
                      ? 'RESEND'
                      : 'NOT CONFIGURED'
              }
              detail={
                health.checks.email.smtpConfigured || health.checks.email.resendConfigured
                  ? 'At least one delivery path is ready (Gmail SMTP primary, Resend HTTPS fallback).'
                  : 'No email provider configured — delivery emails will queue instead of sending.'
              }
            />
            <HealthRow
              icon={RadioTower}
              title="Realtime Updates"
              tone={health.checks.realtime.reachable ? 'ok' : 'warn'}
              badge={health.checks.realtime.reachable ? 'CONNECTED' : 'OFFLINE'}
              detail={
                health.checks.realtime.reachable
                  ? 'WebSocket broadcast service reachable — live queue and display sync work.'
                  : 'Broadcast service unreachable — dashboards still work, updates refresh on page load.'
              }
            />
            <div className="flex items-center gap-3 py-2.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
                <Rocket className="size-4 text-muted-foreground" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium">Deployment</p>
                  <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-semibold bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300 border-sky-200 dark:border-sky-800">
                    {health.deployment?.environment?.toUpperCase() || 'PRODUCTION'}
                  </Badge>
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {health.uptimeSeconds != null
                    ? `Instance uptime ${Math.floor(health.uptimeSeconds / 60)}m ${health.uptimeSeconds % 60}s`
                    : 'Instance running'}
                  {dataUpdatedAt ? ` · last checked ${format(new Date(dataUpdatedAt), 'h:mm:ss a')}` : ''}
                </p>
              </div>
              {health.degraded && health.degraded.length > 0 ? (
                <StatusDot tone="warn" />
              ) : (
                <StatusDot tone="ok" />
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

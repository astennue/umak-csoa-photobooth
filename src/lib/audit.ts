import { db } from '@/lib/db'
import type { AuthContext } from '@/lib/auth'

/**
 * Industry-grade audit trail helper.
 *
 * - Every mutation that changes persistent state should call recordAudit()
 *   after a successful DB write.
 * - Fire-and-forget: an audit failure is logged but NEVER breaks or rolls
 *   back the main operation.
 * - Secrets are redacted from details before persisting (keys containing
 *   password / secret / token / key / credential / smtp pass, etc.).
 * - Details are capped so a single audit row can never bloat the database.
 */

const MAX_DETAILS_LENGTH = 8000

/** Keys whose values must never be written to the audit trail. */
const SENSITIVE_KEY_PATTERN =
  /(pass(word)?|secret|token|api[-_]?key|credential|authorization|private[-_]?key|smtp.*pass|service[-_]?role)/i

/** Redact sensitive values inside an arbitrary JSON-like structure. */
export function redactSensitive(
  value: unknown,
  depth = 0
): unknown {
  if (depth > 6) return '[truncated]'
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    // Long base64-ish payloads (photos, data URLs) are never useful in audit rows
    if (value.length > 512 && /^(data:|https?:\/\/|\/|[A-Za-z0-9+/=]+$)/.test(value.slice(0, 64))) {
      return `[omitted: ${value.length} chars]`
    }
    return value
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((v) => redactSensitive(v, depth + 1))
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_PATTERN.test(k) ? '[redacted]' : redactSensitive(v, depth + 1)
    }
    return out
  }
  return String(value)
}

export interface AuditInput {
  /** Auth context of the performing user (provides userId). */
  ctx: Pick<AuthContext, 'userId'> & { userId: string | null }
  /** Action verb, e.g. CREATE | UPDATE | DELETE | QUEUE_ADD | PRINT_JOB_CREATED */
  action: string
  /** Entity class, e.g. User | Event | Device | Template | Organization | Setting | QueueEntry */
  entityType: string
  entityId?: string | null
  organizationId?: string | null
  eventId?: string | null
  sessionId?: string | null
  /** Structured details (object is JSON-stringified and redacted; string kept as-is). */
  details?: Record<string, unknown> | unknown[] | string | null
}

/**
 * Record an audit log entry. Never throws — safe to call fire-and-forget
 * (with `await` or without) right after any successful mutation.
 */
export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    let details: string | null = null
    if (input.details != null) {
      if (typeof input.details === 'string') {
        details = input.details
      } else {
        details = JSON.stringify(redactSensitive(input.details))
      }
      if (details && details.length > MAX_DETAILS_LENGTH) {
        details = details.slice(0, MAX_DETAILS_LENGTH)
      }
    }

    await db.auditLog.create({
      data: {
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        organizationId: input.organizationId ?? null,
        eventId: input.eventId ?? null,
        sessionId: input.sessionId ?? null,
        // userId links the row to the User record (relation + name resolution);
        // performedBy kept for backward compatibility with older rows.
        userId: input.ctx.userId ?? null,
        performedBy: input.ctx.userId ?? null,
        details,
      },
    })
  } catch (err) {
    // Audit log failure must never block the main operation
    console.error(
      '[AUDIT] Failed to record audit log:',
      err instanceof Error ? err.message : err
    )
  }
}

/** Compute a shallow before/after diff of the fields that actually changed. */
export function auditChangedFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields: string[]
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {}
  for (const f of fields) {
    const b = before[f]
    const a = after[f]
    const bs =
      b instanceof Date ? b.toISOString() : b === undefined ? undefined : b
    const as =
      a instanceof Date ? a.toISOString() : a === undefined ? undefined : a
    if (bs !== as && (bs !== undefined || as !== undefined)) {
      changes[f] = { from: redactSensitive(bs ?? null), to: redactSensitive(a ?? null) }
    }
  }
  return changes
}

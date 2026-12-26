// ── Shared status constants ────────────────────────────────────────────────
// Single source of truth for queue entry and session statuses.
// Used by both API routes (server-side validation) and client components
// (UI transitions and labels). Keep transitions in sync with the
// QueueEntry/Session status flows described in prisma/schema.prisma.

// --- Queue entry statuses ---

export const QUEUE_STATUSES = [
  'WAITING',
  'NOTIFIED',
  'ACTIVE',
  'COMPLETED',
  'SKIPPED',
  'CANCELLED',
] as const

export type QueueStatus = (typeof QUEUE_STATUSES)[number]

export const QUEUE_TRANSITIONS: Record<string, string[]> = {
  WAITING: ['NOTIFIED', 'ACTIVE', 'SKIPPED', 'CANCELLED'],
  NOTIFIED: ['ACTIVE', 'SKIPPED', 'CANCELLED'],
  ACTIVE: ['COMPLETED', 'SKIPPED', 'CANCELLED'],
  COMPLETED: [],
  SKIPPED: [],
  CANCELLED: [],
}

export const QUEUE_STATUS_LABELS: Record<string, string> = {
  WAITING: 'Waiting',
  NOTIFIED: 'Notified',
  ACTIVE: 'Active',
  COMPLETED: 'Completed',
  SKIPPED: 'Skipped',
  CANCELLED: 'Cancelled',
}

// --- Session statuses ---

export const SESSION_STATUSES = [
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const

export type SessionStatus = (typeof SESSION_STATUSES)[number]

export const SESSION_TRANSITIONS: Record<string, string[]> = {
  SCHEDULED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
}

export const SESSION_STATUS_LABELS: Record<string, string> = {
  SCHEDULED: 'Scheduled',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
}

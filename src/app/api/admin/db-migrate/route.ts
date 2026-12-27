import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext, isSuperAdmin } from '@/lib/auth';

/**
 * Idempotent, additive-only database schema sync endpoint.
 *
 * Purpose: production runs on Supabase, which cannot always be reached over
 * TCP from the machine running `prisma db push`. When schema.prisma gains new
 * columns/tables, production can drift behind, causing runtime errors such as:
 *   "Invalid `prisma.template.create()` invocation: The column `retakeLimit`
 *    does not exist in the current database."
 *
 * - GET  (SUPER_ADMIN): report-only drift check. No DDL executed.
 * - POST (SUPER_ADMIN): applies ONLY additive, idempotent DDL for missing
 *   pieces (CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / CREATE
 *   UNIQUE INDEX IF NOT EXISTS). Nothing is dropped, renamed, or retyped.
 *   Existing data is always preserved.
 *
 * Whenever schema.prisma gains new columns, extend the DESIRED manifest below.
 */

interface ColumnDef {
  name: string;
  /** SQL fragment for this column, e.g. `"retakeLimit" INTEGER NOT NULL DEFAULT 2` */
  sql: string;
}

interface TableDef {
  name: string;
  columns: ColumnDef[];
  /** FK clauses used ONLY when the table has to be created from scratch */
  fk?: string[];
}

function col(name: string, type: string, opts: { nn?: boolean; def?: string } = {}): ColumnDef {
  const nn = opts.nn ? ' NOT NULL' : '';
  const def = opts.def ? ` DEFAULT ${opts.def}` : '';
  return { name, sql: `"${name}" ${type}${nn}${def}` };
}

const TS = 'TIMESTAMP(3)';

const DESIRED: TableDef[] = [
  {
    name: 'Organization',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('name', 'TEXT', { nn: true }),
      col('description', 'TEXT'),
      col('logoUrl', 'TEXT'),
      col('email', 'TEXT'),
      col('phone', 'TEXT'),
      col('active', 'BOOLEAN', { nn: true, def: 'true' }),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
  },
  {
    name: 'User',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('email', 'TEXT', { nn: true }),
      col('password', 'TEXT', { nn: true }),
      col('plainPassword', 'TEXT'),
      col('name', 'TEXT', { nn: true }),
      col('role', 'TEXT', { nn: true, def: `'FACILITATOR'` }),
      col('organizationId', 'TEXT'),
      col('active', 'BOOLEAN', { nn: true, def: 'true' }),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
    fk: [`FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE`],
  },
  {
    name: 'Event',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('name', 'TEXT', { nn: true }),
      col('description', 'TEXT'),
      col('organizationId', 'TEXT', { nn: true }),
      col('location', 'TEXT'),
      col('startDate', TS, { nn: true }),
      col('endDate', TS),
      col('status', 'TEXT', { nn: true, def: `'DRAFT'` }),
      col('maxSessions', 'INTEGER', { nn: true, def: '100' }),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
    fk: [`FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE`],
  },
  {
    name: 'Template',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('eventId', 'TEXT', { nn: true }),
      col('name', 'TEXT', { nn: true }),
      col('description', 'TEXT'),
      col('stripImageUrl', 'TEXT'),
      col('frameUrl', 'TEXT'),
      col('overlayUrl', 'TEXT'),
      col('placeholders', 'TEXT'),
      col('layout', 'TEXT'),
      col('captureMode', 'TEXT', { nn: true, def: `'manual'` }),
      col('captureDelay', 'INTEGER', { def: '3' }),
      col('includeGif', 'BOOLEAN', { nn: true, def: 'false' }),
      col('printAuto', 'BOOLEAN', { nn: true, def: 'false' }),
      col('emailAuto', 'BOOLEAN', { nn: true, def: 'false' }),
      col('qrCode', 'BOOLEAN', { nn: true, def: 'true' }),
      col('retakeLimit', 'INTEGER', { nn: true, def: '2' }),
      col('emailStatic', 'BOOLEAN', { nn: true, def: 'true' }),
      col('emailBoomerang', 'BOOLEAN', { nn: true, def: 'true' }),
      col('active', 'BOOLEAN', { nn: true, def: 'true' }),
      col('settings', 'TEXT'),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
    fk: [`FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE`],
  },
  {
    name: 'Session',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('eventId', 'TEXT', { nn: true }),
      col('guestName', 'TEXT', { nn: true }),
      col('guestEmail', 'TEXT'),
      col('guestPhone', 'TEXT'),
      col('status', 'TEXT', { nn: true, def: `'SCHEDULED'` }),
      col('notes', 'TEXT'),
      col('templateId', 'TEXT'),
      col('retakeCount', 'INTEGER', { nn: true, def: '0' }),
      col('startedAt', TS),
      col('completedAt', TS),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
    fk: [
      `FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `FOREIGN KEY ("templateId") REFERENCES "Template"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
  },
  {
    name: 'QueueEntry',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('eventId', 'TEXT', { nn: true }),
      col('sessionId', 'TEXT'),
      col('position', 'INTEGER', { nn: true }),
      col('status', 'TEXT', { nn: true, def: `'WAITING'` }),
      col('name', 'TEXT', { nn: true }),
      col('email', 'TEXT'),
      col('phone', 'TEXT'),
      col('notifiedAt', TS),
      col('activatedAt', TS),
      col('completedAt', TS),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
    fk: [
      `FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
  },
  {
    name: 'Gallery',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('eventId', 'TEXT', { nn: true }),
      col('sessionId', 'TEXT'),
      col('photoUrl', 'TEXT', { nn: true }),
      col('thumbnailUrl', 'TEXT'),
      col('caption', 'TEXT'),
      col('isPublic', 'BOOLEAN', { nn: true, def: 'true' }),
      col('isFavorite', 'BOOLEAN', { nn: true, def: 'false' }),
      col('deletedAt', TS),
      col('deletedBy', 'TEXT'),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
    fk: [
      `FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
      `FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
  },
  {
    name: 'AuditLog',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('organizationId', 'TEXT'),
      col('eventId', 'TEXT'),
      col('sessionId', 'TEXT'),
      col('userId', 'TEXT'),
      col('action', 'TEXT', { nn: true }),
      col('entityType', 'TEXT', { nn: true }),
      col('entityId', 'TEXT'),
      col('details', 'TEXT'),
      col('performedBy', 'TEXT'),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
    ],
    fk: [
      `FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      `FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      `FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
      `FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
  },
  {
    name: 'EmailLog',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('to', 'TEXT', { nn: true }),
      col('subject', 'TEXT', { nn: true }),
      col('status', 'TEXT', { nn: true, def: `'QUEUED'` }),
      col('photoUrl', 'TEXT'),
      col('error', 'TEXT'),
      col('sessionId', 'TEXT'),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
    fk: [`FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE`],
  },
  {
    name: 'Device',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('eventId', 'TEXT', { nn: true }),
      col('name', 'TEXT', { nn: true }),
      col('type', 'TEXT', { nn: true, def: `'PHOTOBOOTH'` }),
      col('status', 'TEXT', { nn: true, def: `'OFFLINE'` }),
      col('lastHeartbeat', TS),
      col('ipAddress', 'TEXT'),
      col('firmware', 'TEXT'),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
    fk: [`FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE`],
  },
  {
    name: 'PhotoShare',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('token', 'TEXT', { nn: true }),
      col('photoUrl', 'TEXT', { nn: true }),
      col('mediaType', 'TEXT', { nn: true, def: `'photo'` }),
      col('sessionId', 'TEXT'),
      col('expiresAt', TS),
      col('revoked', 'BOOLEAN', { nn: true, def: 'false' }),
      col('viewCount', 'INTEGER', { nn: true, def: '0' }),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
    fk: [`FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE`],
  },
  {
    name: 'AppSetting',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('key', 'TEXT', { nn: true }),
      col('value', 'TEXT', { nn: true }),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
  },
  {
    name: 'SupabaseConfig',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('key', 'TEXT', { nn: true }),
      col('value', 'TEXT', { nn: true }),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
  },
  {
    name: 'PrintJob',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('eventId', 'TEXT'),
      col('sessionId', 'TEXT'),
      col('templateId', 'TEXT'),
      col('photoUrl', 'TEXT', { nn: true }),
      col('mediaSize', 'TEXT', { nn: true, def: `'2x6'` }),
      col('copies', 'INTEGER', { nn: true, def: '1' }),
      col('status', 'TEXT', { nn: true, def: `'PENDING'` }),
      col('error', 'TEXT'),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
  },
  {
    name: 'EmailConfig',
    columns: [
      col('id', 'TEXT', { nn: true }),
      col('key', 'TEXT', { nn: true }),
      col('value', 'TEXT', { nn: true }),
      col('createdAt', TS, { nn: true, def: 'CURRENT_TIMESTAMP' }),
      col('updatedAt', TS, { nn: true }),
    ],
  },
];

const UNIQUE_INDEXES: Array<{ name: string; table: string; column: string }> = [
  { name: 'User_email_key', table: 'User', column: 'email' },
  { name: 'PhotoShare_token_key', table: 'PhotoShare', column: 'token' },
  { name: 'AppSetting_key_key', table: 'AppSetting', column: 'key' },
  { name: 'SupabaseConfig_key_key', table: 'SupabaseConfig', column: 'key' },
  { name: 'EmailConfig_key_key', table: 'EmailConfig', column: 'key' },
];

async function getSuperAdmin() {
  const ctx = await getAuthContext();
  if (!ctx.userId || !isSuperAdmin(ctx)) return null;
  return ctx;
}

async function introspect(): Promise<Map<string, Set<string>>> {
  const rows: Array<{ table_name: string; column_name: string }> = await db.$queryRawUnsafe(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`
  );
  const map = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!map.has(r.table_name)) map.set(r.table_name, new Set());
    map.get(r.table_name)!.add(r.column_name);
  }
  return map;
}

function computeDrift(existing: Map<string, Set<string>>) {
  const missingTables: string[] = [];
  const missingColumns: Record<string, string[]> = {};
  for (const t of DESIRED) {
    const cols = existing.get(t.name);
    if (!cols) {
      missingTables.push(t.name);
      continue;
    }
    const missing = t.columns.filter((c) => !cols.has(c.name)).map((c) => c.name);
    if (missing.length > 0) missingColumns[t.name] = missing;
  }
  return { missingTables, missingColumns };
}

function buildStatements(drift: { missingTables: string[]; missingColumns: Record<string, string[]> }) {
  const stmts: string[] = [];
  for (const t of DESIRED) {
    if (drift.missingTables.includes(t.name)) {
      const defs = t.columns.map((c) => c.sql);
      if (t.fk) defs.push(...t.fk);
      stmts.push(`CREATE TABLE IF NOT EXISTS "${t.name}" (${defs.join(', ')})`);
      continue; // freshly created table already has every column
    }
    const missing = drift.missingColumns[t.name];
    if (!missing) continue;
    for (const c of t.columns) {
      if (missing.includes(c.name)) {
        stmts.push(`ALTER TABLE "${t.name}" ADD COLUMN IF NOT EXISTS ${c.sql}`);
      }
    }
  }
  for (const u of UNIQUE_INDEXES) {
    stmts.push(`CREATE UNIQUE INDEX IF NOT EXISTS "${u.name}" ON "${u.table}"("${u.column}")`);
  }
  return stmts;
}

export async function GET(_request: NextRequest) {
  try {
    const admin = await getSuperAdmin();
    if (!admin) return errorResponse('Unauthorized - SUPER_ADMIN only', 401);

    const existing = await introspect();
    const drift = computeDrift(existing);
    const wouldApply = buildStatements(drift);
    return successResponse({
      mode: 'report-only',
      missingTables: drift.missingTables,
      missingColumns: drift.missingColumns,
      statementsWouldApply: wouldApply,
      upToDate: wouldApply.length === 0,
    });
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

export async function POST(_request: NextRequest) {
  try {
    const admin = await getSuperAdmin();
    if (!admin) return errorResponse('Unauthorized - SUPER_ADMIN only', 401);

    const existing = await introspect();
    const drift = computeDrift(existing);
    const statements = buildStatements(drift);

    const applied: string[] = [];
    const failed: Array<{ statement: string; error: string }> = [];

    for (const stmt of statements) {
      try {
        await db.$executeRawUnsafe(stmt);
        applied.push(stmt);
      } catch (e: any) {
        failed.push({ statement: stmt, error: e?.message || String(e) });
      }
    }

    const after = await introspect();
    const driftAfter = computeDrift(after);

    return successResponse({
      mode: 'applied',
      appliedCount: applied.length,
      applied,
      failed,
      stillMissing: driftAfter,
      upToDate: driftAfter.missingTables.length === 0 && Object.keys(driftAfter.missingColumns).length === 0,
    });
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

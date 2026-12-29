import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { errorResponse } from '@/lib/api-utils';
import { getAuthContext, getOrgScope } from '@/lib/auth';
import { logEvent } from '@/lib/logger';

/**
 * GET /api/sessions/export — CSV export of photobooth sessions (operations feature).
 *
 * Professional-tier rationale: coordinators regularly need the session data
 * outside the app — post-event reports to the student council, attendance
 * reconciliation, budget justifications. This endpoint streams a
 * spreadsheet-ready CSV (Excel-friendly UTF-8 BOM included) using exactly the
 * same RBAC scoping as the sessions list API:
 *   - SUPER_ADMIN  → all sessions
 *   - ORG_ADMIN / FACILITATOR → only sessions of their organization's events
 *
 * Honors the same optional filters as the list route (?eventId=, ?status=).
 * Hard-capped at 10,000 rows so a monster export can never take down a
 * serverless function.
 */
const EXPORT_ROW_CAP = 10_000;

function csvEscape(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function iso(value: Date | null | undefined): string {
  return value ? new Date(value).toISOString() : '';
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const searchParams = new URL(request.url).searchParams;
    const eventId = searchParams.get('eventId') || '';
    const status = searchParams.get('status') || '';

    const where: any = {};
    if (eventId) where.eventId = eventId;
    if (status) where.status = status;

    // RBAC — identical scoping to GET /api/sessions
    const orgScope = getOrgScope(ctx);
    if (orgScope) {
      where.event = { organizationId: orgScope };
    }

    const sessions = await db.session.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: EXPORT_ROW_CAP,
      include: {
        event: { select: { name: true } },
        template: { select: { name: true } },
        _count: { select: { gallery: true, photoShares: true, queueEntries: true } },
      },
    });

    const header = [
      'Session ID',
      'Event',
      'Template',
      'Guest Name',
      'Guest Email',
      'Guest Phone',
      'Status',
      'Retakes Used',
      'Photos Captured',
      'Digital Shares',
      'Queue Entries',
      'Started At',
      'Completed At',
      'Created At',
      'Notes',
    ];

    const lines: string[] = [header.map(csvEscape).join(',')];
    for (const s of sessions) {
      lines.push([
        s.id,
        s.event?.name ?? '',
        s.template?.name ?? '',
        s.guestName,
        s.guestEmail ?? '',
        s.guestPhone ?? '',
        s.status,
        s.retakeCount,
        s._count.gallery,
        s._count.photoShares,
        s._count.queueEntries,
        iso(s.startedAt),
        iso(s.completedAt),
        iso(s.createdAt),
        s.notes ?? '',
      ].map(csvEscape).join(','));
    }

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const filename = `sessions-export-${stamp}.csv`;

    logEvent('info', 'sessions.export', {
      rows: sessions.length,
      role: ctx.role,
      eventId: eventId || null,
      status: status || null,
    });

    // UTF-8 BOM makes Excel/Sheets detect encoding correctly for names with Filipino characters.
    const csv = '\uFEFF' + lines.join('\r\n');

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    logEvent('error', 'sessions.export_failed', { error: String(err?.message || err) });
    return errorResponse(err.message, 500);
  }
}

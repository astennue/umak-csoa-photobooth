import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse, getSearchParams } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg, getOrgScope } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';

export async function GET(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    // Note: parsed manually (instead of paginateRequest) so the queue board can
    // fetch up to 200 entries at once and avoid silently truncating large queues.
    const searchParams = getSearchParams(request);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1') || 1);
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get('limit') || '20') || 20));
    const skip = (page - 1) * limit;
    const eventId = searchParams.get('eventId') || '';
    const status = searchParams.get('status') || '';

    const where: any = {};
    if (eventId) where.eventId = eventId;
    if (status) where.status = status;

    // RBAC: ORG_ADMIN and FACILITATOR can only see queue for their org's events
    const orgScope = getOrgScope(ctx);
    if (orgScope) {
      where.event = { organizationId: orgScope };
    }

    const [items, total] = await Promise.all([
      db.queueEntry.findMany({
        where,
        skip,
        take: limit,
        orderBy: { position: 'asc' },
        include: {
          event: { select: { id: true, name: true } },
          queueSession: { select: { id: true, guestName: true } },
        },
      }),
      db.queueEntry.count({ where }),
    ]);

    return successResponse(items, 200, { total, page, limit });
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const body = await request.json();
    const { eventId, sessionId, name, email, phone } = body;

    if (!eventId || typeof eventId !== 'string' || eventId.trim() === '') {
      return errorResponse('Event ID is required', 400);
    }
    if (!name || typeof name !== 'string' || name.trim() === '') {
      return errorResponse('Name is required', 400);
    }

    const event = await db.event.findUnique({ where: { id: eventId } });
    if (!event) {
      return errorResponse('Event not found', 400);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only add to queue for their org's events
    if (!canAccessOrg(ctx, event.organizationId)) {
      return errorResponse('You can only add to queue for events in your organization', 403);
    }

    // Auto-assign next position transactionally (read-then-write was prone to
    // duplicate positions under concurrent inserts; Serializable isolation plus
    // Prisma's automatic retry on serialization conflicts fixes that).
    const entry = await db.$transaction(async (tx) => {
      const maxPosition = await tx.queueEntry.findFirst({
        where: { eventId, status: { in: ['WAITING', 'NOTIFIED', 'ACTIVE'] } },
        orderBy: { position: 'desc' },
        select: { position: true },
      });

      const position = (maxPosition?.position || 0) + 1;

      return tx.queueEntry.create({
        data: {
          eventId,
          sessionId: sessionId?.trim() || null,
          name: name.trim(),
          email: email?.trim() || null,
          phone: phone?.trim() || null,
          position,
          status: 'WAITING',
        },
        include: {
          event: { select: { id: true, name: true } },
          queueSession: { select: { id: true, guestName: true } },
        },
      });
    }, {
      isolationLevel: 'Serializable',
    });

    await recordAudit({
      ctx,
      action: 'QUEUE_ADD',
      entityType: 'QueueEntry',
      entityId: entry.id,
      organizationId: event.organizationId,
      eventId: event.id,
      sessionId: entry.sessionId,
      details: {
        name: entry.name,
        position: entry.position,
        event: event.name,
        hasEmail: !!entry.email,
        hasPhone: !!entry.phone,
      },
    });

    return successResponse(entry, 201);
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

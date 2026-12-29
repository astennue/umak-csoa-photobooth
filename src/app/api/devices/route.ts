import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse, paginateRequest, getSearchParams } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg, isFacilitator, getOrgScope } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';

const HEARTBEAT_STALE_MS = 2 * 60 * 1000;

/** Derived liveness from the last heartbeat: LIVE (<2 min) / STALE (older) / NEVER. */
function connectionState(lastHeartbeat: Date | null): 'LIVE' | 'STALE' | 'NEVER' {
  if (!lastHeartbeat) return 'NEVER';
  return Date.now() - new Date(lastHeartbeat).getTime() < HEARTBEAT_STALE_MS ? 'LIVE' : 'STALE';
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const { page, limit, skip } = paginateRequest(request);
    const searchParams = getSearchParams(request);
    const eventId = searchParams.get('eventId') || '';
    const status = searchParams.get('status') || '';
    const type = searchParams.get('type') || '';

    const where: any = {};
    if (eventId) where.eventId = eventId;
    if (status) where.status = status;
    if (type) where.type = type;

    // RBAC: ORG_ADMIN and FACILITATOR can only see devices for their org's events
    const orgScope = getOrgScope(ctx);
    if (orgScope) {
      where.event = { organizationId: orgScope };
    }

    const [items, total] = await Promise.all([
      db.device.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: { event: { select: { id: true, name: true } } },
      }),
      db.device.count({ where }),
    ]);

    // Additive derived liveness fields — the stored status field is untouched.
    const withConnection = items.map((d) => ({
      ...d,
      connectionState: connectionState(d.lastHeartbeat),
    }));

    return successResponse(withConnection, 200, { total, page, limit });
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

    // RBAC: FACILITATOR cannot register devices
    if (isFacilitator(ctx)) {
      return errorResponse('Facilitators cannot register devices', 403);
    }

    const body = await request.json();
    const { eventId, name, type, status, ipAddress, firmware } = body;

    if (!eventId || typeof eventId !== 'string' || eventId.trim() === '') {
      return errorResponse('Event ID is required', 400);
    }
    if (!name || typeof name !== 'string' || name.trim() === '') {
      return errorResponse('Device name is required', 400);
    }

    const validTypes = ['PHOTOBOOTH', 'PRINTER', 'KIOSK'];
    if (type && !validTypes.includes(type)) {
      return errorResponse(`Type must be one of: ${validTypes.join(', ')}`, 400);
    }

    const validStatuses = ['ONLINE', 'OFFLINE', 'BUSY', 'ERROR'];
    if (status && !validStatuses.includes(status)) {
      return errorResponse(`Status must be one of: ${validStatuses.join(', ')}`, 400);
    }

    const event = await db.event.findUnique({ where: { id: eventId } });
    if (!event) {
      return errorResponse('Event not found', 400);
    }

    // RBAC: ORG_ADMIN can only register devices for their org's events
    if (!canAccessOrg(ctx, event.organizationId)) {
      return errorResponse('You can only register devices for events in your organization', 403);
    }

    const device = await db.device.create({
      data: {
        eventId,
        name: name.trim(),
        type: type || 'PHOTOBOOTH',
        status: status || 'OFFLINE',
        ipAddress: ipAddress?.trim() || null,
        firmware: firmware?.trim() || null,
      },
      include: { event: { select: { id: true, name: true } } },
    });

    await recordAudit({
      ctx,
      action: 'CREATE',
      entityType: 'Device',
      entityId: device.id,
      organizationId: event.organizationId,
      eventId: event.id,
      details: {
        name: device.name,
        type: device.type,
        status: device.status,
        ipAddress: device.ipAddress,
        firmware: device.firmware,
        event: event.name,
      },
    });

    return successResponse(device, 201);
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

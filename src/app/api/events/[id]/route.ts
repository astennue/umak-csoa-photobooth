import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg, isSuperAdmin } from '@/lib/auth';
import { recordAudit, auditChangedFields } from '@/lib/audit';

const VALID_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'];
const STATUS_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['ACTIVE', 'CANCELLED'],
  ACTIVE: ['PAUSED', 'COMPLETED', 'CANCELLED'],
  PAUSED: ['ACTIVE', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const { id } = await params;
    const event = await db.event.findUnique({
      where: { id },
      include: {
        organization: { select: { id: true, name: true } },
        _count: { select: { sessions: true, queueEntries: true, templates: true, gallery: true, devices: true } },
      },
    });

    if (!event) {
      return errorResponse('Event not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only view events in their own org
    if (!canAccessOrg(ctx, event.organizationId)) {
      return errorResponse('You can only view events in your organization', 403);
    }

    return successResponse(event);
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const { id } = await params;
    const body = await request.json();

    const existing = await db.event.findUnique({ where: { id } });
    if (!existing) {
      return errorResponse('Event not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only edit events in their org
    if (!canAccessOrg(ctx, existing.organizationId)) {
      return errorResponse('You can only edit events in your organization', 403);
    }

    const { name, description, location, startDate, endDate, status, maxSessions, organizationId } = body;

    // Only SUPER_ADMIN can change the organization of an event
    if (organizationId && organizationId !== existing.organizationId && !isSuperAdmin(ctx)) {
      return errorResponse('Only Super Admins can move events between organizations', 403);
    }

    if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) {
      return errorResponse('Name must be a non-empty string', 400);
    }
    if (status && !VALID_STATUSES.includes(status)) {
      return errorResponse(`Status must be one of: ${VALID_STATUSES.join(', ')}`, 400);
    }
    if (status && !STATUS_TRANSITIONS[existing.status]?.includes(status)) {
      return errorResponse(`Cannot transition from ${existing.status} to ${status}. Allowed: ${STATUS_TRANSITIONS[existing.status]?.join(', ') || 'none'}`, 400);
    }

    const event = await db.event.update({
      where: { id },
      data: {
        ...(name !== undefined && { name: name.trim() }),
        ...(description !== undefined && { description: description?.trim() || null }),
        ...(location !== undefined && { location: location?.trim() || null }),
        ...(startDate !== undefined && { startDate: new Date(startDate) }),
        ...(endDate !== undefined && { endDate: endDate ? new Date(endDate) : null }),
        ...(status && { status }),
        ...(maxSessions !== undefined && { maxSessions }),
        ...(isSuperAdmin(ctx) && organizationId !== undefined && { organizationId }),
      },
      include: { organization: { select: { id: true, name: true } } },
    });

    await recordAudit({
      ctx,
      action: 'UPDATE',
      entityType: 'Event',
      entityId: id,
      organizationId: existing.organizationId,
      eventId: id,
      details: {
        name: event.name,
        changed: auditChangedFields(
          existing as unknown as Record<string, unknown>,
          event as unknown as Record<string, unknown>,
          ['name', 'description', 'location', 'startDate', 'endDate', 'status', 'maxSessions', 'organizationId']
        ),
      },
    });

    return successResponse(event);
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const { id } = await params;

    const existing = await db.event.findUnique({ where: { id } });
    if (!existing) {
      return errorResponse('Event not found', 404);
    }

    // RBAC: Only SUPER_ADMIN can delete events (cascade deletes sessions, queue, etc.)
    if (!isSuperAdmin(ctx)) {
      return errorResponse('Only Super Admins can delete events', 403);
    }

    const deletedEvent = await db.event.delete({ where: { id } });

    await recordAudit({
      ctx,
      action: 'DELETE',
      entityType: 'Event',
      entityId: id,
      details: {
        deleted: {
          name: deletedEvent.name,
          status: deletedEvent.status,
          location: deletedEvent.location,
          startDate: deletedEvent.startDate,
        },
      },
    });

    return successResponse({ deleted: true });
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

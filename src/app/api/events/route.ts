import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse, paginateRequest, getSearchParams } from '@/lib/api-utils';
import { getAuthContext, getOrgScope, isFacilitator } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';

export async function GET(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const { page, limit, skip } = paginateRequest(request);
    const searchParams = getSearchParams(request);
    const organizationId = searchParams.get('organizationId') || '';
    const status = searchParams.get('status') || '';
    const search = searchParams.get('search') || '';

    const where: any = {};
    if (status) where.status = status;
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { description: { contains: search } },
        { location: { contains: search } },
      ];
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only see their own org's events
    const orgScope = getOrgScope(ctx);
    if (orgScope) {
      where.organizationId = orgScope;
    } else if (organizationId) {
      // SUPER_ADMIN can filter by any org
      where.organizationId = organizationId;
    }

    const [items, total] = await Promise.all([
      db.event.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          organization: { select: { id: true, name: true } },
          _count: { select: { sessions: true, queueEntries: true, templates: true, gallery: true, devices: true } },
        },
      }),
      db.event.count({ where }),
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
    const { name, description, organizationId, location, startDate, endDate, status, maxSessions } = body;

    if (!name || typeof name !== 'string' || name.trim() === '') {
      return errorResponse('Name is required and must be a non-empty string', 400);
    }

    // Determine the effective organizationId
    let effectiveOrgId = organizationId;

    // RBAC: ORG_ADMIN and FACILITATOR can only create events for their own org
    // FACILITATOR auto-assigns their orgId
    if (isFacilitator(ctx) || ctx.role === 'ORG_ADMIN') {
      if (!ctx.organizationId) {
        return errorResponse('You are not assigned to an organization', 403);
      }
      effectiveOrgId = ctx.organizationId;
    }

    if (!effectiveOrgId || typeof effectiveOrgId !== 'string' || effectiveOrgId.trim() === '') {
      return errorResponse('Organization ID is required', 400);
    }
    if (!startDate) {
      return errorResponse('Start date is required', 400);
    }

    const validStatuses = ['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'];
    if (status && !validStatuses.includes(status)) {
      return errorResponse(`Status must be one of: ${validStatuses.join(', ')}`, 400);
    }

    // Verify organization exists
    const org = await db.organization.findUnique({ where: { id: effectiveOrgId } });
    if (!org) {
      return errorResponse('Organization not found', 400);
    }

    const event = await db.event.create({
      data: {
        name: name.trim(),
        description: description?.trim() || null,
        organizationId: effectiveOrgId,
        location: location?.trim() || null,
        startDate: new Date(startDate),
        endDate: endDate ? new Date(endDate) : null,
        status: status || 'DRAFT',
        maxSessions: typeof maxSessions === 'number' && maxSessions > 0 ? maxSessions : 100,
      },
      include: { organization: { select: { id: true, name: true } } },
    });

    await recordAudit({
      ctx,
      action: 'CREATE',
      entityType: 'Event',
      entityId: event.id,
      organizationId: effectiveOrgId,
      eventId: event.id,
      details: {
        name: event.name,
        status: event.status,
        location: event.location,
        startDate: event.startDate,
        endDate: event.endDate,
        maxSessions: event.maxSessions,
        organization: org.name,
      },
    });

    return successResponse(event, 201);
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

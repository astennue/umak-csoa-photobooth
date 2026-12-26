import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg } from '@/lib/auth';
import { SESSION_STATUSES, SESSION_TRANSITIONS } from '@/lib/status';

const VALID_STATUSES: string[] = [...SESSION_STATUSES];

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
    const session = await db.session.findUnique({
      where: { id },
      include: {
        event: { select: { id: true, name: true, organizationId: true } },
        template: { select: { id: true, name: true, stripImageUrl: true, layout: true, placeholders: true } },
        _count: { select: { queueEntries: true, gallery: true } },
      },
    });

    if (!session) {
      return errorResponse('Session not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only view sessions in their org
    if (!canAccessOrg(ctx, session.event.organizationId)) {
      return errorResponse('You can only view sessions in your organization', 403);
    }

    return successResponse(session);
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

    const existing = await db.session.findUnique({
      where: { id },
      include: { event: { select: { organizationId: true } } },
    });
    if (!existing) {
      return errorResponse('Session not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only edit sessions in their org
    if (!canAccessOrg(ctx, existing.event.organizationId)) {
      return errorResponse('You can only edit sessions in your organization', 403);
    }

    const body = await request.json();
    const { guestName, guestEmail, guestPhone, status, notes, templateId } = body;

    if (guestName !== undefined && (typeof guestName !== 'string' || guestName.trim() === '')) {
      return errorResponse('Guest name must be a non-empty string', 400);
    }
    if (status && !VALID_STATUSES.includes(status)) {
      return errorResponse(`Status must be one of: ${VALID_STATUSES.join(', ')}`, 400);
    }
    if (status && !SESSION_TRANSITIONS[existing.status]?.includes(status)) {
      return errorResponse(`Cannot transition from ${existing.status} to ${status}. Allowed: ${SESSION_TRANSITIONS[existing.status]?.join(', ') || 'none'}`, 400);
    }

    const updateData: any = {};
    if (guestName !== undefined) updateData.guestName = guestName.trim();
    if (guestEmail !== undefined) updateData.guestEmail = guestEmail?.trim() || null;
    if (guestPhone !== undefined) updateData.guestPhone = guestPhone?.trim() || null;
    if (notes !== undefined) updateData.notes = notes?.trim() || null;
    if (templateId !== undefined) updateData.templateId = templateId?.trim() || null;
    if (status) {
      updateData.status = status;
      if (status === 'IN_PROGRESS' && !existing.startedAt) updateData.startedAt = new Date();
      if (status === 'COMPLETED') {
        if (!existing.startedAt) updateData.startedAt = new Date();
        updateData.completedAt = new Date();
      }
    }

    const session = await db.session.update({
      where: { id },
      data: updateData,
      include: {
        event: { select: { id: true, name: true } },
        template: { select: { id: true, name: true, stripImageUrl: true, layout: true, placeholders: true } },
      },
    });

    return successResponse(session);
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

export async function PATCH(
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
    const { status, retakeCount, retakeUsed } = body as {
      status?: string;
      retakeCount?: number;
      retakeUsed?: boolean;
    };

    const hasStatus = typeof status === 'string' && status !== '';
    const hasRetakeUpdate = retakeCount !== undefined || retakeUsed === true;

    if (!hasStatus && !hasRetakeUpdate) {
      return errorResponse('Status is required for PATCH (or pass retakeCount/retakeUsed)', 400);
    }

    const existing = await db.session.findUnique({
      where: { id },
      include: { event: { select: { organizationId: true } } },
    });
    if (!existing) {
      return errorResponse('Session not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only update sessions in their org
    if (!canAccessOrg(ctx, existing.event.organizationId)) {
      return errorResponse('You can only update sessions in your organization', 403);
    }

    const updateData: any = {};

    // Status transition (only when status is provided)
    if (hasStatus) {
      if (!VALID_STATUSES.includes(status)) {
        return errorResponse(`Status must be one of: ${VALID_STATUSES.join(', ')}`, 400);
      }
      if (!SESSION_TRANSITIONS[existing.status]?.includes(status)) {
        return errorResponse(`Cannot transition from ${existing.status} to ${status}. Allowed: ${SESSION_TRANSITIONS[existing.status]?.join(', ') || 'none'}`, 400);
      }
      updateData.status = status;
      if (status === 'IN_PROGRESS' && !existing.startedAt) updateData.startedAt = new Date();
      if (status === 'COMPLETED') {
        if (!existing.startedAt) updateData.startedAt = new Date();
        updateData.completedAt = new Date();
      }
    }

    // Retake tracking
    // - retakeUsed: true → atomically increment retakeCount by 1
    // - retakeCount → set an absolute value (clamped 0-99)
    if (retakeUsed === true) {
      updateData.retakeCount = { increment: 1 };
    } else if (retakeCount !== undefined) {
      if (typeof retakeCount !== 'number' || !Number.isInteger(retakeCount)) {
        return errorResponse('retakeCount must be an integer', 400);
      }
      updateData.retakeCount = Math.max(0, Math.min(99, retakeCount));
    }

    const session = await db.session.update({
      where: { id },
      data: updateData,
      include: { event: { select: { id: true, name: true } } },
    });

    // When a session completes, cascade-complete its linked ACTIVE queue entry
    // (keeps the queue state machine in sync so the next guest can be called).
    if (status === 'COMPLETED') {
      try {
        await db.queueEntry.updateMany({
          where: { sessionId: id, status: 'ACTIVE' },
          data: { status: 'COMPLETED', completedAt: new Date() },
        });
      } catch (queueErr) {
        console.warn('[sessions] Failed to cascade-complete linked queue entry:', queueErr);
      }
    }

    return successResponse(session);
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

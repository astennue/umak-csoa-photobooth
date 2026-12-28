import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg } from '@/lib/auth';
import { QUEUE_STATUSES, QUEUE_TRANSITIONS } from '@/lib/status';
import { sendMail } from '@/lib/mailer';

const VALID_STATUSES: string[] = [...QUEUE_STATUSES];

/** Server-side single-ACTIVE guard: only one entry per event may be ACTIVE. */
async function hasOtherActiveEntry(eventId: string, entryId: string): Promise<boolean> {
  const activeCount = await db.queueEntry.count({
    where: { eventId, status: 'ACTIVE', id: { not: entryId } },
  });
  return activeCount > 0;
}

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
    const entry = await db.queueEntry.findUnique({
      where: { id },
      include: {
        event: { select: { id: true, name: true, organizationId: true } },
        queueSession: { select: { id: true, guestName: true } },
      },
    });

    if (!entry) {
      return errorResponse('Queue entry not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only view queue entries in their org
    if (!canAccessOrg(ctx, entry.event.organizationId)) {
      return errorResponse('You can only view queue entries in your organization', 403);
    }

    return successResponse(entry);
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

    const existing = await db.queueEntry.findUnique({
      where: { id },
      include: { event: { select: { organizationId: true } } },
    });
    if (!existing) {
      return errorResponse('Queue entry not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only edit queue entries in their org
    if (!canAccessOrg(ctx, existing.event.organizationId)) {
      return errorResponse('You can only edit queue entries in your organization', 403);
    }

    const body = await request.json();
    const { position, status, name, email, phone, sessionId } = body;

    if (status && !VALID_STATUSES.includes(status)) {
      return errorResponse(`Status must be one of: ${VALID_STATUSES.join(', ')}`, 400);
    }

    const updateData: any = {};
    if (position !== undefined) {
      if (typeof position !== 'number' || position < 1) {
        return errorResponse('Position must be a positive number', 400);
      }
      updateData.position = position;
    }
    if (name !== undefined) updateData.name = name.trim();
    if (email !== undefined) updateData.email = email?.trim() || null;
    if (phone !== undefined) updateData.phone = phone?.trim() || null;
    if (sessionId !== undefined) {
      if (sessionId === null || typeof sessionId === 'string') {
        updateData.sessionId = sessionId || null
      } else {
        return errorResponse('sessionId must be a string or null', 400);
      }
    }
    if (status) {
      if (!QUEUE_TRANSITIONS[existing.status]?.includes(status)) {
        return errorResponse(`Cannot transition from ${existing.status} to ${status}. Allowed: ${QUEUE_TRANSITIONS[existing.status]?.join(', ') || 'none'}`, 400);
      }
      // Single-ACTIVE exclusivity per event
      if (status === 'ACTIVE' && existing.status !== 'ACTIVE' && await hasOtherActiveEntry(existing.eventId, existing.id)) {
        return errorResponse('Another guest is already active for this event. Complete or cancel their session first.', 409);
      }
      updateData.status = status;
      if (status === 'NOTIFIED') updateData.notifiedAt = new Date();
      if (status === 'ACTIVE') updateData.activatedAt = new Date();
      if (status === 'COMPLETED') updateData.completedAt = new Date();
    }

    const entry = await db.queueEntry.update({
      where: { id },
      data: updateData,
      include: {
        event: { select: { id: true, name: true } },
        queueSession: { select: { id: true, guestName: true } },
      },
    });

    return successResponse(entry);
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
    const { status, sessionId } = body;

    if (!status) {
      return errorResponse('Status is required for PATCH', 400);
    }

    const existing = await db.queueEntry.findUnique({
      where: { id },
      // name is needed for the manual "Notify" email subject/body below
      include: { event: { select: { organizationId: true, name: true } } },
    });
    if (!existing) {
      return errorResponse('Queue entry not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only update queue entries in their org
    if (!canAccessOrg(ctx, existing.event.organizationId)) {
      return errorResponse('You can only update queue entries in your organization', 403);
    }

    if (!VALID_STATUSES.includes(status)) {
      return errorResponse(`Status must be one of: ${VALID_STATUSES.join(', ')}`, 400);
    }
    if (!QUEUE_TRANSITIONS[existing.status]?.includes(status)) {
      return errorResponse(`Cannot transition from ${existing.status} to ${status}. Allowed: ${QUEUE_TRANSITIONS[existing.status]?.join(', ') || 'none'}`, 400);
    }
    // Single-ACTIVE exclusivity per event
    if (status === 'ACTIVE' && existing.status !== 'ACTIVE' && await hasOtherActiveEntry(existing.eventId, existing.id)) {
      return errorResponse('Another guest is already active for this event. Complete or cancel their session first.', 409);
    }

    const updateData: any = { status };
    if (sessionId !== undefined) {
      if (sessionId === null || typeof sessionId === 'string') {
        updateData.sessionId = sessionId || null;
      } else {
        return errorResponse('sessionId must be a string or null', 400);
      }
    }
    if (status === 'NOTIFIED') updateData.notifiedAt = new Date();
    if (status === 'ACTIVE') updateData.activatedAt = new Date();
    if (status === 'COMPLETED') updateData.completedAt = new Date();

    // Manual "Notify": best-effort email mirroring the call-next flow, so
    // guests notified via the per-row button also receive the email.
    // Email issues must NEVER fail the status update.
    let emailSent = false;
    let emailError: string | null = null;
    if (
      status === 'NOTIFIED' &&
      existing.status !== 'NOTIFIED' &&
      existing.email &&
      existing.email.trim() !== ''
    ) {
      try {
        const result = await sendMail({
          to: existing.email,
          subject: `You're next in line — ${existing.event?.name || 'Photobooth'}`,
          text:
            `Hi ${existing.name}!\n\n` +
            `You're next in line for "${existing.event?.name || 'Photobooth'}" (queue position #${existing.position}).\n\n` +
            `Please proceed to the photobooth now. Enjoy!`,
          sessionId: existing.sessionId ?? undefined,
        });
        emailSent = result.sent;
        emailError = result.error ?? null;
      } catch (mailErr: any) {
        emailError = mailErr?.message || 'Queue notify email failed';
        console.warn('[Queue] Notify email failed:', emailError);
      }
    }

    const entry = await db.queueEntry.update({
      where: { id },
      data: updateData,
      include: {
        event: { select: { id: true, name: true } },
        queueSession: { select: { id: true, guestName: true } },
      },
    });

    return successResponse({ ...entry, emailSent, emailError });
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

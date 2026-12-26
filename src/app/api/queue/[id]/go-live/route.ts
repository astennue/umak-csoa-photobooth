import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg } from '@/lib/auth';
import { QUEUE_TRANSITIONS } from '@/lib/status';

/** Sentinel error for expected 409 conflicts inside the transaction. */
class ConflictError extends Error {}

/**
 * POST /api/queue/[id]/go-live
 *
 * Atomically starts a photobooth session for a queue entry:
 *   1. Validates the entry is WAITING/NOTIFIED.
 *   2. Enforces single-ACTIVE exclusivity per event.
 *   3. Creates an IN_PROGRESS Session linked to the entry.
 *   4. Marks the entry ACTIVE with sessionId + activatedAt.
 *
 * All steps run in one Prisma interactive transaction, so a failure can no
 * longer leave an orphan IN_PROGRESS session behind (the old two-request flow).
 *
 * Body (optional): { guestName?, guestEmail?, guestPhone?, templateId? } —
 * overrides applied to the created session (and mirrored onto the entry).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const { id } = await params;

    let body: any = {};
    try {
      body = await request.json();
    } catch {
      // Empty body is fine — overrides are optional.
    }

    const { guestName, guestEmail, guestPhone, templateId } = body;

    if (guestName !== undefined && (typeof guestName !== 'string' || guestName.trim() === '')) {
      return errorResponse('guestName must be a non-empty string when provided', 400);
    }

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

    // RBAC: ORG_ADMIN and FACILITATOR can only go live for entries in their org
    if (!canAccessOrg(ctx, entry.event.organizationId)) {
      return errorResponse('You can only start sessions for queue entries in your organization', 403);
    }

    // Validate transition from the entry's current status (must be WAITING/NOTIFIED)
    if (!QUEUE_TRANSITIONS[entry.status]?.includes('ACTIVE')) {
      return errorResponse(
        `Cannot go live from status ${entry.status}. Entry must be WAITING or NOTIFIED.`,
        409
      );
    }

    // Optional template override — must be an active template for this entry's event
    let validTemplateId: string | null = null;
    if (templateId) {
      if (typeof templateId !== 'string') {
        return errorResponse('templateId must be a string', 400);
      }
      const template = await db.template.findFirst({
        where: { id: templateId, eventId: entry.eventId, active: true },
        select: { id: true },
      });
      if (!template) {
        return errorResponse('Template not found for this event or is inactive', 400);
      }
      validTemplateId = template.id;
    }

    const result = await db.$transaction(async (tx) => {
      // Single-ACTIVE exclusivity for this event
      const activeCount = await tx.queueEntry.count({
        where: { eventId: entry.eventId, status: 'ACTIVE', id: { not: entry.id } },
      });
      if (activeCount > 0) {
        throw new ConflictError('Another guest is already active for this event. Complete or cancel their session first.');
      }

      const startedAt = new Date();

      // 1. Create the IN_PROGRESS session (starts the clock)
      const session = await tx.session.create({
        data: {
          eventId: entry.eventId,
          guestName: (guestName?.trim() || entry.name),
          guestEmail: guestEmail !== undefined ? (guestEmail?.trim() || null) : entry.email,
          guestPhone: guestPhone !== undefined ? (guestPhone?.trim() || null) : entry.phone,
          status: 'IN_PROGRESS',
          notes: `From queue #${entry.position}`,
          templateId: validTemplateId,
          startedAt,
        },
        include: {
          event: { select: { id: true, name: true } },
          template: { select: { id: true, name: true, stripImageUrl: true, layout: true, placeholders: true } },
        },
      });

      // 2. Mark the entry ACTIVE and link the session (guarded — only from WAITING/NOTIFIED)
      const updatedRows = await tx.queueEntry.updateMany({
        where: { id: entry.id, status: { in: ['WAITING', 'NOTIFIED'] } },
        data: {
          status: 'ACTIVE',
          sessionId: session.id,
          activatedAt: startedAt,
          ...(guestName?.trim() && { name: guestName.trim() }),
          ...(guestEmail !== undefined && { email: guestEmail?.trim() || null }),
          ...(guestPhone !== undefined && { phone: guestPhone?.trim() || null }),
        },
      });
      if (updatedRows.count === 0) {
        throw new ConflictError('Queue entry was just updated by another operator. Please refresh and try again.');
      }

      const updatedEntry = await tx.queueEntry.findUnique({
        where: { id: entry.id },
        include: {
          event: { select: { id: true, name: true } },
          queueSession: { select: { id: true, guestName: true } },
        },
      });

      return { session, entry: updatedEntry };
    }, {
      isolationLevel: 'Serializable',
    });

    return successResponse(result, 201);
  } catch (err: any) {
    if (err instanceof ConflictError) {
      return errorResponse(err.message, 409);
    }
    return errorResponse(err.message, 500);
  }
}

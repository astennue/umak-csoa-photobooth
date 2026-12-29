import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { sendMail } from '@/lib/mailer';

/** Sentinel error for expected conflicts inside the transaction. */
class ConflictError extends Error {}

/**
 * POST /api/queue/call-next
 *
 * Body: { eventId } (required)
 *
 * Calls the next guest for an event: finds the WAITING entry with the lowest
 * position and moves it to NOTIFIED (stamped notifiedAt). It deliberately does
 * NOT create a session or set the entry ACTIVE — "Go Live" remains the explicit
 * action that starts the session (and it requires WAITING/NOTIFIED, so calling
 * the next guest must not activate them).
 *
 * Exclusivity: if another entry is already ACTIVE for the same event, the call
 * is rejected with 409 so operators resolve the active guest first.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const body = await request.json();
    const { eventId } = body;

    if (!eventId || typeof eventId !== 'string' || eventId.trim() === '') {
      return errorResponse('Event ID is required', 400);
    }

    const event = await db.event.findUnique({ where: { id: eventId } });
    if (!event) {
      return errorResponse('Event not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only call next for events in their org
    if (!canAccessOrg(ctx, event.organizationId)) {
      return errorResponse('You can only call next for events in your organization', 403);
    }

    const entry = await db.$transaction(async (tx) => {
      // Exclusivity: resolve the active guest before calling the next one
      const active = await tx.queueEntry.findFirst({
        where: { eventId, status: 'ACTIVE' },
        select: { id: true, name: true },
      });
      if (active) {
        throw new ConflictError(`Another guest is already active for this event (${active.name}). Complete their session before calling the next guest.`);
      }

      // Lowest-position WAITING entry for this event
      const next = await tx.queueEntry.findFirst({
        where: { eventId, status: 'WAITING' },
        orderBy: { position: 'asc' },
      });
      if (!next) {
        throw new ConflictError('No waiting guests in the queue for this event.');
      }

      return tx.queueEntry.update({
        where: { id: next.id },
        data: { status: 'NOTIFIED', notifiedAt: new Date() },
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
      action: 'QUEUE_CALLED',
      entityType: 'QueueEntry',
      entityId: entry.id,
      organizationId: event.organizationId,
      eventId: event.id,
      sessionId: entry.sessionId,
      details: {
        name: entry.name,
        position: entry.position,
        event: event.name,
      },
    });

    // Best-effort email notification: if the next guest registered an email,
    // notify them they're up. Email issues must NEVER fail the call-next API.
    let emailSent = false;
    let emailProvider: string | undefined;
    let emailError: string | null = null;

    if (entry.email && entry.email.trim() !== '') {
      const eventName = entry.event?.name || event.name;
      try {
        const result = await sendMail({
          to: entry.email,
          subject: `You're next in line — ${eventName}`,
          text:
            `Hi ${entry.name}!\n\n` +
            `You're next in line for "${eventName}" (queue position #${entry.position}).\n\n` +
            `Please proceed to the photobooth now. Enjoy!`,
          sessionId: entry.sessionId ?? undefined,
        });
        emailSent = result.sent;
        emailProvider = result.provider;
        emailError = result.error ?? null;
      } catch (mailErr: any) {
        emailError = mailErr?.message || 'Queue notify email failed';
        console.warn('[Queue] Notify email failed:', emailError);
      }
    }

    return successResponse({
      ...entry,
      emailSent,
      emailProvider: emailProvider ?? null,
      emailError,
    }, 200);
  } catch (err: any) {
    if (err instanceof ConflictError) {
      return errorResponse(err.message, 409);
    }
    return errorResponse(err.message, 500);
  }
}

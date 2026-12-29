import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse, paginateRequest, getSearchParams } from '@/lib/api-utils';
import { getAuthContext, isSuperAdmin } from '@/lib/auth';

export async function GET(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    // RBAC: Only SUPER_ADMIN can access audit logs
    if (!isSuperAdmin(ctx)) {
      return errorResponse('Only Super Admins can access audit logs', 403);
    }

    const { page, limit, skip } = paginateRequest(request);
    const searchParams = getSearchParams(request);
    const organizationId = searchParams.get('organizationId') || '';
    const eventId = searchParams.get('eventId') || '';
    const action = searchParams.get('action') || '';
    const entityType = searchParams.get('entityType') || '';

    const where: any = {};

    if (organizationId) where.organizationId = organizationId;
    if (eventId) where.eventId = eventId;
    if (action) where.action = action;
    if (entityType) where.entityType = entityType;

    const [items, total] = await Promise.all([
      db.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: { select: { id: true, name: true, email: true, role: true } },
          organization: { select: { id: true, name: true } },
          auditLogEvent: { select: { id: true, name: true } },
          auditLogSession: { select: { id: true, guestName: true, guestEmail: true } },
        },
      }),
      db.auditLog.count({ where }),
    ]);

    // Resolve the human-readable performer name for each row.
    // Older rows store the raw user UUID in performedBy with userId null, so
    // resolve BOTH fields through a user lookup map.
    const candidateIds = Array.from(
      new Set(items.flatMap((i) => [i.userId, i.performedBy]).filter((v): v is string => !!v))
    );
    const userMap = new Map<string, { name: string; email: string; role: string }>();
    if (candidateIds.length > 0) {
      const users = await db.user.findMany({
        where: { id: { in: candidateIds } },
        select: { id: true, name: true, email: true, role: true },
      });
      for (const u of users) userMap.set(u.id, { name: u.name, email: u.email, role: u.role });
    }

    const withNames = items.map((item) => {
      const info =
        (item.userId && userMap.get(item.userId)) ||
        (item.performedBy && userMap.get(item.performedBy)) ||
        item.user ||
        null;
      return {
        ...item,
        performedByName: info?.name ?? null,
        performedByEmail: info?.email ?? null,
        performedByRole: info?.role ?? null,
        // Human-readable context resolved from the related rows so the UI can
        // show names instead of raw UUIDs.
        organizationName: item.organization?.name ?? null,
        eventName: item.auditLogEvent?.name ?? null,
        sessionGuestName: item.auditLogSession?.guestName ?? null,
        sessionGuestEmail: item.auditLogSession?.guestEmail ?? null,
      };
    });

    return successResponse(withNames, 200, { total, page, limit });
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

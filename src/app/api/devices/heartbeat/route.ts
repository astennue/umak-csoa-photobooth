import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg } from '@/lib/auth';

const VALID_STATUSES = ['ONLINE', 'OFFLINE', 'BUSY', 'ERROR'];

/**
 * POST /api/devices/heartbeat — device liveness ping.
 *
 * Called periodically by kiosk/booth clients (live display, queue screen)
 * that are bound to a registered device (via ?device=<id> URL parameter).
 * Updates lastHeartbeat so the Devices page can show a true live connection
 * state, and optionally transitions the device status (e.g. ONLINE <-> BUSY).
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const body = await request.json();
    const { deviceId, status } = body as { deviceId?: string; status?: string };

    if (!deviceId || typeof deviceId !== 'string') {
      return errorResponse('deviceId is required', 400);
    }
    if (status !== undefined && !VALID_STATUSES.includes(status)) {
      return errorResponse(`Status must be one of: ${VALID_STATUSES.join(', ')}`, 400);
    }

    const existing = await db.device.findUnique({
      where: { id: deviceId },
      include: { event: { select: { organizationId: true } } },
    });
    if (!existing) {
      return errorResponse('Device not found', 404);
    }

    if (!canAccessOrg(ctx, existing.event.organizationId)) {
      return errorResponse('You can only ping devices in your organization', 403);
    }

    const device = await db.device.update({
      where: { id: deviceId },
      data: {
        lastHeartbeat: new Date(),
        ...(status !== undefined ? { status } : existing.status === 'OFFLINE' ? { status: 'ONLINE' } : {}),
      },
      select: { id: true, status: true, lastHeartbeat: true },
    });

    return successResponse(device);
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

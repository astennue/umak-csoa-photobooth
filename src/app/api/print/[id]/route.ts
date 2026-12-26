import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext } from '@/lib/auth';

const VALID_STATUSES = ['PRINTING', 'DONE', 'FAILED'] as const;
type PrintJobStatus = (typeof VALID_STATUSES)[number];

/**
 * GET /api/print/[id] — return a single print job (status tracking).
 */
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
    const job = await db.printJob.findUnique({ where: { id } });

    if (!job) {
      return errorResponse('Print job not found', 404);
    }

    return successResponse(job);
  } catch (err: any) {
    return errorResponse(err.message || 'Internal server error', 500);
  }
}

/**
 * PATCH /api/print/[id] — update the status of a print job.
 * Body: { status: 'PRINTING' | 'DONE' | 'FAILED', error?: string }
 */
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

    let body: { status?: string; error?: string };
    try {
      body = await request.json();
    } catch {
      return errorResponse('Invalid JSON body', 400);
    }

    const { status, error } = body;

    if (!status || typeof status !== 'string') {
      return errorResponse('Status is required (PRINTING | DONE | FAILED)', 400);
    }

    if (!(VALID_STATUSES as readonly string[]).includes(status)) {
      return errorResponse(
        `Invalid status "${status}". Must be one of: ${VALID_STATUSES.join(', ')}`,
        400
      );
    }

    const existing = await db.printJob.findUnique({ where: { id } });
    if (!existing) {
      return errorResponse('Print job not found', 404);
    }

    const updated = await db.printJob.update({
      where: { id },
      data: {
        status: status as PrintJobStatus,
        ...(status === 'FAILED' && { error: error?.trim() || 'Unknown print error' }),
        ...(status !== 'FAILED' && error !== undefined && { error: null }),
      },
    });

    return successResponse(updated);
  } catch (err: any) {
    return errorResponse(err.message || 'Internal server error', 500);
  }
}

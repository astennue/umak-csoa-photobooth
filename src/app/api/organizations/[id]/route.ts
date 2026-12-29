import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext, isSuperAdmin, canAccessOrg } from '@/lib/auth';
import { recordAudit, auditChangedFields } from '@/lib/audit';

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
    const org = await db.organization.findUnique({
      where: { id },
      include: { _count: { select: { events: true, auditLogs: true } } },
    });

    if (!org) {
      return errorResponse('Organization not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only view their own org
    if (!canAccessOrg(ctx, org.id)) {
      return errorResponse('You can only view your own organization', 403);
    }

    return successResponse(org);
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

    // RBAC: Only SUPER_ADMIN can edit organizations
    if (!isSuperAdmin(ctx)) {
      return errorResponse('Only Super Admins can edit organizations', 403);
    }

    const { id } = await params;
    const body = await request.json();

    const existing = await db.organization.findUnique({ where: { id } });
    if (!existing) {
      return errorResponse('Organization not found', 404);
    }

    const { name, description, logoUrl, email, phone, active } = body;
    if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) {
      return errorResponse('Name must be a non-empty string', 400);
    }

    const org = await db.organization.update({
      where: { id },
      data: {
        ...(name !== undefined && { name: name.trim() }),
        ...(description !== undefined && { description: description?.trim() || null }),
        ...(logoUrl !== undefined && { logoUrl: logoUrl?.trim() || null }),
        ...(email !== undefined && { email: email?.trim() || null }),
        ...(phone !== undefined && { phone: phone?.trim() || null }),
        ...(active !== undefined && { active }),
      },
    });

    await recordAudit({
      ctx,
      action: 'UPDATE',
      entityType: 'Organization',
      entityId: id,
      organizationId: id,
      details: {
        name: org.name,
        changed: auditChangedFields(
          existing as unknown as Record<string, unknown>,
          org as unknown as Record<string, unknown>,
          ['name', 'description', 'logoUrl', 'email', 'phone', 'active']
        ),
      },
    });

    return successResponse(org);
  } catch (err: any) {
    if (err.code === 'P2002') {
      return errorResponse('A record with this unique field already exists', 409);
    }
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

    // RBAC: Only SUPER_ADMIN can delete organizations
    if (!isSuperAdmin(ctx)) {
      return errorResponse('Only Super Admins can delete organizations', 403);
    }

    const { id } = await params;

    const existing = await db.organization.findUnique({ where: { id } });
    if (!existing) {
      return errorResponse('Organization not found', 404);
    }

    await db.organization.delete({ where: { id } });

    await recordAudit({
      ctx,
      action: 'DELETE',
      entityType: 'Organization',
      entityId: id,
      details: {
        deleted: {
          name: existing.name,
          email: existing.email,
          phone: existing.phone,
          active: existing.active,
        },
      },
    });

    return successResponse({ deleted: true });
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

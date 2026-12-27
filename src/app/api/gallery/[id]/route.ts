import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg, isSuperAdmin } from '@/lib/auth';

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
    const item = await db.gallery.findUnique({
      where: { id },
      include: {
        event: { select: { id: true, name: true, organizationId: true } },
        gallerySession: { select: { id: true, guestName: true } },
      },
    });

    if (!item) {
      return errorResponse('Gallery item not found', 404);
    }

    // Soft-deleted photos are only visible to the SUPER_ADMIN (permanent log)
    if (item.deletedAt && !isSuperAdmin(ctx)) {
      return errorResponse('Gallery item not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only view photos in their org
    if (!canAccessOrg(ctx, item.event.organizationId)) {
      return errorResponse('You can only view photos in your organization', 403);
    }

    return successResponse(item);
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
    const existing = await db.gallery.findUnique({
      where: { id },
      include: { event: { select: { organizationId: true } } },
    });

    if (!existing) {
      return errorResponse('Gallery item not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only edit photos in their org
    if (!canAccessOrg(ctx, existing.event.organizationId)) {
      return errorResponse('You can only edit photos in your organization', 403);
    }

    const body = await request.json();
    const { caption, isPublic, isFavorite, restore } = body;

    // Restore (undo soft-delete) — SUPER_ADMIN only
    if (restore === true) {
      if (!isSuperAdmin(ctx)) {
        return errorResponse('Only the super admin can restore deleted photos', 403);
      }
      const restored = await db.gallery.update({
        where: { id },
        data: { deletedAt: null, deletedBy: null },
        include: {
          event: { select: { id: true, name: true } },
          gallerySession: { select: { id: true, guestName: true } },
        },
      });
      return successResponse(restored);
    }

    const item = await db.gallery.update({
      where: { id },
      data: {
        ...(caption !== undefined && { caption: caption?.trim() || null }),
        ...(isPublic !== undefined && { isPublic }),
        ...(isFavorite !== undefined && { isFavorite }),
      },
      include: {
        event: { select: { id: true, name: true } },
        gallerySession: { select: { id: true, guestName: true } },
      },
    });

    return successResponse(item);
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

// DELETE /api/gallery/[id] — Soft-delete the photo.
// The image stays in storage and the row stays in the database so the
// SUPER_ADMIN retains a permanent log of every picture. Admins and
// facilitators hide the photo from their organization's gallery; only the
// SUPER_ADMIN can see (and optionally restore) soft-deleted photos.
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
    const existing = await db.gallery.findUnique({
      where: { id },
      include: { event: { select: { organizationId: true, organization: { select: { id: true, name: true } } } } },
    });

    if (!existing) {
      return errorResponse('Gallery item not found', 404);
    }

    // RBAC: admins and facilitators can soft-delete photos in their org;
    // SUPER_ADMIN can soft-delete any photo. Nothing is ever hard-deleted.
    if (!isSuperAdmin(ctx) && !canAccessOrg(ctx, existing.event.organizationId)) {
      return errorResponse('You can only delete photos in your organization', 403);
    }

    const item = await db.gallery.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        deletedBy: ctx.userId || 'unknown',
      },
      include: {
        event: { select: { id: true, name: true } },
        gallerySession: { select: { id: true, guestName: true } },
      },
    });

    return successResponse({ deleted: true, softDeleted: true, item });
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

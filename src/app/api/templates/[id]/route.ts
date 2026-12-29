import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg, isFacilitator } from '@/lib/auth';
import { sanitizePlaceholdersJson } from '@/lib/placeholder-sanitize';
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
    const template = await db.template.findUnique({
      where: { id },
      include: { event: { select: { id: true, name: true, organizationId: true } } },
    });

    if (!template) {
      return errorResponse('Template not found', 404);
    }

    // RBAC: ORG_ADMIN and FACILITATOR can only view templates in their org
    if (!canAccessOrg(ctx, template.event.organizationId)) {
      return errorResponse('You can only view templates in your organization', 403);
    }

    return successResponse(template);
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

    // RBAC: FACILITATOR cannot edit templates
    if (isFacilitator(ctx)) {
      return errorResponse('Facilitators cannot edit templates', 403);
    }

    const { id } = await params;

    const existing = await db.template.findUnique({
      where: { id },
      include: { event: { select: { organizationId: true } } },
    });
    if (!existing) {
      return errorResponse('Template not found', 404);
    }

    // RBAC: ORG_ADMIN can only edit templates in their org
    if (!canAccessOrg(ctx, existing.event.organizationId)) {
      return errorResponse('You can only edit templates in your organization', 403);
    }

    const body = await request.json();
    const {
      name, description,
      // New fields
      stripImageUrl, placeholders, layout,
      captureMode, captureDelay, includeGif, printAuto, emailAuto, qrCode,
      retakeLimit, emailStatic, emailBoomerang,
      // Legacy fields
      frameUrl, overlayUrl, settings,
      active,
    } = body;

    if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) {
      return errorResponse('Name must be a non-empty string', 400);
    }

    // Server-side sanitization of the placeholders JSON (rejected with 400 if malformed)
    let placeholdersValue: string | undefined;
    if (placeholders !== undefined) {
      const placeholdersResult = sanitizePlaceholdersJson(placeholders);
      if (!placeholdersResult.ok) {
        return errorResponse(placeholdersResult.error, 400);
      }
      placeholdersValue = placeholdersResult.value ?? undefined;
    }

    const template = await db.template.update({
      where: { id },
      data: {
        ...(name !== undefined && { name: name.trim() }),
        ...(description !== undefined && { description: description?.trim() || null }),
        // New fields
        ...(stripImageUrl !== undefined && { stripImageUrl: stripImageUrl?.trim() || null }),
        ...(placeholders !== undefined && { placeholders: placeholdersValue }),
        ...(layout !== undefined && { layout: layout?.trim() || null }),
        ...(captureMode !== undefined && { captureMode }),
        ...(captureDelay !== undefined && { captureDelay: typeof captureDelay === 'number' ? captureDelay : 3 }),
        ...(includeGif !== undefined && { includeGif: typeof includeGif === 'boolean' ? includeGif : false }),
        ...(printAuto !== undefined && { printAuto: typeof printAuto === 'boolean' ? printAuto : false }),
        ...(emailAuto !== undefined && { emailAuto: typeof emailAuto === 'boolean' ? emailAuto : false }),
        ...(qrCode !== undefined && { qrCode: typeof qrCode === 'boolean' ? qrCode : true }),
        ...(retakeLimit !== undefined && { retakeLimit: typeof retakeLimit === 'number' ? Math.max(0, Math.min(10, Math.round(retakeLimit))) : 2 }),
        ...(emailStatic !== undefined && { emailStatic: typeof emailStatic === 'boolean' ? emailStatic : true }),
        ...(emailBoomerang !== undefined && { emailBoomerang: typeof emailBoomerang === 'boolean' ? emailBoomerang : true }),
        // Legacy fields
        ...(frameUrl !== undefined && { frameUrl: frameUrl?.trim() || null }),
        ...(overlayUrl !== undefined && { overlayUrl: overlayUrl?.trim() || null }),
        ...(settings !== undefined && { settings: typeof settings === 'object' ? JSON.stringify(settings) : settings?.trim() || null }),
        ...(active !== undefined && { active }),
      },
      include: { event: { select: { id: true, name: true } } },
    });

    await recordAudit({
      ctx,
      action: 'UPDATE',
      entityType: 'Template',
      entityId: id,
      organizationId: existing.event.organizationId,
      eventId: template.eventId,
      details: {
        name: template.name,
        changed: auditChangedFields(
          existing as unknown as Record<string, unknown>,
          template as unknown as Record<string, unknown>,
          ['name', 'description', 'layout', 'captureMode', 'captureDelay', 'includeGif', 'printAuto', 'emailAuto', 'qrCode', 'retakeLimit', 'emailStatic', 'emailBoomerang', 'active', 'stripImageUrl', 'frameUrl', 'overlayUrl']
        ),
        placeholdersChanged: placeholders !== undefined,
        settingsChanged: settings !== undefined,
      },
    });

    return successResponse(template);
  } catch (err: any) {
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

    // RBAC: FACILITATOR cannot delete templates
    if (isFacilitator(ctx)) {
      return errorResponse('Facilitators cannot delete templates', 403);
    }

    const { id } = await params;

    const existing = await db.template.findUnique({
      where: { id },
      include: { event: { select: { organizationId: true } } },
    });
    if (!existing) {
      return errorResponse('Template not found', 404);
    }

    // RBAC: ORG_ADMIN can only delete templates in their org
    if (!canAccessOrg(ctx, existing.event.organizationId)) {
      return errorResponse('You can only delete templates in your organization', 403);
    }

    await db.template.delete({ where: { id } });

    await recordAudit({
      ctx,
      action: 'DELETE',
      entityType: 'Template',
      entityId: id,
      organizationId: existing.event.organizationId,
      eventId: existing.eventId,
      details: {
        deleted: {
          name: existing.name,
          description: existing.description,
          captureMode: existing.captureMode,
          active: existing.active,
        },
      },
    });

    return successResponse({ deleted: true });
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

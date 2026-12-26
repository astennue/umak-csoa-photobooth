import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse, paginateRequest, getSearchParams } from '@/lib/api-utils';
import { getAuthContext, canAccessOrg, isFacilitator, getOrgScope } from '@/lib/auth';

// ── Placeholders sanitization (server-side) ──────────────────────────────────
// Placeholders are stored as a JSON string. Each entry must be an object with:
//   x, y        : number, clamped to 0-100 (percentage of the strip canvas)
//   width/height: number, clamped to 1-100 (min size 1%)
//   borderRadius: number, clamped to 0-100 (optional — defaults to 0)
//   type        : 'photo' | 'qr' | undefined only
// NOTE: square-aspect validation is intentionally NOT done here — the server does not
// know the strip canvas aspect ratio, so pixel-square enforcement lives in the editor.
type PlaceholderSanitizeResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sanitizePlaceholdersJson(input: unknown): PlaceholderSanitizeResult {
  // Absent / null → store as null (no placeholders)
  if (input === undefined || input === null) {
    return { ok: true, value: null };
  }

  let list: unknown = input;

  // Accept a JSON string (e.g. duplicated templates pass the stored string through)
  if (typeof list === 'string') {
    const trimmed = list.trim();
    if (trimmed === '') return { ok: true, value: null };
    try {
      list = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: 'Invalid placeholders: malformed JSON.' };
    }
  }

  if (!Array.isArray(list)) {
    return { ok: false, error: 'Invalid placeholders: expected a JSON array of placeholder objects.' };
  }

  const cleaned: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    borderRadius: number;
    type?: 'photo' | 'qr';
  }> = [];

  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: `Invalid placeholders: item ${i} must be an object.` };
    }
    const p = raw as Record<string, unknown>;

    // Required numeric fields
    for (const field of ['x', 'y', 'width', 'height'] as const) {
      if (typeof p[field] !== 'number' || !Number.isFinite(p[field] as number)) {
        return { ok: false, error: `Invalid placeholders: item ${i} must have a numeric "${field}".` };
      }
    }

    // Optional type — only 'photo' | 'qr' | undefined are allowed
    let type: 'photo' | 'qr' | undefined;
    if (p.type !== undefined) {
      if (p.type !== 'photo' && p.type !== 'qr') {
        return { ok: false, error: `Invalid placeholders: item ${i} has an invalid "type" (must be "photo" or "qr").` };
      }
      type = p.type;
    }

    // Optional borderRadius (legacy entries may omit it)
    let borderRadius = 0;
    if (p.borderRadius !== undefined) {
      if (typeof p.borderRadius !== 'number' || !Number.isFinite(p.borderRadius)) {
        return { ok: false, error: `Invalid placeholders: item ${i} must have a numeric "borderRadius".` };
      }
      borderRadius = clampNum(p.borderRadius, 0, 100);
    }

    const item: {
      x: number;
      y: number;
      width: number;
      height: number;
      borderRadius: number;
      type?: 'photo' | 'qr';
    } = {
      x: clampNum(p.x as number, 0, 100),
      y: clampNum(p.y as number, 0, 100),
      width: clampNum(p.width as number, 1, 100),
      height: clampNum(p.height as number, 1, 100),
      borderRadius,
    };
    if (type !== undefined) item.type = type;
    cleaned.push(item);
  }

  return { ok: true, value: JSON.stringify(cleaned) };
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const { page, limit, skip } = paginateRequest(request);
    const searchParams = getSearchParams(request);
    const eventId = searchParams.get('eventId') || '';

    const where: any = {};
    if (eventId) where.eventId = eventId;

    // RBAC: ORG_ADMIN and FACILITATOR can only see templates for their org's events
    const orgScope = getOrgScope(ctx);
    if (orgScope) {
      where.event = { organizationId: orgScope };
    }

    const [items, total] = await Promise.all([
      db.template.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: { event: { select: { id: true, name: true } } },
      }),
      db.template.count({ where }),
    ]);

    return successResponse(items, 200, { total, page, limit });
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    // RBAC: FACILITATOR cannot create templates
    if (isFacilitator(ctx)) {
      return errorResponse('Facilitators cannot create templates', 403);
    }

    const body = await request.json();
    const {
      eventId, name, description,
      // New fields
      stripImageUrl, placeholders, layout,
      captureMode, captureDelay, includeGif, printAuto, emailAuto, qrCode,
      // Legacy fields (backward compat)
      frameUrl, overlayUrl, settings,
      active,
    } = body;

    if (!eventId || typeof eventId !== 'string' || eventId.trim() === '') {
      return errorResponse('Event ID is required', 400);
    }
    if (!name || typeof name !== 'string' || name.trim() === '') {
      return errorResponse('Name is required', 400);
    }

    const event = await db.event.findUnique({ where: { id: eventId } });
    if (!event) {
      return errorResponse('Event not found', 400);
    }

    // RBAC: ORG_ADMIN can only create templates for their org's events
    if (!canAccessOrg(ctx, event.organizationId)) {
      return errorResponse('You can only create templates for events in your organization', 403);
    }

    // Server-side sanitization of the placeholders JSON (rejected with 400 if malformed)
    const placeholdersResult = sanitizePlaceholdersJson(placeholders);
    if (!placeholdersResult.ok) {
      return errorResponse(placeholdersResult.error, 400);
    }

    const template = await db.template.create({
      data: {
        eventId,
        name: name.trim(),
        description: description?.trim() || null,
        // New fields
        stripImageUrl: stripImageUrl?.trim() || null,
        placeholders: placeholdersResult.value,
        layout: layout?.trim() || null,
        captureMode: captureMode || 'manual',
        captureDelay: typeof captureDelay === 'number' ? captureDelay : 3,
        includeGif: typeof includeGif === 'boolean' ? includeGif : false,
        printAuto: typeof printAuto === 'boolean' ? printAuto : false,
        emailAuto: typeof emailAuto === 'boolean' ? emailAuto : false,
        qrCode: typeof qrCode === 'boolean' ? qrCode : true,
        // Legacy fields
        frameUrl: frameUrl?.trim() || null,
        overlayUrl: overlayUrl?.trim() || null,
        settings: typeof settings === 'object' ? JSON.stringify(settings) : settings?.trim() || null,
        active: typeof active === 'boolean' ? active : true,
      },
      include: { event: { select: { id: true, name: true } } },
    });

    return successResponse(template, 201);
  } catch (err: any) {
    return errorResponse(err.message, 500);
  }
}

import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { successResponse, errorResponse } from '@/lib/api-utils';
import { getAuthContext } from '@/lib/auth';
import { randomUUID } from 'crypto';

/**
 * Convert a base64 dataUrl to a Buffer and extract metadata.
 */
function parseDataUrl(dataUrl: string): { buffer: Buffer; mimeType: string; extension: string } {
  const matches = dataUrl.match(/^data:(image\/[a-zA-Z+.-]+);base64,(.+)$/);
  if (!matches) {
    throw new Error('Invalid dataUrl format. Expected data:image/...;base64,...');
  }

  const mimeType = matches[1];
  const base64Data = matches[2];
  const buffer = Buffer.from(base64Data, 'base64');

  const mimeToExt: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
  };
  const extension = mimeToExt[mimeType] || 'png';

  return { buffer, mimeType, extension };
}

const VALID_MEDIA_SIZES = ['2x6', '4x6-single', '4x6-double', 'a6'] as const;

export async function POST(request: NextRequest) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.userId) {
      return errorResponse('Unauthorized', 401);
    }

    const body = await request.json();
    const { photoDataUrl, templateName, templateId, copies, sessionId, eventId, mediaSize } = body as {
      photoDataUrl: string;
      templateName?: string;
      templateId?: string;
      copies?: number;
      sessionId?: string;
      eventId?: string;
      mediaSize?: string;
    };

    // Validate required fields
    if (!photoDataUrl || typeof photoDataUrl !== 'string') {
      return errorResponse('Photo data is required', 400);
    }

    // Parse the dataUrl
    let photoBuffer: Buffer;
    let photoExtension: string;
    let photoMimeType: string;
    try {
      const parsed = parseDataUrl(photoDataUrl);
      photoBuffer = parsed.buffer;
      photoExtension = parsed.extension;
      photoMimeType = parsed.mimeType;
    } catch (parseErr: any) {
      return errorResponse(parseErr.message || 'Invalid photo data format', 400);
    }

    // Upload the photo to Supabase Storage (no local filesystem writes)
    const uploadId = randomUUID();
    const timestamp = Date.now();
    const fileName = `${timestamp}-${uploadId.slice(0, 8)}.${photoExtension}`;
    let photoUrl: string;

    try {
      const { isSupabaseConfigured, uploadFile } = await import('@/lib/supabase-storage');
      if (await isSupabaseConfigured()) {
        const result = await uploadFile(photoBuffer, fileName, 'gallery', photoMimeType);
        photoUrl = result.url;
        console.log('[Print API] Photo uploaded to Supabase:', photoUrl);
      } else {
        // Supabase not configured — use dataUrl as fallback
        console.warn('[Print API] Supabase Storage not configured — using dataUrl fallback');
        photoUrl = photoDataUrl;
      }
    } catch (supabaseErr: any) {
      console.error('[Print API] Supabase upload failed:', supabaseErr?.message);
      // Fall back to dataUrl so print still works
      photoUrl = photoDataUrl;
    }

    const numCopies = typeof copies === 'number' && copies > 0 ? Math.floor(copies) : 1;
    const finalMediaSize =
      typeof mediaSize === 'string' && (VALID_MEDIA_SIZES as readonly string[]).includes(mediaSize)
        ? mediaSize
        : '2x6';

    // Persist the print job so its status can be tracked and retried later
    let printJobRow;
    try {
      printJobRow = await db.printJob.create({
        data: {
          eventId: eventId?.trim() || null,
          sessionId: sessionId?.trim() || null,
          templateId: templateId?.trim() || templateName?.trim() || null,
          photoUrl,
          mediaSize: finalMediaSize,
          copies: numCopies,
          status: 'PENDING',
        },
      });
    } catch (dbErr: any) {
      console.error('[Print API] Failed to create PrintJob record:', dbErr?.message);
      return errorResponse(
        'Photo received but the print job could not be recorded. Please try again.',
        500
      );
    }

    // Log the print job — store as audit log
    try {
      await db.auditLog.create({
        data: {
          action: 'PRINT_JOB_CREATED',
          entityType: 'Photo',
          details: JSON.stringify({
            printJobId: printJobRow.id,
            photoUrl,
            templateName: templateName || null,
            copies: numCopies,
            sessionId: sessionId || null,
          }),
          performedBy: ctx.userId,
          sessionId: sessionId?.trim() || null,
        },
      });
    } catch {
      // Audit log failure should not block the print response
    }

    return successResponse({
      success: true,
      printJobId: printJobRow.id,
      status: printJobRow.status,
      mediaSize: printJobRow.mediaSize,
      photoUrl,
      dataUrl: photoDataUrl,
      copies: numCopies,
      templateName: templateName || null,
      note: 'Photo saved. Use window.print() on the frontend with the returned dataUrl to print. Report status via PATCH /api/print/{printJobId}.',
    }, 200);
  } catch (err: any) {
    return errorResponse(err.message || 'Internal server error', 500);
  }
}

import { NextRequest } from 'next/server'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { getAuthContext, isSuperAdmin, isOrgAdmin } from '@/lib/auth'
import { db } from '@/lib/db'

/**
 * GET /api/settings/app — read app-level settings (auth required).
 * Currently exposes the QR photo-share expiration policy.
 */
export async function GET() {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Authentication required', 401)
    }

    const setting = await db.appSetting.findUnique({
      where: { key: 'photo_share_expiration_hours' },
    })

    return successResponse({
      photoShareExpirationHours: setting ? parseInt(setting.value, 10) || 0 : 168,
    })
  } catch (err: any) {
    return errorResponse(err.message || 'Failed to get app settings', 500)
  }
}

/**
 * PUT /api/settings/app — update app-level settings (SUPER_ADMIN / ORG_ADMIN only).
 * Body: { photoShareExpirationHours?: number } — hours; 0 = never expires.
 */
export async function PUT(request: NextRequest) {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Authentication required', 401)
    }
    if (!isSuperAdmin(ctx) && !isOrgAdmin(ctx)) {
      return errorResponse('Only admins can change app settings', 403)
    }

    const body = await request.json()
    const { photoShareExpirationHours } = body as { photoShareExpirationHours?: number }

    if (photoShareExpirationHours === undefined) {
      return errorResponse('No settings provided', 400)
    }
    if (
      typeof photoShareExpirationHours !== 'number' ||
      !Number.isInteger(photoShareExpirationHours) ||
      photoShareExpirationHours < 0 ||
      photoShareExpirationHours > 87600 // max 10 years
    ) {
      return errorResponse('photoShareExpirationHours must be an integer between 0 and 87600 (0 = never)', 400)
    }

    await db.appSetting.upsert({
      where: { key: 'photo_share_expiration_hours' },
      update: { value: String(photoShareExpirationHours) },
      create: { key: 'photo_share_expiration_hours', value: String(photoShareExpirationHours) },
    })

    return successResponse({ photoShareExpirationHours })
  } catch (err: any) {
    return errorResponse(err.message || 'Failed to save app settings', 500)
  }
}

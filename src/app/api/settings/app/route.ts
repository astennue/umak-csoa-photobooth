import { NextRequest } from 'next/server'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { getAuthContext, isSuperAdmin, isOrgAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import { recordAudit } from '@/lib/audit'

/**
 * GET /api/settings/app — read app-level settings (auth required).
 * Exposes the QR photo-share expiration policy and the live-flow settings.
 */
export async function GET() {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Authentication required', 401)
    }

    const settings = await db.appSetting.findMany({
      where: {
        key: {
          in: [
            'photo_share_expiration_hours',
            'photoshoot_start_countdown',
            'template_selection_timeout',
            'max_retakes',
          ],
        },
      },
    })
    const byKey = new Map(settings.map((s) => [s.key, parseInt(s.value, 10)]))

    const readInt = (key: string, fallback: number) => {
      const parsed = byKey.get(key)
      return parsed !== undefined && !Number.isNaN(parsed) ? parsed : fallback
    }

    return successResponse({
      photoShareExpirationHours: readInt('photo_share_expiration_hours', 168),
      photoshootStartCountdown: readInt('photoshoot_start_countdown', 5),
      templateSelectionTimeout: readInt('template_selection_timeout', 0),
      maxRetakes: readInt('max_retakes', 2),
    })
  } catch (err: any) {
    return errorResponse(err.message || 'Failed to get app settings', 500)
  }
}

/**
 * PUT /api/settings/app — update app-level settings (SUPER_ADMIN / ORG_ADMIN only).
 * Body: {
 *   photoShareExpirationHours?: number  — hours; 0 = never expires (0-87600)
 *   photoshootStartCountdown?: number   — seconds before auto-start (0-60, default 5)
 *   templateSelectionTimeout?: number   — seconds before template picker auto-selects (0-600, 0 = disabled)
 *   maxRetakes?: number                 — global fallback retake limit (0-10, default 2)
 * }
 */

interface PendingSetting {
  key: string
  value: string
}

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
    const {
      photoShareExpirationHours,
      photoshootStartCountdown,
      templateSelectionTimeout,
      maxRetakes,
    } = body as {
      photoShareExpirationHours?: number
      photoshootStartCountdown?: number
      templateSelectionTimeout?: number
      maxRetakes?: number
    }

    if (
      photoShareExpirationHours === undefined &&
      photoshootStartCountdown === undefined &&
      templateSelectionTimeout === undefined &&
      maxRetakes === undefined
    ) {
      return errorResponse('No settings provided', 400)
    }

    const pending: PendingSetting[] = []

    if (photoShareExpirationHours !== undefined) {
      if (
        typeof photoShareExpirationHours !== 'number' ||
        !Number.isInteger(photoShareExpirationHours) ||
        photoShareExpirationHours < 0 ||
        photoShareExpirationHours > 87600 // max 10 years
      ) {
        return errorResponse('photoShareExpirationHours must be an integer between 0 and 87600 (0 = never)', 400)
      }
      pending.push({ key: 'photo_share_expiration_hours', value: String(photoShareExpirationHours) })
    }

    if (photoshootStartCountdown !== undefined) {
      if (
        typeof photoshootStartCountdown !== 'number' ||
        !Number.isInteger(photoshootStartCountdown) ||
        photoshootStartCountdown < 0 ||
        photoshootStartCountdown > 60
      ) {
        return errorResponse('photoshootStartCountdown must be an integer between 0 and 60', 400)
      }
      pending.push({ key: 'photoshoot_start_countdown', value: String(photoshootStartCountdown) })
    }

    if (templateSelectionTimeout !== undefined) {
      if (
        typeof templateSelectionTimeout !== 'number' ||
        !Number.isInteger(templateSelectionTimeout) ||
        templateSelectionTimeout < 0 ||
        templateSelectionTimeout > 600
      ) {
        return errorResponse('templateSelectionTimeout must be an integer between 0 and 600 (0 = disabled)', 400)
      }
      pending.push({ key: 'template_selection_timeout', value: String(templateSelectionTimeout) })
    }

    if (maxRetakes !== undefined) {
      if (
        typeof maxRetakes !== 'number' ||
        !Number.isInteger(maxRetakes) ||
        maxRetakes < 0 ||
        maxRetakes > 10
      ) {
        return errorResponse('maxRetakes must be an integer between 0 and 10', 400)
      }
      pending.push({ key: 'max_retakes', value: String(maxRetakes) })
    }

    for (const item of pending) {
      await db.appSetting.upsert({
        where: { key: item.key },
        update: { value: item.value },
        create: { key: item.key, value: item.value },
      })
    }

    await recordAudit({
      ctx,
      action: 'UPDATE',
      entityType: 'Setting',
      entityId: 'app_settings',
      details: {
        provider: 'app',
        updated: pending.reduce<Record<string, string>>((acc, item) => {
          acc[item.key] = item.value
          return acc
        }, {}),
      },
    })

    return successResponse({
      ...(photoShareExpirationHours !== undefined && { photoShareExpirationHours }),
      ...(photoshootStartCountdown !== undefined && { photoshootStartCountdown }),
      ...(templateSelectionTimeout !== undefined && { templateSelectionTimeout }),
      ...(maxRetakes !== undefined && { maxRetakes }),
    })
  } catch (err: any) {
    return errorResponse(err.message || 'Failed to save app settings', 500)
  }
}

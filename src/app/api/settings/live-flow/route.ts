import { NextRequest } from 'next/server'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { getAuthContext } from '@/lib/auth'
import { db } from '@/lib/db'

/**
 * GET /api/settings/live-flow (auth required — any logged-in staff)
 *
 * Returns the global live-display flow settings used as fallbacks by the
 * photoshoot screen. The template's own `retakeLimit` takes precedence over
 * `maxRetakes` on the client.
 *
 * AppSetting keys (with defaults + clamps):
 * - photoshoot_start_countdown  → countdown (default 5,  clamp 0-60)
 * - template_selection_timeout  → templateTimeout (default 0 = disabled, clamp 0-600)
 * - max_retakes                 → maxRetakes (default 2, clamp 0-10)
 */

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

async function readIntSetting(key: string, fallback: number): Promise<number> {
  try {
    const setting = await db.appSetting.findUnique({ where: { key } })
    if (!setting) return fallback
    const parsed = parseInt(setting.value, 10)
    if (Number.isNaN(parsed)) return fallback
    return parsed
  } catch {
    return fallback
  }
}

export async function GET(_request: NextRequest) {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Authentication required', 401)
    }

    const [countdownRaw, templateTimeoutRaw, maxRetakesRaw] = await Promise.all([
      readIntSetting('photoshoot_start_countdown', 5),
      readIntSetting('template_selection_timeout', 0),
      readIntSetting('max_retakes', 2),
    ])

    return successResponse({
      countdown: clamp(countdownRaw, 0, 60),
      templateTimeout: clamp(templateTimeoutRaw, 0, 600),
      maxRetakes: clamp(maxRetakesRaw, 0, 10),
    })
  } catch (err: any) {
    console.error('[LiveFlowSettings GET] Error:', err)
    return errorResponse(err.message || 'Failed to get live-flow settings', 500)
  }
}

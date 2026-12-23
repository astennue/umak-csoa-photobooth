import { NextRequest } from 'next/server'
import { successResponse, errorResponse } from '@/lib/api-utils'
import { getAuthContext, isSuperAdmin } from '@/lib/auth'
import { db } from '@/lib/db'

/**
 * POST /api/admin/migrate-qr — SUPER_ADMIN only.
 *
 * Applies the QR photo-sharing schema (idempotent, safe to re-run):
 *   - "PhotoShare" table (+ token unique index, FK to Session)
 *   - "AppSetting" table (+ key unique index)
 *   - "Template"."qrCode" boolean column (default true)
 *
 * Exists because raw TCP access to the Supabase Postgres port is not always
 * available from admin machines; the deployed app always has DB connectivity.
 */
const STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS "PhotoShare" (
      "id" TEXT NOT NULL,
      "token" TEXT NOT NULL,
      "photoUrl" TEXT NOT NULL,
      "sessionId" TEXT,
      "expiresAt" TIMESTAMP(3),
      "revoked" BOOLEAN NOT NULL DEFAULT false,
      "viewCount" INTEGER NOT NULL DEFAULT 0,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PhotoShare_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PhotoShare_token_key" ON "PhotoShare"("token")`,
  `CREATE TABLE IF NOT EXISTS "AppSetting" (
      "id" TEXT NOT NULL,
      "key" TEXT NOT NULL,
      "value" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "AppSetting_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "AppSetting_key_key" ON "AppSetting"("key")`,
  `ALTER TABLE "Template" ADD COLUMN IF NOT EXISTS "qrCode" BOOLEAN NOT NULL DEFAULT true`,
  `DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PhotoShare_sessionId_fkey') THEN
        ALTER TABLE "PhotoShare" ADD CONSTRAINT "PhotoShare_sessionId_fkey"
          FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;
      END IF;
    END $$`,
]

export async function POST(_request: NextRequest) {
  try {
    const ctx = await getAuthContext()
    if (!ctx.userId) {
      return errorResponse('Authentication required', 401)
    }
    if (!isSuperAdmin(ctx)) {
      return errorResponse('Only super admins can run migrations', 403)
    }

    const results: { statement: string; ok: boolean; note?: string }[] = []
    for (const stmt of STATEMENTS) {
      try {
        await db.$executeRawUnsafe(stmt)
        results.push({ statement: stmt.slice(0, 70).replace(/\s+/g, ' '), ok: true })
      } catch (err: any) {
        const msg = String(err?.message || err)
        const benign = /already exists|duplicate key|index already exists/i.test(msg)
        results.push({
          statement: stmt.slice(0, 70).replace(/\s+/g, ' '),
          ok: benign,
          note: benign ? 'already applied' : msg,
        })
        if (!benign) throw err
      }
    }

    // Verify final state
    const tables: any[] = await db.$queryRawUnsafe(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_name IN ('PhotoShare','AppSetting')`
    )
    const column: any[] = await db.$queryRawUnsafe(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name='Template' AND column_name='qrCode'`
    )

    return successResponse({
      applied: results,
      verified: {
        photoShareTable: tables.some((t) => t.table_name === 'PhotoShare'),
        appSettingTable: tables.some((t) => t.table_name === 'AppSetting'),
        templateQrCodeColumn: column.length > 0,
      },
    })
  } catch (err: any) {
    console.error('[Migrate QR] Error:', err)
    return errorResponse(err.message || 'Migration failed', 500)
  }
}

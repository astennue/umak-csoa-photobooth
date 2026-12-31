/**
 * Shared CSV export helpers — used by the CSV export API routes.
 *
 * Extracted so every export endpoint produces byte-identical, Excel-friendly
 * output (UTF-8 BOM for Filipino characters, CRLF line endings, RFC-4180
 * escaping). The pre-existing /api/sessions/export route keeps its own copy —
 * additive by design, no behavior change there.
 */
import { NextResponse } from 'next/server'

/** RFC-4180 escaping: quote only when needed, double embedded quotes. */
export function csvEscape(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value)
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

/** ISO-8601 timestamp or empty string for null dates. */
export function iso(value: Date | null | undefined): string {
  return value ? new Date(value).toISOString() : ''
}

/**
 * Build the downloadable CSV response: header row + data rows, UTF-8 BOM so
 * Excel/Google Sheets auto-detect encoding for names with Filipino characters.
 * Hard row cap protects serverless functions from monster exports.
 */
export function csvResponse(
  baseName: string,
  header: string[],
  rows: unknown[][],
  rowCap = 10_000
): NextResponse {
  const cappedRows = rows.slice(0, rowCap)
  const lines: string[] = [header.map(csvEscape).join(',')]
  for (const row of cappedRows) {
    lines.push(row.map(csvEscape).join(','))
  }
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  const csv = '\uFEFF' + lines.join('\r\n')
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${baseName}-export-${stamp}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}

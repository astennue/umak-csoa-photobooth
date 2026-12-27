import { NextResponse } from 'next/server'

/**
 * Client-side error report sink (used by AppErrorBoundary).
 *
 * When the kiosk/guest device hits an unrecoverable render error, nobody is
 * around to open the browser console — this endpoint forwards the report to
 * the SERVER console so it lands in Vercel logs and can be diagnosed later.
 *
 * Deliberately NO database write: no schema changes, nothing to clean up.
 * Payload size is capped so a runaway report cannot abuse the function.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null)
    if (body && typeof body === 'object') {
      const b = body as Record<string, unknown>
      console.error(
        '[CLIENT-ERROR]',
        JSON.stringify({
          message: typeof b.message === 'string' ? b.message.slice(0, 1000) : '(no message)',
          url: typeof b.url === 'string' ? b.url.slice(0, 300) : '',
          userAgent: typeof b.userAgent === 'string' ? b.userAgent.slice(0, 300) : '',
          reportedAt: typeof b.reportedAt === 'string' ? b.reportedAt : '',
          stack: typeof b.stack === 'string' ? b.stack.slice(0, 6000) : '',
          componentStack:
            typeof b.componentStack === 'string' ? b.componentStack.slice(0, 6000) : '',
        })
      )
    }
  } catch {
    /* never fail on reporting */
  }
  return new NextResponse(null, { status: 204 })
}

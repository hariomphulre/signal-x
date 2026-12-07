import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * Site keys are public by design. Exposed at runtime so Docker/VPS .env
 * can change without rebuilding the Next.js client bundle.
 */
export async function GET(request: Request) {
  // TURNSTILE_SITE_KEY: Docker/runtime (compose maps NEXT_PUBLIC_* → this).
  // NEXT_PUBLIC_TURNSTILE_SITE_KEY: local `next dev` (.env.local).
  const siteKey =
    process.env.TURNSTILE_SITE_KEY ||
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ||
    ''
  const rayId = request.headers.get('cf-ray')?.trim() || null

  return NextResponse.json(
    {
      siteKey,
      rayId,
      configured: Boolean(
        process.env.TURNSTILE_SECRET_KEY?.trim() ||
        process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY?.trim()
      ),
      secretSource:
        process.env.TURNSTILE_SECRET_KEY?.trim()
          ? 'TURNSTILE_SECRET_KEY'
          : process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY?.trim()
            ? 'CLOUDFLARE_TURNSTILE_SECRET_KEY'
            : null,
    },
    {
      headers: {
        'Cache-Control': 'no-store',
        ...(rayId ? { 'X-Ray-ID': rayId } : {}),
      },
    },
  )
}

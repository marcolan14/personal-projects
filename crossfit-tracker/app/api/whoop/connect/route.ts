import { createSupabaseServerClient } from '@/lib/supabase-server'
import { WHOOP_STATE_COOKIE, whoopAuthorizeUrl } from '@/lib/whoop'
import { NextRequest, NextResponse } from 'next/server'

// Starts the WHOOP OAuth flow. The random `state` is kept in a short-lived
// httpOnly cookie and checked in the callback to reject forged redirects.
export async function GET(request: NextRequest) {
  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(new URL('/login', request.url))

  let authorizeUrl: string
  const state = crypto.randomUUID()
  try {
    authorizeUrl = whoopAuthorizeUrl(request.nextUrl.origin, state)
  } catch (err) {
    console.error('[whoop/connect]', err)
    return NextResponse.redirect(new URL('/profile?whoop=error', request.url))
  }

  const response = NextResponse.redirect(authorizeUrl)
  response.cookies.set(WHOOP_STATE_COOKIE, state, {
    httpOnly: true,
    secure: request.nextUrl.protocol === 'https:',
    sameSite: 'lax',
    path: '/api/whoop',
    maxAge: 600,
  })
  return response
}

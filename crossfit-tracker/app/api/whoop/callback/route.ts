import { createSupabaseServerClient } from '@/lib/supabase-server'
import { WHOOP_STATE_COOKIE, connectWhoop } from '@/lib/whoop'
import { NextRequest, NextResponse } from 'next/server'

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const back = (status: string) => {
    const response = NextResponse.redirect(new URL(`/profile?whoop=${status}`, request.url))
    response.cookies.delete({ name: WHOOP_STATE_COOKIE, path: '/api/whoop' })
    return response
  }

  if (searchParams.get('error')) return back('denied')

  const code = searchParams.get('code')
  const state = searchParams.get('state')
  const expectedState = request.cookies.get(WHOOP_STATE_COOKIE)?.value
  if (!code || !state || !expectedState || state !== expectedState) return back('error')

  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(new URL('/login', request.url))

  try {
    await connectWhoop(user.id, code, request.nextUrl.origin)
  } catch (err) {
    console.error('[whoop/callback]', err)
    return back('error')
  }

  return back('connected')
}

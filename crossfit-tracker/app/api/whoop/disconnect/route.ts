import { createSupabaseServerClient } from '@/lib/supabase-server'
import { disconnectWhoop } from '@/lib/whoop'

export async function POST() {
  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Non autenticato' }, { status: 401 })

  try {
    await disconnectWhoop(user.id)
    return Response.json({ ok: true })
  } catch (err) {
    console.error('[whoop/disconnect]', err)
    return Response.json({ error: err instanceof Error ? err.message : 'Errore interno del server' }, { status: 500 })
  }
}

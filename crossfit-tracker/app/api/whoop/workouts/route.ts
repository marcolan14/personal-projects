import { createSupabaseServerClient } from '@/lib/supabase-server'
import { WhoopNotConnectedError, listWhoopWorkouts } from '@/lib/whoop'
import { pickDefaultWorkout } from '@/lib/whoop-summary'
import { NextRequest } from 'next/server'

// WHOOP sessions recorded on ?date=YYYY-MM-DD, plus the best guess for the WOD.
export async function GET(request: NextRequest) {
  const date = request.nextUrl.searchParams.get('date') ?? ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return Response.json({ error: 'Data non valida' }, { status: 400 })
  }

  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Non autenticato' }, { status: 401 })

  try {
    const workouts = await listWhoopWorkouts(user.id, date)
    return Response.json({ connected: true, workouts, default_id: pickDefaultWorkout(workouts)?.id ?? null })
  } catch (err) {
    if (err instanceof WhoopNotConnectedError) {
      return Response.json({ connected: false, workouts: [], default_id: null, error: err.message })
    }
    console.error('[whoop/workouts]', err)
    return Response.json({ error: 'Impossibile leggere i dati WHOOP' }, { status: 502 })
  }
}

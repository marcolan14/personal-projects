import { createSupabaseServerClient } from '@/lib/supabase-server'
import { generateResultComment } from '@/lib/result-comment'
import { WhoopNotConnectedError, getWhoopWorkout } from '@/lib/whoop'
import { WodMeta } from '@/lib/types'
import { NextRequest } from 'next/server'

// Attaches (or refreshes) a WHOOP session on an already saved result, e.g. when
// WHOOP hadn't scored the workout yet at logging time, then regenerates the
// comment so it takes heart rate and strain into account.
export async function POST(request: NextRequest) {
  try {
    const { workout_id, whoop_workout_id } = await request.json()
    if (!workout_id || typeof whoop_workout_id !== 'string' || !whoop_workout_id) {
      return Response.json({ error: 'Dati mancanti' }, { status: 400 })
    }

    const supabase = await createSupabaseServerClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return Response.json({ error: 'Non autenticato' }, { status: 401 })

    const [{ data: saved }, { data: workout }, { data: recommendation }] = await Promise.all([
      supabase.from('results')
        .select('id, result, comment')
        .eq('user_id', user.id)
        .eq('workout_id', workout_id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from('workouts').select('raw_text, wod_meta').eq('id', workout_id).single(),
      supabase.from('wod_recommendations')
        .select('expected_result')
        .eq('user_id', user.id)
        .eq('workout_id', workout_id)
        .maybeSingle(),
    ])
    if (!saved) return Response.json({ error: 'Nessun risultato salvato per questo WOD' }, { status: 404 })

    const whoop = await getWhoopWorkout(user.id, whoop_workout_id)

    let comment: string | null = saved.comment
    if (whoop.score_state === 'SCORED') {
      let result: unknown = saved.result
      try { result = JSON.parse(saved.result) } catch {}
      comment = await generateResultComment({
        supabase,
        userId: user.id,
        wodText: workout?.raw_text ?? '',
        wodMeta: (workout?.wod_meta as WodMeta | null) ?? null,
        expected: recommendation?.expected_result,
        result,
        whoop,
        excludeWorkoutId: workout_id,
      }) ?? saved.comment
    }

    const { error } = await supabase.from('results')
      .update({ whoop_workout_id: whoop.id, whoop_data: whoop, comment })
      .eq('id', saved.id)
    if (error) return Response.json({ error: error.message }, { status: 500 })

    return Response.json({ ok: true, comment, whoop })
  } catch (err) {
    if (err instanceof WhoopNotConnectedError) {
      return Response.json({ error: err.message }, { status: 409 })
    }
    console.error('[whoop/attach]', err)
    return Response.json({ error: err instanceof Error ? err.message : 'Errore interno del server' }, { status: 500 })
  }
}

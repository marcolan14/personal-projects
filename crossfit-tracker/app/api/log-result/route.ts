import { createSupabaseServerClient } from '@/lib/supabase-server'
import { generateResultComment } from '@/lib/result-comment'
import { getWhoopWorkout } from '@/lib/whoop'
import { WhoopWorkoutSummary } from '@/lib/whoop-summary'
import { matchPreset } from '@/lib/profile-presets'
import { WodMeta } from '@/lib/types'
import { NextRequest } from 'next/server'

const LOGGABLE = new Set(['strength', 'for_time', 'amrap', 'emom'])
const PREDICTION_RATINGS = new Set(['too_easy', 'accurate', 'too_hard'])

// A single-movement "for time" section (e.g. a 1 mile run, a row test) that matches
// a known preset name doubles as a benchmark, so logging it also updates fitness_profile.
function extractBenchmark(result: unknown[], wodMeta: WodMeta | null) {
  if (!wodMeta) return null

  const loggableSections = wodMeta.sections.filter(s => LOGGABLE.has(s.type))

  for (const entry of result as Array<{ type: string; label?: string; time?: string }>) {
    if (entry.type !== 'for_time' || !entry.time) continue

    const section = loggableSections.length === result.length
      ? loggableSections[result.indexOf(entry)]
      : loggableSections.find(s => s.type === entry.type && s.label === entry.label)

    if (!section || section.movements.length !== 1) continue

    const preset = matchPreset(section.movements[0].name)
    if (preset) return { name: preset.name, value: entry.time, unit: preset.unit }
  }

  return null
}

export async function POST(request: NextRequest) {
  try {
    const { workout_id, result, rx, notes, prediction_rating, prediction_feedback, whoop_workout_id } = await request.json()

    if (!workout_id || !result) {
      return Response.json({ error: 'Dati mancanti' }, { status: 400 })
    }

    const supabase = await createSupabaseServerClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return Response.json({ error: 'Non autenticato' }, { status: 401 })
    }

    const [{ data: workout }, { data: recommendation }] = await Promise.all([
      supabase.from('workouts').select('raw_text, wod_meta, date').eq('id', workout_id).single(),
      supabase.from('wod_recommendations')
        .select('expected_result')
        .eq('user_id', user.id)
        .eq('workout_id', workout_id)
        .maybeSingle(),
    ])

    const wodMeta = (workout?.wod_meta as WodMeta | null) ?? null

    // The WHOOP session picked in the form. A failure here (e.g. expired link)
    // must not block saving the result: it can be attached again later.
    let whoop: WhoopWorkoutSummary | null = null
    if (typeof whoop_workout_id === 'string' && whoop_workout_id) {
      try {
        whoop = await getWhoopWorkout(user.id, whoop_workout_id)
      } catch (whoopErr) {
        console.error('[log-result] WHOOP workout fetch failed:', whoopErr)
      }
    }

    // Only worth commenting when there's an expected result to compare against.
    const comment = await generateResultComment({
      supabase,
      userId: user.id,
      wodText: workout?.raw_text ?? '',
      wodMeta,
      expected: recommendation?.expected_result,
      result,
      whoop,
      excludeWorkoutId: workout_id,
    })

    const { data: inserted, error } = await supabase.from('results').insert({
      user_id: user.id,
      workout_id,
      result: JSON.stringify(result),
      rx: rx ?? true,
      notes: notes ?? null,
      comment,
      prediction_rating: PREDICTION_RATINGS.has(prediction_rating) ? prediction_rating : null,
      prediction_feedback: prediction_feedback ?? null,
      whoop_workout_id: whoop?.id ?? null,
      whoop_data: whoop,
    }).select('id').single()

    if (error) {
      return Response.json({ error: error.message }, { status: 500 })
    }

    // Logging again replaces the previous result for this WOD (e.g. a partial one).
    const { error: cleanupError } = await supabase.from('results')
      .delete()
      .eq('user_id', user.id)
      .eq('workout_id', workout_id)
      .neq('id', inserted.id)
    if (cleanupError) console.error('[log-result] previous results cleanup failed:', cleanupError)

    let benchmark: { name: string; value: string; unit: string | null } | null = null
    const detected = extractBenchmark(result, wodMeta)
    if (detected && workout?.date) {
      const { error: benchmarkError } = await supabase.from('fitness_profile').upsert(
        { user_id: user.id, name: detected.name, value: detected.value, unit: detected.unit, recorded_on: workout.date },
        { onConflict: 'user_id,name,recorded_on' }
      )
      if (!benchmarkError) benchmark = detected
      else console.error('[log-result] benchmark upsert failed:', benchmarkError)
    }

    return Response.json({ ok: true, comment, benchmark, whoop })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Errore interno del server'
    console.error('[log-result]', err)
    return Response.json({ error: message }, { status: 500 })
  }
}

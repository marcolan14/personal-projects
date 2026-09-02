import Anthropic from '@anthropic-ai/sdk'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { WodMeta } from '@/lib/types'
import { NextRequest } from 'next/server'

const STRUCTURE_TOOL: Anthropic.Tool = {
  name: 'submit_wod_structure',
  description: 'Registra la struttura del WOD estratta dal testo.',
  input_schema: {
    type: 'object',
    properties: {
      sections: {
        type: 'array',
        description: 'Le sezioni del WOD (es. strength, metcon).',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string', description: 'Nome sezione opzionale (es. Strength, Metcon, Part A).' },
            type: { type: 'string', description: "strength, for_time, amrap oppure emom. Usa 'strength' anche per schemi a intervallo fisso tipo 'ogni 1:30 per 7 round: 3 hang power clean (carico crescente)' — è lavoro di forza a set fissi, non un vero EMOM condizionamento. Usa 'emom' SOLO per formati cardio/conditioning a intervallo dove si registra il tempo o il completamento (es. 'EMOM 12: min pari 200m run, min dispari 15 burpee'), non per set di forza scanditi da un intervallo. Usa 'amrap' anche per un test a punteggio massimo (reps O calorie) di UN SOLO movimento senza round (es. 'Max Power Cleans in 5 minuti', 'AMRAP 3 min: max reps power clean @ 60kg', '20 min AMRAP: max calorie Assault Bike') — in questo caso metti il movimento in movements con max_reps=true (punteggio in reps) oppure max_calories=true (punteggio in calorie) e NON impostare 'rounds'; NON usare 'for_time' per questi test, perché il risultato è un numero (reps o calorie), non un tempo." },
            duration_min: { type: 'number', description: 'Durata in minuti (solo per amrap/emom, durata di ogni round se ce ne sono più di uno).' },
            rounds: { type: 'number', description: 'Numero di round/set fissi dichiarati per l\'INTERA sezione (es. "5 SETS (2:00 AMRAP)" → 5, oppure "ogni 1:30 per 7 round" → 7). Usa SEMPRE questo campo (non "sets" sui movimenti) quando il numero di round è dichiarato a livello di sezione/intervallo. Ometti se non indicato.' },
            movements: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  sets: { type: 'number', description: 'Numero di set — SOLO per un tradizionale schema di forza dichiarato sul singolo movimento (es. "5x5 back squat" → 5). Non usarlo se il numero di round è già in "rounds" a livello di sezione.' },
                  reps: { type: 'string', description: 'Es. "5" oppure "21-15-9".' },
                  weight_rx_kg: { type: 'number', description: 'Peso RX in kg.' },
                  weight_percent: { type: 'number', description: 'Es. 80 per 80% del massimale.' },
                  height_cm: { type: 'number', description: 'Per box jump.' },
                  distance_m: { type: 'number' },
                  calories: { type: 'number' },
                  max_reps: { type: 'boolean', description: 'true se il movimento è "Max reps"/"AMRAP" nel tempo rimanente del round (es. "Max Push Ups in the remaining time"), oppure se è l\'unico movimento di un test a reps massime senza round (es. "Max Power Cleans in 5 minuti").' },
                  max_calories: { type: 'boolean', description: 'true se il movimento è un test a CALORIE massime nel tempo rimanente del round, oppure se è l\'unico movimento di un test a calorie massime senza round (es. "Max Calorie Assault Bike in 20 minuti", "AMRAP 10 min: max cal row"). Usa questo al posto di max_reps quando il punteggio è in calorie, non in reps.' },
                },
                required: ['name'],
              },
            },
          },
          required: ['type', 'movements'],
        },
      },
    },
    required: ['sections'],
  },
}

const STRUCTURE_PROMPT = (rawText: string) => `Analizza questo WOD CrossFit ed estrai la struttura chiamando il tool "submit_wod_structure". Converti sempre i pesi in kg. Includi solo i campi presenti nel testo.

${rawText}`

export async function PATCH(request: NextRequest) {
  try {
    const { workout_id, raw_text } = await request.json()

    if (!workout_id || !raw_text?.trim()) {
      return Response.json({ error: 'Dati mancanti' }, { status: 400 })
    }

    const supabase = await createSupabaseServerClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return Response.json({ error: 'Non autenticato' }, { status: 401 })
    }

    const trimmed = raw_text.trim()

    // Re-derive the structured movements from the edited text, so the results
    // form (which reads wod_meta, not raw_text) reflects the user's edit too.
    let wodMeta: WodMeta | null = null
    try {
      const client = new Anthropic()
      const message = await client.messages.create({
        model: 'claude-haiku-4-5',
        max_tokens: 1024,
        tools: [STRUCTURE_TOOL],
        tool_choice: { type: 'tool', name: STRUCTURE_TOOL.name },
        messages: [{ role: 'user', content: STRUCTURE_PROMPT(trimmed) }],
      })
      const toolUse = message.content.find(block => block.type === 'tool_use')
      const input = toolUse?.input as WodMeta | undefined
      if (input?.sections?.length) wodMeta = input
    } catch (aiErr) {
      console.error('[update-wod] structure re-extraction failed:', aiErr)
    }

    const updatePayload: { raw_text: string; wod_meta?: WodMeta } = { raw_text: trimmed }
    if (wodMeta) updatePayload.wod_meta = wodMeta

    const { data, error } = await supabase
      .from('workouts')
      .update(updatePayload)
      .eq('id', workout_id)
      .select('raw_text, wod_meta')
      .single()

    if (error) {
      return Response.json({ error: error.message }, { status: 500 })
    }

    return Response.json(data)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Errore interno del server'
    console.error('[update-wod]', err)
    return Response.json({ error: message }, { status: 500 })
  }
}

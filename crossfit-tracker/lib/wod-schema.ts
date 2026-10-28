import type { WodSection } from './types'

// JSON schema of WodMeta sections, shared by the tools that extract a WOD's
// structure from images (extract-wod) and from edited text (update-wod).
export const WOD_SECTIONS_SCHEMA = {
  type: 'array',
  description: 'Le sezioni del WOD (es. strength, metcon).',
  items: {
    type: 'object',
    properties: {
      label: { type: 'string', description: 'Nome sezione opzionale (es. Strength, Metcon, Part A).' },
      type: { type: 'string', description: "strength, for_time, amrap oppure emom. Usa 'strength' anche per schemi a intervallo fisso tipo 'ogni 1:30 per 7 round: 3 hang power clean (carico crescente)' — è comunque un lavoro di forza a set fissi, non un vero EMOM condizionamento. Usa 'emom' SOLO per formati cardio/conditioning a intervallo dove si registra il tempo o il completamento (es. 'EMOM 12: min pari 200m run, min dispari 15 burpee'), non per set di forza scanditi da un intervallo. Usa 'amrap' anche per un test a punteggio massimo (reps O calorie) di UN SOLO movimento senza round (es. 'Max Power Cleans in 5 minuti', 'AMRAP 3 min: max reps power clean @ 60kg', '20 min AMRAP: max calorie Assault Bike') — in questo caso metti il movimento in movements con max_reps=true (punteggio in reps) oppure max_calories=true (punteggio in calorie) e NON impostare 'rounds'; NON usare 'for_time' per questi test, perché il risultato è un numero (reps o calorie), non un tempo. Usa 'for_time' SOLO quando il tempo è la variabile misurata (si completa un lavoro fisso il più velocemente possibile)." },
      score: { type: 'string', enum: ['time', 'reps', 'calories', 'rounds_reps'], description: "Come viene misurato il risultato della sezione (ometti per 'strength'). 'time' = tempo impiegato per completare un lavoro fisso (For Time, eventualmente con time cap). 'reps' = numero TOTALE di ripetizioni eseguite in un tempo fisso (es. 'For total reps', 'Max reps in 12 min', 'Fight Gone Bad', un chipper a tempo fisso dove si contano le reps, 'in 10 minuti quante più reps possibili'). 'calories' = calorie totali in un tempo fisso. 'rounds_reps' = giri completi + reps extra (classico AMRAP a circuito). Regola chiave: se il TEMPO è fissato e si conta il lavoro svolto, il punteggio NON è 'time' ma 'reps', 'calories' o 'rounds_reps'." },
      duration_min: { type: 'number', description: 'Durata in minuti (per amrap/emom, o per qualsiasi sezione a tempo fisso con punteggio in reps/calorie; durata di ogni round se ce ne sono più di uno). Per \'for_time\' è il time cap (di ogni round/finestra se ce ne sono più di uno, es. "3 x 5\' for time" → 5).' },
      rounds: { type: 'number', description: 'Numero di round/set fissi dichiarati per l\'INTERA sezione nel WOD (es. "5 SETS (2:00 AMRAP)" → 5, "ogni 1:30 per 7 round" → 7, oppure "3 finestre da 5\' for time, riposo 2\'" → 3 con type \'for_time\' e duration_min 5: ogni finestra ha il suo tempo). Usa SEMPRE questo campo (non "sets" sui movimenti) quando il numero di round è dichiarato a livello di sezione/intervallo. Ometti se non indicato.' },
      movements: {
        type: 'array',
        description: 'I movimenti della sezione. Usa un array vuoto se la sezione non ne elenca nessuno.',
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
}

// The model occasionally returns the sections array JSON-encoded as a string
// (or omits nested movements), so coerce tool output into a valid shape.
export function normalizeSections(value: unknown): WodSection[] | null {
  let parsed = value
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return null
    }
  }
  if (!Array.isArray(parsed)) return null
  const sections = parsed
    .filter((s): s is WodSection => !!s && typeof s === 'object' && typeof s.type === 'string')
    .map(s => ({ ...s, movements: Array.isArray(s.movements) ? s.movements : [] }))
  return sections.length ? sections : null
}

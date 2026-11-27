'use client'

import { useState } from 'react'
import { WodMeta, WodSection, FitnessEntry, PredictionRating } from '@/lib/types'
import TimeInput from './TimeInput'
import { WhoopWorkoutPicker, useWhoopWorkouts } from './WhoopWidgets'
import { WhoopWorkoutSummary } from '@/lib/whoop-summary'

type SetRow = { weight: string; reps: string }

// How a section's result is entered: 'round_reps' is one reps input per fixed
// round (e.g. "5 SETS (2:00 AMRAP)"), 'minutes' is EMOM minutes completed.
type ScoreMode = 'strength' | 'time' | 'reps' | 'calories' | 'rounds_reps' | 'round_reps' | 'minutes'

type SectionState = {
  type: string
  mode: ScoreMode
  movementSets: SetRow[][]
  times: string[]          // 1 entry for single for_time, N entries for sets-based
  movementWeights: string[] // per-movement weights for for_time sections
  rounds: string
  extraReps: string
  maxReps: string
  roundReps: string[]
  minutesDone: string
  rx: boolean
  notes: string
}

type Benchmark = { name: string; value: string; unit: string | null }

// What a multi-part WOD is logged as: one part only (also used when the parts are
// difficulty levels), every part separately, or a single combined score.
type Selection = { kind: 'part'; idx: number } | { kind: 'all' } | { kind: 'total' }

type Props = {
  workoutId: string
  date: string
  meta: WodMeta
  profile: FitnessEntry[]
  hasRecommendation: boolean
  whoopConnected: boolean
  onSaved: (comment: string | null, benchmark: Benchmark | null, whoop: WhoopWorkoutSummary | null) => void
  onCancel: () => void
}

const LOGGABLE = new Set(['strength', 'for_time', 'amrap', 'emom'])

// A single-movement AMRAP with no fixed rounds (e.g. "Max Power Cleans in 5 min",
// "Max Calories Assault Bike in 20 min") is scored purely by a total (reps or
// calories), not by rounds+extra like a multi-movement circuit.
function singleMaxEffortMovement(sec: WodSection) {
  if (sec.movements.length !== 1 || (sec.rounds && sec.rounds > 1)) return undefined
  const m = sec.movements[0]
  return m.max_reps || m.max_calories ? m : undefined
}

function defaultScoreMode(sec: WodSection): ScoreMode {
  if (sec.type === 'strength') return 'strength'
  const fixedRounds = sec.type === 'amrap' && !!sec.rounds && sec.rounds > 1
  switch (sec.score) {
    case 'time': return 'time'
    case 'reps': return fixedRounds ? 'round_reps' : 'reps'
    case 'calories': return 'calories'
    case 'rounds_reps': return 'rounds_reps'
  }
  // Workouts extracted before `score` existed: infer it from the section type.
  if (sec.type === 'for_time') return 'time'
  if (sec.type === 'emom') return 'minutes'
  if (fixedRounds) return 'round_reps'
  const single = singleMaxEffortMovement(sec)
  if (single) return single.max_calories ? 'calories' : 'reps'
  return 'rounds_reps'
}

const SCORE_MODE_LABELS: Record<ScoreMode, string> = {
  strength: 'Forza',
  time: 'Tempo',
  reps: 'Reps totali',
  calories: 'Calorie',
  rounds_reps: 'Giri + reps',
  round_reps: 'Reps per round',
  minutes: 'Minuti',
}

// Switchable modes, so a misclassified WOD can still be logged correctly.
const SWITCHABLE_MODES: ScoreMode[] = ['time', 'reps', 'rounds_reps', 'calories']

function scoreModeOptions(sec: WodSection): ScoreMode[] {
  const def = defaultScoreMode(sec)
  return SWITCHABLE_MODES.includes(def) ? SWITCHABLE_MODES : [def, ...SWITCHABLE_MODES]
}

const PREDICTION_RATINGS: { value: PredictionRating; label: string }[] = [
  { value: 'too_easy', label: 'Troppo facile' },
  { value: 'accurate', label: 'Giusto' },
  { value: 'too_hard', label: 'Troppo difficile' },
]

export default function ResultForm({ workoutId, date, meta, profile, hasRecommendation, whoopConnected, onSaved, onCancel }: Props) {
  const workoutSections = meta.sections.filter(s => LOGGABLE.has(s.type))

  // Sections sharing the same type may be difficulty levels (pick one) or parts
  // of the same WOD (log all, or only the combined total) — so ask.
  const sameType =
    workoutSections.length > 1 &&
    workoutSections.every(s => s.type === workoutSections[0].type)
  const canTotal = workoutSections.length > 1 && workoutSections.every(s => s.type !== 'strength')
  const showPicker = sameType || canTotal

  // The combined-score section lives right after the real ones.
  const totalIdx = workoutSections.length
  const allSections = canTotal ? [...workoutSections, totalSection(workoutSections)] : workoutSections

  const [selection, setSelection] = useState<Selection | null>(showPicker ? null : { kind: 'all' })
  const [sectionState, setSectionState] = useState<SectionState[]>(() =>
    allSections.map((s, i) => {
      const state = initSection(s, profile)
      return i === totalIdx ? { ...state, times: [''], roundReps: [] } : state
    })
  )
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [predictionRating, setPredictionRating] = useState<PredictionRating | null>(null)
  const [predictionFeedback, setPredictionFeedback] = useState('')
  // undefined = not chosen yet, so the best guess (defaultId) is used
  const [whoopChoice, setWhoopChoice] = useState<string | null | undefined>(undefined)
  const whoopList = useWhoopWorkouts(date, whoopConnected)
  const whoopWorkoutId = whoopChoice === undefined ? whoopList.defaultId : whoopChoice

  // indices (into allSections/sectionState) of the sections to render and save
  const activeIdx =
    selection?.kind === 'part' ? [selection.idx]
    : selection?.kind === 'total' ? [totalIdx]
    : workoutSections.map((_, i) => i)

  function updateSection(realIdx: number, update: Partial<SectionState>) {
    setSectionState(prev => prev.map((s, i) => i === realIdx ? { ...s, ...update } : s))
  }

  function updateSet(si: number, mi: number, ri: number, field: 'weight' | 'reps', value: string) {
    setSectionState(prev => prev.map((s, i) => {
      if (i !== si) return s
      return {
        ...s,
        movementSets: s.movementSets.map((sets, m) =>
          m !== mi ? sets : sets.map((set, r) => r !== ri ? set : { ...set, [field]: value })
        ),
      }
    }))
  }

  function updateMovementWeight(si: number, mi: number, value: string) {
    setSectionState(prev => prev.map((s, i) => {
      if (i !== si) return s
      return { ...s, movementWeights: s.movementWeights.map((w, j) => j === mi ? value : w) }
    }))
  }

  function updateTime(si: number, ti: number, value: string) {
    setSectionState(prev => prev.map((s, i) => {
      if (i !== si) return s
      return { ...s, times: s.times.map((t, j) => j === ti ? value : t) }
    }))
  }

  function resizeTimes(si: number, count: number) {
    setSectionState(prev => prev.map((s, i) => {
      if (i !== si) return s
      const times = count > s.times.length
        ? [...s.times, ...Array(count - s.times.length).fill('')]
        : s.times.slice(0, count)
      return { ...s, times }
    }))
  }

  function updateRoundReps(si: number, ri: number, value: string) {
    setSectionState(prev => prev.map((s, i) => {
      if (i !== si) return s
      return { ...s, roundReps: s.roundReps.map((r, j) => j === ri ? value : r) }
    }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setError(null)

    const sectionsToSave = activeIdx.map(i => ({ sec: allSections[i], state: sectionState[i] }))
    const isTotal = selection?.kind === 'total'

    const serialized = sectionsToSave.map(({ sec, state }) => {
      const common = {
        ...(isTotal ? { scope: 'total', parts: workoutSections.map((s, i) => s.label ?? `Parte ${i + 1}`) } : {}),
        rx: state.rx, notes: state.notes,
      }
      if (state.mode === 'strength') {
        return {
          type: 'strength', label: sec.label,
          movements: sec.movements.map((m, mi) => ({
            name: m.name,
            sets: state.movementSets[mi]?.map(set => ({
              weight: set.weight ? parseFloat(set.weight) : null,
              reps: set.reps ? parseInt(set.reps) : null,
            })) ?? [],
          })),
          ...common,
        }
      }
      if (state.mode === 'minutes') {
        return {
          type: state.type, label: sec.label,
          minutes_done: parseInt(state.minutesDone) || 0,
          total_minutes: sec.duration_min,
          ...common,
        }
      }

      const weights = sec.movements
        .map((m, i) => ({ name: m.name, weight: state.movementWeights[i] }))
        .filter(w => w.weight)
      const withWeights = { ...(weights.length ? { weights } : {}), ...common }

      if (state.mode === 'time') {
        const multiSet = state.times.length > 1
        return {
          type: state.type, label: sec.label,
          ...(multiSet
            ? {
                sets: state.times.map((t, i) => ({ set: i + 1, time: t })),
                total_time: sumTimes(state.times),
                ...(sec.duration_min ? { time_cap_min_per_set: sec.duration_min } : {}),
              }
            : { time: state.times[0] ?? '' }),
          ...withWeights,
        }
      }
      if (state.mode === 'round_reps') {
        const roundReps = state.roundReps.map(r => parseInt(r) || 0)
        return {
          type: state.type, label: sec.label,
          fixed_rounds: sec.rounds,
          round_reps: roundReps,
          total_reps: roundReps.reduce((a, b) => a + b, 0),
          ...withWeights,
        }
      }
      if (state.mode === 'reps' || state.mode === 'calories') {
        return {
          type: state.type, label: sec.label,
          ...(sec.duration_min ? { duration_min: sec.duration_min } : {}),
          [state.mode === 'calories' ? 'total_calories' : 'total_reps']: parseInt(state.maxReps) || 0,
          ...withWeights,
        }
      }
      return {
        type: state.type, label: sec.label,
        rounds: parseInt(state.rounds) || 0,
        extra_reps: parseInt(state.extraReps) || 0,
        ...withWeights,
      }
    })

    const overallRx = sectionsToSave.every(({ state }) => state.rx)

    try {
      const res = await fetch('/api/log-result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workout_id: workoutId,
          result: serialized,
          rx: overallRx,
          prediction_rating: predictionRating,
          prediction_feedback: predictionFeedback.trim() || null,
          whoop_workout_id: whoopConnected ? whoopWorkoutId : null,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error ?? `Errore ${res.status}`)
      }
      const data = await res.json()
      onSaved(data.comment ?? null, data.benchmark ?? null, data.whoop ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore sconosciuto')
    } finally {
      setSubmitting(false)
    }
  }

  // --- Part / level picker ---
  if (selection === null) {
    const btn = 'w-full py-3 px-4 rounded-xl text-sm font-semibold text-left transition-colors bg-gray-800 hover:bg-gray-700 text-gray-200'
    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-400">Cosa vuoi registrare?</p>
        {canTotal && (
          <button onClick={() => setSelection({ kind: 'total' })} className={btn}>
            Risultato totale
            <span className="block text-xs font-normal text-gray-500">Un unico punteggio per tutte le parti</span>
          </button>
        )}
        <button onClick={() => setSelection({ kind: 'all' })} className={btn}>
          Ogni parte separatamente
        </button>
        {sameType && workoutSections.map((sec, i) => (
          <button key={i} onClick={() => setSelection({ kind: 'part', idx: i })} className={btn}>
            Solo {sec.label ?? `Parte ${i + 1}`}
            <span className="block text-xs font-normal text-gray-500">Es. se le parti sono livelli alternativi</span>
          </button>
        ))}
        <button
          onClick={onCancel}
          className="w-full py-2 text-xs text-gray-500 hover:text-gray-300 transition-colors"
        >
          Annulla
        </button>
      </div>
    )
  }

  // --- Form ---
  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {showPicker && (
        <button
          type="button"
          onClick={() => setSelection(null)}
          className="text-xs text-gray-500 hover:text-gray-300 transition-colors"
        >
          ← Cambia cosa registrare
        </button>
      )}

      {activeIdx.map(realIdx => {
        const sec = allSections[realIdx]
        const state = sectionState[realIdx]

        return (
          <div key={realIdx} className="bg-gray-800 rounded-xl p-4 space-y-4">
            {sec.label && (
              <p className="text-xs font-semibold uppercase tracking-widest text-orange-400">
                {sec.label}
              </p>
            )}

            {state.mode !== 'strength' && (
              <ScoreModePicker
                options={scoreModeOptions(sec)}
                value={state.mode}
                onChange={mode => updateSection(realIdx, { mode })}
              />
            )}

            {state.mode === 'strength' && (
              <StrengthSection
                section={sec}
                movementSets={state.movementSets}
                onUpdateSet={(mi, ri, field, val) => updateSet(realIdx, mi, ri, field, val)}
              />
            )}

            {state.mode !== 'strength' && state.mode !== 'minutes' && (
              <MovementWeights
                section={sec}
                movementWeights={state.movementWeights}
                onUpdateWeight={(mi, val) => updateMovementWeight(realIdx, mi, val)}
              />
            )}

            {state.mode === 'time' && (
              <ForTimeSection
                times={state.times}
                capMin={sec.duration_min}
                canResize={realIdx !== totalIdx}
                onUpdateTime={(ti, val) => updateTime(realIdx, ti, val)}
                onResize={count => resizeTimes(realIdx, count)}
              />
            )}

            {state.mode === 'round_reps' && (
              <RoundRepsSection
                durationMin={sec.duration_min}
                maxRepsLabel={sec.movements.find(m => m.max_reps)?.name}
                roundReps={state.roundReps}
                onChangeRoundReps={(ri, val) => updateRoundReps(realIdx, ri, val)}
              />
            )}

            {(state.mode === 'reps' || state.mode === 'calories') && (
              <TotalSection
                durationMin={sec.duration_min}
                movementLabel={singleMaxEffortMovement(sec)?.name}
                unit={state.mode}
                value={state.maxReps}
                onChange={val => updateSection(realIdx, { maxReps: val })}
              />
            )}

            {state.mode === 'rounds_reps' && (
              <RoundsRepsSection
                durationMin={sec.duration_min}
                rounds={state.rounds}
                extraReps={state.extraReps}
                onChange={(field, val) => updateSection(realIdx, { [field]: val })}
              />
            )}

            {state.mode === 'minutes' && (
              <EmomSection
                durationMin={sec.duration_min}
                minutesDone={state.minutesDone}
                onChange={val => updateSection(realIdx, { minutesDone: val })}
              />
            )}

            <div className="flex items-center gap-3 pt-1">
              <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={state.rx}
                  onChange={e => updateSection(realIdx, { rx: e.target.checked })}
                  className="w-4 h-4 accent-orange-500"
                />
                RX
              </label>
              <input
                type="text"
                value={state.notes}
                onChange={e => updateSection(realIdx, { notes: e.target.value })}
                placeholder="Note / variazioni…"
                className="flex-1 bg-gray-700 text-sm text-white placeholder-gray-500 px-3 py-1.5 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500"
              />
            </div>
          </div>
        )
      })}

      {hasRecommendation && (
        <div className="bg-gray-800 rounded-xl p-4 space-y-3">
          <p className="text-xs font-semibold uppercase tracking-widest text-orange-400">
            Com&apos;era la previsione?
          </p>
          <div className="flex gap-2">
            {PREDICTION_RATINGS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                onClick={() => setPredictionRating(prev => prev === value ? null : value)}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  predictionRating === value
                    ? 'bg-orange-500 text-white'
                    : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={predictionFeedback}
            onChange={e => setPredictionFeedback(e.target.value)}
            placeholder="Dettagli (opzionale): cosa era impreciso e perché…"
            className="w-full bg-gray-700 text-sm text-white placeholder-gray-500 px-3 py-1.5 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500"
          />
        </div>
      )}

      {whoopConnected && (
        <div className="bg-gray-800 rounded-xl p-4">
          <WhoopWorkoutPicker
            loading={whoopList.loading}
            error={whoopList.error}
            workouts={whoopList.workouts}
            value={whoopWorkoutId}
            onSelect={setWhoopChoice}
            onReload={whoopList.reload}
          />
        </div>
      )}

      {error && <p className="text-red-400 text-xs">{error}</p>}

      <div className="flex gap-3">
        <button
          type="submit"
          disabled={submitting}
          className="flex-1 py-3 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-white font-semibold text-sm transition-colors"
        >
          {submitting ? 'Salvataggio…' : 'Salva risultato'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-3 rounded-lg bg-gray-800 text-gray-400 hover:text-white text-sm transition-colors"
        >
          Annulla
        </button>
      </div>
    </form>
  )
}

// --- Sub-components ---

function StrengthSection({
  section, movementSets, onUpdateSet,
}: {
  section: WodSection
  movementSets: SetRow[][]
  onUpdateSet: (mi: number, ri: number, field: 'weight' | 'reps', val: string) => void
}) {
  return (
    <div className="space-y-4">
      {section.movements.map((mov, mi) => (
        <div key={mi} className="space-y-2">
          <div className="flex items-baseline justify-between">
            <p className="text-sm font-medium text-white">{mov.name}</p>
            {mov.weight_percent && (
              <p className="text-xs text-gray-500">{mov.weight_percent}% max</p>
            )}
          </div>
          {(movementSets[mi] ?? []).map((set, ri) => (
            <div key={ri} className="flex items-center gap-2">
              <span className="text-xs text-gray-500 w-10">Set {ri + 1}</span>
              <input
                type="number" inputMode="decimal" value={set.weight}
                onChange={e => onUpdateSet(mi, ri, 'weight', e.target.value)}
                placeholder="kg"
                className="w-20 bg-gray-700 text-sm text-white placeholder-gray-500 px-3 py-2 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500 text-center"
              />
              <span className="text-gray-500 text-sm">×</span>
              <input
                type="number" inputMode="numeric" value={set.reps}
                onChange={e => onUpdateSet(mi, ri, 'reps', e.target.value)}
                placeholder="reps"
                className="w-20 bg-gray-700 text-sm text-white placeholder-gray-500 px-3 py-2 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500 text-center"
              />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function ScoreModePicker({
  options, value, onChange,
}: {
  options: ScoreMode[]
  value: ScoreMode
  onChange: (mode: ScoreMode) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-gray-500 mr-1">Punteggio</span>
      {options.map(mode => (
        <button
          key={mode}
          type="button"
          onClick={() => onChange(mode)}
          className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
            value === mode
              ? 'bg-orange-500 text-white'
              : 'bg-gray-700 text-gray-400 hover:bg-gray-600'
          }`}
        >
          {SCORE_MODE_LABELS[mode]}
        </button>
      ))}
    </div>
  )
}

function MovementWeights({
  section, movementWeights, onUpdateWeight,
}: {
  section: WodSection
  movementWeights: string[]
  onUpdateWeight: (mi: number, val: string) => void
}) {
  const weightedMovements = section.movements
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => m.weight_rx_kg != null)

  if (weightedMovements.length === 0) return null

  return (
    <div className="space-y-2">
      <p className="text-sm text-gray-400">Pesi utilizzati</p>
      {weightedMovements.map(({ m, i }) => (
        <div key={i} className="flex items-center gap-3">
          <span className="text-sm text-gray-300 flex-1 truncate">{m.name}</span>
          <input
            type="number"
            inputMode="decimal"
            value={movementWeights[i] ?? ''}
            onChange={e => onUpdateWeight(i, e.target.value)}
            placeholder="kg"
            className="w-20 bg-gray-700 text-sm text-white placeholder-gray-500 px-3 py-2 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500 text-center"
          />
          <span className="text-xs text-gray-500">kg</span>
        </div>
      ))}
    </div>
  )
}

// One time, or one per set/time window (e.g. "3 x 5' for time"). The count can be
// adjusted in case the WOD's rounds weren't extracted.
function ForTimeSection({
  times, capMin, canResize, onUpdateTime, onResize,
}: {
  times: string[]
  capMin?: number
  canResize: boolean
  onUpdateTime: (ti: number, val: string) => void
  onResize: (count: number) => void
}) {
  const resizeBtn = 'w-7 h-7 rounded-md bg-gray-700 text-gray-300 hover:bg-gray-600 disabled:opacity-40 text-sm'
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-sm text-gray-400">
          {times.length > 1 ? 'Tempo per ogni set' : 'Tempo'}
          {capMin ? ` (cap ${capMin} min${times.length > 1 ? ' ciascuno' : ''})` : ''}
        </p>
        {canResize && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-gray-500">Set</span>
            <button type="button" onClick={() => onResize(times.length - 1)} disabled={times.length <= 1} className={resizeBtn}>−</button>
            <span className="text-sm text-gray-300 w-4 text-center">{times.length}</span>
            <button type="button" onClick={() => onResize(times.length + 1)} className={resizeBtn}>+</button>
          </div>
        )}
      </div>
      {times.length === 1 ? (
        <TimeInput
          value={times[0] ?? ''}
          onChange={val => onUpdateTime(0, val)}
          className="w-32 bg-gray-700 text-xl text-white placeholder-gray-500 px-4 py-3 rounded-lg focus-within:ring-1 focus-within:ring-orange-500"
        />
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {times.map((t, ti) => (
            <div key={ti} className="flex items-center gap-2">
              <span className="text-xs text-gray-500 w-8 shrink-0">S{ti + 1}</span>
              <TimeInput
                value={t}
                onChange={val => onUpdateTime(ti, val)}
                className="flex-1 bg-gray-700 text-sm text-white placeholder-gray-500 px-3 py-2 rounded-lg focus-within:ring-1 focus-within:ring-orange-500"
              />
            </div>
          ))}
        </div>
      )}
      {times.length > 1 && (
        <p className="text-xs text-gray-500">Totale: {sumTimes(times)}</p>
      )}
    </div>
  )
}

// Fixed round count (e.g. "5 SETS (2:00 AMRAP)") — rounds are known in advance,
// so only the variable max-reps movement needs to be logged, one input per round.
function RoundRepsSection({
  durationMin, maxRepsLabel, roundReps, onChangeRoundReps,
}: {
  durationMin?: number
  maxRepsLabel?: string
  roundReps: string[]
  onChangeRoundReps: (ri: number, val: string) => void
}) {
  const total = roundReps.reduce((sum, r) => sum + (parseInt(r) || 0), 0)
  return (
    <div className="space-y-2">
      <p className="text-sm text-gray-400">
        {roundReps.length} round{durationMin ? ` × ${durationMin} min AMRAP` : ''} — {maxRepsLabel ?? 'reps'} per round
      </p>
      <div className="grid grid-cols-3 gap-2">
        {roundReps.map((val, ri) => (
          <div key={ri} className="flex items-center gap-1.5">
            <span className="text-xs text-gray-500 w-5 shrink-0">R{ri + 1}</span>
            <input type="number" inputMode="numeric" value={val}
              onChange={e => onChangeRoundReps(ri, e.target.value)}
              placeholder="reps" min={0}
              className="w-full bg-gray-700 text-sm text-white placeholder-gray-500 px-2 py-2 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500 text-center"
            />
          </div>
        ))}
      </div>
      <p className="text-xs text-gray-500">Totale: {total}</p>
    </div>
  )
}

// A single total of reps or calories, for workouts with a fixed time scored by
// work done (e.g. "12 min for total reps", "Max Power Cleans in 5 min").
function TotalSection({
  durationMin, movementLabel, unit, value, onChange,
}: {
  durationMin?: number
  movementLabel?: string
  unit: 'reps' | 'calories'
  value: string
  onChange: (val: string) => void
}) {
  const label = unit === 'calories' ? 'Calorie totali' : 'Reps totali'
  return (
    <div className="space-y-2">
      <p className="text-sm text-gray-400">
        {durationMin ? `${label} in ${durationMin} min` : label}
        {movementLabel ? ` — ${movementLabel}` : ''}
      </p>
      <input type="number" inputMode="numeric" value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={unit === 'calories' ? 'cal' : 'reps'} min={0}
        className="w-24 bg-gray-700 text-lg text-white placeholder-gray-500 px-3 py-2.5 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500 text-center"
      />
    </div>
  )
}

function RoundsRepsSection({
  durationMin, rounds, extraReps, onChange,
}: {
  durationMin?: number
  rounds: string
  extraReps: string
  onChange: (field: 'rounds' | 'extraReps', val: string) => void
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-gray-400">
        {durationMin ? `AMRAP ${durationMin} min` : 'AMRAP'} — giri completati
      </p>
      <div className="flex items-center gap-2">
        <input type="number" inputMode="numeric" value={rounds}
          onChange={e => onChange('rounds', e.target.value)}
          placeholder="giri" min={0}
          className="w-24 bg-gray-700 text-lg text-white placeholder-gray-500 px-3 py-2.5 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500 text-center"
        />
        <span className="text-gray-400">+</span>
        <input type="number" inputMode="numeric" value={extraReps}
          onChange={e => onChange('extraReps', e.target.value)}
          placeholder="reps" min={0}
          className="w-24 bg-gray-700 text-lg text-white placeholder-gray-500 px-3 py-2.5 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500 text-center"
        />
      </div>
    </div>
  )
}

function EmomSection({
  durationMin, minutesDone, onChange,
}: {
  durationMin?: number
  minutesDone: string
  onChange: (val: string) => void
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-gray-400">
        {durationMin ? `EMOM ${durationMin} min` : 'EMOM'} — minuti completati
      </p>
      <div className="flex items-center gap-2">
        <input type="number" inputMode="numeric" value={minutesDone}
          onChange={e => onChange(e.target.value)}
          placeholder="min" min={0} max={durationMin}
          className="w-24 bg-gray-700 text-lg text-white placeholder-gray-500 px-3 py-2.5 rounded-lg focus:outline-none focus:ring-1 focus:ring-orange-500 text-center"
        />
        {durationMin && <span className="text-gray-500 text-sm">/ {durationMin}</span>}
      </div>
    </div>
  )
}

// --- Helpers ---

// Sums "mm:ss" strings into a "mm:ss" total, ignoring blank/invalid entries.
function sumTimes(times: string[]): string {
  const total = times.reduce((acc, t) => {
    const [m, s] = t.split(':').map(v => parseInt(v) || 0)
    return acc + m * 60 + (s ?? 0)
  }, 0)
  return `${Math.floor(total / 60).toString().padStart(2, '0')}:${(total % 60).toString().padStart(2, '0')}`
}

// A synthetic section standing for the whole multi-part WOD, scored once.
function totalSection(sections: WodSection[]): WodSection {
  const seen = new Set<string>()
  const movements = sections.flatMap(s => s.movements).filter(m => {
    const key = m.name.toLowerCase().trim()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const durations = sections.map(s => s.duration_min)
  return {
    label: `Totale (${sections.map((s, i) => s.label ?? `Parte ${i + 1}`).join(' + ')})`,
    type: sections[0].type,
    score: sections[0].score,
    ...(durations.every(d => d) ? { duration_min: durations.reduce((a, b) => a! + b!, 0) } : {}),
    movements,
  }
}

function initSection(section: WodSection, profile: FitnessEntry[]): SectionState {
  const numSets = Math.max(...section.movements.map(m => m.sets ?? 1), 1)
  const base: SectionState = {
    type: section.type,
    mode: defaultScoreMode(section),
    movementSets: [],
    // Always initialized, so switching the score mode to 'time' has inputs ready.
    // Section-level rounds (e.g. "3 x 5' for time") get one time per round.
    times: Array(
      section.rounds && section.rounds > 1 ? section.rounds
      : section.type === 'for_time' ? numSets
      : 1
    ).fill(''),
    movementWeights: section.movements.map(m => m.weight_rx_kg?.toString() ?? ''),
    rounds: '',
    extraReps: '',
    maxReps: '',
    roundReps: [],
    minutesDone: '',
    rx: true,
    notes: '',
  }

  if (section.rounds && section.rounds > 1) {
    base.roundReps = Array(section.rounds).fill('')
  }

  if (section.type === 'strength') {
    base.movementSets = section.movements.map(m => {
      const n = section.rounds ?? m.sets ?? 3
      const suggested = m.weight_percent
        ? suggestWeight(m.name, m.weight_percent, profile)
        : m.weight_rx_kg?.toString() ?? ''
      return Array.from({ length: n }, () => ({ weight: suggested, reps: m.reps ?? '' }))
    })
  }

  return base
}

function suggestWeight(name: string, pct: number, profile: FitnessEntry[]): string {
  const entry = profile.find(p =>
    p.name.toLowerCase().includes(name.toLowerCase()) ||
    name.toLowerCase().includes(p.name.toLowerCase())
  )
  if (!entry) return ''
  const max = parseFloat(entry.value)
  if (isNaN(max)) return ''
  return (Math.round((max * pct) / 100 / 2.5) * 2.5).toString()
}

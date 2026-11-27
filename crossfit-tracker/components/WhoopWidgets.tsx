'use client'

import { useEffect, useState } from 'react'
import { WhoopWorkoutSummary, zoneLine } from '@/lib/whoop-summary'

type WorkoutsState = {
  loading: boolean
  error: string | null
  workouts: WhoopWorkoutSummary[]
  defaultId: string | null
}

// WHOOP sessions recorded on `date`. `reload` re-fetches, e.g. when WHOOP
// detected or scored the workout after the page was opened.
export function useWhoopWorkouts(date: string, enabled: boolean) {
  const [state, setState] = useState<WorkoutsState>({ loading: enabled, error: null, workouts: [], defaultId: null })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    fetch(`/api/whoop/workouts?date=${date}`)
      .then(async res => {
        const data = await res.json().catch(() => ({}))
        if (cancelled) return
        if (!res.ok || data.connected === false) {
          setState({ loading: false, error: data.error ?? `Errore ${res.status}`, workouts: [], defaultId: null })
        } else {
          setState({ loading: false, error: null, workouts: data.workouts ?? [], defaultId: data.default_id ?? null })
        }
      })
      .catch(() => {
        if (!cancelled) setState({ loading: false, error: 'Impossibile contattare WHOOP', workouts: [], defaultId: null })
      })
    return () => { cancelled = true }
  }, [date, enabled, reloadKey])

  function reload() {
    setState(prev => ({ ...prev, loading: true, error: null }))
    setReloadKey(k => k + 1)
  }

  return { ...state, reload }
}

function workoutLabel(w: WhoopWorkoutSummary) {
  const strain = w.score_state === 'SCORED' && w.strain != null ? ` · strain ${w.strain}` : ''
  const pending = w.score_state === 'PENDING_SCORE' ? ' · in elaborazione' : ''
  return `${w.sport_name} · ${w.local_start}–${w.local_end}${strain}${pending}`
}

// Choose which WHOOP session (if any) belongs to the WOD being logged.
export function WhoopWorkoutPicker({
  loading, error, workouts, value, onSelect, onReload,
}: {
  loading: boolean
  error: string | null
  workouts: WhoopWorkoutSummary[]
  value: string | null
  onSelect: (id: string | null) => void
  onReload: () => void
}) {
  const option = (selected: boolean) =>
    `w-full text-left px-3 py-2 rounded-lg text-xs transition-colors ${
      selected ? 'bg-orange-500 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
    }`

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-widest text-orange-400">Sessione WHOOP</p>
        <button type="button" onClick={onReload} disabled={loading} className="text-xs text-gray-500 hover:text-gray-300 disabled:opacity-50">
          {loading ? 'Caricamento…' : 'Aggiorna'}
        </button>
      </div>
      {error ? (
        <p className="text-xs text-red-400">{error}</p>
      ) : !loading && workouts.length === 0 ? (
        <p className="text-xs text-gray-500">
          Nessuna attività WHOOP registrata in questa data. Se l&apos;hai appena chiusa, attendi qualche minuto e premi Aggiorna.
        </p>
      ) : (
        <div className="space-y-1.5">
          {workouts.map(w => (
            <button key={w.id} type="button" onClick={() => onSelect(w.id)} className={option(value === w.id)}>
              {workoutLabel(w)}
            </button>
          ))}
          {workouts.length > 0 && (
            <button type="button" onClick={() => onSelect(null)} className={option(value === null)}>
              Nessuna di queste
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function WhoopSummaryLine({ whoop }: { whoop: WhoopWorkoutSummary }) {
  if (whoop.score_state !== 'SCORED') {
    return (
      <p className="text-xs text-gray-400">
        WHOOP · {whoop.sport_name} {whoop.local_start}–{whoop.local_end} · dati non ancora elaborati
      </p>
    )
  }
  const zones = zoneLine(whoop.zone_minutes, 3)
  const parts = [
    `${whoop.sport_name} ${whoop.local_start}–${whoop.local_end}`,
    whoop.strain != null ? `Strain ${whoop.strain}` : null,
    whoop.avg_hr != null ? `FC ${whoop.avg_hr}/${whoop.max_hr ?? '?'} bpm` : null,
    zones,
    whoop.kcal != null ? `${whoop.kcal} kcal` : null,
  ].filter(Boolean)
  return <p className="text-xs text-gray-400">WHOOP · {parts.join(' · ')}</p>
}

// On a saved result: attach a WHOOP session (or refresh one that was still being
// scored), which also regenerates the comment with heart rate and strain.
export function WhoopAttachPanel({
  workoutId, date, current, onAttached,
}: {
  workoutId: string
  date: string
  current: WhoopWorkoutSummary | null
  onAttached: (comment: string | null, whoop: WhoopWorkoutSummary) => void
}) {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<string | null | undefined>(current?.id)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = useWhoopWorkouts(date, open)
  const effective = selected === undefined ? list.defaultId : selected

  async function attach() {
    if (!effective) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/whoop/attach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workout_id: workoutId, whoop_workout_id: effective }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? `Errore ${res.status}`)
      onAttached(data.comment ?? null, data.whoop)
      setOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore sconosciuto')
    } finally {
      setSaving(false)
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="block text-xs text-orange-400 hover:text-orange-300 transition-colors">
        {current ? 'Aggiorna dati WHOOP' : 'Collega sessione WHOOP'}
      </button>
    )
  }

  return (
    <div className="bg-gray-800 rounded-xl p-3 space-y-3">
      <WhoopWorkoutPicker
        loading={list.loading}
        error={list.error}
        workouts={list.workouts}
        value={effective}
        onSelect={setSelected}
        onReload={list.reload}
      />
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="flex gap-3">
        <button
          type="button"
          onClick={attach}
          disabled={saving || !effective}
          className="flex-1 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-white font-semibold text-xs transition-colors"
        >
          {saving ? 'Analisi…' : 'Usa questa sessione'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-3 py-2 rounded-lg bg-gray-700 text-gray-400 hover:text-white text-xs">
          Annulla
        </button>
      </div>
    </div>
  )
}

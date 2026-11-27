// Compact, storable view of a WHOOP workout (results.whoop_data). Pure module:
// safe to import from both server and client code.

export type WhoopScoreState = 'SCORED' | 'PENDING_SCORE' | 'UNSCORABLE'

export type WhoopWorkoutSummary = {
  id: string
  sport_name: string
  start: string        // ISO, UTC
  end: string          // ISO, UTC
  local_date: string   // YYYY-MM-DD in the timezone the workout was recorded in
  local_start: string  // HH:MM, same timezone
  local_end: string
  duration_min: number
  score_state: WhoopScoreState
  strain?: number
  avg_hr?: number
  max_hr?: number
  kcal?: number
  zone_minutes?: number[] // index 0..5 = WHOOP zones 0..5
}

// Raw shape of GET /developer/v2/activity/workout records (fields we use).
export type WhoopWorkoutRecord = {
  id: string
  start: string
  end: string
  timezone_offset?: string
  sport_name?: string
  score_state: WhoopScoreState
  score?: {
    strain?: number
    average_heart_rate?: number
    max_heart_rate?: number
    kilojoule?: number
    zone_durations?: Record<string, number | undefined>
  }
}

const ZONE_KEYS = ['zone_zero_milli', 'zone_one_milli', 'zone_two_milli', 'zone_three_milli', 'zone_four_milli', 'zone_five_milli']

function offsetMinutes(offset: string | undefined): number {
  const m = offset?.match(/^([+-])(\d{2}):?(\d{2})$/)
  if (!m) return 0
  return (m[1] === '-' ? -1 : 1) * (parseInt(m[2]) * 60 + parseInt(m[3]))
}

// Wall-clock date/time where the workout happened, using WHOOP's recorded offset.
function localParts(iso: string, offset: string | undefined) {
  const shifted = new Date(new Date(iso).getTime() + offsetMinutes(offset) * 60_000).toISOString()
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) }
}

export function summarizeWorkout(w: WhoopWorkoutRecord): WhoopWorkoutSummary {
  const start = localParts(w.start, w.timezone_offset)
  const end = localParts(w.end, w.timezone_offset)
  const summary: WhoopWorkoutSummary = {
    id: w.id,
    sport_name: w.sport_name ?? 'Attività',
    start: w.start,
    end: w.end,
    local_date: start.date,
    local_start: start.time,
    local_end: end.time,
    duration_min: Math.round((new Date(w.end).getTime() - new Date(w.start).getTime()) / 60_000),
    score_state: w.score_state,
  }
  const s = w.score
  if (w.score_state === 'SCORED' && s) {
    if (s.strain != null) summary.strain = Math.round(s.strain * 10) / 10
    if (s.average_heart_rate != null) summary.avg_hr = s.average_heart_rate
    if (s.max_heart_rate != null) summary.max_hr = s.max_heart_rate
    if (s.kilojoule != null) summary.kcal = Math.round(s.kilojoule / 4.184)
    if (s.zone_durations) {
      summary.zone_minutes = ZONE_KEYS.map(k => Math.round((s.zone_durations![k] ?? 0) / 6_000) / 10)
    }
  }
  return summary
}

const LIKELY_CROSSFIT = /crossfit|functional|weightlifting|powerlifting|hiit|training/i

// Best guess for the session matching a logged WOD: a CrossFit-like sport if any,
// otherwise the most strenuous workout of the day.
export function pickDefaultWorkout(workouts: WhoopWorkoutSummary[]): WhoopWorkoutSummary | undefined {
  const likely = workouts.filter(w => LIKELY_CROSSFIT.test(w.sport_name))
  const pool = likely.length ? likely : workouts
  return [...pool].sort((a, b) => (b.strain ?? 0) - (a.strain ?? 0))[0]
}

export function zoneLine(zoneMinutes: number[] | undefined, minZone = 1): string | null {
  if (!zoneMinutes) return null
  const parts = zoneMinutes
    .map((min, z) => ({ z, min }))
    .filter(({ z, min }) => z >= minZone && min > 0)
    .map(({ z, min }) => `Z${z} ${Math.round(min)}'`)
  return parts.length ? parts.join(' · ') : null
}

// Italian text block for AI prompts (comment and result history).
export function formatWhoopForPrompt(w: WhoopWorkoutSummary, indent = ''): string {
  if (w.score_state !== 'SCORED') {
    return `${indent}WHOOP: sessione ${w.sport_name} ${w.local_start}–${w.local_end} non ancora elaborata (dati non disponibili).`
  }
  const lines = [
    `${indent}Attività WHOOP: ${w.sport_name}, ${w.local_start}–${w.local_end} (${w.duration_min} min, l'intera sessione registrata: può includere riscaldamento e altre parti, non solo il WOD)`,
  ]
  if (w.strain != null) lines.push(`${indent}Strain: ${w.strain} (scala WHOOP 0–21)`)
  if (w.avg_hr != null || w.max_hr != null) {
    lines.push(`${indent}FC media ${w.avg_hr ?? '?'} bpm, FC max ${w.max_hr ?? '?'} bpm`)
  }
  if (w.zone_minutes) {
    const zones = w.zone_minutes.map((min, z) => `Z${z} ${min}'`).join(', ')
    lines.push(`${indent}Minuti per zona FC (Z0 <50% FCmax, Z1 50–60%, Z2 60–70%, Z3 70–80%, Z4 80–90%, Z5 90–100%): ${zones}`)
  }
  if (w.kcal != null) lines.push(`${indent}Energia: ~${w.kcal} kcal`)
  return lines.join('\n')
}

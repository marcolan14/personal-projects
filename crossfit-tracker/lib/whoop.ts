import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase-admin'
import { addDaysISO } from '@/lib/dates'
import { summarizeWorkout, WhoopWorkoutRecord, WhoopWorkoutSummary } from '@/lib/whoop-summary'

const AUTH_URL = 'https://api.prod.whoop.com/oauth/oauth2/auth'
const TOKEN_URL = 'https://api.prod.whoop.com/oauth/oauth2/token'
const API_BASE = 'https://api.prod.whoop.com/developer/v2'

// Must match the scopes enabled on the WHOOP developer app.
// `offline` is what makes WHOOP issue a refresh token.
export const WHOOP_SCOPES = 'offline read:workout read:recovery read:cycles read:sleep'

// httpOnly cookie holding the OAuth `state`, checked in /api/whoop/callback.
export const WHOOP_STATE_COOKIE = 'whoop_oauth_state'

// Refresh a little before expiry so a request never goes out with a dying token.
const EXPIRY_MARGIN_MS = 60_000

export class WhoopNotConnectedError extends Error {
  constructor(message = 'WHOOP non collegato') {
    super(message)
  }
}

type Connection = {
  user_id: string
  access_token: string
  refresh_token: string
  expires_at: string
}

type TokenResponse = {
  access_token: string
  refresh_token?: string
  expires_in: number
  scope?: string
}

function credentials() {
  const clientId = process.env.WHOOP_CLIENT_ID
  const clientSecret = process.env.WHOOP_CLIENT_SECRET
  if (!clientId || !clientSecret) throw new Error('WHOOP_CLIENT_ID / WHOOP_CLIENT_SECRET non configurati')
  return { clientId, clientSecret }
}

export function whoopRedirectUri(origin: string) {
  return `${origin}/api/whoop/callback`
}

export function whoopAuthorizeUrl(origin: string, state: string) {
  const { clientId } = credentials()
  const url = new URL(AUTH_URL)
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('redirect_uri', whoopRedirectUri(origin))
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', WHOOP_SCOPES)
  url.searchParams.set('state', state)
  return url.toString()
}

async function requestToken(params: Record<string, string>): Promise<TokenResponse> {
  const { clientId, clientSecret } = credentials()
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, client_id: clientId, client_secret: clientSecret }),
    cache: 'no-store',
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`WHOOP token ${res.status}: ${body.slice(0, 200)}`)
  }
  return res.json()
}

function expiresAt(tokens: TokenResponse) {
  return new Date(Date.now() + tokens.expires_in * 1000).toISOString()
}

export async function connectWhoop(userId: string, code: string, origin: string) {
  const tokens = await requestToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: whoopRedirectUri(origin),
  })
  if (!tokens.refresh_token) {
    throw new Error("WHOOP non ha restituito un refresh token: verifica che lo scope 'offline' sia abilitato")
  }
  const admin = createSupabaseAdminClient()
  const { error } = await admin.from('whoop_connections').upsert({
    user_id: userId,
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_at: expiresAt(tokens),
    scope: tokens.scope ?? null,
    updated_at: new Date().toISOString(),
  })
  if (error) throw new Error(error.message)
}

async function loadConnection(userId: string): Promise<Connection | null> {
  const admin = createSupabaseAdminClient()
  const { data } = await admin
    .from('whoop_connections')
    .select('user_id, access_token, refresh_token, expires_at')
    .eq('user_id', userId)
    .maybeSingle()
  return data
}

export async function isWhoopConnected(userId: string): Promise<boolean> {
  try {
    return !!(await loadConnection(userId))
  } catch {
    return false
  }
}

// WHOOP rotates refresh tokens: each refresh invalidates the previous one. If two
// requests refresh at once, one loses; it then picks up the token the winner saved.
async function refreshConnection(conn: Connection): Promise<string> {
  let tokens: TokenResponse
  try {
    tokens = await requestToken({
      grant_type: 'refresh_token',
      refresh_token: conn.refresh_token,
      scope: 'offline',
    })
  } catch (err) {
    const latest = await loadConnection(conn.user_id)
    if (latest && latest.refresh_token !== conn.refresh_token) return latest.access_token
    console.error('[whoop] token refresh failed:', err)
    throw new WhoopNotConnectedError('Collegamento WHOOP scaduto: ricollega WHOOP dal profilo')
  }

  const admin = createSupabaseAdminClient()
  await admin.from('whoop_connections')
    .update({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token ?? conn.refresh_token,
      expires_at: expiresAt(tokens),
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', conn.user_id)
    .eq('refresh_token', conn.refresh_token)
  return tokens.access_token
}

async function accessToken(userId: string): Promise<string> {
  const conn = await loadConnection(userId)
  if (!conn) throw new WhoopNotConnectedError()
  if (new Date(conn.expires_at).getTime() - EXPIRY_MARGIN_MS > Date.now()) return conn.access_token
  return refreshConnection(conn)
}

async function whoopGet<T>(userId: string, path: string, params?: Record<string, string>): Promise<T> {
  const url = new URL(API_BASE + path)
  for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, v)
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${await accessToken(userId)}` },
    cache: 'no-store',
  })
  if (res.status === 401) throw new WhoopNotConnectedError('Collegamento WHOOP non valido: ricollega WHOOP dal profilo')
  if (!res.ok) throw new Error(`WHOOP API ${res.status} su ${path}`)
  return res.json()
}

// Workouts whose local start date (in the timezone WHOOP recorded) is `date`.
// The query window is widened by a day on each side to cover any UTC offset.
export async function listWhoopWorkouts(userId: string, date: string): Promise<WhoopWorkoutSummary[]> {
  const data = await whoopGet<{ records: WhoopWorkoutRecord[] }>(userId, '/activity/workout', {
    start: `${addDaysISO(date, -1)}T00:00:00.000Z`,
    end: `${addDaysISO(date, 2)}T00:00:00.000Z`,
    limit: '25',
  })
  return data.records
    .map(summarizeWorkout)
    .filter(w => w.local_date === date)
    .sort((a, b) => a.start.localeCompare(b.start))
}

export async function getWhoopWorkout(userId: string, workoutId: string): Promise<WhoopWorkoutSummary> {
  if (!/^[0-9a-f-]{36}$/i.test(workoutId)) throw new Error('ID allenamento WHOOP non valido')
  return summarizeWorkout(await whoopGet<WhoopWorkoutRecord>(userId, `/activity/workout/${workoutId}`))
}

// Revokes the app's access on WHOOP's side (best effort), then forgets the tokens.
export async function disconnectWhoop(userId: string) {
  try {
    const token = await accessToken(userId)
    await fetch(`${API_BASE}/user/access`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })
  } catch (err) {
    console.error('[whoop] revoke failed (tokens removed anyway):', err)
  }
  const admin = createSupabaseAdminClient()
  const { error } = await admin.from('whoop_connections').delete().eq('user_id', userId)
  if (error) throw new Error(error.message)
}

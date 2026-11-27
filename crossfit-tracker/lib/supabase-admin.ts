import 'server-only'
import { createClient } from '@supabase/supabase-js'

// Bypasses RLS: only for server-side access to tables with no client policies
// (e.g. whoop_connections). Never expose this client or its key to the browser.
export function createSupabaseAdminClient() {
  const secretKey = process.env.SUPABASE_SECRET_KEY
  if (!secretKey) throw new Error('SUPABASE_SECRET_KEY non configurata')
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

const STATUS_MESSAGES: Record<string, { text: string; ok: boolean }> = {
  connected: { text: 'WHOOP collegato correttamente.', ok: true },
  denied: { text: 'Autorizzazione WHOOP annullata.', ok: false },
  error: { text: 'Collegamento a WHOOP non riuscito. Riprova.', ok: false },
}

export default function WhoopConnectCard({ connected, status }: { connected: boolean; status?: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const message = status ? STATUS_MESSAGES[status] : undefined

  async function handleDisconnect() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/whoop/disconnect', { method: 'POST' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error ?? `Errore ${res.status}`)
      }
      router.replace('/profile')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore sconosciuto')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bg-gray-900 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="font-semibold text-white">WHOOP</p>
        <span className={`text-xs ${connected ? 'text-green-400' : 'text-gray-500'}`}>
          {connected ? 'Collegato' : 'Non collegato'}
        </span>
      </div>
      <p className="text-sm text-gray-500">
        {connected
          ? 'Strain, frequenza cardiaca e zone delle tue sessioni vengono usati nel commento ai risultati.'
          : 'Collega WHOOP per confrontare i tuoi risultati con strain, frequenza cardiaca e zone cardiache.'}
      </p>
      {message && <p className={`text-xs ${message.ok ? 'text-green-400' : 'text-red-400'}`}>{message.text}</p>}
      {error && <p className="text-xs text-red-400">{error}</p>}
      {connected ? (
        <button
          onClick={handleDisconnect}
          disabled={busy}
          className="text-xs text-gray-500 hover:text-gray-300 disabled:opacity-50 transition-colors"
        >
          {busy ? 'Scollegamento…' : 'Scollega WHOOP'}
        </button>
      ) : (
        // Plain link: the OAuth flow is a full-page redirect to WHOOP and back.
        <a
          href="/api/whoop/connect"
          className="inline-block bg-orange-500 hover:bg-orange-400 transition-colors text-white text-sm font-semibold px-4 py-2 rounded-lg"
        >
          Collega WHOOP
        </a>
      )}
    </div>
  )
}

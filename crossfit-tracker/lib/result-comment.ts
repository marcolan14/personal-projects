import Anthropic from '@anthropic-ai/sdk'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { buildResultHistoryText } from '@/lib/result-history'
import { WodMeta } from '@/lib/types'
import { WhoopWorkoutSummary, formatWhoopForPrompt } from '@/lib/whoop-summary'

type SupabaseServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>

const COMMENT_TOOL: Anthropic.Tool = {
  name: 'submit_comment',
  description: 'Registra un breve commento sul risultato ottenuto rispetto a quello atteso.',
  input_schema: {
    type: 'object',
    properties: {
      comment: {
        type: 'string',
        description: 'Commento breve (2-5 frasi) in italiano su come il risultato effettivo si confronta con quello atteso: se lo ha superato, raggiunto o non raggiunto, e perché o cosa migliorare la prossima volta. Se ci sono dati WHOOP, includi una valutazione dello sforzo (intensità, zone cardiache) in relazione al risultato.',
      },
    },
    required: ['comment'],
  },
}

const COMMENT_PROMPT = (wodText: string, expected: string, resultJson: string, historyText: string, whoopText: string | null) => `WOD:
${wodText}

Risultato atteso (stimato prima di svolgere il WOD, basato sul profilo dell'utente):
${expected}

Risultato effettivo registrato dall'utente (JSON):
${resultJson}
${whoopText ? `
Dati del sensore WHOOP per questa sessione:
${whoopText}
` : ''}
Storico dei risultati precedenti dell'utente (più recenti prima), utile per notare tendenze o miglioramenti:
${historyText}

Confronta il risultato effettivo con quello atteso, ed eventualmente con lo storico, e chiama il tool "submit_comment" con un breve commento.${whoopText ? `
Usa i dati WHOOP per collegare il risultato allo sforzo reale: es. risultato sotto le attese con molto tempo in Z4–Z5 indica un limite fisico o un pacing troppo aggressivo all'inizio; risultato buono con strain moderato indica margine per spingere di più; confronta con lo strain di sessioni simili nello storico se presente. Tieni conto che la sessione WHOOP può includere riscaldamento e altre parti della lezione.` : ''}`

// Comment on a logged result vs. the AI's expected result. Returns null when it
// can't be generated (no expectation to compare with, or the AI call fails).
export async function generateResultComment({
  supabase, userId, wodText, wodMeta, expected, result, whoop, excludeWorkoutId,
}: {
  supabase: SupabaseServerClient
  userId: string
  wodText: string
  wodMeta: WodMeta | null
  expected: string | null | undefined
  result: unknown
  whoop?: WhoopWorkoutSummary | null
  excludeWorkoutId?: string
}): Promise<string | null> {
  if (!expected || !wodText) return null
  try {
    const historyText = await buildResultHistoryText(supabase, userId, wodMeta, { excludeWorkoutId })
    const whoopText = whoop?.score_state === 'SCORED' ? formatWhoopForPrompt(whoop) : null
    const client = new Anthropic()
    const message = await client.messages.create({
      model: 'claude-sonnet-5',
      max_tokens: 640,
      tools: [COMMENT_TOOL],
      tool_choice: { type: 'tool', name: COMMENT_TOOL.name },
      messages: [{
        role: 'user',
        content: COMMENT_PROMPT(wodText, expected, JSON.stringify(result), historyText, whoopText),
      }],
    })
    const toolUse = message.content.find(block => block.type === 'tool_use')
    const input = toolUse?.input as { comment?: string } | undefined
    return input?.comment ?? null
  } catch (err) {
    console.error('[result-comment] comment generation failed:', err)
    return null
  }
}

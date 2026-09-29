import Anthropic from '@anthropic-ai/sdk'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { WodMeta } from '@/lib/types'
import { WOD_SECTIONS_SCHEMA } from '@/lib/wod-schema'
import { todayISO } from '@/lib/dates'
import { NextRequest } from 'next/server'

type ImageInput = {
  imageBase64: string
  mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'
}

const EXTRACT_TOOL: Anthropic.Tool = {
  name: 'submit_wod',
  description: 'Registra il testo formattato del WOD e la sua struttura.',
  input_schema: {
    type: 'object',
    properties: {
      raw_text: { type: 'string', description: 'Testo completo del WOD formattato e leggibile.' },
      sections: WOD_SECTIONS_SCHEMA,
    },
    required: ['raw_text', 'sections'],
  },
}

const PROMPT = `Analizza queste immagini del WOD CrossFit e registra il testo e la struttura chiamando il tool "submit_wod". Converti sempre i pesi in kg. Includi solo i campi presenti nel WOD. Se il WOD ha più parti usa più elementi in sections.`

const isoDateRe = /^\d{4}-\d{2}-\d{2}$/

export async function POST(request: NextRequest) {
  try {
    const { images, date }: { images: ImageInput[]; date?: string } = await request.json()

    if (!images?.length) {
      return Response.json({ error: 'Nessuna immagine ricevuta' }, { status: 400 })
    }

    const supabase = await createSupabaseServerClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return Response.json({ error: 'Non autenticato' }, { status: 401 })
    }

    const client = new Anthropic()

    const imageBlocks: Anthropic.ImageBlockParam[] = images.map(({ imageBase64, mediaType }) => ({
      type: 'image',
      source: { type: 'base64', media_type: mediaType, data: imageBase64 },
    }))

    const message = await client.messages.create({
      model: 'claude-haiku-4-5',
      max_tokens: 2048,
      tools: [EXTRACT_TOOL],
      tool_choice: { type: 'tool', name: EXTRACT_TOOL.name },
      messages: [{ role: 'user', content: [...imageBlocks, { type: 'text', text: PROMPT }] }],
    })

    const toolUse = message.content.find(block => block.type === 'tool_use')
    const input = toolUse?.input as { raw_text?: string; sections?: WodMeta['sections'] } | undefined

    if (!input?.raw_text || !input?.sections) {
      console.error('[extract-wod] unexpected response:', message.content)
      return Response.json({ error: 'Errore nel parsing della risposta AI' }, { status: 500 })
    }

    const rawText = input.raw_text
    const wodMeta: WodMeta = { sections: input.sections }

    const today = todayISO()
    const targetDate = date && isoDateRe.test(date) && date <= today ? date : today

    const { data: workout, error: dbError } = await supabase
      .from('workouts')
      .upsert(
        { date: targetDate, raw_text: rawText, wod_meta: wodMeta },
        { onConflict: 'date' }
      )
      .select('id')
      .single()

    if (dbError) {
      return Response.json({ error: dbError.message }, { status: 500 })
    }

    return Response.json({ rawText, wodMeta, workoutId: workout.id })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Errore interno del server'
    console.error('[extract-wod]', err)
    return Response.json({ error: message }, { status: 500 })
  }
}

import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { aiCostGate } from '@/lib/ai-protection/costGate'
import { isAiSpendEnabled } from '@/lib/ai/aiSpendGuard'
import { canUseCompactWriter } from '@/lib/ai/chimmyCostPolicy'
import { specialist } from '@/lib/ai/chimmySpecialist'
import { providerTokens } from '@/lib/telemetry/providerTokens'
import { recordLlmCall } from '@/lib/telemetry/llm-usage'
import { artPrompt, makeEmblem } from '@/lib/ai/chimmyArt'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const fail = (status: number) => new Response(null, { status, headers })
const jobs = {
  summary: 'Summarize these pasted chat notes in two short bullets. Omit personal details.',
  announcement: 'Write a short league announcement based only on these notes. Do not claim anything was sent.',
  draft: 'Explain the supplied draft board or pick in two sentences. Do not recommend a new pick or invent statistics.',
  health: 'Explain the given league health reading and suggest one small next step. Do not compute a new score.',
}

async function input(req: Request) {
  if (!req.body || Number(req.headers.get('content-length')) > 12000) return null
  const reader = req.body.getReader()
  const parts: Buffer[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) return JSON.parse(Buffer.concat(parts).toString())
    length += value.length
    if (length > 12000) { await reader.cancel(); return null }
    parts.push(Buffer.from(value))
  }
}

/** Only advertise optional generation when it can be used. Never expose a credential. */
export async function GET() {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string } } | null
  if (!session?.user?.id) return fail(401)
  const cap = Number(process.env.CHIMMY_HF_IMAGES_PER_DAY ?? 25)
  const artwork = isAiSpendEnabled() && process.env.CHIMMY_ECONOMY !== 'off' &&
    !!process.env.HF_TOKEN?.trim() && Number.isSafeInteger(cap) && cap > 0
  return Response.json({ artwork }, { headers })
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return fail(401)
  if (req.headers.get('x-chimmy-tool') !== 'assist' || req.headers.get('sec-fetch-site') === 'cross-site') return fail(403)
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return fail(415)
  const body = await input(req).catch(() => null)
  const task = body?.task
  if (!isAiSpendEnabled() || process.env.CHIMMY_ECONOMY === 'off') return fail(503)
  if (task === 'art') {
    const prompt = artPrompt(body.animal, body.color)
    if (!prompt) return fail(400)
    if (!process.env.HF_TOKEN?.trim()) return fail(503)
    const blocked = await aiCostGate(req, 'chimmy_art', userId)
    if (blocked) return blocked
    const bytes = await makeEmblem(prompt, userId, req.signal)
    if (!bytes) return fail(503)
    return new Response(new Uint8Array(bytes), { headers: { ...headers, 'Content-Type': bytes[0] === 255 ? 'image/jpeg' : 'image/png' } })
  }
  if (task !== 'extract' && task !== 'draft' && task !== 'summary' && task !== 'announcement' && task !== 'health') return fail(400)
  const text: string = typeof body.text === 'string' ? body.text.trim() : ''
  if (text.length > 1800 || !canUseCompactWriter(text)) return fail(400)
  const blocked = await aiCostGate(req, task === 'draft' ? 'draft_ai' :
    task === 'announcement' || task === 'health' ? 'commish_note' : 'chimmy_tools', userId)
  if (blocked) return blocked

  if (task === 'extract') {
    const data = await specialist('extract', { text }, req.signal)
    if (!Array.isArray(data?.entities)) return fail(503)
    const entities = data.entities.filter(item => item.text && text.includes(item.text) &&
      ['sports team', 'player', 'league name', 'draft pick'].includes(item.label)).slice(0, 24)
    return Response.json({ entities }, { headers })
  }

  const instruction = jobs[task as keyof typeof jobs]
  const prompt = instruction + (body.language === 'es' ? ' Reply in Spanish.' : ' Reply in English.')
  const start = Date.now()
  const response = await specialist('write', { text: prompt + '\nNotes:\n' + text }, req.signal)
  const answer = response?.text?.trim()
  const providedNumbers = new Set<string>(text.match(/\d+(?:[.,]\d+)?/g) || [])
  const ok = !!answer && answer.length <= 1200 && !/@|https?:|<think/i.test(answer) &&
    (answer.match(/\d+(?:[.,]\d+)?/g) || []).every(number => providedNumbers.has(number))
  recordLlmCall({ feature: 'chimmy_' + task, provider: 'railway', model: 'Qwen3.5-4B',
    userId, usage: providerTokens(response?.usage), durationMs: Date.now() - start, ok })
  return ok ? Response.json({ text: answer }, { headers }) : fail(503)
}

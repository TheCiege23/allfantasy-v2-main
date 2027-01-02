import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { aiCostGate } from '@/lib/ai-protection/costGate'

export const runtime = 'nodejs'
const origin = 'http://chimmy-inference.railway.internal:8080'
const noStore = { 'Cache-Control': 'private, no-store' }
const fail = (status: number) => new Response(null, { status, headers: noStore })

// Enforce the same cap for a streamed request with no Content-Length.
async function readLimited(req: Request, limit: number) {
  if (Number(req.headers.get('content-length')) > limit) return null
  const reader = req.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const parts: Buffer[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(parts, size)
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return null
    }
    parts.push(Buffer.from(value))
  }
}

function validText(action: string, data: Buffer) {
  const { text, rules } = JSON.parse(data.toString())
  if (typeof text !== 'string' || !text.trim() || text.length > (action === 'speak' ? 300 : 600)) return false
  return action === 'speak' || (Array.isArray(rules) && rules.length > 0 && rules.length <= 20 &&
    rules.every(rule => typeof rule === 'string' && rule.trim() && rule.length <= 600))
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string } } | null
  if (!session?.user?.id) return fail(401)
  const action = req.headers.get('x-chimmy-tool')
  if (req.headers.get('sec-fetch-site') === 'cross-site') return fail(403)
  if (action !== 'search' && action !== 'speak' && action !== 'transcribe' && action !== 'ocr') return fail(400)
  const type = req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
  const media = action === 'ocr' || action === 'transcribe'
  if (action === 'ocr' && !/^image\/(png|jpeg|webp)$/.test(type)) return fail(415)
  if (action === 'transcribe' && !/^(audio\/(webm|wav|x-wav|mp3|mpeg|ogg|mp4|x-m4a|aac|flac)|video\/(webm|mp4))$/.test(type)) return fail(415)
  if (!media && type !== 'application/json') return fail(415)

  let bytes
  try {
    bytes = await readLimited(req, media ? 5 * 1024 * 1024 : 65536)
    if (!bytes) return fail(413)
    if (!bytes.length || (!media && !validText(action, bytes))) return fail(400)
  } catch {
    return fail(400)
  }

  const voice = action === 'speak' || action === 'transcribe'
  const denied = await aiCostGate(req, voice ? 'chimmy_voice' : 'chimmy_tools', session.user.id)
  if (denied) return denied

  // No cookies, league IDs, URLs, chat history or credentials cross this boundary.
  try {
    if (action === 'search') {
      const { text, rules, custom } = JSON.parse(bytes.toString())
      if (custom === true && rules.length > 3) {
        const { specialist, rankedRules } = await import('@/lib/ai/chimmySpecialist')
        const ranking = await specialist('rank', { text, rules }, req.signal)
        const ranked = rankedRules(rules, ranking?.indices)
        if (ranked) return Response.json({ text: ranked }, { headers: noStore })
        // Slow or unavailable reranker. Keep the MiniLM path.
      }
    }
    const res = await fetch(origin + '/' + action, {
      method: 'POST', body: new Uint8Array(bytes), cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': type, 'X-Chimmy-Internal': '1' },
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(80000)]),
    })
    if (!res.ok) return fail([400, 413, 422, 504].includes(res.status) ? res.status : 503)
    return new Response(res.body, {
      headers: { ...noStore, 'Content-Type': action === 'speak' ? 'audio/wav' : 'application/json' },
    })
  } catch {
    return fail(503)
  }
}

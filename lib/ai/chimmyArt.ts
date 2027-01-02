import 'server-only'
import { isAiSpendEnabled } from './aiSpendGuard'
import { reserveHostedCall } from './hostedModelBudget'
import { recordLlmCall } from '@/lib/telemetry/llm-usage'

const root = 'https://router.huggingface.co/fal-ai'
const animals = ['wolf', 'falcon', 'bear', 'tiger', 'dragon', 'shark']
const colors = ['teal and navy', 'gold and black', 'red and white', 'purple and silver']

export function artPrompt(animal: number, color: number) {
  if (!Number.isInteger(animal) || !Number.isInteger(color) || !animals[animal] || !colors[color]) return null
  return `An original bold flat vector sports emblem, a ${animals[animal]} mascot in a shield, centered, ${colors[color]}, clean background, high contrast, no words, no letters, no brands, no people`
}

/** Only an enum-based prompt leaves the app. Never send a user name, team name, photo or arbitrary URL. */
export async function makeEmblem(prompt: string, userId: string, requestSignal: AbortSignal) {
  if (!isAiSpendEnabled() || requestSignal.aborted) return null
  const key = await reserveHostedCall('image')
  if (!key) return null
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(45000)])
  const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
  const started = Date.now()
  let ok = false
  async function call(path: string, body?: string) {
    const res = await fetch(root + path, { method: body ? 'POST' : 'GET', headers, body, signal, redirect: 'error', cache: 'no-store' })
    if (!res.ok) throw new Error('Generation failed')
    return res.json()
  }
  try {
    let result = await call('/fal-ai/flux/schnell', JSON.stringify({
      prompt, image_size: 'square', num_images: 1, num_inference_steps: 4,
      enable_safety_checker: true, output_format: 'png', sync_mode: true,
    }))
    if (result.request_id) {
      const pathname = new URL(result.response_url).pathname
      if (!/^\/fal-ai\/flux(?:\/schnell)?\/requests\/[a-zA-Z0-9_-]+$/.test(pathname)) return null
      while (result.status !== 'COMPLETED') {
        if (signal.aborted || ['FAILED', 'CANCELLED'].includes(result.status)) return null
        await new Promise(resolve => setTimeout(resolve, 1000))
        result = await call(pathname + '/status')
      }
      result = await call(pathname)
    }
    const url = result.images?.[0]?.url
    if (result.has_nsfw_concepts?.[0] || typeof url !== 'string') return null
    let bytes: Buffer
    if (/^data:image\/(?:png|jpeg);base64,/.test(url) && url.length < 6500000) {
      bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
    } else {
      // Some versions return a temporary CDN link even with sync_mode.
      const remote = new URL(url)
      if (remote.protocol !== 'https:' || remote.port || remote.username || remote.password ||
          !/(^|\.)fal\.media$/.test(remote.hostname)) return null
      const file = await fetch(remote, { redirect: 'error', cache: 'no-store', signal })
      const length = Number(file.headers.get('content-length'))
      if (!file.ok || !length || length > 5000000) return null
      bytes = Buffer.from(await file.arrayBuffer())
    }
    if (bytes.length > 5000000 || !/^(89504e470d0a1a0a|ffd8ff)/.test(bytes.subarray(0, 8).toString('hex'))) return null
    ok = true
    return bytes
  } catch { return null }
  finally {
    recordLlmCall({ userId, provider: 'huggingface', model: 'FLUX.1-schnell', feature: 'chimmy_emblem', ok, durationMs: Date.now() - started })
  }
}

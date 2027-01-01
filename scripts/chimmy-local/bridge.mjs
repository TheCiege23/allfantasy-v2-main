// Optional browser access to the AllFantasy Local service on this computer.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const local = 'http://127.0.0.1:18147'
const actions = new Set(['/health', '/search', '/speak', '/transcribe', '/ocr'])
const origins = new Set(['https://www.allfantasy.ai', 'https://allfantasy.ai'])

function allowed(origin) {
  if (origins.has(origin)) return true
  try {
    const url = new URL(origin)
    return url.origin === origin && url.protocol === 'http:' &&
      ['127.0.0.1', 'localhost'].includes(url.hostname)
  } catch { return false }
}

export function createBridge(code, request = fetch) {
  return createServer(async (req, res) => {
    const { origin, host } = req.headers
    const fail = (status, error) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error }))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (host !== '127.0.0.1:' + req.socket.localPort || !allowed(origin)) return fail(403, 'Origin refused')
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Origin', origin)
    if (!actions.has(req.url)) return fail(404, 'Unknown tool')
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Headers': 'authorization, content-type',
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Private-Network': 'true',
      })
      return res.end()
    }
    if (req.method !== 'POST') return fail(405, 'POST required')
    if (req.headers.authorization !== 'Bearer ' + code) return fail(401, 'Pair again with the current code.')
    try {
      const chunks = []
      let size = 0
      const limit = ['/search','/speak'].includes(req.url) ? 80000 : 12 * 1024 * 1024
      for await (const chunk of req) {
        size += chunk.length
        if (size > limit) return fail(413, 'Input too large.')
        chunks.push(chunk)
      }
      const health = req.url === '/health'
      const upstream = await request(local + req.url, {
        method: health ? 'GET' : 'POST',
        headers: { 'X-AF-Local': '1' },
        body: health ? undefined : Buffer.concat(chunks),
        redirect: 'error',
        signal: AbortSignal.timeout(725000),
      })
      if (!upstream.ok) {
        const messages = {409:'Another local tool is busy.',503:'Wait until more RAM is available.',413:'Input too large.'}
        return fail(upstream.status, messages[upstream.status] || 'Could not process this input. Check your local tools.')
      }
      if (health) {
        const {service} = await upstream.json()
        if (service !== 'AllFantasyLocal') return fail(502, 'Local service not found.')
        res.writeHead(200, {'Content-Type':'application/json'})
        return res.end(JSON.stringify({service}))
      }
      const data = Buffer.from(await upstream.arrayBuffer())
      res.writeHead(200, {'Content-Type':req.url === '/speak' ? 'audio/wav' : 'application/json'})
      res.end(data)
    } catch { fail(503, 'Start AllFantasy Local on this PC.') }
  })
}

async function start() {
  const online = async () => {
    try {
      const r = await fetch(local + '/health', {signal:AbortSignal.timeout(5000),redirect:'error'})
      return (await r.json()).service === 'AllFantasyLocal'
    } catch { return false }
  }
  const cache = join(process.env.LOCALAPPDATA || '', 'AllFantasyLocal', 'runtime-v1', 'server.mjs')
  const app = existsSync(cache) ? cache : 'G:/AI/AllFantasyLocal/server.mjs'
  const owned = await online() ? null : await import(pathToFileURL(resolve(app)).href)
  if (!await online()) throw Error('Start AllFantasy-Local.cmd and retry.')
  const code = randomBytes(16).toString('hex')
  const bridge = createBridge(code)
  bridge.on('error', () => {
    console.error('Check the existing pairing window. Port 18148 is in use.')
    owned?.server.close()
    process.exitCode = 1
  })
  bridge.listen(18148,'127.0.0.1', () => {
    console.log('In private Chimmy chat, choose Local tools and enter this code on this PC only.')
    console.log('\n' + code + '\n')
    console.log('Keep this window open. Press Ctrl+C to disconnect.')
  })
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await start()

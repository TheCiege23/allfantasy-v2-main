import { createServer } from 'node:http'
import { fork } from 'node:child_process'

let active = 0
const mediaLimit = 5 * 1024 * 1024
const routes = ['/search', '/speak', '/ocr', '/transcribe']

function decode(op, bytes) {
  if (op === 'transcribe') return bytes
  if (op === 'ocr') {
    const magic = bytes.subarray(0, 12).toString('hex')
    return /^(89504e470d0a1a0a|ffd8ff|52494646.{8}57454250)/.test(magic) ? bytes : null
  }
  const { text, rules } = JSON.parse(bytes.toString())
  if (typeof text !== 'string' || !text.trim() || text.length > (op === 'speak' ? 300 : 600)) return null
  if (op === 'speak') return { text }
  if (!Array.isArray(rules) || !rules.length || rules.length > 20 ||
      rules.some(rule => typeof rule !== 'string' || !rule.trim() || rule.length > 600)) return null
  return { text, rules }
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  const end = (status, body = '') => {
    if (res.destroyed || res.writableEnded) return
    res.writeHead(status)
    res.end(body)
  }
  if (req.method === 'GET' && req.url === '/health') return end(200, 'ok')
  if (req.method !== 'POST' || req.headers.origin || req.headers['x-chimmy-internal'] !== '1') return end(403)
  if (!routes.includes(req.url)) return end(404)
  const op = req.url.slice(1)
  const limit = op === 'transcribe' || op === 'ocr' ? mediaLimit : 65536
  const length = Number(req.headers['content-length'])
  if (!Number.isInteger(length) || length < 1 || length > limit) return end(413)
  if (active >= 2) return end(503)
  active++
  let launched = false
  try {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    if (res.destroyed) return
    const data = decode(op, Buffer.concat(chunks))
    if (!data) return end(400)
    const child = fork('./worker.mjs', [], {
      windowsHide: true, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    launched = true
    const timer = setTimeout(() => {
      end(504)
      child.kill('SIGKILL')
    }, 75000)
    res.once('close', () => child.kill('SIGKILL'))
    child.on('error', () => end(503))
    child.once('close', () => {
      active--
      clearTimeout(timer)
      end(503)
    })
    child.once('message', ({ result, error }) => {
      if (res.destroyed || res.writableEnded) return
      if (error) return end(503)
      if (result.invalid) return end(422)
      res.setHeader('Content-Type', op === 'speak' ? 'audio/wav' : 'application/json')
      end(200, op === 'speak' ? result : JSON.stringify(result))
    })
    child.send({ op, data })
  } catch {
    end(400)
  } finally {
    if (!launched) active--
  }
})
server.requestTimeout = 15000
server.listen(8080, '::', () => console.log('Chimmy tools ready'))

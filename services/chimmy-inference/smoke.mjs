import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import sharp from 'sharp'

const server = spawn(process.execPath, ['server.mjs'], { windowsHide: true, stdio: 'inherit' })
const base = 'http://127.0.0.1:8080'
const post = (op, body) => fetch(base + '/' + op, {
  method: 'POST', headers: { 'x-chimmy-internal': '1' },
  body: Buffer.isBuffer(body) ? body : JSON.stringify(body), signal: AbortSignal.timeout(85000),
})
async function call(op, body) {
  const res = await post(op, body)
  assert.equal(res.status, 200, op + ' status ' + res.status)
  console.log('Passed ' + op)
  return op === 'speak' ? Buffer.from(await res.arrayBuffer()) : res.json()
}
try {
  for (let i = 0; i < 30; i++) {
    await wait(250)
    assert.equal(server.exitCode, null)
    if (await fetch(base + '/health').then(r => r.ok).catch(() => false)) break
  }
  assert.equal((await fetch(base + '/search', { method: 'POST' })).status, 403)
  assert.equal((await post('ocr', Buffer.from('not an image'))).status, 400)
  assert.equal((await post('speak', { text: 'a'.repeat(301) })).status, 400)
  const rank = await call('search', { text: 'When do waivers clear?', rules: ['Draft order is random', 'Waivers clear each Wednesday'] })
  assert.match(rank.text, /^Waivers/)
  const png = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="540" height="150"><rect width="100%" height="100%" fill="white"/><text x="28" y="65" font-size="38" font-family="sans-serif">TEAM ROSTER</text><text x="28" y="123" font-size="34" font-family="sans-serif">Week 12</text></svg>')).png().toBuffer()
  assert.match((await call('ocr', png)).text, /roster/i)
  const wav = await call('speak', { text: 'Please check your starting lineup before the game.' })
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.match((await call('transcribe', wav)).text, /game|line.?up/i)
  console.log('All four model checks passed')
} finally {
  server.kill()
}

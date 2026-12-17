// Preloaded only in the disposable migration harness. No live mail or disk outbox.
const assert = require('node:assert/strict')
const target = new URL(process.env.PIRATE_LOCAL_TEST_DATABASE_URL)
assert.equal(target.host, '127.0.0.1:57942')
assert.equal(target.username, 'pirateqa')
assert.match(target.pathname, /^\/pirate_pilot(?:_\d+)?$/)
assert(process.env.DATABASE_URL === target.href && process.env.DIRECT_URL === target.href)
assert(process.env.RESEND_API_KEY === 're_local_synthetic_only' && process.send)
const originalFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input.url ?? input)
  if (url.origin === 'http://127.0.0.1:39287') return originalFetch(input, init)
  if (url.href !== 'https://api.resend.com/emails') throw new Error('External fetch disabled during rehearsal')
  const req = new Request(input, init)
  assert.equal(req.method, 'POST')
  const mail = await req.json()
  const recipients = [mail.to].flat()
  assert(recipients.length === 1 && /^pilot[a-z0-9]+@example\.invalid$/.test(recipients[0]))
  if (mail.subject === 'Verify your AllFantasy.ai email') {
    const href = mail.html.match(/href=["']([^"']*\/verify\/email\?[^"']+)/i)?.[1]
    assert(href)
    const link = new URL(href.replaceAll('&amp;', '&'))
    assert(link.pathname === '/verify/email' && link.searchParams.has('token'))
    process.send({ testVerificationPath: link.pathname + link.search, to: recipients[0] })
  }
  return Response.json({ id: 'qa-local' })
}

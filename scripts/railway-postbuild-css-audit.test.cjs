'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { format } = require('node:util')
const { audit } = require('./railway-postbuild-css-audit.cjs')
const { TAILWIND_MARKER, MIN_TAILWIND_BYTES } = require('./lib/layout-css-gate.cjs')

const sheet = TAILWIND_MARKER.padEnd(MIN_TAILWIND_BYTES, ' ')

function fixture(t, layout) {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'af-css-audit-'))
  t.after(() => fs.rmSync(dist, { recursive: true, force: true }))
  function write(name, contents) {
    const file = path.join(dist, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents)
  }
  const lines = []
  write('app-build-manifest.json', JSON.stringify({ pages: { '/layout': layout, '/page': [] } }))
  return { dist, write, lines, run: () => audit(dist, (...args) => lines.push(format(...args))) }
}

test('counts all CSS once, recognizes a prefixed root path and avoids recursive scans', async t => {
  const { dist, write, run, lines } = fixture(t, ['/_next/static/css/site.css', 'static/chunks/root.js'])
  write('static/css/site.css', sheet)
  write('static/css/extra.css', '/* café */')
  write('static/css/site.css.map', TAILWIND_MARKER)
  write('server/app/index.html', '<html>' + 'x'.repeat(200) + 'outside-sample')
  write('server/app/api/nested/route.js', TAILWIND_MARKER)
  const dirs = t.mock.method(fs, 'readdirSync')
  const reads = t.mock.method(fs.promises, 'readFile')
  assert.deepEqual(await run(), {
    chunks: 2, total: Buffer.byteLength(sheet + '/* café */'), markerChunks: 1,
    rootSheet: 'static/css/site.css', missing: [],
  })
  assert.equal(reads.mock.callCount(), 2)
  assert.deepEqual(dirs.mock.calls.map(c => path.relative(dist, c.arguments[0])), [
    path.join('static', 'css'), path.join('server', 'app'),
  ])
  assert.match(lines.join('\n'), /index\.html/)
  assert.doesNotMatch(lines.join('\n'), /outside-sample/)
})

test('reports missing layout CSS even when an unrelated stylesheet contains Tailwind', async t => {
  const { write, run, lines } = fixture(t, ['static/css/lost.css'])
  write('static/css/unrelated.css', sheet)
  for (let i = 0; i < 12; i++) write('server/chunks/' + i + '.js', 'mode-readable')
  const result = await run()
  assert.equal(result.rootSheet, undefined)
  assert.deepEqual(result.missing, ['static/css/lost.css'])
  assert.match(lines.join('\n'), /sampled 8 JS prefixes/)
  assert.match(lines.join('\n'), /mode-readable/)
})

test('does not identify a tiny marker-only file as the root sheet', async t => {
  const { write, run } = fixture(t, ['static/css/site.css'])
  write('static/css/site.css', TAILWIND_MARKER)
  assert.equal((await run()).rootSheet, undefined)
})

test('reports unreadable manifests and missing output without failing the diagnostic', async t => {
  const { write, run, lines } = fixture(t, [])
  write('app-build-manifest.json', '{')
  const result = await run()
  assert.equal(result.chunks, 0)
  assert.equal(result.rootSheet, undefined)
  assert.match(lines.join('\n'), /UNREADABLE/)
})

test('uses the prerender index to sample a nested document without walking routes', async t => {
  const { write, run, lines } = fixture(t, ['static/css/site.css'])
  write('static/css/site.css', sheet)
  write('server/app/league/new.html', '<html>league</html>')
  write('prerender-manifest.json', JSON.stringify({
    routes: { '/league/new': { dataRoute: '/league/new.rsc' } },
  }))
  await run()
  assert.match(lines.join('\n'), /league\/new.html/)
})

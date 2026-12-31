/**
 * Read-only diagnostic for the CSS emitted by next build. The separate
 * layout-css-gate validates every route's client reference manifest.
 * This report is advisory and must not crawl the full Next output.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { TAILWIND_MARKER, MIN_TAILWIND_BYTES } = require('./lib/layout-css-gate.cjs')

function safe(fn, fallback) {
  try {
    return fn()
  } catch {
    return fallback
  }
}

function files(dir) {
  return safe(() => fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name), [])
}

// Only read the beginning of a sample, even if it is a multi-MB server bundle.
function head(file, limit) {
  const fd = fs.openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(limit)
    return buffer.toString('utf8', 0, fs.readSync(fd, buffer, 0, limit, 0))
  } finally {
    fs.closeSync(fd)
  }
}

// A missing root stylesheet can indicate CSS bundled into JS instead. Sample
// likely locations once. Never walk caches, every API route or every JSON file.
function sampleBundles(dist, log) {
  const markers = ['mode-readable', 'scroll-smooth', 'globals.css', TAILWIND_MARKER]
  const found = new Map(markers.map(marker => [marker, []]))
  let sampled = 0
  for (const folder of ['server/app', 'server/chunks', 'static/chunks']) {
    const dir = path.join(dist, folder)
    const names = files(dir).filter(name => name.endsWith('.js')).slice(0, 8)
    for (const name of names) {
      const body = safe(() => head(path.join(dir, name), 256 * 1024), null)
      if (body == null) continue
      sampled++
      for (const [marker, hits] of found) {
        if (hits.length < 4 && body.includes(marker)) hits.push(folder + '/' + name)
      }
    }
  }
  log('[css-audit] sampled %d JS prefixes (up to 256 KiB each)', sampled)
  for (const [marker, hits] of found) {
    log('[css-audit] sampled bundles containing %s -> %s', marker, JSON.stringify(hits))
  }
}

async function audit(dist, log = console.log) {
  const started = Date.now()
  const globals = safe(() => fs.readFileSync(path.join(process.cwd(), 'app', 'globals.css')), null)
  log('[css-audit] distDir=%s exists=%s', dist, fs.existsSync(dist))
  log('[css-audit] app/globals.css bytes=%s hasTailwindDirective=%s hasTwMarker=%s',
    globals?.length ?? 'MISSING', !!globals?.includes('@tailwind'), !!globals?.includes(TAILWIND_MARKER))

  const manifest = safe(() => JSON.parse(fs.readFileSync(path.join(dist, 'app-build-manifest.json'), 'utf8')), null)
  if (!manifest) log('[css-audit] app-build-manifest.json UNREADABLE')
  const styles = key => {
    const entry = manifest?.pages?.[key]
    if (!Array.isArray(entry)) return []
    return entry.filter(f => typeof f === 'string' && f.endsWith('.css'))
      .map(f => f.replaceAll('\\', '/').replace(/^\/?_next\//, '').replace(/^\//, ''))
  }
  const layout = styles('/layout')
  for (const key of ['/layout', '/page']) {
    log('[css-audit]   %s CSS -> %s', key, manifest?.pages?.[key] ? JSON.stringify(styles(key)) : 'ABSENT')
  }

  const dir = path.join(dist, 'static', 'css')
  const names = files(dir).filter(f => f.endsWith('.css'))
  log('[css-audit] inspecting %d emitted CSS chunks', names.length)
  const sheets = new Map()
  let next = 0
  // One read per stylesheet. Bound concurrency so a large build does not
  // exhaust file descriptors. No separate stat or second pass over the tree.
  async function worker() {
    while (next < names.length) {
      const file = names[next++]
      const rel = 'static/css/' + file
      try {
        const body = await fs.promises.readFile(path.join(dir, file))
        sheets.set(rel, { bytes: body.length, marker: body.includes(TAILWIND_MARKER) })
      } catch (error) {
        log('[css-audit] unreadable stylesheet %s (%s)', rel, error.code)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, names.length) }, worker))

  let total = 0
  let markerChunks = 0
  for (const [file, sheet] of sheets) {
    total += sheet.bytes
    if (sheet.marker) {
      markerChunks++
      log('[css-audit]   TAILWIND-MARKER in %s (%s bytes)', file, sheet.bytes)
    }
  }
  log('[css-audit] %d css chunk(s), %d total bytes, %d carry the tailwind marker', sheets.size, total, markerChunks)
  const missing = layout.filter(file => !sheets.has(file))
  const rootSheet = layout.find(file => {
    const sheet = sheets.get(file)
    return sheet?.marker && sheet.bytes >= MIN_TAILWIND_BYTES
  })
  if (missing.length) log('[css-audit] missing root CSS references: %s', JSON.stringify(missing))
  if (rootSheet) log('[css-audit] /layout Tailwind stylesheet: %s', rootSheet)
  else log('[css-audit] /layout has no verified Tailwind stylesheet in app-build-manifest.json')
  if (!rootSheet || missing.length) sampleBundles(dist, log)

  const app = path.join(dist, 'server', 'app')
  // With no static documents, looking recursively for three examples would
  // still walk every API directory. Use Next's index for nested routes.
  const candidates = new Set(files(app).filter(name => name.endsWith('.html')).slice(0, 3))
  if (candidates.size < 3) {
    const prerender = safe(() => JSON.parse(fs.readFileSync(path.join(dist, 'prerender-manifest.json'), 'utf8')), null)
    for (const [route, info] of Object.entries(prerender?.routes || {})) {
      if (candidates.size >= 12) break
      if (typeof info?.dataRoute !== 'string' || !info.dataRoute.endsWith('.rsc') || !/^\/[\w-][\w/-]*$/.test(route)) continue
      candidates.add(route.slice(1) + '.html')
    }
  }
  let sampled = 0
  for (const name of candidates) {
    const prefix = safe(() => head(path.join(app, name), 150), null)
    if (prefix == null) continue
    log('[css-audit]   server/app/%s :: %s', name, JSON.stringify(prefix))
    if (++sampled === 3) break
  }
  log('[css-audit] prerendered html files sampled: %d', sampled)
  log('[css-audit] diagnostic finished in %d ms', Date.now() - started)
  return { chunks: sheets.size, total, markerChunks, rootSheet, missing }
}

module.exports = { audit }
if (require.main === module) {
  audit(path.resolve(process.env.AF_NEXT_DIST_DIR || '.next')).catch(error => {
    console.error('[css-audit] audit failed (non-fatal):', error.message)
  })
}

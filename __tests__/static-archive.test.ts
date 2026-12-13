import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const archive = require('../scripts/lib/static-archive.cjs')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { shouldArchiveStatic } = require('../scripts/next-build.cjs')

const DAY = 24 * 60 * 60 * 1000
const tmpDirs: string[] = []

function tmp(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `af-static-${name}-`))
  tmpDirs.push(dir)
  return dir
}

function write(root: string, rel: string, body: string) {
  const p = path.join(root, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, body)
}

function read(root: string, rel: string): string | null {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8')
  } catch {
    return null
  }
}

/** One "deploy": a fresh .next/static, as `next build` leaves it, then the archive step. */
async function deploy(store: unknown, files: Record<string, string>, now: number, extra: Record<string, unknown> = {}) {
  const staticDir = tmp('build')
  for (const [rel, body] of Object.entries(files)) write(staticDir, rel, body)
  const stats = await archive.syncStaticArchive({ staticDir, store, now, excludeTopDirs: ['af-stable-1'], ...extra })
  return { staticDir, stats }
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

describe('static archive: an old tab can still load its chunks after a deploy', () => {
  it('the second deploy serves the first deploy’s chunks beside its own', async () => {
    const store = archive.dirStore(tmp('store'))
    const t0 = Date.parse('2026-12-12T19:27:00Z')

    // Deploy A: the build the reader's tab booted on.
    await deploy(store, { 'chunks/app/core/page-aaa111.js': 'A page', 'chunks/shared-aaa.js': 'A shared', 'af-stable-1/_buildManifest.js': 'A manifest' }, t0)

    // Deploy B, 18 minutes later. Next wrote only B's files into its static dir.
    const { staticDir, stats } = await deploy(
      store,
      { 'chunks/app/core/page-bbb222.js': 'B page', 'chunks/shared-aaa.js': 'A shared', 'af-stable-1/_buildManifest.js': 'B manifest' },
      t0 + 18 * 60 * 1000,
    )

    // The chunk the old tab asks for (the 19:45 404) is now there, byte for byte.
    expect(read(staticDir, 'chunks/app/core/page-aaa111.js')).toBe('A page')
    expect(read(staticDir, 'chunks/app/core/page-bbb222.js')).toBe('B page')
    // The pinned build-id manifest is never archived or restored: the new build's wins.
    expect(read(staticDir, 'af-stable-1/_buildManifest.js')).toBe('B manifest')
    expect(stats.restored).toBe(1)
    expect(stats.ok).toBe(true)
  })

  it('never overwrites a file the new build produced', async () => {
    const storeRoot = tmp('store')
    const store = archive.dirStore(storeRoot)
    const t0 = Date.now()
    await deploy(store, { 'css/x.css': 'old' }, t0)
    // Corrupt the archived copy: if restore ever overwrote, this would leak into the build.
    write(path.join(storeRoot, 'files'), 'css/x.css', 'TAMPERED')
    const { staticDir } = await deploy(store, { 'css/x.css': 'new' }, t0 + 1000)
    expect(read(staticDir, 'css/x.css')).toBe('new')
  })

  it('keeps a file for 7 days after the LAST build that shipped it, then prunes it', async () => {
    const storeRoot = tmp('store')
    const store = archive.dirStore(storeRoot)
    const t0 = Date.parse('2026-12-01T00:00:00Z')
    await deploy(store, { 'chunks/old.js': 'old' }, t0)
    // Shipped again on day 3: the clock restarts.
    await deploy(store, { 'chunks/old.js': 'old' }, t0 + 3 * DAY)

    const day9 = await deploy(store, { 'chunks/new.js': 'new' }, t0 + 9 * DAY)
    expect(read(day9.staticDir, 'chunks/old.js')).toBe('old') // 6 days since last shipped
    expect(day9.stats.pruned).toBe(0)

    const day11 = await deploy(store, { 'chunks/new.js': 'new' }, t0 + 11 * DAY)
    expect(read(day11.staticDir, 'chunks/old.js')).toBeNull() // 8 days: gone
    expect(day11.stats.pruned).toBe(1)
    expect(fs.existsSync(path.join(storeRoot, 'files', 'chunks/old.js'))).toBe(false)
  })

  it('restores newest first and stops at the size cap', async () => {
    const store = archive.dirStore(tmp('store'))
    const t0 = Date.now()
    await deploy(store, { 'chunks/older.js': 'x'.repeat(100) }, t0)
    await deploy(store, { 'chunks/newer.js': 'y'.repeat(100) }, t0 + 1000)
    const { staticDir, stats } = await deploy(store, { 'chunks/now.js': 'z' }, t0 + 2000, { maxRestoreBytes: 150 })
    expect(read(staticDir, 'chunks/newer.js')).not.toBeNull()
    expect(read(staticDir, 'chunks/older.js')).toBeNull()
    expect(stats.skippedForSize).toBe(1)
  })

  it('does not record a file whose upload failed, and never throws', async () => {
    const inner = archive.dirStore(tmp('store'))
    const flaky = { ...inner, put: async (rel: string, src: string) => (rel.includes('bad') ? Promise.reject(new Error('503')) : inner.put(rel, src)) }
    const t0 = Date.now()
    const first = await deploy(flaky, { 'chunks/bad.js': 'b', 'chunks/good.js': 'g' }, t0)
    expect(first.stats.uploadFailed).toBe(1)
    const index = await inner.readIndex()
    expect(Object.keys(index.files)).toEqual(['chunks/good.js'])

    const broken = { readIndex: async () => { throw new Error('bucket down') } }
    const { stats } = await deploy(broken, { 'chunks/a.js': 'a' }, t0)
    expect(stats.ok).toBe(false)
  })

  it('ignores index entries that would escape the static dir', async () => {
    const storeRoot = tmp('store')
    const store = archive.dirStore(storeRoot)
    await store.writeIndex({ version: 1, files: { '../../evil.js': { lastSeen: Date.now(), bytes: 1 } } })
    const { stats } = await deploy(store, { 'chunks/a.js': 'a' }, Date.now())
    expect(stats.restored).toBe(0)
    expect(archive.isSafeRel('../x')).toBe(false)
    expect(archive.isSafeRel('chunks/a.js')).toBe(true)
  })

  it('runs on the web build only, never the worker', () => {
    expect(shouldArchiveStatic({ RAILWAY_SERVICE_ID: 'x', RAILWAY_SERVICE_NAME: 'allfantasy-v2-main' })).toBe(true)
    expect(shouldArchiveStatic({ RAILWAY_SERVICE_ID: 'x', RAILWAY_SERVICE_NAME: 'allfantasy-v2-worker' })).toBe(false)
    expect(shouldArchiveStatic({ RAILWAY_SERVICE_ID: 'x', AF_STATIC_ARCHIVE: '0' })).toBe(false)
    expect(shouldArchiveStatic({})).toBe(false)
  })
})

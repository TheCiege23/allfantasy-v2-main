// @vitest-environment node
/**
 * The /demo census (docs/simplify/PLAN.md, 2026-12-04): the demo shows what a league looks like and
 * nothing else. Its tool pages (Chimmy, Player Finder, Trade Evaluator) went to their public
 * versions, the league-type grid went to the public hub, and the redraft example went to the
 * redraft league's own screens so the rail lists one redraft league.
 *
 * Pinned here: the redirects (so an old link or a bookmark never 404s), that the retired pages are
 * really gone, and that nothing in the demo still links to them.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { demoHrefFor } from '@/lib/demo-league/demoLinks'

const ROOT = path.resolve(__dirname, '../..')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const nextConfig = require(path.join(ROOT, 'next.config.js'))

const RETIRED: Array<[string, string]> = [
  ['/demo/chimmy', '/chimmy'],
  ['/demo/players', '/players'],
  ['/demo/trade-evaluator', '/trade-evaluator'],
  ['/demo/formats', '/league-types'],
  ['/demo/formats/redraft', '/demo/redraft'],
  ['/demo/formats/redraft/standings', '/demo/redraft/league'],
]

describe('the /demo census', () => {
  it('redirects every retired or merged page, temporarily, to where it went', async () => {
    const config = typeof nextConfig === 'function' ? await nextConfig('phase-production-build', {}) : nextConfig
    const redirects: Array<{ source: string; destination: string; permanent: boolean }> = await config.redirects()
    for (const [source, destination] of RETIRED) {
      const r = redirects.find((x) => x.source === source)
      expect(r, source).toBeDefined()
      expect(r!.destination, source).toBe(destination)
      expect(r!.permanent, source).toBe(false)
    }
  })

  it('the retired pages and their APIs are gone', () => {
    for (const p of [
      'app/demo/chimmy/page.tsx',
      'app/demo/players/page.tsx',
      'app/demo/trade-evaluator/page.tsx',
      'app/demo/formats/page.tsx',
      'app/api/demo/chimmy/route.ts',
      'app/api/demo/players/route.ts',
      'app/api/demo/trade/route.ts',
    ]) {
      expect(fs.existsSync(path.join(ROOT, p)), p).toBe(false)
    }
  })

  it('nothing in the demo links to a retired page', () => {
    const dirs = ['components/demo-league', 'lib/demo-league', 'app/demo']
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = path.join(dir, e.name)
        if (e.isDirectory()) walk(rel)
        else if (/\.(ts|tsx)$/.test(e.name)) {
          const src = fs.readFileSync(path.join(ROOT, rel), 'utf8')
          for (const [source] of RETIRED) {
            // A link, not a prefix test: an href (JSX or menu object) or a returned link target.
            // `path.startsWith('/demo/formats')` in DemoBanner is the format-sample check and stays.
            const quoted = `['"\`]${source.replace(/\//g, '\\/')}['"\`]`
            if (new RegExp(`(href\\s*[=:]\\s*\\{?\\s*|return\\s+)${quoted}`).test(src)) offenders.push(`${rel}: ${source}`)
          }
        }
      }
    }
    dirs.forEach(walk)
    expect(offenders).toEqual([])
  })

  it('a real screen\'s Player Finder link goes to the public page, not the retired demo one', () => {
    expect(demoHrefFor('/core/players?league=x', '/demo')).toBe('/players')
  })
})

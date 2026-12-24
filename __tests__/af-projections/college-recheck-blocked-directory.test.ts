// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'
import { FANTRAX_ACCESS_REQUIRED } from '@/lib/league-import/fantrax/accessMessage'

/** The module is CommonJS, so its `require`s are answered here rather than by vi.mock. */
const file = path.join(process.cwd(), 'lib/workers/providers/collegeRecheckEvidence.cjs')
function load(directory: () => Promise<unknown>) {
  const real = createRequire(file)
  const stubs: Record<string, unknown> = {
    '../../prisma': { prisma: {} },
    './rollingInsightsRest': { riFetchRows: vi.fn(async () => ({ rows: [{ player_id: 1, player: 'Someone' }], error: null })) },
    '../../league-import/fantrax/fantraxApi': { getFantraxPlayerIds: directory },
    '../../league-import/fantrax/accessMessage': { FANTRAX_ACCESS_REQUIRED },
  }
  const module = { exports: {} as any }
  vm.runInThisContext(`(function(module,exports,require){${fs.readFileSync(file, 'utf8')}\n})`, { filename: file })(
    module, module.exports, (id: string) => id in stubs ? stubs[id] : real(id))
  return module.exports.sources as (group: unknown, season: number, warnings: string[], blocked: string[]) => Promise<unknown>
}
async function run(directory: () => Promise<unknown>) {
  const warnings: string[] = [], blocked: string[] = []
  await load(directory)({ sport: 'NCAAB', players: [['01atq', 'Adam Miller']] }, 2026, warnings, blocked)
  return { warnings, blocked }
}
afterEach(() => vi.restoreAllMocks())

describe('the Fantrax player directory in the college recheck', () => {
  it('reports an integration-wide refusal as blocked, not as a retryable warning', async () => {
    expect(await run(async () => ({ ok: false, failure: { kind: 'unavailable', message: FANTRAX_ACCESS_REQUIRED } })))
      .toEqual({ warnings: [], blocked: ['NCAAB: player directory blocked: Fantrax requires API access'] })
  })
  it('keeps every other directory failure retryable', async () => {
    const warnings = ['NCAAB: player directory unavailable']
    expect(await run(async () => ({ ok: false, failure: { kind: 'unavailable', message: 'Fantrax HTTP 503' } }))).toEqual({ warnings, blocked: [] })
    expect(await run(async () => { throw Error('socket closed') })).toEqual({ warnings, blocked: [] })
  })
  it('says nothing when the directory loads', async () => {
    expect(await run(async () => ({ ok: true, data: {} }))).toEqual({ warnings: [], blocked: [] })
  })
})

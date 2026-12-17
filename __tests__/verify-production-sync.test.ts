import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
// @ts-expect-error -- standalone Node CLI
import { inputs, verify } from '../scripts/verify-production-sync.mjs'

const refs = { target: 'abcdef0', web: 'abcdef0', worker: '1234567', scheduler: '1234567', imports: '1234567', brackets: '1234567' }

function fixture(counts = '0 1') {
  return (command: string, ...args: string[]) => {
    if (command === 'rev-parse') return args[1]!.split('^')[0]
    if (command === 'rev-list') return args[2] === 'abcdef0...abcdef0' ? '0 0' : counts
    if (command === 'show') return readFileSync(args[0]!.split(':')[1]!, 'utf8')
    if (command === 'diff') {
      expect(args).toContain('.dockerignore')
      if (args.includes('Dockerfile.cron')) {
        expect(args).toContain('scripts/worker-release-window.mjs')
        expect(args).toContain('app/api/brackets/playoffs/cron/refresh-schedule')
        expect(args).toContain('app/api/redraft')
        return 'app/api/redraft/score-sync/route.ts'
      }
      if (args.includes('scripts/Dockerfile.import-worker')) expect(args).toContain('scripts/league-import-worker.mjs')
      else expect(args).toContain('scripts/railway-bracket-results-cron.mjs')
      return ''
    }
    throw new Error(command)
  }
}

it('requires full worker parity and checks actual image inputs for filtered services', () => {
  const result = verify(refs, fixture())
  expect(result.ok).toBe(false)
  expect(result.results.map((r: { status: string }) => r.status)).toEqual([
    'current', 'behind', 'behind', 'unchanged-inputs', 'unchanged-inputs',
  ])
  expect(verify({ ...refs, worker: refs.target, scheduler: refs.target }, fixture()).ok).toBe(true)
})

it('accepts descendants and rejects divergent or missing revisions and unrecognized image inputs', () => {
  expect(verify(refs, fixture('1 0')).ok).toBe(true)
  expect(verify(refs, fixture('1 1')).ok).toBe(false)
  expect(() => verify({ ...refs, worker: undefined }, fixture())).toThrow(/SHA/)
  for (const line of ['COPY --from=build a b', 'ADD a b', 'COPY *.ts ./', 'COPY ["a", "b"]', 'RUN curl example']) {
    expect(() => inputs('Dockerfile', line)).toThrow(/Unsupported/)
  }
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { describe, expect, it, vi } from 'vitest'

import { splitDeletedLeagues } from '@/lib/draft-room/draftPoolSweepLoader'
import { leagueSweepStatus, sweepVerdict } from '@/lib/draft-room/draftPoolSweepVerdict'

/**
 * The nightly draft-pool sweep was red every night on warnings that cannot clear, and opened a new
 * GitHub issue each time. Only errors fail it now, and it keeps one issue.
 */

const ROOT = process.cwd()
const error = { severity: 'error' as const }
const warning = { severity: 'warning' as const }

describe('what fails the sweep', () => {
  it('a league with only warnings is reported and does not fail', () => {
    expect(leagueSweepStatus([warning, warning])).toBe('warn')
    expect(sweepVerdict(['warn', 'warn', 'pass'], 3)).toEqual({
      passCount: 1, warningOnlyCount: 2, failCount: 0, judgedNothing: false, exitCode: 0,
    })
  })

  it('one error fails the league and the run, however many warnings sit beside it', () => {
    expect(leagueSweepStatus([warning, error, warning])).toBe('fail')
    expect(sweepVerdict(['warn', 'fail', 'pass'], 3)).toMatchObject({ failCount: 1, exitCode: 1 })
  })

  it('a clean league passes', () => {
    expect(leagueSweepStatus([])).toBe('pass')
  })

  it('pools were found and none was judged: that is a failure, not a quiet pass', () => {
    expect(sweepVerdict([], 31)).toMatchObject({ judgedNothing: true, exitCode: 1 })
    expect(sweepVerdict([], 0)).toMatchObject({ judgedNothing: false, exitCode: 0 })
  })

  it('the script takes its exit code from the verdict and nowhere else but a crash', () => {
    const script = readFileSync(join(ROOT, 'scripts', 'sweep-draft-pool-multi-league.ts'), 'utf8')
    const exits = script.split('\n').filter((line) => /^\s*(if .*)?process\.exitCode = /.test(line)).map((line) => line.trim())
    expect(exits).toEqual(['if (verdict.exitCode !== 0) process.exitCode = verdict.exitCode', 'process.exitCode = 1'])
    expect(script).toContain('sweepVerdict(results.map((r) => r.status), recentLeagueIds.length)')
  })
})

describe('pools of deleted leagues', () => {
  it('are separated from leagues that still exist, keeping order', async () => {
    const findMany = vi.fn(async () => [{ id: 'c' }, { id: 'a' }])
    expect(await splitDeletedLeagues({ findMany }, ['a', 'gone', 'c'])).toEqual({ existing: ['a', 'c'], deleted: ['gone'] })
    expect(findMany).toHaveBeenCalledWith({ where: { id: { in: ['a', 'gone', 'c'] } }, select: { id: true } })
  })

  it('asks the database nothing when there is nothing to ask', async () => {
    const findMany = vi.fn(async () => [])
    expect(await splitDeletedLeagues({ findMany }, [])).toEqual({ existing: [], deleted: [] })
    expect(findMany).not.toHaveBeenCalled()
  })
})

describe('the sweep issue', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wf = yaml.load(readFileSync(join(ROOT, '.github', 'workflows', 'draft-pool-data-quality-nightly.yml'), 'utf8')) as any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const steps: any[] = wf.jobs.sweep.steps
  const step = steps.find((s) => String(s.uses).startsWith('actions/github-script@'))
  const TITLE = '[Auto] Draft pool data-quality sweep is failing'
  const OLD = { number: 1, title: '[Auto] Draft pool data-quality sweep FAILED — 2026-12-24' }

  async function run(jobStatus: string, issues: Array<{ number: number; title: string }>) {
    const calls: Array<[string, Record<string, unknown>]> = []
    const record = (name: string) => async (args: Record<string, unknown>) => void calls.push([name, args])
    const github = {
      paginate: async () => issues,
      rest: { issues: { listForRepo: {}, create: record('create'), update: record('update'), createComment: record('comment') } },
    }
    const context = { repo: { owner: 'o', repo: 'r' }, serverUrl: 'https://example.test', runId: 7 }
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
    await new AsyncFunction('github', 'context', 'process', step.with.script)(github, context, { env: { JOB_STATUS: jobStatus } })
    return calls
  }

  it('runs last, whether the sweep passed or failed, and is told which', () => {
    expect(steps.at(-1)).toBe(step)
    expect(step.if).toBe('success() || failure()')
    expect(step.env.JOB_STATUS).toBe('${{ job.status }}')
  })

  it('opens an issue on the first failure', async () => {
    const calls = await run('failure', [OLD])
    expect(calls.map(([name]) => name)).toEqual(['create'])
    expect(calls[0][1]).toMatchObject({ title: TITLE, labels: ['data-quality', 'draft-pool', 'automated'] })
    expect(calls[0][1].body).toContain('https://example.test/o/r/actions/runs/7')
  })

  it('updates that issue on later failures instead of opening another or commenting', async () => {
    const calls = await run('failure', [OLD, { number: 9, title: TITLE }])
    expect(calls.map(([name]) => name)).toEqual(['update'])
    expect(calls[0][1]).toMatchObject({ issue_number: 9 })
    expect(calls[0][1].state).toBeUndefined()
  })

  it('closes it when the sweep passes, and leaves other issues alone', async () => {
    const calls = await run('success', [OLD, { number: 9, title: TITLE }])
    expect(calls.map(([name, args]) => [name, args.issue_number, args.state])).toEqual([['comment', 9, undefined], ['update', 9, 'closed']])
    expect(await run('success', [OLD])).toEqual([])
  })
})

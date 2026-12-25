// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { runSync, SyncAccessDeniedError } from '@/lib/import-os/runner'
import type { RunDueResult } from '@/lib/import-os/collector/runDueSleeperLeagues'
import { syncFailureOutcome } from '@/lib/import-os/collector/syncFailureWarnings'
import { FANTRAX_ACCESS_REQUIRED, isFantraxAccessRefusal } from '@/lib/league-import/fantrax/accessMessage'
import { buildSyncJobRunPayload } from '@/lib/production-health/syncJobRunTelemetry'

/**
 * Fantrax has refused the whole integration since 2026-12-15. Owner's decision, 2026-12-24: the scheduled
 * jobs record that as a known gap instead of failing. Only that one refusal: every other failure, Fantrax's
 * own outages included, still fails the run.
 */

type Row = RunDueResult['results'][number]
const row = (runKey: string, status: string, extra: Record<string, unknown> = {}) => ({ runKey, status, executed: true, due: true, ...extra }) as unknown as Row
const refused = (id: string) => row(`fantrax:${id}:2026:active`, 'failed', { result: { terminalError: FANTRAX_ACCESS_REQUIRED } })

describe('which failure is the refusal', () => {
  it('only the integration-wide refusal, bare or behind an importer code', () => {
    expect(isFantraxAccessRefusal(FANTRAX_ACCESS_REQUIRED)).toBe(true)
    expect(isFantraxAccessRefusal(`PROVIDER_UNAVAILABLE:${FANTRAX_ACCESS_REQUIRED}`)).toBe(true)
    for (const other of ['Fantrax is having trouble answering (HTTP 503).', 'PROVIDER_UNAVAILABLE:Fantrax request failed', '', null, undefined]) {
      expect(isFantraxAccessRefusal(other)).toBe(false)
    }
  })
})

describe('the job record', () => {
  const run = (outcome: Parameters<typeof buildSyncJobRunPayload>[1]) => buildSyncJobRunPayload({ jobName: 'j' }, outcome, null, 1)

  it('keeps a known gap without changing the status', () => {
    const payload = run({ rowsRead: 5, knownGaps: ['Fantrax NBA ADP'] })
    expect(payload).toMatchObject({ status: 'success', errorMessage: null })
    expect(payload.metadata.knownGaps).toEqual(['Fantrax NBA ADP'])
  })

  it('never softens a real failure beside it', () => {
    expect(run({ knownGaps: ['gap'], warnings: ['slow'] }).status).toBe('partial')
    expect(run({ knownGaps: ['gap'], errors: ['down'] }).status).toBe('failed')
  })

  it('says nothing when there is no gap', () => {
    expect(run({ knownGaps: [] }).metadata).not.toHaveProperty('knownGaps')
  })
})

describe('the league syncs', () => {
  it('leagues Fantrax refused are a known gap and the run is a success', () => {
    expect(syncFailureOutcome({ results: [refused('a'), refused('b'), row('sleeper:1:2026', 'completed')], failed: 2, errored: 0 }))
      .toEqual({ status: 'success', warnings: [], knownGaps: ['2 Fantrax leagues not synced: Fantrax requires API access'] })
  })

  it('one other failure makes it partial, and the warning counts only that one', () => {
    expect(syncFailureOutcome({ results: [refused('a'), row('yahoo:1:2026', 'failed')], failed: 2, errored: 0 }))
      .toMatchObject({ status: 'partial', warnings: ['Connected league sync: yahoo failed=1'], knownGaps: [expect.stringMatching(/^1 Fantrax/)] })
  })

  it('a Fantrax league failing for any other reason still counts', () => {
    const outage = row('fantrax:a:2026', 'failed', { result: { warnings: ['HTTP 503'] } })
    const crash = row('fantrax:b:2026', 'failed', { error: 'boom', result: { terminalError: FANTRAX_ACCESS_REQUIRED } })
    expect(syncFailureOutcome({ results: [outage, crash], failed: 1, errored: 1 }))
      .toEqual({ status: 'partial', warnings: ['Connected league sync: fantrax exception=1, fantrax failed=1'], knownGaps: [] })
  })

  it('failures with no rows to explain them are never taken for the refusal', () => {
    expect(syncFailureOutcome({ results: [], failed: 3, errored: 0 }))
      .toEqual({ status: 'partial', warnings: ['Connected league sync: failed=3, exceptions=0'], knownGaps: [] })
  })

  it('recognises what the real sync runner returns for a refused league', async () => {
    const result = await runSync({
      runKey: 'fantrax:a:2026:active', seasonState: 'in_season', scopes: ['league_state'], maxRetries: 0,
      clock: { now: () => new Date('2026-12-24T12:00:00Z') }, rng: { next: () => 0 }, sleep: async () => {},
      lock: { acquire: async () => ({ acquired: true, token: 't' }), release: async () => {} },
      store: { getCheckpoint: async () => null, recordRun: async () => {} },
      fetchScope: async () => { throw new SyncAccessDeniedError(FANTRAX_ACCESS_REQUIRED) },
    } as unknown as Parameters<typeof runSync>[0])
    const sync = row(result.runKey, result.status, { result })
    expect(syncFailureOutcome({ results: [sync], failed: 1, errored: 0 })).toMatchObject({ status: 'success', warnings: [] })
  })
})

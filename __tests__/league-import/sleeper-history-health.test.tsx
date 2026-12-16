import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { HistoryDetails, HistoryOverview } from '@/components/core-app/import/HistoryHealth'
import type { Existing } from '@/components/core-app/import/useImportHistory'
import { readSleeperHistoryHealth } from '@/lib/league-import/sleeper/historyHealth'
import { readBackfillOutcome, backfillSettingsPatch } from '@/lib/league-import/backfillOutcome'

it('separates older audit findings from failed requests and never leaks error text', () => {
  const message = 'Sleeper supplied no usable lineup for 699 team-week slots. Available lineups matched. 23 completed trades have at least one roster without a manager link. All completed trade IDs matched. Sleeper listed a completed draft without selections.'
  const read = (historicalBackfillError: string) => readSleeperHistoryHealth({ historicalBackfillStatus: 'failed', historicalBackfillError })
  expect(read(message)).toMatchObject({ status: 'partial', unresolvedTrades: 23, recheckSlots: 699, draftUnavailable: true })
  const failed = read(message + ' database write failed')
  expect(failed.status).toBe('failed')
  expect(JSON.stringify(failed)).not.toContain('database')
  expect(readSleeperHistoryHealth({ historicalBackfillStatus: 'complete' }).verified).toBe(false)
})

it('round trips safe coverage and renders missing picks alongside independently verified results', () => {
  const outcome = readBackfillOutcome({ historyStatus: 'partial', backfill: { success: false },
    historyCoverage: { verifiedLineups: 140, verifiedTradeIds: 30, unresolvedTrades: 4, eliminatedSlots: 699,
      unavailableDraftSeasons: [2025, 2025, -1, 'secret'], privateField: 'secret' } })
  const settings = backfillSettingsPatch(outcome, '2026-12-01')
  const health = readSleeperHistoryHealth(settings)
  expect(health.coverage?.unavailableDraftSeasons).toEqual([2025])
  expect(JSON.stringify(settings)).not.toContain('secret')
  expect(readSleeperHistoryHealth({ ...settings, historicalBackfillStatus: 'pending' }).coverage).toBeUndefined()
  const html = renderToStaticMarkup(<>
    <HistoryOverview rows={[{ historyHealth: health } as Existing]} es={false} />
    <HistoryDetails health={health} es={false} />
  </>)
  for (const label of ['Incomplete', 'Provider gaps', 'Verified trade IDs · 30', 'unverified managers · 4', 'elimination · 699', 'no picks. · 2025']) {
    expect(html).toContain(label)
  }
  expect(renderToStaticMarkup(<HistoryDetails health={health} es />)).toContain('Incompleto')
})

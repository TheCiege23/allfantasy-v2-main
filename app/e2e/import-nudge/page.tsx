import AfCoreShell from '@/components/core-app/AfCoreShell'
import { ImportNudgeHarness } from './ImportNudgeHarness'

/**
 * DB-free render of the "Play in other leagues?" card (work order 2026-12-12 §4) inside the real
 * AfCoreShell. The harness seeds the eligibility answer the card would get from /api/import-nudge,
 * so no session or database is needed. Production is refused by app/e2e/layout.tsx.
 *
 *   /e2e/import-nudge                       league home, first visit
 *   /e2e/import-nudge?placement=value_moment  under a trade grade or playoff odds (after one dismissal)
 *   /e2e/import-nudge?placement=hub_empty     the League Hub's empty state
 */
export default async function ImportNudgeHarnessPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  const placement = sp.placement === 'value_moment' || sp.placement === 'hub_empty' ? sp.placement : 'league_home'
  return (
    <AfCoreShell
      active={placement === 'hub_empty' ? 'my-leagues' : placement === 'value_moment' ? 'trades' : 'home'}
      leagues={[]}
      selectedLeagueId={null}
      syncAge={{ label: 'just now', stale: false }}
      syncEligibleCount={0}
      comms={{ leagues: [], chimmyTokenCost: null, dockable: false, supportEmail: null }}
    >
      <div data-testid="import-nudge-harness" style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 0' }}>
        <ImportNudgeHarness placement={placement} />
      </div>
    </AfCoreShell>
  )
}

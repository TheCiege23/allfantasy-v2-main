import SettingsHarnessClient from './SettingsHarnessClient'

/**
 * DB-free render of /settings, for visual review. Production is refused by app/e2e/layout.tsx.
 *
 *   /e2e/settings                 one thing to finish (a bio) — the owner's own account on 2026-11-14
 *   /e2e/settings?state=many      several things to check, notifications off, payment overdue
 *   /e2e/settings?state=clear     nothing to do, free plan
 *   /e2e/settings?tab=billing     open one tab directly (any tab id; combines with ?state)
 *   /e2e/settings?tab=billing&plan=grace   a billing state the three profiles do not cover:
 *                                 grace, ending, granted, reward, combo, expired, admin, legacy, error
 */
export default async function SettingsHarnessPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; tab?: string }>
}) {
  const { state, tab } = await searchParams
  return <SettingsHarnessClient state={state === 'many' || state === 'clear' ? state : 'one'} tab={tab} />
}

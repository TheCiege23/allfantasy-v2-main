import { notFound } from 'next/navigation'
import CoreLeagueSkinHarness from './CoreLeagueSkinHarness'

/**
 * DB-free render of a league skin on /core?league=<id> — the REAL shell and the REAL league overview, on SAMPLE
 * data. Production is refused here and by app/e2e/layout.tsx.
 *
 *   /e2e/core-league-skin?type=pirate&custom=cyberpunk     what the commissioner picked
 *   &personal=noir                                         the viewer's own skin (AF Pro); the pick wins over it
 *   &screen=settings                                       the league's settings, where an imported league's skin is picked
 *                                                          (its requests need answering: see e2e/fit/core-league-skin.fit.ts)
 *   &screen=window                                         the same picker in the /league page's settings window
 *   type = redraft | dynasty | pirate | zombie | survivor | guillotine | best_ball; sport = nfl | nba | …
 */
export default async function CoreLeagueSkinPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const sp = await searchParams
  return <CoreLeagueSkinHarness type={sp.type ?? 'pirate'} sport={sp.sport ?? 'nfl'} custom={sp.custom ?? null} personal={sp.personal ?? null} screen={sp.screen === 'settings' || sp.screen === 'window' ? sp.screen : 'home'} />
}

'use client'

import Link from 'next/link'
import { installRedraftDemoFetch } from './redraftDemoFetch'
import '@/components/league/native/native-league.css'
import '@/components/league/native/redraft-identity.css'
import '@/components/league/native/screens/native-screens.css'
import { PredraftDraftHome } from '@/components/league/draft-home/PredraftDraftHome'
import { NativeLeaguePageScreen } from '@/components/league/native/screens/NativeLeaguePageScreen'
import { NativeWaiversScreen } from '@/components/league/native/screens/NativeWaiversScreen'
import { NativeTradesScreen } from '@/components/league/native/screens/NativeTradesScreen'
import { LeaguePlayerNewsTab } from '@/components/league/LeaguePlayerNewsTab'
import { LeagueDuesTrackerPanel } from '@/components/league-settings/LeagueDuesTrackerPanel'
import { DraftBoard } from '@/components/draft/DraftBoard'
import { FIXTURE_LEAGUE_ID, buildFixtureSnapshot } from '@/app/e2e/draft-room-fixture/fixtures'
import { DEMO_REDRAFT_LEAGUE_ID, DEMO_TEAMS, demoDraftHomeProps, demoLeague } from '@/lib/demo-league/redraft/redraftDemoData'
import { REDRAFT_DEMO_SCREENS, type RedraftDemoScreen } from '@/lib/demo-league/redraft/redraftDemoScreens'

// Installed when this module first evaluates, before any demo screen renders or fetches.
installRedraftDemoFetch({ auction: false })

/**
 * The redraft demo (owner, 2026-11-28: "add the new redraft screens to the demo"): the REAL league screens, fed sample
 * data, so a visitor sees exactly what a league looks like. One screen per page, picked by /demo/redraft/<screen>.
 */
export function RedraftDemoClient({ screen, auction }: { screen: RedraftDemoScreen; auction: boolean }) {
  // Set during render, before any child's effect reads the draft room.
  if (typeof window !== 'undefined') (window as unknown as { __afDemoAuction?: boolean }).__afDemoAuction = auction
  const meta = REDRAFT_DEMO_SCREENS.find((s) => s.id === screen)!
  const season = demoLeague('season') as never
  return (
    <div className="flex min-w-0 flex-col gap-4 px-4 py-5 lg:px-6" data-testid={`redraft-demo-${screen}`}>
      <header className="flex flex-col gap-1">
        <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-cyan-300">Redraft league demo · sample teams</p>
        <h1 className="m-0 text-[24px] font-extrabold text-white">{meta.title}</h1>
        <p className="m-0 max-w-[70ch] text-[14px] text-white/65">{meta.blurb}</p>
        <nav className="mt-2 flex flex-wrap gap-2" aria-label="Demo screens">
          {REDRAFT_DEMO_SCREENS.map((s) => (
            <Link
              key={s.id}
              href={`/demo/redraft/${s.id}`}
              aria-current={s.id === screen ? 'page' : undefined}
              className={`min-h-[36px] rounded-full border px-3 py-1.5 text-[13px] font-semibold ${s.id === screen ? 'border-white bg-white text-[#0b0f19]' : 'border-white/15 text-white/80'}`}
            >
              {s.label}
            </Link>
          ))}
        </nav>
      </header>

      {screen === 'draft-day' ? <PredraftDraftHome {...demoDraftHomeProps()} onOpenSettings={() => {}} /> : null}

      {screen === 'draft-room' ? (
        <>
          <div className="flex gap-2" role="group" aria-label="Draft type">
            <Link href="/demo/redraft/draft-room" aria-current={!auction ? 'page' : undefined} className={`rounded-full border px-3 py-1 text-[13px] ${!auction ? 'border-pink-400 text-pink-200' : 'border-white/15 text-white/70'}`}>Snake</Link>
            <Link href="/demo/redraft/draft-room?type=auction" aria-current={auction ? 'page' : undefined} className={`rounded-full border px-3 py-1 text-[13px] ${auction ? 'border-pink-400 text-pink-200' : 'border-white/15 text-white/70'}`}>Auction</Link>
          </div>
          <div className="min-h-[720px] overflow-hidden rounded-2xl border border-white/10" key={auction ? 'auction' : 'snake'}>
            <DraftBoard
              kind="live"
              draftId={FIXTURE_LEAGUE_ID}
              leagueId={FIXTURE_LEAGUE_ID}
              leagueName="Demo Redraft League"
              sport="MLB"
              isDynasty={false}
              isCommissioner={false}
              presentationVariant={auction ? 'default' : 'redraft_snake'}
              draftType={auction ? 'auction' : 'snake'}
              leagueType="redraft"
              initialSnapshot={buildFixtureSnapshot(Date.now(), { auction, sport: 'MLB' })}
              initialPoolReadiness={{ ready: true, entryCount: 40, source: 'db-cache', syncedAt: new Date().toISOString() }}
            />
          </div>
        </>
      ) : null}

      {screen !== 'draft-day' && screen !== 'draft-room' ? (
        <div className="af-core nl-workspace" data-format="redraft" data-sport="MLB" style={{ display: 'block', height: 'auto', minHeight: 0, position: 'static', overflow: 'visible', background: 'transparent' }}>
          {screen === 'league' ? (
            <NativeLeaguePageScreen league={season} isCommissioner={false} onSelectTab={() => {}} teams={DEMO_TEAMS.map((t) => ({ id: t.rosterId, teamName: t.teamName }))} />
          ) : screen === 'players' ? (
            <NativeWaiversScreen league={season} />
          ) : screen === 'trades' ? (
            <NativeTradesScreen league={season} teams={[]} />
          ) : screen === 'news' ? (
            <LeaguePlayerNewsTab leagueId={DEMO_REDRAFT_LEAGUE_ID} sport="MLB" />
          ) : screen === 'dues' ? (
            <div className="max-w-3xl"><LeagueDuesTrackerPanel leagueId={DEMO_REDRAFT_LEAGUE_ID} /></div>
          ) : null}
        </div>
      ) : null}

      <p className="text-[13px] text-white/60">
        Like what you see? <a className="font-semibold text-pink-300 underline" href="/create-league">Create a league</a> or{' '}
        <a className="font-semibold text-pink-300 underline" href="/import">import yours</a>. Buttons that would change something are off in the demo.
      </p>
    </div>
  )
}

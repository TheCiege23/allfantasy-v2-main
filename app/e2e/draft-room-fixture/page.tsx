import { notFound } from 'next/navigation'
import { headers } from 'next/headers'
import { SAMPLE_PLAYER_PORTRAIT } from '../playerPresentationFixtures'
import { getRequestNonce } from '@/lib/security/requestNonce'
import DraftRoomFixtureHarnessClient from './DraftRoomFixtureHarnessClient'
import { FIXTURE_LEAGUE_ID, fixtureApiResponses, fixtureSportFrom } from './fixtures'
import { auctionSidesSampleFrom, withAuctionSides } from './auctionSidesFixture'

/**
 * DB-free render of the REAL live draft room (`DraftBoard kind="live"` → `DraftRoomPageClient`), a
 * 10-team NFL snake draft at pick 2.04 with the viewer on the clock. Every name is SAMPLE data.
 *
 * /e2e/draft-room needs its API calls stubbed per Playwright test and otherwise sits on "Loading…";
 * this one seeds the first paint from `initialSnapshot` (as /drafts/[draftId] does) and answers the
 * room's own requests from an inline fetch stub (the /e2e/import-v5 MockFetch pattern), so it can be
 * opened in a browser and measured. Production is refused here and by app/e2e/layout.tsx.
 *
 * `?clock=long` shows the long-clock extras. `?leagueType=dynasty` shows a startup;
 * add `&phase=rookie` to see the rookie room on the same sport's dynasty roster.
 * `?draft=auction&sides=devy|c2c` shows a startup auction that fills pro spots and college seats (./auctionSidesFixture.ts).
 */
export const dynamic = 'force-dynamic'

export default async function DraftRoomFixturePage(props?: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  if (process.env.NODE_ENV === 'production') notFound()
  const params = (await props?.searchParams) ?? {}
  const auction = params.draft === 'auction'
  const linear = params.draft === 'linear'
  // `?rr=3` / `?rr=7`: a snake with that reversal round (step 4b).
  const rrNum = Number(params.rr)
  const reversalRound = !linear && Number.isInteger(rrNum) && rrNum >= 2 ? rrNum : null
  // `?mode=offline|auto` runs the same league offline or as an auto draft; `?commish=1` views it as the commissioner.
  const mode = params.mode === 'offline' || params.mode === 'auto' ? params.mode : 'live'
  const commish = params.commish === '1'
  // `?sport=nba` (any of the 7): the same draft in that sport, on its default roster.
  const sport = fixtureSportFrom(params.sport)
  const dynastyPhase = params.leagueType === 'dynasty' ? (params.phase === 'rookie' ? 'rookie' : 'startup') : undefined
  const requestHeaders = dynastyPhase ? await headers() : null
  const host = requestHeaders?.get('host')
  const protocol = requestHeaders?.get('x-forwarded-proto') === 'https' ? 'https' : 'http'
  const headshotUrl = host && /^[a-z0-9.\[\]:-]+$/i.test(host) ? `${protocol}://${host}${SAMPLE_PLAYER_PORTRAIT}` : undefined
  const now = Date.now()
  const fx = fixtureApiResponses(now, { longClock: params.clock === 'long', auction, linear, reversalRound, mode, sport, dynastyPhase, headshotUrl })
  const sides = auctionSidesSampleFrom(params)
  if (sides) withAuctionSides(fx, sides, now)
  // `?draft=auction&leagueType=salary_cap`: a startup auction whose bids also offer a contract length.
  const salaryCap = auction && params.leagueType === 'salary_cap'
  if (salaryCap) {
    Object.assign(fx.league, { 'salary-cap/config': { contractMinYears: 1, contractMaxYears: 4, rookieContractYears: 3, minimumSalary: 1, bidDiscountPercentPerYear: 5 } })
  }
  // Under the nonce CSP an inline script without this request's nonce is refused.
  const nonce = await getRequestNonce()
  // An inline <script>, not a client effect: it must replace fetch before the room's own wrappers run.
  const code = `(() => {
    const leagueBase = ${JSON.stringify(`/api/leagues/${FIXTURE_LEAGUE_ID}/`)};
    const league = ${JSON.stringify(fx.league)};
    const global = ${JSON.stringify(fx.global)};
    const real = window.fetch.bind(window);
    const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const isFixtureApi = (url) => url.origin === location.origin && url.pathname.startsWith('/api/');
    const NativeEventSource = window.EventSource;
    if (NativeEventSource) {
      window.EventSource = class FixtureEventSource extends EventTarget {
        static CONNECTING = NativeEventSource.CONNECTING;
        static OPEN = NativeEventSource.OPEN;
        static CLOSED = NativeEventSource.CLOSED;
        readyState = NativeEventSource.CLOSED;
        constructor(input, options) {
          super();
          const url = new URL(input, location.href);
          if (!isFixtureApi(url)) return new NativeEventSource(input, options);
          this.url = url.href;
        }
        close() {}
      };
    }
    const sendBeacon = window.navigator?.sendBeacon?.bind(window.navigator);
    if (sendBeacon) {
      window.navigator.sendBeacon = (input, data) =>
        isFixtureApi(new URL(input, location.href)) || sendBeacon(input, data);
    }
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (!isFixtureApi(url)) return real(input, init);
      const p = url.pathname;
      if (p.startsWith(leagueBase)) {
        const rest = p.slice(leagueBase.length);
        if (Object.prototype.hasOwnProperty.call(league, rest)) return json(league[rest]);
        return json({});
      }
      if (Object.prototype.hasOwnProperty.call(global, p)) return json(global[p]);
      // Nothing in this harness may reach a route that touches the database.
      return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
    };
  })();`
  return (
    <>
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: code }} />
      <DraftRoomFixtureHarnessClient
        sport={sport}
        auction={auction}
        salaryCap={salaryCap}
        collegeLeague={sides?.league}
        linear={linear}
        isCommissioner={commish}
        dynastyPhase={dynastyPhase}
        initialSnapshot={fx.snapshot}
        poolCount={(fx.league['draft/pool'] as { count: number }).count}
      />
    </>
  )
}

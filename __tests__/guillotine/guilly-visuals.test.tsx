// @vitest-environment jsdom
/**
 * The Guilly drawings (2026-12-16): the art is there for every sport, the scenes say what is happening, and the
 * screens that used to be plain or broken (the after-draft intro, the auction, the tiebreak desk) use them.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { guillyBall, guillyHead, guillyMood, guillyRig, guillyScene, guillySceneForMood, type GuillyMood } from '@/lib/guillotine/guillyArt'
import { boardScene } from '@/components/guillotine/GuillySurvivalBoard'
import { GuillyRig } from '@/components/guillotine/GuillyStage'
import { GuillyPage } from '@/components/guillotine/GuillyPage'
import { LeagueHomeActions } from '@/components/league-home/LeagueHomeActions'
import { GuillotinePostDraftIntro } from '@/components/guillotine/GuillotinePostDraftIntro'
import { HallOfFameBody } from '@/components/guillotine/GuillotineHallOfFame'
import { boardFromNativeSummary, type NativeBoardSummary } from '@/lib/guillotine/survivalBoardModel'

const onDisk = (url: string) => existsSync(join(process.cwd(), 'public', url))
const MOODS: GuillyMood[] = ['calm', 'nervous', 'terrified', 'ko', 'crown']

beforeEach(() => window.localStorage.clear())
afterEach(cleanup)

describe('the art', () => {
  it('🛑 every head, scene and part the code can name is a file in public/', () => {
    for (const sport of ['NFL', 'NCAAF', 'NBA', 'NCAAB', 'MLB', 'NHL', 'SOCCER', null, 'CURLING'])
      for (const mood of MOODS) expect(onDisk(guillyHead(sport, mood)), `${sport} ${mood}`).toBe(true)
    for (const s of ['square-night', 'square-dusk', 'square-dawn', 'graveyard'] as const) expect(onDisk(guillyScene(s)), s).toBe(true)
    for (const l of ['rig-back', 'rig-blade', 'rig-front', 'basket', 'stars', 'stone'] as const) expect(onDisk(guillyRig(l)), l).toBe(true)
  })

  it('the head is the league\'s own ball', () => {
    expect(['NFL', 'NCAAF', 'nba', 'NCAAB', 'MLB', 'NHL', 'SOCCER'].map((s) => guillyBall(s))).toEqual([
      'football', 'football', 'basketball', 'basketball', 'baseball', 'hockey', 'soccer',
    ])
    expect([guillyMood('safe'), guillyMood('danger'), guillyMood('chop_zone')]).toEqual(['calm', 'nervous', 'terrified'])
  })

  it('the background images the stylesheet asks for exist', () => {
    const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8')
    const urls = [...css.matchAll(/url\('(\/specialty\/guilly\/[^']+)'\)/g)].map((m) => m[1]!)
    expect(urls.length).toBeGreaterThanOrEqual(4)
    for (const u of urls) expect(onDisk(u), u).toBe(true)
    expect([guillySceneForMood('eliminated'), guillySceneForMood('chop_week'), guillySceneForMood('final'), guillySceneForMood(null)]).toEqual([
      'graveyard', 'square-night', 'square-night', 'square-dusk',
    ])
  })
})

describe('the rig', () => {
  const heads = (c: HTMLElement) => [...c.querySelectorAll('img')].map((i) => i.getAttribute('src')!).filter((s) => s.includes('/heads/'))
  it('is a picture only: every image is empty to a screen reader', () => {
    const { container } = render(<GuillyRig sport="NBA" state="down" heads={2} />)
    expect(container.firstElementChild!.getAttribute('aria-hidden')).toBe('true')
    for (const i of container.querySelectorAll('img')) expect(i.getAttribute('alt')).toBe('')
  })
  it('nobody waits under an idle blade; a double chop leaves two heads in the basket', () => {
    expect(heads(render(<GuillyRig sport="NBA" state="idle" />).container)).toEqual([])
    cleanup()
    const two = heads(render(<GuillyRig sport="NBA" state="down" heads={2} />).container).filter((s) => s.includes('basketball-ko'))
    expect(two).toHaveLength(2)
  })
})

describe('the board\'s scene', () => {
  const summary = (over: Partial<NativeBoardSummary>): NativeBoardSummary => ({
    weekOrPeriod: 6,
    myRosterId: 'a',
    dangerTiers: [
      { rosterId: 'a', displayName: 'Alpha', tier: 'safe', pointsFromChopZone: 20 },
      { rosterId: 'b', displayName: 'Bravo', tier: 'chop_zone', pointsFromChopZone: 0 },
    ],
    home: { scores: { a: 100, b: 80 }, chopped: [{ rosterId: 'me', name: 'Taco Tuesday FC', week: 5, points: 60 }] },
    ...over,
  })
  it('night once there are scores; the graveyard for the manager who is in it', () => {
    expect(boardScene(boardFromNativeSummary(summary({}))!).scene).toBe('square-night')
    expect(boardScene(boardFromNativeSummary(summary({ myRosterId: 'me' }))!).scene).toBe('graveyard')
  })
})

describe('after the draft', () => {
  it('🛑 says what happens now, with no video that was never there', () => {
    const { container } = render(<GuillotinePostDraftIntro leagueId="L1" sport="NBA" onContinue={() => {}} />)
    const card = screen.getByTestId('guilly-post-draft')
    expect(container.querySelector('video')).toBeNull()
    expect(within(card).getByRole('link', { name: 'See the Chop page' }).getAttribute('href')).toBe('/league/L1?tab=guillotine')
    expect(card.querySelector('img[src*="basketball"]')).toBeTruthy()
  })
  it('goes away once dismissed, and stays away', () => {
    const onContinue = vi.fn()
    render(<GuillotinePostDraftIntro leagueId="L1" onContinue={onContinue} />)
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))
    expect(onContinue).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('guilly-post-draft')).toBeNull()
    cleanup()
    render(<GuillotinePostDraftIntro leagueId="L1" onContinue={onContinue} />)
    expect(screen.queryByTestId('guilly-post-draft')).toBeNull()
  })
})

describe('the pages of their own', () => {
  it('have one headline and a way back to the Chop page', () => {
    render(<GuillyPage leagueId="L 1" backLabel="Back to the league" title="Decide the chop">content</GuillyPage>)
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Decide the chop'])
    expect(screen.getByRole('link', { name: 'Back to the league' }).getAttribute('href')).toBe('/league/L%201?tab=guillotine')
  })
  it('the auction and tiebreak screens are built on it, with no dark-only text utilities left to vanish in light mode', () => {
    for (const p of ['app/league/[leagueId]/chop-auction/page.tsx', 'app/league/[leagueId]/guillotine-tiebreak/page.tsx']) {
      expect(readFileSync(join(process.cwd(), p), 'utf8'), p).toContain('<GuillyPage')
    }
    for (const p of ['app/league/[leagueId]/chop-auction/page.tsx', 'components/guillotine/CommissionerTiebreakDesk.tsx', 'components/guillotine/ChopUndoCard.tsx']) {
      expect(readFileSync(join(process.cwd(), p), 'utf8'), p).not.toMatch(/text-white|bg-white\/|border-white\//)
    }
  })
})

describe('the Hall of Fame', () => {
  it('crowns the champions, with the season and points still there to read', () => {
    render(
      <HallOfFameBody
        sport="MLB"
        data={{ isEmpty: false, champions: [{ season: 2025, name: 'Blitz Brigade', pointsFor: 1432.6 }], dynasties: [], comebacks: [], longestSurvivor: null, closestEscape: null, biggestCollapse: null, dangerZoneEscapes: null, pickemLeader: null, seasonsTracked: 1, finishedSeasons: 1 } as never}
      />,
    )
    const row = screen.getByTestId('hof-champions-list').querySelector('li')!
    expect(row.querySelector('img')!.getAttribute('src')).toBe(guillyHead('MLB', 'crown'))
    expect(row.textContent).toBe('Blitz Brigade20251432.6 pts')
  })
})

describe('the league tools row', () => {
  it('a Guilly league offers no Rookie Draft Order (it has no rookie draft); the Commissioner Hub stays', () => {
    const row = <LeagueHomeActions leagueId="L1" name="Guilly" commissioner home={false} dynasty={false} sleeperBoard={false} />
    render(row)
    expect(screen.getByRole('button', { name: 'Commissioner Hub' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Rookie Draft Order' })).toBeNull()
    // The shell is what says "not a home with a rookie order" for a Guilly league, hosted here or imported.
    expect(readFileSync(join(process.cwd(), 'app/league/[leagueId]/LeagueShell.tsx'), 'utf8')).toMatch(/home=\{guillyTab === null && \[/)
  })
})

describe('text on the night scenes', () => {
  const css = readFileSync(join(process.cwd(), 'components/guillotine/guilly-moment.css'), 'utf8')
  const token = (n: string) => css.match(new RegExp(`--gcm-${n}:\\s*(#[0-9a-f]{6})`))![1]!
  const lum = (h: string) => {
    const f = (i: number) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
    return 0.2126 * f(1) + 0.7152 * f(3) + 0.0722 * f(5)
  }
  const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
  it.each(['text', 'muted', 'faint', 'ember', 'hot'])('--gcm-%s clears 4.5:1 on the dark under it and on the chopped team\'s red row', (n) => {
    // The scene's ground, and rgba(224, 64, 46, .2) over it.
    for (const ground of ['#14070b', '#3d1212']) expect(contrast(token(n), ground), `${n} on ${ground}`).toBeGreaterThanOrEqual(4.5)
  })
  it('the ink on the ember button clears it too', () => expect(contrast('#1a0703', token('ember'))).toBeGreaterThanOrEqual(4.5))
})

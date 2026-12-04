/** The redraft demo's screens, in menu order. Shared by the page (to validate the URL) and the client (to draw the menu). */
export const REDRAFT_DEMO_SCREENS = [
  { id: 'draft-day', label: 'Draft day', title: 'Draft day', blurb: 'Before the draft: the invite, the draft settings, every seat, a text reminder, and how this league scores, with the commissioner’s changes highlighted.' },
  { id: 'draft-room', label: 'Draft room', title: 'Draft room', blurb: 'The simple draft room: the clock, the board and your players. Switch between a snake and an auction draft.' },
  { id: 'league', label: 'League', title: 'League', blurb: 'This week’s matchups, the standings and the playoff picture on one page.' },
  { id: 'players', label: 'Players & waivers', title: 'Players & waivers', blurb: 'Search every player, see who the league is adding and dropping, with stats and projections on each row.' },
  { id: 'trades', label: 'Trades', title: 'Trades', blurb: 'Offers waiting on you, trades waiting on a vote, and the full history: accepted, declined and the rest.' },
  { id: 'news', label: 'News', title: 'News', blurb: 'News for this league’s sport only: injuries, trades, signings and releases, call-ups and roster moves.' },
  { id: 'dues', label: 'League dues', title: 'League dues', blurb: 'Who has paid, a step-by-step LeagueSafe setup, and a green P on every paid manager.' },
] as const

export type RedraftDemoScreen = (typeof REDRAFT_DEMO_SCREENS)[number]['id']

export function parseRedraftDemoScreen(raw: string | undefined): RedraftDemoScreen | null {
  const id = raw ?? 'draft-day'
  return REDRAFT_DEMO_SCREENS.some((s) => s.id === id) ? (id as RedraftDemoScreen) : null
}

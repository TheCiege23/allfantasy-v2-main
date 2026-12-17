/**
 * HOW a chop's released players can be had (Guilly audit, 2026-12-15): the one answer for the survivors' alert, the
 * league chat post and the commissioner's preview.
 *
 * 🛑 BOTH KNEW ONLY TWO ANSWERS, "free agents now" and "the next waiver run". A league with the live chop-night
 * auction (./chopAuction.ts) holds those players for the auction, and a league with a bye day (./byeDay.ts) settles
 * every bid the morning after it, whatever run comes first. Survivors of both were told to wait for a waiver run
 * that would not give them the players.
 *
 * Pure. ./chopClaimRouteLoad.ts decides which one a league's chop gets.
 */
export type ChopClaimRoute =
  /** Anyone can add them the moment the chop is final. */
  | { kind: 'free_agents' }
  /** They are sold one at a time in the live auction; nobody can claim them before it ends. */
  | { kind: 'auction'; startDelayMinutes: number }
  /** Bids stay open through the bye day and settle at `awardAt`. */
  | { kind: 'bye_day'; awardAt: Date }
  | { kind: 'waivers' }

/** "Tuesday at 7 AM ET". Every member reads the same line, so the league's clock is Eastern. */
export function easternClock(at: Date): string {
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...options }).format(at)
  const time = part({ hour: 'numeric', minute: '2-digit', hour12: true }).replace(/[\u202f\u00a0]/g, ' ').replace(':00', '')
  return `${part({ weekday: 'long' })} at ${time} ET`
}

/** The alert's and the chat post's sentence, after "X was chopped." */
export function chopClaimSentence(route: ChopClaimRoute): string {
  switch (route.kind) {
    case 'free_agents':
      return 'Their players are free agents now.'
    case 'auction':
      return route.startDelayMinutes > 0
        ? `Their players go up in a live auction, starting in about ${route.startDelayMinutes} minutes.`
        : 'Their players go up in a live auction now.'
    case 'bye_day':
      return `You can put in claims on their players until ${easternClock(route.awardAt)}.`
    default:
      return 'Their players hit waivers at the next waiver run.'
  }
}

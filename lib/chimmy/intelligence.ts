/** Pure routing shared by the direct answer path and model context. */
export const SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'] as const
export function sportsIn(q: string) {
  const normalized = q
    .replace(/\b(?:ncaa|college) football\b/gi, 'NCAAF')
    .replace(/\b(?:ncaa|college) basketball\b/gi, 'NCAAB')
    .replace(/\b(?:mls|premier league|la liga|champions league)\b/gi, 'SOCCER')
  return SPORTS.filter((s) => new RegExp('\\b' + s + '\\b', 'i').test(normalized))
}

export function isCareerAsk(q: string) {
  return (
    /\b(?:my|i|me)\b/i.test(q) &&
    /\b(?:career|lifetime|all[- ]time|historical record|championships? (?:have i|did i)|record (?:on|across|in) (?:allfantasy|sleeper|yahoo|espn|fantrax))\b/i.test(
      q,
    ) &&
    !/\b(?:against|head to head|my player's|his|her|player stats)\b/i.test(q)
  )
}
export function isSlateCount(q: string) {
  if (/\b(?:college|basketball|football|baseball|hockey|ncaa)\b/i.test(q) && !sportsIn(q).length) return false
  return (
    /\b(?:how many|count|number of)\b/i.test(q) &&
    /\b(?:games|fixtures|matches)\b/i.test(q) &&
    /\b(?:tonight|today|tomorrow|yesterday|last night)\b/i.test(q) &&
    !/\b(?:i|my|our|fantasy|starters?|players?|won|lost|left|remaining|live|over|under|team|league|played|against|have|starts? at|kickoffs?|score|scored|playoffs?|postponed|cancelled|watch|tv|before|after)\b/i.test(
      q,
    )
  )
}
export function helpTopic(q: string) {
  if (/\b(?:morning briefing|my daily briefing|unread alerts?|latest chimmy alerts?)\b/i.test(q))
    return 'briefing'
  if (/\b(?:password|two.factor|2fa|login security)\b/i.test(q)) return 'security'
  if (
    /\b(?:how|where|show|manage|change|edit|open|turn|disable|enable|mute|stop|set up)\b/i.test(q) &&
    /\b(?:alerts?|notifications?|push notifications?|chimmy reminders?)\b/i.test(q)
  )
    return 'notifications'
  if (
    /\b(?:connected (?:providers|platforms)|connect(?:ed|ing)? accounts?|link (?:my )?account|connect (?:my )?(?:espn|yahoo|sleeper|fantrax)|disconnect|reconnect|sync status|last sync|not syncing|isn't syncing)\b/i.test(
      q,
    )
  )
    return 'connected'
  if (/\bimport\b/i.test(q) && /\b(?:history|career|past seasons?|legacy)\b/i.test(q)) return 'legacy'
  if (
    /\b(?:my subscription|subscription tier|my subscription plan|billing|payment method|cancel (?:my )?(?:plan|subscription)|subscribe|upgrade (?:my plan|to af)|what plan|subscription plans?|chimmy limit|daily limit|answers? (?:do i have|left)|how (?:do|can) i pay)\b/i.test(
      q,
    )
  )
    return 'billing'
  if (/\btokens?\b/i.test(q) && !/\b(?:league|prize|pot|survivor|bet)\b/i.test(q)) return 'tokens'
  if (/\b(?:contact support|support ticket|customer support)\b/i.test(q)) return 'support'
  if (/\b(?:account settings|delete my account|close my account)\b/i.test(q)) return 'account'
  if (/\b(?:change|edit|update) (?:my )?(?:profile|avatar|profile picture)\b/i.test(q)) return 'profile'
  if (/\b(?:allfantasy settings|where (?:are|is) (?:my |the )?settings|settings tabs?)\b/i.test(q))
    return 'settings'
  return null
}

export function paritySummary(
  rows: { wins: number; losses: number; ties: number; pointsFor: number; pointsAgainst: number }[],
) {
  if (rows.length < 2 || rows.some((r) => r.wins + r.losses + r.ties <= 0))
    return 'Competitive balance needs a played matchup for every team.'
  const games = rows.map((r) => r.wins + r.losses + r.ties)
  const rates = rows.map((r, i) => (r.wins + r.ties / 2) / games[i]!)
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs)
  const notes = [
    'Competitive balance across ' +
      rows.length +
      ' teams. Win rate spread ' +
      (100 * spread(rates)).toFixed(1) +
      ' percentage points (ties count half).',
  ]
  if (rows.every((r) => r.pointsFor > 0))
    notes.push(
      'Points scored per matchup spread ' +
        spread(rows.map((r, i) => r.pointsFor / games[i]!)).toFixed(1) +
        '.',
    )
  if (rows.every((r) => r.pointsAgainst > 0))
    notes.push(
      'Points faced per matchup spread ' +
        spread(rows.map((r, i) => r.pointsAgainst / games[i]!)).toFixed(1) +
        '.',
    )
  if (Math.min(...games) < 4) notes.push('Small sample. Avoid rule changes on this alone.')
  notes.push('Descriptive only. Schedule and scoring differences do not establish misconduct.')
  return notes.join(' ')
}

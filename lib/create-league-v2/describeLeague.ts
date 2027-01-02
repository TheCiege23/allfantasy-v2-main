import type { SupportedSport } from './state'

const sports: Array<[RegExp, SupportedSport]> = [
  [/\b(?:nfl|football|fútbol americano)\b/, 'NFL'],
  [/\b(?:nba|basketball|baloncesto)\b/, 'NBA'],
  [/\b(?:mlb|baseball|béisbol)\b/, 'MLB'],
  [/\b(?:nhl|hockey)\b/, 'NHL'],
  [/\b(?:soccer|fútbol(?! americano))\b/, 'SOCCER'],
  [/\bncaab\b/, 'NCAAB'], [/\bncaaf\b/, 'NCAAF'],
]

/** No provider call and no generated IDs. Ambiguous requests stay in the manual wizard. */
export function describeLeague(text: string) {
  const line = text.toLowerCase().trim()
  const sport = sports.filter(([pattern]) => pattern.test(line))
  const formats = (['redraft', 'dynasty', 'keeper'] as const).filter(format => new RegExp('\\b' + format + '\\b').test(line))
  const sizes = [...line.matchAll(/\b(\d{1,3})[ -]*(?:teams?|managers?|equipos?)\b/g)]
  if (sport.length !== 1 || formats.length !== 1 || sizes.length !== 1 ||
      /\b(?:not|no|except|instead|without|or|sin|o|college|superflex|idp|guillotine|survivor|devy|salary cap|best ball)\b/.test(line)) return null
  const draft = (['auction', 'snake', 'linear'] as const).filter(kind => line.includes(kind))
  if (draft.length > 1) return null
  return {
    sport: sport[0][1], format: formats[0], count: Number(sizes[0][1]),
    draft: draft[0] ?? null,
    scoring: /\b(?:half|0\.5|medio)[ -]?ppr\b/.test(line) ? 'half' : /\bppr\b/.test(line) ? 'ppr' : null,
  }
}

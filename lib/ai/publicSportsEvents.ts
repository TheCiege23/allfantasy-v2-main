const PRIVATE_OR_ADVICE = /\b(?:my|our|fantasy|dynasty|keeper|redraft|faab|waiver claims?|trade grade|should|worth it|mi|mis|nuestro|nuestra|deberia|recomienda)\b/i
const SPORTS_CONTEXT = /\b(?:nfl|nba|mlb|nhl|ncaaf|ncaab|ncaa|nflpa|cfb|cbb|mls|fifa|baseball|b[eé]isbol|basketball|baloncesto|football|f[uú]tbol|soccer|hockey|premier league|champions league|la liga|serie a|bundesliga|quarterback|pitcher|goalkeeper|rookie)\b/i
const HEAD_COACH = /\b(?:head coach(?:es)?|coaching changes?|coach(?:ing)? hire|entrenador(?:a)? principal|cambios? de entrenador)\b/i
const OWNERSHIP = /\b(?:who owns|who (?:bought|sold)|(?:current|new|majority) owner|ownership (?:change|history|group)|sale (?:approved|closed)|duen[oa]s?|propietari[oa]s?|cambio de duen[oa])\b/i
const RETIREMENT = /\b(?:retire[ds]?|retirement|se retir[oó]|se jubila|retiro)\b/i
const DRAFT = /\b(?:real draft|draft (?:class|history|results)|drafted|(?:picked|selected)[^?]{0,75}\bdraft|(?:first|second|third|1st|2nd|3rd)[- ]round pick|draft real|seleccion[oó] en el draft|eligi[oó] en el draft)\b/i
const TRANSACTION = /\b(?:trade(?:d|s)?|trade deadline|signed|signings?|contract|transfers?|loan deal|traspasos?|traspas[oó]|fich[oó]|fichajes?|firm[oó]|contrato|cesi[oó]n)\b/i
const BREAKING = /\b(?:breaking (?:sports )?news|(?:biggest|top) (?:sports )?(?:news|stories|headlines)|(?:latest) sports (?:news|stories|headlines)|noticias deportivas|[uú]ltima hora)\b/i
const PUBLIC_SCOPE = /\b(?:sports|deport(?:e|es|ivo|ivos|iva|ivas)|real[- ]world|liga profesional|professional (?:team|league)|franchise|club|player|jugador(?:a|es|as)?)\b/i
const PUBLIC_DRAFT = /\b(?:real draft|draft real|(?:nfl|nba|nhl|mlb) draft|draft (?:de|del) (?:la )?(?:nfl|nba|nhl|mlb))\b/i
const TRADE_REPORT = /\b(?:traded|trade rumors?|trade report|did\b[^?]*\btrade|latest trades?|traded to|traspas[oó]|traspasos reales)\b/i
const REAL_TRANSACTION = /\b(?:signed|signings?|contract|transfer(?:s|red)?|loan deal|trade deadline|trades? at (?:the )?deadline|(?:get|got|was|were|been) (?:just )?traded|fich[oó]|fichajes?|firm[oó]|contrato|cesi[oó]n)\b/i

const RULES = {
  ownership: 'Distinguish an announced agreement, approval, and completed sale. State the effective date when it is verified.',
  coaching: 'Distinguish interim and permanent appointments, and name the effective or announcement date.',
  retirement: 'Distinguish an official announcement or transaction record from a published report, speculation, or inactive status.',
  draft: 'Verify the official event calendar, league, year, timezone and round. Separate lottery dates, odds, projections and confirmed order. Distinguish original and current owners, conditional picks, protections, forfeitures and swaps. Never infer ownership from standings. For traded picks, establish each ownership change from dated evidence or say which link is missing.',
  transaction: 'For unspecified sports check NFL, NBA, MLB, NHL, NCAAF, NCAAB and soccer separately. List coverage gaps explicitly. Deduplicate by player, teams, move type and effective date. Separate publication from effective date, college portal entry from commitment and loan from transfer. Never imply a complete list from partial sources. Distinguish an official signing, trade or transfer from an attributed report or rumor. Report contract terms, loan status and effective dates only where verified.',
  breaking: 'Give dated developments for the requested sports. State which requested sports you could not check. Never claim comprehensive coverage from a partial set.',
} as const

export type PublicSportsEvent = keyof typeof RULES
export const NO_VERIFIED_PUBLIC_EVENT = 'NO_VERIFIED_SPORTS_EVENT'

/** Explicit public facts only. A league selection cannot turn a fantasy trade into a real one. */
export function detectPublicSportsEvent(question: string, hasNamedTeam: () => boolean): PublicSportsEvent | null {
  if (isPrivateSportsEventQuestion(question)) return null
  question = withoutAccents(question)
  // Keep roster moves and fantasy boards out of public search, even from global chat.
  if (/\b(?:league chat|our league|league mates?|leaguemates?|faab|waivers?|mock draft|draft room|trade block|pending trades?|trade offers?|startups?|rookie draft|superflex|team in my|roster|league trades?)\b/i.test(question)) return null
  if (/\b(?:this|selected|private|in the) league\b/i.test(question)) return null
  if (/\b(?:nba|nfl|nhl|mlb)\b/i.test(question) &&
      /\b(?:lottery|draft (?:dates?|order|picks?|schedule|rounds?|time|night|start)|when (?:is|are|does).{0,48}draft|dates? of (?:the )?(?:nba|nfl|mlb|nhl) draft|picks? (?:do|does|owned|belong)|pick ownership|(?:nba|nfl|mlb|nhl) draft\s+(?:20\d{2}|date))\b/i.test(question) &&
      !/\b(?:mock|rankings?|adp|strategy|advice|recommend|targets?|value|keep|drop|pick up|prospects?)\b/i.test(question)) return 'draft'
  if (/\b(?:our|this|in the|my|private|selected) league\b|\b(?:league moves|league transactions|free agent budget|lineup|starting lineup|drops?|adds?|my team|who can i)\b/i.test(question)) return null
  const moves = /\b(?:trades|traded|released?|releases|waived|pickups?|picked up|signings?|signed|transactions?|transfers?|claimed|cuts?|portal entries|designated for assignment)\b/i.test(question)
  const roundup = /\b(?:today|yesterday|latest|tonight|this week|recent|last night)\b/i.test(question)
  if (moves && !/\b(?:offer|accept|reject|evaluate|grade|proposal|recommend|trade ideas?|worth|available|target|add|best)\b/i.test(question) &&
      ((roundup && (SPORTS_CONTEXT.test(question) || hasNamedTeam() || /\b(?:trades|transactions|across all sports)\b/i.test(question))) ||
       (SPORTS_CONTEXT.test(question) && /\b(?:released|waived|picked up|signings|transactions)\b/i.test(question)))) return 'transaction'
  if (HEAD_COACH.test(question) && (SPORTS_CONTEXT.test(question) || PUBLIC_SCOPE.test(question) || hasNamedTeam())) return 'coaching'
  if (BREAKING.test(question) && (SPORTS_CONTEXT.test(question) || PUBLIC_SCOPE.test(question))) return 'breaking'
  if (PUBLIC_DRAFT.test(question) && DRAFT.test(question)) return 'draft'
  if (!OWNERSHIP.test(question) && !RETIREMENT.test(question) && !DRAFT.test(question) && !TRANSACTION.test(question)) return null

  const teamNamed = hasNamedTeam()
  const sportNamed = SPORTS_CONTEXT.test(question)
  if (!(sportNamed || teamNamed || PUBLIC_SCOPE.test(question))) return null
  if (OWNERSHIP.test(question)) return 'ownership'
  if (RETIREMENT.test(question)) return 'retirement'
  if (DRAFT.test(question) && !TRANSACTION.test(question)) return 'draft'
  // A bare trade with two player names belongs to the fantasy trade analysis path.
  if (TRANSACTION.test(question) && (REAL_TRANSACTION.test(question) || (teamNamed && TRADE_REPORT.test(question)) || /\b(?:real[- ]world|transacciones reales)\b/i.test(question))) return 'transaction'
  return null
}

export function publicSportsEventEvidenceRules(event: PublicSportsEvent, locale: string): string {
  return [
    'Prefer official league, team, transaction, draft or competition records. Use dated and attributed credible reporting when an official record is absent.',
    RULES[event],
    'If reliable sources do not establish any part of the answer, output only ' + NO_VERIFIED_PUBLIC_EVENT + '.',
    'Respond in ' + (locale === 'es' ? 'Spanish' : 'English') + '.',
  ].join('\n')
}

export function isPrivateSportsEventQuestion(question: string): boolean {
  return PRIVATE_OR_ADVICE.test(withoutAccents(question))
}

function withoutAccents(question: string): string {
  return question.normalize('NFD').replace(/\p{M}/gu, '')
}

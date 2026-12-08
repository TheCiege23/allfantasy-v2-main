import type { SupportedSport } from '@/lib/sport-scope'

/**
 * Curated from published league box-score and fantasy glossaries. Labels use
 * the vocabulary of stats and tools Chimmy already knows.
 */
export const CHIMMY_SPORTS_SHORTHAND = {
  NFL: {
    "MNF": "Monday Night Football",
    "SNF": "Sunday Night Football",
    "TNF": "Thursday Night Football",
    "QB": "quarterback",
    "RB": "running back",
    "WR": "wide receiver",
    "TE": "tight end",
    "FLEX": "flex lineup slot",
    "SFLEX": "superflex lineup slot",
    "DST": "team defense and special teams",
    "PPR": "points per reception",
    "HPPR": "half-point per reception",
    "PPFD": "points per first down",
    "ADP": "average draft position",
    "FAAB": "free-agent acquisition budget",
    "TGT": "targets",
    "YAC": "yards after the catch",
    "ANY/A": "adjusted net yards per pass attempt",
    "TD": "touchdown",
    "RZ": "red zone",
  },
  NBA: {
    "PTS": "points",
    "REB": "rebounds",
    "AST": "assists",
    "STL": "steals",
    "BLK": "blocks",
    "TOV": "turnovers",
    "FGM": "field goals made",
    "FGA": "field goals attempted",
    "FG%": "field goal percentage",
    "FT%": "free throw percentage",
    "3PM": "three-pointers made",
    "3P%": "three-point percentage",
    "DD": "double-double",
    "TD3": "triple-double",
    "USG%": "usage percentage",
  },
  MLB: {
    "AB": "at-bats",
    "PA": "plate appearances",
    "HR": "home runs",
    "RBI": "runs batted in",
    "SB": "stolen bases",
    "AVG": "batting average",
    "OBP": "on-base percentage",
    "SLG": "slugging percentage",
    "OPS": "on-base plus slugging",
    "ERA": "earned run average",
    "WHIP": "walks plus hits per inning pitched",
    "IP": "innings pitched",
    "K/9": "strikeouts per nine innings",
    "BB/9": "walks per nine innings",
    "K": "strikeouts",
    "BB": "walks",
    "SV": "saves",
    "wRC+": "weighted runs created plus",
  },
  NHL: {
    "SOG": "shots on goal",
    "TOI": "time on ice",
    "PIM": "penalty minutes",
    "PPG": "power-play goals",
    "PPP": "power-play points",
    "SHG": "shorthanded goals",
    "GWG": "game-winning goals",
    "GAA": "goals-against average",
    "SV%": "save percentage",
    "PDO": "on-ice shooting percentage plus on-ice save percentage",
    "CORSI": "shot attempts",
    "FENWICK": "unblocked shot attempts",
    "SO": "shutouts",
    "PP": "power play",
    "PK": "penalty kill",
  },
  NCAAF: {
    "CFB": "college football",
    "FBS": "Football Bowl Subdivision",
    "FCS": "Football Championship Subdivision",
    "CFP": "College Football Playoff",
    "P4": "Power Four conferences",
    "G5": "Group of Five conferences",
    "T25": "Top 25 ranking",
    "C2C": "Campus to Canton fantasy format",
    "DEVY": "developmental dynasty fantasy format",
    "YPP": "yards per play",
    "EPA": "expected points added",
    "SP+": "SP+ opponent-adjusted efficiency rating",
  },
  NCAAB: {
    "CBB": "college basketball",
    "MBB": "men's college basketball",
    "WBB": "women's college basketball",
    "NET": "NCAA Evaluation Tool ranking",
    "SOS": "strength of schedule",
    "Q1": "Quadrant 1 games or results",
    "RPI": "Ratings Percentage Index",
    "S16": "Sweet Sixteen",
    "E8": "Elite Eight",
    "F4": "Final Four",
  },
  SOCCER: {
    "xG": "expected goals",
    "xA": "expected assists",
    "xGA": "expected goals against",
    "xGI": "expected goal involvement",
    "GD": "goal difference",
    "CS": "clean sheet",
    "GK": "goalkeeper",
    "VAR": "video assistant referee",
    "FPL": "Fantasy Premier League",
    "SOT": "shots on target",
  },
} as const satisfies Record<SupportedSport, Record<string, string>>

// An abbreviation belongs to just one of the seven catalog groups, but may
// have additional meanings (or the same meaning) in other sports.
type Code = { [Sport in SupportedSport]: keyof typeof CHIMMY_SPORTS_SHORTHAND[Sport] }[SupportedSport]
type Meaning = { sport: SupportedSport; full: string }
type Match = { abbreviation: Code; meanings: Meaning[] }

const BASKETBALL_CODES = [
  'PTS', 'REB', 'AST', 'STL', 'BLK', 'TOV', 'FGM', 'FGA',
  'FG%', 'FT%', '3PM', '3P%', 'DD', 'TD3', 'USG%',
] as const

const ALIASES: Partial<Record<Code, string[]>> = {
  MNF: ['M.N.F.'], SNF: ['S.N.F.'], TNF: ['T.N.F.'],
  RB: ['RBs'], WR: ['WRs'], QB: ['QBs'], TE: ['TEs'], TD: ['TDs'],
  SFLEX: ['S-FLEX', 'superflex'], DST: ['D/ST', 'D-ST'], HPPR: ['half PPR', 'half-PPR'],
  TGT: ['TGTs'], PPR: ['full PPR'], RBI: ['RBIs'], HR: ['HRs'],
  WHIP: ['WHIPs'], 'wRC+': ['wRC plus'], C2C: ['campus-to-canton'],
  T25: ['AP25', 'AP Top 25'], Q1: ['Quad 1'], S16: ['Sweet 16'],
  xG: ['xGs'], 'SV%': ['SV pct', 'save pct'], VAR: ['V.A.R.'],
}

// These look like ordinary words, single characters, or unrelated acronyms.
// Require explicit sports context (or an isolated definition request).
const CONTEXT_ONLY = new Set<Code>([
  'AB', 'PA', 'HR', 'SB', 'AVG', 'IP', 'ERA', 'K', 'BB', 'SV', 'SO',
  'PP', 'PK', 'CS', 'GK', 'VAR', 'NET', 'GD', 'DD', 'RZ', 'SFLEX', 'FLEX', 'Q1',
])
const UPPERCASE_IN_CONTEXT = new Set<Code>(['SO', 'NET', 'ERA', 'IP', 'K', 'PA', 'BB', 'CS', 'FLEX', 'VAR'])

const ADDITIONAL: Partial<Record<Code, Meaning[]>> = {
  PPG: [
    { sport: 'NBA', full: 'points per game' }, { sport: 'NCAAB', full: 'points per game' },
    { sport: 'NFL', full: 'points per game (fantasy points per game in a fantasy context)' },
    { sport: 'NCAAF', full: 'points per game' },
  ],
  PK: [{ sport: 'SOCCER', full: 'penalty kick' }],
  PA: [{ sport: 'NFL', full: 'points against in standings; pass attempts in a passing stat line' }],
  SB: [{ sport: 'NFL', full: 'Super Bowl' }],
  K: [{ sport: 'NFL', full: 'kicker' }],
  SO: [{ sport: 'MLB', full: 'strikeouts' }],
  SV: [{ sport: 'NHL', full: 'saves' }, { sport: 'SOCCER', full: 'saves' }],
  SOG: [{ sport: 'SOCCER', full: 'shots on goal' }],
  SOS: [{ sport: 'NCAAF', full: 'strength of schedule' }, { sport: 'NFL', full: 'strength of schedule' }],
  T25: [{ sport: 'NCAAB', full: 'Top 25 ranking' }],
  Q1: [{ sport: 'NBA', full: 'first quarter' }, { sport: 'NFL', full: 'first quarter' },
    { sport: 'NCAAF', full: 'first quarter' }],
  EPA: [{ sport: 'NFL', full: 'expected points added' }],
}

const SPORTS: Array<[SupportedSport, RegExp]> = [
  ['NCAAF', /\b(?:ncaaf|cfb|college football|fbs|fcs|cfp)\b/i],
  ['NCAAB', /\b(?:ncaab|cbb|college basketball|march madness|mbb|wbb)\b/i],
  ['NFL', /\b(?:nfl|professional football|mnf|snf|tnf)\b/i],
  ['NBA', /\b(?:nba|pro basketball)\b/i],
  ['MLB', /\b(?:mlb|baseball|b[eé]isbol|pitch(?:er|ing)|batter|hitter|at[- ]bats?)\b/i],
  ['NHL', /\b(?:nhl|hockey|goalie|power play)\b/i],
  ['SOCCER', /\b(?:soccer|f[uú]tbol|fifa|mls|premier league|champions league|fpl)\b/i],
]

const gloss = new Map<Code, Meaning[]>()
for (const [sport, terms] of Object.entries(CHIMMY_SPORTS_SHORTHAND) as Array<[SupportedSport, Record<string, string>]>) {
  for (const [term, full] of Object.entries(terms)) {
    const code = term as Code
    gloss.set(code, [{ sport, full }, ...(ADDITIONAL[code] ?? [])])
  }
}
for (const code of BASKETBALL_CODES) {
  const meanings = gloss.get(code)!
  meanings.push({ sport: 'NCAAB', full: meanings[0]!.full })
}

const keyOf = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
const abbreviations = new Map<string, Code>()
for (const code of gloss.keys()) {
  for (const alias of [code, ...(ALIASES[code] ?? [])]) abbreviations.set(keyOf(alias), code)
}
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')
const tokens = [...abbreviations.keys()].sort((a, b) => b.length - a.length).map(escapeRegex)
const TOKEN_PATTERN = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${tokens.join('|')})(?![\\p{L}\\p{N}_])`, 'giu')

const DEFINITION = /^\s*[¿¡]?(?:(?:what\s+(?:does|is|are)|define|explain)\s+(.+?)(?:\s+(?:mean|stand for))?|(?:qu[eé]\s+(?:significa|es|son)|define|explica)\s+(.+?)|(.+?)\s+(?:meaning|definition))\s*[?!.]*\s*$/i

function definitionCode(question: string): Code | undefined {
  const query = DEFINITION.exec(question)
  const term = (query?.[1] ?? query?.[2] ?? query?.[3])?.replace(/^[`"'“‘]|[`"'”’]$/g, '')
  if (!term) return undefined
  // Allow a direct "what does PK mean in hockey?" as well as the isolated form.
  const base = term.replace(/\s+(?:(?:mean|stand for)\s+)?(?:in|en)\s+[^?!.]+$/i, '')
  return abbreviations.get(keyOf(base))
}

function one(sports: SupportedSport[]): SupportedSport | undefined {
  return sports.length === 1 ? sports[0] : undefined
}

export function interpretChimmyShorthand(question: string, selectedSport?: SupportedSport | null) {
  const requestedDefinition = definitionCode(question)
  const explicit = SPORTS.filter(([, pattern]) => pattern.test(question)).map(([sport]) => sport)
  const hits = [...question.matchAll(TOKEN_PATTERN)].flatMap(([matched]) => {
    const code = abbreviations.get(keyOf(matched))
    return code ? [{ code, uppercase: matched === matched.toUpperCase() }] : []
  })

  let compatible: SupportedSport[] | undefined
  for (const code of new Set(hits.map((hit) => hit.code))) {
    if (CONTEXT_ONLY.has(code)) continue
    const candidates = gloss.get(code)!.map((meaning) => meaning.sport)
    compatible = compatible ? compatible.filter((sport) => candidates.includes(sport)) : candidates
  }

  const explicitSport = one(explicit)
  const distinctSport = explicit.length <= 1 ? (explicitSport ?? one(compatible ?? [])) : undefined
  const candidateSports = explicit.length ? explicit : [distinctSport ?? selectedSport]
  const matches = [...new Set(hits.filter(({ code, uppercase }) =>
    !CONTEXT_ONLY.has(code)
    || (code === requestedDefinition && (!UPPERCASE_IN_CONTEXT.has(code) || uppercase || explicit.length > 0))
    || ((!UPPERCASE_IN_CONTEXT.has(code) || uppercase) && gloss.get(code)!.some(({ sport }) => candidateSports.includes(sport))),
  ).map(({ code }) => code))]
  const inferredSport = matches.length ? distinctSport : undefined
  const interpreted = matches.map((abbreviation): Match => {
    const meanings = gloss.get(abbreviation)!
    // Explicit game/sport words win. Then use the selected league to resolve
    // collisions; a distinctive term like WHIP may still refer to another sport.
    const context = explicitSport ?? inferredSport ?? (explicit.length ? null : selectedSport)
    const filtered = context ? meanings.filter((meaning) => meaning.sport === context) : []
    return { abbreviation, meanings: filtered.length ? filtered : meanings }
  })
  const definition = interpreted.find((term) => term.abbreviation === requestedDefinition)
  return { matches: interpreted, inferredSport, hasExplicitSport: explicit.length > 0, definition }
}

export function isChimmyShorthandDefinition(question: string): boolean {
  return interpretChimmyShorthand(question).definition !== undefined
}

export function renderChimmyShorthandDefinition(match: Match, locale?: string): string {
  const meanings = [...new Set(match.meanings.map((meaning) => meaning.full))]
  if (meanings.length === 1) return locale === 'es'
    ? `${match.abbreviation} significa **${meanings[0]}**.`
    : `${match.abbreviation} means **${meanings[0]}**.`
  const list = match.meanings.map(({ sport, full }) => `- **${sport}** · ${full}`).join('\n')
  return locale === 'es'
    ? `${match.abbreviation} tiene varios significados según el deporte. ¿A cuál te refieres?\n\n${list}`
    : `${match.abbreviation} has several meanings. Which sport do you mean?\n\n${list}`
}

export function buildChimmyShorthandPrompt(matches: Match[]): string | undefined {
  if (!matches.length) return undefined
  const details = matches.slice(0, 10).map(({ abbreviation, meanings }) =>
    `- ${abbreviation} → ${meanings.map(({ sport, full }) => `${sport}: ${full}`).join(' / ')}`)
  return [
    'Sports shorthand in the current question. Use these meanings for sport and tool selection.',
    'When multiple meanings remain and the distinction matters, ask which sport or use clear conversation context. These terms do not establish scores, stats, or permissions.',
    ...details,
  ].join('\n')
}

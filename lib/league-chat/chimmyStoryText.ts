/**
 * Chimmy's automatic posts in Spanish: the weekly recap and awards, the season recap, and the playoff,
 * championship and lower-bracket stories. PURE and client-safe.
 *
 * A league chat row is stored once, in English, for the whole league, so each Spanish reader's copy is made
 * from the stored lines (`leaguePostText`). Every line matched here is one the app wrote:
 *   weekly_awards  weeklyRecapMoment.ts, recapAwards.ts, nativeWeeklyRecap.ts, nativeRecapStorylines.ts,
 *                  lib/redraft/weeklyStorylineBuild.ts
 *   season_recap   lib/season-recap/seasonRecapPresentation.ts
 *   playoff_story  lib/redraft/playoffStoryBuilder.ts
 * A sentence changed there is changed here: `__tests__/league-chat/chimmy-stories-spanish.test.ts` builds the
 * posts with those writers and fails on any English left over.
 *
 * It works LINE BY LINE. A commissioner can edit a recap before it is posted (lib/recap-review), and a line
 * they rewrote is theirs: it matches nothing and is shown as written. Names are never touched.
 */
import { kothRoundName } from '@/lib/king-of-the-hill/homeMessages'
import { recapCardMessages } from '@/lib/core-app/messages/chatActivity'
import { messagesFor } from '@/lib/i18n/messages'

/** Null from a rule means "not that sentence after all", and the next rule is tried. */
type Rule = [RegExp, (...groups: string[]) => string | null]

function byRule(rules: readonly Rule[], text: string): string | null {
  for (const [pattern, say] of rules) {
    const m = pattern.exec(text)
    const said = m && say(...(m.slice(1) as string[]))
    if (said) return said
  }
  return null
}

const N = String.raw`-?\d+(?:\.\d+)?`
const SCORE = `${N}-${N}`
const REC = String.raw`\d+-\d+(?:-\d+)?`
const WHEN = String.raw`(last season|in \d+)`
/** "beat X 120.4-101.2", as `resultPhrase` writes it. Read by `result`. */
const RESULT = String.raw`((?:beat|tied) .+)`
/** One line's whole pattern. */
const line = (source: string) => new RegExp(`^${source}$`)

const when = (words: string) => (words === 'last season' ? 'la temporada pasada' : words.replace('in ', 'en '))
const at = (record: string | undefined) => (record ? ` (${record})` : '')

// ── Names ────────────────────────────────────────────────────────────────────────────────────────

/** "3-seed Rally Caps" → "Rally Caps (cabeza de serie 3)", with the record beside it when there is one. */
function tag(text: string, record?: string): string {
  const seeded = /^(\d+)-seed (.+)$/.exec(text)
  const extra = [seeded && `cabeza de serie ${seeded[1]}`, record].filter(Boolean).join(', ')
  return `${seeded ? seeded[2] : text}${extra ? ` (${extra})` : ''}`
}

/**
 * "A, B and C" with its last joint in Spanish. A team can be called "Salt and Pepper", so where there is more
 * than one " and " the joint is the one a known name confirms, and with none confirmed the list stays as it is.
 */
function joined(list: string, known: ReadonlySet<string>): string {
  if (known.has(list)) return list
  const joints: number[] = []
  for (let i = list.indexOf(' and '); i >= 0; i = list.indexOf(' and ', i + 1)) joints.push(i)
  const after = (i: number) => known.has(list.slice(i + 5))
  const before = (i: number) => known.has(list.slice(0, i)) || known.has(list.slice(0, i).split(', ').pop()!)
  const joint = joints.length === 1 ? joints[0] : joints.find((i) => after(i) && before(i)) ?? joints.find((i) => after(i) || before(i))
  return joint == null ? list : `${list.slice(0, joint)} y ${list.slice(joint + 5)}`
}

const many = (list: string, known: ReadonlySet<string>) => !known.has(list) && / and |, /.test(list)

// ── The playoffs ─────────────────────────────────────────────────────────────────────────────────

function roundName(name: string): string {
  const lower = /^(Consolation|Toilet Bowl) (Final|Semifinal|Round (\d+))$/i.exec(name)
  if (lower) {
    const what = lower[3] ? `Ronda ${lower[3]}` : /^final$/i.test(lower[2]!) ? 'Final' : 'Semifinales'
    return `${what} ${/^toilet/i.test(lower[1]!) ? 'del Toilet Bowl' : 'de consolación'}`
  }
  if (/^third[- ]place( game)?$/i.test(name)) return 'Partido por el tercer lugar'
  return kothRoundName(name, 'es')
}

/** The next round inside a sentence: "avanza [a las semifinales]", "[Siguen las semifinales]: …". */
function nextRound(name: string): { to: string; next: string } {
  if (name === 'final') return { to: 'a la final', next: 'Sigue la final' }
  if (/^semifinals?$/.test(name)) return { to: 'a las semifinales', next: 'Siguen las semifinales' }
  if (/^quarterfinals?$/.test(name)) return { to: 'a los cuartos de final', next: 'Siguen los cuartos de final' }
  const round = /^round (\d+)$/.exec(name)
  if (round) return { to: `a la ronda ${round[1]}`, next: `Sigue la ronda ${round[1]}` }
  return { to: `a ${name}`, next: `Sigue ${name}` }
}

const TIED = line(String.raw`tied (.+) (${SCORE}) and went through as the higher seed`)
const BEAT = line(String.raw`beat (.+) (${SCORE})( in the series)?`)

function result(text: string): string | null {
  const tied = TIED.exec(text)
  if (tied) return `empató con ${tied[1]} ${tied[2]} y pasó por tener mejor siembra`
  const beat = BEAT.exec(text)
  return beat && `venció a ${beat[1]} ${beat[2]}${beat[3] ? ' en la serie' : ''}`
}

/** `say` with the result in Spanish, or null when what stands there is not one. */
const withResult = (text: string, say: (spanish: string) => string): string | null => {
  const spanish = result(text)
  return spanish && say(spanish)
}

const bracket = (name: string) => (name === 'consolation' ? 'cuadro de consolación' : 'cuadro del Toilet Bowl')
const FIRST_PICK = 'la primera selección de la próxima temporada'
const PICK = 'next season’s No\\. 1 pick'
const ONWARD = '(is (?:back )?in the final|is still alive)'
const onward = (words: string) => (words === 'is still alive' ? 'sigue con vida' : 'está en la final')

/** One sentence, or the two or three that always go together, of a story's summary or a "Storyline:" line. */
const storySentences = (known: ReadonlySet<string>): Rule[] => [
  // The championship.
  [line(String.raw`(.+) reached the final ${WHEN} and lost it\. This time \1 finished the job: a redemption story with a title at the end\.`), (n, w) =>
    `${n} llegó a la final ${when(w)} y la perdió. Esta vez ${n} terminó el trabajo: una historia de redención con título al final.`],
  [line(String.raw`(.+) has now won (\d+) titles in a row\. That is a dynasty\.`), (n, titles) => `${n} ya ganó ${titles} títulos seguidos. Eso es una dinastía.`],
  [line(String.raw`(.+) won it ${WHEN} and won it again\. Back-to-back champion\.`), (n, w) => `${n} ganó el título ${when(w)} y lo volvió a ganar. Dos campeonatos seguidos.`],
  [line(String.raw`(.+) finished last ${WHEN}(?: at (${REC}))?\. One season later \1 is the champion: worst to first\.`), (n, w, rec) =>
    `${n} terminó en último lugar ${when(w)}${at(rec)}. Una temporada después, ${n} es el campeón: del último puesto al primero.`],
  [line(String.raw`(.+) had not won it since (\d+)\. The drought is over\.`), (n, year) => `${n} no ganaba el título desde ${year}. Se acabó la sequía.`],
  [line(String.raw`(.+?) played (\d+) seasons in (.+) without a title\. The wait is over\.`), (n, seasons, league) =>
    `${n} jugó ${seasons} temporadas en ${league} sin ganar un título. Se acabó la espera.`],
  [line(String.raw`This is the first title (.+) has won in (.+)\.`), (n, league) => `Es el primer título que ${n} gana en ${league}.`],
  [line(String.raw`(.+) came in as the (\d+) seed out of (\d+) and won every round\. A Cinderella run all the way to the title\.`), (n, seed, field) =>
    `${n} entró como cabeza de serie ${seed} de ${field} y ganó todas las rondas. Una historia de Cenicienta hasta el título.`],
  [line(String.raw`(.+) sat in last place after Week (\d+) at (${REC})\. \1 ends the season as champion\.`), (n, week, rec) =>
    `${n} estaba en último lugar tras la semana ${week} (${rec}). ${n} termina la temporada como campeón.`],
  [line(String.raw`The final was a rematch of the one played ${WHEN}, and this time (.+) beat (.+)\.`), (w, a, b) =>
    `La final fue la revancha de la que se jugó ${when(w)}, y esta vez ${a} venció a ${b}.`],
  [line(String.raw`The final was a rematch of the one played ${WHEN}, and (.+) beat (.+) again\.`), (w, a, b) =>
    `La final fue la revancha de la que se jugó ${when(w)}, y ${a} volvió a vencer a ${b}.`],
  [line(String.raw`(.+) was the top seed(?: at (${REC}))? and backed it up with the title\.`), (n, rec) => `${n} era el primer cabeza de serie${at(rec)} y lo confirmó con el título.`],
  [line(String.raw`(.+) is the first champion of (.+)\.`), (n, league) => `${n} es el primer campeón de ${league}.`],
  [line(String.raw`(.+) is the (\d{4}) champion of (.+)\.`), (n, year, league) => `${n} es el campeón de ${league} en ${year}.`],
  [line(String.raw`(.+?) ${RESULT} to win the (\d{4}) (.+) title\.`), (n, res, year, league) => withResult(res, (r) => `${n} ${r} y ganó el título de ${league} en ${year}.`)],
  [line(String.raw`(.+) has now lost the final two seasons running\.`), (n) => `${n} ya perdió la final dos temporadas seguidas.`],
  [line(String.raw`(.+) won it ${WHEN} and fell one game short of a repeat\.`), (n, w) => `${n} ganó el título ${when(w)} y se quedó a un partido de repetirlo.`],
  // A round on the way there.
  [line(String.raw`(.+) made it to the championship ${WHEN} and lost\. Now \1 is back in the final: this is the redemption story\.`), (n, w) =>
    `${n} llegó a la final ${when(w)} y perdió. Ahora ${n} está de vuelta en la final: esta es la historia de redención.`],
  [line(String.raw`(.+) lost the final ${WHEN}\. The redemption run is still alive after this round\.`), (n, w) =>
    `${n} perdió la final ${when(w)}. Su camino a la redención sigue vivo después de esta ronda.`],
  [line(String.raw`(.+) won the title ${WHEN} and is one win from doing it again\.`), (n, w) => `${n} ganó el título ${when(w)} y está a una victoria de repetirlo.`],
  [line(String.raw`(.+) won the title ${WHEN} and the defense goes on\.`), (n, w) => `${n} ganó el título ${when(w)} y lo sigue defendiendo.`],
  [line(String.raw`(.+) finished last ${WHEN}(?: at (${REC}))?\. This season \1 went from last to the playoffs and (is now in the final|is still winning)\.`), (n, w, rec, now) =>
    `${n} terminó en último lugar ${when(w)}${at(rec)}. Esta temporada, ${n} pasó del último puesto a los playoffs y ${now === 'is still winning' ? 'sigue ganando' : 'ya está en la final'}.`],
  [line(String.raw`(.+) finished last ${WHEN}(?: at (${REC}))? and went from last to the playoffs this season\. The run ends here\.`), (n, w, rec) =>
    `${n} terminó en último lugar ${when(w)}${at(rec)} y esta temporada pasó del último puesto a los playoffs. El camino termina aquí.`],
  [line(String.raw`The top seed is out\. (.+?)(?: went (${REC}) in the regular season and)? lost to (.+)\.`), (n, rec, winner) =>
    `El primer cabeza de serie quedó fuera. ${n}${rec ? ` terminó ${rec} en la temporada regular y` : ''} perdió contra ${tag(winner)}.`],
  [line(String.raw`(.+) won the title ${WHEN}\. There will be a new champion: (.+) ended the defense\.`), (n, w, winner) =>
    `${n} ganó el título ${when(w)}. Habrá nuevo campeón: ${winner} acabó con la defensa.`],
  [line(String.raw`(.+) came in as the (\d+) seed out of (\d+) and ${ONWARD} after beating the (\d+) seed\.`), (n, seed, field, now, other) =>
    `${n} entró como cabeza de serie ${seed} de ${field} y ${onward(now)} tras vencer al cabeza de serie ${other}.`],
  [line(String.raw`(.+) has not won the title since (\d+) and is one win away\.`), (n, year) => `${n} no gana el título desde ${year} y está a una victoria.`],
  [line(String.raw`(.+?) has played (\d+) seasons in (.+) without a title and is one win away from the first\.`), (n, seasons, league) =>
    `${n} lleva ${seasons} temporadas en ${league} sin ganar un título y está a una victoria del primero.`],
  [line(String.raw`(.+) had never made the playoffs in (.+)\. First appearance, first win\.`), (n, league) =>
    `${n} nunca había llegado a los playoffs en ${league}. Primera aparición, primera victoria.`],
  [line(String.raw`(.+) sat in last place after Week (\d+) at (${REC}) and ${ONWARD}\.`), (n, week, rec, now) =>
    `${n} estaba en último lugar tras la semana ${week} (${rec}) y ${onward(now)}.`],
  [line(String.raw`(.+) lost the final ${WHEN} and will not get another shot at it this season\.`), (n, w) =>
    `${n} perdió la final ${when(w)} y esta temporada no tendrá otra oportunidad.`],
  [line(String.raw`The final is a rematch of the one played ${WHEN}, when (.+) beat (.+)\.`), (w, a, b) =>
    `La final es la revancha de la que se jugó ${when(w)}, cuando ${a} venció a ${b}.`],
  [line(String.raw`(.+?) ${RESULT} as the lower seed\.`), (n, res) => withResult(res, (r) => `${n} ${r} con peor siembra.`)],
  [line(String.raw`(.+?) ${RESULT}, a margin of (${N})\.`), (n, res, margin) => withResult(res, (r) => `${n} ${r}, por solo ${margin}.`)],
  [line(String.raw`(.+) moves? on(?: to the (.+))?\.`), (names, next) =>
    `${joined(names, known)} ${many(names, known) ? 'avanzan' : 'avanza'}${next ? ` ${nextRound(next).to}` : ''}.`],
  // The lower bracket.
  [line(String.raw`(.+) lost the Toilet Bowl final to (.+), (${SCORE}), and finishes last( and takes ${PICK})?\.`), (n, winner, score, pick) =>
    `${n} perdió la final del Toilet Bowl contra ${winner}, ${score}, y termina en último lugar${pick ? `, pero se lleva ${FIRST_PICK}` : ''}.`],
  [line(String.raw`(.+) escapes last place and takes ${PICK}\.`), (n) => `${n} se salva del último lugar y se lleva ${FIRST_PICK}.`],
  [line(String.raw`(.+?) ${RESULT} to win the consolation bracket( and ${PICK})?\.`), (n, res, pick) =>
    withResult(res, (r) => `${n} ${r} y ganó el cuadro de consolación${pick ? ` y ${FIRST_PICK}` : ''}.`)],
  [line(String.raw`(.+?) ${RESULT} to finish third\.`), (n, res) => withResult(res, (r) => `${n} ${r} y terminó en tercer lugar.`)],
  [line(String.raw`(.+) went in as a top seed and is playing in the (toilet bowl|consolation) bracket\.`), (n, where) =>
    `${tag(n)} entró entre los primeros cabezas de serie y juega en el ${bracket(where)}.`],
  // Last: any other sentence that ends in a result.
  [line(String.raw`(.+?) ${RESULT}\.`), (n, res) => withResult(res, (r) => `${n} ${r}.`)],
]

/**
 * A summary: sentences run together. A name can end in a full stop ("St. Louis"), so a sentence ends where a
 * rule says one does, trying the shortest first. Null unless every one of them is known.
 */
function sentences(text: string, rules: readonly Rule[]): string | null {
  const ends = [...text.matchAll(/\.(?= |$)/g)].map((m) => m.index + 1)
  const dead = new Set<number>()
  const from = (start: number): string[] | null => {
    if (start >= text.length) return []
    if (dead.has(start)) return null
    for (const end of ends) {
      if (end <= start) continue
      const said = byRule(rules, text.slice(start, end))
      const rest = said == null ? null : from(end + 1)
      if (said != null && rest) return [said, ...rest]
    }
    dead.add(start)
    return null
  }
  return from(0)?.join(' ') ?? null
}

const CHAMPION_HEADLINES: Rule[] = [
  [line('Redemption: (.+) wins the title'), (n) => `Redención: ${n} gana el título`],
  [line(String.raw`Dynasty: (.+) wins a (\d+)(?:st|nd|rd|th) straight title`), (n, k) => `Dinastía: ${n} gana su ${k}.º título seguido`],
  [line('Back to back: (.+) repeats as champion'), (n) => `Dos seguidos: ${n} repite como campeón`],
  [line('Worst to first: (.+) wins the title'), (n) => `Del último al primero: ${n} gana el título`],
  [line('The wait is over: (.+) wins the title'), (n) => `Se acabó la espera: ${n} gana el título`],
  [line('First title: (.+) is the champion'), (n) => `Primer título: ${n} es el campeón`],
  [line('Cinderella champion: (.+) wins it all'), (n) => `Campeón Cenicienta: ${tag(n)} lo gana todo`],
  [line('From last place to champion: (.+)'), (n) => `Del último lugar a campeón: ${n}`],
  [line('Rematch: (.+) beats (.+) for the title'), (a, b) => `Revancha: ${a} vence a ${b} por el título`],
  [line('(.+) finishes the job as the top seed'), (n) => `${n} cumple como primer cabeza de serie`],
  [line(String.raw`(.+) wins the (\d{4}) title`), (n, year) => `${n} gana el título de ${year}`],
]

const roundHeadlines = (known: ReadonlySet<string>): Rule[] => [
  [line('(.+) is back in the final'), (n) => `${n} está de vuelta en la final`],
  [line('(.+) keeps the redemption run alive'), (n) => `${n} mantiene viva su redención`],
  [line('(.+) is one win from a repeat'), (n) => `${n} está a una victoria de repetir el título`],
  [line('(.+) keeps the title defense alive'), (n) => `${n} sigue defendiendo el título`],
  [line('From last place to the final: (.+)'), (n) => `Del último lugar a la final: ${n}`],
  [line('From last place to a playoff win: (.+)'), (n) => `Del último lugar a ganar en playoffs: ${n}`],
  [line('(.+) went from last place to the playoffs'), (n) => `${n} pasó del último lugar a los playoffs`],
  [line('(.+) knocks out top seed (.+)'), (a, b) => `${tag(a)} elimina al primer cabeza de serie, ${b}`],
  [line('(.+) ends the title defense of (.+)'), (a, b) => `${a} acaba con la defensa del título de ${b}`],
  [line('Cinderella: (.+) takes down (.+)'), (a, b) => `Cenicienta: ${tag(a)} derriba a ${tag(b)}`],
  [line('(.+) gets a shot at ending the drought'), (n) => `${n} tendrá la oportunidad de acabar con la sequía`],
  [line('(.+) wins in a first playoff appearance'), (n) => `${n} gana en su primera aparición en playoffs`],
  [line('(.+) ends the redemption run of (.+)'), (a, b) => `${a} frena la redención de ${b}`],
  [line('Rematch: (.+) meet in the final again'), (pair) => `Revancha: ${joined(pair, known)} se vuelven a ver en la final`],
  [line('(.+) finishes last'), (n) => `${n} termina en último lugar`],
  [line('(.+) wins the consolation bracket'), (n) => `${n} gana el cuadro de consolación`],
  [line('(.+) takes third place'), (n) => `${n} se queda con el tercer lugar`],
  [line('(.+) drops to the (toilet bowl|consolation) bracket'), (n, where) => `${tag(n)} cae al ${bracket(where)}`],
  [line('(.+) stays out of the cellar'), (n) => `${n} se aleja del último lugar`],
  [line('(.+) moves on'), (n) => `${n} avanza`],
  [line('(.+) advances?'), (names) => `${joined(names, known)} ${many(names, known) ? 'avanzan' : 'avanza'}`],
  [line('(.+) upsets (.+)'), (a, b) => `${tag(a)} da la sorpresa ante ${tag(b)}`],
  [line('(.+) survives (.+)'), (a, b) => `${a} sobrevive ante ${b}`],
  [line('(.+) rolls past (.+)'), (a, b) => `${a} arrolla a ${b}`],
]

const STORY_RESULT = line(String.raw`(.+?): (.+?) ${RESULT}`)

function storyLines(known: ReadonlySet<string>): Rule[] {
  const said = storySentences(known)
  const headlines = roundHeadlines(known)
  return [
    ...CHAMPION_HEADLINES,
    [line(String.raw`Champion: (.+?)(?: \((${REC})\))?`), (n, rec) => `Campeón: ${tag(n, rec)}`],
    [line(String.raw`Runner-up: (.+?)(?: \((${REC})\))?`), (n, rec) => `Subcampeón: ${tag(n, rec)}`],
    [line('Path to the title: (.+)'), (path) => {
      const steps = path.split('; ').map((step) => {
        const [, round, how] = /^(.+?): (.+)$/.exec(step) ?? []
        const spanish = how === 'bye' ? 'descanso' : how && result(how)
        return round && spanish ? `${roundName(round)}: ${spanish}` : null
      })
      return steps.includes(null) ? null : `Camino al título: ${steps.join('; ')}`
    }],
    [line('Storyline: (.+)'), (text) => {
      const spanish = sentences(text, said)
      return spanish && `Historia: ${spanish}`
    }],
    [line(String.raw`Regular season: (.+) went (${REC}) with (${N}) points`), (n, rec, pts) => `Temporada regular: ${n} terminó ${rec} con ${pts} puntos`],
    [line('Next, the (.+?): (.+)'), (next, games) => `${nextRound(next).next}: ${games}`],
    [line('Still alive: (.+)'), (names) => `${many(names, known) ? 'Siguen' : 'Sigue'} con vida: ${joined(names, known)}`],
    [line('Eliminated: (.+)'), (names) => `${many(names, known) ? 'Eliminados' : 'Eliminado'}: ${joined(names, known)}`],
    [STORY_RESULT, (round, n, res) => withResult(res, (r) => `${round === 'Third place' ? 'Tercer lugar' : roundName(round)}: ${tag(n)} ${r}`)],
    [line('(.+?): (.+)'), (round, headline) => {
      const spanish = byRule(headlines, headline)
      return spanish && `${roundName(round)}: ${spanish}`
    }],
    [line(String.raw`(.+\.)`), (summary) => sentences(summary, said)],
  ]
}

/** The names the post itself gives beyond doubt: the two sides of each result line. */
function storyNames(lines: readonly string[]): Set<string> {
  const names = new Set<string>()
  for (const text of lines) {
    const m = STORY_RESULT.exec(text)
    const other = m && (TIED.exec(m[3]!) ?? BEAT.exec(m[3]!))
    if (!m || !other) continue
    names.add(m[2]!.replace(/^\d+-seed /, ''))
    names.add(other[1]!)
  }
  return names
}

// ── The week ─────────────────────────────────────────────────────────────────────────────────────

const AWARDS = messagesFor(recapCardMessages, 'es')
const SCORE_AWARDS: Record<string, string | undefined> = {
  'Boom of the week': AWARDS.boom,
  'Bust of the week': AWARDS.bust,
  'Tough-luck loss': AWARDS.toughLuck,
  'Lucky win': AWARDS.luckyWin,
}

const EXTRA_REASONS: Record<string, string | undefined> = {
  "last week's top scorer": 'el máximo anotador de la semana pasada',
  "last week's median team": 'el equipo mediano de la semana pasada',
  "this week's highest projected team": 'el equipo con mejor proyección de esta semana',
  'drawn for week 1': 'por sorteo para la semana 1',
  'extra matchup': 'partido extra',
}

const WEEK_RESULT = line(String.raw`(.+?) (${N}) (def\.|tied) (.+) (${N})(?: — extra matchup \((.+): (.+?)\))?`)

const weekLines = (known: ReadonlySet<string>): Rule[] => [
  [line(String.raw`📺 Week (\d+) recap — (.+) \((\d+)\)`), (week, league, season) => `📺 Resumen de la semana ${week}: ${league} (${season})`],
  [line(String.raw`(\S+) Results`), (emoji) => `${emoji} Resultados`],
  [WEEK_RESULT, (a, x, how, b, y, extra, why) => {
    const tail = extra ? ` — partido extra (${extra}: ${EXTRA_REASONS[why!] ?? why})` : ''
    return `${a} ${x} ${how === 'tied' ? 'empató con' : 'venció a'} ${b} ${y}${tail}`
  }],
  [line('📈 Top of the table: (.+)'), (table) => `📈 Lo más alto de la clasificación: ${table}`],
  // The awards: the same names as the cards drawn under a recap.
  [line('🏆 Weekly awards'), () => `🏆 ${AWARDS.weeklyAwards}`],
  [line(String.raw`(\S+) (Boom of the week|Bust of the week|Tough-luck loss|Lucky win): (.+)`), (emoji, label, rest) => `${emoji} ${SCORE_AWARDS[label]}: ${rest}`],
  [line(String.raw`(\S+) (Narrow escape|Hammer of the week): (.+) by (${N})`), (emoji, label, teams, margin) => {
    // Two names with one " over " between them; a team called "Over It" leaves the line as it is.
    const [a, b, ...more] = teams.split(' over ')
    if (!b || more.length > 0) return null
    return `${emoji} ${label === 'Narrow escape' ? AWARDS.escape : AWARDS.hammer}: ${a} venció a ${b} por ${margin}`
  }],
  [line(String.raw`(\S+) Biggest (jump|slide): (.+), (?:up|down) (\d+) places? to (\d+)(?:st|nd|rd|th)`), (emoji, way, n, places, rank) =>
    `${emoji} ${way === 'jump' ? AWARDS.jump : AWARDS.slide}: ${n}, ${way === 'jump' ? AWARDS.up : AWARDS.down} ${places} ${AWARDS.places(Number(places))} ${AWARDS.toRank(Number(rank), rank)}`],
  [line('📜 Records broken'), () => '📜 Récords batidos'],
  [line(String.raw`(.+) set the all-time single-week high: (${N})`), (n, pts) => `${n} logró la semana con más puntos de la historia de la liga: ${pts}`],
  [line(String.raw`(.+) posted the biggest blowout in league history, by (${N})`), (n, margin) => `${n} dio la mayor paliza de la historia de la liga, por ${margin}`],
  [line(String.raw`(.+) won the closest game in league history, by (${N})`), (n, margin) => `${n} ganó el partido más ajustado de la historia de la liga, por ${margin}`],
  [line(String.raw`(.+) extended the longest win streak ever to (\d+) straight`), (n, wins) => `${n} alargó a ${wins} la racha de victorias más larga de la historia de la liga`],
  // Chimmy's call (`chimmyCall`).
  [line('🎙 My call'), () => '🎙 Mi opinión'],
  [line(String.raw`(.+) beat (.+) by (${N})\. Not close, and \1 knows it\.`), (a, b, m) => `${a} venció a ${b} por ${m}. No fue nada reñido, y ${a} lo sabe.`],
  [line(String.raw`(.+) by (${N}) over (.+)\. That one goes on the fridge\.`), (a, m, b) => `${a}, por ${m} sobre ${b}. Esa va directo al refrigerador.`],
  [line(String.raw`(.+), shake it off — (.+) was winning by (${N}) against anybody this week\.`), (b, a, m) => `${b}, a pasar la página: ${a} le ganaba por ${m} a cualquiera esta semana.`],
  [line(String.raw`(.+) got past (.+) by (${N})\. Survive and advance\.`), (a, b, m) => `${a} superó a ${b} por ${m}. Sobrevivir y seguir.`],
  [line(String.raw`(${N}) points between (.+) and (.+)\. \3, you get the rematch\.`), (m, a, b) => `${m} puntos entre ${a} y ${b}. ${b}, te queda la revancha.`],
  [line(String.raw`(.+) by (${N}) — the closest call of the week, and a win is a win\.`), (a, m) => `${a}, por ${m}: el partido más apretado de la semana, y una victoria es una victoria.`],
  [line(String.raw`(.+) put up (${N})\. Every contender has one of these — make it the only one\.`), (n, pts) => `${n} hizo ${pts}. Todo contendiente tiene una semana así: que sea la única.`],
  [line(String.raw`(${N}) for (.+)\. Short week\. The waiver wire is open\.`), (pts, n) => `${pts} para ${n}. Semana corta. Hay agentes libres esperando.`],
  [line(String.raw`(.+) scored (${N})\. Next week owes you one\.`), (n, pts) => `${n} hizo ${pts}. La próxima semana te debe una.`],
  [line(String.raw`(.+) dropped (${N}) and made it look easy\. It was not easy\.`), (n, pts) => `${n} hizo ${pts} y lo hizo parecer fácil. No lo fue.`],
  [line(String.raw`(${N}) for (.+)\. That is the number to chase next week\.`), (pts, n) => `${pts} para ${n}. Ese es el número a perseguir la próxima semana.`],
  // The storylines (`storylineLines`).
  [line('📰 Storylines'), () => '📰 Historias de la semana'],
  [line(String.raw`(\S+) It was rivalry week\.`), (emoji) => `${emoji} Fue la semana de rivalidades.`],
  [line(String.raw`(\S+) Rivalry: (.+) tied`), (emoji, pair) => `${emoji} Rivalidad: empate entre ${joined(pair, known)}`],
  [line(String.raw`(\S+) Rivalry: (.+) beat (.+)`), (emoji, a, b) => `${emoji} Rivalidad: ${a} venció a ${b}`],
  [line(String.raw`(\S+) Trade completed: (.+)`), (emoji, pair) => `${emoji} Intercambio completado: ${joined(pair, known)}`],
  [line(String.raw`(\S+) Pickup that paid off: (.+) started for (.+) and scored (${N})`), (emoji, player, team, pts) =>
    `${emoji} Alta que rindió: ${player} fue titular con ${team} e hizo ${pts}`],
  [line(String.raw`Every number here comes from your real matchups\. The full records book is in the Legacy tab\.`), () =>
    'Todos los números salen de sus partidos reales. El libro de récords completo está en la pestaña Legacy.'],
  [line(String.raw`Every result comes from finalized AllFantasy matchups\.`), () => 'Todos los resultados salen de partidos ya cerrados en AllFantasy.'],
  // The weekly storyline (`buildWeeklyStoryline`).
  [line(String.raw`Week (\d+)( \(playoffs\))?: (.+)`), (week, playoffs, headline) => {
    const spanish = byRule(WEEK_HEADLINES, headline)
    return spanish && `Semana ${week}${playoffs ?? ''}: ${spanish}`
  }],
  [line(String.raw`Top score: (.+), (${N})`), (n, pts) => `Mejor puntaje: ${n}, ${pts}`],
  [line(String.raw`Biggest win: (.+) over (.+) by (${N})`), (a, b, m) => `Mayor victoria: ${a} venció a ${b} por ${m}`],
  [line(String.raw`Closest game: (.+) edged (.+) by (${N})`), (a, b, m) => `Partido más ajustado: ${a} venció a ${b} por ${m}`],
  [line(String.raw`Upset: (.+) went in with a (\d+)% chance and beat (.+)`), (a, chance, b) => `Sorpresa: ${a} llegó con un ${chance}% de probabilidad y venció a ${b}`],
  [line(String.raw`Upset: (.+) went in (\d+) wins behind and beat (.+)`), (a, wins, b) =>
    `Sorpresa: ${a} llegó con ${wins} ${wins === '1' ? 'victoria' : 'victorias'} menos y venció a ${b}`],
  [line(String.raw`Tie: (.+), (${N}) each`), (pair, pts) => `Empate: ${joined(pair, known)}, ${pts} cada uno`],
  [line(String.raw`Standings leader: (.+)`), (who) => `Líder de la clasificación: ${who}`],
  [line(String.raw`Points leader: (.+), (${N}) points`), (n, pts) => `Líder en puntos: ${n}, ${pts} puntos`],
  [line(String.raw`Hottest: (.+), (\d+) straight wins`), (n, wins) => `En racha: ${n}, ${wins} victorias seguidas`],
  [line(String.raw`Coldest: (.+), (\d+) straight losses`), (n, losses) => `En mala racha: ${n}, ${losses} derrotas seguidas`],
]

const WEEK_HEADLINES: Rule[] = [
  [line('(.+) owns the week'), (n) => `${n} domina la semana`],
  [line('(.+) stuns (.+)'), (a, b) => `${a} sorprende a ${b}`],
  [line('(.+) routs (.+)'), (a, b) => `${a} aplasta a ${b}`],
]

/** The names a week's lines give beyond doubt. */
function weekNames(lines: readonly string[]): Set<string> {
  const names = new Set<string>()
  for (const text of lines) {
    const game = WEEK_RESULT.exec(text)
    if (game) names.add(game[1]!).add(game[4]!)
    const top = line(String.raw`(?:Top score|Standings leader|Points leader|Hottest|Coldest): (.+), [^,]+`).exec(text)
    if (top) names.add(top[1]!)
  }
  return names
}

// ── The season ───────────────────────────────────────────────────────────────────────────────────

const SEASON_AWARDS: Record<string, string | undefined> = {
  Champion: 'Campeón',
  'Runner-up': 'Subcampeón',
  'Highest-scoring team': 'Equipo con más puntos',
  'Highest-scoring player': 'Jugador con más puntos',
  'Player of the Year': 'Jugador del año',
  'Manager of the Year': 'Mánager del año',
  'Worst to first': 'Del último al primero',
  'Most improved': 'Mayor mejora',
  'Top waiver pickup': 'Mejor alta por reclamo',
}

const SEASON_DETAILS: Rule[] = [
  [/^([\d,.]+) pts$/, (pts) => `${pts} pts`],
  [/^([\d,.]+) starter pts$/, (pts) => `${pts} pts como titular`],
  [/^led (\d+) scoring periods$/, (n) => `lideró ${n} ${n === '1' ? 'periodo' : 'periodos'} de puntuación`],
  [/^most regular-season points$/, () => 'más puntos de la temporada regular'],
  [/^best regular-season record$/, () => 'mejor récord de la temporada regular'],
  [/^last in the previous regular season to champion$/, () => 'del último puesto en la temporada regular anterior al campeonato'],
  [/^last place last season to champion$/, () => 'del último puesto la temporada pasada al campeonato'],
]

const SEASON_LINES: Rule[] = [
  [/^🏆 \*\*(\d+) season recap\*\*$/, (season) => `🏆 **Resumen de la temporada ${season}**`],
  [/^- \*\*(.+?)\*\* · (.+)$/, (label, rest) => {
    const award = SEASON_AWARDS[label]
    if (!award) return null
    // The last bracket is ours only when it says something we write: "Bench Mob (East)" is a name.
    const detail = /^(.+) \(([^()]+)\)$/.exec(rest)
    const spanish = detail && byRule(SEASON_DETAILS, detail[2]!)
    return `- **${award}** · ${spanish ? `${detail[1]} (${spanish})` : rest}`
  }],
  [/^Final standings are ready in League History\.$/, () => 'La clasificación final está en el historial de la liga.'],
]

// ── One post ─────────────────────────────────────────────────────────────────────────────────────

/** Each line on its own, keeping its indent. */
function eachLine(lines: readonly string[], rules: readonly Rule[]): string {
  return lines
    .map((raw) => {
      const text = raw.trimStart()
      return text ? raw.slice(0, raw.length - text.length) + (byRule(rules, text) ?? text) : raw
    })
    .join('\n')
}

const bare = (lines: readonly string[]) => lines.map((l) => l.trimStart())

export function weeklyPostInSpanish(body: string): string {
  const lines = body.split('\n')
  return eachLine(lines, weekLines(weekNames(bare(lines))))
}

export function seasonRecapInSpanish(body: string): string {
  return eachLine(body.split('\n'), SEASON_LINES)
}

export function playoffStoryInSpanish(body: string): string {
  const lines = body.split('\n')
  return eachLine(lines, storyLines(storyNames(lines)))
}

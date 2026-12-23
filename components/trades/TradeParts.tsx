'use client'

/**
 * The parts every trade screen shares, so an offer reads the same in the popup, the builder and the league page:
 *
 *   TradeSentence     "Harbor Kings offer Theo Lindqvist and their 2027 1st for your Marcus Vale."
 *   TeamLetters       one letter per team, 2 to 5 teams
 *   LeaguePriceLine   what the two sides are worth on this league's chart, and how far apart that is
 *   TradeMoveCard     "You get" or "You give", one row per asset with its value
 *   DealGrade         the whole grade block: letters, price, pro and college halves, reasons
 *   TradeWhy          up to three reasons, word for word from the grade
 *   RosterGroupHead   "Starters 9", "Bench 6", … over a team's own rows
 *
 * Nothing here works out a value or a letter: the sentence comes from `lib/trades/tradeSentence.ts`, the letters from
 * the league's one grader. Colours are the page's own tokens, so the parts follow /core, league pages and light mode.
 */

import { Fragment, useMemo, type ReactNode } from 'react'
import { useTradeVisualCopy } from '@/components/core-app/screens/useTradeVisualCopy'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { getIntlLocale } from '@/lib/i18n/constants'
import { tradePartsMessages } from '@/lib/core-app/messages/tradeParts'
import { reasonText, type GradeReason } from '@/lib/trades/gradeReasons'
import type { GradePart } from '@/lib/trades/gradeParts'
import { leaguePriceGap, type DealGrades } from '@/lib/trades/teamGrades'
import { groupRoster, type RosterGroup, type RosterGroupKey, type RosterSlot } from '@/lib/trades/rosterGroups'
import { tradeSentence, type SentenceMove, type SentenceTeam } from '@/lib/trades/tradeSentence'
import './trade-parts.css'

export function TradeSentence(props: {
  teams: SentenceTeam[]
  moves: SentenceMove[]
  proposerId?: string | null
  done?: boolean
  /** `lead` is the popup's headline size; `row` sits inside a card. */
  size?: 'lead' | 'row'
  /** Cards are buttons, and a button may not hold a paragraph. */
  as?: 'p' | 'span'
  testId?: string
}) {
  const { language } = useOptionalLanguage()
  const sentences = tradeSentence({ teams: props.teams, moves: props.moves, proposerId: props.proposerId, done: props.done, language })
  if (sentences.length === 0) return null
  const Tag = props.as ?? 'p'
  return (
    <Tag className="af-trp-sentence" data-size={props.size ?? 'row'} data-testid={props.testId ?? 'trade-sentence'}>
      {sentences.map((parts, i) => (
        <span key={i}>
          {i > 0 ? ' ' : ''}
          {parts.map((part, j) => (part.asset ? <b key={j}>{part.text}</b> : <span key={j}>{part.text}</span>))}
        </span>
      ))}
    </Tag>
  )
}

/** One card per team: whose it is, the letter, and what the letter means in two or three words. */
export function TeamLetters(props: {
  teams: SentenceTeam[]
  grades: DealGrades | null | undefined
  testId?: string
}) {
  const m = useMessages(tradePartsMessages)
  const { grades } = props
  if (!grades?.teams.length) return null
  const two = grades.teams.length === 2 && props.teams.some((t) => t.isViewer)
  return (
    <ul className="af-trp-letters" aria-label={m.lettersLabel} data-testid={props.testId ?? 'team-letters'}>
      {grades.teams.map((row) => {
        const team = props.teams.find((t) => t.id === row.rosterId)
        const label = team?.isViewer ? m.forYou : two ? m.forThem : m.forTeam(team?.name ?? '')
        return (
          <li key={row.rosterId} data-viewer={team?.isViewer || undefined}>
            <span className="af-trp-letter-who">{label}</span>
            {row.grade.graded ? (
              <>
                <b className="af-trp-letter" data-letter={row.grade.letter}>{row.grade.letter}</b>
                <span className="af-trp-letter-word">{m[`word_${row.grade.letter}` as 'word_A']}</span>
              </>
            ) : (
              <span className="af-trp-letter-word">{m.noGrade}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** The league price in one line. `team` names the graded side when the reader is not in the deal. */
export function LeaguePriceLine(props: { giveValue: number; getValue: number; team?: string | null; testId?: string }) {
  const m = useMessages(tradePartsMessages)
  const { language } = useOptionalLanguage()
  const gap = leaguePriceGap(props.giveValue, props.getValue)
  if (!gap) return null
  const fmt = (n: number) => Math.round(n).toLocaleString(getIntlLocale(language), { maximumFractionDigits: 0 })
  const get = fmt(props.getValue)
  const give = fmt(props.giveValue)
  const text = props.team ? m.priceTeam(props.team, get, give, gap.pct)
    : gap.verdict === 'fair' ? m.priceYouFair(get, give, gap.pct)
      : props.getValue > props.giveValue ? m.priceYouAhead(get, give, gap.pct) : m.priceYouBehind(get, give, gap.pct)
  return <p className="af-trp-price" data-verdict={gap.verdict} data-testid={props.testId ?? 'league-price-line'}>{text}</p>
}

/** One asset as a card carries it. `value` is what the league's chart prices it at; null when it has no price. */
export type TradeRowAsset = {
  id: string
  label: string
  sublabel?: string | null
  headshotUrl?: string | null
  pick?: { season: number | null; round: number } | null
  faabAmount?: number | null
  value?: number | null
  /** Said instead of the position and team: "From Night Shift". */
  note?: string | null
  /** A second line that must not be missed: "Idol rides along". */
  flag?: string | null
}

const initials = (label: string) => label.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'

/** The round picture beside an asset: a photo, "3rd / 2027" for a pick, "$" for FAAB, else the player's initials. */
export function AssetFace({ asset }: { asset: TradeRowAsset }) {
  const m = useMessages(tradePartsMessages)
  if (asset.headshotUrl) return <img className="af-trp-face" src={asset.headshotUrl} alt="" loading="lazy" width={36} height={36} />
  return (
    <span className="af-trp-face" aria-hidden data-kind={asset.pick ? 'pick' : undefined}>
      {asset.pick ? (
        <>
          <b>{m.round(asset.pick.round)}</b>
          {asset.pick.season ? <small>{asset.pick.season}</small> : null}
        </>
      ) : asset.faabAmount ? '$' : initials(asset.label)}
    </span>
  )
}

/** One direction of a trade as its own card. */
export function TradeMoveCard(props: { dir: 'get' | 'give'; title: string; assets: readonly TradeRowAsset[]; empty: string; testId?: string }) {
  const { language } = useOptionalLanguage()
  const m = useMessages(tradePartsMessages)
  // "2027 1st" is worded here in the reader's language; a pick with more to say ("Round 1, Pick 4") keeps its label.
  const titleOf = (a: TradeRowAsset) => (a.pick?.season && /^\d{4} \d{1,2}(st|nd|rd|th)$/.test(a.label) ? m.pickTitle(a.pick.season, m.round(a.pick.round)) : a.label)
  const underOf = (a: TradeRowAsset) => a.note ?? (a.pick ? m.draftPick : a.sublabel)
  return (
    <section className="af-trp-move" data-dir={props.dir} data-testid={props.testId ?? `trade-move-${props.dir}`}>
      <h4>{props.title}</h4>
      <ul>
        {props.assets.length ? props.assets.map((asset) => (
          <li key={asset.id} className="af-trp-row">
            <AssetFace asset={asset} />
            <span>
              <b>{titleOf(asset)}</b>
              {underOf(asset) ? <small>{underOf(asset)}</small> : null}
              {asset.flag ? <em className="af-trp-flag">{asset.flag}</em> : null}
            </span>
            {asset.value != null ? <span className="af-trp-value">{Math.round(asset.value).toLocaleString(getIntlLocale(language))}</span> : null}
          </li>
        )) : <li className="af-trp-none">{props.empty}</li>}
      </ul>
    </section>
  )
}

export function TradeWhy({ reasons }: { reasons: readonly GradeReason[] | null | undefined }) {
  const m = useMessages(tradePartsMessages)
  const { copy } = useTradeVisualCopy(reasons)
  if (!reasons?.length) return null
  return (
    <section className="af-trp-why" data-testid="trade-why">
      <h4>{m.why}</h4>
      <ul>
        {reasons.map((reason, i) => (
          <li key={i}>{reason.name ? <><b>{reason.name}</b>{': '}</> : null}{reasonText(reason, copy)}</li>
        ))}
      </ul>
    </section>
  )
}

/** "Pro side B, College side D, Whole trade C". Drawn only when a deal holds both. */
export function GradeParts({ parts, letter }: { parts: readonly GradePart[]; letter: string }) {
  const m = useMessages(tradePartsMessages)
  const { language } = useOptionalLanguage()
  if (parts.length < 2) return null
  const n = (v: number) => Math.round(v).toLocaleString(getIntlLocale(language))
  return (
    <section className="af-trp-parts" data-testid="trade-grade-parts">
      <h4>{m.partsTitle}</h4>
      <ul>
        {parts.map((p) => (
          <li key={p.key}>
            <span><b>{m[`part_${p.key}`]}</b><small>{p.getValue > 0 && p.giveValue > 0 ? m.partValue(n(p.getValue), n(p.giveValue)) : p.getValue > 0 ? m.partOnlyGet(n(p.getValue)) : m.partOnlyGive(n(p.giveValue))}</small></span>
            {p.letter ? <b className="af-trp-letter" data-letter={p.letter}>{p.letter}</b> : null}
          </li>
        ))}
        <li data-whole>
          <span><b>{m.partWhole}</b></span>
          <b className="af-trp-letter" data-letter={letter}>{letter}</b>
        </li>
      </ul>
    </section>
  )
}

/**
 * The grade of a deal as every trade screen shows it: a letter for each team, whether the price is fair, the pro and
 * college halves when it has both, and why. A deal with no grade says the reason and shows no letter.
 */
export function DealGrade(props: {
  teams: SentenceTeam[]
  grades: DealGrades | null | undefined
  loading?: boolean
  parts?: readonly GradePart[]
  testId?: string
}) {
  const m = useMessages(tradePartsMessages)
  const { grades } = props
  const { copy } = useTradeVisualCopy(grades?.why)
  if (!grades?.teams.length) return props.loading ? <p className="af-trp-price" role="status">{m.grading}</p> : null
  const graded = grades.teams.filter((t) => t.grade.graded)
  const nameOf = (id: string) => props.teams.find((t) => t.id === id)?.name ?? ''
  const reasons = grades.teams.flatMap((t) => (t.grade.graded ? [] : [{ id: t.rosterId, reason: t.grade.reason }]))
  const same = new Set(reasons.map((r) => r.reason)).size === 1
  const mine = grades.teams.find((t) => props.teams.find((x) => x.id === t.rosterId)?.isViewer) ?? null
  const first = mine ?? grades.teams[0]!
  return (
    <div className="af-trp-grade" data-testid={props.testId ?? 'deal-grade'}>
      {graded.length ? <TeamLetters teams={props.teams} grades={grades} /> : null}
      {reasons.length === 0 ? null : same && !graded.length
        ? <p className="af-trp-price" data-testid="trade-no-grade">{copy(reasons[0]!.reason)}</p>
        : reasons.map((r) => <p key={r.id} className="af-trp-price">{m.noGradeFor(nameOf(r.id), copy(r.reason))}</p>)}
      {grades.teams.length === 2 && first.grade.graded
        ? <LeaguePriceLine giveValue={first.grade.giveValue} getValue={first.grade.getValue} team={mine ? null : nameOf(first.rosterId)} />
        : null}
      {grades.teams.length > 2 && grades.fairness
        ? <p className="af-trp-price" data-testid="deal-fairness">{grades.fairness.kind === 'fair' ? m.multiEven(grades.teams.length) : m.multiFavors}</p>
        : null}
      {props.parts?.length && first.grade.graded ? <GradeParts parts={props.parts} letter={first.grade.letter} /> : null}
      <TradeWhy reasons={grades.why} />
    </div>
  )
}

/** A team's players and picks in the order every trade screen lists them, with each group's name. */
export function useRosterGroups<P extends { slot?: RosterSlot | null }, K extends { label?: string | null; college?: boolean | null }>(
  players: readonly P[],
  picks: readonly K[],
): Array<RosterGroup<P, K> & { label: string; count: number }> {
  const m = useMessages(tradePartsMessages)
  return useMemo(() => {
    const groups = groupRoster(players, picks)
    const split = groups.some((g) => g.key === 'collegePicks')
    return groups.map((g) => ({
      ...g,
      // "Pro" only means something beside a college draft.
      label: g.key === 'proPicks' && !split ? m.group_picks : m[`group_${g.key}` as 'group_bench'],
      count: g.kind === 'players' ? g.players.length : g.picks.length,
    }))
  }, [players, picks, m])
}

const NO_PICKS: never[] = []

/** A team's rows under their group names. One unnamed group (no lineup on file) prints no heading. */
export function GroupedRosterRows<P extends { slot?: RosterSlot | null }, K extends { label?: string | null; college?: boolean | null } = never>(props: {
  players: readonly P[]
  render: (player: P) => ReactNode
  picks?: readonly K[]
  renderPick?: (pick: K) => ReactNode
}) {
  const groups = useRosterGroups<P, K>(props.players, props.picks ?? NO_PICKS)
  return (
    <>
      {groups.map((g) => (
        <Fragment key={g.key}>
          {groups.length === 1 && g.key === 'players' ? null : <RosterGroupHead groupKey={g.key} label={g.label} count={g.count} />}
          {g.kind === 'players' ? g.players.map(props.render) : props.renderPick ? g.picks.map(props.renderPick) : null}
        </Fragment>
      ))}
    </>
  )
}

export function RosterGroupHead(props: { label: string; count?: number; groupKey?: RosterGroupKey | 'faab'; as?: 'h4' | 'li' | 'span' }) {
  const Tag = props.as ?? 'h4'
  return (
    <Tag className="af-trp-group" data-group={props.groupKey}>
      <span>{props.label}</span>
      {props.count != null ? <small>{props.count}</small> : null}
    </Tag>
  )
}

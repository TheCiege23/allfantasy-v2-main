'use client'
import type { TradeCounterAsset, TradeCounterIdea } from '@/lib/decision-os/trade/tradeAdvice'
import { useTradeVisualCopy } from "./useTradeVisualCopy"
import { TradeTranslationStatus } from './TradeTranslationStatus'
import { TopicTip } from '@/components/core-app/TopicTip'

import type { PickedAsset } from '@/components/core-app/screens/TradeAssetPicker'
import type { LeagueRoster } from '@/components/core-app/screens/useLeagueRosters'
import type { PartnerRanking, PartnerRecommendation } from '@/lib/trade-intel/partnerRanking'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'

/**
 * "Who should I trade with" — item #8, on the Trade Center.
 *
 * The ranking arrives with the rosters the page already loads (`/trades/rosters` →
 * `partnerRanking`), so this component makes no request of its own. It shows the few best fits
 * with the reasons they ranked, and — where a value-matched deal exists — a button that puts that
 * deal in the builder.
 *
 * ⚠ RENDERS NOTHING WITHOUT A RANKING. An older server omits the field, and a league with no viewer
 * team has none; the chip row below still works in roster order, so absence costs nothing.
 */

/**
 * A suggestion's asset ids back into the builder's vocabulary, from the rosters the page holds.
 *
 * ⚠ RESOLVED FROM THE ROSTERS, NOT FROM THE SUGGESTION. The ranking carries ids, names and values;
 * the builder also needs a headshot, a team and — for a pick — a season and round, all of which the
 * roster rows already have. A pick without a season or round cannot be proposed or priced by the
 * builder, so it is DROPPED and named rather than guessed.
 */
export function suggestionToPickedAssets(
  suggestion: NonNullable<PartnerRecommendation['suggestion']>,
  myRoster: LeagueRoster | null,
  partnerRoster: LeagueRoster | null,
): { give: PickedAsset[]; get: PickedAsset[]; dropped: string[] } {
  const dropped: string[] = []
  const convert = (roster: LeagueRoster | null, a: (typeof suggestion.give)[number]): PickedAsset | null => {
    if (a.kind === 'player') {
      const p = roster?.players.find((x) => x.id === a.id)
      if (!p) {
        dropped.push(a.name)
        return null
      }
      return {
        kind: 'player',
        playerId: p.id,
        name: p.name,
        position: p.position,
        team: p.team,
        value: p.value,
        imageUrl: p.imageUrl,
        stock: p.stock ?? null,
        stockDelta: p.stockDelta ?? null,
        unpricedReason: p.unpricedReason ?? null,
      }
    }
    const pick = roster?.picks.find((x) => x.pickId === a.id)
    if (!pick || pick.season == null || pick.round == null) {
      dropped.push(a.name)
      return null
    }
    return {
      kind: 'pick',
      year: pick.season,
      round: pick.round,
      label: pick.label,
      // An imported pick's id is for display only; an offer must never reference it.
      pickId: pick.proposable === false ? null : pick.pickId,
      itemType: pick.itemType,
      value: pick.value,
      proposable: pick.proposable !== false,
      ...(pick.originalRosterId ? { originalRosterId: pick.originalRosterId } : {}),
    }
  }
  const give = suggestion.give.flatMap((a) => {
    const c = convert(myRoster, a)
    return c ? [c] : []
  })
  const get = suggestion.get.flatMap((a) => {
    const c = convert(partnerRoster, a)
    return c ? [c] : []
  })
  return { give, get, dropped }
}

/**
 * A suggested counter (`lib/decision-os/trade/loadCounterPlan.ts`) back into the builder's vocabulary, by the same
 * rules. A pick is found by its saved id, or by season, round and first owner when the offer carried no id; two picks
 * that still look the same are DROPPED and named, never guessed between.
 */
export function counterIdeaToPickedAssets(
  idea: Pick<TradeCounterIdea, 'give' | 'get'>,
  myRoster: LeagueRoster | null,
  partnerRoster: LeagueRoster | null,
): { give: PickedAsset[]; get: PickedAsset[]; dropped: string[] } {
  const dropped: string[] = []
  const convert = (assets: TradeCounterAsset[], roster: LeagueRoster | null): PickedAsset[] => assets.flatMap((asset): PickedAsset[] => {
    if (asset.kind === 'faab') return [{ kind: 'faab', amount: asset.amount }]
    let id: string | null = asset.kind === 'player' ? asset.id : null
    if (asset.kind === 'pick') {
      const picks = roster?.picks ?? []
      const same = picks.filter((pick) => pick.season === asset.season && pick.round === asset.round)
      const exact = asset.id ? picks.filter((pick) => pick.pickId === asset.id || pick.pickId.endsWith(`:${asset.id}`)) : []
      const owned = asset.originalRosterId ? same.filter((pick) => pick.pickId.endsWith(`:${asset.originalRosterId}`)) : []
      const match = [exact, owned, same].find((found) => found.length === 1)
      id = match?.[0]?.pickId ?? null
    }
    if (!id) {
      dropped.push(asset.name)
      return []
    }
    const one = suggestionToPickedAssets({ give: [{ kind: asset.kind, id, name: asset.name, value: 0 }], get: [], percentApart: 0 } as never, roster, null)
    dropped.push(...one.dropped)
    return one.give
  })
  return { give: convert(idea.give, myRoster), get: convert(idea.get, partnerRoster), dropped }
}

function money(n: number): string {
  return Math.round(n).toLocaleString(getAppIntlLocale())
}

export function TradePartnerSuggestions(props: {
  ranking: PartnerRanking | null | undefined
  selectedRosterId: string | null
  onChoose: (rosterId: string) => void
  onStartWith: (partner: PartnerRecommendation) => void
  /** How many cards to show. The chip row below lists everyone. */
  limit?: number
}) {
  const {copy,language,translationState,retryTranslation}=useTradeVisualCopy(props.ranking)

  const ranking = props.ranking
  if (!ranking) return null
  const top = ranking.partners.slice(0, props.limit ?? 3)

  return (
    <section className="af-tc-fits" aria-labelledby="af-tc-fits-title">
      <TradeTranslationStatus state={translationState} language={language} retry={retryTranslation} />
      <div className="af-tc-fits-head">
        {/* The "?" beside the labelling span, not inside it, so it never joins the section's name. */}
        <span>
          <span className="af-label" id="af-tc-fits-title">{copy("Best trade partners")}</span>
          <TopicTip topic="tradePartnerFit" />
        </span>
        <span className="af-tc-row-sub">{copy(" Ranked by what they have spare for you, what you have spare for them, whether a fair deal exists, and how they trade. ")}</span>
      </div>

      {top.length === 0 ? (
        <p className="af-tc-row-sub">{copy("No other team in this league could be ranked.")}</p>
      ) : (
        <ol className="af-tc-fits-list">
          {top.map((p) => (
            <li key={p.rosterId} className="af-tc-fit" data-fit={p.label.split(' ')[0]!.toLowerCase()} data-on={props.selectedRosterId === p.rosterId}>
              <div className="af-tc-fit-head">
                <span className="af-tc-fit-rank af-num" aria-label={copy(`Rank ${p.rank}`)}>{copy(p.rank)}</span>
                <span className="af-tc-fit-name">{copy(p.ownerName ?? 'Another manager')}</span>
                <span className="af-tc-spacer" />
                <span className="af-tc-fit-label">{copy(p.label)}</span>
                <span className="af-tc-fit-score af-num">
                  {copy(p.score)}
                  <small>{copy("/100")}</small>
                </span>
              </div>
              {p.reasons.length > 0 ? (
                <ul className="af-tc-fit-reasons">
                  {p.reasons.slice(0, 3).map((r) => (
                    <li key={r}>{copy(r)}</li>
                  ))}
                </ul>
              ) : null}
              {p.suggestion ? (
                <p className="af-tc-fit-deal af-num">{copy("You send ")}{copy(p.suggestion.give.map((a) => `${a.name} (${money(a.value)})`).join(' + '))}{copy(" · You get")}{copy(' ')}
                  {copy(p.suggestion.get.map((a) => `${a.name} (${money(a.value)})`).join(' + '))}
                </p>
              ) : null}
              {/*
                THE grade for this deal, from your side — the letter the builder shows when "Start
                with this deal" loads it. A withheld grade says why; no grade on the row draws nothing.
              */}
              {p.suggestion?.grade?.graded ? (
                <p className="af-tc-fit-grade" data-letter={p.suggestion.grade.letter}>
                  <strong className="af-num">{copy(p.suggestion.grade.letter)}</strong>
                  <span>{copy("for you · ")}{copy(p.ownerName ?? 'They')} {copy(p.suggestion.grade.partnerLetter)}{copy(" · ")}{copy(p.suggestion.grade.label)}{copy(" — you get")}{copy(' ')}
                    {copy(money(p.suggestion.grade.getValue))}{copy(" for ")}{copy(money(p.suggestion.grade.giveValue))}{copy(" in league value")}</span>
                </p>
              ) : p.suggestion?.grade && !p.suggestion.grade.graded ? (
                <p className="af-tc-fit-grade" data-letter="none">
                  <span>{copy("Not graded: ")}{copy(p.suggestion.grade.reason)}</span>
                </p>
              ) : null}
              <div className="af-tc-fit-actions">
                <button
                  type="button"
                  className="af-btn af-btn--ghost"
                  aria-pressed={props.selectedRosterId === p.rosterId}
                  onClick={() => props.onChoose(p.rosterId)}
                >
                  {copy(props.selectedRosterId === p.rosterId ? 'Trading with them' : 'Trade with them')}
                </button>
                {p.suggestion ? (
                  <button type="button" className="af-btn" onClick={() => props.onStartWith(p)}>{copy(" Start with this deal ")}</button>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      )}

      {ranking.gaps.length > 0 ? (
        <ul className="af-tc-fits-gaps">
          {ranking.gaps.map((g) => (
            <li key={g}>{copy(g)}</li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

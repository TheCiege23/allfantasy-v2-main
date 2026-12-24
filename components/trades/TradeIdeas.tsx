'use client'

/**
 * Three things to do about an offer (owner, 2026-12-21): "3 suggestions for the counter proposal or 1 suggestion for
 * the counter and 2 other teams the manager receiving the proposal can trade with and what assets to offer."
 *
 * Every idea is planned and graded on the server (`lib/decision-os/trade/buildCounterPlan.ts`). This only words it.
 */

import type { ReactNode } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { tradePartsMessages } from '@/lib/core-app/messages/tradeParts'
import { counterCapText, counterDropText, counterNoteText, counterSentence, threeIdeas } from '@/lib/decision-os/trade/counterPlan'
import type { TradeCounterAsset, TradeCounterIdea, TradeCounterPlan } from '@/lib/decision-os/trade/tradeAdvice'
import type { SentenceAsset, SentenceMove } from '@/lib/trades/tradeSentence'
import type { DealGrades } from '@/lib/trades/teamGrades'
import type { TradeOption } from './TradeOptionsPanel'
import { TeamLetters, TradeSentence } from './TradeParts'

export type OpenCounter = (plan: TradeCounterPlan, idea: TradeCounterIdea) => void

const YOU = 'you'
const THEM = 'them'

function sentenceAsset(asset: TradeCounterAsset): SentenceAsset {
  if (asset.kind === 'player') return { kind: 'player', name: asset.name }
  if (asset.kind === 'faab') return { kind: 'faab', amount: asset.amount }
  const from = /\(from (.+)\)$/.exec(asset.name)?.[1]
  return { kind: 'pick', season: asset.season, round: asset.round, label: asset.name, ...(from ? { originalTeam: from } : {}) }
}

function Idea(props: {
  title: string
  partner: string
  give: SentenceAsset[]
  get: SentenceAsset[]
  letters?: { you: string; them: string } | null
  note?: string | null
  onOpen?: () => void
  openLabel?: string
}) {
  const m = useMessages(tradePartsMessages)
  const teams = [{ id: YOU, name: m.youLabel, isViewer: true }, { id: THEM, name: props.partner }]
  const moves: SentenceMove[] = [
    ...props.give.map((asset) => ({ from: YOU, to: THEM, asset })),
    ...props.get.map((asset) => ({ from: THEM, to: YOU, asset })),
  ]
  const grades = props.letters ? { teams: [
    { rosterId: YOU, grade: { graded: true, letter: props.letters.you } },
    { rosterId: THEM, grade: { graded: true, letter: props.letters.them } },
  ] } as unknown as DealGrades : null
  return (
    <li className="af-trp-idea">
      <h4>{props.title}</h4>
      <TradeSentence teams={teams} moves={moves} proposerId={YOU} />
      {grades ? <TeamLetters teams={teams} grades={grades} /> : null}
      {props.note ? <p className="af-trp-price">{props.note}</p> : null}
      {props.onOpen ? <button type="button" className="af-trp-idea-open" onClick={props.onOpen}>{props.openLabel ?? m.ideasOpen}</button> : null}
    </li>
  )
}

export function TradeIdeas({ plan, others, onCounter, onDraft }: {
  plan: TradeCounterPlan
  others: readonly TradeOption[]
  onCounter?: OpenCounter
  onDraft?: (option: TradeOption) => void
}) {
  const m = useMessages(tradePartsMessages)
  const { language } = useOptionalLanguage()
  const lang = language === 'es' ? 'es' : 'en'
  const ideas = threeIdeas(plan.counters, others)
  if (!ideas.counters.length && !ideas.others.length && !plan.note) return null
  // `helps` is set only for a deal still being built, where these are changes to it and not a reply to anybody.
  const mainTitle = plan.helps ? m.ideasTitleBuild : m.ideasTitle
  return (
    <section className="af-trp-ideas" data-testid="trade-ideas">
      <h3>{ideas.counters.length || !ideas.others.length ? mainTitle : m.ideasTitleOthers}</h3>
      {plan.note ? <p className="af-trp-price">{counterNoteText(plan.note, lang, plan.helps)}</p> : null}
      {ideas.counters.length || ideas.others.length ? <p className="af-trp-price">{m.ideasBasis}</p> : null}
      {plan.capUnchecked && (ideas.counters.length || ideas.others.length) ? <p className="af-trp-price">{counterCapText(lang)}</p> : null}
      <ul>
        {ideas.counters.map((idea) => (
          <Idea key={`${idea.move}-${idea.added}-${idea.removed}`} title={counterSentence(idea, plan.partner, lang)} partner={plan.partner}
            give={idea.give.map(sentenceAsset)} get={idea.get.map(sentenceAsset)} letters={{ you: idea.letter, them: idea.partnerLetter }}
            note={counterDropText(idea.drops, lang, plan.helps === 'them' ? plan.partner : undefined)}
            onOpen={onCounter ? () => onCounter(plan, idea) : undefined} openLabel={plan.helps ? m.ideasUse : undefined} />
        ))}
        {ideas.others.map((option) => (
          <Idea key={option.teamId} title={m.ideasTeam(option.team)} partner={option.team}
            give={[{ kind: 'player', name: option.give.name }]}
            get={[option.pick ? { kind: 'pick', season: option.pick.year, round: option.pick.round, label: option.get.name } : { kind: 'player', name: option.get.name }]}
            letters={option.letter && option.partnerLetter ? { you: option.letter, them: option.partnerLetter } : null}
            onOpen={onDraft ? () => onDraft(option) : undefined} />
        ))}
      </ul>
    </section>
  )
}

/** The longer comparison (every team, the waiver wire, lineup changes), one tap away under the three ideas. */
export function TradeIdeasMore({ children }: { children: ReactNode }) {
  const m = useMessages(tradePartsMessages)
  return (
    <details className="af-trp-ideas-more">
      <summary>{m.ideasMore}</summary>
      {children}
    </details>
  )
}

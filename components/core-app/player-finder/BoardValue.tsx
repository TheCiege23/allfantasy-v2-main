'use client'

import { Suspense, use } from 'react'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import type { PlayerBoardValue, PlayerBoardValues } from '@/lib/core-app/playerBoardValues'
import { finderCopy } from '@/lib/core-app/playerFinderCopy'

/**
 * His value in a league outside football, in Player Finder's league table. A league's board can take a second or
 * two, so the page does not wait for it: the row is there at once and the number fills in. Give each of these the
 * player as its `key`: without it, opening the next player holds the old page until his numbers arrive.
 */
type Props = { values: Promise<PlayerBoardValues>; leagueId: string; /** The phone's place: a few words in the league's own line. */ inline?: boolean; /** Before the words, when they follow others. */ lead?: string }

const shown = (v: PlayerBoardValue) => v.value.toLocaleString(getAppIntlLocale())

export function BoardValue(props: Props) {
  const { language } = useOptionalLanguage()
  return (
    <Suspense fallback={<span className={props.inline ? 'af-pf-value-inline af-num' : 'af-pf-nothing'} aria-hidden="true">{props.inline ? <>{props.lead}{finderCopy(language).valueInline('…')}</> : '…'}</span>}>
      <Filled {...props} />
    </Suspense>
  )
}

function Filled({ values, leagueId, inline, lead }: Props) {
  const t = finderCopy(useOptionalLanguage().language)
  const v = use(values)[leagueId]
  if (inline) return v ? <span className="af-pf-value-inline af-num">{lead}{t.valueInline(shown(v))}</span> : null
  return v ? <span className="af-pf-value af-num" title={t.boardValueNote([v])}>{shown(v)}</span> : <span className="af-pf-nothing">—</span>
}

type NoteProps = { values: Promise<PlayerBoardValues>; /** The leagues on screen: the line is about their numbers, not a folded league's. */ leagueIds: string[] }

/** What the numbers count, in one line under the leagues. Nothing when none of them has a number. */
export function BoardValueNote(props: NoteProps) {
  return <Suspense fallback={null}><Note {...props} /></Suspense>
}

function Note({ values, leagueIds }: NoteProps) {
  const t = finderCopy(useOptionalLanguage().language)
  const byLeague = use(values)
  const all = leagueIds.flatMap((id) => byLeague[id] ?? [])
  return all.length > 0 ? <p className="af-pf-value-note">{t.boardValueNote(all)}</p> : null
}

'use client'

import { useEffect, useState } from 'react'
import { ChevronDown, Crown } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { messagesFor } from '@/lib/i18n/messages'
import { kothHomeMessages } from '@/lib/king-of-the-hill/homeMessages'
import type { KothHomeView } from '@/lib/king-of-the-hill/service'
import { kothHistoryLine, kothHomeText } from '@/lib/king-of-the-hill/statusText'

/**
 * League home's King of the Hill card: who wears the crown, who they face next, what they must do to keep
 * it, and what that means for the person looking. The season's crown history folds underneath.
 *
 * Read from GET /api/leagues/[leagueId]/king-of-the-hill, the record the weekly crown run writes and league
 * chat is told from, so home can never name a different King.
 *
 * Shown from the day the league is made (the first crown is worth knowing about before the draft). Like the
 * other formats' cards on this page (LeagueStakesCard), it renders nothing while loading or when the read
 * fails: home never shows a broken card in its place.
 *
 * `compact` is the League tab's version, above the week's matchups: who is King, what it means for you and
 * this week's game. The rules fold away with the history, so the matchups stay on a phone's first screen.
 */
export function KingOfTheHillHomeCard({ leagueId, compact = false }: { leagueId: string; compact?: boolean }) {
  const { language, t } = useOptionalLanguage()
  const [status, setStatus] = useState<KothHomeView | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setStatus(null)
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/king-of-the-hill`, { credentials: 'include', cache: 'no-store', signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: KothHomeView | null) => { if (!controller.signal.aborted) setStatus(body?.rules ? body : null) })
      .catch(() => undefined)
    return () => controller.abort()
  }, [leagueId])

  if (!status) return null
  const m = messagesFor(kothHomeMessages, language)
  const text = kothHomeText(status, language)
  const history = [...status.history].reverse()
  const shown = compact ? text.lines.slice(0, 1) : text.lines
  const folded = text.lines.slice(shown.length)
  const lineList = (lines: typeof text.lines, testId: string) => (
    <dl className="nl-stakes-lines" data-testid={testId}>
      {lines.map((line) => <div key={line.label}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}
    </dl>
  )

  return (
    <section className="nl-card nl-stakes nl-koth" data-format="king_of_the_hill" aria-label={m.name} data-testid="koth-home">
      <div className="nl-card-label">
        <span>{m.name}</span>
        <Crown size={16} aria-hidden />
      </div>
      <div className="nl-koth-crown" data-crowned={status.king || status.champion ? 'true' : 'false'}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a small local SVG; the image optimizer does not serve SVG */}
        <img src="/specialty/koth/icon-crown.svg" alt="" width={48} height={48} />
        <div>
          <h2 data-testid="koth-home-title">{text.title}</h2>
          {text.detail ? <p data-testid="koth-home-detail">{text.detail}</p> : null}
        </div>
      </div>
      {text.you ? <p className="nl-stakes-you" data-tone={text.you.tone} data-testid="koth-home-you">{text.you.text}</p> : null}
      {shown.length > 0 ? lineList(shown, 'koth-home-lines') : null}
      {history.length > 0 || folded.length > 0 ? (
        <details className="nl-koth-history" data-testid="koth-home-history">
          <summary>{folded.length === 0 ? m.history : history.length > 0 ? m.rulesAndHistory : m.rules} <ChevronDown size={16} aria-hidden /></summary>
          {folded.length > 0 ? lineList(folded, 'koth-home-rules') : null}
          <ul>{history.map((entry) => <li key={`${entry.phase}-${entry.week}`}>{kothHistoryLine(entry, t)}</li>)}</ul>
        </details>
      ) : null}
    </section>
  )
}

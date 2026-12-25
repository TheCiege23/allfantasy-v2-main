'use client'

import { useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { chimmyPortfolioMessages } from '@/lib/core-app/messages/chimmyInlineCards'
import { messagesFor, translateKnown } from '@/lib/i18n/messages'
import { readPortfolioEvidence, type PortfolioEvidence, type PortfolioState } from '@/lib/chimmy/portfolio/types'

/** Same evidence in the Communications drawer and full-page chat. Actions prepare text, never send. */
const displayTime = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'

export function ChimmyPortfolioCard({ evidence, onAsk, onEvidenceChange }: {
  evidence: PortfolioEvidence
  onEvidenceChange?: (evidence: PortfolioEvidence) => void
  onAsk?: (prompt: string, state: PortfolioState) => void
}) {
  const { language } = useOptionalLanguage()
  const m = messagesFor(chimmyPortfolioMessages, language)
  /** The metric and button names the server sends in English. Its sentences about a roster stay as sent. */
  const known = (english: string) => translateKnown(chimmyPortfolioMessages, english, language)
  const [current, setCurrent] = useState(evidence)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  useEffect(() => { setCurrent(evidence) }, [evidence])
  const ownTeams = /^(\d+) own teams$/.exec(current.scopeLabel)
  const scopeLabel = ownTeams ? m.ownTeams(Number(ownTeams[1])) : known(current.scopeLabel)
  const visible = expanded ? current.teams : current.teams.slice(0, 4)
  const refresh = async () => {
    if (busy) return
    setBusy(true); setError(null)
    try {
      const query = new URLSearchParams({ view: 'roster-portfolio', state: JSON.stringify({ ...current.state, checkedLeagueIds: [] }) })
      if (current.total === current.teams.length && current.teams.length) query.set('scope', current.teams.map(t => t.leagueId).join(','))
      const res = await fetch('/api/chat/chimmy?' + query, { credentials: 'include', cache: 'no-store' })
      if (!res.ok) throw new Error(m.refreshFailed)
      const next = readPortfolioEvidence((await res.json()).portfolio)
      if (!next) throw new Error(m.noComparison)
      setCurrent(next)
      onEvidenceChange?.(next)
    } catch (e) { setError(e instanceof Error ? e.message : m.failed) }
    finally { setBusy(false) }
  }
  return <section aria-label={m.label} className="my-3 min-w-0 rounded-xl border border-teal-400/25 bg-teal-500/5 p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-semibold">{m.compared(current.compared, current.total)}</p>
      <button type="button" onClick={() => void refresh()} disabled={busy} className="min-h-9 rounded-lg border border-white/20 px-2 disabled:opacity-50">{busy ? m.refreshing : m.refresh}</button>
    </div>
    <p className="mt-1 opacity-70">{scopeLabel} · {current.horizon === 'week' ? m.horizonWeek : current.horizon === 'dynasty' ? m.horizonDynasty : m.horizonSeason}</p>
    {onAsk && <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={m.horizonLabel}>
      {(['week', 'season', 'dynasty'] as const).map(h => <button type="button" key={h} aria-pressed={current.horizon === h} className="min-h-9 rounded-lg border border-white/15 px-2" onClick={() => onAsk(h === 'week' ? 'What about this week?' : h === 'dynasty' ? 'What about dynasty?' : 'What about the rest of this season?', current.state)}>{h === 'week' ? m.week : h === 'dynasty' ? m.dynasty : m.season}</button>)}
    </div>}
    <p className="mt-1 opacity-60">{m.checked(displayTime(current.generatedAt))}</p>
    {error && <p role="alert" className="mt-2 text-amber-300">{error}</p>}
    {current.status !== 'ready' && <p className="mt-2 text-amber-300">{current.status === 'blocked' ? m.blocked : m.partial}</p>}
    <ol className="mt-3 space-y-3">
      {visible.map((t) => <li key={t.leagueId} className="rounded-lg border border-white/10 p-2">
        <p className="font-semibold">{t.leagueName}</p>
        <p className="opacity-70">{t.teamName ?? m.noTeam} · {t.sport} {t.season}</p>
        <dl className="my-2 grid grid-cols-2 gap-2">
          <div><dt className="opacity-60">{m.strength}</dt><dd>{t.rank && t.outOf ? m.rankOf(t.rank, t.outOf) : m.unavailable}</dd></div>
          <div><dt className="opacity-60">{m.backup}</dt><dd>{t.metrics.find(m => m.key === 'depth')?.value != null ? t.metrics.find(m => m.key === 'depth')!.value + '%' : m.unavailable}</dd></div>
        </dl>
        <p className={t.stale ? 'text-amber-300' : 'opacity-60'}>{t.lastSyncedAt ? m.synced(displayTime(t.lastSyncedAt)) : t.stale ? m.syncUnknown : m.native}{t.stale ? m.refreshNeeded : ''}</p>
        <details className="mt-2">
          <summary className="min-h-8 cursor-pointer">{m.evidence}</summary>
          <ul className="space-y-2 py-2">{t.metrics.map(metric => <li key={metric.key}><strong>{known(metric.label)}: </strong>{metric.detail}</li>)}{t.gaps.map((g, i) => <li key={i} className="text-amber-300">{g}</li>)}</ul>
        </details>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={m.nextSteps(t.leagueName)}>
          {t.actions.map(a => a.href ? <a key={a.label} href={a.href} className="inline-flex min-h-9 items-center rounded-lg border border-teal-400/25 px-2">{known(a.label)}</a> :
            a.prompt && onAsk ? <button key={a.label} type="button" className="min-h-9 rounded-lg border border-teal-400/25 px-2" onClick={() => onAsk(a.prompt!, { ...current.state, focusLeagueId: t.leagueId })}>{known(a.label)}</button> : null)}
        </div>
      </li>)}
    </ol>
    {current.teams.length > 4 && <button type="button" className="mt-2 min-h-9 underline" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? m.fewer : m.all(current.teams.length)}</button>}
    {current.remaining > 0 && onAsk && <button type="button" className="mt-2 block min-h-9 underline" onClick={() => onAsk('Compare my remaining teams', current.state)}>{m.next(current.remaining)}</button>}
    <details className="mt-2"><summary className="min-h-8 cursor-pointer">{m.how}</summary><ul className="space-y-2 py-2">{current.methodology.map((line, i) => <li key={i}>{line}</li>)}{current.caveats.map((line, i) => <li key={'c' + i}>{line}</li>)}</ul></details>
  </section>
}

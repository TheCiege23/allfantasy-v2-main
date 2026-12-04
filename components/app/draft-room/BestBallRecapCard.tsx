'use client'

import type { BestBallDraftRecap } from '@/lib/post-draft/bestBallRecap'

/**
 * The draft recap's best ball card (audit item H): one league line, then every team's position counts, depth
 * shortfalls, QB stacks and bye pile-ups. Your team first. Renders nothing outside a best ball league.
 */
export function BestBallRecapCard({
  recap,
  currentUserRosterId,
}: {
  recap: BestBallDraftRecap | null | undefined
  currentUserRosterId?: string | null
}) {
  if (!recap || !Array.isArray(recap.teams) || recap.teams.length === 0) return null
  const teams = [...recap.teams].sort(
    (a, b) => Number(b.rosterId === currentUserRosterId) - Number(a.rosterId === currentUserRosterId),
  )
  return (
    <div className="rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.05] p-4" data-testid="post-draft-recap-card-best-ball">
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-cyan-300">Best ball</p>
      <p className="mt-1.5 text-sm text-white/90" data-testid="best-ball-recap-headline">
        {recap.headline}
      </p>
      <ul className="mt-3 space-y-2">
        {teams.map((t) => {
          const mine = t.rosterId === currentUserRosterId
          return (
            <li
              key={t.rosterId}
              data-testid={`best-ball-recap-team-${t.rosterId}`}
              className={`rounded-xl border p-3 ${mine ? 'border-cyan-400/40 bg-cyan-500/[0.08]' : 'border-white/10 bg-white/[0.03]'}`}
            >
              <div className="flex items-baseline gap-2">
                <span className="truncate text-sm font-semibold text-white">{t.displayName}</span>
                {mine ? <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">You</span> : null}
              </div>
              <p className="mt-1 text-xs text-white/70" data-testid="best-ball-recap-counts">
                {t.counts.map((c) => `${c.position} ${c.count}`).join(' · ')}
              </p>
              <p className={`mt-1 text-xs ${t.short ? 'text-amber-300' : 'text-emerald-300'}`} data-testid="best-ball-recap-depth">
                {t.short ? `Short of best ball depth: ${t.short}` : 'Every best ball depth target met'}
              </p>
              {t.stacks.length ? (
                <p className="mt-1 text-xs text-white/80" data-testid="best-ball-recap-stacks">
                  {t.stacks.length === 1 ? 'QB stack' : 'QB stacks'}: {t.stacks.map((s) => `${s.team} (${s.players.join(', ')})`).join('; ')}
                </p>
              ) : null}
              {t.byeClusters.map((c) => (
                <p key={c.week} className="mt-1 text-xs text-amber-300" data-testid="best-ball-recap-bye">
                  {c.count} players share the week {c.week} bye
                </p>
              ))}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

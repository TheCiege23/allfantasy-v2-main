'use client'

/**
 * The league invite card (owner, 2026-11-30): "the invite link, visually upgraded … with the draft info".
 * Shown on /join?code= above the sign-in or join button. Everything on it comes from the invite preview
 * (lib/league-join/inviteLeagueCard.ts).
 */
import { CalendarClock, Crown, Users } from 'lucide-react'
import { sportDisplayName } from '@/lib/league-settings-hub/sportProfile'
import type { InviteLeagueCard as Card } from '@/lib/league-join/inviteLeagueCard'

function draftLine(draft: Card['draft']): { headline: string; detail: string | null } {
  const shape = [draft.type, draft.rounds ? `${draft.rounds} rounds` : null].filter(Boolean).join(' · ') || null
  if (draft.status === 'live') return { headline: 'The draft is live now', detail: shape }
  if (draft.status === 'complete') return { headline: 'The draft is done', detail: 'You can still take an open team.' }
  if (draft.status === 'scheduled' && draft.at) {
    const at = new Date(draft.at)
    const when = Number.isFinite(at.getTime())
      ? at.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : null
    return { headline: when ? `Draft · ${when}` : 'Draft scheduled', detail: shape }
  }
  return { headline: 'Draft not scheduled yet', detail: shape }
}

export function LeagueInviteDraftDetails({ draft }: { draft: Card['draft'] }) {
  const { headline, detail } = draftLine(draft)
  return (
    <div className="flex items-start gap-2" data-testid="league-invite-draft">
      <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden />
      <div>
        <p className="font-semibold" style={{ color: 'var(--text)' }}>{headline}</p>
        {detail ? <p className="text-xs" style={{ color: 'var(--muted)' }}>{detail}</p> : null}
      </div>
    </div>
  )
}

export function LeagueInviteCard({ name, sport, card }: { name: string | null; sport: string | null; card: Card }) {
  const sportLabel = sportDisplayName(sport)
  const open = card.teamCount != null ? Math.max(0, card.teamCount - card.teamsFilled) : null
  return (
    <section
      className="overflow-hidden rounded-2xl border"
      style={{ borderColor: 'var(--border)', background: 'color-mix(in srgb, var(--panel) 70%, transparent)' }}
      data-testid="league-invite-card"
    >
      <div
        className="flex items-center gap-3 px-4 py-4"
        style={{ background: 'linear-gradient(135deg, color-mix(in srgb, var(--accent) 22%, transparent), transparent 70%)' }}
      >
        {card.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.logoUrl} alt="" className="h-14 w-14 rounded-xl object-cover" />
        ) : (
          <div
            className="flex h-14 w-14 items-center justify-center rounded-xl text-xl font-black"
            style={{ background: 'color-mix(in srgb, var(--accent) 30%, transparent)', color: 'var(--text)' }}
            aria-hidden
          >
            {(name ?? '?').trim().charAt(0).toUpperCase()}
          </div>
        )}
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
            You’re invited
          </p>
          <h2 className="truncate text-lg font-bold" style={{ color: 'var(--text)' }}>{name ?? 'A fantasy league'}</h2>
          <p className="text-sm" style={{ color: 'var(--muted)' }} data-testid="league-invite-format">
            {[sportLabel, card.format].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>
      <div className="grid gap-2 px-4 py-3 text-sm">
        <LeagueInviteDraftDetails draft={card.draft} />
        {card.teamCount != null ? (
          <div className="flex items-center gap-2" data-testid="league-invite-teams">
            <Users className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden />
            <p style={{ color: 'var(--text)' }}>
              {card.teamsFilled} of {card.teamCount} teams {card.imported ? 'claimed on AllFantasy' : 'filled'}
              {!card.imported && open ? <span style={{ color: 'var(--muted)' }}> · {open} open</span> : null}
            </p>
          </div>
        ) : null}
        {card.commissioner ? (
          <div className="flex items-center gap-2">
            <Crown className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden />
            <p style={{ color: 'var(--muted)' }}>Commissioner: <span style={{ color: 'var(--text)' }}>{card.commissioner}</span></p>
          </div>
        ) : null}
      </div>
    </section>
  )
}

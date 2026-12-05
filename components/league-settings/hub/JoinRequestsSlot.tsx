'use client'

import { useCallback, useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'

/**
 * "Waiting to join" (2026-12-02): everyone who asked for a seat and is waiting on the commissioner, in one card on
 * the Settings hub (top of Members, and top of the Commissioner Hub). Two kinds of request reach a commissioner:
 *
 * - CAREER LEVEL — in a league openly listed on Find a League (whose link is public), a join from a manager more
 *   than 3 Career Levels from the league's level is held for approval (lib/league-join/classRequests.ts). A league
 *   that is not listed lets anyone with its link straight in (careerJoinGate `linkSkipsCareerGate`). Read and answered on `/api/commissioner/leagues/:id/invite`
 *   (GET `managerClass.requests`; PATCH `{ action: 'approve' | 'decline', userId }`).
 * - FIND A LEAGUE — "Ask to join" on a private listed league (`/api/find-league/leagues/:id/request`;
 *   PATCH `{ requestId, action }`).
 *
 * 🛑 Before this card, a native league had NO screen listing the first kind: its only list (ManagerClassPanel) lived
 * in the old settings panel, which native leagues no longer open, while the request notification's "Review request"
 * still pointed at league settings. Commissioners were told to review requests they could not find.
 *
 * Draws nothing when nobody is waiting, so it costs a commissioner no space on a quiet day. Either source failing (a
 * co-commissioner without the league area gets a 403 on one) leaves the other's requests showing.
 */

type Person = {
  key: string
  source: 'level' | 'finder'
  id: string
  name: string
  detail: string
  note: string | null
}

type ClassRequest = { userId: string; username: string | null; displayName: string | null; careerLevel: number; history: string; requestedAt: string }
type FinderRequest = { id: string; status: string; message: string | null; createdAt: string; name: string; username: string | null }

function day(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url, { cache: 'no-store', credentials: 'include' })
    return r.ok ? ((await r.json()) as T) : null
  } catch {
    return null
  }
}

export function JoinRequestsSlot({ leagueId }: { leagueId: string }) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const id = encodeURIComponent(leagueId)
  const classUrl = `/api/commissioner/leagues/${id}/invite`
  const finderUrl = `/api/find-league/leagues/${id}/request`
  const [people, setPeople] = useState<Person[] | null>(null)
  const [band, setBand] = useState<[number, number] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [status, setStatus] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const load = useCallback(async () => {
    const [cls, finder] = await Promise.all([
      getJson<{ managerClass?: { band?: [number, number]; requests?: ClassRequest[] } | null }>(classUrl),
      getJson<{ requests?: FinderRequest[] }>(finderUrl),
    ])
    const list: Person[] = []
    for (const r of cls?.managerClass?.requests ?? []) {
      list.push({
        key: `level:${r.userId}`,
        source: 'level',
        id: r.userId,
        name: r.username ? `@${r.username}` : r.displayName ?? 'Manager',
        detail: `Career Level ${r.careerLevel} · asked ${day(r.requestedAt)}`,
        note: r.history || null,
      })
    }
    for (const r of finder?.requests ?? []) {
      if (r.status !== 'pending') continue
      list.push({
        key: `finder:${r.id}`,
        source: 'finder',
        id: r.id,
        name: r.username ? `@${r.username}` : r.name,
        detail: `Asked from Find a League · ${day(r.createdAt)}`,
        note: r.message,
      })
    }
    setBand(cls?.managerClass?.band ?? null)
    setPeople(list)
  }, [classUrl, finderUrl])

  useEffect(() => {
    void load()
  }, [load])

  const decide = async (p: Person, action: 'approve' | 'decline') => {
    setBusy(`${action}:${p.key}`)
    setStatus(null)
    try {
      const r = await fetch(p.source === 'level' ? classUrl : finderUrl, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p.source === 'level' ? { action, userId: p.id } : { action, requestId: p.id }),
      })
      const body = (await r.json().catch(() => ({}))) as { error?: string }
      if (!r.ok) {
        setStatus({ tone: 'error', text: body.error || t('That did not save. Try again.') })
        return
      }
      setStatus({
        tone: 'ok',
        text: action === 'approve' ? `${p.name} ${t('can join now. They got a notice with the link.')}` : `${t('Declined')} ${p.name}.`,
      })
      await load()
    } catch {
      setStatus({ tone: 'error', text: t('That did not save. Try again.') })
    } finally {
      setBusy(null)
    }
  }

  // Nobody waiting: draw nothing, except the result of the last answer so the commissioner sees it went through.
  if (!people || (people.length === 0 && !status)) return null

  return (
    <section className="af-lsh-card" aria-labelledby="af-lsh-join-title" id="af-lsh-join-requests" data-testid="hub-join-requests">
      <div className="af-lsh-card-head">
        <div>
          <h2 id="af-lsh-join-title">{people.length ? `${t('Waiting to join')} · ${people.length}` : t('Waiting to join')}</h2>
          <p>
            {people.some((p) => p.source === 'level') && band
              ? t(`This league is open on Find a League, so its link is public: levels ${band[0]}–${band[1]} join straight in, everyone else waits for you here.`)
              : t('These managers asked for a seat. Let them in or decline.')}
          </p>
        </div>
      </div>
      <div className="af-lsh-list">
        {people.map((p) => (
          <div className="af-lsh-row" key={p.key} data-testid={`hub-join-request-${p.source}`} style={{ flexWrap: 'wrap', gap: 12 }}>
            <span className="af-lsh-row-copy" style={{ flex: '1 1 220px', minWidth: 0 }}>
              <span>{p.name}</span>
              <span>{p.detail}</span>
              {p.note ? <span>{p.note}</span> : null}
            </span>
            <span style={{ display: 'flex', gap: 8, flex: '0 0 auto' }}>
              <button
                type="button"
                className="af-lsh-btn"
                data-variant="primary"
                disabled={busy !== null}
                onClick={() => void decide(p, 'approve')}
                data-testid="hub-join-request-approve"
              >
                {busy === `approve:${p.key}` ? t('Letting in…') : t('Let them in')}
              </button>
              <button
                type="button"
                className="af-lsh-btn"
                disabled={busy !== null}
                onClick={() => void decide(p, 'decline')}
                data-testid="hub-join-request-decline"
              >
                {busy === `decline:${p.key}` ? t('Declining…') : t('Decline')}
              </button>
            </span>
          </div>
        ))}
        {status ? (
          <p className="af-lsh-empty" role="status" style={{ color: status.tone === 'error' ? 'var(--lsh-bad)' : undefined }}>
            {status.text}
          </p>
        ) : null}
      </div>
    </section>
  )
}

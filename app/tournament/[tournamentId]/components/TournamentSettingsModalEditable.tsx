'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { LeagueSkinCard } from '@/components/league-settings/LeagueSkinCard'
import type { LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { useTournamentUi } from '@/app/tournament/[tournamentId]/TournamentUiContext'

const TABS: { id: string; label: string; icon: string }[] = [
  { id: 'general', label: 'General', icon: '🏆' },
  { id: 'conferences', label: 'Conferences', icon: '🗺' },
  { id: 'leagues', label: 'Leagues', icon: '🎯' },
  { id: 'rounds', label: 'Rounds', icon: '📅' },
  // One tab where Scoring, Roster, Waivers and Trades each edited a picked league here (2026-12-02): a tournament's
  // leagues now open their own league page, and each league's settings are edited on its shared Settings page.
  { id: 'league-settings', label: 'League settings', icon: '📊' },
  { id: 'playoffs', label: 'Playoffs', icon: '🏅' },
  { id: 'advanced', label: 'Advanced', icon: '⚙️' },
]

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6 rounded-xl border border-[var(--tournament-border)] bg-black/20 p-4">
      <h3 className="mb-3 text-[12px] font-bold uppercase tracking-wide text-[var(--tournament-text-dim)]">
        {title}
      </h3>
      {children}
    </section>
  )
}

function SettingRow({
  label,
  value,
  onChange,
  type = 'text',
}: {
  label: string
  value: string | number | boolean
  onChange?: (value: any) => void
  type?: 'text' | 'number' | 'select' | 'checkbox'
}) {
  const stringValue = typeof value === 'boolean' ? String(value) : String(value ?? '')
  const numberValue = typeof value === 'number' ? value : Number(value || 0)

  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-white/10 bg-black/10 px-3 py-2 mb-2">
      <label className="text-[13px] font-medium text-white">{label}</label>
      <div className="flex gap-2">
        {type === 'checkbox' ? (
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => onChange?.(e.target.checked)}
            aria-label={label}
            title={label}
            className="h-4 w-4 rounded border-white/20 bg-black/20 cursor-pointer"
          />
        ) : type === 'number' ? (
          <input
            type="number"
            value={numberValue}
            onChange={(e) => onChange?.(parseInt(e.target.value, 10))}
            aria-label={label}
            title={label}
            className="w-20 rounded border border-white/20 bg-black/30 px-2 py-1 text-[13px] text-white text-right"
          />
        ) : type === 'select' ? (
          <select
            value={stringValue}
            onChange={(e) => onChange?.(e.target.value)}
            aria-label={label}
            title={label}
            className="rounded border border-white/20 bg-black/30 px-2 py-1 text-[13px] text-white"
          >
            <option value="PPR">PPR</option>
            <option value="HALF_PPR">Half-PPR</option>
            <option value="STANDARD">Standard</option>
          </select>
        ) : (
          <input
            type="text"
            value={stringValue}
            onChange={(e) => onChange?.(e.target.value)}
            aria-label={label}
            title={label}
            className="rounded border border-white/20 bg-black/30 px-2 py-1 text-[13px] text-white w-40 text-right"
          />
        )}
      </div>
    </div>
  )
}

export function TournamentSettingsModalEditable({
  open,
  onClose,
  tournamentId,
  viewerUserId,
}: {
  open: boolean
  onClose: () => void
  tournamentId: string
  viewerUserId: string | null
}) {
  const ctx = useTournamentUi()
  const { shell, conferences, rounds, tournamentLeagues, legacyFeederLeagues } = ctx
  const [tab, setTab] = useState('general')
  const [saving, setSaving] = useState(false)
  const [rebalancing, setRebalancing] = useState(false)
  const router = useRouter()
  /** Bumped when a skin save fails, so the picker goes back to the saved one. */
  const [skinReset, setSkinReset] = useState(0)
  // Tournament-level edits collected by the General/Playoffs/Advanced tabs.
  // Keys must match the body shape accepted by /api/tournament/[id]/settings/update.
  const [tournamentEdits, setTournamentEdits] = useState<Record<string, unknown>>({})

  const setTournamentEdit = (key: string, value: unknown) => {
    setTournamentEdits((prev) => ({ ...prev, [key]: value }))
  }
  const tournamentEditValue = (key: string, fallback: unknown): unknown =>
    Object.prototype.hasOwnProperty.call(tournamentEdits, key) ? tournamentEdits[key] : fallback

  const saveTournamentEdits = async () => {
    if (Object.keys(tournamentEdits).length === 0) {
      toast.message('No changes to save')
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/tournament/${tournamentId}/settings/update`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tournamentEdits),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to update tournament')
        return
      }
      toast.success(`Saved ${Array.isArray(data.changed) ? data.changed.length : 0} field(s)`)
      setTournamentEdits({})
    } catch (err) {
      console.error('[tournament-settings-save]', err)
      toast.error('Something went wrong')
    } finally {
      setSaving(false)
    }
  }

  const saveSkin = async (skin: LeagueCustomSkin | null) => {
    try {
      const res = await fetch(`/api/tournament/${tournamentId}/settings/update`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueSkin: skin ?? 'standard' }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error ?? 'Could not save the skin')
      toast.success('Skin saved')
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the skin')
      setSkinReset((n) => n + 1)
    }
  }

  const handleRebalance = async () => {
    if (!confirm('Redistribute rosters across feeder leagues so every league reaches its target size? Only works before tournament lock.')) return
    setRebalancing(true)
    try {
      const res = await fetch(`/api/tournament/${tournamentId}/rebalance`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data?.error ?? 'Rebalance failed')
        return
      }
      toast.success(`Moved ${data.moved ?? 0} roster(s)`)
    } catch (err) {
      console.error('[tournament-rebalance]', err)
      toast.error('Rebalance failed')
    } finally {
      setRebalancing(false)
    }
  }

  const leaguesByConf = useMemo(() => {
    const m = new Map<string, typeof tournamentLeagues>()
    for (const tl of tournamentLeagues) {
      const k = tl.conferenceId ?? '_'
      const arr = m.get(k) ?? []
      arr.push(tl)
      m.set(k, arr)
    }
    return m
  }, [tournamentLeagues])

  if (!open) return null

  if (!viewerUserId || !ctx.isCommissioner) return null

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm md:items-center md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tournament-settings-title"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex h-[100dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-[var(--tournament-border)] bg-[var(--tournament-panel)] shadow-2xl md:h-[90vh] md:rounded-2xl">
        <div className="flex items-center justify-between border-b border-[var(--tournament-border)] px-4 py-3">
          <h2 id="tournament-settings-title" className="text-[15px] font-bold text-white">
            Tournament settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-[13px] text-white/50 hover:bg-white/10 hover:text-white"
            data-testid="tournament-settings-close"
          >
            Close
          </button>
        </div>

        <div className="scrollbar-none flex gap-1 overflow-x-auto border-b border-[var(--tournament-border)] px-2 py-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`shrink-0 rounded-lg px-3 py-2 text-[12px] font-semibold whitespace-nowrap ${
                tab === t.id ? 'bg-cyan-500/20 text-cyan-200' : 'text-[var(--tournament-text-mid)] hover:bg-white/5'
              }`}
              data-testid={`tournament-settings-tab-${t.id}`}
            >
              <span className="mr-1">{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {tab === 'general' ? (
            <>
              <Section title="Tournament identity">
                <SettingRow
                  label="Tournament name"
                  value={String(tournamentEditValue('name', shell.name) ?? '')}
                  onChange={(v) => setTournamentEdit('name', v)}
                />
                <SettingRow
                  label="Description"
                  value={String(tournamentEditValue('description', (ctx as any).legacyTournament?.description ?? '') ?? '')}
                  onChange={(v) => setTournamentEdit('description', v)}
                />
              </Section>
              {ctx.skinPicker ? (
                <div className="mb-6">
                  <LeagueSkinCard
                    key={skinReset}
                    league={{ leagueType: 'tournament' }}
                    initial={ctx.skinPicker.current}
                    canEdit
                    hasAfCommissionerSub={ctx.skinPicker.hasPlan}
                    cardClassName="rounded-xl border border-[var(--tournament-border)] bg-black/20 p-4"
                    onSave={(skin) => void saveSkin(skin)}
                  />
                </div>
              ) : null}
              <Section title="Tournament structure (read-only)">
                <dl className="grid gap-2 text-[13px]">
                  <div className="flex justify-between gap-4 p-2 rounded-lg border border-white/10 bg-black/10">
                    <dt className="text-[var(--tournament-text-dim)]">Sport</dt>
                    <dd className="text-right text-white">{shell.sport}</dd>
                  </div>
                  <div className="flex justify-between gap-4 p-2 rounded-lg border border-white/10 bg-black/10">
                    <dt className="text-[var(--tournament-text-dim)]">Max participants</dt>
                    <dd className="text-right text-white">{shell.maxParticipants}</dd>
                  </div>
                  <div className="flex justify-between gap-4 p-2 rounded-lg border border-white/10 bg-black/10">
                    <dt className="text-[var(--tournament-text-dim)]">Conferences × leagues × teams</dt>
                    <dd className="text-right text-white">
                      {shell.conferenceCount} × {shell.leaguesPerConference} × {shell.teamsPerLeague}
                    </dd>
                  </div>
                </dl>
                <p className="mt-2 text-[11px] text-[var(--tournament-text-dim)]">
                  Sport and structure cannot be changed mid-tournament — they would orphan in-flight rounds.
                </p>
              </Section>
              <button
                onClick={() => void saveTournamentEdits()}
                disabled={saving}
                className="w-full rounded-lg bg-cyan-600 px-4 py-2 text-[13px] font-bold text-white hover:bg-cyan-700 disabled:opacity-50"
                data-testid="tournament-settings-save-general"
              >
                {saving ? 'Saving…' : 'Save tournament details'}
              </button>
            </>
          ) : null}

          {tab === 'league-settings' ? (
            <Section title="Each league's settings">
              <p className="mb-3 text-[12px] text-[var(--tournament-text-mid)]">
                Scoring, roster, waivers and trades are set league by league, on each league&rsquo;s own Settings page &mdash;
                the same page every league uses.
              </p>
              <ul className="space-y-2" data-testid="tournament-settings-league-links">
                {(legacyFeederLeagues ?? []).map((league) => (
                  <li key={league.leagueId}>
                    <a
                      href={`/league/${encodeURIComponent(league.leagueId)}?view=settings`}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[var(--tournament-border)] bg-black/15 px-3 py-2 text-[13px] font-semibold text-white hover:bg-white/5"
                      data-testid={`tournament-settings-league-${league.leagueId}`}
                    >
                      <span>{league.name}</span>
                      <span aria-hidden className="text-[var(--tournament-text-dim)]">Open settings →</span>
                    </a>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          {tab === 'conferences' ? (
            <Section title="Conferences">
              <ul className="space-y-3">
                {conferences.map((c) => (
                  <li
                    key={c.id}
                    className="rounded-lg border border-[var(--tournament-border)] bg-black/15 p-3 text-[13px]"
                  >
                    <p className="font-semibold text-white">{c.name}</p>
                    <p className="text-[11px] text-[var(--tournament-text-dim)]">{c.slug}</p>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {tab === 'leagues' ? (
            <>
              <Section title="League names">
                {conferences.map((c) => (
                  <div key={c.id} className="mb-4">
                    <p className="mb-2 text-[12px] font-bold text-cyan-200/90">{c.name}</p>
                    <ul className="space-y-1">
                      {(leaguesByConf.get(c.id) ?? []).map((l) => (
                        <li key={l.id} className="text-[13px] text-white/90">
                          {l.name}{' '}
                          <span className="text-[11px] text-[var(--tournament-text-dim)]">({l.status})</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </Section>
              <Section title="Rebalance feeder leagues">
                <p className="mb-3 text-[12px] text-[var(--tournament-text-mid)]">
                  Move rosters between feeder leagues so each league reaches its target size. Only works
                  before the tournament is locked.
                </p>
                <button
                  onClick={() => void handleRebalance()}
                  disabled={rebalancing}
                  className="rounded-lg bg-cyan-600 px-4 py-2 text-[13px] font-bold text-white hover:bg-cyan-700 disabled:opacity-50"
                  data-testid="tournament-settings-rebalance"
                >
                  {rebalancing ? 'Rebalancing…' : 'Rebalance now'}
                </button>
              </Section>
            </>
          ) : null}

          {tab === 'rounds' ? (
            <Section title="Rounds">
              <ul className="space-y-2">
                {rounds.map((r) => (
                  <li
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--tournament-border)] bg-black/15 px-3 py-2 text-[12px]"
                  >
                    <span className="font-semibold text-white">
                      R{r.roundNumber}: {r.roundLabel}
                    </span>
                    <span className="text-[var(--tournament-text-dim)]">
                      Wk {r.weekStart}–{r.weekEnd} · {r.status}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {tab === 'playoffs' ? (
            <>
              <Section title="Advancement defaults">
                <SettingRow
                  label="Advancing per league (next round)"
                  value={Number(tournamentEditValue('advancementPerLeague', (ctx as any).legacyTournament?.settings?.advancementPerLeague ?? 4))}
                  onChange={(v) => setTournamentEdit('advancementPerLeague', Number(v))}
                  type="number"
                />
                <SettingRow
                  label="Bench spots in elimination rounds"
                  value={Number(tournamentEditValue('benchSpotsElimination', (ctx as any).legacyTournament?.settings?.benchSpotsElimination ?? 2))}
                  onChange={(v) => setTournamentEdit('benchSpotsElimination', Number(v))}
                  type="number"
                />
                <SettingRow
                  label="FAAB budget per round"
                  value={Number(tournamentEditValue('faabBudgetDefault', (ctx as any).legacyTournament?.settings?.faabBudgetDefault ?? 100))}
                  onChange={(v) => setTournamentEdit('faabBudgetDefault', Number(v))}
                  type="number"
                />
                <SettingRow
                  label="Reset FAAB every round"
                  value={Boolean(tournamentEditValue('faabResetByRound', (ctx as any).legacyTournament?.settings?.faabResetByRound ?? true))}
                  onChange={(v) => setTournamentEdit('faabResetByRound', Boolean(v))}
                  type="checkbox"
                />
              </Section>
              <Section title="Bubble round (pre-elimination only)">
                <SettingRow
                  label="Enable bubble round"
                  value={Boolean(tournamentEditValue('bubbleEnabled', (ctx as any).legacyTournament?.settings?.bubbleEnabled ?? false))}
                  onChange={(v) => setTournamentEdit('bubbleEnabled', Boolean(v))}
                  type="checkbox"
                />
                <SettingRow
                  label="Bubble size per conference"
                  value={Number(tournamentEditValue('bubbleSize', (ctx as any).legacyTournament?.settings?.bubbleSize ?? 0))}
                  onChange={(v) => setTournamentEdit('bubbleSize', Number(v))}
                  type="number"
                />
              </Section>
              <button
                onClick={() => void saveTournamentEdits()}
                disabled={saving}
                className="w-full rounded-lg bg-cyan-600 px-4 py-2 text-[13px] font-bold text-white hover:bg-cyan-700 disabled:opacity-50"
                data-testid="tournament-settings-save-playoffs"
              >
                {saving ? 'Saving…' : 'Save playoff settings'}
              </button>
            </>
          ) : null}

          {tab === 'advanced' ? (
            <>
              <Section title="Draft type (locked once elimination starts)">
                <p className="mb-2 text-[11px] text-[var(--tournament-text-dim)]">
                  Applies to every redraft from this point forward — feeder league draft sessions inherit it.
                </p>
                <select
                  value={String(tournamentEditValue('draftType', (ctx as any).legacyTournament?.settings?.draftType ?? 'snake'))}
                  onChange={(e) => setTournamentEdit('draftType', e.target.value)}
                  aria-label="Draft type"
                  className="w-full rounded border border-white/20 bg-black/30 px-2 py-1.5 text-[13px] text-white"
                  data-testid="tournament-settings-draft-type"
                >
                  <option value="snake">Snake</option>
                  <option value="auction">Auction</option>
                </select>
              </Section>
              <button
                onClick={() => void saveTournamentEdits()}
                disabled={saving}
                className="w-full rounded-lg bg-cyan-600 px-4 py-2 text-[13px] font-bold text-white hover:bg-cyan-700 disabled:opacity-50"
                data-testid="tournament-settings-save-advanced"
              >
                {saving ? 'Saving…' : 'Save advanced settings'}
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}

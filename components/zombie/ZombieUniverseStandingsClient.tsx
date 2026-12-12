'use client'

/**
 * The universe tracker: the app's version of the Zombie Universe spreadsheet (Zombie audit, P1 item 7).
 *
 * One sheet for the whole universe, laid out the way the spreadsheet is: the top tier first, each tier split by
 * league, a banner on any league the Horde has taken, and the columns the sheet keeps (status, points, Outbreak
 * Points, serums, weapons, week killed, killed by). Members read it. The universe owner can also change a team's
 * status from here, with a reason, through the same guarded `override_status` action as the league's
 * commissioner tools (it refuses during a settling week, under a stat-correction hold, and for an NFL Whisperer
 * seat) and which writes the league's audit log. Outbreak Points, items and "killed by" stay read-only: the
 * weekly settlement owns them and rebuilds them from its own ledgers.
 */

import { Fragment, useEffect, useMemo, useState } from 'react'
import { Search, TrendingDown, TrendingUp } from 'lucide-react'
import { ZombieStatusBadge } from '@/app/zombie/components/ZombieStatusBadge'
import { OVERRIDABLE_ZOMBIE_STATUSES } from '@/lib/zombie/statusOverride'
import type { ZombieMovementProjection, ZombieUniverseStandingsRow } from './types'

interface ZombieUniverseStandingsClientProps {
  universeId: string
  season?: number
}

type LeagueGroup = { leagueId: string; leagueName: string; takeoverWeek: number | null; rows: ZombieUniverseStandingsRow[] }
type TierGroup = { levelName: string; rank: number; leagues: LeagueGroup[] }

function movementTone(reason?: string) {
  const value = (reason ?? '').toLowerCase()
  if (value.includes('promot')) return 'text-emerald-200 bg-emerald-500/10 border-emerald-500/20'
  if (value.includes('relegat') || value.includes('drop')) return 'text-rose-100 bg-rose-500/10 border-rose-500/20'
  return 'text-white/75 bg-white/5 border-white/10'
}

const teamName = (row: ZombieUniverseStandingsRow) => row.displayName || 'Unnamed team'
const rowKey = (row: ZombieUniverseStandingsRow) => `${row.leagueId}:${row.rosterId}`

export function ZombieUniverseStandingsClient({ universeId, season }: ZombieUniverseStandingsClientProps) {
  const [standings, setStandings] = useState<ZombieUniverseStandingsRow[]>([])
  const [movement, setMovement] = useState<ZombieMovementProjection[]>([])
  const [canEdit, setCanEdit] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filterLevel, setFilterLevel] = useState<string>('')
  const [filterStatus, setFilterStatus] = useState<string>('')
  const [editing, setEditing] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const url = new URL(`/api/zombie-universe/${encodeURIComponent(universeId)}/standings`, window.location.origin)
        if (season != null) url.searchParams.set('season', String(season))
        const res = await fetch(url.toString(), { cache: 'no-store' })
        if (!active) return
        if (!res.ok) {
          setError('Failed to load standings')
          return
        }
        const data = await res.json()
        setStandings(Array.isArray(data.standings) ? data.standings : [])
        setMovement(Array.isArray(data.movementProjections) ? data.movementProjections : [])
        setCanEdit(data.canEdit === true)
      } catch {
        if (active) setError('Request failed')
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => {
      active = false
    }
  }, [universeId, season])

  const movementByRoster = useMemo(() => {
    const map = new Map<string, ZombieMovementProjection>()
    for (const row of movement) map.set(row.rosterId, row)
    return map
  }, [movement])

  /** "Killed by" names the team from the same league; a pointer redacted for a hidden Whisperer is null. */
  const nameByRoster = useMemo(() => new Map(standings.map((row) => [rowKey(row), teamName(row)])), [standings])
  const killedBy = (row: ZombieUniverseStandingsRow) =>
    row.killedByRosterId ? nameByRoster.get(`${row.leagueId}:${row.killedByRosterId}`) ?? '—' : '—'

  const filtered = useMemo(() => {
    let list = standings
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      list = list.filter((row) =>
        [teamName(row), row.levelName, row.leagueName ?? ''].some((value) => value.toLowerCase().includes(q)),
      )
    }
    if (filterLevel) list = list.filter((row) => row.levelId === filterLevel || row.levelName === filterLevel)
    if (filterStatus) list = list.filter((row) => row.status === filterStatus)
    return list
  }, [standings, search, filterLevel, filterStatus])

  const tiers = useMemo<TierGroup[]>(() => {
    const byTier = new Map<string, TierGroup>()
    for (const row of filtered) {
      const tier = byTier.get(row.levelName) ?? { levelName: row.levelName, rank: row.levelRank ?? 0, leagues: [] }
      byTier.set(row.levelName, tier)
      let league = tier.leagues.find((l) => l.leagueId === row.leagueId)
      if (!league) {
        league = { leagueId: row.leagueId, leagueName: row.leagueName || 'League', takeoverWeek: row.hordeTakeoverWeek ?? null, rows: [] }
        tier.leagues.push(league)
      }
      league.rows.push(row)
    }
    const tiersOut = [...byTier.values()].sort((a, b) => b.rank - a.rank || a.levelName.localeCompare(b.levelName))
    for (const tier of tiersOut) {
      tier.leagues.sort((a, b) => a.leagueName.localeCompare(b.leagueName))
      for (const league of tier.leagues) league.rows.sort((a, b) => b.totalPoints - a.totalPoints)
    }
    return tiersOut
  }, [filtered])

  const levels = useMemo(() => [...new Set(standings.map((row) => row.levelName))].sort(), [standings])
  const statuses = useMemo(() => [...new Set(standings.map((row) => row.status))].sort(), [standings])

  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, row) => {
        const status = row.status.toLowerCase()
        if (status.includes('zombie')) acc.zombies += 1
        if (status.includes('survivor') || status.includes('revived')) acc.survivors += 1
        if (status.includes('whisperer')) acc.whisperers += 1
        return acc
      },
      { survivors: 0, zombies: 0, whisperers: 0 },
    )
  }, [filtered])

  function applyStatus(row: ZombieUniverseStandingsRow, status: string) {
    setStandings((prev) => prev.map((r) => (rowKey(r) === rowKey(row) ? { ...r, status } : r)))
    setEditing(null)
  }

  if (loading) {
    return (
      <div className="flex min-h-[240px] items-center justify-center rounded-3xl border border-white/10 bg-white/[0.03] p-8">
        <p className="text-sm text-white/60">Loading standings...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-4">
        <p className="text-sm text-amber-200">{error}</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 sm:gap-3">
        <div className="min-w-[92px] flex-1 rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-white/55 sm:tracking-[0.2em]">Survivors</p>
          <p className="mt-2 text-2xl font-black text-emerald-200">{totals.survivors}</p>
        </div>
        <div className="min-w-[92px] flex-1 rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-white/55 sm:tracking-[0.2em]">Zombies</p>
          <p className="mt-2 text-2xl font-black text-rose-100">{totals.zombies}</p>
        </div>
        <div className="min-w-[92px] flex-1 rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-white/55 sm:tracking-[0.2em]">Whisperers</p>
          <p className="mt-2 text-2xl font-black text-amber-200">{totals.whisperers}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" aria-hidden />
          <input
            type="text"
            aria-label="Search teams, tiers and leagues"
            placeholder="Search teams, tiers, leagues..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-h-[44px] w-full rounded-2xl border border-white/20 bg-white/5 py-3 pl-10 pr-3 text-sm text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
          />
        </div>
        <select
          aria-label="Tier"
          value={filterLevel}
          onChange={(e) => setFilterLevel(e.target.value)}
          className="min-h-[44px] rounded-2xl border border-white/20 bg-white/5 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-rose-500/40"
        >
          <option value="">All tiers</option>
          {levels.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
        <select
          aria-label="Status"
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="min-h-[44px] rounded-2xl border border-white/20 bg-white/5 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-rose-500/40"
        >
          <option value="">All statuses</option>
          {statuses.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>
      </div>

      {tiers.map((tier) => (
        <section key={tier.levelName} aria-label={`${tier.levelName} tier`} data-testid="tracker-tier" className="space-y-3">
          <h2 className="text-[13px] font-black uppercase tracking-[0.22em] text-white/80">{tier.levelName}</h2>
          {tier.leagues.map((league) => (
            <div key={league.leagueId} data-testid="tracker-league" className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03]">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-white/10 px-4 py-3">
                <h3 className="text-base font-bold text-white">{league.leagueName}</h3>
                <p className="text-xs text-white/60">{league.rows.length} teams</p>
              </div>
              {league.takeoverWeek != null ? (
                <p role="status" data-testid="tracker-horde-banner" className="border-b border-rose-500/30 bg-rose-500/15 px-4 py-2.5 text-sm font-semibold text-rose-50">
                  The Horde took over in Week {league.takeoverWeek}. Regular matchups continue.
                </p>
              ) : null}

              {/* Phone and tablet: one card per team. */}
              <div className="grid grid-cols-1 gap-2 p-2 sm:p-3 lg:hidden">
                {league.rows.map((row) => {
                  const projection = movementByRoster.get(row.rosterId)
                  return (
                    <article key={rowKey(row)} className="min-w-0 rounded-2xl border border-white/10 bg-black/20 p-3" data-testid="tracker-card">
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                        <h4 className="min-w-0 break-words text-base font-bold text-white">{teamName(row)}</h4>
                        <ZombieStatusBadge status={row.status} />
                      </div>
                      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[13px]">
                        <dt className="text-white/55">Points</dt>
                        <dd className="text-right font-semibold tabular-nums text-white">{row.totalPoints.toFixed(1)}</dd>
                        <dt className="text-white/55">Outbreak Points</dt>
                        <dd className="text-right font-semibold tabular-nums text-white">{row.winnings.toFixed(1)}</dd>
                        <dt className="text-white/55">Serums · weapons</dt>
                        <dd className="text-right font-semibold tabular-nums text-white">{row.serums} · {row.weapons}</dd>
                        <dt className="text-white/55">Killed</dt>
                        <dd className="truncate text-right text-white">
                          {row.weekKilled == null ? '—' : killedBy(row) === '—' ? `Wk ${row.weekKilled}` : `Wk ${row.weekKilled} · ${killedBy(row)}`}
                        </dd>
                        <dt className="text-white/55">Next year</dt>
                        <dd className="text-right">
                          <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${movementTone(projection?.reason)}`}>
                            {projection?.reason?.toLowerCase().includes('relegat') ? <TrendingDown className="h-3.5 w-3.5" aria-hidden /> : <TrendingUp className="h-3.5 w-3.5" aria-hidden />}
                            {projection?.projectedLevelName ?? row.levelName}
                          </span>
                        </dd>
                      </dl>
                      {canEdit && row.ownerUserId ? (
                        editing === rowKey(row) ? (
                          <StatusForm row={row} onCancel={() => setEditing(null)} onSaved={(status) => applyStatus(row, status)} />
                        ) : (
                          <ChangeStatusButton name={teamName(row)} onOpen={() => setEditing(rowKey(row))} />
                        )
                      ) : null}
                    </article>
                  )
                })}
              </div>

              {/* Desktop: the spreadsheet. */}
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full min-w-[900px] table-fixed text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/10 text-white/75">
                      <th className="w-[20%] p-3 font-medium">Team</th>
                      <th className="w-[17%] p-3 font-medium">Status</th>
                      <th className="w-[8%] p-3 text-right font-medium">Points</th>
                      <th className="w-[12%] p-3 text-right font-medium">Outbreak Points</th>
                      <th className="w-[7%] p-3 text-right font-medium">Serums</th>
                      <th className="w-[8%] p-3 text-right font-medium">Weapons</th>
                      <th className="w-[9%] p-3 font-medium">Week killed</th>
                      <th className="w-[10%] p-3 font-medium">Killed by</th>
                      <th className="w-[9%] p-3 font-medium">Next year</th>
                    </tr>
                  </thead>
                  <tbody>
                    {league.rows.map((row) => {
                      const projection = movementByRoster.get(row.rosterId)
                      const isEditing = editing === rowKey(row)
                      return (
                        <Fragment key={rowKey(row)}>
                        <tr className="border-b border-white/5 align-top" data-testid="tracker-row">
                          <td className="truncate p-3 font-semibold text-white" title={teamName(row)}>{teamName(row)}</td>
                          <td className="p-3">
                            <ZombieStatusBadge status={row.status} />
                            {canEdit && row.ownerUserId && !isEditing ? (
                              <ChangeStatusButton name={teamName(row)} onOpen={() => setEditing(rowKey(row))} />
                            ) : null}
                          </td>
                          <td className="p-3 text-right tabular-nums text-white/85">{row.totalPoints.toFixed(1)}</td>
                          <td className="p-3 text-right tabular-nums text-white/85">{row.winnings.toFixed(1)}</td>
                          <td className="p-3 text-right tabular-nums text-white/85">{row.serums}</td>
                          <td className="p-3 text-right tabular-nums text-white/85">{row.weapons}</td>
                          <td className="p-3 text-white/80">{row.weekKilled ?? '—'}</td>
                          <td className="truncate p-3 text-white/80" title={killedBy(row)}>{killedBy(row)}</td>
                          <td className="p-3">
                            <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold ${movementTone(projection?.reason)}`}>
                              {projection?.reason?.toLowerCase().includes('relegat') ? <TrendingDown className="h-3.5 w-3.5" aria-hidden /> : <TrendingUp className="h-3.5 w-3.5" aria-hidden />}
                              {projection?.projectedLevelName ?? row.levelName}
                            </span>
                          </td>
                        </tr>
                        {isEditing ? (
                          <tr className="border-b border-white/5">
                            <td colSpan={9} className="px-3 pb-4">
                              <StatusForm row={row} wide onCancel={() => setEditing(null)} onSaved={(status) => applyStatus(row, status)} />
                            </td>
                          </tr>
                        ) : null}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </section>
      ))}

      {filtered.length === 0 && <p className="py-8 text-center text-sm text-white/60">No teams match your filters.</p>}
    </div>
  )
}

function ChangeStatusButton({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Change status for ${name}`}
      className="ml-2 inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-sky-200 underline-offset-2 hover:underline"
    >
      Change
    </button>
  )
}

/**
 * The owner's status edit for one team: pick a status, say why, save. The server decides whether it is allowed
 * right now (a settling week, a correction hold, an NFL Whisperer seat) and says why not, so its message is shown
 * as it comes. Mounted only while open, so every opening starts from the team's current status.
 */
function StatusForm({
  row,
  wide = false,
  onCancel,
  onSaved,
}: {
  row: ZombieUniverseStandingsRow
  wide?: boolean
  onCancel: () => void
  onSaved: (status: string) => void
}) {
  const [status, setStatus] = useState(row.status)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const name = teamName(row)
  const canSave = status !== row.status && reason.trim().length >= 3 && !busy

  async function save() {
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/zombie/commissioner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ leagueId: row.leagueId, action: 'override_status', userId: row.ownerUserId, newStatus: status, reason: reason.trim() }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setMessage(data.error ?? 'That change was not saved.')
        return
      }
      onSaved(status)
    } catch {
      setMessage('That change was not saved. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className={`mt-2 rounded-xl border border-sky-400/30 bg-sky-500/[0.06] p-3 ${wide ? 'flex flex-wrap items-end gap-3' : 'space-y-2'}`}
      data-testid="tracker-status-editor"
      onSubmit={(e) => {
        e.preventDefault()
        if (canSave) void save()
      }}
    >
      <label className={`block text-xs font-semibold text-white/80 ${wide ? 'w-48' : ''}`}>
        New status for {name}
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="mt-1 block min-h-[44px] w-full rounded-lg border border-white/20 bg-black/40 px-2 text-sm text-white"
        >
          {!(OVERRIDABLE_ZOMBIE_STATUSES as readonly string[]).includes(row.status) ? <option value={row.status}>{row.status}</option> : null}
          {OVERRIDABLE_ZOMBIE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <label className={`block text-xs font-semibold text-white/80 ${wide ? 'min-w-[240px] flex-1' : ''}`}>
        Reason (goes in the league&apos;s audit log)
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={200}
          className="mt-1 block min-h-[44px] w-full rounded-lg border border-white/20 bg-black/40 px-2 text-sm text-white"
        />
      </label>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!canSave}
          className="min-h-[44px] rounded-lg bg-sky-500 px-4 text-sm font-bold text-black disabled:opacity-40"
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={onCancel} className="min-h-[44px] rounded-lg px-3 text-sm text-white/80">
          Cancel
        </button>
      </div>
      {message ? (
        <p role="alert" className={`text-xs text-amber-200 ${wide ? 'basis-full' : ''}`}>
          {message}
        </p>
      ) : null}
    </form>
  )
}

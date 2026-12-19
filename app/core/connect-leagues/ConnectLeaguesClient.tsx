'use client'

import { LeagueProgress, ProgressPill } from '@/components/core-app/LeagueProgress'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import '@/components/core-app/af-core.css'

/**
 * Pair two already-imported leagues as one franchise.
 *
 * 🛑 THE ASK: "give the user the opportunity to connect 2 leagues you don't know
 * are connected and labeling them a league type." Everything behind this screen
 * already existed — `FranchiseLink` models the pair, `loadFranchiseDetail`
 * renders both halves, `/api/legacy/franchise` serves it. Nothing in the app
 * ever called any of it, and no action could attach the pro side at all.
 *
 * ⚠ THIS SCREEN NEVER IMPORTS ANYTHING. `/import/c2c` (also unreachable until
 * now) takes two raw source ids and CREATES a third, merged league. That is a
 * different job and the wrong one here: the ordinary case is two leagues already
 * imported separately, where a third would be a duplicate rather than a fix.
 */

type Pairable = {
  progressLeagueId?: string
  savedRecord?: string
  id: string
  platform: string
  name: string
  season: number | null
  role: 'pro' | 'college'
  roleReason: string
  linkedTo: string | null
  linkId: string | null
  /** Held by a franchise on ANOTHER account — pickable, but it must say so. */
  claimedBy: { franchiseName: string; ownerLabel: string; complete: boolean } | null
}

type Claim = {
  platform: string
  leagueId: string
  franchiseName: string
  /** Masked by the server — enough to recognise your own other login, no more. */
  ownerLabel: string
}

type Discovery = {
  pro: Pairable[]
  college: Pairable[]
  alreadyLinked: Pairable[]
  /** The half the user arrived from, resolved server-side across both id spaces. */
  from: { id: string; role: 'pro' | 'college'; linkId: string | null } | null
}

/**
 * ⚠ THE CONTROL IS A BOX WITH A TICK IN IT, AND THE TICK IS DRAWN BY US.
 *
 * A native radio was invisible against this surface — a checked one showed no
 * mark the user could see, so a preselected league read as an unselected one and
 * they clicked it again to be sure. The input stays in the markup (it is what
 * keyboard and screen readers drive, and `name` still makes each side a single
 * choice); only its rendering is replaced.
 */
function LeagueOption({
  league,
  selected,
  fromHere,
  onSelect,
  group,
}: {
  league: Pairable
  selected: boolean
  fromHere: boolean
  group?: string
  onSelect: () => void
}) {
  return (
    <label className={`af-cl-option${selected ? ' af-cl-option--on' : ''}`}>
      <input
        type="radio"
        checked={selected}
        onChange={onSelect}
        className="af-cl-radio"
        name={group ?? `side-${league.role}`}
      />
      <span className="af-cl-box" aria-hidden="true">
        <svg viewBox="0 0 16 16" className="af-cl-check" focusable="false">
          <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span className="af-cl-option-body">
        <span className="af-cl-option-name">
          {league.name}<PairingProgress league={league} />
          {fromHere ? <span className="af-cl-from">You came from here</span> : null}
        </span>
        <span className="af-cl-option-meta">
          {league.platform}
          {league.season != null ? ` · ${league.season}` : ''} · {league.roleReason}
          {league.linkedTo ? ` · part of ${league.linkedTo}, still missing its other half` : ''}
        </span>
        {/*
          ⚠ SAID AT THE POINT OF CHOOSING, NOT AT SUBMIT. This league can be
          connected — you own it — but doing so takes it out of someone else's
          franchise. Learning that only after pressing Connect is the dead end
          this screen used to have.
        */}
        {league.claimedBy ? (
          <span className="af-cl-option-claim">
            In “{league.claimedBy.franchiseName}” on {league.claimedBy.ownerLabel}
            {league.claimedBy.complete ? ' (a complete franchise)' : ''}. Connecting here removes it
            from there.
          </span>
        ) : null}
      </span>
    </label>
  )
}

function PairingProgress({ league }: { league: Pairable }) {
  if (league.platform !== 'fantrax') return <LeagueProgress id={league.id} />
  if (league.progressLeagueId) return <LeagueProgress id={league.progressLeagueId} />
  return league.savedRecord ? <ProgressPill value={{
    format: 'redraft', state: 'active', label: 'Saved ' + league.savedRecord,
    detail: 'Fantrax standings at import',
  }} /> : null
}

export function ConnectLeaguesClient() {
  const router = useRouter()
  const params = useSearchParams()
  const fromLeague = params?.get('league') ?? null

  const [data, setData] = useState<Discovery | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pro, setPro] = useState<string | null>(null)
  const [college, setCollege] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [connectionType, setConnectionType] = useState<'c2c' | 'group'>('c2c')
  const [addLeague, setAddLeague] = useState<string | null>(null)
  const candidates = [...(data?.pro ?? []), ...(data?.college ?? [])]
  const firstChoices = connectionType === 'group' ? candidates.filter((l) => l.id !== college && !l.linkId) : data?.pro ?? []
  const secondChoices = connectionType === 'group' ? candidates.filter((l) => l.id !== pro && !l.linkId) : data?.college ?? []
  const [saving, setSaving] = useState(false)
  /* Set only by a 409; drives the confirm below and nothing else. */
  const [pendingClaims, setPendingClaims] = useState<Claim[] | null>(null)
  const addingToHub = data?.from?.linkId ?? null
  const addChoices = candidates.filter((league) => !league.linkId && league.id !== data?.from?.id)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/legacy/franchise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'discover-pairable', from: fromLeague ?? undefined }),
      })
      const body = (await res.json()) as Discovery & { error?: string }
      if (!res.ok) throw new Error(body.error ?? 'Could not read your leagues')
      setData(body)
      /*
       * Preselect whichever side the user arrived from — the server resolved it,
       * because the id in the URL is a `League.id` and the list may hold the
       * Fantrax snapshot id for the same league.
       */
      if (body.from?.role === 'pro') setPro(body.from.id)
      if (body.from?.role === 'college') setCollege(body.from.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read your leagues')
    } finally {
      setLoading(false)
    }
  }, [fromLeague])

  useEffect(() => {
    void load()
  }, [load])

  async function submit(reclaim = false) {
    if (!pro || !college || !data) return
    setSaving(true)
    setError(null)
    if (!reclaim) setPendingClaims(null)
    try {
      const proLeague = candidates.find((l) => l.id === pro)
      const collegeLeague = candidates.find((l) => l.id === college)
      const res = await fetch('/api/legacy/franchise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pair-leagues',
          connectionType,
          franchiseName: name.trim() || undefined,
          /* Merge into the half-built franchise either side is already in. */
          linkId: proLeague?.linkId ?? collegeLeague?.linkId ?? undefined,
          /* Only ever true on a second press, after the 409 named the franchise
             this would empty. Never defaulted — see the route. */
          reclaim: reclaim || undefined,
          pro: { platform: proLeague?.platform, leagueId: pro },
          college: { platform: collegeLeague?.platform, leagueId: college },
        }),
      })
      const body = (await res.json()) as {
        error?: string
        linkId?: string
        claims?: Claim[]
        canReclaim?: boolean
      }
      /*
       * ⚠ 409 IS NOT A FAILURE, IT IS A QUESTION. The league is claimed by a
       * franchise on another account; the server refuses once so we can name it
       * and let the user decide. Anything else stays a plain error.
       */
      if (res.status === 409 && body.canReclaim && body.claims?.length) {
        setPendingClaims(body.claims)
        setError(body.error ?? 'That league is already part of a franchise on another account.')
        setSaving(false)
        return
      }
      if (!res.ok) throw new Error(body.error ?? 'Could not connect those leagues')
      /*
       * Back to the league they came from, which now renders its other half.
       *
       * ⚠ `refresh()` AS WELL AS `push()`. LeagueHome is a server component and
       * the client router cache can serve the copy rendered before the pairing
       * existed — so the user lands back on the screen still offering to connect
       * the league they just connected.
       */
      const back = fromLeague ? `/core?league=${encodeURIComponent(fromLeague)}` : '/core'
      router.push(back)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect those leagues')
      setSaving(false)
    }
  }

  async function submitAddLeague() {
    if (!addingToHub || !addLeague) return
    const league = addChoices.find((candidate) => candidate.id === addLeague)
    if (!league) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/legacy/franchise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add-league',
          linkId: addingToHub,
          member: { platform: league.platform, leagueId: league.id },
        }),
      })
      const body = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(body.error ?? 'Could not add that league')
      const back = fromLeague
        ? `/core/war-room?league=${encodeURIComponent(fromLeague)}`
        : '/leagues'
      router.push(back)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add that league')
      setSaving(false)
    }
  }

  const canSubmit = pro != null && college != null && pro !== college && !saving

  return (
    <main className="af-core af-cl">
      <header className="af-cl-head">
        <h1 className="af-display">{addingToHub ? 'Add to this franchise' : 'Connect leagues'}</h1>
        <p className="af-cl-lede">
          Bring related leagues into one home: college and pro, tournament, zombie,
          survivor, or another format. A franchise hub can hold as many leagues as you need.
        </p>
        <Link href={fromLeague ? `/core?league=${encodeURIComponent(fromLeague)}` : '/core'} className="af-btn af-btn--ghost">
          ← Back
        </Link>
      </header>

      {loading ? <p className="af-cl-note">Reading your leagues…</p> : null}

      {error ? (
        <p className="af-cl-error" role="alert">
          {error}
        </p>
      ) : null}

      {/*
        ⚠ THE WAY OUT OF THE DEAD END. Before this, a league held by another
        account's franchise was offered and then refused forever, with nothing
        the user could do about it. They own the league, so they may take it
        back — but only after being shown exactly whose franchise loses a half,
        and only by pressing a second, differently-labelled button.
      */}
      {pendingClaims?.length ? (
        <section className="af-card af-cl-claim" role="group" aria-label="Already connected elsewhere">
          <ul className="af-cl-claim-list">
            {pendingClaims.map((c) => (
              <li key={`${c.platform}:${c.leagueId}`}>
                <b>{c.franchiseName}</b> on {c.ownerLabel}
              </li>
            ))}
          </ul>
          <p className="af-cl-claim-note">
            You own {pendingClaims.length === 1 ? 'this league' : 'these leagues'}, so you can move{' '}
            {pendingClaims.length === 1 ? 'it' : 'them'} here. The franchise above loses that half.
          </p>
          <div className="af-cl-claim-actions">
            <button
              type="button"
              className="af-btn af-cl-claim-go"
              disabled={saving}
              onClick={() => void submit(true)}
            >
              {saving ? 'Connecting…' : 'Connect anyway'}
            </button>
            <button
              type="button"
              className="af-btn af-btn--ghost"
              disabled={saving}
              onClick={() => {
                setPendingClaims(null)
                setError(null)
              }}
            >
              Leave it alone
            </button>
          </div>
        </section>
      ) : null}

      {data && !loading ? (
        <>
          {addingToHub ? (
            <>
              <section className="af-card af-cl-side">
                <h2 className="af-label">Choose another league</h2>
                {addChoices.length > 0 ? addChoices.map((league) => (
                  <LeagueOption
                    key={`${league.platform}:${league.id}`}
                    league={league}
                    group="additional-league"
                    selected={addLeague === league.id}
                    fromHere={false}
                    onSelect={() => setAddLeague(league.id)}
                  />
                )) : <p className="af-cl-option-meta">Every imported league is already connected to a franchise.</p>}
              </section>
              {addChoices.length > 0 ? (
                <button type="button" className="af-btn af-cl-submit" disabled={!addLeague || saving} onClick={() => void submitAddLeague()}>
                  {saving ? 'Adding…' : 'Add league to franchise'}
                </button>
              ) : null}
            </>
          ) : (
          <>
          {/*
            ⚠ THE EMPTY CASE IS NOT AN ERROR AND MUST NOT LOOK LIKE ONE. Pairing
            needs one league on each side; a user with only pro leagues is not
            broken, they just have nothing to pair yet. Saying which side is
            missing is the difference between "do this next" and "this is
            broken".
          */}
          <section className="af-card af-cl-side"><label className="af-cl-namelabel"><span className="af-label">Connection style</span><select className="af-cl-name" value={connectionType} onChange={(e) => { setConnectionType(e.target.value as 'c2c' | 'group'); setPro(null); setCollege(null) }}><option value="c2c">Campus to Canton / Devy · pro + college</option><option value="group">Shared hub · any two leagues or formats</option></select></label><p className="af-cl-option-meta">Connect once. Both leagues share the same hub. Each keeps its own scoring, rules and lineup.</p></section>
          {candidates.length < 2 || (connectionType === 'c2c' && (data.pro.length === 0 || data.college.length === 0)) ? (
            <section className="af-card af-cl-empty">
              <h2>Nothing to pair yet</h2>
              <p>
                {data.pro.length === 0
                  ? 'No pro league is connected yet.'
                  : 'No college league is connected yet.'}{' '}
                Choose a shared hub to connect other formats, or import another league.
              </p>
              <Link href="/import" className="af-btn">
                Import a league →
              </Link>
            </section>
          ) : (
            <>
              <section className="af-card af-cl-side">
                <h2 className="af-label">{connectionType === 'group' ? 'First league' : 'Pro league'}</h2>
                {firstChoices.map((l) => (
                  <LeagueOption
                    key={l.id}
                    league={l}
                    group="first-league"
                    selected={pro === l.id}
                    fromHere={data.from?.role === 'pro' && data.from.id === l.id}
                    onSelect={() => setPro(l.id)}
                  />
                ))}
              </section>

              <section className="af-card af-cl-side">
                <h2 className="af-label">{connectionType === 'group' ? 'Connected league' : 'College league'}</h2>
                {secondChoices.map((l) => (
                  <LeagueOption
                    key={l.id}
                    league={l}
                    group="second-league"
                    selected={college === l.id}
                    fromHere={data.from?.role === 'college' && data.from.id === l.id}
                    onSelect={() => setCollege(l.id)}
                  />
                ))}
              </section>

              <section className="af-card af-cl-side">
                <label className="af-cl-namelabel">
                  <span className="af-label">Call this franchise</span>
                  <input
                    className="af-cl-name"
                    value={name}
                    placeholder="My franchise"
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              </section>

              <button type="button" className="af-btn af-cl-submit" disabled={!canSubmit} onClick={() => void submit(false)}>
                {saving ? 'Connecting…' : 'Connect these leagues'}
              </button>
            </>
          )}

          {data.alreadyLinked.length > 0 ? (
            <section className="af-card af-cl-side">
              <h2 className="af-label">Already connected</h2>
              {data.alreadyLinked.map((l) => (
                <p key={`${l.platform}:${l.id}`} className="af-cl-option-meta">
                  {l.name}<PairingProgress league={l} /> — part of {l.linkedTo}
                </p>
              ))}
            </section>
          ) : null}
          </>
          )}
        </>
      ) : null}
    </main>
  )
}

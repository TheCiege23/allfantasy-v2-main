'use client'

import { useState, type CSSProperties } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { initialsFor } from '@/lib/draft-room/classify-avatar-source'
import { playoffBracketMessages } from '@/lib/core-app/messages/playoffBracket'
import { opponentIn, type BoardGame, type BoardSlot, type BoardTeam, type Bracket, type PlayoffBoard } from '@/lib/core-app/playoffBoardModel'
import './matchup-pieces.css'
import './playoff-bracket.css'

/**
 * The championship and consolation brackets, with your path lit.
 *
 * Columns with connecting lines when there is room; on a phone each round is a short list, because three
 * columns at 390px leave about ten letters of a team name. Your bracket comes first.
 */
type Copy = typeof playoffBracketMessages.en

function TeamMark({ team }: { team: BoardTeam }) {
  const [failed, setFailed] = useState(false)
  return team.avatarUrl && !failed ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="pb-mark" src={team.avatarUrl} alt="" width={26} height={26} loading="lazy" onError={() => setFailed(true)} />
  ) : (
    <span className="pb-mark pb-mark-none" aria-hidden>
      {initialsFor(team.name)}
    </span>
  )
}

/** The better seed on top, whichever side the platform stored it on. */
function inSeedOrder(g: BoardGame): [BoardSlot, BoardSlot] {
  return g.a.team?.seed != null && g.b.team?.seed != null && g.b.team.seed < g.a.team.seed ? [g.b, g.a] : [g.a, g.b]
}

/** "Winner of 2 vs 9": the open side of a later game, by the seeds on the cards it waits for. */
function waitingText(slot: BoardSlot, games: ReadonlyMap<string, BoardGame>, neutral: boolean, m: Copy): string {
  const feeder = slot.from ? games.get(slot.from.game) : null
  const label = (t: BoardTeam | null) => (t ? (t.seed != null ? `#${t.seed}` : t.name) : null)
  const [x, y] = feeder ? inSeedOrder(feeder) : []
  const a = label(x?.team ?? null)
  const b = label(y?.team ?? null)
  if (!slot.from || !a || !b) return m.open
  return neutral ? m.fromGame(a, b) : slot.from.kind === 'winner' ? m.winnerOf(a, b) : m.loserOf(a, b)
}

function Slot({ slot, game, games, neutral, m }: { slot: BoardSlot; game: BoardGame; games: ReadonlyMap<string, BoardGame>; neutral: boolean; m: Copy }) {
  const t = slot.team
  if (!t) return <div className="pb-slot" data-open="true">{waitingText(slot, games, neutral, m)}</div>
  const won = game.winnerId === t.id
  return (
    <div className="pb-slot" data-you={t.isYou || undefined} data-won={won || undefined} data-lost={(game.winnerId != null && !won) || undefined}>
      <span className="pb-seed mp-num" title={t.seed != null ? m.seed(t.seed) : undefined}>{t.seed ?? ''}</span>
      <TeamMark team={t} />
      <span className="pb-name">{t.name}</span>
      {slot.score != null ? <span className="pb-score mp-num">{slot.score.toFixed(1)}</span> : t.record ? <span className="pb-rec mp-num">{t.record}</span> : null}
    </div>
  )
}

function Game({ g, games, neutral, label, m }: { g: BoardGame; games: ReadonlyMap<string, BoardGame>; neutral: boolean; label?: string; m: Copy }) {
  const [top, bottom] = inSeedOrder(g)
  return (
    <div className="pb-game" data-yours={g.isYours || undefined} data-state={g.state}>
      {label || g.isYours ? (
        <p className="pb-game-label">
          {label ? <span>{label}</span> : null}
          {g.isYours ? <b>{m.yours}</b> : null}
        </p>
      ) : null}
      <Slot slot={top} game={g} games={games} neutral={neutral} m={m} />
      <Slot slot={bottom} game={g} games={games} neutral={neutral} m={m} />
    </div>
  )
}

/** Which way a game's line runs to the next round: down or up to a shared game, or straight across. */
function joins(bracket: Bracket): Map<string, 'down' | 'up' | 'flat'> {
  const out = new Map<string, 'down' | 'up' | 'flat'>()
  bracket.rounds.forEach((r, i) => {
    const next = bracket.rounds[i + 1]
    if (!next) return
    for (const g of next.games) {
      const feeders = r.games.filter((x) => [g.a.from?.game, g.b.from?.game].includes(x.key) || [g.a.team?.id, g.b.team?.id].some((id) => id != null && (x.a.team?.id === id || x.b.team?.id === id)))
      feeders.forEach((x, n) => out.set(x.key, feeders.length < 2 ? 'flat' : n === 0 ? 'down' : 'up'))
    }
  })
  return out
}

function BracketCard({ bracket, kind, teamCount, projected, m }: { bracket: Bracket; kind: 'championship' | 'consolation'; teamCount: number; projected: boolean; m: Copy }) {
  const all = new Map([...bracket.rounds.flatMap((r) => r.games), ...bracket.placements].map((g) => [g.key, g]))
  const join = joins(bracket)
  const neutral = kind === 'consolation'
  return (
    <section className="mp-card pb-card" data-kind={kind} aria-label={m[kind]} data-testid={`playoff-bracket-${kind}`}>
      <header className="mp-card-head">
        <h3>{m[kind]}</h3>
        <p>{projected ? m.projected : kind === 'championship' ? m.championshipNote(teamCount) : m.consolationNote}</p>
      </header>
      {bracket.winner ? (
        <p className="pb-winner" data-testid={`playoff-winner-${kind}`}>
          <TeamMark team={bracket.winner} />
          <span>
            <small>{kind === 'championship' ? m.champion : m.bracketWinner}</small>
            <b>{bracket.winner.name}</b>
          </span>
        </p>
      ) : null}
      {bracket.rounds.map((r) =>
        r.byes.length ? (
          <p key={r.round} className="pb-byes">
            <span>{m.byes(r.byes.length)}:</span> {r.byes.map((t) => t.name).join(', ')}
          </p>
        ) : null,
      )}
      <div className="pb-rounds" style={{ '--pb-cols': bracket.rounds.length } as CSSProperties}>
        {bracket.rounds.map((r) => (
          <div key={r.round} className="pb-round mp-rise" data-round={r.name}>
            <p className="pb-round-head">
              <b>{r.name === 'final' && kind === 'championship' ? m.titleGame : m.round[r.name]}</b>
              {r.games.some((g) => g.state === 'live') ? <span className="pb-live">{m.live}</span> : null}
              <span className="mp-num">{m.weeks(r.weeks)}</span>
            </p>
            <div className="pb-games">
              {r.games.map((g) => (
                <div key={g.key} className="pb-cell" data-join={join.get(g.key)} data-yours={g.isYours || undefined}>
                  <Game g={g} games={all} neutral={neutral} m={m} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {bracket.placements.length ? (
        <details className="mp-fold" open={bracket.placements.some((g) => g.isYours) || undefined}>
          <summary>
            {m.placements} <span className="mp-num">{bracket.placements.length}</span>
          </summary>
          <div className="pb-places">
            {bracket.placements.map((g) => (
              <Game key={g.key} g={g} games={all} neutral={neutral} label={`${g.place != null ? m.place(g.place) : m.otherPlace} · ${m.weeks(g.weeks)}`} m={m} />
            ))}
          </div>
        </details>
      ) : null}
    </section>
  )
}

/** The one sentence that says where you stand: the Schedule headline and the War Room's first line. */
export function playoffPathText(board: PlayoffBoard | null | undefined, m: Copy): string | null {
  const y = board?.you
  if (!board || !y) return null
  const p = m.path
  if (board.state === 'projected') {
    if (y.seed == null) return null
    const bye = board.championship.rounds[0]?.byes.some((t) => t.isYou) ?? false
    return y.seed <= board.teamCount ? p.projectedIn(y.seed, bye) : p.projectedOut(y.seed, board.teamCount)
  }
  if (y.status === 'won') return y.in === 'championship' ? p.champion : p.consolationWon
  const week = y.next ? m.weeks(y.next.weeks) : ''
  if (y.status === 'out') return y.in === 'championship' ? p.out(y.lostTo?.name ?? null) : p.missed
  const opponent = y.next ? opponentIn(y.next)?.team?.name ?? null : null
  if (y.in === 'consolation') return opponent ? p.consolation(week, opponent) : p.consolationWaiting(week)
  if (y.status === 'placement') return y.next?.place ? p.placement(week, m.placeWord(y.next.place)) : p.placementAny(week)
  return opponent ? p.playing(week, opponent, y.winsToTitle ?? 1) : p.waiting(week, y.winsToTitle ?? 1)
}

export function PlayoffBrackets({ board }: { board: PlayoffBoard | null | undefined }) {
  const m = useMessages(playoffBracketMessages)
  if (!board) return null
  const projected = board.state === 'projected'
  const cards = [
    { kind: 'championship' as const, bracket: board.championship },
    ...(board.consolation?.rounds.length ? [{ kind: 'consolation' as const, bracket: board.consolation }] : []),
  ]
  if (board.you?.in === 'consolation') cards.reverse()
  return (
    <section className="pb" aria-labelledby="pb-title" data-testid="playoff-brackets">
      <h2 id="pb-title" className="pb-title">{m.title}</h2>
      <div className="pb-cards" data-count={cards.length}>
        {cards.map((c) => (
          <BracketCard key={c.kind} bracket={c.bracket} kind={c.kind} teamCount={board.teamCount} projected={projected} m={m} />
        ))}
      </div>
    </section>
  )
}

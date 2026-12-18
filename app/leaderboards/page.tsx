"use client"

import { useEffect, useState } from "react"
import "@/components/core-app/af-core.css"
import "./leaderboards.css"
import Link from "next/link"
import { Loader2, Trophy, Award, Target, Zap } from "lucide-react"

type BoardId = "draft_grades" | "championships" | "win_pct" | "active"

interface LeaderboardEntry {
  rank: number
  managerId: string
  displayName: string | null
  value: number
  extra?: { count?: number; grade?: string; seasons?: number; wins?: number; losses?: number; ties?: number }
}

interface LeaderboardResult {
  entries: LeaderboardEntry[]
  total: number
  generatedAt: string
}

/** `short` is the tab's label (2026-11-25): four tabs fit two across on a phone. `label` heads the list. */
const BOARDS: { id: BoardId; label: string; short: string; icon: typeof Trophy; valueLabel: string }[] = [
  { id: "draft_grades", label: "Best draft grades", short: "Draft grades", icon: Award, valueLabel: "Avg score" },
  { id: "championships", label: "Most championships", short: "Titles", icon: Trophy, valueLabel: "Titles" },
  { id: "win_pct", label: "Highest win %", short: "Win %", icon: Target, valueLabel: "Win %" },
  { id: "active", label: "Most active managers", short: "Most active", icon: Zap, valueLabel: "Activity" },
]

function formatValue(boardId: BoardId, value: number): string {
  if (boardId === "win_pct") return `${value.toFixed(1)}%`
  return String(value)
}

export default function LeaderboardsPage() {
  const [activeBoard, setActiveBoard] = useState<BoardId>("draft_grades")
  const [attempt, setAttempt] = useState(0)
  const board = BOARDS.find(b => b.id === activeBoard)!

  return (
    <main className="af-core af-boards" data-testid="leaderboards-page">
      <div className="af-boards-wrap">
        <header>
          <Link href="/">← Home</Link>
          <h1><span>Platform</span> Leaderboards</h1>
        </header>
        <div className="grid grid-cols-2 af-boards-tabs" role="group" aria-label="Leaderboard" data-testid="leaderboards-tabs">
          {BOARDS.map(({ id, short, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={activeBoard === id}
              onClick={() => setActiveBoard(id)} data-testid={`leaderboards-tab-${id}`}>
              <Icon size={17} aria-hidden="true" />
              {short}
            </button>
          ))}
        </div>
        <Board key={`${activeBoard}-${attempt}`} board={board} retry={() => setAttempt(a => a + 1)} />
        <p className="af-boards-note">Link and sync your leagues to show up here.</p>
      </div>
    </main>
  )
}

function Board({ board, retry }: { board: typeof BOARDS[number]; retry: () => void }) {
  const [data, setData] = useState<LeaderboardResult | null>(null)
  const [failed, setFailed] = useState(false)
  const { id, label, valueLabel } = board
  const unit = id === "draft_grades" ? "draft" : id === "active" ? "action" : "league"

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const res = await fetch(`/api/leaderboards?board=${id}&limit=25`, {
          cache: "no-store", signal: controller.signal,
        })
        if (!res.ok) throw new Error()
        const result = await res.json()
        if (!Array.isArray(result?.entries)) throw new Error()
        if (!controller.signal.aborted) setData(result)
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      }
    }
    void load()
    return () => controller.abort()
  }, [id])

  return (
    <section className="af-boards-panel" aria-labelledby="board-label" data-testid="leaderboards-panel">
      <div className="af-boards-heading">
        <h2 id="board-label" data-testid="leaderboards-current-board">{label}</h2>
        <span role="status">{data && `${data.total} manager${data.total === 1 ? "" : "s"}`}</span>
      </div>
      {id === "draft_grades" && (
        <details>
          <summary>How draft rankings work</summary>
          <p>Each draft counts equally toward a manager’s average score. The letter shows their latest grade.
            We leave out grades without a matching manager and seats run by AI.</p>
        </details>
      )}
      {id === "championships" && (
        <details>
          <summary>How titles count</summary>
          <p>Each confirmed championship counts once per league and season. Leading the standings during a season doesn’t count as a title.</p>
        </details>
      )}
      {id === "win_pct" && (
        <details>
          <summary>Who qualifies for win %?</summary>
          <p>Managers need recorded games in at least five different leagues. We divide wins plus half a win per tie by all games played. Records show wins, losses and ties.</p>
        </details>
      )}
      {failed ? (
        <div className="af-boards-state" role="alert">
          Couldn’t load these rankings.
          <button type="button" onClick={retry}>Try again</button>
        </div>
      ) : !data ? (
        <div className="af-boards-state" role="status">
          <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> Loading rankings…
        </div>
      ) : !data.entries.length ? (
        <p className="af-boards-state" role="status">
          {id === "championships" ? "No confirmed championships yet."
            : id === "win_pct" ? "No managers have games in five different leagues yet."
            : "No data for this leaderboard yet."}
        </p>
      ) : (
        <>
          <div className="af-boards-columns" aria-hidden="true"><span>Rank / Manager</span>{valueLabel}</div>
          <ol data-testid="leaderboards-list">
            {data.entries.map(e => {
              const count = e.extra?.count ?? 0
              const grade = id === "draft_grades" && e.extra?.grade
              return (
                <li key={e.managerId} data-testid={`leaderboards-row-${e.rank}`}>
                  <span className="af-boards-rank">{e.rank}</span>
                  <div className="min-w-0">
                    <p className="truncate">{e.displayName?.trim() || "Unnamed manager"}</p>
                    {id === "championships" && e.extra?.seasons != null && (
                      <p className="af-boards-detail af-boards-history" data-testid={`leaderboards-row-detail-${e.rank}`}>
                        <Trophy size={14} aria-hidden="true" />
                        {e.extra.seasons} {e.extra.seasons === 1 ? "league-season" : "league-seasons"}
                      </p>
                    )}
                    {id !== "championships" && (grade || count > 0) && (
                      <p className="af-boards-detail" data-testid={`leaderboards-row-detail-${e.rank}`}>
                        {id === "win_pct" && e.extra?.wins != null && e.extra.losses != null && (
                          <><span className="af-boards-record">{e.extra.wins}–{e.extra.losses}–{e.extra.ties ?? 0}</span> · </>
                        )}
                        {grade && <>Latest <strong>{grade}</strong></>}
                        {grade && count > 0 ? " · " : null}
                        {count > 0 && `${count} ${unit}${count === 1 ? "" : "s"}`}
                      </p>
                    )}
                  </div>
                  <span className="af-boards-value" data-metric={id}><span className="sr-only">{valueLabel} </span>{formatValue(id, e.value)}</span>
                </li>
              )
            })}
          </ol>
        </>
      )}
    </section>
  )
}

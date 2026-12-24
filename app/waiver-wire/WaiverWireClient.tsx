"use client"

import { formatFaab } from '@/lib/waiver-wire/faabBudgetLimit'
import { useState, useEffect, useMemo, useRef } from "react"
import { useRouter } from "next/navigation"
import posthog from 'posthog-js'

interface Player {
  id: string
  name: string
  position: string
  team: string
  projectedPoints: number
  rostered: number
  imageUrl?: string
  injuryStatus?: string
  byeWeek?: number
  isRookie?: boolean
  adpValue?: number
}

interface WaiverClaim {
  id: string
  addPlayerId: string
  faabBid: number | null
  status: string
}

interface WaiverWireClientProps {
  leagueId: string
  /** Slice 7 (Player Command Center deep-link): auto-open the claim panel for this player once the pool loads. */
  preselectPlayerId?: string | null
}

type TabType = "available" | "myClaims" | "recommendations" | "watchlist"

export function WaiverWireClient({ leagueId, preselectPlayerId = null }: WaiverWireClientProps) {
  const router = useRouter()
  const [players, setPlayers] = useState<Player[]>([])
  const [claims, setClaims] = useState<WaiverClaim[]>([])
  // Honesty pass: FAAB starts UNKNOWN, not at an invented $100. A fabricated
  // budget let a broke manager see a full bar and submit claims the server
  // rejects — and `||` swallowed a real $0 as "no value, use the default".
  const [faabBalance, setFaabBalance] = useState<number | null>(null)
  const [claimRosterId, setClaimRosterId] = useState<string | null>(null)
  const [waiverType, setWaiverType] = useState<string | null>(null)
  const [priority, setPriority] = useState<number | null>(null)
  const posting = useRef(false)
  const [reviewing, setReviewing] = useState(false)
  const isFaab = waiverType === 'faab'
  const [isLoading, setIsLoading] = useState(true)
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null)
  const [bidAmount, setBidAmount] = useState("")
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<TabType>("available")
  const [searchQuery, setSearchQuery] = useState("")
  const [positionFilter, setPositionFilter] = useState<string>("ALL")
  const [showRookiesOnly, setShowRookiesOnly] = useState<boolean>(false)

  // Load all data
  useEffect(() => {
    async function loadData() {
      try {
        setIsLoading(true)
        setError(null)

        const [playersRes, claimsRes, stateRes] = await Promise.all([
          fetch(`/api/waiver-wire/leagues/${leagueId}/players`),
          fetch(`/api/waiver-wire/leagues/${leagueId}/claims`),
          fetch(`/api/waiver-wire/leagues/${leagueId}/state`),
        ])

        if (!playersRes.ok) {
          const errorData = await playersRes.text()
          console.error("Players API error:", playersRes.status, errorData)
          throw new Error(`Players API returned ${playersRes.status}`)
        }

        const playersData = await playersRes.json()
        const claimsData = claimsRes.ok ? await claimsRes.json() : {}
        const stateData = stateRes.ok ? await stateRes.json() : {}

        let availablePlayers = []
        if (playersData.players && Array.isArray(playersData.players)) {
          availablePlayers = playersData.players
        } else if (Array.isArray(playersData)) {
          availablePlayers = playersData
        }

        const safePlayers = availablePlayers.filter((p: Player) => p.id && p.name).map((p: Player) => ({
          id: p.id,
          name: p.name || "Unknown",
          position: p.position || "N/A",
          team: p.team || "FA",
          projectedPoints: p.projectedPoints || 0,
          rostered: p.rostered || 0,
          imageUrl: p.imageUrl || null,
          injuryStatus: p.injuryStatus || null,
          byeWeek: p.byeWeek || null,
          isRookie: p.isRookie || false,
          adpValue: p.adpValue || 999,
        }))

        console.log(`Loaded ${safePlayers.length} players`)
        setPlayers(safePlayers)

        // Slice 7 — Command Center deep-link: auto-open the claim panel for
        // the linked player when they're actually in this league's pool.
        if (preselectPlayerId) {
          const match = safePlayers.find((p: { id: string }) => p.id === preselectPlayerId)
          if (match) {
            setSelectedPlayer(match)
            setActiveTab("available")
          }
        }

        const mine = claimsData.scope === 'mine' && Array.isArray(claimsData.claims)
        setClaims(mine ? claimsData.claims : [])
        setClaimRosterId(mine ? stateData.claimRoster?.id ?? null : null)
        setWaiverType(stateData.settings?.normalizedWaiverType ?? null)
        setPriority(stateData.claimRoster?.waiverPriority ?? null)
        setFaabBalance(stateData.claimRoster?.faabRemaining ?? null)
      } catch (error) {
        console.error("Failed to load waiver data:", error)
        setError(error instanceof Error ? error.message : "Failed to load waiver wire")
      } finally {
        setIsLoading(false)
      }
    }

    if (leagueId) {
      loadData()
    }
  }, [leagueId])

  // Filter players based on search, position, and rookie toggle
  const filteredPlayers = useMemo(() => {
    let filtered = players

    if (searchQuery) {
      const query = searchQuery.toLowerCase()
      filtered = filtered.filter((p) =>
        p.name.toLowerCase().includes(query) ||
        p.team.toLowerCase().includes(query)
      )
    }

    if (positionFilter !== "ALL") {
      filtered = filtered.filter((p) => p.position === positionFilter)
    }

    if (showRookiesOnly) {
      filtered = filtered.filter((p) => p.isRookie === true)
    }

    return filtered
  }, [players, searchQuery, positionFilter, showRookiesOnly])

  function selectPlayer(player: Player) {
    if (isSubmitting) return
    setReviewing(false)
    setSelectedPlayer(player)
    setBidAmount('')
    setError(null)
    setSuccess(null)
  }

  const handleSubmitClaim = async () => {
    if (!selectedPlayer || !claimRosterId || !waiverType || posting.current) return
    const bid = isFaab ? Number(bidAmount) : null
    if (bid != null && (!/^\d+$/.test(bidAmount) || !Number.isSafeInteger(bid) || faabBalance == null || bid > faabBalance)) {
      setError("Check your balance and enter a whole-dollar bid.")
      return
    }
    if (claims.some(c => c.addPlayerId === selectedPlayer.id && c.status === 'pending')) {
      setError("You already have a pending claim for this player.")
      return
    }
    if (!reviewing) {
      setError(null)
      setReviewing(true)
      return
    }
    posting.current = true
    setReviewing(false)
    setIsSubmitting(true)
    setError(null)
    setSuccess(null)

    try {
      const res = await fetch(`/api/waiver-wire/leagues/${leagueId}/claims`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-af-roster-id": claimRosterId },
        body: JSON.stringify({
          addPlayerId: selectedPlayer.id,
          faabBid: bid,
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        throw new Error(data.error || "Failed to submit claim")
      }

      setClaims(previous => data.claim ? [...previous, data.claim] : previous)
      setSelectedPlayer(null)
      setBidAmount("")
      setSuccess('Claim submitted for ' + selectedPlayer.name + (bid == null ? '' : ' with $' + bid + ' bid'))
      try {
        posthog.capture('waiver_claim_submitted', {
          player_id: selectedPlayer.id,
          player_position: selectedPlayer.position,
          bid_amount: bid,
          league_id: leagueId,
        })
      } catch { /* A tracking failure cannot undo the claim. */ }

    } catch (error) {
      setError(error instanceof Error ? error.message : "Failed to submit claim")
    } finally {
      posting.current = false
      setIsSubmitting(false)
    }
  }

  if (isLoading) {
    return (
      <div className="af-wire flex min-h-screen items-center justify-center">
        <div className="text-white/60">Loading waiver wire...</div>
      </div>
    )
  }

  return (
    <div className="af-wire min-h-screen">
      {/* Header */}
      <div className="af-wire-bar sticky top-0 z-10 border-b px-4 py-4 backdrop-blur-sm">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 style={{ fontFamily: "var(--af-display-face)" }} className="text-3xl uppercase">Waiver Wire</h1>
              <p className="text-sm text-white/50">
                {isFaab ? (faabBalance != null ? `FAAB Budget: ${formatFaab(faabBalance)}` : 'FAAB Budget: unavailable') :
                  waiverType === 'fcfs' ? 'First come, first served' : 'Waiver priority · ' + (priority ?? 'unknown')}
              </p>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-sm text-white/50">
                {claimRosterId ? claims.filter((c) => c.status === "pending").length : 'Unknown'} pending
              </span>
              <button
                onClick={() => router.push(`/league/${leagueId}`)}
                className="rounded-lg border border-white/10 px-4 py-2 text-sm text-white/60 transition hover:bg-white/5"
              >
                Back to League
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 py-6">
        {error && (
          <div className="mb-4 rounded-lg bg-red-500/20 p-4 text-red-400">
            {error}
          </div>
        )}

        {success && (
          <div className="mb-4 rounded-lg bg-green-500/20 p-4 text-green-400">
            {success}
          </div>
        )}

        {preselectPlayerId && !selectedPlayer && !error && !success && activeTab === "available" &&
        !players.some(player => player.id === preselectPlayerId) && (
          <p role="status" className="mb-4 text-sm text-white/80">
            That player isn’t on this league’s available list. Choose another player below.
          </p>
        )}

      {/* Tabs */}
        <div className="af-wire-tabs mb-6 grid grid-cols-2 gap-1 border-b sm:flex sm:flex-wrap sm:gap-2 border-white/5">
          {[
            { id: "available", label: "Available Players" },
            { id: "myClaims", label: "My Claims" },
            { id: "recommendations", label: "Chimmy Recommendations" },
            { id: "watchlist", label: "Watchlist" },
          ].map((tab) => (
            <button
              key={tab.id}
              aria-pressed={activeTab === tab.id}
              // "AI Recommendations" only says "Coming soon" — a placeholder, not in the iOS app (2.1).
              data-hide-in-ios-app={tab.id === "recommendations" ? "" : undefined}
              onClick={() => setActiveTab(tab.id as TabType)}
              className={`min-h-11 min-w-0 break-words px-2 py-2 text-sm transition sm:px-4 ${
                activeTab === tab.id
                  ? "border-b-2 border-cyan-500 text-white"
                  : "text-white/40 hover:text-white/60"
              }`}
            >
              {tab.label}
              {tab.id === "myClaims" && claims.length > 0 && (
                <span className="ml-2 rounded-full bg-cyan-500/20 px-2 py-0.5 text-xs text-cyan-400">
                  {claims.length}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Search and Filters */}
        {activeTab === "available" && (
          <div className="mb-4 flex flex-wrap gap-3">
            <div className="flex-1 min-w-[200px]">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search players..."
                className="w-full rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <select
              value={positionFilter}
              onChange={(e) => setPositionFilter(e.target.value)}
              className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-white focus:border-cyan-500 focus:outline-none"
            >
              <option value="ALL">All Positions</option>
              <option value="QB">QB</option>
              <option value="RB">RB</option>
              <option value="WR">WR</option>
              <option value="TE">TE</option>
              <option value="K">K</option>
            </select>
            <label className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/60 cursor-pointer hover:bg-white/10 transition">
              <input
                type="checkbox"
                checked={showRookiesOnly}
                onChange={(e) => setShowRookiesOnly(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-black/50 text-cyan-500 focus:ring-cyan-500 focus:ring-offset-0"
              />
              Rookies Only
            </label>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Main Content */}
          <div className="min-w-0 lg:col-span-2">
            {/* Available Players */}
            {activeTab === "available" && (
              <div className="rounded-lg border border-white/10 bg-white/5">
                <div className="border-b border-white/5 p-3">
                  <div className="grid grid-cols-12 gap-2 text-xs font-medium uppercase tracking-wider text-white/30">
                    <div className="col-span-5">Player</div>
                    <div className="col-span-3">Pos • Team</div>
                    <div className="col-span-2 text-right">Pts</div>
                    <div className="col-span-2 text-right">{isFaab ? 'Bid' : 'Claim'}</div>
                  </div>
                </div>
                <div className="max-h-[600px] overflow-y-auto">
                  {filteredPlayers.length === 0 ? (
                    <div className="p-8 text-center text-white/30">
                      {showRookiesOnly ? "No rookies available" : "No available players matching your filters"}
                    </div>
                  ) : (
                    filteredPlayers.map((player) => (
                      <div
                        key={player.id}
                        className={`group flex cursor-pointer items-center border-b border-white/5 p-3 transition hover:bg-white/5 ${
                          selectedPlayer?.id === player.id ? "bg-cyan-500/10" : ""
                        }`}
                        onClick={() => selectPlayer(player)}
                      >
                        <div className="grid w-full grid-cols-12 items-center gap-2">
                          <div className="col-span-5 flex min-w-0 flex-wrap items-center gap-1 [overflow-wrap:anywhere] sm:gap-3">
                            {player.imageUrl ? (
                              <img
                                src={player.imageUrl}
                                alt={player.name}
                                className="h-8 w-8 rounded-full object-cover"
                                onError={(e) => {
                                  (e.target as HTMLImageElement).src = "/images/player-placeholder.svg"
                                }}
                              />
                            ) : (
                              <div className="h-8 w-8 rounded-full bg-white/10 flex items-center justify-center text-xs font-bold">
                                {player.name?.charAt(0) || "?"}
                              </div>
                            )}
                            <span className="font-medium">{player.name}</span>
                            {player.isRookie && (
                              <span className="ml-1 rounded bg-yellow-500/20 px-1.5 py-0.5 text-[11px] font-medium text-yellow-400">
                                Rookie
                              </span>
                            )}
                          </div>
                          <div className="col-span-3 break-words text-sm text-white/60">
                            {player.position} • {player.team || "FA"}
                          </div>
                          <div className="col-span-2 text-right text-sm text-white/60">
                            {player.projectedPoints?.toFixed(1) || "0"}
                          </div>
                          <div className="col-span-2 flex justify-end gap-2">
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                selectPlayer(player)
                              }}
                              className="rounded border border-white/10 min-h-11 min-w-11 px-1 py-1 text-xs text-cyan-400 sm:px-3 transition hover:bg-white/10"
                            >
                              {isFaab ? 'Bid' : 'Claim'}
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* My Claims */}
            {activeTab === "myClaims" && (
              <div className="rounded-lg border border-white/10 bg-white/5 p-4">
                {claims.length === 0 ? (
                  <div className="text-center text-white/70">{claimRosterId ? 'No pending claims' : 'Pending claims unavailable'}</div>
                ) : (
                  <div className="space-y-2">
                    {claims.map((claim) => (
                      <div key={claim.id} className="flex items-center justify-between border-b border-white/5 pb-2">
                        <span>{players.find(p => p.id === claim.addPlayerId)?.name ?? claim.addPlayerId}</span>
                        <div className="flex items-center gap-3">
                          {claim.faabBid != null && <span className="text-white/50">{formatFaab(claim.faabBid)}</span>}
                          <span
                            className={`text-xs ${
                              claim.status === "pending"
                                ? "text-yellow-400"
                                : claim.status === "won"
                                ? "text-green-400"
                                : "text-red-400"
                            }`}
                          >
                            {claim.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* AI Recommendations */}
            {activeTab === "recommendations" && (
              <div className="rounded-lg border border-white/10 bg-white/5 p-4">
                <h3 className="mb-3 text-sm font-medium text-cyan-400">Chimmy-powered Recommendations</h3>
                <p className="mb-4 text-sm text-white/40">
                  Based on your roster needs, scoring settings, and player availability
                </p>
                <div className="text-center text-white/30">Coming soon</div>
              </div>
            )}

            {/* Watchlist */}
            {activeTab === "watchlist" && (
              <div className="rounded-lg border border-white/10 bg-white/5 p-4">
                <div className="text-center text-white/30">No players on watchlist</div>
              </div>
            )}
          </div>

          {/* Bid Panel */}
          <div className={selectedPlayer && preselectPlayerId === selectedPlayer.id && activeTab === "available" ? "order-first min-w-0 lg:order-none" : "min-w-0"}>
            <div className="af-wire-panel sticky top-24 rounded-lg border border-white/10 bg-white/5 p-4">
              <h2 className="mb-4 text-sm font-medium uppercase tracking-wider text-white/50">
                {selectedPlayer ? "Review claim" : "Select a Player"}
              </h2>
              {selectedPlayer ? (
                <div>
                  <div className="mb-4 rounded-lg border border-white/10 bg-white/5 p-3">
                    <div className="flex items-center gap-3">
                      {selectedPlayer.imageUrl ? (
                        <img
                          src={selectedPlayer.imageUrl}
                          alt={selectedPlayer.name}
                          className="h-12 w-12 rounded-full object-cover"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = "/images/player-placeholder.svg"
                          }}
                        />
                      ) : (
                        <div className="h-12 w-12 rounded-full bg-white/10 flex items-center justify-center text-lg font-bold">
                          {selectedPlayer.name?.charAt(0) || "?"}
                        </div>
                      )}
                      <div>
                        <div className="font-medium">{selectedPlayer.name}</div>
                        <div className="text-sm text-white/40">
                          {selectedPlayer.position} • {selectedPlayer.team || "FA"}
                        </div>
                        {selectedPlayer.isRookie && (
                          <div className="text-xs text-yellow-400">Rookie</div>
                        )}
                        {selectedPlayer.injuryStatus && (
                          <div className="text-xs text-red-400">{selectedPlayer.injuryStatus}</div>
                        )}
                      </div>
                    </div>
                    {selectedPlayer.byeWeek && (
                      <div className="mt-2 text-xs text-white/40">Bye Week: {selectedPlayer.byeWeek}</div>
                    )}
                  </div>

                  {isFaab && !reviewing && <div className="mb-4">
                    <label htmlFor="claim-bid" className="mb-1 block text-sm text-white/70">Bid Amount ($)</label>
                    <input
                      type="number"
                      id="claim-bid"
                      value={bidAmount}
                      onChange={(e) => setBidAmount(e.target.value)}
                      min="0"
                      max={faabBalance ?? undefined}
                      className="w-full rounded-lg border border-white/10 bg-black/50 px-4 py-2 text-white focus:border-cyan-500 focus:outline-none"
                      placeholder="Enter bid..."
                    />
                    <div className="mt-1 flex justify-between text-xs text-white/30">
                      <span>{faabBalance != null ? `Remaining: ${formatFaab(faabBalance)}` : 'Remaining: unavailable'}</span>
                      <button
                        onClick={() => setBidAmount("0")}
                        className="text-cyan-400 hover:underline"
                      >
                        $0
                      </button>
                      {faabBalance != null && (
                        <button
                          onClick={() => setBidAmount(faabBalance.toString())}
                          className="text-cyan-400 hover:underline"
                        >
                          {formatFaab(faabBalance)}
                        </button>
                      )}
                    </div>
                  </div>}
                  {!claimRosterId || !waiverType ? <p>Check your league platform or refresh your roster before submitting.</p> : null}
                  {reviewing && <p role="status" className="mb-4">
                    Add {selectedPlayer.name} · No drop{isFaab ? ' · $' + bidAmount : ''}
                    {waiverType === 'fcfs' ? ' · May process immediately' : ''}
                  </p>}
                  <div className="flex gap-2">
                    <button
                      onClick={handleSubmitClaim}
                      disabled={isSubmitting || !claimRosterId || !waiverType || (isFaab && faabBalance == null)}
                      className="af-wire-submit flex-1 rounded-lg bg-cyan-500 py-2 font-medium text-black transition hover:bg-cyan-400 disabled:opacity-50"
                    >
                      {isSubmitting ? "Submitting..." : reviewing ? "Confirm and submit claim" : "Review claim"}
                    </button>
                    <button
                      onClick={() => {
                        setReviewing(false)
                        setSelectedPlayer(null)
                        setBidAmount("")
                      }}
                      className="rounded-lg border border-white/10 px-4 py-2 text-white/60 transition hover:bg-white/5"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-center text-white/30">
                  Choose a player to review a claim
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
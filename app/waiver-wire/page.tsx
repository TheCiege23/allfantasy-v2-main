"use client"

import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { WaiverWireClient } from "./WaiverWireClient"

export default function WaiverWirePage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const leagueId = searchParams?.get("leagueId")
  
  const [isLoading, setIsLoading] = useState(true)
  const [isAuthenticated, setIsAuthenticated] = useState(false)

  useEffect(() => {
    async function checkAuth() {
      try {
        const res = await fetch("/api/auth/session")
        const data = await res.json()
        setIsAuthenticated(!!data.user)
      } catch (error) {
        console.error("Auth check failed:", error)
      } finally {
        setIsLoading(false)
      }
    }
    checkAuth()
  }, [])

  if (isLoading) {
    return (
      <div className="af-wire flex min-h-screen items-center justify-center">
        <div className="text-white/60">Loading waiver wire...</div>
      </div>
    )
  }

  if (!isAuthenticated) {
    router.push("/login")
    return null
  }

  if (!leagueId) {
    return (
      <div className="af-wire flex min-h-screen flex-col items-center justify-center">
        <div className="text-white/60">No league selected</div>
        <button
          onClick={() => router.push("/core")}
          className="mt-4 text-cyan-400 hover:text-cyan-300"
        >
          Go to Dashboard
        </button>
      </div>
    )
  }

  // A new link should never inherit a bid or a selection from the previous player.
  const playerId = searchParams?.get("playerId") ?? null
  return <WaiverWireClient key={JSON.stringify([leagueId, playerId])} leagueId={leagueId} preselectPlayerId={playerId} />
}
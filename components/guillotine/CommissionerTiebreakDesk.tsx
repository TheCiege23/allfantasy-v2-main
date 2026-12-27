"use client"

import { useCallback, useEffect, useState } from "react"

import { useOptionalLanguage } from "@/components/i18n/LanguageProviderClient"

/**
 * The commissioner's "who goes?" screen for a tied Guilly chop (lib/guillotine/commissionerTiebreak.ts). Reached
 * from the urgent alert; the chop itself follows on the next score sync, within about five minutes of the pick.
 */

type Team = { rosterId: string; name: string; points: number | null; chosen: boolean }
type Tie = { key: string; week: number; state: "waiting" | "decided" | "expired"; needed: number; deadline: string; decidedAt: string | null; teams: Team[] }

const COPY = {
  en: {
    none: "No chop ties are waiting for you. When a tie reaches \"Commissioner decides\", you'll get an alert and it will show up here.",
    loading: "Loading…",
    week: (w: number) => `Week ${w}`,
    pickOne: "Pick the team that goes.",
    pickMany: (n: number) => `Pick the ${n} teams that go.`,
    deadline: (d: string) => `Decide by ${d}. After that, your league's next tiebreak rule decides.`,
    points: (p: number) => `${p} pts`,
    confirm: "Chop this team",
    confirmMany: "Chop these teams",
    confirmAsk: "This can't be undone. Chop them?",
    decided: "You decided this tie. The chop follows on the next score update.",
    expired: "The time to decide passed, so the next tiebreak rule decided it.",
    goes: "Goes",
    cancel: "Cancel",
    error: "Could not save your pick. Try again.",
  },
  es: {
    none: "No hay empates esperando tu decisión. Cuando un empate llegue a \"Decide el comisionado\", recibirás una alerta y aparecerá aquí.",
    loading: "Cargando…",
    week: (w: number) => `Semana ${w}`,
    pickOne: "Elige el equipo que cae.",
    pickMany: (n: number) => `Elige los ${n} equipos que caen.`,
    deadline: (d: string) => `Decide antes de ${d}. Después, decide la siguiente regla de desempate de tu liga.`,
    points: (p: number) => `${p} pts`,
    confirm: "Eliminar este equipo",
    confirmMany: "Eliminar estos equipos",
    confirmAsk: "Esto no se puede deshacer. ¿Eliminarlos?",
    decided: "Ya decidiste este empate. La eliminación llega con la próxima actualización de puntos.",
    expired: "Pasó el plazo, así que decidió la siguiente regla de desempate.",
    goes: "Cae",
    cancel: "Cancelar",
    error: "No se pudo guardar tu elección. Inténtalo de nuevo.",
  },
}

export function CommissionerTiebreakDesk({ leagueId }: { leagueId: string }) {
  const { language } = useOptionalLanguage()
  const c = language === "es" ? COPY.es : COPY.en
  const [ties, setTies] = useState<Tie[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/guillotine/summary?view=tiebreak`, { cache: "no-store" })
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      setError(typeof data?.error === "string" ? data.error : c.error)
      setTies([])
      return
    }
    setTies(Array.isArray(data?.ties) ? data.ties : [])
  }, [leagueId, c.error])

  useEffect(() => {
    void load()
  }, [load])

  const toggle = (tie: Tie, rosterId: string) => {
    setConfirming(null)
    setPicked((prev) => {
      const current = prev[tie.key] ?? []
      if (current.includes(rosterId)) return { ...prev, [tie.key]: current.filter((id) => id !== rosterId) }
      const next = tie.needed === 1 ? [rosterId] : [...current, rosterId].slice(-tie.needed)
      return { ...prev, [tie.key]: next }
    })
  }

  const submit = async (tie: Tie) => {
    setSaving(tie.key)
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/guillotine/summary`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "commissioner_tiebreak", key: tie.key, rosterIds: picked[tie.key] ?? [] }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(typeof data?.error === "string" ? data.error : c.error)
        await load()
        return
      }
      setTies(Array.isArray(data?.ties) ? data.ties : [])
      setConfirming(null)
    } catch {
      setError(c.error)
    } finally {
      setSaving(null)
    }
  }

  const fmt = (iso: string) =>
    new Date(iso).toLocaleString(language === "es" ? "es-US" : "en", { weekday: "short", hour: "numeric", minute: "2-digit" })

  return (
    <>
      {error && <p role="alert" className="gpg-alert">{error}</p>}
      {ties === null && <p className="gpg-card">{c.loading}</p>}
      {ties?.length === 0 && !error && <p className="gpg-card">{c.none}</p>}
      {ties?.map((tie) => {
        const chosen = picked[tie.key] ?? []
        const ready = chosen.length === tie.needed
        return (
          <article key={tie.key} className="gpg-card">
            <h2>{c.week(tie.week)}</h2>
            {tie.state === "waiting" && (
              <p>
                {tie.needed === 1 ? c.pickOne : c.pickMany(tie.needed)} {c.deadline(fmt(tie.deadline))}
              </p>
            )}
            {tie.state === "decided" && <p className="gpg-done">{c.decided}</p>}
            {tie.state === "expired" && <p>{c.expired}</p>}
            <ul className="gpg-picks">
              {tie.teams.map((team) => {
                const selected = tie.state === "waiting" ? chosen.includes(team.rosterId) : team.chosen
                return (
                  <li key={team.rosterId}>
                    <button
                      type="button"
                      className="gpg-pick"
                      disabled={tie.state !== "waiting" || saving === tie.key}
                      aria-pressed={selected}
                      onClick={() => toggle(tie, team.rosterId)}
                    >
                      <span>{team.name}</span>
                      <span>
                        {selected && <span className="gpg-goes">{c.goes}</span>}
                        {team.points != null && <span>{c.points(team.points)}</span>}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {tie.state === "waiting" ? (
              confirming === tie.key ? (
                <>
                  <p role="status">{c.confirmAsk}</p>
                  <div className="gpg-row">
                    <button type="button" className="gpg-btn" data-primary disabled={saving === tie.key} onClick={() => void submit(tie)}>
                      {tie.needed === 1 ? c.confirm : c.confirmMany}
                    </button>
                    <button type="button" className="gpg-btn" disabled={saving === tie.key} onClick={() => setConfirming(null)}>
                      {c.cancel}
                    </button>
                  </div>
                </>
              ) : (
                <button type="button" className="gpg-btn" data-primary disabled={!ready} onClick={() => setConfirming(tie.key)}>
                  {tie.needed === 1 ? c.confirm : c.confirmMany}
                </button>
              )
            ) : null}
          </article>
        )
      })}
    </>
  )
}

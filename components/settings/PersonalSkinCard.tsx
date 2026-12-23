"use client"

/**
 * Settings › Preferences › My skin — a manager's own skin (lib/league/personalSkin.ts), AF Pro.
 *
 * Saves on change through /api/user/personal-skin, like the other Preferences cards that save on
 * change. Going back to Standard is always free. Without the plan the skins stay visible, locked,
 * with one link to the plan page. A failed save puts the choice back and says so.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { Lock } from "lucide-react"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useEntitlements } from "@/hooks/useEntitlements"
import { LEAGUE_CUSTOM_SKIN_COPY, LEAGUE_CUSTOM_SKINS, type LeagueCustomSkin } from "@/lib/league/leagueCustomSkin"
import { upgradePathForPlan } from "@/lib/monetization/upgradeDestination"

type Choice = LeagueCustomSkin | null

const ART = "/league-art/af-robot-king.webp"

export default function PersonalSkinCard() {
  const { t } = useLanguage()
  const entitlements = useEntitlements()
  const [picked, setPicked] = useState<Choice | undefined>(undefined)
  const [loadError, setLoadError] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  const load = useCallback(async () => {
    setLoadError(false)
    try {
      const res = await fetch("/api/user/personal-skin", { cache: "no-store", credentials: "include" })
      if (!res.ok) throw new Error("load")
      const data = (await res.json()) as { skin?: Choice }
      setPicked(data.skin ?? null)
    } catch {
      setLoadError(true)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const loaded = picked !== undefined
  const locked = !entitlements.loading && !entitlements.hasPro

  const save = async (next: Choice) => {
    if (savingRef.current || !loaded || next === picked) return
    const before = picked as Choice
    savingRef.current = true
    setSaving(true)
    setSaveError(false)
    setSaved(false)
    setPicked(next)
    try {
      const res = await fetch("/api/user/personal-skin", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ skin: next ?? "standard" }),
      })
      if (!res.ok) throw new Error("save")
      setSaved(true)
    } catch {
      setPicked(before)
      setSaveError(true)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const tile = (value: Choice, label: string, hint: string) => {
    const on = picked === value
    // Standard is always pickable; a skin needs the plan unless it is the one already on.
    const blocked = !loaded || saving || (value !== null && (locked || entitlements.loading) && !on)
    return (
      <button
        key={value ?? "standard"}
        type="button"
        role="radio"
        aria-checked={on}
        disabled={blocked}
        onClick={() => void save(value)}
        className={`flex min-h-11 w-full items-center gap-3 rounded-xl border p-2 text-left ${blocked && !on ? "cursor-not-allowed opacity-70" : ""}`}
        style={{
          borderColor: on ? "var(--accent, #22d3ee)" : "var(--border)",
          background: "var(--panel)",
          boxShadow: on ? "inset 0 0 0 1px var(--accent, #22d3ee)" : undefined,
        }}
        data-testid={`personal-skin-option-${value ?? "standard"}`}
      >
        <span
          aria-hidden
          className="h-12 w-16 shrink-0 rounded-lg border bg-cover bg-center"
          style={{
            borderColor: "var(--border)",
            backgroundColor: "#0b0f1a",
            backgroundImage: value ? `${LEAGUE_CUSTOM_SKIN_COPY[value].swatch}, url('${ART}')` : `url('${ART}')`,
            backgroundBlendMode: value ? "normal, color, normal" : undefined,
          }}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold" style={{ color: "var(--text)" }}>{label}</span>
          <span className="mt-0.5 block text-xs" style={{ color: "var(--muted)" }}>{hint}</span>
        </span>
        {value !== null && locked ? <Lock aria-hidden className="h-4 w-4 shrink-0" style={{ color: "var(--muted)" }} /> : null}
      </button>
    )
  }

  return (
    <div
      className="rounded-xl border p-4 space-y-3"
      style={{ borderColor: "var(--border)", background: "var(--panel2)" }}
      data-testid="personal-skin-card"
      aria-busy={!loaded && !loadError}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h3 id="personal-skin-heading" className="text-sm font-semibold" style={{ color: "var(--text)" }}>
          {t("settings.personalSkin.title")}
        </h3>
        {locked ? (
          <a
            href={upgradePathForPlan("af_pro", { feature: "personal_skins" })}
            className="inline-flex min-h-11 items-center text-xs font-bold underline"
            style={{ color: "var(--text)" }}
            data-testid="personal-skin-upgrade"
          >
            {t("settings.personalSkin.unlock")}
          </a>
        ) : null}
      </div>
      <p className="text-xs" style={{ color: "var(--muted)" }}>{t("settings.personalSkin.body")}</p>

      {loadError ? (
        <div className="flex flex-wrap items-center gap-3" role="alert" data-testid="personal-skin-load-error">
          <p className="text-xs" style={{ color: "var(--text)" }}>{t("settings.personalSkin.loadFailed")}</p>
          <button type="button" onClick={() => void load()} className="min-h-11 rounded-lg border px-3 text-xs font-semibold" style={{ borderColor: "var(--border)", color: "var(--text)" }}>
            {t("settings.personalSkin.retry")}
          </button>
        </div>
      ) : (
        <div role="radiogroup" aria-labelledby="personal-skin-heading" className="grid gap-2 sm:grid-cols-2">
          {tile(null, t("settings.personalSkin.standard"), t("settings.personalSkin.standardHint"))}
          {LEAGUE_CUSTOM_SKINS.map((skin) =>
            tile(skin, LEAGUE_CUSTOM_SKIN_COPY[skin].label, t(`settings.personalSkin.skin.${skin}`)),
          )}
        </div>
      )}

      <p className="min-h-4 text-xs" role="status" style={{ color: "var(--muted)" }} data-testid="personal-skin-status">
        {saveError ? t("settings.personalSkin.saveFailed") : saved ? t("settings.personalSkin.saved") : ""}
      </p>
    </div>
  )
}

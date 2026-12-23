"use client"

import { useState } from "react"
import { Eye, EyeOff } from "lucide-react"
import { idPart, useHydrationSafeId } from "@/hooks/useHydrationSafeId"

/** A labelled password box with a show/hide button. Each one keeps its own visibility. */
export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  hint,
  showLabel,
  hideLabel,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: "current-password" | "new-password"
  hint?: string
  showLabel: string
  hideLabel: string
}) {
  const id = useHydrationSafeId()
  const [shown, setShown] = useState(false)
  return (
    <div>
      <label htmlFor={id} className="ns-field-label block">{label}</label>
      <div className="nsx-field-wrap">
        <input
          id={id}
          type={shown ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          aria-describedby={hint ? idPart(id, "hint") : undefined}
          className="nsx-field"
          data-has-button="true"
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          className="nsx-field-btn"
          aria-label={shown ? hideLabel : showLabel}
        >
          {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </button>
      </div>
      {hint ? <p id={idPart(id, "hint")} className="nsx-hint" style={{ marginTop: 6 }}>{hint}</p> : null}
    </div>
  )
}

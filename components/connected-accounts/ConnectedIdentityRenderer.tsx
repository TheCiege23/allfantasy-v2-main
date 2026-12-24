"use client"

import type { ProviderStatus } from "@/lib/connected-accounts"
import { ProviderGlyph } from "./ProviderGlyph"

export interface ConnectedIdentityRendererProps {
  provider: ProviderStatus
  /** The provider's name in the reader's language. */
  label: string
  /** One line under the name: what being linked (or not) means. */
  status: string
}

/**
 * The identity half of a sign-in provider row: mark, name and status line.
 * The words come from the caller — this used to print "Linked" / "Not linked" /
 * "Not configured" in English whatever the app language was.
 */
export function ConnectedIdentityRenderer({ provider, label, status }: ConnectedIdentityRendererProps) {
  return (
    <>
      <span className="nsx-row-icon" data-provider={provider.id} data-linked={provider.linked ? "true" : "false"}>
        <ProviderGlyph id={provider.id} name={label} />
      </span>
      <span className="nsx-row-copy">
        <span className="nsx-row-title">{label}</span>
        <span className="nsx-row-sub" style={{ display: "block" }}>{status}</span>
      </span>
    </>
  )
}

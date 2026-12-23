import type { ConnectedAccountsResponse, ProviderStatus } from "./types"
import type { SignInProviderId } from "./types"

/**
 * Fetches connected sign-in provider status for the current user.
 */
export async function getConnectedAccounts(): Promise<ConnectedAccountsResponse> {
  /*
   * `ok: false` rather than an empty list on its own: a 401 or 500 used to come back as
   * `{ providers: [] }`, and Settings drew that as an account with nothing to link.
   */
  try {
    const res = await fetch("/api/user/connected-accounts", { cache: "no-store" })
    if (!res.ok) return { providers: [], ok: false }
    const data = await res.json().catch(() => null)
    if (!data || !Array.isArray(data.providers)) return { providers: [], ok: false }
    return { providers: data.providers, ok: true }
  } catch {
    return { providers: [], ok: false }
  }
}

export interface DisconnectConnectedAccountResult {
  ok: boolean
  providers?: ProviderStatus[]
  error?: string
}

/**
 * Disconnects a linked sign-in provider when it is safe.
 */
export async function disconnectConnectedAccount(
  providerId: SignInProviderId
): Promise<DisconnectConnectedAccountResult> {
  // A dropped connection is a failed disconnect, not an exception for every caller to remember to catch.
  let res: Response
  try {
    res = await fetch(`/api/user/connected-accounts/${encodeURIComponent(providerId)}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
    })
  } catch {
    return { ok: false, error: "NETWORK" }
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    return {
      ok: false,
      error: data?.error ?? "DISCONNECT_FAILED",
    }
  }
  return {
    ok: true,
    providers: data?.providers ?? [],
  }
}

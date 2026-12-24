import { signIn } from "next-auth/react"
import { hasNativeAppleSignIn, requestAppleIdentity } from "@/lib/auth/apple-native-client"
import { hasNativeGoogleSignIn, requestGoogleIdentity } from "@/lib/auth/google-native-client"
import type { LinkResult, LinkableProvider } from "@/lib/auth/accountLinkTicket"
import { isInIosAppClient } from "@/lib/platform/iosApp"

export type LinkStart =
  /** The browser is on its way to the provider. The answer comes back as `?link=…&link_result=…`. */
  | { kind: "leaving" }
  /** Finished here, in the iPhone app's own sheet. */
  | { kind: "done"; result: LinkResult }
  | { kind: "cancelled" }
  /** An iPhone app build without this provider's sheet; the web page cannot open inside the app. */
  | { kind: "app_update" }
  | { kind: "too_many" }
  | { kind: "error" }

const post = (provider: LinkableProvider, body: Record<string, string>) =>
  fetch(`/api/user/connected-accounts/${provider}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

/** Connect Google or Apple to the account that is signed in (server: lib/auth/linkProviderToAccount). */
export async function startProviderLink(provider: LinkableProvider): Promise<LinkStart> {
  try {
    let body: Record<string, string> = {}
    if (isInIosAppClient()) {
      const available = provider === "google" ? hasNativeGoogleSignIn() : hasNativeAppleSignIn()
      if (!available) return { kind: "app_update" }
      const identity = await (provider === "google" ? requestGoogleIdentity() : requestAppleIdentity())
      if (!identity.ok) return { kind: identity.cancelled ? "cancelled" : "error" }
      body = { identityToken: identity.identityToken, nonce: identity.nonce }
    }

    const res = await post(provider, body)
    if (res.status === 429) return { kind: "too_many" }
    const data = (await res.json().catch(() => null)) as { ticket?: string; result?: LinkResult } | null
    if (res.ok && data?.result) return { kind: "done", result: data.result }
    if (!res.ok || !data?.ticket) return { kind: "error" }

    // The server starts this trip only if the ticket matches the cookie it just set (accountLinkRequest).
    const started = await signIn(provider, { callbackUrl: "/settings?tab=connected", linkTicket: data.ticket })
    return started?.error ? { kind: "error" } : { kind: "leaving" }
  } catch {
    return { kind: "error" }
  }
}

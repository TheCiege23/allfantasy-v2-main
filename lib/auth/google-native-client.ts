import { signIn } from "next-auth/react"

/**
 * The page half of native Sign in with Google in the iOS app (ios-app/ GoogleSignInHandler.swift;
 * server: lib/auth/googleNativeSignIn.ts). Same message protocol as apple-native-client: post to
 * `messageHandlers["google-signin"]`, the answer arrives as an `allfantasy:google-signin` event.
 */

type Handler = { postMessage: (message: Record<string, string>) => void }
type NativeResult = { requestId: string; idToken?: string; cancelled?: boolean; error?: string }

function handler(): Handler | undefined {
  if (typeof window === "undefined") return undefined
  return (window as typeof window & { webkit?: { messageHandlers?: { "google-signin"?: Handler } } })
    .webkit?.messageHandlers?.["google-signin"]
}

/** True only in an iOS app build that ships the Google iOS client id. */
export function hasNativeGoogleSignIn(): boolean {
  return Boolean(handler())
}

function randomNonce(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

function ask(nonceHash: string, timeoutMs = 300_000): Promise<NativeResult> {
  const bridge = handler()
  if (!bridge) return Promise.reject(new Error("Update the AllFantasy app to sign in with Google."))
  const requestId = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    // Longer than Apple's: Google's page can ask for a password and a 2-step code.
    const timeout = window.setTimeout(() => {
      window.removeEventListener("allfantasy:google-signin", listener)
      reject(new Error("Google did not respond. Please try again."))
    }, timeoutMs)
    function listener(event: Event) {
      const detail = (event as CustomEvent<NativeResult>).detail
      if (detail?.requestId !== requestId) return
      window.clearTimeout(timeout)
      window.removeEventListener("allfantasy:google-signin", listener)
      resolve(detail)
    }
    window.addEventListener("allfantasy:google-signin", listener)
    bridge.postMessage({ action: "signin", requestId, nonce: nonceHash })
  })
}

export type NativeIdentity =
  | { ok: true; identityToken: string; nonce: string }
  | { ok: false; cancelled?: boolean; error?: string }

/** Open Google's sheet and return its signed token, for signing in or for linking (Settings). */
export async function requestGoogleIdentity(): Promise<NativeIdentity> {
  try {
    const nonce = randomNonce()
    const result = await ask(await sha256Hex(nonce))
    if (result.cancelled) return { ok: false, cancelled: true }
    if (result.error || !result.idToken) return { ok: false, error: result.error || "Sign in with Google didn't work." }
    return { ok: true, identityToken: result.idToken, nonce }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Sign in with Google didn't work." }
  }
}

export type GoogleNativeSignInResult = { ok: true } | { ok: false; cancelled?: boolean; error?: string }

/**
 * Open Google's sign-in sheet and sign in with the ID token it returns. Resolves `{ ok: true }`
 * once the session cookie is set; the caller decides where to go next. A cancel is not an error.
 */
export async function signInWithGoogleNative(): Promise<GoogleNativeSignInResult> {
  try {
    const identity = await requestGoogleIdentity()
    if (!identity.ok) return identity
    const response = await signIn("google-native", { idToken: identity.identityToken, nonce: identity.nonce, redirect: false })
    if (response?.ok && !response.error) return { ok: true }
    if (response?.error === "ACCOUNT_SUSPENDED") return { ok: false, error: "This account can't sign in right now. Email support@allfantasy.ai." }
    return { ok: false, error: "Sign in with Google didn't work. Please try again." }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Sign in with Google didn't work." }
  }
}

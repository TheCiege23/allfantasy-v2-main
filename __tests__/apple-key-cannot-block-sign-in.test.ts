// @vitest-environment node
/**
 * A badly pasted Apple key turns off Apple sign-in and nothing else.
 *
 * NextAuth reads every provider's `clientSecret` on EVERY /api/auth request, whichever way the
 * person is signing in. Apple's is generated from APPLE_PRIVATE_KEY, so an error while reading
 * that key used to fail the session check, the login form and email sign-in for everybody.
 *
 * These run NextAuth's own request handler over the real `authOptions`, because the thing being
 * promised is about the other sign-in methods, not about our helper.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import crypto from "node:crypto"
import { createRequire } from "node:module"
import path from "node:path"
import { decodeProtectedHeader, importSPKI, jwtVerify } from "jose"
import CredentialsProvider from "next-auth/providers/credentials"
import type { NextAuthOptions } from "next-auth"

type AuthResponse = { status?: number; body?: unknown; cookies?: { name: string; value: string }[] }
type Handler = (input: { req: Record<string, unknown>; options: unknown }) => Promise<AuthResponse>
const { AuthHandler } = createRequire(import.meta.url)(
  path.resolve("node_modules/next-auth/core/index.js"),
) as { AuthHandler: Handler }

const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" })
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString()
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString()
const BODY = PEM.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "")

/** Every way the .p8 has been seen to arrive after a copy and paste. All of them must work. */
const PASTED_WELL_ENOUGH: Record<string, string> = {
  "exactly as the file has it": PEM,
  "with Windows line breaks": PEM.replace(/\n/g, "\r\n"),
  "on one line with \\n": PEM.trim().replace(/\n/g, "\\n"),
  "with the line breaks turned into spaces": PEM.trim().replace(/\n/g, " "),
  "wrapped in double quotes": `"${PEM.trim()}"`,
  "wrapped in single quotes on one line": `'${PEM.trim().replace(/\n/g, "\\n")}'`,
  "without the BEGIN and END lines": BODY,
}

/** Values no clean-up can rescue. */
const UNREADABLE: Record<string, string> = {
  "half the key": `${PEM.slice(0, 90)}\n-----END PRIVATE KEY-----`,
  "the Key ID pasted into the key box": "KEYID56789",
  "an RSA key": crypto
    .generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString(),
  "a key on another curve": crypto
    .generateKeyPairSync("ec", { namedCurve: "secp384r1" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString(),
}

const KEYS = [
  "APPLE_CLIENT_ID", "APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY", "APPLE_CLIENT_SECRET",
  "NEXTAUTH_URL", "NEXTAUTH_SECRET",
] as const
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
let logged: string[] = []

beforeEach(() => {
  logged = []
  const keep = (...args: unknown[]) => void logged.push(args.map(String).join(" "))
  vi.spyOn(console, "error").mockImplementation(keep)
  vi.spyOn(console, "warn").mockImplementation(keep)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  vi.resetModules()
})

function setEnv(applePrivateKey: string) {
  for (const k of KEYS) delete process.env[k]
  Object.assign(process.env, {
    NEXTAUTH_URL: "https://www.allfantasy.ai",
    NEXTAUTH_SECRET: "test-only-not-a-real-secret",
    APPLE_CLIENT_ID: "ai.allfantasy.web",
    APPLE_TEAM_ID: "TEAMID1234",
    APPLE_KEY_ID: "KEYID56789",
    APPLE_PRIVATE_KEY: applePrivateKey,
  })
  vi.resetModules()
}

async function loadOptions(applePrivateKey: string) {
  setEnv(applePrivateKey)
  return (await import("@/lib/auth")).authOptions
}

const ask = (options: unknown, action: string, extra: Record<string, unknown> = {}) =>
  AuthHandler({
    req: { origin: "https://www.allfantasy.ai", action, method: "GET", headers: {}, cookies: {}, query: {}, ...extra },
    options,
  })

/** Sign in with a password through NextAuth, beside whatever Apple provider the real options hold. */
async function passwordSignIn(real: NextAuthOptions) {
  const options = {
    secret: real.secret,
    session: real.session,
    logger: real.logger,
    cookies: real.cookies,
    providers: [
      CredentialsProvider({ id: "credentials", credentials: {}, authorize: async () => ({ id: "u1" }) }),
      ...real.providers.filter((p) => p.id === "apple"),
    ],
  }
  const csrf = await ask(options, "csrf")
  return ask(options, "callback", {
    method: "POST",
    providerId: "credentials",
    cookies: Object.fromEntries((csrf.cookies ?? []).map((c) => [c.name, c.value])),
    body: { csrfToken: (csrf.body as { csrfToken: string }).csrfToken, json: "true" },
  })
}

const signedIn = (r: AuthResponse) => (r.cookies ?? []).some((c) => c.name.includes("session-token") && c.value.length > 20)

describe("an Apple key that cannot be read", () => {
  it.each(Object.entries(UNREADABLE))("%s: everyone else can still sign in", async (_name, key) => {
    const options = await loadOptions(key)
    expect((await ask(options, "session")).status ?? 200).toBe(200)
    expect((await ask(options, "csrf")).body).toMatchObject({ csrfToken: expect.any(String) })
    const offered = (await ask(options, "providers")).body as Record<string, unknown>
    expect(offered.credentials).toBeTruthy()
    expect(offered.apple).toBeUndefined()
    expect(signedIn(await passwordSignIn(options))).toBe(true)
  })

  it.each(Object.entries(UNREADABLE))("%s: Apple reports itself as not ready", async (_name, key) => {
    setEnv(key)
    const { isAppleSignInReady } = await import("@/lib/auth/appleClientSecret")
    expect(isAppleSignInReady()).toBe(false)
  })

  it("leaves NextAuth's own cookies alone, as if Apple were not set up", async () => {
    expect((await loadOptions(UNREADABLE["half the key"])).cookies).toBeUndefined()
  })

  it("says so in the server log, without printing any of the key", async () => {
    const key = UNREADABLE["half the key"]
    await loadOptions(key)
    const line = logged.filter((l) => l.includes("[apple-signin]"))
    expect(line).toHaveLength(1)
    expect(line[0]).toContain("APPLE_PRIVATE_KEY")
    for (const part of key.match(/[A-Za-z0-9+/]{12,}/g) ?? []) expect(logged.join("\n")).not.toContain(part)
  })

  it("never throws from the secret itself, even if something asks for it", async () => {
    const { resolveAppleClientSecret } = await import("@/lib/auth/appleClientSecret")
    for (const key of Object.values(UNREADABLE)) {
      expect(
        resolveAppleClientSecret({ APPLE_CLIENT_ID: "x", APPLE_TEAM_ID: "t", APPLE_KEY_ID: "k", APPLE_PRIVATE_KEY: key }),
      ).toBe("")
    }
  })
})

describe("an Apple key that was pasted imperfectly but is all there", () => {
  it.each(Object.entries(PASTED_WELL_ENOUGH))("%s: Apple sign-in is on and signs correctly", async (_name, key) => {
    const options = await loadOptions(key)
    const apple = options.providers.find((p) => p.id === "apple") as { options?: { clientSecret?: string } } | undefined
    const secret = apple?.options?.clientSecret as string
    expect(decodeProtectedHeader(secret)).toMatchObject({ alg: "ES256", kid: "KEYID56789" })
    await expect(
      jwtVerify(secret, await importSPKI(PUBLIC_PEM, "ES256"), {
        audience: "https://appleid.apple.com",
        issuer: "TEAMID1234",
        subject: "ai.allfantasy.web",
      }),
    ).resolves.toBeTruthy()
    expect((await ask(options, "providers")).body).toHaveProperty("apple")
    expect(signedIn(await passwordSignIn(options))).toBe(true)
    expect(logged.filter((l) => l.includes("[apple-signin]"))).toEqual([])
  })
})

describe("when Apple is not set up at all", () => {
  it("is off and says nothing", async () => {
    const options = await loadOptions("")
    expect(options.providers.find((p) => p.id === "apple")).toBeUndefined()
    expect(logged.filter((l) => l.includes("[apple-signin]"))).toEqual([])
  })
})

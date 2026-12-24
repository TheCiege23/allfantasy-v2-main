import { hasAppleSignInCredentials } from "@/lib/auth/appleSignInEnv"
import { NextResponse, type NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { getToken } from "next-auth/jwt"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { memberHasPassword, PASSWORD_STATE_SELECT } from "@/lib/auth/memberPassword"
import { authCookiesAreSecure, isLinkableProvider, issueLinkTicket, linkTicketCookie, type LinkableProvider } from "@/lib/auth/accountLinkTicket"
import { linkProviderToAccount, type ProviderIdentity } from "@/lib/auth/linkProviderToAccount"
import { resolveAuthSecret } from "@/lib/auth/resolve-auth-secret"
import { consumeSharedRateLimit } from "@/lib/security/sharedRateLimit"

const PROVIDER_IDS = ["google", "spotify", "apple", "facebook", "instagram", "x", "tiktok"] as const
type SignInProviderId = (typeof PROVIDER_IDS)[number]
const PROVIDER_NAMES: Record<SignInProviderId, string> = {
  google: "Google",
  spotify: "Spotify",
  apple: "Apple",
  facebook: "Facebook",
  instagram: "Instagram",
  x: "X (Twitter)",
  tiktok: "TikTok",
}

function normalizeProviderForSettings(provider: string): SignInProviderId | null {
  const lowered = provider.trim().toLowerCase()
  if (lowered === "twitter") return "x"
  if (PROVIDER_IDS.includes(lowered as SignInProviderId)) {
    return lowered as SignInProviderId
  }
  return null
}

function providerKeysForDelete(providerId: SignInProviderId): string[] {
  if (providerId === "x") return ["x", "twitter"]
  return [providerId]
}

function canDisconnectProvider(params: {
  isLinked: boolean
  linkedProvidersCount: number
  hasPassword: boolean
}): boolean {
  if (!params.isLinked) return false
  if (params.linkedProvidersCount > 1) return true
  return params.hasPassword
}

async function resolveProviderStatuses(userId: string) {
  const [accounts, user] = await Promise.all([
    (prisma as any).authAccount.findMany({
      where: { userId },
      select: { provider: true },
    }).catch(() => []),
    (prisma as any).appUser.findUnique({
      where: { id: userId },
      select: PASSWORD_STATE_SELECT,
    }).catch(() => null),
  ])

  const linkedSet = new Set(
    (accounts as { provider: string }[])
      .map((entry) => normalizeProviderForSettings(entry.provider))
      .filter(Boolean) as SignInProviderId[]
  )

  const linkedCount = PROVIDER_IDS.filter((providerId) => linkedSet.has(providerId)).length
  const hasPassword = memberHasPassword(user)
  return {
    linkedSet,
    linkedCount,
    hasPassword,
  }
}

/** What the iPhone app's own Google or Apple sheet returned, checked with the provider's keys. */
async function nativeIdentity(
  provider: LinkableProvider,
  body: { identityToken?: unknown; nonce?: unknown }
): Promise<ProviderIdentity | null> {
  if (provider === "google") {
    const { verifyGoogleNativeIdToken } = await import("@/lib/auth/googleNativeSignIn")
    const google = await verifyGoogleNativeIdToken(body.identityToken, body.nonce)
    return google && { provider, providerAccountId: google.sub, email: google.email, emailVerified: true }
  }
  const { verifyAppleNativeIdentityToken } = await import("@/lib/auth/appleNativeSignIn")
  const apple = await verifyAppleNativeIdentityToken(body.identityToken, body.nonce)
  return apple && { provider, providerAccountId: apple.sub, email: apple.email, emailVerified: apple.emailVerified }
}

/**
 * Connect Google or Apple to the signed-in account.
 *
 * On the web this only hands out a ticket for the trip to the provider (lib/auth/accountLinkTicket); the
 * link is made when the browser comes back. The iPhone app cannot open Google's page in its web view, so it
 * sends the signed token from its own sheet instead and the link is made here.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ providerId?: string }> }) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 })

  const provider = (await ctx.params)?.providerId
  if (!isLinkableProvider(provider)) return NextResponse.json({ error: "INVALID_PROVIDER" }, { status: 400 })
  if (!(await consumeSharedRateLimit(`account-link:${userId}`, 20, 10 * 60)).success) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 })
  }

  const body = ((await req.json().catch(() => null)) ?? {}) as { identityToken?: unknown; nonce?: unknown }
  if (body.identityToken !== undefined) {
    const identity = await nativeIdentity(provider, body)
    const result = identity ? await linkProviderToAccount(userId, identity).catch(() => "failed" as const) : "failed"
    return NextResponse.json({ result })
  }

  const secret = resolveAuthSecret()
  const jwt = secret ? await getToken({ req, secret, secureCookie: authCookiesAreSecure() }).catch(() => null) : null
  // No ticket without the session it belongs to: signing that session out is what takes the ticket back.
  const own = jwt?.id === userId && typeof jwt.sid === "string" && typeof jwt.iat === "number" ? { sid: jwt.sid, iat: jwt.iat } : null
  const ticket = own && (await issueLinkTicket({ userId, provider, sid: own.sid, sessionIat: own.iat }))
  if (!ticket) return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 })
  const res = NextResponse.json({ ticket: ticket.id }, { headers: { "Cache-Control": "no-store" } })
  res.headers.append("set-cookie", linkTicketCookie(ticket.value))
  return res
}

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ providerId?: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as {
    user?: { id?: string }
  } | null

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const providerParam = String((await ctx?.params)?.providerId ?? "").trim().toLowerCase()
  const providerId = normalizeProviderForSettings(providerParam)
  if (!providerId) {
    return NextResponse.json({ error: "INVALID_PROVIDER" }, { status: 400 })
  }

  const before = await resolveProviderStatuses(session.user.id)
  const isLinked = before.linkedSet.has(providerId)
  if (!isLinked) {
    const providers = PROVIDER_IDS.map((id) => {
      const linked = before.linkedSet.has(id)
      const disconnectable = linked && (before.linkedCount > 1 || before.hasPassword)
      return {
        id,
        name: PROVIDER_NAMES[id],
        configured: id === "google"
          ? !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
          : id === "spotify"
            ? !!(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET)
          : id === "apple"
            ? hasAppleSignInCredentials()
            : false,
        linked,
        disconnectable,
        disconnectBlockedReason: linked && !disconnectable ? "LOCKOUT_RISK" : null,
      }
    })
    return NextResponse.json({ ok: true, unchanged: true, providers })
  }

  if (
    !canDisconnectProvider({
      isLinked,
      linkedProvidersCount: before.linkedCount,
      hasPassword: before.hasPassword,
    })
  ) {
    return NextResponse.json(
      { error: "LOCKOUT_RISK", message: "Add another sign-in method or password before disconnecting this provider." },
      { status: 400 }
    )
  }

  await (prisma as any).authAccount.deleteMany({
    where: {
      userId: session.user.id,
      provider: {
        in: providerKeysForDelete(providerId),
      },
    },
  }).catch(() => null)

  const after = await resolveProviderStatuses(session.user.id)
  const providers = PROVIDER_IDS.map((id) => {
    const linked = after.linkedSet.has(id)
    const disconnectable = linked && (after.linkedCount > 1 || after.hasPassword)
    return {
      id,
      name: PROVIDER_NAMES[id],
      configured: id === "google"
        ? !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
        : id === "spotify"
          ? !!(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET)
        : id === "apple"
          ? hasAppleSignInCredentials()
          : false,
      linked,
      disconnectable,
      disconnectBlockedReason: linked && !disconnectable ? "LOCKOUT_RISK" : null,
    }
  })

  return NextResponse.json({ ok: true, providers })
}

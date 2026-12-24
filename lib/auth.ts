import type { NextAuthOptions, Profile } from "next-auth";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import AppleProvider from "next-auth/providers/apple";
import {
  APPLE_KEY_UNREADABLE,
  appleFormPostCookies,
  isAppleSignInReady,
  resolveAppleClientSecret,
} from "@/lib/auth/appleClientSecret";
import { authCookiesAreSecure } from "@/lib/auth/accountLinkTicket";
import { finishLinkIfAsked } from "@/lib/auth/linkProviderToAccount";
import { hasAppleSignInCredentials } from "@/lib/auth/appleSignInEnv";
import {
  isSessionRevoked,
  newSessionId,
  revokeSessionForSignOut,
  SessionRevokedError,
} from "@/lib/auth/sessionRevocation";
import SpotifyProvider from "next-auth/providers/spotify";
import { SPOTIFY_SCOPES } from "@/lib/spotify/scopes";
import FacebookProvider from "next-auth/providers/facebook";
import DiscordProvider from "next-auth/providers/discord";
import bcrypt from "bcryptjs";
import { clearPasswordGuesses, spendPasswordGuess } from "@/lib/auth/passwordGuessBudget";
import { prisma } from "@/lib/prisma";
import { resolveUnifiedAuthIdentity } from "@/lib/auth/AuthIdentityResolver";
import {
  ACCOUNT_SUSPENDED_ERROR,
  ACCOUNT_SUSPENDED_ERROR_URL,
  activeAccountRestriction,
} from "@/lib/moderation/accountSuspension";
import { linkSocialAccountToAppUser } from "@/lib/auth/SocialAccountLinkingService";
import { ensureSharedAccountProfile } from "@/lib/auth/SharedAccountBootstrapService";
import { GUEST_SESSION_COOKIE_NAME } from "@/lib/guest-mode/guestSessionToken";
import { claimGuestTrialForUser } from "@/lib/legacy/claimGuestTrialForUser";
import { getTierFromXP, getXPRemainingToNextTier } from "@/lib/xp-progression/TierResolver";
import { resolveAuthSecret } from "@/lib/auth/resolve-auth-secret";
import { isPostOAuthRedirectPreservedPath } from "@/lib/auth/postOAuthRedirectPolicy";
import { canonicalizeProductRoute } from "@/lib/routing/canonicalizeProductRoute";
import { refreshAccountGeoLock } from "@/lib/geo/accountGeoLockServer";
import type { JWT } from "next-auth/jwt";
import { isAllFantasyTestEmail } from "@/lib/auth/admin";

/**
 * 🛑 AN ADMIN / ALL-ACCESS EMAIL IN THE SESSION IS A CREDENTIAL, SO IT MUST BE PROVEN.
 *
 * About twenty checks across the product (`isAdminEmailAllowed(session.user.email)`,
 * `hasAllFantasyTestAccess`, the entitlement and token-spend bypass) read the session
 * email synchronously and treat an allowlisted address as admin. That email is copied
 * from the AppUser row, and registration and email-change both let a row hold an
 * address nobody has verified — so claiming an allowlisted address that had no account
 * yet granted admin on every one of those paths (`/admin` alone re-checks proof, in
 * lib/adminAuth.ts `isEmailProvenForUser`).
 *
 * Fixing it HERE, once, covers every reader: a privileged address reaches the token only
 * when the row holds it AND has verified it. Otherwise the token carries no email, so no
 * allowlist can match it. Checked on every jwt pass, not only at sign-in, so an
 * already-issued cookie is corrected too — the database is read only for the handful of
 * tokens that carry a privileged address. A failed read withholds the email (fail closed).
 */
async function withholdUnprovenPrivilegedEmail(token: JWT): Promise<void> {
  const email = typeof token.email === "string" ? token.email.trim().toLowerCase() : "";
  if (!email || !isAllFantasyTestEmail(email)) return;
  const userId = typeof token.id === "string" ? token.id : "";
  let proven = false;
  if (userId) {
    try {
      const row = await prisma.appUser.findUnique({
        where: { id: userId },
        select: { email: true, emailVerified: true },
      });
      proven = Boolean(row?.emailVerified) && String(row?.email ?? "").trim().toLowerCase() === email;
    } catch {
      proven = false;
    }
  }
  if (!proven) {
    console.warn("[auth] withholding unverified privileged email from session token", { userId });
    token.email = null;
  }
}

/**
 * Stamp the account-level Washington lock onto the session token, from the
 * DATABASE only — see lib/geo/accountGeoLock for the rule and its cost bounds.
 * `undefined` from the refresh means the read failed: keep what the token had.
 * Never throws; this runs inside the jwt callback.
 */
async function applyAccountGeoLock(token: JWT): Promise<void> {
  const userId = typeof token.id === "string" ? token.id : typeof token.sub === "string" ? token.sub : null;
  if (!userId) return;
  try {
    const lock = await refreshAccountGeoLock(userId);
    if (lock !== undefined) token.geoLock = lock;
  } catch (err) {
    console.error("[auth] account geo lock refresh failed:", err instanceof Error ? err.message : err);
  }
}

/** Only used while `next build` evaluates API routes; never used at runtime on Vercel if env is set. */
const BUILD_TIME_AUTH_SECRET_PLACEHOLDER =
  "build-only-placeholder-nextauth-secret-min-32-chars!!";

function getAuthSecret(): string {
  const secret = resolveAuthSecret();

  if (secret) {
    return secret;
  }

  // During `next build`, Next imports route modules to collect page data; CI may not inject secrets.
  // Production/preview runtime must still set NEXTAUTH_SECRET or AUTH_SECRET in the Vercel project.
  if (process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD) {
    return BUILD_TIME_AUTH_SECRET_PLACEHOLDER;
  }

  throw new Error(
    "NEXTAUTH_SECRET (or AUTH_SECRET) is not set. Add it to your local environment and Vercel project settings."
  );
}

function isDevAuthBypassEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.DEV_AUTH_BYPASS_ENABLED?.trim() === "true";
}

/** NextAuth sometimes omits `user.email` in the signIn callback; OAuth `profile` still has it. */
function resolveOAuthEmailFromCallback(
  user: { email?: string | null },
  profile?: Profile | null
): string | undefined {
  const fromUser =
    typeof user.email === "string" && user.email.includes("@") ? user.email.trim() : undefined;
  const fromProfile =
    profile &&
    typeof profile.email === "string" &&
    profile.email.includes("@")
      ? profile.email.trim()
      : undefined;
  return fromUser ?? fromProfile;
}

/**
 * Whether the OAuth provider itself asserts this email is verified. This gates
 * whether an OAuth sign-in is allowed to link to an EXISTING AppUser by email
 * match — an unverified claim must never take over another account.
 *
 * Provider signal shapes differ:
 * - Google: raw userinfo includes boolean `email_verified`.
 * - Apple: the decoded id_token claim `email_verified` is often the STRING
 *   "true"/"false" rather than a boolean.
 * - Discord: raw `/users/@me` response includes boolean `verified`.
 * - Spotify: the Web API exposes no verification flag at all, and a Spotify
 *   account is fully usable with an UNCONFIRMED email. This used to return
 *   true on the belief that Spotify verifies before signup completes; it does
 *   not, so "sign up to Spotify with the victim's address, then Sign in with
 *   Spotify here" linked straight into the victim's AllFantasy account.
 *   Unverified now: a new account starts unverified, and an existing email
 *   account refuses with SOCIAL_EMAIL_UNVERIFIED instead of linking.
 * - Facebook: the Graph API only returns `email` once Facebook considers it
 *   confirmed — presence of the field already implies verification.
 */
function resolveOAuthEmailVerifiedFromCallback(
  provider: "google" | "apple" | "spotify" | "facebook" | "discord",
  profile?: Profile | null
): boolean {
  const raw = profile as Record<string, unknown> | null | undefined;
  switch (provider) {
    case "google":
      return raw?.email_verified === true;
    case "apple":
      return raw?.email_verified === true || raw?.email_verified === "true";
    case "discord":
      return raw?.verified === true;
    case "facebook":
      return true;
    case "spotify":
    default:
      return false;
  }
}

function getDevAuthProfile() {
  return {
    id: process.env.DEV_AUTH_BYPASS_USER_ID?.trim() || "local-dev-user",
    email: process.env.DEV_AUTH_BYPASS_EMAIL?.trim() || "local-dev@allfantasy.local",
    username: process.env.DEV_AUTH_BYPASS_USERNAME?.trim() || "local_dev_user",
    displayName: process.env.DEV_AUTH_BYPASS_NAME?.trim() || "Local Dev User",
  };
}

async function ensureDevAuthUser() {
  const profile = getDevAuthProfile();
  let user = await prisma.appUser.findFirst({
    where: {
      OR: [
        { id: profile.id },
        { email: { equals: profile.email, mode: "insensitive" } },
        { username: profile.username },
      ],
    },
  });

  if (!user) {
    user = await prisma.appUser.create({
      data: {
        id: profile.id,
        email: profile.email,
        username: profile.username,
        displayName: profile.displayName,
        emailVerified: new Date(),
      },
    });
  } else if (!user.emailVerified) {
    /*
     * ⚠ THIS BRANCH USED TO REWRITE `email`, `username` AND `displayName` ON A
     * ROW IT DID NOT CREATE, AND THAT IS A DATA-LOSS BUG, NOT A CONVENIENCE.
     *
     * The lookup above matches on id OR email OR username, so it routinely
     * resolves to a REAL account — pointing `DEV_AUTH_BYPASS_EMAIL` at one is
     * the documented way to get a dev session with real leagues. Signing in
     * then renamed that account to the env profile's identity. Measured on
     * 2026-09-08: an existing account came back as `local_dev_user` /
     * "Local Dev User", and because the write is an overwrite rather than a
     * merge, the previous values are simply gone — nothing logs them first.
     *
     * Rewriting `email` was the worst of the three: a row matched by USERNAME
     * would have had its address replaced with the configured one.
     *
     * An existing row is now left alone apart from backfilling `emailVerified`,
     * which is what the bypass actually needs to produce a usable session. The
     * env profile still fully describes a user this function CREATES.
     */
    user = await prisma.appUser.update({
      where: { id: user.id },
      data: { emailVerified: new Date() },
    });
  }

  await ensureSharedAccountProfile({
    userId: user.id,
    /*
     * The second clobber site: this upserts `UserProfile.displayName` from
     * whatever is passed. Passing the row's OWN name keeps a real account's
     * profile intact, and still seeds a freshly created dev user — `create`
     * above already set `displayName` from the same env profile.
     */
    displayName: user.displayName,
  });

  await prisma.managerXPProfile.upsert({
    where: { managerId: user.id },
    create: {
      managerId: user.id,
      totalXP: 0,
      currentTier: getTierFromXP(0),
      xpToNextTier: getXPRemainingToNextTier(0),
    },
    update: {},
  });

  return user;
}

const providers: NextAuthOptions["providers"] = [
  CredentialsProvider({
    id: "credentials",
    name: "Password",
    credentials: {
      login: { label: "Email, username, or phone", type: "text" },
      password: { label: "Password", type: "password" },
    },
    async authorize(credentials) {
      try {
        const rawLogin = credentials?.login;
        const rawPassword = credentials?.password;

        if (!rawLogin || !rawPassword) {
          return null;
        }

        const login = rawLogin.trim();
        const password = rawPassword;

        const user = await resolveUnifiedAuthIdentity(login);

        if (!user) {
          return null;
        }

        if (!user.passwordHash) {
          const isSleeperOnlyAccount =
            typeof user.email === "string" &&
            user.email.endsWith("@sleeper.allfantasy.ai");

          if (isSleeperOnlyAccount) {
            throw new Error("SLEEPER_ONLY_ACCOUNT");
          }

          throw new Error("PASSWORD_NOT_SET");
        }

        // ⚠ PER-ACCOUNT GUESS BUDGET. The only limit here used to be per IP and
        // in-process, so an attacker rotating addresses could grind one account's
        // password indefinitely. Keyed on the resolved user, so email / username /
        // phone spellings of one account share it; spent BEFORE the compare so a
        // parallel burst cannot all get a guess in. Answers exactly like a wrong
        // password — it must not confirm the account exists.
        // Shared with the current-password checks on the settings routes
        // (lib/auth/passwordGuessBudget), so a guess costs the same anywhere.
        if (!(await spendPasswordGuess(user.id))) {
          return null;
        }

        const isValidPassword = await bcrypt.compare(password, user.passwordHash);

        if (!isValidPassword) {
          return null;
        }
        await clearPasswordGuesses(user.id);

        // A suspended or banned account (lib/moderation/accountSuspension). Checked only after
        // the password matched, so it tells nothing to someone who does not have it.
        if (await activeAccountRestriction(user.id)) {
          throw new Error(ACCOUNT_SUSPENDED_ERROR);
        }

        return {
          id: user.id,
          email: user.email,
          name: user.displayName || user.username || user.email,
          username: user.username,
          image: user.avatarUrl,
        };
      } catch (err: unknown) {
        throw err;
      }
    },
  }),
  /*
   * Sign in with a text code (no password). The code was sent by
   * /api/auth/phone/login/start; this checks it with Twilio Verify. Only a VERIFIED
   * phone number is a way in — see lib/auth/phoneCodeSignIn.ts.
   */
  CredentialsProvider({
    id: "phone-code",
    name: "Text code",
    credentials: {
      phone: { label: "Phone number", type: "tel" },
      code: { label: "Code", type: "text" },
    },
    async authorize(credentials) {
      const { authorizePhoneCode } = await import("@/lib/auth/phoneCodeSignIn");
      return authorizePhoneCode(credentials?.phone, credentials?.code);
    },
  }),
  /*
   * The no-account support checkout's two one-time ways in (lib/monetization/supportGuestAccount):
   * `claim` — the thank-you page, holding the Checkout Session id, for an account that checkout
   * just MADE; `link` — the emailed sign-in button. Each token is single-use and stored hashed.
   */
  CredentialsProvider({
    id: "support-link",
    name: "Support sign-in link",
    credentials: {
      kind: { label: "Kind", type: "text" },
      token: { label: "Token", type: "text" },
    },
    async authorize(credentials) {
      const { authorizeSupportToken } = await import("@/lib/monetization/supportGuestAccount");
      return authorizeSupportToken(credentials?.kind, credentials?.token);
    },
  }),
  /*
   * Sign in with Apple from the iOS app's native sheet (lib/auth/appleNativeSignIn). The web
   * Apple button cannot work inside the app's WebView; this verifies Apple's signed identity
   * token (our bundle id, this page's nonce) and links exactly as the web Apple callback does.
   */
  CredentialsProvider({
    id: "apple-native",
    name: "Sign in with Apple (app)",
    credentials: {
      identityToken: { label: "Identity token", type: "text" },
      nonce: { label: "Nonce", type: "text" },
      name: { label: "Name", type: "text" },
    },
    async authorize(credentials) {
      const { authorizeAppleNative } = await import("@/lib/auth/appleNativeSignIn");
      return authorizeAppleNative(credentials as Record<string, unknown> | undefined);
    },
  }),
  /*
   * Sign in with Google from the iOS app (lib/auth/googleNativeSignIn). Google refuses OAuth in
   * the app's WebView, so the app runs Google's page in the system sign-in sheet and hands back
   * Google's signed ID token. This verifies it (our iOS client id, this page's nonce, a verified
   * email) and links exactly as the web Google callback does, so an account made with Google on
   * the website is the same account in the app. Refuses everything while GOOGLE_IOS_CLIENT_ID is
   * unset.
   */
  CredentialsProvider({
    id: "google-native",
    name: "Sign in with Google (app)",
    credentials: {
      idToken: { label: "ID token", type: "text" },
      nonce: { label: "Nonce", type: "text" },
    },
    async authorize(credentials) {
      const { authorizeGoogleNative } = await import("@/lib/auth/googleNativeSignIn");
      return authorizeGoogleNative(credentials as Record<string, unknown> | undefined);
    },
  }),
  /*
   * Sign in with a passkey — Face ID, Touch ID, a fingerprint, Windows Hello. `response` is the
   * browser's signed answer to a challenge from /api/auth/passkey/signin/options; it is checked
   * against the public key saved when the person added the passkey (lib/auth/passkeys.ts).
   */
  CredentialsProvider({
    id: "passkey",
    name: "Passkey",
    credentials: {
      response: { label: "Passkey response", type: "text" },
    },
    async authorize(credentials, req) {
      const { authorizePasskey } = await import("@/lib/auth/passkeys");
      const headers = (req?.headers ?? {}) as Record<string, string | undefined>;
      // Used only outside production (passkeyConfig): a dev box's own origin.
      const origin = headers.origin ?? (headers.host ? `http://${headers.host}` : null);
      return authorizePasskey(credentials?.response, origin);
    },
  }),
  /*
   * 🛑 THERE IS NO SLEEPER SIGN-IN, AND THERE MUST NOT BE ONE BY USERNAME.
   *
   * A `sleeper` credentials provider lived here: it took a Sleeper USERNAME and nothing
   * else, looked it up on Sleeper's public API and signed the caller in as (or created)
   * `sleeper_<id>`. A Sleeper username is public, so that was a sign-in with no secret —
   * anyone could become the account bound to anyone's handle. No page on main called it,
   * but NextAuth serves every registered provider at
   * /api/auth/callback/<id> whether or not a button links to it, and production listed
   * it at /api/auth/providers. Zero `sleeper_%` accounts existed when it was removed
   * (production app_users, read 2026-09-26).
   *
   * Sleeper has no OAuth. Linking a Sleeper account to an EXISTING login is a separate,
   * lower-stakes operation (see the import discover route); it is never a way in.
   */
];

if (isDevAuthBypassEnabled()) {
  providers.unshift(
    CredentialsProvider({
      id: "dev-bypass",
      name: "Local Dev Access",
      credentials: {},
      async authorize() {
        const user = await ensureDevAuthUser();
        return {
          id: user.id,
          email: user.email,
          name: user.displayName || user.username || user.email,
          // Must be returned for the jwt callback to stamp `token.username` (it reads
          // `user.username` off this object). Without it the username gate in middleware.ts
          // sees a null username and redirects every dev-bypass session to /choose-username,
          // making the bypass unable to reach any gated page. Mirrors the `credentials`
          // provider, which has always returned this field.
          username: user.username,
          image: user.avatarUrl,
        };
      },
    })
  );
}

const googleClientId = process.env.GOOGLE_CLIENT_ID;
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
const appleClientId = process.env.APPLE_CLIENT_ID;
// lib/auth/appleSignInEnv: the .p8 signing key (preferred) or a pasted JWT.
// ⚠ Ready, not just filled in: NextAuth reads every provider's secret on every request, so registering
// Apple with a key we cannot read used to stop everybody signing in, not only people using Apple.
const appleConfigured = isAppleSignInReady();
if (!appleConfigured && hasAppleSignInCredentials()) console.error(APPLE_KEY_UNREADABLE);
const useSecureAuthCookies = authCookiesAreSecure();

if (googleClientId && googleClientSecret) {
  providers.push(
    GoogleProvider({
      clientId: googleClientId,
      clientSecret: googleClientSecret,
      // Callback URL is always `${NEXTAUTH_URL}/api/auth/callback/google` — must match
      // "Authorized redirect URIs" in Google Cloud Console (same origin as NEXTAUTH_URL).
    })
  );
}

if (appleClientId && appleConfigured) {
  providers.push(
    AppleProvider({
      clientId: appleClientId,
      // ⚠ Keep `state`, which is not in NextAuth's Apple default: it ties Apple's answer to the browser that
      // asked. Its cookie is in appleFormPostCookies, or it would not survive Apple's cross-site POST.
      checks: ["pkce", "state"],
      // A getter, not a value: NextAuth re-reads provider options per request,
      // so a long-running process re-signs before Apple's 6-month cap
      // (lib/auth/appleClientSecret). The callback URL to register with Apple
      // is `${NEXTAUTH_URL}/api/auth/callback/apple`.
      get clientSecret() {
        return resolveAppleClientSecret();
      },
    })
  );
}

const spotifyClientId = process.env.SPOTIFY_CLIENT_ID;
const spotifyClientSecret = process.env.SPOTIFY_CLIENT_SECRET;

if (spotifyClientId && spotifyClientSecret) {
  providers.push(
    SpotifyProvider({
      clientId: spotifyClientId,
      clientSecret: spotifyClientSecret,
      allowDangerousEmailAccountLinking: true,
      // next-auth's default is `scope=user-read-email` alone, which is NOT enough for its
      // own userinfo step: that calls GET /v1/me, which requires `user-read-private` and
      // answers 403 without it — the token exchange succeeds and the callback then fails
      // with OAuthCallbackError. Requesting the shared list fixes sign-in and, because the
      // access token is persisted on AuthAccount, hands /api/spotify/token a token that
      // already carries playback scope — so signing in with Spotify connects the music
      // widget in the same step instead of requiring a second authorization.
      authorization: {
        url: "https://accounts.spotify.com/authorize",
        params: { scope: SPOTIFY_SCOPES },
      },
    })
  );
}

const facebookClientId = process.env.FACEBOOK_CLIENT_ID;
const facebookClientSecret = process.env.FACEBOOK_CLIENT_SECRET;

if (facebookClientId && facebookClientSecret) {
  providers.push(
    FacebookProvider({
      clientId: facebookClientId,
      clientSecret: facebookClientSecret,
      // Callback URL: https://www.allfantasy.ai/api/auth/callback/facebook
      // Must be registered as a Valid OAuth Redirect URI in the Meta app dashboard.
      authorization: {
        url: "https://www.facebook.com/v17.0/dialog/oauth",
        params: {
          scope: "email,public_profile",
          // NOTE: auth_type=rerequest was removed. It triggered Facebook's GDPR
          // delegated-consent flow (flow=gdp, source=gdp_delegated) which issues an
          // authorization code WITHOUT the email scope even when the user has a
          // verified email and grants the permission on the consent screen. The
          // standard OAuth dialog (no auth_type override) correctly includes the
          // email scope in the returned access token.
        },
      },
      // openid-client's client.userinfo() does NOT forward `params` as URL query
      // parameters to the Facebook Graph API — Graph falls back to id,name only.
      // Use a direct fetch so ?fields= is explicitly included in the request.
      userinfo: {
        url: "https://graph.facebook.com/me",
        params: { fields: "id,name,email,picture" },
        async request({ tokens }: { tokens: { access_token?: string } }) {
          // Do NOT use URLSearchParams — it encodes commas as %2C.
          // Facebook Graph API treats "id%2Cname%2Cemail%2Cpicture" as a
          // single unknown field name and returns only the default {id, name};
          // email is never present in the response regardless of token scope.
          const graphUrl =
            `https://graph.facebook.com/me?fields=id,name,email,picture` +
            `&access_token=${encodeURIComponent(tokens.access_token ?? "")}`;
          const res = await fetch(graphUrl);
          const data = (await res.json()) as Record<string, unknown>;
          // Facebook Graph API can return HTTP 200 with an error body
          // (e.g. OAuthException code 190/466 — token was invalidated).
          // A plain `!res.ok` check misses this; inspect the body too.
          const fbError = (data as {
            error?: { message?: string; code?: number; error_subcode?: number }
          }).error;
          if (!res.ok || fbError) {
            const msg = fbError
              ? `Facebook Graph API OAuthException ${fbError.code ?? "?"}/${fbError.error_subcode ?? "?"}`
              : `Facebook Graph API HTTP ${res.status}`;
            console.error("[facebook-userinfo] error:", msg);
            throw new Error(msg);
          }
          console.log("[facebook-userinfo]", {
            hasId: !!data.id,
            hasEmail: !!data.email,
            hasPicture: !!data.picture,
            // responseKeys lets us see exactly which fields Facebook returned
            // so we can distinguish "email absent" vs "email present but falsy"
            responseKeys: Object.keys(data),
          });
          return data;
        },
      },
      // Safe profile mapper — picture is absent if user denied the permission.
      profile(profile: {
        id: string;
        name?: string;
        email?: string;
        picture?: { data?: { url?: string } };
      }) {
        return {
          id: profile.id,
          name: profile.name ?? null,
          email: profile.email ?? null,
          image: profile.picture?.data?.url ?? null,
        };
      },
    })
  );
}

// This app already has a separate Discord OAuth flow for account/bot integration
// (lib/discord/constants.ts, /api/auth/discord/callback, /api/discord/bot-callback)
// with its own registered redirect URIs. Deliberately NOT reusing that client id
// here — NextAuth login needs its own explicit DISCORD_CLIENT_ID/SECRET, and
// https://www.allfantasy.ai/api/auth/callback/discord (+ the localhost equivalent)
// must be added as an ADDITIONAL redirect URI on whichever Discord app is used for
// login, so the two flows never collide.
const discordClientId = process.env.DISCORD_CLIENT_ID;
const discordClientSecret = process.env.DISCORD_CLIENT_SECRET;

if (discordClientId && discordClientSecret) {
  providers.push(
    DiscordProvider({
      clientId: discordClientId,
      clientSecret: discordClientSecret,
      issuer: "https://discord.com",
      // Default authorization scope is already "identify+email".
    })
  );
}

/** NextAuth reads `NEXTAUTH_URL` from the environment for OAuth redirects (set in Vercel to your canonical origin). */
export const authOptions: NextAuthOptions = {
  secret: getAuthSecret(),
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60,
  },
  pages: {
    signIn: "/login",
    error: "/auth/error",
  },
  // Apple returns users with a cross-site POST; without these two cookies
  // re-declared SameSite=None every Apple sign-in fails on a missing PKCE
  // verifier. Only set when Apple is configured, so nothing changes until then.
  ...(appleConfigured ? { cookies: appleFormPostCookies(useSecureAuthCookies) } : {}),
  logger: {
    error(code, metadata) {
      const inner = (metadata as { error?: Error } | null | undefined)?.error
      console.error(
        `[nextauth-error] ${code}`,
        inner ? `${inner.name}: ${inner.message}` : JSON.stringify(metadata)
      )
    },
    warn(code) {
      console.warn(`[nextauth-warn] ${code}`)
    },
    debug() {/* suppress in prod */},
  },
  providers,
  callbacks: {
    async signIn({ user, account, profile }) {
      if (!account) {
        return true;
      }

      // Connect in Settings: link it to the account that asked, and go back there. Ahead of everything
      // below, which looks an account up by email and signs it in.
      if (account.provider === "google" || account.provider === "apple") {
        const backToSettings = await finishLinkIfAsked({
          provider: account.provider,
          providerAccountId: account.providerAccountId,
          email: resolveOAuthEmailFromCallback(user, profile),
          emailVerified: resolveOAuthEmailVerifiedFromCallback(account.provider, profile),
        });
        if (backToSettings) return backToSettings;
      }

      if (account.provider === "google" || account.provider === "apple" || account.provider === "spotify" || account.provider === "facebook" || account.provider === "discord") {
        const runSocialLink = async (): Promise<true | string> => {
          const oauthEmail = resolveOAuthEmailFromCallback(user, profile);
          if (oauthEmail) {
            user.email = oauthEmail;
          }

          // Facebook may not return an email if the user hasn't granted permission
          // or has no confirmed email on their account. Fail early with a clear error.
          if (account.provider === "facebook" && !oauthEmail) {
            throw new Error("FACEBOOK_EMAIL_MISSING");
          }

          // Discord accounts normally carry a verified email, but guard the same way
          // in case a user somehow reaches this callback without one.
          if (account.provider === "discord" && !oauthEmail) {
            throw new Error("DISCORD_EMAIL_MISSING");
          }

          const provider: "google" | "apple" | "spotify" | "facebook" | "discord" =
            account.provider === "google"
              ? "google"
              : account.provider === "apple"
                ? "apple"
                : account.provider === "facebook"
                  ? "facebook"
                  : account.provider === "discord"
                    ? "discord"
                    : "spotify";
          const linkedUser = await linkSocialAccountToAppUser({
            provider,
            providerAccountId: account.providerAccountId,
            type: account.type,
            email: oauthEmail ?? user.email,
            emailVerified: resolveOAuthEmailVerifiedFromCallback(provider, profile),
            name: user.name,
            image: user.image,
            refreshToken: account.refresh_token,
            accessToken: account.access_token,
            expiresAt: account.expires_at,
            tokenType: account.token_type,
            scope: account.scope,
            idToken: account.id_token,
            sessionState:
              typeof account.session_state === "string" ? account.session_state : null,
          });

          // Every social provider comes through here, so this one check refuses a suspended or
          // banned account on all of them (lib/moderation/accountSuspension).
          if (await activeAccountRestriction(linkedUser.id)) {
            return ACCOUNT_SUSPENDED_ERROR_URL;
          }

          (user as { id?: string }).id = linkedUser.id;
          user.email = linkedUser.email;
          user.name = linkedUser.displayName || linkedUser.username || linkedUser.email;
          user.image = linkedUser.avatarUrl;
          // Propagate DB username so the JWT callback can stamp token.username
          // (without this, token.username is always null for OAuth users)
          ;(user as { username?: string | null }).username = linkedUser.username ?? null

          return true;
        };

        if (account.provider === "google") {
          console.log("[google-signin] profile email:", profile?.email);
          try {
            return await runSocialLink();
          } catch (err) {
            console.error("[google-signin] FATAL:", err);
            const errMsg = err instanceof Error ? err.message : "";
            // P0-1 BETA-GATE: a new OAuth account was refused for lack of valid closed-beta
            // admission. Send the user back to signup with an honest reason (no token here).
            if (errMsg.startsWith("BETA_INVITE_")) {
              return `/signup?beta=1&betaError=${encodeURIComponent(errMsg.slice("BETA_INVITE_".length))}`;
            }
            if (errMsg === "SOCIAL_EMAIL_UNVERIFIED") {
              return "/auth/error?error=SOCIAL_EMAIL_UNVERIFIED";
            }
            console.error(
              `[social-link] SOCIAL_ACCOUNT_LINK_FAILED provider=google message=${errMsg || String(err)}`
            );
            return "/auth/error?error=SOCIAL_ACCOUNT_LINK_FAILED";
          }
        }

        if (account.provider === "facebook") {
          const _fbp = profile as Record<string, unknown> | null | undefined;
          console.log("[facebook-signin]", {
            provider: "facebook",
            hasId: !!_fbp?.id,
            hasEmail: !!_fbp?.email,
            hasPicture: !!_fbp?.picture,
            // grantedScope is what Facebook placed in the token response;
            // if email scope is absent here the token cannot access the email field
            grantedScope: account.scope ?? null,
          });
          try {
            return await runSocialLink();
          } catch (err) {
            console.error("[facebook-signin] FATAL:", err);
            const errMsg = err instanceof Error ? err.message : "";
            if (errMsg === "FACEBOOK_EMAIL_MISSING") {
              return "/auth/error?error=FACEBOOK_EMAIL_MISSING";
            }
            if (errMsg === "SOCIAL_EMAIL_UNVERIFIED") {
              return "/auth/error?error=SOCIAL_EMAIL_UNVERIFIED";
            }
            console.error(
              `[social-link] SOCIAL_ACCOUNT_LINK_FAILED provider=facebook message=${errMsg || String(err)}`
            );
            return "/auth/error?error=SOCIAL_ACCOUNT_LINK_FAILED";
          }
        }

        if (account.provider === "discord") {
          try {
            return await runSocialLink();
          } catch (err) {
            console.error("[discord-signin] FATAL:", err);
            const errMsg = err instanceof Error ? err.message : "";
            if (errMsg === "DISCORD_EMAIL_MISSING") {
              return "/auth/error?error=DISCORD_EMAIL_MISSING";
            }
            if (errMsg === "SOCIAL_EMAIL_UNVERIFIED") {
              return "/auth/error?error=SOCIAL_EMAIL_UNVERIFIED";
            }
            console.error(
              `[social-link] SOCIAL_ACCOUNT_LINK_FAILED provider=discord message=${errMsg || String(err)}`
            );
            return "/auth/error?error=SOCIAL_ACCOUNT_LINK_FAILED";
          }
        }

        try {
          return await runSocialLink();
        } catch (error) {
          console.error(`[auth] social account linking error provider=${account.provider}:`, error);
          // linkSocialAccountToAppUser() already refuses to create a NEW AppUser
          // without an email (SOCIAL_PROVIDER_EMAIL_MISSING) — this only maps that
          // to a clearer message. It does NOT add a new early guard: Apple only
          // returns email on a user's FIRST authorization, so a blanket "no email
          // -> reject" check here (before the existing-account lookup) would break
          // legitimate repeat Apple sign-ins for already-linked accounts.
          const errMsg = error instanceof Error ? error.message : "";
          // P0-1 BETA-GATE (Apple/Spotify/other): new-account admission refused.
          if (errMsg.startsWith("BETA_INVITE_")) {
            return `/signup?beta=1&betaError=${encodeURIComponent(errMsg.slice("BETA_INVITE_".length))}`;
          }
          if (errMsg === "SOCIAL_PROVIDER_EMAIL_MISSING") {
            return "/auth/error?error=SOCIAL_PROVIDER_EMAIL_MISSING";
          }
          if (errMsg === "SOCIAL_EMAIL_UNVERIFIED") {
            return "/auth/error?error=SOCIAL_EMAIL_UNVERIFIED";
          }
          console.error(
            `[social-link] SOCIAL_ACCOUNT_LINK_FAILED provider=${account.provider} message=${errMsg || String(error)}`
          );
          return "/auth/error?error=SOCIAL_ACCOUNT_LINK_FAILED";
        }
      }

      return true;
    },
    async jwt({ token, user, trigger, session: updatePayload }) {
      /*
       * 🛑 A SIGNED-OUT SESSION STAYS SIGNED OUT, WHATEVER THE DEVICE KEPT (lib/auth/sessionRevocation).
       * Sign-out records this session's `sid` as revoked; a cookie that comes back afterwards — the
       * iOS app restored one after sign-out + close + reopen — is refused here. It THROWS on purpose,
       * and OUTSIDE the try below: next-auth's session route clears the session cookie on any throw
       * from this callback, and getServerSession returns null. Returning the token instead would
       * leave the cookie in place. Skipped at sign-in (`user` set), where the token is brand new.
       */
      if (!user && (await isSessionRevoked(token))) {
        throw new SessionRevokedError();
      }
      try {
        // Handle useSession().update({ username }) from the choose-username flow.
        // This re-stamps the cookie so the middleware gate sees the new username
        // immediately — no sign-out/sign-in cycle required.
        //
        // 🛑 THE UPDATE PAYLOAD IS ATTACKER-CONTROLLED AND IS DELIBERATELY IGNORED.
        //
        // `updatePayload` is whatever the browser passed to useSession().update(),
        // posted straight to next-auth's own session endpoint. It is a *request body*,
        // not a credential. This branch used to trust `payload.username` verbatim, and
        // because `token.username` flows to `session.user.username` (the session
        // callback below) and `hasAllFantasyTestAccess` reads exactly that field
        // (lib/auth/admin.ts), ANY signed-in user could call
        // `update({ username: "<an all-access handle>" })` and receive full site admin:
        // /admin (lib/adminAuth.ts), token-spend bypass (lib/tokens/TokenSpendService.ts)
        // and entitlement bypass (lib/subscription/entitlement-middleware.ts). No row was
        // ever written, so the unique index on app_users.username never came into it.
        //
        // This is the SECOND time this shape has shipped — see the comment in
        // lib/auth/admin.ts about `user.name`. That fix reasoned that `username` was safe
        // because it is "the app-owned unique" column. The update trigger is precisely the
        // path on which it is not app-owned. So: only the DATABASE may name this user.
        // The username the client wants was already persisted by the route that owns that
        // write (/api/auth/complete-profile); re-reading it here is what makes the cookie
        // catch up, and it is the only thing that needs to happen.
        if (trigger === "update") {
          if (token.id) {
            /*
             * `undefined` means the READ FAILED and we know nothing — keep whatever the
             * cookie already carried. `null` (no row) or a row with a null username is an
             * authoritative answer and does overwrite. Collapsing those two into one value
             * would let a transient database blip blank a valid username and bounce the
             * user into /choose-username mid-session.
             */
            const fresh = await prisma.appUser
              .findUnique({
                where: { id: token.id as string },
                select: { username: true },
              })
              .catch(() => undefined)
            if (fresh !== undefined) token.username = fresh?.username ?? null
          }
          await withholdUnprovenPrivilegedEmail(token)
          // From the database, never from `updatePayload` — see applyAccountGeoLock.
          await applyAccountGeoLock(token)
          return token
        }

        if (user) {
          token.id = user.id;
          token.email = user.email;
          token.name = user.name;
          token.username = (user as { username?: string | null }).username ?? null;
          token.picture = user.image;
          // This login's own id — what sign-out revokes, so only THIS device is signed out.
          token.sid = newSessionId();
        } else if (!token.sid) {
          // A session from before sids existed gets one; it sticks once next-auth re-writes the cookie.
          token.sid = newSessionId();
        }

        await withholdUnprovenPrivilegedEmail(token)

        // Sign-in included: a Washington sign-in over a normal connection is
        // exactly the observation that locks the account (lib/geo/accountGeoLock).
        await applyAccountGeoLock(token)

        return token;
      } catch (err) {
        // Never let an exception here propagate — NextAuth catches any jwt callback
        // throw and re-raises it as OAuthCallbackError, breaking OAuth sign-in.
        console.error("[auth] jwt callback error:", err)
        return token
      }
    },
    async session({ session, token }) {
      if (session.user) {
        // `null` is a decision (withholdUnprovenPrivilegedEmail), not a gap to back-fill.
        session.user.email =
          typeof token.email === "string" ? token.email : token.email === null ? null : session.user.email;
        session.user.name =
          typeof token.name === "string" ? token.name : session.user.name;
        session.user.username =
          typeof token.username === "string" ? token.username : null;
        session.user.image =
          typeof token.picture === "string" ? token.picture : session.user.image;

        const userId = typeof token.id === "string" ? token.id : undefined;
        if (userId) {
          session.user.id = userId;
        }

        /*
         * 🛑 THE SPOTIFY LOOKUP USED TO LIVE HERE, AND IT WAS A QUERY ON EVERY AUTHENTICATED
         * REQUEST IN THE PRODUCT.
         *
         * `session.user.spotifyAccount` was a boolean, so it had to be computed EAGERLY — two
         * prisma reads (`authAccount.findFirst`, then `userProfile.findUnique` when that missed)
         * every time this callback ran. For the overwhelming majority, who have no Spotify, both
         * ran. There are ~2,259 `getServerSession` call sites across ~1,017 API routes, and
         * `/core?league=` alone resolves the session TWICE per render — `generateMetadata` and the
         * page — so up to four queries per page view.
         *
         * Its only consumer in the entire repo was `hooks/useMusicWidget.ts`, which already
         * fetches `/api/music/favorites` on mount. The flag rides along with that response now, so
         * the widget learns the same fact with NO additional request and every other request in
         * the product stops paying for it.
         *
         * ⚠ NOT MOVED INTO THE JWT, DELIBERATELY. The token would carry a stale answer until it
         * refreshed — a manager who connects Spotify would keep being told they had not — and the
         * jwt callback above carries a documented privilege-escalation history that a change for a
         * music widget has no business touching.
         */
      }

      return session;
    },
    /**
     * After OAuth (e.g. Google), always land on /core so users are not dropped
     * back on `/login` when `url` resolves incorrectly for the deployment.
     * (NEXTAUTH_URL must match the site origin for OAuth callbacks.)
     *
     * Was `/dashboard` — /core is now the signed-in home. Scoped narrowly here:
     * canonicalizeProductRoute()'s own DASHBOARD fallback (unrelated legacy paths
     * — /api, /app, /web, /af-legacy, external URLs) is untouched on purpose.
     */
    async redirect({ url, baseUrl }) {
      const base = baseUrl.replace(/\/$/, "");
      if (!url) {
        return `${base}/core`;
      }

      // Extract pathname + query from full URLs (handles www vs non-www mismatches).
      let pathAndQuery = "/";
      try {
        const parsed = new URL(url, base);
        pathAndQuery = parsed.pathname + parsed.search;
      } catch {
        pathAndQuery = url.startsWith("/") ? url : `/${url}`;
      }

      pathAndQuery = canonicalizeProductRoute(pathAndQuery);

      // After OAuth, NextAuth may resolve `callbackUrl` to `/login` or `/`; send users into the app.
      const pathname = pathAndQuery.split("?")[0] || "/";
      if (isPostOAuthRedirectPreservedPath(pathname)) {
        return `${base}${pathAndQuery}`;
      }
      if (pathname === "/login" || pathname === "/") {
        return `${base}/core`;
      }

      return `${base}${pathAndQuery}`;
    },
  },
  events: {
    /*
     * Sign-out ends the session on the SERVER too, not only in the cookie jar (see the jwt
     * callback and lib/auth/sessionRevocation). next-auth hands us the decoded session token.
     * Best-effort: a Redis blip must never stop someone signing out.
     */
    async signOut(message) {
      try {
        const token = (message as { token?: Record<string, unknown> | null }).token ?? null;
        await revokeSessionForSignOut(token);
        // The iPhone that held this login stops receiving its notifications. Imported lazily:
        // the push sender pulls in web-push, which nothing else in auth needs.
        const sid = typeof token?.sid === "string" ? token.sid : null;
        if (sid) {
          const { removeIosDevicesForSession } = await import("@/lib/push-notifications/push-service");
          await removeIosDevicesForSession(sid);
        }
      } catch (error) {
        console.error("[auth] signOut revocation failed (cookie still cleared):", error);
      }
    },
    async signIn({ user }) {
      if (!user?.id) return;

      try {
        await ensureSharedAccountProfile({
          userId: user.id,
          displayName: user.name ?? null,
        });
      } catch (error) {
        console.error("[auth] signIn event error:", error);
      }

      // AF_GATE0 §3.5 — universal guest→account trial migration. Runs on EVERY
      // sign-in path (OAuth/social AND credentials), so a visitor who did the
      // no-login Sleeper import and then signs up with Google (not just email +
      // password) keeps 100% of their imported leagues/history. Idempotent and
      // best-effort — an absent guest cookie is the common no-op; never blocks login.
      // `next/headers` is imported dynamically so this module never pulls it into
      // any non-request server context that might import `authOptions`.
      try {
        const { cookies } = await import("next/headers");
        const guestToken = (await cookies()).get(GUEST_SESSION_COOKIE_NAME)?.value;
        if (guestToken) {
          await claimGuestTrialForUser(user.id, guestToken);
        }
      } catch (claimErr) {
        console.warn("[auth] guest trial claim (signIn event) failed (non-blocking):", claimErr);
      }

      // Capture a "login" IdentitySignal. Two consumers:
      //  1. DuplicateManagerRiskService — correlating shared IP/device across accounts.
      //  2. The admin Command Center login metrics, which previously counted
      //     AuthSession.createdAt — a column that does not exist, so every login
      //     card silently rendered 0. IdentitySignal is the real event source.
      // Only "league_join" was ever recorded before this, so no login was captured
      // anywhere in the real auth flow.
      // Deliberately its OWN try/catch: sharing the block above would mean a guest
      // -claim throw silently skips login capture entirely. IP/UA are HMAC-hashed by
      // the recorder — raw values are never stored. Best-effort; never blocks sign-in.
      try {
        const { headers } = await import("next/headers");
        const h = await headers();
        const { recordIdentitySignal } = await import("@/lib/identity/IdentitySignalRecorder");
        await recordIdentitySignal({
          userId: user.id,
          ip: (await import("@/lib/http/clientIp")).clientIpFromHeaders(h),
          userAgent: h.get("user-agent"),
          context: "login",
        });
      } catch (signalErr) {
        console.warn("[auth] identity signal capture (signIn event) failed (non-blocking):", signalErr);
      }

      // Join the anonymous pre-auth campaign journey to this account. The attribution
      // cookies are set server-side in middleware and are SameSite=Lax specifically so
      // they survive the OAuth provider's cross-site redirect back to us — this is the
      // one moment where the anonymous journey and the real user id are both in hand.
      // Its own try/catch, matching the blocks above: a failure here must not skip
      // anything else, and must never block sign-in.
      try {
        const { cookies } = await import("next/headers");
        const cookieStore = await cookies();
        const { linkAttributionToUser } = await import("@/lib/analytics/linkAttributionToUser");
        await linkAttributionToUser({
          userId: user.id,
          getCookie: (name) => cookieStore.get(name)?.value,
        });
      } catch (attributionErr) {
        console.warn("[auth] attribution link (signIn event) failed (non-blocking):", attributionErr);
      }
    },
  },
};
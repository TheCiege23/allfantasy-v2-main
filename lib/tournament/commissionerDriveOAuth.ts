import 'server-only'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { decrypt, encrypt } from '@/lib/league-auth-crypto'

export const commissionerDriveScope = 'https://www.googleapis.com/auth/drive.file'
export const commissionerDriveCookie = 'af_tournament_drive'
export const commissionerDriveCallback = '/api/tournament-google-drive/callback'
export const commissionerDriveCookiePath = '/api/tournament-google-drive'
const stateLifetime = 600_000

const connectState = z.object({
  userId: z.string().min(1), tournamentId: z.string().min(1).max(200),
  state: z.string().regex(/^[\w-]{43}$/), verifier: z.string().regex(/^[\w-]{43}$/), expiresAt: z.number().int(),
})
const tokens = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional(), scope: z.string().optional() })
const encryptedToken = z.object({ userId: z.string(), tournamentId: z.string(), token: z.string().min(1) })

export function commissionerDriveConfig() {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, NEXTAUTH_URL: site, LEAGUE_AUTH_ENCRYPTION_KEY: storageKey } = process.env
  if (process.env.TOURNAMENT_SHEETS_OWNER_DRIVE_ENABLED !== '1' || !clientId || !clientSecret || !site || !storageKey) return null
  return { clientId, clientSecret, redirectUri: new URL(commissionerDriveCallback, site).href }
}
type Config = NonNullable<ReturnType<typeof commissionerDriveConfig>>

export function commissionerDriveStart(config: Config, userId: string, tournamentId: string, now = Date.now()) {
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const stateCookie = encrypt(JSON.stringify({ userId, tournamentId, state, verifier, expiresAt: now + stateLifetime }))
  const query = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirectUri, response_type: 'code',
    scope: commissionerDriveScope, access_type: 'offline', prompt: 'consent select_account',
    state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  })
  return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + query, stateCookie, maxAge: stateLifetime / 1000 }
}

export function readCommissionerDriveState(cookie: string | undefined, state: string | null, userId: string, now = Date.now()) {
  if (!cookie || !state || !/^[\w-]{43}$/.test(state)) return null
  try {
    const saved = connectState.parse(JSON.parse(decrypt(cookie)))
    if (saved.userId !== userId || saved.expiresAt <= now ||
      !timingSafeEqual(Buffer.from(saved.state), Buffer.from(state))) return null
    return saved
  } catch {
    return null
  }
}

export function encryptCommissionerDriveToken(userId: string, tournamentId: string, token: string) {
  return encrypt(JSON.stringify({ userId, tournamentId, token }))
}

export function decryptCommissionerDriveToken(userId: string, tournamentId: string, value: string) {
  const state = encryptedToken.parse(JSON.parse(decrypt(value)))
  if (state.userId !== userId || state.tournamentId !== tournamentId) throw new Error('Google authorization does not belong to this tournament.')
  return state.token
}

export class CommissionerDriveConsentExpired extends Error {}

async function googleToken(config: Config, fields: Record<string, string>, signal: AbortSignal) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...fields }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
  })
  const raw: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    if (z.object({ error: z.literal('invalid_grant') }).safeParse(raw).success) throw new CommissionerDriveConsentExpired()
    throw new Error('Google Drive authorization is temporarily unavailable.')
  }
  const result = tokens.parse(raw)
  if (result.scope && (!result.scope.split(' ').includes(commissionerDriveScope) ||
    result.scope.split(' ').some(scope => scope.startsWith('https://www.googleapis.com/auth/drive') && scope !== commissionerDriveScope))) {
    throw new Error('Google Drive did not grant file-only authorization.')
  }
  return result
}

export async function completeCommissionerDriveConsent(config: Config, code: string, verifier: string) {
  const deadline = AbortSignal.timeout(18_000)
  const token = await googleToken(config, { code, code_verifier: verifier, redirect_uri: config.redirectUri, grant_type: 'authorization_code' }, deadline)
  if (!token.refresh_token || !token.scope?.split(' ').includes(commissionerDriveScope)) {
    throw new Error('Google Drive did not grant ongoing file access.')
  }
  const response = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)', {
    headers: { Authorization: 'Bearer ' + token.access_token },
    signal: AbortSignal.any([deadline, AbortSignal.timeout(8_000)]),
  })
  if (!response.ok) throw new Error('Google Drive account could not be confirmed.')
  const { user } = z.object({ user: z.object({ permissionId: z.string().min(1) }) }).parse(await response.json())
  return { refreshToken: token.refresh_token, permissionId: user.permissionId }
}

export async function refreshCommissionerDriveAccess(config: Config, token: string, signal: AbortSignal) {
  return googleToken(config, { refresh_token: token, grant_type: 'refresh_token' }, signal)
}

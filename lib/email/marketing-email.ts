import "server-only"

import crypto from "crypto"
import { MARKETING_REPLY_TO, renderMarketingEmail } from "@/lib/email/marketingLayout"
import { getBaseUrl } from "@/lib/get-base-url"
import { getResendClient } from "@/lib/resend-client"

function secret(): string {
  const value =
    process.env.EMAIL_UNSUBSCRIBE_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    ""
  if (!value) {
    throw new Error("Missing EMAIL_UNSUBSCRIBE_SECRET, ADMIN_SESSION_SECRET, AUTH_SECRET, or NEXTAUTH_SECRET")
  }
  return value
}
function base64url(value: string): string {
  return Buffer.from(value).toString("base64url")
}

function unbase64url(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8")
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url")
}

export function createEmailUnsubscribeToken(email: string): string {
  const normalized = email.trim().toLowerCase()
  const payload = base64url(JSON.stringify({ email: normalized, purpose: "marketing_unsubscribe", v: 1 }))
  return `${payload}.${sign(payload)}`
}

export function verifyEmailUnsubscribeToken(token: string): { email: string } | null {
  const [payload, signature] = token.split(".")
  if (!payload || !signature) return null
  const expected = sign(payload)
  try {
    const a = Buffer.from(signature)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
    const decoded = JSON.parse(unbase64url(payload)) as { email?: unknown; purpose?: unknown }
    if (decoded.purpose !== "marketing_unsubscribe" || typeof decoded.email !== "string") return null
    return { email: decoded.email.trim().toLowerCase() }
  } catch {
    return null
  }
}

export async function sendMarketingEmail(params: {
  to: string
  subject: string
  bodyText: string
  /** ISO instant to deliver at (Resend scheduling); omitted = send now. */
  scheduledAt?: string
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  try {
    const { client, fromEmail } = getResendClient()
    const unsubscribeUrl = `${getBaseUrl()}/api/email/unsubscribe?token=${encodeURIComponent(
      createEmailUnsubscribeToken(params.to)
    )}`
    const { html, text } = renderMarketingEmail({ bodyText: params.bodyText, unsubscribeUrl })

    const result = await client.emails.send({
      from: fromEmail,
      to: params.to,
      replyTo: MARKETING_REPLY_TO,
      subject: params.subject,
      html,
      text,
      // Gmail and Yahoo show their own one-click unsubscribe button from these (RFC 8058).
      headers: {
        "List-Unsubscribe": `<${unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      ...(params.scheduledAt ? { scheduledAt: params.scheduledAt } : {}),
    })
    if ("error" in result && result.error) {
      return { ok: false, error: result.error.message || "Email provider error" }
    }
    const id = "data" in result && result.data && "id" in result.data ? String(result.data.id) : undefined
    return { ok: true, id }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Unknown email error" }
  }
}

import { randomInt } from "node:crypto"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { sha256Hex, makeToken } from "@/lib/tokens"
import { getClientIp } from "@/lib/rate-limit"
import { consumeSharedRateLimit } from "@/lib/security/sharedRateLimit"
import { logPasswordResetAudit } from "@/lib/auth/password-reset-audit"
import { getResendFromEmail } from "@/lib/resend-client"
import { getServedOrigin } from "@/lib/http/served-origin"
import { safeInternalPathOr } from "@/lib/auth/auth-intent-resolver"
import { normalizePhoneE164 } from "@/lib/phone/e164"

export const runtime = "nodejs"

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

/*
 * 🛑 THIS SHIPPED PASSWORD-RESET EMAILS POINTING AT https://0.0.0.0:8080.
 *
 * The production branch guarded against exactly two bad hostnames — "localhost"
 * and "*.vercel.app" — and `0.0.0.0` is neither, so it sailed through and was
 * returned as the app base. Every reset link in production carried it. The guard
 * was written for the hosts that were wrong at the time and could not know about
 * a bind address, which is the case for an allowlist stated as a denylist.
 *
 * getServedOrigin answers the question the whole function was asking, once, in
 * one place — see lib/http/served-origin.ts.
 */
function resolvePasswordResetAppBase(req: Request): string {
  return getServedOrigin(req)
}

export async function POST(req: Request) {
  try {
  const ip = getClientIp(req)
  // Both budgets are shared across replicas and deploys (work order §7.1); the SMS one is billed to us.
  const rl = await consumeSharedRateLimit(`pw-reset:${ip}`, 5, 600)
  if (!rl.success) {
    void logPasswordResetAudit({
      outcome: "rate_limited",
      type: "email",
      ip,
      detail: { limiter: "pw-reset" },
    })
    return NextResponse.json({ ok: true }, { status: 200 })
  }

  const body = await req.json().catch(() => ({}))
  const type = String(body?.type || "email").toLowerCase()
  const returnTo = typeof body?.returnTo === "string" ? body.returnTo : null
  const email = String(body?.email || "").toLowerCase().trim()
  const phone = normalizePhoneE164(String(body?.phone || ""))

  if (type === "sms") {
    if (!/^\+\d{10,15}$/.test(phone)) {
      void logPasswordResetAudit({
        outcome: "invalid_sms_phone",
        type: "sms",
        phone,
        ip,
      })
      return NextResponse.json({ ok: true }, { status: 200 })
    }

    /*
     * ⚠ PER NUMBER, NOT ONLY PER IP. The only limit was 5 per 10 minutes per IP, so rotating IPs
     * could text a verified user's phone with reset codes without end — a harassment and
     * SMS-pumping path billed to us. Answered exactly like every other refusal here.
     */
    const phoneRl = await consumeSharedRateLimit(`pw-reset-sms:${phone}`, 3, 3600)
    if (!phoneRl.success) {
      void logPasswordResetAudit({
        outcome: "rate_limited",
        type: "sms",
        phone,
        ip,
        detail: { limiter: "pw-reset-sms" },
      })
      return NextResponse.json({ ok: true }, { status: 200 })
    }

    let profile: { userId: string; phoneVerifiedAt: Date | null } | null = null
    let profileLookupError: unknown = null
    try {
      profile = await (prisma as any).userProfile.findUnique({
        where: { phone },
        select: { userId: true, phoneVerifiedAt: true },
      })
    } catch (error) {
      profileLookupError = error
    }

    if (profileLookupError) {
      console.error("[pw-reset] sms profile lookup failed:", profileLookupError)
      void logPasswordResetAudit({
        outcome: "sms_lookup_failed",
        type: "sms",
        phone,
        ip,
        detail: { error: profileLookupError instanceof Error ? profileLookupError.message : String(profileLookupError) },
      })
      return NextResponse.json({ ok: true }, { status: 200 })
    }

    if (!profile) {
      void logPasswordResetAudit({
        outcome: "sms_profile_not_found",
        type: "sms",
        phone,
        ip,
      })
      return NextResponse.json({ ok: true }, { status: 200 })
    }

    // ⚠ Only a VERIFIED number gets a reset code. A profile can hold a phone
    // that was typed in and never confirmed, and this path sends with raw
    // messages.create — no Verify fraud screening — so an unverified number is
    // both an SMS-pumping target and a code sent to someone who may not own the
    // account. Answered exactly like "no such phone"; email reset still works.
    if (!profile.phoneVerifiedAt) {
      void logPasswordResetAudit({
        outcome: "sms_phone_unverified",
        type: "sms",
        userId: profile.userId,
        phone,
        ip,
      })
      return NextResponse.json({ ok: true }, { status: 200 })
    }

    // US and Canada only (lib/phone/smsRegion): a number verified before that rule gets no text.
    // Answered like the others; email reset still works.
    const { isSmsAllowedNumber } = await import("@/lib/phone/smsRegion")
    if (!isSmsAllowedNumber(phone)) {
      void logPasswordResetAudit({ outcome: "sms_region_blocked", type: "sms", userId: profile.userId, phone, ip })
      return NextResponse.json({ ok: true }, { status: 200 })
    }

    const code = String(randomInt(100000, 1000000))
    const tokenHash = sha256Hex(code)
    const expiresAt = new Date(Date.now() + 1000 * 60 * 15)

    await (prisma as any).passwordResetToken.deleteMany({
      where: { userId: profile.userId },
    }).catch(() => {})

    try {
      await (prisma as any).passwordResetToken.create({
        data: { userId: profile.userId, tokenHash, expiresAt },
      })
    } catch (error) {
      console.error("[pw-reset] sms token write failed:", error)
      void logPasswordResetAudit({
        outcome: "sms_token_write_failed",
        type: "sms",
        userId: profile.userId,
        phone,
        ip,
        detail: { error: error instanceof Error ? error.message : String(error) },
      })
      return NextResponse.json({ ok: true }, { status: 200 })
    }

    if (!process.env.TWILIO_PHONE_NUMBER?.trim()) {
      void logPasswordResetAudit({
        outcome: "sms_provider_missing",
        type: "sms",
        userId: profile.userId,
        phone,
        ip,
      })
      return NextResponse.json({ ok: true }, { status: 200 })
    }

    /*
     * ⚠ THROUGH sendSms, LIKE EVERY OTHER TEXT. This route called `messages.create` itself, so
     * the reset text was the one raw SMS without the "Reply STOP to opt out." line the A2P
     * campaign promises, and a STOP reply (21610) went unrecorded. sendSms adds the line
     * (the body already names AllFantasy, so no prefix is added) and records an opt-out.
     * ⚠ The A2P campaign's sample 1 is this text — it now ends with the STOP line; update the
     * campaign sample to match.
     */
    const { sendSms } = await import("@/lib/twilio-client")
    const sent = await sendSms(phone, `Your AllFantasy password reset code is: ${code}. It expires in 15 minutes.`)
    if (!sent) {
      void logPasswordResetAudit({
        outcome: "sms_send_failed",
        type: "sms",
        userId: profile.userId,
        phone,
        ip,
      })
      return NextResponse.json({ ok: true }, { status: 200 })
    }
    void logPasswordResetAudit({
      outcome: "sms_sent",
      type: "sms",
      userId: profile.userId,
      phone,
      ip,
    })
    return NextResponse.json({ ok: true, method: "sms" }, { status: 200 })
  }

  if (!email) {
    void logPasswordResetAudit({
      outcome: "empty_email",
      type: "email",
      ip,
    })
    return NextResponse.json({ ok: true }, { status: 200 })
  }

  // Look up user in app_users (credentials-based auth — not Supabase Auth)
  let user: { id: string } | null = null
  let userLookupError: unknown = null
  try {
    user = await (prisma as any).appUser.findUnique({
      where: { email },
      select: { id: true },
    })
  } catch (error) {
    userLookupError = error
  }

  if (userLookupError) {
    // A real DB error (e.g. bad/rotated connection string) must NOT be
    // reported as "user not found" — that masks outages as missing accounts.
    console.error("[pw-reset] user lookup failed:", userLookupError)
    void logPasswordResetAudit({
      outcome: "email_lookup_failed",
      type: "email",
      email,
      ip,
      detail: { error: userLookupError instanceof Error ? userLookupError.message : String(userLookupError) },
    })
    return NextResponse.json({ ok: true }, { status: 200 })
  }

  if (!user) {
    // Don't reveal whether the email exists
    void logPasswordResetAudit({
      outcome: "email_user_not_found",
      type: "email",
      email,
      ip,
    })
    return NextResponse.json({ ok: true }, { status: 200 })
  }

  const rawToken = makeToken(32)
  const tokenHash = sha256Hex(rawToken)
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60) // 1 hour

  await (prisma as any).passwordResetToken.deleteMany({
    where: { userId: user.id },
  }).catch(() => {})

  let tokenRecord: { id: string }
  try {
    tokenRecord = await (prisma as any).passwordResetToken.create({
      data: { userId: user.id, tokenHash, expiresAt },
    })
  } catch (error) {
    console.error("[pw-reset] token write failed:", error)
    void logPasswordResetAudit({
      outcome: "email_token_write_failed",
      type: "email",
      userId: user.id,
      email,
      ip,
      detail: { error: error instanceof Error ? error.message : String(error) },
    })
    return NextResponse.json({ ok: true }, { status: 200 })
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim() || ""
  if (!resendApiKey) {
    console.error(
      "[password/reset/request] RESEND_API_KEY is not set — password reset emails will not be delivered. Add RESEND_API_KEY (and verify RESEND_FROM domain) in Vercel / .env.local.",
    )
    void logPasswordResetAudit({
      outcome: "email_provider_missing",
      type: "email",
      userId: user.id,
      email,
      ip,
      detail: { reason: "RESEND_API_KEY unset" },
    })
    return NextResponse.json({ ok: true }, { status: 200 })
  }

  let fromEmail = ""
  try {
    fromEmail = getResendFromEmail()
  } catch (error) {
    console.error("[password/reset/request] sender identity missing:", error)
    void logPasswordResetAudit({
      outcome: "email_provider_missing",
      type: "email",
      userId: user.id,
      email,
      ip,
      detail: {
        reason: error instanceof Error ? error.message : String(error),
      },
    })
    return NextResponse.json({ ok: true }, { status: 200 })
  }

  const appBase = resolvePasswordResetAppBase(req)

  const nextPath = safeInternalPathOr(returnTo, "/dashboard")
  const resetUrl = `${appBase}/reset-password?token=${encodeURIComponent(rawToken)}&returnTo=${encodeURIComponent(nextPath)}`
  const escapedResetUrl = escapeHtml(resetUrl)

  try {
    const { getResendClient } = await import("@/lib/resend-client")
    const { buildEmailIdempotencyKey } = await import("@/lib/email/idempotency")
    const { client } = getResendClient()
    const result = await client.emails.send(
      {
      from: fromEmail,
      to: email,
      subject: "Reset your AllFantasy password",
      html: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8">
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:20px}
  .container{max-width:520px;margin:0 auto;background:linear-gradient(135deg,#1e293b 0%,#0f172a 100%);border-radius:16px;padding:32px;border:1px solid #334155}
  .logo{font-size:24px;font-weight:700;background:linear-gradient(90deg,#22d3ee,#a855f7);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
  .btn{display:inline-block;padding:12px 24px;background:linear-gradient(135deg,#22d3ee,#a855f7);color:#fff;text-decoration:none;border-radius:8px;font-weight:600;margin:20px 0}
  .footer{color:#64748b;font-size:12px;margin-top:24px}
</style>
</head>
<body>
<div class="container">
  <div class="logo">AllFantasy.ai</div>
  <h2 style="margin:20px 0 8px;font-size:20px">Reset your password</h2>
  <p style="color:#94a3b8;margin:0 0 16px">Click the button below to set a new password. This link expires in 1 hour.</p>
  <a href="${escapedResetUrl}" class="btn">Reset Password</a>
  <p class="footer">If you didn't request a password reset, you can ignore this email. Your password will not change.</p>
  <p class="footer">© AllFantasy.ai</p>
</div>
</body>
</html>`,
      },
      { idempotencyKey: buildEmailIdempotencyKey("password-reset", user.id, tokenRecord.id) }
    )
    if ("error" in result && result.error) {
      throw new Error(result.error.message || "Resend send error")
    }
    void logPasswordResetAudit({
      outcome: "email_sent",
      type: "email",
      userId: user.id,
      email,
      ip,
      detail: { provider: "resend", fromEmail },
    })
  } catch (error) {
    console.error("[pw-reset] email send failed:", error)
    void logPasswordResetAudit({
      outcome: "email_send_failed",
      type: "email",
      userId: user.id,
      email,
      ip,
      detail: {
        provider: "resend",
        fromEmail,
        error: error instanceof Error ? error.message : String(error),
      },
    })
  }

  return NextResponse.json({ ok: true }, { status: 200 })
  } catch (err) {
    console.error("[password/reset/request] unexpected:", err)
    void logPasswordResetAudit({
      outcome: "unexpected_error",
      type: "email",
      ip: getClientIp(req),
      detail: { error: err instanceof Error ? err.message : String(err) },
    })
    return NextResponse.json({ ok: true }, { status: 200 })
  }
}


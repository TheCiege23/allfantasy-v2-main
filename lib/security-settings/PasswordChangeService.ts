/**
 * Client-side service for changing password when logged in.
 * Calls POST /api/user/password/change.
 */

interface PasswordChangeResult {
  ok: boolean
  error?: "WRONG_PASSWORD" | "WEAK_PASSWORD" | "BREACHED_PASSWORD" | "TOO_MANY_ATTEMPTS" | "NO_PASSWORD" | "MISSING_FIELDS" | string
  message?: string
  /**
   * The route's answer about every OTHER device. `false` means the password changed but their
   * sessions could not be ended, which the person must be told. Absent when the server didn't say.
   */
  otherSessionsSignedOut?: boolean
}

export async function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<PasswordChangeResult> {
  const res = await fetch("/api/user/password/change", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      // As typed — sign-in compares the exact bytes (see the change route).
      currentPassword,
      newPassword,
    }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    return {
      ok: false,
      error: data.error ?? "CHANGE_FAILED",
      message: data.message ?? "Failed to change password",
    }
  }
  return {
    ok: true,
    ...(typeof data.otherSessionsSignedOut === "boolean" ? { otherSessionsSignedOut: data.otherSessionsSignedOut } : {}),
  }
}

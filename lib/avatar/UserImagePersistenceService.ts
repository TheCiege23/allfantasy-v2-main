/**
 * Persist avatar URL or clear: PATCH /api/user/profile with avatarUrl.
 * Used after upload (set url) or when user removes image (set null).
 */

export async function setProfileAvatarUrl(url: string | null): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/user/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ avatarUrl: url }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, error: data?.error ?? "Failed to save" }
    return { ok: true }
  } catch {
    /*
     * A thrown fetch (offline, a dropped connection) used to escape as an unhandled rejection: both
     * callers set a "removing" flag before this call and cleared it after, so the buttons stayed
     * disabled until a reload and nothing said why. Same wording as the upload's transport failure.
     */
    return { ok: false, error: "Couldn't reach AllFantasy — check your connection and try again." }
  }
}

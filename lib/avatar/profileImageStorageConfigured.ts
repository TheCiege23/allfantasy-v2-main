import { getBlobReadWriteToken } from "@/lib/blob/readWriteToken"
import { r2PublicStorageConfigured } from "@/lib/storage/r2PublicStorage"

/**
 * Whether a public picture can be stored at all — the ONE gate every picture route uses
 * before calling `persistProfileImageBytes`.
 *
 * 🛑 WHY THIS EXISTS (2026-12-02). `persistProfileImageBytes` stores in Vercel Blob when a Blob
 * token is set and otherwise falls back to UploadThing — and Railway production has an
 * UploadThing token but no usable Blob token. The profile-picture route had been taught to
 * accept either, but the My Team picture, the commissioner's league logo and the Survivor
 * tribe logo each kept their own copy of the gate checking the Blob token ONLY. They answered
 * "Storage not configured" before ever reaching the fallback that would have worked, so a
 * manager could not change their team picture at all. Four copies of one rule drifted; one
 * shared rule cannot.
 *
 * It must match exactly what `persistProfileImageBytes` can use, so that function calls it too.
 * Not for the chat uploads: those go to private storage and have their own check.
 */
export function profileImageStorageConfigured(): boolean {
  // Cloudflare R2 first (owner's choice, 2026-12-02); Blob and UploadThing remain fallbacks.
  return Boolean(r2PublicStorageConfigured() || getBlobReadWriteToken() || process.env.UPLOADTHING_TOKEN?.trim())
}

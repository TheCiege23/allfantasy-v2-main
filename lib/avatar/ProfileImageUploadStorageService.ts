import { randomUUID } from "crypto"
import { put } from "@vercel/blob"
import { UTApi, UTFile } from "uploadthing/server"
import { getBlobReadWriteToken } from "@/lib/blob/readWriteToken"
import { putPublicR2Object, r2PublicStorageConfigured } from "@/lib/storage/r2PublicStorage"
import { profileImageStorageConfigured } from "./profileImageStorageConfigured"
import {
  ALLOWED_PROFILE_IMAGE_TYPES,
  MAX_PROFILE_IMAGE_BYTES,
  PROFILE_IMAGE_BAD_TYPE_MESSAGE,
  PROFILE_IMAGE_TOO_LARGE_MESSAGE,
  isAllowedProfileImageType,
  type AllowedProfileImageType,
} from "./profileImageLimits"

/*
 * Re-exported so every existing server importer keeps working unchanged while the browser
 * imports the same values from `./profileImageLimits`. This module pulls in `@vercel/blob`
 * and node's `crypto` and must never reach a client bundle, which is the whole reason the
 * constants moved out.
 */
export { ALLOWED_PROFILE_IMAGE_TYPES, MAX_PROFILE_IMAGE_BYTES, isAllowedProfileImageType }

const MIME_EXTENSION_MAP: Record<AllowedProfileImageType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
}

type AllowedMimeType = AllowedProfileImageType

export function parseAvatarDataUrl(
  dataUrl: string
): { mimeType: AllowedMimeType; bytes: Uint8Array; extension: string } | null {
  const trimmed = dataUrl.trim()
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(trimmed)
  if (!match) return null

  const mimeType = match[1]
  if (!isAllowedProfileImageType(mimeType)) return null

  try {
    const bytes = new Uint8Array(Buffer.from(match[2], "base64"))
    if (!bytes.length || bytes.byteLength > MAX_PROFILE_IMAGE_BYTES) return null
    return {
      mimeType,
      bytes,
      extension: MIME_EXTENSION_MAP[mimeType],
    }
  } catch {
    return null
  }
}

export async function persistProfileImageBytes(params: {
  bytes: Uint8Array
  mimeType: string
  originalFilename?: string | null
  /** Blob key folder; defaults to the avatar folder. Survivor tribe logos use their own. */
  keyPrefix?: string
}): Promise<{ url: string }> {
  if (params.bytes.byteLength > MAX_PROFILE_IMAGE_BYTES) {
    throw new Error(PROFILE_IMAGE_TOO_LARGE_MESSAGE)
  }
  if (!isAllowedProfileImageType(params.mimeType)) {
    throw new Error(PROFILE_IMAGE_BAD_TYPE_MESSAGE)
  }

  const blobToken = getBlobReadWriteToken()
  const uploadThingToken = process.env.UPLOADTHING_TOKEN?.trim()
  if (!profileImageStorageConfigured()) {
    throw new Error("Storage not configured")
  }

  const fileFromName = params.originalFilename?.split(".").pop()?.toLowerCase() ?? ""
  const canonical = MIME_EXTENSION_MAP[params.mimeType]
  const ext = ["jpg", "jpeg", "png", "gif", "webp"].includes(fileFromName)
    ? fileFromName
    : canonical
  const filename = `${randomUUID()}.${ext}`
  const key = `${(params.keyPrefix ?? "avatars").replace(/^\/+|\/+$/g, "") || "avatars"}/${filename}`

  const body = Buffer.from(params.bytes)

  // Cloudflare R2 is the store (owner's choice, 2026-12-02). Blob and UploadThing below stay as fallbacks while
  // the R2 variables are being set, so uploads keep working throughout the switch.
  if (r2PublicStorageConfigured()) {
    return { url: await putPublicR2Object({ key, body, contentType: params.mimeType }) }
  }

  if (blobToken) {
    const blob = await put(key, body, {
      access: "public",
      contentType: params.mimeType,
      token: blobToken,
    })
    return { url: blob.url }
  }

  // Railway production has an UploadThing token but no Blob write token. Use its
  // existing public file store for avatars instead of refusing every upload.
  const uploader = new UTApi({ token: uploadThingToken })
  const uploaded = await uploader.uploadFiles(
    new UTFile([body], filename, { type: params.mimeType }),
    { contentDisposition: "inline" },
  )
  if (uploaded.error || !uploaded.data?.url) {
    throw new Error(uploaded.error?.message ?? "Picture upload failed")
  }
  return { url: uploaded.data.url }
}

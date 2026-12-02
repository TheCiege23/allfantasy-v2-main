import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

/**
 * Cloudflare R2: the public picture store (owner's choice, 2026-12-02). Avatars, team pictures, league logos,
 * Survivor tribe logos and partner logos go here first when it is configured; Vercel Blob and UploadThing stay as
 * fallbacks so nothing breaks while the variables are being set.
 *
 * Five variables, all required (a half-configured store is treated as absent, never as an error at upload time):
 *   R2_ACCOUNT_ID         the Cloudflare account id (the endpoint is https://<id>.r2.cloudflarestorage.com)
 *   R2_ACCESS_KEY_ID      an R2 API token's access key id (Object Read & Write, scoped to the bucket)
 *   R2_SECRET_ACCESS_KEY  that token's secret
 *   R2_BUCKET             the bucket name
 *   R2_PUBLIC_BASE_URL    the bucket's public URL: its r2.dev address or a custom domain, https only
 *
 * The secret never appears in a log or an error: only variable NAMES are reported.
 */
export type R2PublicConfig = {
  accountId: string
  accessKeyId: string
  secretAccessKey: string
  bucket: string
  publicBaseUrl: string
}

const VARS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_BASE_URL'] as const

export function r2PublicConfig(env: Record<string, string | undefined> = process.env): R2PublicConfig | null {
  const v = (name: (typeof VARS)[number]) => env[name]?.trim() || ''
  const accountId = v('R2_ACCOUNT_ID')
  const accessKeyId = v('R2_ACCESS_KEY_ID')
  const secretAccessKey = v('R2_SECRET_ACCESS_KEY')
  const bucket = v('R2_BUCKET')
  const base = v('R2_PUBLIC_BASE_URL')
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !base) return null
  let publicBaseUrl: URL
  try {
    publicBaseUrl = new URL(base)
  } catch {
    return null
  }
  if (publicBaseUrl.protocol !== 'https:') return null
  return { accountId, accessKeyId, secretAccessKey, bucket, publicBaseUrl: publicBaseUrl.toString().replace(/\/+$/, '') }
}

/** The names of the R2 variables that are missing. Names only, never values, so it is safe to log. */
export function missingR2Vars(env: Record<string, string | undefined> = process.env): string[] {
  return VARS.filter((name) => !env[name]?.trim())
}

export function r2PublicStorageConfigured(): boolean {
  return r2PublicConfig() !== null
}

/** The public URL an object stored under `key` is served from. */
export function r2PublicUrl(config: R2PublicConfig, key: string): string {
  return `${config.publicBaseUrl}/${key.split('/').map(encodeURIComponent).join('/')}`
}

/**
 * Stores one public object and returns its public URL. Keys are random (a UUID per upload), so the object is
 * cached for a year: a new picture is a new key, never an overwrite.
 */
export async function putPublicR2Object(params: { key: string; body: Buffer; contentType: string }): Promise<string> {
  const config = r2PublicConfig()
  if (!config) throw new Error('Storage not configured')
  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  })
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: params.key,
        Body: params.body,
        ContentType: params.contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    )
  } finally {
    s3.destroy()
  }
  return r2PublicUrl(config, params.key)
}

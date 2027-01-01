import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { BlobNotFoundError, get, head, put } from '@vercel/blob'

type PrivateS3Config = { endpoint: string; region: string; bucketName: string; accessKeyId: string; secretAccessKey: string; urlStyle?: string }

/** The setting itself is unusable. Carries a fixed message only: the setting holds a credential. */
class PrivateStorageConfigError extends Error {
  override name = 'PrivateStorageConfigError'
}

function s3Config(): PrivateS3Config | null {
  const raw = process.env.CHAT_PRIVATE_S3_CONFIG
  if (!raw) return null
  let config: PrivateS3Config
  let protocol: string
  try {
    config = JSON.parse(raw) as PrivateS3Config
    protocol = config.endpoint ? new URL(config.endpoint).protocol : ''
  } catch {
    // Not rethrown: a JSON.parse error quotes the start of the text it could not read.
    throw new PrivateStorageConfigError('Private storage configuration is not readable')
  }
  if (!config.endpoint || !config.region || !config.bucketName || !config.accessKeyId || !config.secretAccessKey) throw new PrivateStorageConfigError('Private storage configuration is incomplete')
  if (protocol !== 'https:') throw new PrivateStorageConfigError('Private storage requires HTTPS')
  return config
}

export type PrivateStorageFailureReason =
  | 'key_refused' // the store does not accept our key: it was reset, deleted, or lost its permission
  | 'bucket_missing'
  | 'wrong_address' // right store, wrong region or endpoint for this bucket
  | 'bad_setting'
  | 'unreachable'
  | 'store_error'
  | 'unknown'

/**
 * A CLOSED LIST, BECAUSE THE STORE'S OWN WORDS ARE NOT SAFE TO LOG. An S3 refusal can carry the
 * access key id, the bucket and the object's path (which holds a user id), so only a code found
 * here is ever printed; anything else prints as `other`.
 */
const FAILURE_CODES = new Map<string, PrivateStorageFailureReason>([
  ['InvalidAccessKeyId', 'key_refused'],
  ['SignatureDoesNotMatch', 'key_refused'],
  ['AccessDenied', 'key_refused'],
  ['ExpiredToken', 'key_refused'],
  ['InvalidToken', 'key_refused'],
  ['RequestTimeTooSkewed', 'key_refused'],
  ['NoSuchBucket', 'bucket_missing'],
  ['PermanentRedirect', 'wrong_address'],
  ['AuthorizationHeaderMalformed', 'wrong_address'],
  ['PrivateStorageConfigError', 'bad_setting'],
  ['ENOTFOUND', 'unreachable'],
  ['EAI_AGAIN', 'unreachable'],
  ['ECONNREFUSED', 'unreachable'],
  ['ECONNRESET', 'unreachable'],
  ['ETIMEDOUT', 'unreachable'],
  ['TimeoutError', 'unreachable'],
  ['SlowDown', 'store_error'],
  ['InternalError', 'store_error'],
  ['ServiceUnavailable', 'store_error'],
])

/** Why the store failed us, in words that are safe to log. Never includes the error's own message. */
export function privateStorageFailure(error: unknown): { reason: PrivateStorageFailureReason; code: string; status: number | null } {
  const e = (error && typeof error === 'object' ? error : {}) as { name?: unknown; code?: unknown; Code?: unknown; $metadata?: { httpStatusCode?: unknown } }
  const status = typeof e.$metadata?.httpStatusCode === 'number' ? e.$metadata.httpStatusCode : null
  for (const code of [e.name, e.Code, e.code]) {
    const reason = typeof code === 'string' ? FAILURE_CODES.get(code) : undefined
    if (reason) return { reason, code: code as string, status }
  }
  if (status === 401 || status === 403) return { reason: 'key_refused', code: 'other', status }
  if (status !== null && status >= 500) return { reason: 'store_error', code: 'other', status }
  return { reason: 'unknown', code: 'other', status }
}

/**
 * One line per failed read or write. Before 2026-12-31 every caller swallowed the error, so the
 * store turned away every saved picture for at least a month and nothing in the logs said why.
 */
function logFailure(action: 'read' | 'write', key: string, error: unknown): void {
  const { reason, code, status } = privateStorageFailure(error)
  // Which feature, as one of three fixed words. The key itself holds a user or league id.
  const area = key.startsWith('chimmy-screenshots/') ? 'chimmy' : key.startsWith('chat/') ? 'chat' : 'other'
  console.error(`[private-files] ${action} failed area=${area} reason=${reason} code=${code} status=${status ?? 'none'}`)
}

function client(config: PrivateS3Config) {
  return new S3Client({
    endpoint: config.endpoint, region: config.region,
    forcePathStyle: config.urlStyle === 'path',
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  })
}

export function privateChatStorageConfigured(): boolean {
  return Boolean(process.env.CHAT_PRIVATE_S3_CONFIG || process.env.CHAT_PRIVATE_BLOB_READ_WRITE_TOKEN)
}

/** Which backend `putPrivateChatFile` would write to. Names a KIND, never a value, so it is safe to report. */
export function privateChatStorageKind(): 's3' | 'blob' | 'none' {
  if (process.env.CHAT_PRIVATE_S3_CONFIG) return 's3'
  if (process.env.CHAT_PRIVATE_BLOB_READ_WRITE_TOKEN) return 'blob'
  return 'none'
}

export async function putPrivateChatFile(key: string, file: Blob, contentType: string): Promise<string> {
  try {
    return await writePrivateFile(key, file, contentType)
  } catch (error) {
    logFailure('write', key, error)
    throw error
  }
}

async function writePrivateFile(key: string, file: Blob, contentType: string): Promise<string> {
  const config = s3Config()
  if (config) {
    const s3 = client(config)
    try {
      await s3.send(new PutObjectCommand({ Bucket: config.bucketName, Key: key, Body: Buffer.from(await file.arrayBuffer()), ContentType: contentType, CacheControl: 'private, no-store' }))
      return key
    } finally { s3.destroy() }
  }
  const token = process.env.CHAT_PRIVATE_BLOB_READ_WRITE_TOKEN
  if (!token) throw new PrivateStorageConfigError('Private storage unavailable')
  const blob = await put(key, file, { access: 'private', contentType, token })
  return blob.pathname
}

/** `null` means the store says there is no such file. A refusal or an outage throws, and is logged. */
export async function getPrivateChatFile(key: string): Promise<{ stream: ReadableStream; contentType: string } | null> {
  try {
    return await readPrivateFile(key)
  } catch (error) {
    logFailure('read', key, error)
    throw error
  }
}

async function readPrivateFile(key: string): Promise<{ stream: ReadableStream; contentType: string } | null> {
  const config = s3Config()
  if (config) {
    // Keep the SDK client alive until the streamed response has been consumed.
    const s3 = client(config)
    try {
      const object = await s3.send(new GetObjectCommand({ Bucket: config.bucketName, Key: key }))
      if (!object.Body) { s3.destroy(); return null }
      const reader = object.Body.transformToWebStream().getReader()
      const stream = new ReadableStream({
        async pull(controller) {
          try {
            const result = await reader.read()
            if (result.done) { controller.close(); s3.destroy() }
            else controller.enqueue(result.value)
          } catch (error) { logFailure('read', key, error); controller.error(error); s3.destroy() }
        },
        async cancel() { try { await reader.cancel() } finally { s3.destroy() } },
      })
      return { stream, contentType: object.ContentType || 'application/octet-stream' }
    } catch (error) {
      s3.destroy()
      if ((error as { name?: string }).name === 'NoSuchKey') return null
      throw error
    }
  }
  const token = process.env.CHAT_PRIVATE_BLOB_READ_WRITE_TOKEN
  if (!token) throw new PrivateStorageConfigError('Private storage unavailable')
  const blob = await get(key, { access: 'private', token, useCache: false })
  return blob?.statusCode === 200 ? { stream: blob.stream, contentType: blob.blob.contentType } : null
}

/**
 * Does a private chat object exist at `key`? Metadata only — nothing is downloaded.
 *
 * Used by the public-photo migration (`lib/chat-core/publicPhotoMigration.ts`) twice: to reuse a
 * copy an earlier run already wrote, and — the one that matters — to PROVE a private copy exists
 * before the public original is deleted. So "not found" must be a positive answer from the store
 * (`false`), and anything else (auth, network, a misconfigured bucket) must THROW rather than read
 * as either answer: a check that cannot tell "absent" from "could not look" would delete an
 * original whose copy was never verified.
 */
export async function privateChatFileExists(key: string): Promise<boolean> {
  const config = s3Config()
  if (config) {
    const s3 = client(config)
    try {
      await s3.send(new HeadObjectCommand({ Bucket: config.bucketName, Key: key }))
      return true
    } catch (error) {
      const e = error as { name?: string; $metadata?: { httpStatusCode?: number } }
      if (e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) return false
      throw error
    } finally { s3.destroy() }
  }
  const token = process.env.CHAT_PRIVATE_BLOB_READ_WRITE_TOKEN
  if (!token) throw new PrivateStorageConfigError('Private storage unavailable')
  try {
    await head(key, { token })
    return true
  } catch (error) {
    if (error instanceof BlobNotFoundError) return false
    throw error
  }
}

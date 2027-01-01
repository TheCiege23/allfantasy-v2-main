// @vitest-environment node
/**
 * When the private picture store fails us, the log says why, and says nothing else.
 *
 * Until 2026-12-31 every caller swallowed the error, so the store refused every saved picture for
 * at least a month without a word in the logs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const send = vi.hoisted(() => vi.fn())
vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: class { send = send; destroy = vi.fn() },
  PutObjectCommand: class { constructor(public input: unknown) {} },
  GetObjectCommand: class { constructor(public input: unknown) {} },
  HeadObjectCommand: class { constructor(public input: unknown) {} },
}))
vi.mock('@vercel/blob', () => ({ get: vi.fn(), put: vi.fn(), head: vi.fn(), BlobNotFoundError: class extends Error {} }))

import { getPrivateChatFile, privateStorageFailure, putPrivateChatFile } from '@/lib/chat-core/privateStorage'

const KEY = 'chimmy-screenshots/user-12345/0f0f.png'
const CONFIG = { endpoint: 'https://storage.example.test', bucketName: 'bucket-name', region: 'auto', accessKeyId: 'tid_visible_id', secretAccessKey: 'tsec_secret' }
const PRIVATE = ['user-12345', '0f0f', 'league-9', 'bucket-name', 'storage.example.test', 'tid_visible_id', 'tsec_secret']

let error: ReturnType<typeof vi.spyOn>
const lines = () => error.mock.calls.map((c) => c.map(String).join(' '))

beforeEach(() => {
  send.mockReset()
  error = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('CHAT_PRIVATE_S3_CONFIG', JSON.stringify(CONFIG))
})
afterEach(() => {
  vi.unstubAllEnvs()
  error.mockRestore()
})

/** Shaped like the SDK's own error: the message and extra fields name the key, the bucket and the path. */
const refusal = (name: string, status: number) =>
  Object.assign(new Error(`The key tid_visible_id may not read bucket-name/${KEY}`), {
    name, Code: name, AWSAccessKeyId: 'tid_visible_id', Key: KEY, BucketName: 'bucket-name', $metadata: { httpStatusCode: status },
  })

describe('the log line', () => {
  it('names a refused key on a read, and the error still reaches the caller', async () => {
    send.mockRejectedValue(refusal('InvalidAccessKeyId', 403))
    await expect(getPrivateChatFile(KEY)).rejects.toThrow()
    expect(lines()).toEqual(['[private-files] read failed area=chimmy reason=key_refused code=InvalidAccessKeyId status=403'])
  })

  it('names it on a write too, which is how a new picture would fail', async () => {
    send.mockRejectedValue(refusal('SignatureDoesNotMatch', 403))
    await expect(putPrivateChatFile('chat/league-9/image/0f0f.png', new Blob(['x']), 'image/png')).rejects.toThrow()
    expect(lines()).toEqual(['[private-files] write failed area=chat reason=key_refused code=SignatureDoesNotMatch status=403'])
  })

  it('never prints a key, a credential, a path, a bucket or an id, even for an error it does not know', async () => {
    for (const e of [refusal('AccessDenied', 403), refusal(`Odd ${KEY} tsec_secret`, 418), new TypeError(`bad ${KEY}`), 'tsec_secret', null]) {
      send.mockRejectedValueOnce(e)
      await getPrivateChatFile(KEY).catch(() => {})
    }
    expect(lines()).toHaveLength(5)
    for (const line of lines()) for (const word of PRIVATE) expect(line).not.toContain(word)
  })

  it('does not quote a setting it cannot read', async () => {
    vi.stubEnv('CHAT_PRIVATE_S3_CONFIG', 'tsec_secret is not JSON')
    const thrown = await getPrivateChatFile(KEY).catch((e: Error) => e)
    expect(String(thrown)).not.toContain('tsec_secret')
    expect(lines()).toEqual(['[private-files] read failed area=chimmy reason=bad_setting code=PrivateStorageConfigError status=none'])
  })

  it('stays silent when the store simply has no such file', async () => {
    send.mockRejectedValue({ name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } })
    expect(await getPrivateChatFile(KEY)).toBeNull()
    expect(lines()).toEqual([])
  })

  it('reports a picture that breaks off halfway', async () => {
    const body = new ReadableStream({ pull() { throw Object.assign(new Error('gone'), { code: 'ECONNRESET' }) } })
    send.mockResolvedValue({ ContentType: 'image/png', Body: { transformToWebStream: () => body } })
    const file = await getPrivateChatFile(KEY)
    await expect(new Response(file!.stream).text()).rejects.toThrow()
    expect(lines()).toEqual(['[private-files] read failed area=chimmy reason=unreachable code=ECONNRESET status=none'])
  })
})

it.each([
  [{ name: 'NoSuchBucket', $metadata: { httpStatusCode: 404 } }, 'bucket_missing'],
  [{ name: 'PermanentRedirect', $metadata: { httpStatusCode: 301 } }, 'wrong_address'],
  [{ name: 'Error', code: 'ENOTFOUND' }, 'unreachable'],
  [{ name: 'Unheard', $metadata: { httpStatusCode: 403 } }, 'key_refused'],
  [{ name: 'Unheard', $metadata: { httpStatusCode: 502 } }, 'store_error'],
  [{ name: 'Unheard' }, 'unknown'],
])('sorts %o as %s', (e, reason) => {
  expect(privateStorageFailure(e).reason).toBe(reason)
})

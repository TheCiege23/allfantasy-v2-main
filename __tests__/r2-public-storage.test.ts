/**
 * Cloudflare R2 as the public picture store (owner's choice, 2026-12-02): it is used first when all five variables
 * are set, a half-set store counts as absent (Blob / UploadThing carry on), and only variable names are reported.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const s3 = vi.hoisted(() => ({ send: vi.fn(), destroy: vi.fn(), configs: [] as unknown[] }))
vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: class {
    constructor(config: unknown) { s3.configs.push(config) }
    send = s3.send
    destroy = s3.destroy
  },
  PutObjectCommand: class { constructor(public input: Record<string, unknown>) {} },
}))
const uploadThing = vi.hoisted(() => ({ uploadFiles: vi.fn() }))
vi.mock('uploadthing/server', () => ({
  UTApi: class { uploadFiles = uploadThing.uploadFiles },
  UTFile: class { constructor(_p: unknown[], _n: string, _o: unknown) {} },
}))

import { missingR2Vars, r2PublicConfig } from '@/lib/storage/r2PublicStorage'
import { persistProfileImageBytes } from '@/lib/avatar/ProfileImageUploadStorageService'
import { profileImageStorageConfigured } from '@/lib/avatar/profileImageStorageConfigured'

const R2 = {
  R2_ACCOUNT_ID: 'acct123',
  R2_ACCESS_KEY_ID: 'AKIDEXAMPLE',
  R2_SECRET_ACCESS_KEY: 'not-a-real-secret',
  R2_BUCKET: 'af-pictures',
  R2_PUBLIC_BASE_URL: 'https://pub-abc.r2.dev/',
}
const KEYS = [...Object.keys(R2), 'BLOB_READ_WRITE_TOKEN', 'BLOB1_READ_WRITE_TOKEN', 'UPLOADTHING_TOKEN']
const saved: Record<string, string | undefined> = {}
for (const k of KEYS) saved[k] = process.env[k]
afterEach(() => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
  s3.send.mockReset(); s3.configs.length = 0; uploadThing.uploadFiles.mockReset()
})
const clear = () => { for (const k of KEYS) delete process.env[k] }

describe('R2 public storage', () => {
  it('needs all five variables and an https public URL; a half-set store is absent', () => {
    expect(r2PublicConfig(R2)?.publicBaseUrl).toBe('https://pub-abc.r2.dev')
    expect(r2PublicConfig({ ...R2, R2_BUCKET: '' })).toBeNull()
    expect(r2PublicConfig({ ...R2, R2_PUBLIC_BASE_URL: 'http://pub-abc.r2.dev' })).toBeNull()
    expect(missingR2Vars({ R2_ACCOUNT_ID: 'x' })).toEqual(['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_BASE_URL'])
  })

  it('stores a picture in R2 first, at the account endpoint, and returns its public URL', async () => {
    clear(); Object.assign(process.env, R2, { UPLOADTHING_TOKEN: 'ut' })
    s3.send.mockResolvedValue({})
    expect(profileImageStorageConfigured()).toBe(true)
    const { url } = await persistProfileImageBytes({ bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png', keyPrefix: 'league-logos' })
    expect(url).toMatch(/^https:\/\/pub-abc\.r2\.dev\/league-logos\/[0-9a-f-]+\.png$/)
    expect(s3.configs[0]).toMatchObject({ region: 'auto', endpoint: 'https://acct123.r2.cloudflarestorage.com' })
    const cmd = s3.send.mock.calls[0]![0] as { input: Record<string, unknown> }
    expect(cmd.input).toMatchObject({ Bucket: 'af-pictures', ContentType: 'image/png' })
    expect(uploadThing.uploadFiles).not.toHaveBeenCalled()
  })

  it('[control] without R2 the existing UploadThing fallback still works', async () => {
    clear(); process.env.UPLOADTHING_TOKEN = 'ut'
    uploadThing.uploadFiles.mockResolvedValue({ data: { url: 'https://ufs.sh/f/a.png' }, error: null })
    const { url } = await persistProfileImageBytes({ bytes: new Uint8Array([1]), mimeType: 'image/png' })
    expect(url).toBe('https://ufs.sh/f/a.png')
    expect(s3.send).not.toHaveBeenCalled()
  })

  it('never puts the secret in an error', async () => {
    clear(); Object.assign(process.env, R2)
    s3.send.mockRejectedValue(new Error('AccessDenied'))
    const err = await persistProfileImageBytes({ bytes: new Uint8Array([1]), mimeType: 'image/png' }).catch((e: Error) => e)
    expect(String((err as Error).message)).not.toContain(R2.R2_SECRET_ACCESS_KEY)
  })
})

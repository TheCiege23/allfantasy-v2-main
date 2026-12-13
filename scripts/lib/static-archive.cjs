/**
 * static-archive.cjs — keep every recent build's `/_next/static` files servable after a deploy.
 *
 * 🛑 THE CRASH THIS EXISTS FOR (2026-12-12). A reader closes the app, a deploy lands, they reopen
 * it: the page they come back to is still running the OLD build's JavaScript, and the first lazy
 * screen it loads asks for an old hashed chunk. The new container never had that file, so it
 * 404s and the reader lands on the error panel. Railway HTTP logs: 2026-12-12 19:45:15, six
 * `/_next/static` 404s including the `/core` page chunk, ~18 minutes after deploy `ad08419`, on a
 * week with ~50 production deploys.
 *
 * THE FIX: every build puts the last RETENTION_DAYS of older builds' static files back into its
 * own `.next/static`, so the new container serves old and new chunks side by side. Chunk names
 * carry a content hash, so an old file and a new file never share a name with different bytes.
 *
 * WHY NOT `assetPrefix` + A BUCKET, which the work order suggested: Railway buckets are private
 * only (no public URL; docs.railway.com/storage-buckets), so a browser cannot fetch from one, and
 * proxying every static request through a route would make every page slower. Restoring the
 * files into the image keeps static serving exactly as fast as today.
 *
 * WHERE THE ARCHIVE LIVES. A store is anything with readIndex/writeIndex/put/get/remove:
 *   - s3Store: a private bucket, when AF_STATIC_ARCHIVE_S3_CONFIG is set (same JSON shape as
 *     CHAT_PRIVATE_S3_CONFIG). Durable; the recommended setup.
 *   - dirStore: `.next/cache/af-static-archive`, which Railpack mounts as a build cache. Needs no
 *     setup, but a build cache can be evicted, and then old tabs break once more.
 *
 * Rules, each one tested:
 *   - A file is deleted from the archive only when no build has produced it for RETENTION_DAYS
 *     ("never delete files younger than 7 days" counts from the LAST build that shipped it).
 *   - Restoring never overwrites a file this build produced.
 *   - The build-id directory (`static/<BUILD_ID>/_buildManifest.js` …) is never archived: the
 *     build id is pinned, so those paths are the same every build and the new one must win.
 *   - Nothing here can fail a build. Any error is logged and the build ships as it would have.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const RETENTION_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000
const INDEX_VERSION = 1

/** Every file under `root`, as posix paths relative to it. */
function listFiles(root) {
  const out = []
  const stack = ['']
  while (stack.length) {
    const rel = stack.pop()
    let entries = []
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) stack.push(childRel)
      else if (e.isFile()) out.push(childRel)
    }
  }
  return out
}

/** Reject anything that could escape the static dir when joined: the index is data we read back. */
function isSafeRel(rel) {
  if (typeof rel !== 'string' || !rel || rel.startsWith('/') || rel.includes('\\')) return false
  return rel.split('/').every((part) => part && part !== '.' && part !== '..')
}

function emptyIndex() {
  return { version: INDEX_VERSION, files: {} }
}

function normalizeIndex(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== INDEX_VERSION || typeof raw.files !== 'object') {
    return emptyIndex()
  }
  const files = {}
  for (const [rel, meta] of Object.entries(raw.files)) {
    if (!isSafeRel(rel) || !meta || !Number.isFinite(meta.lastSeen)) continue
    files[rel] = { lastSeen: meta.lastSeen, bytes: Number.isFinite(meta.bytes) ? meta.bytes : 0 }
  }
  return { version: INDEX_VERSION, files }
}

/** Run `fn` over `items`, `limit` at a time. */
async function pool(items, limit, fn) {
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]
      await fn(item)
    }
  })
  await Promise.all(workers)
}

/**
 * Archive this build's static files and restore recent older ones beside them.
 *
 * opts: { staticDir, store, now?, retentionMs?, excludeTopDirs?: string[], maxRestoreBytes?,
 *         concurrency?, log? }
 * Returns stats; never throws.
 */
async function syncStaticArchive(opts) {
  const {
    staticDir,
    store,
    now = Date.now(),
    retentionMs = RETENTION_DAYS * DAY_MS,
    excludeTopDirs = [],
    maxRestoreBytes = Infinity,
    concurrency = 16,
    log = () => {},
  } = opts
  const stats = { local: 0, uploaded: 0, uploadFailed: 0, restored: 0, restoredBytes: 0, restoreFailed: 0, skippedForSize: 0, pruned: 0, ok: false }
  try {
    const excluded = new Set(excludeTopDirs.filter(Boolean))
    const local = listFiles(staticDir).filter((rel) => !excluded.has(rel.split('/')[0]))
    stats.local = local.length
    const localSet = new Set(local)
    const index = normalizeIndex(await store.readIndex())
    const cutoff = now - retentionMs

    // 1. This build's files: upload what the archive lacks, and mark every one as seen now.
    const toUpload = local.filter((rel) => !index.files[rel])
    // An upload that failed is NOT recorded: a later build would try to restore a file the archive
    // never received. The next build simply tries the upload again.
    const failedUploads = new Set()
    await pool(toUpload, concurrency, async (rel) => {
      try {
        await store.put(rel, path.join(staticDir, rel))
        stats.uploaded++
      } catch (e) {
        stats.uploadFailed++
        failedUploads.add(rel)
        log(`[static-archive] upload failed for ${rel}: ${e && e.message}`)
      }
    })
    for (const rel of local) {
      if (failedUploads.has(rel)) continue
      let bytes = 0
      try {
        bytes = fs.statSync(path.join(staticDir, rel)).size
      } catch {
        /* raced away */
      }
      index.files[rel] = { lastSeen: now, bytes }
    }

    // 2. Older builds' files still inside the window: newest first, never over a local file.
    const restorable = Object.entries(index.files)
      .filter(([rel, meta]) => !localSet.has(rel) && meta.lastSeen >= cutoff)
      .sort((a, b) => b[1].lastSeen - a[1].lastSeen)
    let budget = maxRestoreBytes
    const toRestore = []
    for (const [rel, meta] of restorable) {
      if (meta.bytes > budget) {
        stats.skippedForSize++
        continue
      }
      budget -= meta.bytes
      toRestore.push(rel)
    }
    await pool(toRestore, concurrency, async (rel) => {
      const dest = path.join(staticDir, rel)
      if (fs.existsSync(dest)) return
      try {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        await store.get(rel, dest)
        stats.restored++
        stats.restoredBytes += index.files[rel].bytes || 0
      } catch (e) {
        stats.restoreFailed++
        fs.rmSync(dest, { force: true })
        log(`[static-archive] restore failed for ${rel}: ${e && e.message}`)
      }
    })

    // 3. Prune only what no build has shipped for the whole window.
    const expired = Object.entries(index.files)
      .filter(([, meta]) => meta.lastSeen < cutoff)
      .map(([rel]) => rel)
    await pool(expired, concurrency, async (rel) => {
      try {
        await store.remove(rel)
        delete index.files[rel]
        stats.pruned++
      } catch (e) {
        log(`[static-archive] prune failed for ${rel} (kept in the index): ${e && e.message}`)
      }
    })

    // 4. Merge with whatever another build wrote meanwhile, then save. Last writer still wins on
    //    a true race, but never drops an entry the other build added.
    const latest = normalizeIndex(await store.readIndex())
    const prunedNow = new Set(expired.filter((rel) => !index.files[rel]))
    for (const [rel, meta] of Object.entries(latest.files)) {
      if (prunedNow.has(rel)) continue
      const mine = index.files[rel]
      if (!mine || meta.lastSeen > mine.lastSeen) index.files[rel] = meta
    }
    await store.writeIndex(index)
    stats.ok = true
  } catch (e) {
    log(`[static-archive] skipped: ${e && e.message}`)
  }
  return stats
}

/** The archive as a plain directory — the Railpack build-cache mount, or a test temp dir. */
function dirStore(root) {
  const filesDir = path.join(root, 'files')
  const indexPath = path.join(root, 'index.json')
  return {
    kind: 'dir',
    async readIndex() {
      try {
        return JSON.parse(fs.readFileSync(indexPath, 'utf8'))
      } catch {
        return null
      }
    },
    async writeIndex(index) {
      fs.mkdirSync(root, { recursive: true })
      const tmp = `${indexPath}.${process.pid}-${Date.now()}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(index))
      fs.renameSync(tmp, indexPath)
    },
    async put(rel, src) {
      const dest = path.join(filesDir, rel)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      const tmp = `${dest}.${process.pid}.tmp`
      fs.copyFileSync(src, tmp)
      fs.renameSync(tmp, dest)
    },
    async get(rel, dest) {
      fs.copyFileSync(path.join(filesDir, rel), dest)
    },
    async remove(rel) {
      fs.rmSync(path.join(filesDir, rel), { force: true })
    },
  }
}

/**
 * The archive in a private S3-compatible bucket. `config` has the CHAT_PRIVATE_S3_CONFIG shape:
 * { endpoint, region, bucketName, accessKeyId, secretAccessKey, urlStyle?, prefix? }.
 */
function s3Store(config, sdk = require('@aws-sdk/client-s3')) {
  const { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } = sdk
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.urlStyle === 'path',
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  })
  const prefix = (config.prefix || 'next-static').replace(/\/+$/, '')
  const key = (rel) => `${prefix}/files/${rel}`
  const indexKey = `${prefix}/index.json`
  const isMissing = (e) => e && (e.name === 'NoSuchKey' || e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404)
  return {
    kind: 's3',
    async readIndex() {
      try {
        const res = await client.send(new GetObjectCommand({ Bucket: config.bucketName, Key: indexKey }))
        return JSON.parse(await res.Body.transformToString())
      } catch (e) {
        if (isMissing(e)) return null
        throw e
      }
    },
    async writeIndex(index) {
      await client.send(
        new PutObjectCommand({ Bucket: config.bucketName, Key: indexKey, Body: JSON.stringify(index), ContentType: 'application/json' }),
      )
    },
    async put(rel, src) {
      await client.send(new PutObjectCommand({ Bucket: config.bucketName, Key: key(rel), Body: fs.readFileSync(src) }))
    },
    async get(rel, dest) {
      const res = await client.send(new GetObjectCommand({ Bucket: config.bucketName, Key: key(rel) }))
      fs.writeFileSync(dest, Buffer.from(await res.Body.transformToByteArray()))
    },
    async remove(rel) {
      await client.send(new DeleteObjectCommand({ Bucket: config.bucketName, Key: key(rel) }))
    },
    destroy() {
      client.destroy()
    },
  }
}

/** Which store the environment asks for. Never echoes a credential. */
function storeFromEnv(env, cwd) {
  const raw = env.AF_STATIC_ARCHIVE_S3_CONFIG
  if (raw) {
    let config
    try {
      config = JSON.parse(raw)
    } catch {
      throw new Error('AF_STATIC_ARCHIVE_S3_CONFIG is not valid JSON')
    }
    for (const field of ['endpoint', 'region', 'bucketName', 'accessKeyId', 'secretAccessKey']) {
      if (!config[field]) throw new Error(`AF_STATIC_ARCHIVE_S3_CONFIG is missing ${field}`)
    }
    return s3Store(config)
  }
  return dirStore(path.join(cwd, '.next', 'cache', 'af-static-archive'))
}

module.exports = { syncStaticArchive, dirStore, s3Store, storeFromEnv, listFiles, isSafeRel, RETENTION_DAYS, DAY_MS }

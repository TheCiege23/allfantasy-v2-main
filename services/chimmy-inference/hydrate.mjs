import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const sources = JSON.parse(await readFile('models.json', 'utf8'))
for (const [model, { repo, revision, files }] of Object.entries(sources)) {
  for (const { rfilename, size, lfs, blobId } of files) {
    const file = 'models/' + model + '/' + rfilename
    await mkdir(dirname(file), { recursive: true })
    for (let attempt = 1; ; attempt++) {
      try {
        let bytes = await readFile(file).catch(() => null)
        if (!bytes) {
          const url = 'https://huggingface.co/' + repo + '/resolve/' + revision + '/' + rfilename
          const res = await fetch(url, { signal: AbortSignal.timeout(120000) })
          if (!res.ok) throw Error('Model fetch HTTP ' + res.status)
          bytes = Buffer.from(await res.arrayBuffer())
        }
        const hash = lfs ? createHash('sha256') : createHash('sha1').update('blob ' + size + '\0')
        if (bytes.length !== size || hash.update(bytes).digest('hex') !== (lfs?.sha256 ?? blobId)) {
          throw Error('Model integrity failure ' + file)
        }
        await writeFile(file, bytes)
        break
      } catch (error) {
        if (attempt === 3) throw error
        await wait(2000 * attempt)
      }
    }
  }
  console.log(model + ' verified')
}

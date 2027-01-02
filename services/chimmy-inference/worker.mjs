import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const options = {
  dtype: 'q8', device: 'cpu', local_files_only: true,
  session_options: { intraOpNumThreads: 2, interOpNumThreads: 1, enableCpuMemArena: false },
}

async function task(op, data) {
  if (op === 'ocr') {
    const { text, truncated } = await (await import('./ocr.mjs')).ocr(data)
    return { text: text.slice(0, 6000), truncated: truncated || text.length > 6000 }
  }
  const { env, pipeline } = await import('@huggingface/transformers')
  env.allowRemoteModels = false
  env.useFSCache = false
  env.localModelPath = resolve('models') + '/'

  if (op === 'speak') {
    const { KokoroTTS } = await import('kokoro-js')
    const model = await KokoroTTS.from_pretrained('Kokoro', options)
    const wav = await model.generate(data.text, { voice: 'af_heart', speed: 1 })
    return Buffer.from(wav.toWav())
  }

  if (op === 'transcribe') {
    const pcm = spawnSync('ffmpeg', [
      '-nostdin', '-v', 'error', '-protocol_whitelist', 'pipe', '-threads', '1',
      '-format_whitelist', 'wav,mp3,ogg,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,flac,aac',
      '-i', 'pipe:0', '-map', '0:a:0', '-t', '30', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1',
    ], { input: data, maxBuffer: 2100000, windowsHide: true, timeout: 10000 })
    if (pcm.status !== 0 || !pcm.stdout.length) return { invalid: true }
    const transcribe = await pipeline('automatic-speech-recognition', 'Whisper', options)
    const samples = new Float32Array(Uint8Array.from(pcm.stdout).buffer)
    const result = await transcribe(samples, { max_new_tokens: 160 })
    return { text: result.text.trim() }
  }

  const embed = await pipeline('feature-extraction', 'MiniLM', options)
  const vector = async text => (await embed(text, { pooling: 'mean', normalize: true })).data
  const question = await vector(data.text)
  const scored = []
  for (const text of data.rules) {
    const candidate = await vector(text)
    const score = question.reduce((sum, x, i) => sum + x * candidate[i], 0)
    scored.push({ text, score })
  }
  return { text: scored.sort((a, b) => b.score - a.score).slice(0, 3).map(row => row.text).join('\n\n') }
}

// Each job gets fresh native sessions and releases all memory on exit.
process.once('message', async ({ op, data }) => {
  try {
    const result = await task(op, data)
    process.send({ result }, () => process.disconnect())
  } catch {
    process.send({ error: true }, () => process.disconnect())
  }
})

// Transcription sur l'appareil (Whisper, via transformers.js) dans un worker : l'écran reste fluide.
// Le modèle est téléchargé une fois depuis Hugging Face puis gardé en cache par le navigateur.
import { env, pipeline } from '@huggingface/transformers'

type Chunk = { start: number; end: number; text: string }
type Asr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>

env.allowLocalModels = false

let current: { model: string; asr: Asr; device: string } | null = null

async function hasWebGpu(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu
    return !!gpu && !!(await gpu.requestAdapter())
  } catch { return false }
}

async function load(model: string): Promise<{ asr: Asr; device: string }> {
  if (current?.model === model) return current
  current = null
  const progress = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
    if (p.status === 'progress' && p.total) postMessage({ type: 'download', file: p.file, loaded: p.loaded ?? 0, total: p.total })
  }
  // Carte graphique (WebGPU) si le navigateur la propose, sinon processeur (WebAssembly), plus lent mais partout.
  if (await hasWebGpu()) {
    try {
      const asr = await pipeline('automatic-speech-recognition', model, {
        device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, progress_callback: progress,
      }) as unknown as Asr
      current = { model, asr, device: 'webgpu' }
      return current
    } catch { /* repli sur le processeur */ }
  }
  const asr = await pipeline('automatic-speech-recognition', model, { device: 'wasm', dtype: 'q8', progress_callback: progress }) as unknown as Asr
  current = { model, asr, device: 'wasm' }
  return current
}

self.onmessage = async (e: MessageEvent<{ type: 'run'; id: number; model: string; audio: Float32Array }>) => {
  const { id, model, audio } = e.data
  try {
    const { asr, device } = await load(model)
    postMessage({ type: 'ready', device })
    const out = await asr(audio, { language: 'french', task: 'transcribe', return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 })
    const dur = audio.length / 16000
    const chunks: Chunk[] = (out.chunks ?? [{ timestamp: [0, dur] as [number, number | null], text: out.text }])
      .map(c => ({ start: c.timestamp[0] ?? 0, end: c.timestamp[1] ?? dur, text: c.text }))
    postMessage({ type: 'result', id, chunks })
  } catch (err) {
    postMessage({ type: 'error', id, message: err instanceof Error ? err.message : String(err) })
  }
}

/*
 * Utilidades auxiliares que usa el descargador Youtube (core/youtube.ts).
 * Mantiene las mismas operaciones que espera el script: extraer ID, validar
 * MP4, convertir video a audio y formatear tamaños.
 */
import fs from 'fs'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { removeFile, tempFile } from './utils.ts'

const execFileAsync = promisify(execFile)

export class YouFetch {
  static extractVideoId(url: string): string | null {
    const value = String(url || '').trim()
    if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value
    const match =
      /(?:youtu\.be\/|\/shorts\/|\/embed\/|\/live\/|\/v\/|[?&]v=)([A-Za-z0-9_-]{11})/.exec(
        value
      )
    return match?.[1] || null
  }

  static toSize(bytes: number): string {
    const value = Math.max(0, Number(bytes) || 0)
    if (!value) return '0 B'
    const units = ['B', 'KB', 'MB', 'GB']
    const index = Math.min(
      Math.floor(Math.log(value) / Math.log(1024)),
      units.length - 1
    )
    const amount = value / 1024 ** index
    return `${amount.toFixed(index ? 2 : 0)} ${units[index]}`
  }

  static async checkMp4(buffer: Buffer): Promise<boolean> {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false
    const header = buffer.subarray(0, Math.min(buffer.length, 64))
    const ftyp = header.indexOf(Buffer.from('ftyp', 'ascii'))
    return ftyp >= 4 && ftyp <= 32
  }

  static async toAudio(
    buffer: Buffer
  ): Promise<{ response: Buffer; ext: string; size: number }> {
    if (!Buffer.isBuffer(buffer) || !buffer.length) {
      throw new Error('El video está vacío.')
    }
    const input = tempFile('youfetch-audio-input', '.mp4')
    const output = tempFile('youfetch-audio-output', '.mp3')
    try {
      fs.writeFileSync(input, buffer)
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          input,
          '-vn',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '128k',
          output,
        ],
        { timeout: 120_000 }
      )
      const response = fs.readFileSync(output)
      if (!response.length) throw new Error('No se pudo convertir el audio.')
      return { response, ext: 'mp3', size: response.length }
    } finally {
      removeFile(input)
      removeFile(output)
    }
  }
}

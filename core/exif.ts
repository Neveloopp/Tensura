/*
 * Conversión y metadatos de stickers.
 * Usa sharp para imágenes y ffmpeg para videos/audio.
 */
import fs from 'fs'
import { spawn } from 'child_process'
import { ensureTmpDir, extensionFromMime, tempFile } from './utils.ts'

const FFMPEG_THREAD_ARGS = ['-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1']

let sharpModule: any = null
let sharpTried = false

async function getSharp() {
  if (!sharpTried) {
    sharpTried = true
    try {
      const mod: any = await import('sharp')
      sharpModule = mod?.default || mod
    } catch {}
  }
  return sharpModule
}

export interface StickerMetadata {
  packname?: string
  author?: string
  emojis?: string[]
  categories?: string[]
}

export type StickerMediaEdit = {
  crop?: { x?: number; y?: number; size?: number }
  trim?: { start?: number; end?: number }
}

function run(command: string, args: string[], timeoutMs = 120000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`${command} tardó demasiado.`))
    }, timeoutMs)

    child.stdout.on('data', chunk => {
      stdout += chunk.toString()
    })
    child.stderr.on('data', chunk => {
      stderr += chunk.toString()
    })
    child.on('error', error => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', code => {
      clearTimeout(timer)
      if (code === 0) resolve({ stdout, stderr })
      else reject(new Error(stderr.trim() || `${command} terminó con código ${code}.`))
    })
  })
}

export async function imageToWebp(data: Buffer): Promise<Buffer> {
  const sharp = await getSharp()

  if (sharp) {
    return sharp(data)
      .rotate()
      .resize(512, 512, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .webp({ quality: 82 })
      .toBuffer()
  }

  ensureTmpDir()
  const input = tempFile('image-input', '.img')
  const output = tempFile('image-sticker', '.webp')
  fs.writeFileSync(input, data)

  try {
    await run('ffmpeg', [
      '-y',
      ...FFMPEG_THREAD_ARGS,
      '-i', input,
      '-vf',
      'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setsar=1',
      '-frames:v', '1',
      '-c:v', 'libwebp',
      '-lossless', '0',
      '-compression_level', '2',
      '-q:v', '82',
      '-an',
      output,
    ])
    return fs.readFileSync(output)
  } finally {
    fs.rmSync(input, { force: true })
    fs.rmSync(output, { force: true })
  }
}

export async function webpToPng(data: Buffer): Promise<Buffer> {
  const sharp = await getSharp()
  if (sharp) return sharp(data).png().toBuffer()

  ensureTmpDir()
  const input = tempFile('toimg-input', '.webp')
  const output = tempFile('toimg-output', '.png')
  fs.writeFileSync(input, data)

  try {
    await run('ffmpeg', ['-y', ...FFMPEG_THREAD_ARGS, '-i', input, '-frames:v', '1', output])
    return fs.readFileSync(output)
  } finally {
    fs.rmSync(input, { force: true })
    fs.rmSync(output, { force: true })
  }
}

const STICKER_TARGET_BYTES = 880 * 1024

async function encodeAnimatedSticker(
  inputPath: string,
  outputPath: string,
  seconds: number,
  fps: number,
  quality: number,
  colorArgs: string[]
): Promise<Buffer> {
  const filters = [
    `fps=${fps},scale=512:512:flags=lanczos:force_original_aspect_ratio=increase,crop=512:512,setsar=1,format=rgba`,
    `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setsar=1,format=rgba`,
    `fps=${fps},scale=512:512,setsar=1,format=rgba`,
  ]
  let lastError: any = null

  for (const filter of filters) {
    try {
      await run('ffmpeg', [
        '-y',
        ...FFMPEG_THREAD_ARGS,
        ...colorArgs,
        '-i', inputPath,
        '-t', String(seconds),
        '-vf', filter,
        '-c:v', 'libwebp',
        '-lossless', '0',
        '-compression_level', '6',
        '-preset', 'picture',
        '-q:v', String(quality),
        '-loop', '0',
        '-an',
        outputPath,
      ])
      return fs.readFileSync(outputPath)
    } catch (error: any) {
      lastError = error
      if (!/resource temporarily unavailable|failed to configure output pad|error reinitializing/i.test(String(error?.message || error))) {
        throw error
      }
    }
  }

  throw lastError || new Error('FFmpeg no pudo configurar el sticker animado.')
}

export async function videoToWebp(data: Buffer, maxSeconds = 6): Promise<Buffer> {
  ensureTmpDir()
  const input = tempFile('video-input', '.mp4')
  const output = tempFile('video-sticker', '.webp')
  fs.writeFileSync(input, data)

  try {
    const seconds = Math.max(1, Math.min(maxSeconds, 20))
    const colorArgs = await videoColorFixArgs(input)
    const attempts: [number, number][] = [
      [20, 50],
      [20, 42],
      [18, 36],
      [15, 30],
      [12, 24],
      [10, 18],
      [8, 14],
    ]
    let webp: Buffer | null = null
    for (const [fps, quality] of attempts) {
      webp = await encodeAnimatedSticker(input, output, seconds, fps, quality, colorArgs)
      if (webp.length <= STICKER_TARGET_BYTES) break
    }
    if (!webp?.length) throw new Error('FFmpeg no generó el sticker animado.')
    return webp
  } finally {
    fs.rmSync(input, { force: true })
    fs.rmSync(output, { force: true })
  }
}

async function videoColorFixArgs(inputPath: string): Promise<string[]> {
  let stream: any = null
  try {
    const { stdout } = await run('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,color_space,color_transfer,color_primaries',
      '-of', 'json',
      inputPath,
    ])
    stream = JSON.parse(stdout)?.streams?.[0] || null
  } catch {
    return []
  }

  const codec = String(stream?.codec_name || '').toLowerCase()
  const reserved = (value: any) => String(value || '').toLowerCase() === 'reserved'
  const options: string[] = []

  if (codec === 'h264' || codec === 'hevc') {
    if (reserved(stream?.color_primaries)) options.push('colour_primaries=2')
    if (reserved(stream?.color_transfer)) options.push('transfer_characteristics=2')
    if (reserved(stream?.color_space)) options.push('matrix_coefficients=2')
    if (!options.length) return []
    const filter = codec === 'h264' ? 'h264_metadata' : 'hevc_metadata'
    return ['-bsf:v', `${filter}=${options.join(':')}`]
  }

  if (codec === 'av1') {
    if (reserved(stream?.color_primaries)) options.push('color_primaries=2')
    if (reserved(stream?.color_transfer)) options.push('transfer_characteristics=2')
    if (reserved(stream?.color_space)) options.push('matrix_coefficients=2')
    if (!options.length) return []
    return ['-bsf:v', `av1_metadata=${options.join(':')}`]
  }

  return []
}

function durationValue(value: any): number {
  const text = String(value ?? '').trim()
  if (!text || /^(n\/a|nan|inf|-inf)$/i.test(text)) return 0
  const numeric = Number(text)
  if (Number.isFinite(numeric) && numeric > 0) return numeric
  const clock = text.match(/^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/)
  if (!clock) return 0
  return Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])
}

function streamDuration(stream: any): number {
  const direct = durationValue(stream?.duration)
  if (direct > 0) return direct

  const durationTs = Number(stream?.duration_ts)
  const [baseNum, baseDen] = String(stream?.time_base || '').split('/').map(Number)
  if (
    Number.isFinite(durationTs) &&
    durationTs > 0 &&
    Number.isFinite(baseNum) &&
    baseNum > 0 &&
    Number.isFinite(baseDen) &&
    baseDen > 0
  ) {
    return (durationTs * baseNum) / baseDen
  }

  const frames = Number(stream?.nb_frames)
  const [rateNum, rateDen] = String(stream?.avg_frame_rate || '').split('/').map(Number)
  if (
    Number.isFinite(frames) &&
    frames > 0 &&
    Number.isFinite(rateNum) &&
    rateNum > 0 &&
    Number.isFinite(rateDen) &&
    rateDen > 0
  ) {
    return (frames * rateDen) / rateNum
  }
  return 0
}

async function probeDecodedDuration(inputPath: string): Promise<number> {
  try {
    const { stdout } = await run('ffmpeg', [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', inputPath,
      '-map', '0:v:0?',
      '-f', 'null',
      '-progress', 'pipe:1',
      '-',
    ])
    let duration = 0
    for (const line of String(stdout).split(/\r?\n/)) {
      const micros = line.match(/^out_time_(?:us|ms)=(\d+)$/)
      if (micros) duration = Math.max(duration, Number(micros[1]) / 1e6)
      const clock = line.match(/^out_time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/)
      if (clock) {
        duration = Math.max(
          duration,
          Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])
        )
      }
    }
    return duration
  } catch {
    return 0
  }
}

async function probePacketDuration(inputPath: string): Promise<number> {
  try {
    const { stdout } = await run('ffprobe', [
      '-v', 'error',
      '-show_entries', 'packet=pts_time,duration_time',
      '-of', 'csv=p=0',
      inputPath,
    ])
    let start = Infinity
    let end = 0
    for (const line of String(stdout).split(/\r?\n/)) {
      const [ptsRaw, durationRaw] = line.split(',')
      const pts = Number(ptsRaw)
      if (!Number.isFinite(pts)) continue
      const packetDuration = Number(durationRaw)
      const packetEnd = pts + (Number.isFinite(packetDuration) && packetDuration > 0 ? packetDuration : 0)
      if (pts < start) start = pts
      if (packetEnd > end) end = packetEnd
    }
    return end > 0 && Number.isFinite(start) ? Math.max(0, end - start) : 0
  } catch {
    return 0
  }
}

export async function probeDuration(inputPath: string, fallback = 0): Promise<number> {
  try {
    const { stdout } = await run('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration:format_tags=DURATION:stream=duration,duration_ts,time_base,nb_frames,avg_frame_rate',
      '-of', 'json',
      inputPath,
    ])
    const data = JSON.parse(stdout)
    const tags = data?.format?.tags && typeof data.format.tags === 'object' ? data.format.tags : {}
    const tagDuration = Object.entries(tags).find(([key]) => key.toLowerCase() === 'duration')?.[1]
    const candidates = [
      durationValue(data?.format?.duration),
      durationValue(tagDuration),
      ...(Array.isArray(data?.streams) ? data.streams.map(streamDuration) : []),
    ]
    const duration = candidates.find(value => value > 0) || 0
    if (duration > 0) return duration
  } catch {}

  const packetDuration = await probePacketDuration(inputPath)
  if (packetDuration > 0) return packetDuration

  const decodedDuration = await probeDecodedDuration(inputPath)
  if (decodedDuration > 0) return decodedDuration

  const safeFallback = Number(fallback)
  if (Number.isFinite(safeFallback) && safeFallback > 0) return safeFallback
  throw new Error('No pude leer la duración del video.')
}

function buildExif(metadata: StickerMetadata): Buffer {
  const json = {
    'sticker-pack-id': 'com.tensura.stickers',
    'sticker-pack-name': metadata.packname || 'Tensura',
    'sticker-pack-publisher': metadata.author || 'Tensura Bot',
    emojis: metadata.emojis?.length ? metadata.emojis : ['✨'],
    'sticker-pack-categories': metadata.categories?.length ? metadata.categories : [''],
  }

  const header = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
  ])

  const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8')
  const exif = Buffer.concat([header, jsonBuffer])
  exif.writeUInt32LE(jsonBuffer.length, 14)
  return exif
}

function injectExifRiffFallback(webp: Buffer, exifData: Buffer): Buffer {
  if (
    !Buffer.isBuffer(webp) ||
    webp.length < 16 ||
    webp.toString('ascii', 0, 4) !== 'RIFF' ||
    webp.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    throw new Error('El archivo generado no es un WebP válido.')
  }

  const chunks: { id: string; raw: Buffer }[] = []
  let offset = 12
  let hasVp8x = false
  let isAnimated = false

  while (offset + 8 <= webp.length) {
    const id = webp.toString('ascii', offset, offset + 4)
    const size = webp.readUInt32LE(offset + 4)
    const end = offset + 8 + size + (size % 2)
    if (end > webp.length) throw new Error('WebP incompleto.')

    const raw = Buffer.from(webp.subarray(offset, end))
    if (id === 'VP8X') hasVp8x = true
    if (id === 'ANIM' || id === 'ANMF') isAnimated = true
    if (id !== 'EXIF') chunks.push({ id, raw })
    offset = end
  }

  const vp8x = chunks.find(chunk => chunk.id === 'VP8X')
  if (!hasVp8x) {
    const header = Buffer.alloc(18)
    header.write('VP8X', 0, 4, 'ascii')
    header.writeUInt32LE(10, 4)
    header[8] = 0x18 | (isAnimated ? 0x02 : 0x00)
    header.writeUIntLE(511, 12, 3)
    header.writeUIntLE(511, 15, 3)
    chunks.unshift({ id: 'VP8X', raw: header })
  } else if (vp8x && vp8x.raw.length >= 18) {
    vp8x.raw[8] |= 0x08
    if (isAnimated) vp8x.raw[8] |= 0x02
  }

  const exifHeader = Buffer.alloc(8)
  const padding = exifData.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)
  exifHeader.write('EXIF', 0, 4, 'ascii')
  exifHeader.writeUInt32LE(exifData.length, 4)
  chunks.push({ id: 'EXIF', raw: Buffer.concat([exifHeader, exifData, padding]) })

  const body = Buffer.concat(chunks.map(chunk => chunk.raw))
  const riff = Buffer.alloc(12)
  riff.write('RIFF', 0, 4, 'ascii')
  riff.writeUInt32LE(body.length + 4, 4)
  riff.write('WEBP', 8, 4, 'ascii')
  return Buffer.concat([riff, body])
}

export async function addStickerExif(webp: Buffer, metadata: StickerMetadata = {}): Promise<Buffer> {
  const exif = buildExif(metadata)

  try {
    const module: any = await import('node-webpmux')
    const WebpImage = module?.default?.Image || module?.Image || module?.default
    if (WebpImage) {
      const image = new WebpImage()
      await image.load(webp)
      image.exif = exif
      const result = await image.save(null)
      if (Buffer.isBuffer(result) && result.length) return result
    }
  } catch {}

  return injectExifRiffFallback(webp, exif)
}

export async function createStickerBuffer(
  media: { mimetype: string; data: Buffer },
  metadata: StickerMetadata = {}
): Promise<Buffer> {
  const mime = String(media.mimetype || '').toLowerCase()
  const isVideo = mime.includes('video') || mime.includes('gif')
  const webp = isVideo
    ? await videoToWebp(media.data, 6)
    : await imageToWebp(media.data)
  const sticker = await addStickerExif(webp, metadata)

  if (sticker.length > 1024 * 1024) {
    throw new Error('El sticker supera 1 MB. Prueba con un video más corto.')
  }

  return sticker
}

export async function writeExif(
  media: { mimetype: string; data: Buffer },
  metadata: StickerMetadata = {}
): Promise<string> {
  const sticker = await createStickerBuffer(media, metadata)
  const file = tempFile('sticker', '.webp')
  fs.writeFileSync(file, sticker)
  return file
}

export async function convertVideoForAudioSticker(
  inputPath: string,
  outputPath: string,
  maxSeconds = 25,
  metadata: StickerMetadata = {},
  knownDuration?: number
): Promise<Buffer> {
  let webp: Buffer | null = null
  const duration = knownDuration ?? (await probeDuration(inputPath, maxSeconds))
  const seconds = Math.max(1, Math.min(maxSeconds, duration))
  const attempts: [number, number][] =
    seconds <= 8
      ? [[20, 52], [20, 44], [18, 38], [15, 32], [12, 26], [10, 20], [8, 14]]
      : seconds <= 12
        ? [[20, 52], [18, 44], [18, 36], [15, 30], [12, 24], [10, 18], [8, 14]]
        : seconds <= 18
          ? [[15, 42], [15, 34], [12, 30], [12, 22], [10, 16], [8, 12], [6, 8]]
          : [[12, 28], [12, 20], [10, 16], [10, 10], [8, 10], [6, 8], [4, 6]]

  const colorArgs = await videoColorFixArgs(inputPath)

  for (const [fps, quality] of attempts) {
    webp = await encodeAnimatedSticker(inputPath, outputPath, seconds, fps, quality, colorArgs)
    if (webp.length <= STICKER_TARGET_BYTES) break
  }

  if (!webp?.length) throw new Error('FFmpeg no generó el sticker animado.')

  const sticker = await addStickerExif(webp, metadata)
  if (sticker.length > 1024 * 1024) {
    throw new Error('El sticker con audio supera 1 MB. Prueba con un video más corto.')
  }

  fs.writeFileSync(outputPath, sticker)
  return sticker
}

export async function extractAudioOpus(
  inputPath: string,
  outputPath: string,
  maxSeconds = 25,
  knownDuration?: number
): Promise<{ oggBuffer: Buffer; seconds: number }> {
  const duration = knownDuration ?? (await probeDuration(inputPath, maxSeconds))
  const seconds = Math.max(1, Math.min(maxSeconds, duration))

  await run('ffmpeg', [
    '-y',
    ...FFMPEG_THREAD_ARGS,
    '-i', inputPath,
    '-vn',
    '-map', '0:a:0',
    '-t', String(seconds),
    '-af', 'aresample=48000:async=1:first_pts=0',
    '-c:a', 'libopus',
    '-b:a', '48k',
    '-vbr', 'on',
    '-compression_level', '5',
    '-ac', '1',
    '-ar', '48000',
    '-application', 'audio',
    '-avoid_negative_ts', 'make_zero',
    '-f', 'ogg',
    outputPath,
  ])

  const oggBuffer = fs.readFileSync(outputPath)
  if (!oggBuffer || oggBuffer.length < 200) {
    throw new Error('El video no contiene una pista de audio utilizable.')
  }

  return { oggBuffer, seconds }
}

export async function extractAudioMp3(
  inputPath: string,
  outputPath: string,
  maxSeconds = 600
): Promise<{ buffer: Buffer; seconds: number }> {
  const duration = await probeDuration(inputPath, maxSeconds)
  const seconds = Math.max(1, Math.min(maxSeconds, duration))

  await run('ffmpeg', [
    '-y',
    ...FFMPEG_THREAD_ARGS,
    '-i', inputPath,
    '-vn',
    '-map', '0:a:0',
    '-t', String(seconds),
    '-c:a', 'libmp3lame',
    '-b:a', '128k',
    '-ar', '44100',
    '-ac', '2',
    outputPath,
  ])

  const buffer = fs.readFileSync(outputPath)
  if (!buffer || buffer.length < 200) {
    throw new Error('El video no contiene una pista de audio utilizable.')
  }

  return { buffer, seconds }
}

export async function convertVideoToStickerFile(inputPath: string, outputPath: string, maxSeconds = 6) {
  const duration = await probeDuration(inputPath, maxSeconds)
  const seconds = Math.max(1, Math.min(maxSeconds, duration))
  const colorArgs = await videoColorFixArgs(inputPath)
  return encodeAnimatedSticker(inputPath, outputPath, seconds, 20, 50, colorArgs)
}

async function probeDimensions(inputPath: string): Promise<{ width: number; height: number }> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height',
    '-of', 'json',
    inputPath,
  ])
  const stream = JSON.parse(stdout)?.streams?.[0] || {}
  const width = Number(stream.width)
  const height = Number(stream.height)
  if (!(width > 0 && height > 0)) {
    throw new Error('No pude leer las dimensiones del archivo.')
  }
  return { width, height }
}

export async function editMediaForSticker(
  data: Buffer,
  mime: string,
  edit: StickerMediaEdit
): Promise<{ data: Buffer; mime: string }> {
  const isAnimated = mime.startsWith('video/') || mime === 'image/gif'
  const crop = edit?.crop
  const trim = edit?.trim
  const wantsCrop = Boolean(crop && Number.isFinite(Number(crop.size)) && Number(crop.size) > 0)
  const wantsTrim =
    isAnimated &&
    Boolean(trim && Number.isFinite(Number(trim.start)) && Number.isFinite(Number(trim.end)))

  if (!wantsCrop && !wantsTrim) return { data, mime }

  ensureTmpDir()
  const inputPath = tempFile('sticker-edit-input', extensionFromMime(mime, '.bin'))
  const outputMime = isAnimated ? 'video/mp4' : 'image/png'
  const outputPath = tempFile('sticker-edit-output', isAnimated ? '.mp4' : '.png')
  fs.writeFileSync(inputPath, data)

  try {
    let cropFilter = ''
    if (wantsCrop) {
      const dimensions = await probeDimensions(inputPath)
      let size = Math.max(2, Math.min(Math.round(Number(crop?.size) || 0), dimensions.width, dimensions.height))
      size = Math.max(2, Math.floor(size / 2) * 2)
      const x = Math.max(0, Math.min(dimensions.width - size, Math.round(Number(crop?.x) || 0)))
      const y = Math.max(0, Math.min(dimensions.height - size, Math.round(Number(crop?.y) || 0)))
      cropFilter = `crop=${size}:${size}:${x}:${y},scale=512:512`
    }

    if (!isAnimated) {
      const filter =
        cropFilter ||
        'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setsar=1'
      await run('ffmpeg', [
        '-y',
        ...FFMPEG_THREAD_ARGS,
        '-i', inputPath,
        '-vf', filter,
        '-frames:v', '1',
        '-an',
        outputPath,
      ])
      return { data: fs.readFileSync(outputPath), mime: outputMime }
    }

    const total = await probeDuration(inputPath).catch(() => 0)
    let start = Math.max(0, Number(trim?.start) || 0)
    let end = Number(trim?.end)
    if (!Number.isFinite(end) || end <= start) {
      end = total > start ? total : start + 1
    }
    if (total > 0) {
      start = Math.min(start, Math.max(0, total - 0.1))
      end = Math.min(end, total)
    }
    const duration = Math.max(0.2, Math.min(60, end - start))
    const filter =
      cropFilter ||
      'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setsar=1'
    const args = ['-y', ...FFMPEG_THREAD_ARGS]
    if (start > 0) args.push('-ss', String(start))
    args.push('-i', inputPath, '-t', String(duration), '-vf', filter, '-map', '0:v:0')
    if (mime !== 'image/gif') args.push('-map', '0:a:0?', '-c:a', 'aac', '-b:a', '128k')
    else args.push('-an')
    args.push(
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-avoid_negative_ts', 'make_zero',
      outputPath
    )
    await run('ffmpeg', args)
    return { data: fs.readFileSync(outputPath), mime: outputMime }
  } finally {
    fs.rmSync(inputPath, { force: true })
    fs.rmSync(outputPath, { force: true })
  }
}

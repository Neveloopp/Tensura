import { unwrapMessage } from './utils.ts'

const TTL_MS = 10 * 60 * 1000
const ALBUM_LIMIT = 200
const ITEM_LIMIT = 20

type AlbumItem = {
  raw: any
  index: number
  ts: number
}

type AlbumEntry = {
  items: Map<string, AlbumItem>
  ts: number
}

const albums = new Map<string, AlbumEntry>()
const childToAlbum = new Map<string, string>()
const parentByRawId = new Map<string, string>()

function keyId(key: any): string {
  const id = String(key?.id || '')
  if (!id) return ''
  const chat = String(key?.remoteJid || '')
  const fromMe = key?.fromMe ? '1' : '0'
  const participant = String(key?.participant || '')
  return `${chat}:${fromMe}:${participant}:${id}`
}

function associationOf(raw: any): any {
  const message = unwrapMessage(raw?.message)
  return (
    message?.messageContextInfo?.messageAssociation ||
    raw?.message?.messageContextInfo?.messageAssociation ||
    null
  )
}

function isAlbumAssociation(value: any): boolean {
  return Number(value?.associationType) === 1 && Boolean(value?.parentMessageKey?.id)
}

function cleanup(now: number) {
  for (const [parentId, album] of albums) {
    if (now - album.ts <= TTL_MS) continue
    for (const childId of album.items.keys()) {
      if (childToAlbum.get(childId) === parentId) childToAlbum.delete(childId)
    }
    const rawParent = [...parentByRawId.entries()].find(([, value]) => value === parentId)?.[0]
    if (rawParent) parentByRawId.delete(rawParent)
    albums.delete(parentId)
  }

  while (albums.size > ALBUM_LIMIT) {
    const oldest = albums.keys().next().value
    if (!oldest) break
    const album = albums.get(oldest)
    if (album) {
      for (const childId of album.items.keys()) {
        if (childToAlbum.get(childId) === oldest) childToAlbum.delete(childId)
      }
    }
    const rawParent = [...parentByRawId.entries()].find(([, value]) => value === oldest)?.[0]
    if (rawParent) parentByRawId.delete(rawParent)
    albums.delete(oldest)
  }
}

export function rememberAlbums(messages: any[]) {
  const now = Date.now()
  for (const raw of messages || []) {
    const association = associationOf(raw)
    if (!isAlbumAssociation(association)) continue

    const parentId = keyId(association.parentMessageKey)
    const parentRawId = String(association.parentMessageKey?.id || '')
    const childId = String(raw?.key?.id || '')
    if (!parentId || !childId) continue
    if (parentRawId) parentByRawId.set(parentRawId, parentId)

    let album = albums.get(parentId)
    if (!album) {
      album = { items: new Map(), ts: now }
      albums.set(parentId, album)
    }

    const parsedIndex = Number(association.messageIndex)
    const index = Number.isFinite(parsedIndex) ? parsedIndex : album.items.size
    album.items.set(childId, { raw, index, ts: now })
    album.ts = now
    childToAlbum.set(childId, parentId)

    while (album.items.size > ITEM_LIMIT) {
      const oldest = album.items.keys().next().value
      if (!oldest) break
      album.items.delete(oldest)
      if (childToAlbum.get(oldest) === parentId) childToAlbum.delete(oldest)
    }
  }
  cleanup(now)
}

function albumParentOf(id: any): string {
  const childId = String(id || '')
  if (!childId) return ''
  const mapped = childToAlbum.get(childId)
  if (mapped && albums.has(mapped)) return mapped
  const direct = parentByRawId.get(childId)
  if (direct && albums.has(direct)) return direct
  return albums.has(childId) ? childId : ''
}

export function albumForMessage(id: any): any[] {
  const parentId = albumParentOf(id)
  if (!parentId) return []
  const album = albums.get(parentId)
  if (!album) return []
  album.ts = Date.now()
  return [...album.items.values()]
    .sort((left, right) => left.index - right.index || left.ts - right.ts)
    .map(item => item.raw)
}

export function albumParentForMessage(id: any): string {
  const parentId = albumParentOf(id)
  if (!parentId) return ''
  albums.get(parentId)!.ts = Date.now()
  return parentId
}

export function clearAlbumCache() {
  albums.clear()
  childToAlbum.clear()
  parentByRawId.clear()
}

export function albumCount(media: any[]): { images: number; videos: number } {
  let images = 0
  let videos = 0
  for (const item of media || []) {
    if (item?.image) images += 1
    else if (item?.video) videos += 1
  }
  return { images, videos }
}

export async function sendMediaAlbum(
  sock: any,
  chat: string,
  media: any[],
  options: any = {}
): Promise<any> {
  const items = Array.isArray(media) ? media.filter(Boolean) : []
  if (!items.length) return null
  if (items.length === 1) return sock.sendMessage(chat, items[0], options)

  const counts = albumCount(items)
  let parent: any = null
  try {
    parent = await sock.sendMessage(
      chat,
      { album: { expectedImageCount: counts.images, expectedVideoCount: counts.videos } },
      options
    )
  } catch {
    parent = null
  }

  if (!parent?.key?.id) {
    const sent = []
    for (const item of items) {
      sent.push(await sock.sendMessage(chat, item, options).catch(() => null))
    }
    return sent
  }

  const sent = []
  for (const item of items) {
    try {
      sent.push(
        await sock.sendMessage(chat, { ...item, albumParentKey: parent.key }, options)
      )
    } catch {
      sent.push(await sock.sendMessage(chat, item, options).catch(() => null))
    }
  }
  return sent
}

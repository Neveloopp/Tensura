const TTL_MS = 24 * 60 * 60 * 1000
const ALBUM_LIMIT = 200
const ITEM_LIMIT = 20
const WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'editedMessage',
  'associatedChildMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
]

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

function associationOf(raw: any): any {
  return findAssociation(raw?.message)
}

function findAssociation(node: any, depth = 0): any {
  if (!node || typeof node !== 'object' || depth > 8) return null
  const direct = node?.messageContextInfo?.messageAssociation
  if (direct) return direct
  for (const key of WRAPPERS) {
    const inner = node?.[key]?.message
    if (!inner) continue
    const found = findAssociation(inner, depth + 1)
    if (found) return found
  }
  return null
}

function isAlbumAssociation(value: any): boolean {
  return Number(value?.associationType) === 1 && Boolean(value?.parentMessageKey?.id)
}

function dropAlbum(parentId: string) {
  const album = albums.get(parentId)
  if (!album) return
  for (const childId of album.items.keys()) {
    if (childToAlbum.get(childId) === parentId) childToAlbum.delete(childId)
  }
  albums.delete(parentId)
}

function getAlbum(parentId: string): AlbumEntry | null {
  const album = albums.get(parentId)
  if (!album) return null
  if (Date.now() - album.ts > TTL_MS) {
    dropAlbum(parentId)
    return null
  }
  return album
}

function touchAlbum(parentId: string, album: AlbumEntry) {
  album.ts = Date.now()
  albums.delete(parentId)
  albums.set(parentId, album)
}

function cleanup(now: number) {
  for (const [parentId, album] of [...albums]) {
    if (now - album.ts > TTL_MS) dropAlbum(parentId)
  }
  while (albums.size > ALBUM_LIMIT) {
    const oldest = albums.keys().next().value
    if (!oldest) break
    dropAlbum(oldest)
  }
}

export function rememberAlbums(messages: any[]) {
  const now = Date.now()
  for (const raw of messages || []) {
    const association = associationOf(raw)
    if (!isAlbumAssociation(association)) continue

    const parentId = String(association.parentMessageKey?.id || '')
    const childId = String(raw?.key?.id || '')
    if (!parentId || !childId) continue

    let album = albums.get(parentId)
    if (!album) {
      album = { items: new Map(), ts: now }
      albums.set(parentId, album)
    } else {
      touchAlbum(parentId, album)
    }

    const existing = album.items.get(childId)
    const parsedIndex = Number(association.messageIndex)
    const index = Number.isFinite(parsedIndex)
      ? parsedIndex
      : existing?.index ?? album.items.size
    album.items.delete(childId)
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
  if (mapped && getAlbum(mapped)) return mapped
  if (getAlbum(childId)) return childId
  return ''
}

export function albumForMessage(id: any): any[] {
  const parentId = albumParentOf(id)
  if (!parentId) return []
  const album = getAlbum(parentId)
  if (!album) return []
  touchAlbum(parentId, album)
  return [...album.items.values()]
    .sort((left, right) => left.index - right.index || left.ts - right.ts)
    .map(item => item.raw)
}

export function albumParentForMessage(id: any): string {
  const parentId = albumParentOf(id)
  if (!parentId) return ''
  const album = getAlbum(parentId)
  if (!album) return ''
  touchAlbum(parentId, album)
  return parentId
}

export function clearAlbumCache() {
  albums.clear()
  childToAlbum.clear()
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

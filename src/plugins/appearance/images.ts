/** Magic-byte sniffing: a "background image" must really be an image, whatever its extension says. */
export type SniffedImage = 'png' | 'jpeg' | 'gif' | 'webp' | 'avif' | null

export function sniffImageType(b: Uint8Array): SniffedImage {
  if (b.length < 12) return null
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp'
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11])
    if (brand === 'avif' || brand === 'avis') return 'avif'
  }
  return null
}

export const EXTENSION_FOR: Record<Exclude<SniffedImage, null>, string> = {
  png: '.png',
  jpeg: '.jpg',
  gif: '.gif',
  webp: '.webp',
  avif: '.avif'
}

export const MAX_BACKGROUND_BYTES = 25 * 1024 * 1024
export const MAX_STORED_BACKGROUNDS = 12
/** Stored backgrounds together may not exceed this (12 files of up to 25 MB would be 300 MB). The active one is always kept. */
export const MAX_BACKGROUNDS_TOTAL_BYTES = 100 * 1024 * 1024

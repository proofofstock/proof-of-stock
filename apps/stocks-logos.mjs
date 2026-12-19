// apps/stocks-logos.mjs: the company logos shown on /scan's ORIGINAL cards, and the sanitiser every logo passes first.
//
// Where they come from (scripts/stocks/fetch-logos.mjs, run by hand): the issuer's own image for the share, Coinbase's
// list first, then Ondo's, matched by ISIN. Robinhood publishes one generic image for every token, so its tokens take the
// same share's image from those two. Each file is decoded, resized to SIZE×SIZE and written again as a plain RGBA PNG:
// nothing of the source file survives but its pixels (no text chunk, no profile, no second image).
//
// ⚠ A LOGO ONLY ON A TOKEN ON ITS ISSUER'S LIST. The holding row carries one only when its state is original
//   (apps/stocks-wallet-scan.mjs holdingOf), and the page draws one only on an original card (apps/stocks-web/scan.js).
//   A real company's mark on a look-alike would lend the fake the credibility this site exists to deny it.
// ⚠ NO REQUEST PER LOGO. The logo travels inside the scan's own line as a data: URI, never as a URL the page fetches:
//   a request per held stock would leave, in an access log or anyone's cache, which stocks a scanned wallet holds.
// ⚠ NO FOLDER, NO LOGOS. The public copy of this repository carries no logos (scripts/export-public.sh drops the folder:
//   the marks are their owners'). loadLogos then answers an empty map, and every card keeps its plain look.
// The marks identify the company the card already names. Nothing on the page says a company endorses this site.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

export const LOGO_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'stocks-web', 'logos')
/** Pixels a side, stored: twice the 32 px the card draws, for sharp screens. */
export const SIZE = 64
/** The most a source image may be, in bytes: past it the file is refused unread. */
export const SOURCE_MAX_BYTES = 256 * 1024
/** The most a source image may be, in pixels a side; and the most pixels in all. */
export const SOURCE_MAX_SIDE = 1024
/** The most a stored logo may be, in bytes. A 64×64 RGBA PNG is far below it. */
export const LOGO_MAX_BYTES = 24 * 1024
export const LOGO_SOURCES = Object.freeze(['coinbase', 'ondo'])
export const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/
// CRC-32 of the PNG standard (zlib.crc32 is not in every Node this package supports).
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
export const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

// ---- PNG in ---------------------------------------------------------------------------------------------------------

/**
 * A PNG's pixels as RGBA, 8 bits a channel: { width, height, rgba }. Throws on anything not a plain PNG: no signature,
 * a chunk past the end or with a wrong CRC, no IHDR first, an interlaced or animated image, a size past the caps, pixel
 * data that does not inflate to exactly the size the header says. Every colour type and bit depth of the standard.
 */
export function decodePng (buf) {
  if (!Buffer.isBuffer(buf)) throw new Error('png: not a buffer')
  if (buf.length > SOURCE_MAX_BYTES) throw new Error('png: larger than the cap')
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIG)) throw new Error('png: no PNG signature')
  let off = 8, ihdr = null, plte = null, trns = null, ended = false
  const idat = []
  while (off < buf.length) {
    if (off + 12 > buf.length) throw new Error('png: a chunk runs past the end')
    const len = buf.readUInt32BE(off), type = buf.toString('latin1', off + 4, off + 8)
    if (len > buf.length - off - 12) throw new Error('png: a chunk runs past the end')
    const data = buf.subarray(off + 8, off + 8 + len)
    if ((crc32(buf.subarray(off + 4, off + 8 + len)) >>> 0) !== buf.readUInt32BE(off + 8 + len)) throw new Error('png: a chunk CRC is wrong')
    off += 12 + len
    if (!ihdr && type !== 'IHDR') throw new Error('png: IHDR is not first')
    if (type === 'IHDR') {
      if (ihdr || len !== 13) throw new Error('png: bad IHDR')
      ihdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], color: data[9], comp: data[10], filter: data[11], interlace: data[12] }
    } else if (type === 'PLTE') plte = Buffer.from(data)
    else if (type === 'tRNS') trns = Buffer.from(data)
    else if (type === 'IDAT') idat.push(data)
    else if (type === 'acTL') throw new Error('png: animated')
    else if (type === 'IEND') { ended = true; break }
  }
  if (!ihdr || !ended || !idat.length) throw new Error('png: incomplete')
  const { width, height, depth, color, comp, filter, interlace } = ihdr
  const okDepth = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }[color]
  if (!okDepth || !okDepth.includes(depth) || comp !== 0 || filter !== 0) throw new Error('png: unsupported format')
  if (interlace !== 0) throw new Error('png: interlaced')
  if (!width || !height || width > SOURCE_MAX_SIDE || height > SOURCE_MAX_SIDE) throw new Error('png: size past the cap')
  if (color === 3 && (!plte || plte.length % 3 || plte.length / 3 < 1)) throw new Error('png: palette missing')
  const chans = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color]
  const bpp = Math.max(1, (chans * depth) >> 3) // bytes per complete pixel, for the filters
  const stride = Math.ceil((width * chans * depth) / 8)
  const want = height * (stride + 1)
  let raw
  try { raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: want + 1 }) } catch (_) { throw new Error('png: pixel data does not inflate') }
  if (raw.length !== want) throw new Error('png: pixel data is not the size the header says')
  // Undo the per-row filters.
  const px = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)], src = y * (stride + 1) + 1, row = y * stride, up = row - stride
    if (ft > 4) throw new Error('png: bad filter')
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? px[row + i - bpp] : 0, b = y ? px[up + i] : 0, c = i >= bpp && y ? px[up + i - bpp] : 0
      let p = raw[src + i]
      if (ft === 1) p += a
      else if (ft === 2) p += b
      else if (ft === 3) p += (a + b) >> 1
      else if (ft === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p += pa <= pb && pa <= pc ? a : pb <= pc ? b : c }
      px[row + i] = p & 255
    }
  }
  // Samples to RGBA8.
  const rgba = Buffer.alloc(width * height * 4)
  const sample = (row, k) => { // the k-th sample of a row, scaled to 0..255
    if (depth === 8) return px[row + k]
    if (depth === 16) return px[row + 2 * k]
    const per = 8 / depth, byte = px[row + Math.floor(k / per)], shift = 8 - depth * (k % per + 1), v = (byte >> shift) & ((1 << depth) - 1)
    return color === 3 ? v : Math.round((v * 255) / ((1 << depth) - 1))
  }
  const rawSample = (row, k) => { // unscaled, for tRNS on grey / RGB
    if (depth === 16) return px.readUInt16BE(row + 2 * k)
    if (depth === 8) return px[row + k]
    const per = 8 / depth, byte = px[row + Math.floor(k / per)], shift = 8 - depth * (k % per + 1)
    return (byte >> shift) & ((1 << depth) - 1)
  }
  for (let y = 0; y < height; y++) {
    const row = y * stride
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      let r, g, b, a = 255
      if (color === 0) { r = g = b = sample(row, x); if (trns && trns.length >= 2 && rawSample(row, x) === trns.readUInt16BE(0)) a = 0 }
      else if (color === 2) { r = sample(row, 3 * x); g = sample(row, 3 * x + 1); b = sample(row, 3 * x + 2); if (trns && trns.length >= 6 && rawSample(row, 3 * x) === trns.readUInt16BE(0) && rawSample(row, 3 * x + 1) === trns.readUInt16BE(2) && rawSample(row, 3 * x + 2) === trns.readUInt16BE(4)) a = 0 }
      else if (color === 3) { const i = sample(row, x); if (i * 3 + 2 >= plte.length) throw new Error('png: palette index out of range'); r = plte[i * 3]; g = plte[i * 3 + 1]; b = plte[i * 3 + 2]; a = trns && i < trns.length ? trns[i] : 255 }
      else if (color === 4) { r = g = b = sample(row, 2 * x); a = sample(row, 2 * x + 1) }
      else { r = sample(row, 4 * x); g = sample(row, 4 * x + 1); b = sample(row, 4 * x + 2); a = sample(row, 4 * x + 3) }
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = a
    }
  }
  return { width, height, rgba }
}

// ---- resize and PNG out ---------------------------------------------------------------------------------------------

/** An RGBA image resized to size×size by area averaging, alpha premultiplied (no dark fringe at transparent edges). A
 *  source that is not square is fitted inside, centred, on transparency. */
export function resize ({ width, height, rgba }, size = SIZE) {
  const scale = Math.max(width, height) / size
  const dw = width / scale, dh = height / scale, ox = (size - dw) / 2, oy = (size - dh) / 2
  const out = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    const sy0 = Math.max(0, (y - oy) * scale), sy1 = Math.min(height, (y + 1 - oy) * scale)
    for (let x = 0; x < size; x++) {
      const sx0 = Math.max(0, (x - ox) * scale), sx1 = Math.min(width, (x + 1 - ox) * scale)
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = Math.floor(sy0); sy < sy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0)
        if (wy <= 0) continue
        for (let sx = Math.floor(sx0); sx < sx1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0)
          if (wx <= 0) continue
          const i = (sy * width + sx) * 4, w = wx * wy, al = (rgba[i + 3] / 255) * w
          r += rgba[i] * al; g += rgba[i + 1] * al; b += rgba[i + 2] * al; a += al
        }
      }
      const area = scale * scale, o = (y * size + x) * 4
      if (a > 0) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a) }
      out[o + 3] = Math.round(Math.min(1, a / area) * 255)
    }
  }
  return { width: size, height: size, rgba: out }
}

const chunk = (type, data) => {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
  return Buffer.concat([head, data, crc])
}
/** A plain RGBA PNG: IHDR, one IDAT, IEND, nothing else. */
export function encodePng ({ width, height, rgba }) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6
  const raw = Buffer.alloc(height * (width * 4 + 1))
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

/** A source image as the logo this site stores: decoded, resized, written again. Throws on anything decodePng refuses. */
export function sanitiseLogo (buf, size = SIZE) {
  const out = encodePng(resize(decodePng(buf), size))
  if (out.length > LOGO_MAX_BYTES) throw new Error('png: the logo is larger than the cap')
  return out
}

/** The chunk types of a PNG, in order. For the tests and the loader's own check. */
export function chunkTypes (buf) {
  const t = []
  let off = 8
  while (off + 12 <= buf.length) { const len = buf.readUInt32BE(off); t.push(buf.toString('latin1', off + 4, off + 8)); off += 12 + len }
  return t
}

// ---- the manifest and the loader ------------------------------------------------------------------------------------

/**
 * The logos in dir, as a Map ISIN → data: URI. No folder or no manifest: an empty map, said once to log. A manifest
 * entry is used only when every check holds: an ISIN key, the file named <ISIN>.png beside the manifest, a source this
 * module knows, the file a plain PNG of SIZE×SIZE (IHDR, IDAT, IEND only) within LOGO_MAX_BYTES. An entry that fails is
 * left out (that card keeps its plain look) and named to log; a bad manifest as a whole is no logos.
 */
export function loadLogos (dir = LOGO_DIR, { log = () => {} } = {}) {
  const map = new Map()
  let manifest
  try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) } catch (e) {
    log(e && e.code === 'ENOENT' ? 'logos: none here, every card keeps its plain look' : 'logos: the manifest does not read, no logos')
    return map
  }
  const entries = manifest && typeof manifest.logos === 'object' && manifest.logos ? manifest.logos : null
  if (!entries || manifest.size !== SIZE) { log('logos: the manifest is not the shape, no logos'); return map }
  const bad = []
  for (const [isin, e] of Object.entries(entries)) {
    try {
      if (!ISIN_RE.test(isin) || !e || e.file !== isin + '.png' || !LOGO_SOURCES.includes(e.source)) throw new Error('entry')
      const b = fs.readFileSync(path.join(dir, e.file))
      if (b.length > LOGO_MAX_BYTES) throw new Error('size')
      const img = decodePng(b)
      if (img.width !== SIZE || img.height !== SIZE || chunkTypes(b).join() !== 'IHDR,IDAT,IEND') throw new Error('shape')
      map.set(isin, 'data:image/png;base64,' + b.toString('base64'))
    } catch (_) { bad.push(isin) }
  }
  if (bad.length) log(`logos: ${bad.length} left out (${bad.slice(0, 5).join(', ')}${bad.length > 5 ? ', ...' : ''})`)
  return map
}

/** The page's logo for an ISIN, or null. */
export const logoOf = (map, isin) => (map && typeof isin === 'string' && map.get(isin)) || null

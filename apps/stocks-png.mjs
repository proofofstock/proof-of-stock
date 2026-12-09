// apps/stocks-png.mjs: a picture as PNG bytes, with no image library: a link preview (X, Telegram, Farcaster) needs a
// PNG, and the server has no browser to take one. Three things only:
//
//   decodePng()  reads the PNG files this repository ships (8-bit RGB or RGBA, not interlaced), nothing else;
//   encodePng()  writes an RGB image;
//   Canvas       fills rectangles and writes text from a glyph atlas, one prepared picture of every character in the
//                site's own typefaces (scripts/og/impostor-assets.mjs makes it in a browser, once, and it is kept).
//
// ⚠ ONLY OUR OWN FILES ARE DECODED. decodePng() is handed the files under apps/stocks-web/og/ and nothing a visitor
//   sends; it still refuses any size or format it was not written for, so a damaged file fails loudly at start.
// ⚠ A CHARACTER THE ATLAS DOES NOT HOLD IS NOT DRAWN AS SOMETHING ELSE. It is left out (`?` stands in), so no text can
//   reach a picture in a shape we did not draw. Only our own words, the issuer's tickers and addresses go into one.

import zlib from 'node:zlib'

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** Larger than any picture we ship or draw: a damaged header cannot make the decoder allocate gigabytes. */
export const MAX_SIDE = 4096

const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c }
  return t
})()
function crc32 (buf) {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function chunk (type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

/**
 * An RGB image ({ width, height, data: 3 bytes a pixel, row after row }) as PNG bytes. Every row is filtered "up",
 * which suits a picture of flat panels and text; the level is zlib's default.
 */
export function encodePng ({ width, height, data }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) throw new Error('encodePng: bad size')
  if (data.length !== width * height * 3) throw new Error('encodePng: data is not width × height × 3 bytes')
  const stride = width * 3
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1), s = y * stride
    raw[o] = 2 // up
    if (y === 0) { for (let i = 0; i < stride; i++) raw[o + 1 + i] = data[s + i] } else {
      for (let i = 0; i < stride; i++) raw[o + 1 + i] = (data[s + i] - data[s - stride + i]) & 0xff
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c }

/** A PNG this repository ships, as { width, height, channels (3 or 4), data }. Throws on anything else. */
export function decodePng (buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('decodePng: not a PNG')
  let width = 0, height = 0, channels = 0, at = 8
  const idat = []
  while (at + 12 <= buf.length) {
    const len = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8)
    if (at + 12 + len > buf.length) throw new Error('decodePng: a chunk runs past the end')
    const body = buf.subarray(at + 8, at + 8 + len)
    if (crc32(buf.subarray(at + 4, at + 8 + len)) !== buf.readUInt32BE(at + 8 + len)) throw new Error('decodePng: a chunk fails its checksum')
    if (type === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4)
      const depth = body[8], colour = body[9], interlace = body[12]
      if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace !== 0) throw new Error('decodePng: only 8-bit RGB or RGBA, not interlaced')
      if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) throw new Error('decodePng: bad size')
      channels = colour === 6 ? 4 : 3
    } else if (type === 'IDAT') idat.push(body)
    else if (type === 'IEND') break
    at += 12 + len
  }
  if (!channels || !idat.length) throw new Error('decodePng: no header or no data')
  const stride = width * channels
  const raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * height })
  if (raw.length !== (stride + 1) * height) throw new Error('decodePng: the data is not the size the header says')
  const data = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride
    if (f > 4) throw new Error('decodePng: unknown row filter')
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i]
      const a = i >= channels ? data[dst + i - channels] : 0
      const b = y > 0 ? data[dst - stride + i] : 0
      const c = i >= channels && y > 0 ? data[dst - stride + i - channels] : 0
      data[dst + i] = (f === 0 ? x : f === 1 ? x + a : f === 2 ? x + b : f === 3 ? x + ((a + b) >> 1) : x + paeth(a, b, c)) & 0xff
    }
  }
  return { width, height, channels, data }
}

/** '#rrggbb' as [r, g, b]. */
export const rgb = (hex) => { const m = /^#([0-9a-f]{6})$/i.exec(hex); if (!m) throw new Error('rgb: #rrggbb'); const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255] }

/**
 * The glyph atlas: its picture (only the alpha is read: how much of each pixel a glyph covers) and, per style, the
 * font's ascent and every character's box in the picture and advance.
 * @param {Buffer} png   scripts/og/impostor-assets.mjs's glyphs.png
 * @param {object} meta  its glyphs.json: { styles: { name: { ascent, height, glyphs: { ch: [x, y, w, advance] } } } }
 */
export function loadAtlas (png, meta) {
  const img = decodePng(png)
  if (img.channels !== 4) throw new Error('loadAtlas: the atlas must have an alpha channel')
  const alpha = new Uint8Array(img.width * img.height)
  for (let i = 0; i < alpha.length; i++) alpha[i] = img.data[i * 4 + 3]
  const styles = {}
  for (const [name, s] of Object.entries(meta.styles || {})) {
    const glyphs = new Map()
    for (const [ch, g] of Object.entries(s.glyphs || {})) {
      const [x, y, w, adv] = g
      if (![x, y, w].every(Number.isInteger) || x < 0 || y < 0 || x + w > img.width || y + s.height > img.height || !(adv >= 0)) throw new Error(`loadAtlas: glyph ${JSON.stringify(ch)} of ${name} is outside the picture`)
      glyphs.set(ch, { x, y, w, adv, pad: s.pad || 0 })
    }
    styles[name] = { ascent: s.ascent, height: s.height, glyphs }
  }
  return { width: img.width, alpha, styles }
}

/** An RGB picture to draw on, from a background PNG (its alpha, if any, is dropped). */
export class Canvas {
  constructor (background, atlas) {
    const img = decodePng(background)
    this.width = img.width; this.height = img.height; this.atlas = atlas
    this.data = Buffer.alloc(img.width * img.height * 3)
    for (let i = 0, j = 0; i < this.data.length; i += 3, j += img.channels) { this.data[i] = img.data[j]; this.data[i + 1] = img.data[j + 1]; this.data[i + 2] = img.data[j + 2] }
  }

  /** A rectangle in a colour at an opacity (0..1), clipped to the picture. */
  fill (x, y, w, h, colour, opacity = 1) {
    const [r, g, b] = rgb(colour)
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y)), x1 = Math.min(this.width, Math.round(x + w)), y1 = Math.min(this.height, Math.round(y + h))
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        const i = (yy * this.width + xx) * 3
        this.data[i] += (r - this.data[i]) * opacity; this.data[i + 1] += (g - this.data[i + 1]) * opacity; this.data[i + 2] += (b - this.data[i + 2]) * opacity
      }
    }
  }

  /** The characters of `text` the style holds; any other is '?', and '?' itself must be in the atlas. */
  glyphsOf (style, text) {
    const s = this.atlas.styles[style]
    if (!s) throw new Error(`no style ${style}`)
    return Array.from(String(text)).map((ch) => s.glyphs.get(ch) || s.glyphs.get('?'))
  }

  /** How wide `text` is in a style, in pixels. */
  measure (style, text) {
    return this.glyphsOf(style, text).reduce((w, g) => w + g.adv, 0)
  }

  /** `text` cut to `max` pixels with … at the end, when it is wider. */
  fit (style, text, max) {
    let t = String(text)
    if (this.measure(style, t) <= max) return t
    const cps = Array.from(t)
    while (cps.length && this.measure(style, cps.join('') + '…') > max) cps.pop()
    return cps.join('').trimEnd() + '…'
  }

  /**
   * Text in a style and a colour, its baseline at `y`, starting at `x` (align 'left') or ending there ('right').
   * Returns its width.
   */
  text (style, text, x, y, colour, { align = 'left', max = Infinity, opacity = 1 } = {}) {
    const s = this.atlas.styles[style]
    const t = Number.isFinite(max) ? this.fit(style, text, max) : String(text)
    const glyphs = this.glyphsOf(style, t)
    const width = glyphs.reduce((w, g) => w + g.adv, 0)
    const [r, g, b] = rgb(colour)
    let pen = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x
    const top = Math.round(y - s.ascent)
    for (const gl of glyphs) {
      const left = Math.round(pen) - gl.pad
      for (let yy = 0; yy < s.height; yy++) {
        const py = top + yy
        if (py < 0 || py >= this.height) continue
        for (let xx = 0; xx < gl.w; xx++) {
          const px = left + xx
          if (px < 0 || px >= this.width) continue
          const a = this.atlas.alpha[(gl.y + yy) * this.atlas.width + gl.x + xx] / 255 * opacity
          if (!a) continue
          const i = (py * this.width + px) * 3
          this.data[i] += (r - this.data[i]) * a; this.data[i + 1] += (g - this.data[i + 1]) * a; this.data[i + 2] += (b - this.data[i + 2]) * a
        }
      }
      pen += gl.adv
    }
    return width
  }

  png () { return encodePng({ width: this.width, height: this.height, data: this.data }) }
}

// apps/logos.test.mjs: the company logos on /scan's original cards (apps/stocks-logos.mjs, scripts/stocks/fetch-logos.mjs,
// apps/stocks-wallet-scan.mjs holdingOf). Holds:
//   - the sanitiser keeps only pixels: whatever came in, out goes a 64×64 RGBA PNG of IHDR, IDAT and IEND alone; SVG,
//     JPEG, a broken chunk, an interlaced or animated image, one past the size caps are refused;
//   - the loader uses an entry only when every check holds, and no folder is no logos (the public copy);
//   - a logo is asked for and carried on an ORIGINAL holding only, never a look-alike, unlisted or unknown one, and never
//     in the API's answer;
//   - the fetcher takes the issuer's own image (Coinbase, then Ondo, by ISIN), never Robinhood's generic one, and fetches
//     only from the issuers' own hosts, a redirect elsewhere refused;
//   - the folder in this tree (if there is one) loads whole, and its manifest names no URL.
// A whole scan on a fake node, logo on the original row only: apps/wallet-scan.test.mjs.
//
// Run: node apps/logos.test.mjs
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { decodePng, encodePng, resize, sanitiseLogo, chunkTypes, crc32, loadLogos, logoOf, LOGO_DIR, SIZE, SOURCE_MAX_BYTES, LOGO_MAX_BYTES } from './stocks-logos.mjs'
import { holdingOf, scanAnswer } from './stocks-wallet-scan.mjs'
import { pickLogos, imageUrlOk, csvUrlOk, get, fetchLogos } from '../scripts/stocks/fetch-logos.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ONDO_ADDRESSES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const throws = (fn, re) => { try { fn(); return false } catch (e) { return re ? re.test(e.message) : true } }

// ---- PNGs built here, byte by byte ----------------------------------------------------------------------------------
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32BE(data.length, 0); h.write(type, 4, 'latin1'); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([h.subarray(4), data])), 0); return Buffer.concat([h, data, c]) }
const ihdr = (w, h, depth, color, interlace = 0) => { const b = Buffer.alloc(13); b.writeUInt32BE(w, 0); b.writeUInt32BE(h, 4); b[8] = depth; b[9] = color; b[12] = interlace; return chunk('IHDR', b) }
/** A PNG from rows of raw bytes (each row's filter byte given first), with extra chunks before IDAT. */
const png = ({ w, h, depth = 8, color = 6, rows, extra = [], interlace = 0, after = [] }) => Buffer.concat([SIG, ihdr(w, h, depth, color, interlace), ...extra, chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), ...after, chunk('IEND', Buffer.alloc(0))])
const solid = (w, h, rgba) => png({ w, h, rows: Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), ...Array.from({ length: w }, () => Buffer.from(rgba))])) })
const px = (img, x, y) => [...img.rgba.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)]

console.log('the sanitiser keeps only pixels')
{
  const red = solid(200, 200, [230, 30, 50, 255])
  const out = sanitiseLogo(red)
  const back = decodePng(out)
  check('a 200×200 PNG comes out 64×64, its colour kept', back.width === SIZE && back.height === SIZE && px(back, 32, 32).join() === '230,30,50,255', px(back, 32, 32).join())
  check('...as IHDR, IDAT and IEND alone', chunkTypes(out).join() === 'IHDR,IDAT,IEND', chunkTypes(out).join())
  const text = chunk('tEXt', Buffer.from('Comment\0<script>alert(1)</script> https://tracker.example/x'))
  const iccp = chunk('iCCP', Buffer.concat([Buffer.from('p\0\0'), zlib.deflateSync(Buffer.alloc(64))]))
  const dirty = png({ w: 4, h: 4, rows: Array.from({ length: 4 }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(16, 200)])), extra: [text, iccp], after: [chunk('zTXt', Buffer.from('k\0\0x'))] })
  const clean = sanitiseLogo(dirty)
  check('a text chunk, a colour profile and a chunk after the pixels do not survive', chunkTypes(clean).join() === 'IHDR,IDAT,IEND' && !clean.includes('script') && !clean.includes('tracker'), chunkTypes(clean).join())
  check('...and the stored logo is under its cap', clean.length <= LOGO_MAX_BYTES)

  // Every colour type and bit depth: palette at 4 bits with transparency, grey at 16, grey+alpha, RGB with a filter.
  const pal = png({ w: 2, h: 2, depth: 4, color: 3, extra: [chunk('PLTE', Buffer.from([255, 0, 0, 0, 0, 255])), chunk('tRNS', Buffer.from([0, 255]))], rows: [Buffer.from([0, 0x01]), Buffer.from([0, 0x10])] })
  const p = decodePng(pal)
  check('a 4-bit palette with tRNS: index 0 transparent red, index 1 opaque blue', px(p, 0, 0).join() === '255,0,0,0' && px(p, 1, 0).join() === '0,0,255,255' && px(p, 0, 1).join() === '0,0,255,255', JSON.stringify([px(p, 0, 0), px(p, 1, 0)]))
  const g16 = decodePng(png({ w: 1, h: 1, depth: 16, color: 0, rows: [Buffer.from([0, 0x80, 0x00])] }))
  check('16-bit grey reads its high byte', px(g16, 0, 0).join() === '128,128,128,255')
  const ga = decodePng(png({ w: 1, h: 1, depth: 8, color: 4, rows: [Buffer.from([0, 10, 20])] }))
  check('grey with alpha', px(ga, 0, 0).join() === '10,10,10,20')
  // Sub filter on RGB: second pixel stored as the difference from the first.
  const rgb = decodePng(png({ w: 2, h: 1, depth: 8, color: 2, rows: [Buffer.from([1, 10, 20, 30, 5, 5, 5])] }))
  check('a row filtered with Sub is undone', px(rgb, 1, 0).join() === '15,25,35,255', px(rgb, 1, 0).join())
  const up = decodePng(png({ w: 1, h: 2, depth: 8, color: 0, rows: [Buffer.from([0, 100]), Buffer.from([2, 7])] }))
  check('a row filtered with Up is undone', px(up, 0, 1).join() === '107,107,107,255')

  const wide = resize(decodePng(solid(40, 20, [0, 200, 0, 255])), 64)
  check('a source wider than tall is fitted inside, centred on transparency', px(wide, 32, 32)[3] === 255 && px(wide, 32, 2)[3] === 0 && px(wide, 32, 61)[3] === 0, JSON.stringify([px(wide, 32, 2), px(wide, 32, 32)]))

  console.log('...and refuses what is not a plain PNG')
  check('an SVG', throws(() => sanitiseLogo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>')), /signature/))
  check('a JPEG', throws(() => sanitiseLogo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70])), /signature/))
  const bad = Buffer.from(red); bad[bad.length - 20] ^= 0xff
  check('a chunk whose CRC is wrong', throws(() => decodePng(bad), /CRC|past the end/))
  check('a file cut short', throws(() => decodePng(red.subarray(0, red.length - 30))))
  check('an interlaced image', throws(() => decodePng(png({ w: 1, h: 1, interlace: 1, rows: [Buffer.from([0, 1, 2, 3, 4])] })), /interlaced/))
  check('an animated image', throws(() => decodePng(png({ w: 1, h: 1, extra: [chunk('acTL', Buffer.alloc(8))], rows: [Buffer.from([0, 1, 2, 3, 4])] })), /animated/))
  check('a side past the cap', throws(() => decodePng(png({ w: 5000, h: 1, color: 0, rows: [Buffer.alloc(5001)] })), /cap/))
  check('a file past the byte cap, unread', throws(() => decodePng(Buffer.concat([SIG, Buffer.alloc(SOURCE_MAX_BYTES)])), /larger than the cap/))
  check('pixel data that inflates to more than the header says (a zip bomb): stopped while inflating, never held whole', throws(() => decodePng(png({ w: 1, h: 1, color: 0, rows: [Buffer.alloc(1 << 20)] })), /does not inflate/))
  check('IHDR not first', throws(() => decodePng(Buffer.concat([SIG, chunk('tEXt', Buffer.from('a\0b')), ihdr(1, 1, 8, 0), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 0]))), chunk('IEND', Buffer.alloc(0))])), /IHDR/))
}

console.log('the loader')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-logos-'))
try {
  const logs = []
  let none = null
  try { none = loadLogos(path.join(tmp, 'not-there'), { log: (m) => logs.push(m) }) } catch (_) {}
  check('no folder: no logos, said once, nothing thrown', none && none.size === 0 && logs.length === 1 && /none here/.test(logs[0]), logs.join(' | '))

  const dir = path.join(tmp, 'logos'); fs.mkdirSync(dir)
  const good = sanitiseLogo(solid(64, 64, [10, 20, 30, 255]))
  const files = {
    US0000000001: good, // fine
    US0000000002: good, // listed under a wrong file name below
    US0000000003: encodePng(resize(decodePng(solid(8, 8, [1, 2, 3, 255])), 32)), // 32×32, not SIZE
    US0000000004: Buffer.concat([good.subarray(0, good.length - 12), chunk('tEXt', Buffer.from('a\0b')), good.subarray(good.length - 12)]), // a chunk added
    US0000000005: good, // a source this module does not know
  }
  for (const [k, b] of Object.entries(files)) fs.writeFileSync(path.join(dir, k + '.png'), b)
  fs.writeFileSync(path.join(dir, 'evil.png'), good)
  const entry = (k, o = {}) => ({ file: k + '.png', source: 'coinbase', sha256: 'x', ...o })
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ size: SIZE, logos: {
    US0000000001: entry('US0000000001'),
    US0000000002: entry('US0000000002', { file: 'evil.png' }),
    US0000000003: entry('US0000000003'),
    US0000000004: entry('US0000000004'),
    US0000000005: entry('US0000000005', { source: 'logo-api' }),
    'not-an-isin': entry('not-an-isin'),
    US0000000006: entry('US0000000006'), // no file
    US0000000007: { file: '../../../etc/passwd', source: 'ondo' },
  } }))
  const l2 = []
  const m = loadLogos(dir, { log: (x) => l2.push(x) })
  check('a sound entry loads, as a PNG data: URI', m.size === 1 && /^data:image\/png;base64,/.test(m.get('US0000000001')), [...m.keys()].join())
  check('...a wrong file name, a wrong size, an extra chunk, an unknown source, a bad key, a missing file, a path out: all left out, and said', ['US0000000002', 'US0000000003', 'US0000000004', 'US0000000005', 'US0000000006', 'US0000000007', 'not-an-isin'].every((k) => !m.has(k)) && /7 left out/.test(l2.join(' ')), l2.join(' | '))
  check('logoOf: the URI for a known ISIN, null for anything else', logoOf(m, 'US0000000001') === m.get('US0000000001') && logoOf(m, 'US0000000009') === null && logoOf(m, null) === null && logoOf(null, 'US0000000001') === null)
  fs.writeFileSync(path.join(dir, 'manifest.json'), '{ not json')
  check('a manifest that does not read: no logos', loadLogos(dir).size === 0)
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ size: 32, logos: { US0000000001: entry('US0000000001') } }))
  check('a manifest for another size: no logos', loadLogos(dir).size === 0)
} finally { fs.rmSync(tmp, { recursive: true, force: true }) }

console.log('a logo on an original holding only')
{
  const LOGO = 'data:image/png;base64,AAAA'
  const asked = []
  const links = { passport: () => './p', report: () => './r', logo: (isin) => { asked.push(isin); return LOGO } }
  const A = '0x' + '11'.repeat(20)
  const orig = holdingOf('base', A, { status: 'ok', body: { listed: true, symbol: 'NVDAc', name: 'NVIDIA', issuer: 'coinbase', isin: 'US67066G1040' } }, links)
  check('an original holding carries its logo, asked for by its ISIN', orig.state === 'original' && orig.logo === LOGO && asked.join() === 'US67066G1040', JSON.stringify(orig))
  asked.length = 0
  const fake = holdingOf('base', A, { status: 'ok', body: { listed: false, isin: 'US67066G1040', impostor: { kinds: ['registry_symbol'], imitates_symbol: 'NVDAc', listed_address: A } } }, links)
  const unl = holdingOf('base', A, { status: 'ok', body: { listed: false, impostor: null, isin: 'US67066G1040' } }, links)
  const unk = holdingOf('base', A, { status: 'unavailable', body: { reason: 'newly_listed', isin: 'US67066G1040' } }, links)
  check('a look-alike never carries a logo', fake.state === 'lookalike' && !('logo' in fake), JSON.stringify(fake))
  check('...nor an unlisted or an unknown token', unl.state === 'unlisted' && !('logo' in unl) && unk.state === 'unknown' && !('logo' in unk))
  check('...and no logo is even asked for them', asked.length === 0, asked.join())
  const bare = holdingOf('base', A, { status: 'ok', body: { listed: true, symbol: 'XYZc', name: 'X', issuer: 'coinbase', isin: 'US0000000009' } }, { ...links, logo: () => null })
  check('an original with no logo known has no logo field: the card keeps its plain look', !('logo' in bare))
  const noLinks = holdingOf('base', A, { status: 'ok', body: { listed: true, symbol: 'XYZc', isin: 'US0000000009' } }, { passport: () => './p', report: () => './r' })
  check('...and a scan with no logo source at all works the same', noLinks.state === 'original' && !('logo' in noLinks))
  const ans = scanAnswer([{ t: 'holding', ...orig, amount: '1' }], { original: 1, lookalike: 0, unlisted: 0, unknown: 0, read: 1, unread: 0, chains: {} }, { checkedAt: '2026-12-20T00:00:00Z' })
  check('the API\'s answer carries no logo: a program gets names and addresses, not pictures', !JSON.stringify(ans).includes('data:image') && !JSON.stringify(ans).includes('"logo"'))
}

console.log('the fetcher: the issuers\' own images, from their own hosts')
{
  check('https on Coinbase\'s and Ondo\'s own hosts only', imageUrlOk('coinbase', 'https://api.coinbase.com/v1/tokenized-stocks/images/a.png') && imageUrlOk('coinbase', 'https://metadata.coinbase.com/equity_icons/a.png') && imageUrlOk('ondo', 'https://cdn.ondo.finance/a.png'))
  check('...never http, another host, another issuer\'s host, a host that only ends the same, or credentials in the URL',
    !imageUrlOk('coinbase', 'http://api.coinbase.com/a.png') && !imageUrlOk('coinbase', 'https://cdn.robinhood.com/a.png') && !imageUrlOk('ondo', 'https://api.coinbase.com/a.png') &&
    !imageUrlOk('coinbase', 'https://evilapi.coinbase.com.example/a.png') && !imageUrlOk('coinbase', 'https://u:p@api.coinbase.com/a.png') && !imageUrlOk('coinbase', 'not a url') && !imageUrlOk('robinhood', 'https://cdn.robinhood.com/a.png'))
  const CB = 'https://api.coinbase.com/i/', ON = 'https://cdn.ondo.finance/i/'
  const { picked, wanted } = pickLogos({
    coinbase: [{ isin: 'US0000000001', icon_url: CB + '1.png' }, { isin: 'US0000000002', icon_url: 'https://elsewhere.example/2.png' }],
    robinhood: [{ isin: 'US0000000003', logoUrl: 'https://cdn.robinhood.com/feather.png' }, { isin: 'US0000000004', logoUrl: 'https://cdn.robinhood.com/feather.png' }, { isin: 'US0000000001' }],
    ondo: [
      { ISIN: 'US0000000001', 'Link to image (png)': ON + '1.png', 'Robinhood Chain Deployed Address': '' },
      { ISIN: 'US0000000003', 'Link to image (png)': ON + '3.png', 'Robinhood Chain Deployed Address': '' },
      { ISIN: 'US0000000002', 'Link to image (png)': ON + '2.png', 'Robinhood Chain Deployed Address': '' },
      { ISIN: 'US0000000005', 'Link to image (png)': ON + '5.png', 'Robinhood Chain Deployed Address': '0x' + '55'.repeat(20) },
      { ISIN: 'US0000000006', 'Link to image (png)': ON + '6.png', 'Robinhood Chain Deployed Address': '' },
    ],
  })
  check('Coinbase\'s own image first', picked.US0000000001?.source === 'coinbase' && picked.US0000000001.url === CB + '1.png')
  check('...Ondo\'s for the same share when Coinbase has none for it, or none on its own host', picked.US0000000003?.source === 'ondo' && picked.US0000000002?.source === 'ondo' && picked.US0000000002.url === ON + '2.png')
  check('Robinhood\'s generic image is never used: a Robinhood share with no other image gets none', !picked.US0000000004 && !JSON.stringify(picked).includes('robinhood.com'))
  check('only shares on a list we show: an Ondo row not on Robinhood Chain, and on no other list, is not fetched', picked.US0000000005?.source === 'ondo' && !picked.US0000000006 && wanted === 5, String(wanted))

  const fake = (routes) => async (url) => { const r = routes[url]; if (!r) return new Response('no', { status: 404 }); return r() }
  const pngBody = () => new Response(solid(2, 2, [1, 2, 3, 255]), { status: 200 })
  const ok = await get(fake({ [CB + 'a.png']: () => new Response(null, { status: 302, headers: { location: 'https://metadata.coinbase.com/x.png' } }), 'https://metadata.coinbase.com/x.png': pngBody }), CB + 'a.png', 'image/png', SOURCE_MAX_BYTES, 'coinbase').then((b) => b.length > 0, () => false)
  check('a redirect to the issuer\'s own image host is followed', ok)
  const off = await get(fake({ [CB + 'b.png']: () => new Response(null, { status: 302, headers: { location: 'https://tracker.example/x.png' } }) }), CB + 'b.png', 'image/png', SOURCE_MAX_BYTES, 'coinbase').then(() => 'fetched', (e) => e.message)
  check('...a redirect to any other host is refused, never fetched', /redirected off/.test(off), off)
  // Three hops, every one on the issuer's own host, ending in a real image: still refused past two.
  const loop = { [CB + 'c.png']: () => new Response(null, { status: 302, headers: { location: CB + 'd.png' } }), [CB + 'd.png']: () => new Response(null, { status: 302, headers: { location: CB + 'e.png' } }), [CB + 'e.png']: () => new Response(null, { status: 302, headers: { location: CB + 'g.png' } }), [CB + 'g.png']: pngBody }
  const looped = await get(fake(loop), CB + 'c.png', 'image/png', SOURCE_MAX_BYTES, 'coinbase').then(() => 'fetched', (e) => e.message)
  check('...and more than two redirects are refused', /redirected off/.test(looped), looped)
  const big = await get(fake({ [CB + 'f.png']: () => new Response(Buffer.alloc(SOURCE_MAX_BYTES + 1), { status: 200 }) }), CB + 'f.png', 'image/png', SOURCE_MAX_BYTES, 'coinbase').then(() => 'fetched', (e) => e.message)
  check('a body past the cap is refused', /cap/.test(big), big)
}

console.log('a run never loses a good logo to a bad fetch (outside review of #681)')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-logos-run-'))
  try {
    const A = 'US0000000001', B = 'US0000000002', C = 'US0000000003', D = 'US0000000004', E = 'US0000000005'
    const old = (rgb) => sanitiseLogo(solid(64, 64, [...rgb, 255]))
    const prev = { [A]: old([1, 1, 1]), [B]: old([2, 2, 2]), [D]: old([4, 4, 4]) }
    for (const [k, b] of Object.entries(prev)) fs.writeFileSync(path.join(dir, k + '.png'), b)
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ size: SIZE, logos: Object.fromEntries(Object.keys(prev).map((k) => [k, { file: k + '.png', source: 'coinbase', sha256: 'old' }])) }))
    const CB = 'https://api.coinbase.com/v1/tokenized-stocks/images/'
    const listed = [A, B, C, E] // D left every list
    let images = { [A]: () => new Response('busy', { status: 429 }), [B]: () => new Response(solid(10, 10, [20, 20, 20, 255])), [C]: () => new Response(solid(10, 10, [30, 30, 30, 255])), [E]: () => new Response('none', { status: 404 }) }
    const fake = async (url) => {
      const u = String(url)
      // An image path begins with the list's own URL: images are answered first.
      if (u.startsWith(CB)) { const i = u.slice(CB.length, -4); return images[i] ? images[i]() : new Response('no', { status: 404 }) }
      if (u.startsWith(COINBASE_URL)) return new Response(JSON.stringify({ tokens: listed.map((i) => ({ isin: i, icon_url: CB + i + '.png' })) }))
      if (u.startsWith(ROBINHOOD_ASSETS_URL)) return new Response(JSON.stringify({ assets: [] }))
      if (u.startsWith(ONDO_ADDRESSES_URL)) return new Response('[list](https://www.dropbox.com/scl/fi/x/ondo.csv?rlkey=k&dl=0)')
      if (u.startsWith('https://www.dropbox.com/')) return new Response('Name,ISIN,Link to image (png),Robinhood Chain Deployed Address\n')
      return new Response('no', { status: 404 })
    }
    const r1 = await fetchLogos({ fetchImpl: fake, dir, log: () => {} })
    const man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).logos
    check('an image that fails this time (a 429) keeps the file it had, unchanged, and stays in the manifest', fs.readFileSync(path.join(dir, A + '.png')).equals(prev[A]) && man[A]?.file === A + '.png' && r1.kept.join() === A, JSON.stringify({ kept: r1.kept, man: Object.keys(man) }))
    check('an image that is fetched replaces the old file; a new one is added', !fs.readFileSync(path.join(dir, B + '.png')).equals(prev[B]) && fs.existsSync(path.join(dir, C + '.png')) && man[B] && man[C])
    check('only an ISIN on no list any more loses its file', !fs.existsSync(path.join(dir, D + '.png')) && !man[D])
    check('an issuer\'s 404 is no logo, and no stray file', !fs.existsSync(path.join(dir, E + '.png')) && !man[E])
    check('the run counts a failure that is not a 404 (the command\'s exit code is held below)', r1.transient === 1 && r1.failed.sort().join() === [A, E].join(), JSON.stringify(r1.failed))
    check('...and what it kept still loads: every manifest entry passes the loader', loadLogos(dir).size === Object.keys(man).length && Object.keys(man).length === 3)
    images = { ...images, [A]: () => new Response(solid(10, 10, [9, 9, 9, 255])) }
    const r2 = await fetchLogos({ fetchImpl: fake, dir, log: () => {} })
    check('a run whose only failure is the issuer\'s 404 is whole: nothing kept, nothing transient', r2.transient === 0 && r2.kept.length === 0 && r2.failed.join() === E)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

console.log('the command\'s exit code: what an operator commits by (outside review of #686)')
{
  // The real command, in its own process, with fetch replaced before it loads by a fake issuer: one Coinbase share whose
  // image answers as FAKE_IMAGE says. Nothing leaves this machine; the folder is a temp one (--dir).
  const tmpd = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-logos-cli-'))
  try {
    const stub = path.join(tmpd, 'fake-issuer.mjs')
    fs.writeFileSync(stub, `
import { encodePng } from ${JSON.stringify(pathToFileURL(fileURLToPath(new URL('./stocks-logos.mjs', import.meta.url))).href)}
const CB = 'https://api.coinbase.com/v1/tokenized-stocks'
const png = encodePng({ width: 2, height: 2, rgba: Buffer.alloc(16, 90) })
globalThis.fetch = async (url) => {
  const u = String(url)
  // Every URL the command asks, on a file a test names: what a host was never asked is read from here.
  if (process.env.FAKE_ASKED) (await import('node:fs')).appendFileSync(process.env.FAKE_ASKED, u + '\\n')
  if (u.startsWith(CB + '/images/')) return process.env.FAKE_IMAGE === 'ok' ? new Response(png) : new Response('x', { status: Number(process.env.FAKE_IMAGE) })
  if (u.startsWith(CB)) return process.env.FAKE_LIST === 'down' ? new Response('x', { status: 500 }) : new Response(JSON.stringify({ tokens: [{ isin: 'US0000000001', icon_url: CB + '/images/a.png' }] }))
  if (u.startsWith('https://api.robinhood.com/')) return new Response(JSON.stringify({ assets: [] }))
  if (u.startsWith('https://docs.ondo.finance/')) return new Response('[list](https://www.dropbox.com/scl/fi/x/ondo.csv?rlkey=k&dl=0)')
  // As the real link does: one redirect to Dropbox's file host, which serves the CSV.
  // FAKE_CSV=offhost: the link redirects off Dropbox, to a host that would serve a good CSV if it were asked.
  if (u.startsWith('https://www.dropbox.com/')) return new Response(null, { status: 302, headers: { location: process.env.FAKE_CSV === 'offhost' ? 'https://files.example/f' : 'https://uc1.dl.dropboxusercontent.com/f' } })
  if (u.startsWith('https://uc1.dl.dropboxusercontent.com/') || u.startsWith('https://files.example/')) return new Response('Name,ISIN,Link to image (png),Robinhood Chain Deployed Address\\n')
  throw new Error('the fake issuer was asked for ' + u)
}`)
    const script = fileURLToPath(new URL('../scripts/stocks/fetch-logos.mjs', import.meta.url))
    const run = (image, dir = path.join(tmpd, 'out-' + image), more = {}) => spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, script, '--dir', dir], { env: { ...process.env, FAKE_IMAGE: image, ...more }, encoding: 'utf8', timeout: 60e3 })
    const busy = run('429')
    check('an image that answers 429: the command exits 1 and says to run again before committing', busy.status === 1 && /Run again before committing/.test(busy.stderr), `status ${busy.status} ${busy.stderr.slice(-200)}`)
    const gone = run('404')
    check('an image the issuer answers 404 for: the command exits 0, the card keeps its plain look', gone.status === 0, `status ${gone.status} ${gone.stderr.slice(-200)}`)
    const fine = run('ok')
    check('every image fetched: exit 0, and the logo is in the folder named by --dir', fine.status === 0 && fs.existsSync(path.join(tmpd, 'out-ok', 'US0000000001.png')), `status ${fine.status} ${fine.stderr.slice(-200)}`)
    // A list that does not read is no run at all: exit 1, never a 0 an operator would commit by (outside review of #693).
    const down = run('ok', path.join(tmpd, 'out-down'), { FAKE_LIST: 'down' })
    check('a list that does not read: the command exits 1 and writes no logo', down.status === 1 && /answered 500/.test(down.stderr) && !fs.existsSync(path.join(tmpd, 'out-down', 'US0000000001.png')), `status ${down.status} ${down.stderr.slice(-200)}`)
    // Ondo's CSV link redirected to a host that is not Dropbox's: refused by the command itself, never read.
    const asked = path.join(tmpd, 'asked-offhost.txt')
    const off = run('ok', path.join(tmpd, 'out-offhost'), { FAKE_CSV: 'offhost', FAKE_ASKED: asked })
    const urls = fs.existsSync(asked) ? fs.readFileSync(asked, 'utf8').split('\n').filter(Boolean) : []
    check('the Ondo CSV link redirected to another host: the command exits 1, the other host never read', off.status === 1 && /redirected off/.test(off.stderr) && !fs.existsSync(path.join(tmpd, 'out-offhost', 'US0000000001.png')) &&
      urls.some((x) => x.startsWith('https://www.dropbox.com/')) && !urls.some((x) => new URL(x).hostname === 'files.example'), `status ${off.status} asked ${urls.map((x) => new URL(x).hostname).join(' ')} ${off.stderr.slice(-200)}`)
    const noDir = spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, script, '--dir'], { env: { ...process.env, FAKE_IMAGE: 'ok' }, encoding: 'utf8', timeout: 60e3 })
    check('--dir with no folder: exit 1, nothing written to the site\'s own folder', noDir.status === 1 && /--dir needs a folder/.test(noDir.stderr))
  } finally { fs.rmSync(tmpd, { recursive: true, force: true }) }
}

console.log('Ondo\'s CSV is read from Dropbox only (outside review of #686)')
{
  check('the CSV link and its file host pass', csvUrlOk('https://www.dropbox.com/scl/fi/x/ondo.csv?rlkey=k&dl=1') && csvUrlOk('https://uc1234abcd.dl.dropboxusercontent.com/cd/0/get/x'))
  check('...a loopback, a link-local address, another host, http or a look-alike host do not',
    !csvUrlOk('https://127.0.0.1/x.csv') && !csvUrlOk('http://169.254.169.254/latest/meta-data') && !csvUrlOk('https://tracker.example/x.csv') &&
    !csvUrlOk('http://www.dropbox.com/x.csv') && !csvUrlOk('https://dl.dropboxusercontent.com.example/x') && !csvUrlOk('https://www.dropbox.com.example/x.csv'))
  const DB = 'https://www.dropbox.com/scl/fi/x/ondo.csv?rlkey=k&dl=1'
  const hop = (to) => async (u) => (String(u) === DB ? new Response(null, { status: 302, headers: { location: to } }) : new Response('Name,ISIN\n'))
  const off = await get(hop('http://169.254.169.254/latest/meta-data'), DB, 'text/csv', 1 << 20, csvUrlOk).then(() => 'fetched', (e) => e.message)
  check('a redirect from the CSV link to anywhere but Dropbox is refused, never fetched', /redirected off/.test(off), off)
  const on = await get(hop('https://uc1.dl.dropboxusercontent.com/f'), DB, 'text/csv', 1 << 20, csvUrlOk).then((b) => String(b), (e) => e.message)
  check('...and the redirect to Dropbox\'s file host is followed', on === 'Name,ISIN\n', on)
  const first = await get(async () => new Response('x'), 'https://127.0.0.1/x.csv', 'text/csv', 1 << 20, csvUrlOk).then(() => 'fetched', (e) => e.message)
  check('...and a first URL off those hosts is refused before it is asked', /not a host this list may be read from/.test(first), first)
}

console.log('the logos in this tree')
{
  const logs = []
  const m = loadLogos(LOGO_DIR, { log: (x) => logs.push(x) })
  if (!fs.existsSync(LOGO_DIR)) {
    // The public copy: the export drops the folder (scripts/export-public.sh). The site runs, every card plain.
    check('no logo folder here (the public copy): no logos, and the site says so once', m.size === 0 && logs.length === 1)
  } else {
    const man = JSON.parse(fs.readFileSync(path.join(LOGO_DIR, 'manifest.json'), 'utf8'))
    const pngs = fs.readdirSync(LOGO_DIR).filter((f) => f.endsWith('.png'))
    check('every logo in the manifest loads, and every file is in the manifest', m.size === Object.keys(man.logos).length && pngs.length === m.size && !logs.some((x) => /left out/.test(x)), logs.join(' | '))
    check('the manifest names a source per logo and no URL: nothing points at another host', Object.values(man.logos).every((e) => ['coinbase', 'ondo'].includes(e.source)) && !/https?:|\/\//.test(JSON.stringify(man)))
    check('every file is a 64×64 PNG of IHDR, IDAT and IEND within the cap', pngs.every((f) => { const b = fs.readFileSync(path.join(LOGO_DIR, f)); return b.length <= LOGO_MAX_BYTES && chunkTypes(b).join() === 'IHDR,IDAT,IEND' }))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)

// apps/pwa.test.mjs: the site as an app (owner, 07.12: "a product for ordinary people, as an app", in the safe form:
// read-only, no wallet, no advice). Pins:
//   - the manifest and its icons: installable, the new mark, a 1024×1024 PNG with no transparency for the app lists;
//   - the service worker keeps the site's own files and the "no network" page, and NEVER an answer: pages, /api/*,
//     /verify, /mcp and the rest are left to the browser under the API's own cache-control;
//   - every page the site renders links the manifest, and the CSP lets the manifest and the worker load from here only;
//   - no page and no script the site serves connects a wallet: no window.ethereum, no eth_requestAccounts, no
//     WalletConnect (the "Proof of Stock will never" promises, docs "Stay safe").
//
// Run: node apps/pwa.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { createStocksWeb, SECURITY_HEADERS } from './stocks-web.mjs'
import { headTags } from '../evm/core/stocks/page-meta.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const WEB = path.join(HERE, 'stocks-web')
const read = (f) => fs.readFileSync(path.join(WEB, f), 'utf8')

// A PNG's size and colour type from its header: type 2 is RGB (no alpha), 6 is RGBA.
function pngInfo (file) {
  const b = fs.readFileSync(path.join(WEB, file))
  if (b.toString('latin1', 1, 4) !== 'PNG') return null
  const hasTrns = b.includes(Buffer.from('tRNS'))
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25], hasTrns }
}

console.log('the manifest and its icons')
const manifest = JSON.parse(read('manifest.webmanifest'))
{
  check('a name, a short name of at most 15 characters... or the whole name when it fits a home screen', manifest.name === 'Proof of Stock' && manifest.short_name.length <= 15)
  check('it opens as an app at the site\'s root, in its own window', manifest.start_url === './' && manifest.scope === './' && manifest.id === './' && manifest.display === 'standalone')
  check('dark like the site: background and theme are the page\'s own ink', manifest.background_color === '#050608' && manifest.theme_color === '#050608')
  check('it says what the app is, and that it is read-only with no wallet and no advice', /no wallet, no advice/.test(manifest.description))
  const sizes = manifest.icons.map((i) => i.sizes + ':' + i.purpose)
  check('icons 192, 512 and 1024 for any use, and a 512 maskable one', ['192x192:any', '512x512:any', '1024x1024:any', '512x512:maskable'].every((s) => sizes.includes(s)), sizes.join(' '))
  for (const i of [...manifest.icons, { src: 'icons/apple-touch-icon.png', sizes: '180x180' }]) {
    const p = pngInfo(i.src), [w, h] = i.sizes.split('x').map(Number)
    check(`${i.src}: a PNG of ${i.sizes}, with no transparency (home screens and app lists draw it on its own)`, p && p.width === w && p.height === h && p.colorType === 2 && !p.hasTrns, JSON.stringify(p))
  }
  check('every icon the manifest names is served', manifest.icons.every((i) => fs.existsSync(path.join(WEB, i.src))))
}

console.log('the service worker keeps files, never answers')
const swSrc = read('sw.js')
{
  // Run the worker in a sandbox with a fake browser: which requests does it answer, and what does it store?
  function runWorker ({ online = true } = {}) {
    const listeners = {}, store = new Map(), fetched = [], added = []
    const cache = { match: async (r) => store.get(typeof r === 'string' ? r : r.url) || null, put: async (r, res) => { store.set(r.url, res) }, addAll: async (list) => { for (const u of list) { added.push(u); store.set(new URL(u.url, 'https://proofofstock.com/').href, { ok: true, type: 'basic', body: u.url }) } } }
    const sandbox = {
      URL, Promise, console, Request: class { constructor (url, init) { this.url = url; this.cache = init && init.cache } },
      self: { registration: { scope: 'https://proofofstock.com/' }, location: { origin: 'https://proofofstock.com' }, addEventListener: (t, f) => { listeners[t] = f }, skipWaiting: async () => {}, clients: { claim: async () => {} } },
      caches: { open: async () => cache, match: async (u) => store.get(u) || null, keys: async () => [], delete: async () => true },
      fetch: async (req, init) => { fetched.push({ url: req.url, cache: init && init.cache }); if (!online) throw new TypeError('offline'); return { ok: true, type: 'basic', body: 'net:' + req.url, clone () { return this } } },
      Response: { error: () => ({ error: true }) },
    }
    vm.runInNewContext(swSrc, sandbox)
    const ask = async (url, mode = 'no-cors', method = 'GET') => {
      let responded = null
      listeners.fetch({ request: { url, mode, method }, respondWith: (p) => { responded = p } })
      if (!responded) return undefined
      try { return await responded } catch (err) { return { failed: String(err) } }
    }
    return { listeners, store, fetched, added, ask, install: () => new Promise((resolve) => listeners.install({ waitUntil: (p) => p.then(resolve) })) }
  }
  const w = runWorker()
  check('it listens for install, activate and fetch only (no push, no sync in this release)', Object.keys(w.listeners).sort().join(',') === 'activate,fetch,install')
  await w.install()
  check('install stores the "no network" page, the stylesheet, one icon and the theme script, and nothing else', [...w.store.keys()].sort().join(' ') === 'https://proofofstock.com/icons/icon-192.png https://proofofstock.com/offline.html https://proofofstock.com/style.css https://proofofstock.com/theme.js', [...w.store.keys()].join(' '))
  check('install fetches past the browser\'s HTTP cache, so a new release never stores last release\'s file', w.added.length === 4 && w.added.every((r) => r.cache === 'reload'))
  const answers = ['/api/passport?chain=base&address=0xb20000000000000000000078ee7ce2fe4908108c', '/api/overview', '/api/matrix', '/api/find?q=NVDA', '/api/impostors', '/verify?chain=base&address=0x1', '/mcp', '/badge.svg?chain=base&address=0x1', '/tokenlist.json', '/denylist.json', '/api/signals', '/api/simulate?chain=base&token=0x1&usd=10', '/api/check_before_buy', '/anchors/', '/llms.txt', '/openapi.json', '/api/hit?k=x&p=/']
  for (const a of answers) {
    const before = w.store.size
    const r = await w.ask('https://proofofstock.com' + a)
    check(`${a}: left to the browser, not answered or stored by the worker`, r === undefined && w.store.size === before)
  }
  check('another site\'s request is never touched', (await w.ask('https://example.com/style.css')) === undefined)
  check('a POST is never touched, even to a file the worker keeps', (await w.ask('https://proofofstock.com/mcp', 'cors', 'POST')) === undefined && (await w.ask('https://proofofstock.com/style.css', 'cors', 'POST')) === undefined)
  const before = w.store.size
  const page = await w.ask('https://proofofstock.com/?base=NVDAc', 'navigate')
  check('a page comes from the network and is never stored', page && page.body === 'net:https://proofofstock.com/?base=NVDAc' && w.store.size === before)
  const css = await w.ask('https://proofofstock.com/app.js?v=abc')
  check('the site\'s own script is fetched once and then kept', css && css.body === 'net:https://proofofstock.com/app.js?v=abc' && w.store.has('https://proofofstock.com/app.js?v=abc') && w.fetched.at(-1).cache === 'no-cache')
  const off = runWorker({ online: false })
  await off.install()
  const offPage = await off.ask('https://proofofstock.com/docs/', 'navigate')
  check('with no network, a page is replaced by the "no network" page', offPage && offPage.body === 'offline.html')
  check('the worker carries a version the server fills, so each release is a new worker that drops the old store', /const VERSION = '__SW_VERSION__'/.test(swSrc) && /k\.startsWith\('pos-shell-'\) && k !== STORE/.test(swSrc))
  const SHELL = new Function('return ' + (swSrc.match(/const SHELL = (\/.*\/)\n/) || [, '/(?!)/'])[1])()
  const never = ['', 'index.html', 'api', 'api/overview', 'verify', 'mcp', 'tokenlist.json', 'denylist.json', 'openapi.json', 'llms.txt', 'badge.svg', 'status', 'history', 'docs/', 'now', 'sw.js', 'icons/../api/overview', 'fonts/x.woff2/../../verify']
  check('SHELL stores no page, no answer and not the worker itself; only the site\'s own files', never.every((p) => !SHELL.test(p)) && ['style.css', 'app.js', 'icons/icon-192.png', 'fonts/onest-latin.woff2', 'offline.html', 'manifest.webmanifest'].every((p) => SHELL.test(p)), never.filter((p) => SHELL.test(p)).join())
}

console.log('the "no network" page and the script that installs the worker')
{
  const off = read('offline.html')
  check('the "no network" page says nothing about any token, and says the app keeps no answers', /keeps no answers on your device/.test(off) && !/0x[0-9a-f]{6}|premium|listed|verdict/i.test(off))
  check('it is not indexed, and needs nothing the CSP forbids', /<meta name="robots" content="noindex">/.test(off) && !/<script|<style|\sstyle=|\son[a-z]+=/.test(off.replace('<script src="theme.js"></script>', '')))
  const pwa = read('pwa.js')
  check('pwa.js only registers sw.js, and quietly gives up where it cannot', /navigator\.serviceWorker\.register\('sw\.js'\)\.catch\(/.test(pwa) && !/fetch\(|caches|localStorage|Notification|PushManager/.test(pwa))
  check('the landing loads pwa.js', /<script src="pwa\.js" defer><\/script>/.test(read('index.html')))
}

console.log('the head of every page')
{
  const h = headTags({ title: 't', description: 'd', url: 'https://x/', logo: 'https://x/logo.png', manifest: 'https://x/manifest.webmanifest', touchIcon: 'https://x/icons/apple-touch-icon.png' })
  check('the head links the manifest and the opaque home-screen icon', h.includes('<link rel="manifest" href="https://x/manifest.webmanifest">') && h.includes('<link rel="apple-touch-icon" href="https://x/icons/apple-touch-icon.png">') && h.includes('<meta name="apple-mobile-web-app-title" content="Proof of Stock">'))
  const noM = headTags({ title: 't', description: 'd', url: 'https://x/', logo: 'https://x/logo.png' })
  check('without a manifest, the touch icon is still the logo, as before', noM.includes('<link rel="apple-touch-icon" href="https://x/logo.png">') && !noM.includes('rel="manifest"'))
  const csp = SECURITY_HEADERS['content-security-policy']
  check('the CSP lets the manifest and the worker come from this site only', /manifest-src 'self'/.test(csp) && /worker-src 'self'/.test(csp) && /default-src 'none'/.test(csp) && /frame-ancestors 'none'/.test(csp))
}

// The things a page would need to reach a wallet. None may appear in anything the site serves to a browser.
const WALLET = [/window\.ethereum/, /\bethereum\.(request|enable|on)\b/, /eth_requestAccounts/, /eth_sendTransaction/, /wallet_(sendCalls|switchEthereumChain|addEthereumChain|requestPermissions|watchAsset)/, /walletconnect/i, /web3modal/i, /reown/i, /coinbaseWalletSdk|@coinbase\/wallet-sdk/i, /eip6963/i, /personal_sign|eth_signTypedData/]

console.log('served: installable, and no wallet anywhere')
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-pwa-'))
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
  const { port } = await app.start(0, '127.0.0.1')
  const get = (p) => fetch(`http://127.0.0.1:${port}/stocks${p}`, { headers: { accept: 'text/html' } })
  try {
    const m = await get('/manifest.webmanifest')
    check('the manifest is served as application/manifest+json', m.status === 200 && /application\/manifest\+json/.test(m.headers.get('content-type')), m.status + ' ' + m.headers.get('content-type'))
    const sw = await get('/sw.js'), swText = await sw.text()
    const offHtml = await (await get('/offline.html')).text()
    const pre = (swText.match(/const PRECACHE = \[OFFLINE, '([^']+)', '([^']+)', '([^']+)'\]/) || []).slice(1)
    check('the worker stores the stylesheet and icon at the very versions the "no network" page names', pre.length === 3 && offHtml.includes('<script src="' + pre[2] + '">') && pre.every((u) => /\?v=[0-9a-f]{12}$/.test(u)) && offHtml.includes('href="' + pre[0] + '"') && offHtml.includes('src="' + pre[1] + '"'), pre.join(' '))
    check('the worker is served as a script, never cached, with its version filled in', sw.status === 200 && /javascript/.test(sw.headers.get('content-type')) && sw.headers.get('cache-control') === 'no-cache' && /const VERSION = '[0-9a-f]{12}'/.test(swText))
    for (const f of ['/offline.html', '/pwa.js', '/icons/icon-1024.png', '/icons/apple-touch-icon.png', '/icons/icon-maskable-512.png']) {
      const r = await get(f)
      check(`${f} is served`, r.status === 200)
    }
    const pages = ['/', '/?base=NVDAc', '/status', '/history', '/api', '/docs/', '/docs/explanation/methodology.md', '/demo', '/agent-test']
    for (const p of pages) {
      const r = await get(p), html = await r.text()
      if (r.status !== 200) { check(`${p} is served`, false, String(r.status)); continue }
      check(`${p}: links the manifest`, html.includes('<link rel="manifest" href="https://proofofstock.com/manifest.webmanifest">'))
      const hit = WALLET.find((re) => re.test(html))
      check(`${p}: no wallet connection in the page`, !hit, String(hit))
    }
    check('the landing names pwa.js at its version', /<script src="pwa\.js\?v=[0-9a-f]{12}" defer><\/script>/.test(await (await get('/')).text()))
  } finally {
    await app.stop()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  // Every script and stylesheet the site can send a browser, as files: the guard's examples the Demo Agent runs too.
  const files = [...fs.readdirSync(WEB).filter((f) => /\.(js|html|css|webmanifest)$/.test(f)).map((f) => path.join(WEB, f)),
    path.join(HERE, '..', 'packages', 'proofofstock-guard', 'index.mjs'), path.join(HERE, '..', 'packages', 'proofofstock-guard', 'examples', 'agent-buy.mjs'), path.join(HERE, '..', 'packages', 'proofofstock-guard', 'examples', 'agent-search.mjs')]
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8'), hit = WALLET.find((re) => re.test(t))
    // The one exception (owner, 18.12, "x402 + Buy button"): the 30-day key's Buy button asks the person's own wallet to
    // sign one payment, and (owner, 19.12, one consumer per key) the server's session message with personal_sign, which
    // moves no funds. It never sends a transaction or signs anything else; it is on /impostors only, and only while the
    // key is on sale (apps/key-sale.test.mjs).
    if (path.basename(f) === 'buy-key.js') {
      const asks = [...new Set([...t.matchAll(/method: '([a-z_A-Z0-9]+)'/g)].map((m) => m[1]).filter((m) => m !== 'GET' && m !== 'POST'))].sort()
      check('buy-key.js asks the wallet for its account, its chain, one typed-data payment signature and the server\'s own messages (a session, a reissue), nothing else', JSON.stringify(asks) === JSON.stringify(['eth_chainId', 'eth_requestAccounts', 'eth_signTypedData_v4', 'personal_sign', 'wallet_addEthereumChain', 'wallet_switchEthereumChain'].sort()) && !/eth_sendTransaction|eth_sign'|wallet_sendCalls|walletconnect/i.test(t) && (t.match(/method: 'personal_sign'/g) || []).length === 2 && /params: \[utf8Hex\(c\.message\), from\]/.test(t) && /params: \[utf8Hex\(j\.message\), who\]/.test(t), JSON.stringify(asks))
      continue
    }
    check(`${path.basename(f)}: asks no wallet for anything`, !hit, String(hit))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }

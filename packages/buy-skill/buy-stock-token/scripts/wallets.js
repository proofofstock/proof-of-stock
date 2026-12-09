// The wallets in this browser, for both of the skill's pages (page.js, grant.js). Wallets announce themselves the way
// EIP-6963 says (MetaMask, Rabby, Coinbase Wallet, Phantom, OKX... each its own), so a person with several picks one
// and the page talks to that one only; a wallet that does not announce is still found as window.ethereum.
//
// ⚠ A wallet's name and icon come from the wallet: the name is set as text, never as markup, and the icon is used only
//   as a data: image (the page's CSP loads nothing else).
const ICON = /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i

/** Calls onChange(list) now and again each time another wallet announces itself. list: [{ provider, name, icon }]. */
export function watchWallets (onChange) {
  const found = []
  const eth = window.ethereum
  const legacy = eth && typeof eth.request === 'function' ? { provider: eth, name: 'Browser wallet', icon: null } : null
  // window.ethereum is one of the announced wallets, or stands in front of one: listed only when none announced.
  const list = () => (found.length ? found.slice() : legacy ? [legacy] : [])
  window.addEventListener('eip6963:announceProvider', (e) => {
    const d = e && e.detail, p = d && d.provider, i = (d && d.info) || {}
    if (!p || typeof p.request !== 'function' || found.some((w) => w.provider === p)) return
    const icon = String(i.icon || '')
    found.push({ provider: p, name: String(i.name || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Wallet', icon: ICON.test(icon) && icon.length < 200000 ? icon : null })
    onChange(list())
  })
  window.dispatchEvent(new Event('eip6963:requestProvider'))
  onChange(list())
}

/** One button per wallet in `box`, the chosen one marked. */
export function renderWallets (box, list, chosen, onPick) {
  box.replaceChildren(...list.map((w) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'wallet' + (w === chosen ? ' chosen' : '')
    if (w.icon) { const img = document.createElement('img'); img.src = w.icon; img.alt = ''; img.width = 20; img.height = 20; b.append(img) }
    b.append(document.createTextNode(w.name))
    b.addEventListener('click', () => onPick(w))
    return b
  }))
}

// The page-side check of a limit before the wallet is asked to give it, shared by the grant page (grant.js) and the
// dashboard (dashboard.js): the server's answer is put to the wallet only if every field is the limit the page shows.
//
// info: { kind: 'allowance' | 'spend_permission', usd, days, spender, usdc, manager }; from: the connected wallet.
const DAY = 86400
const lower = (x) => String(x || '').toLowerCase()
const word = (hex) => String(hex).toLowerCase().replace(/^0x/, '').padStart(64, '0')

export function soundGrant (a, info, from) {
  if (!a || !info) return false
  if (info.kind === 'allowance') {
    const t = a.approve
    const cap = BigInt(Math.round(Number(info.usd) * 1e6))
    return Boolean(t) && lower(t.to) === lower(info.usdc) && t.value === '0' && t.chainId === 8453 &&
      lower(t.data) === '0x095ea7b3' + word(info.spender) + cap.toString(16).padStart(64, '0')
  }
  const d = a.typed, m = d && d.message
  if (!d || !m || d.primaryType !== 'SpendPermission') return false
  const dom = d.domain || {}
  if (dom.name !== 'Spend Permission Manager' || dom.version !== '1' || dom.chainId !== 8453 || lower(dom.verifyingContract) !== lower(info.manager)) return false
  const now = Math.floor(Date.now() / 1000)
  return lower(m.account) === lower(from) && lower(m.spender) === lower(info.spender) && lower(m.token) === lower(info.usdc) &&
    m.allowance === String(Math.round(Number(info.usd) * 1e6)) && m.period === DAY && Math.abs(m.start - now) < 600 &&
    m.end - m.start === Number(info.days) * DAY && m.extraData === '0x' && /^\d{1,77}$/.test(String(m.salt))
}

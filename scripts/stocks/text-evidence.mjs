// scripts/stocks/text-evidence.mjs: what a token's symbol(), name() and decimals() returned, as raw bytes, turned into the
// text and the number (spec item G, docs ASSAY 1.4). A new case says "this token's symbol copies NVDAc" and carries what the
// contract itself answered, the block, and the command that asks it again.
//
// Rules: the bytes stay hex and are never put into our sentences; they are decoded only to compare with the collector's
// text (normalizeUntrusted on both sides). A mismatch does not close the case; it is recorded (matches_collector: false).
// The chain not read: no evidence (the case opens as before). Robinhood's public RPC keeps no old state, so there
// replaying needs an archive node (needs_archive_rpc: true). The reading itself: text-read-all.mjs readCaseEvidence.

/** ABI string (or bytes32) return data to text, for comparison only; null when it is neither. */
export function decodeText (hex) {
  const h = String(hex || '').replace(/^0x/, '')
  if (!h) return null
  try {
    if (h.length >= 128) {
      const off = parseInt(h.slice(0, 64), 16) * 2, len = parseInt(h.slice(off, off + 64), 16)
      if (Number.isFinite(len) && len <= 512 && off + 64 + len * 2 <= h.length) return Buffer.from(h.slice(off + 64, off + 64 + len * 2), 'hex').toString('utf8')
    }
    if (h.length === 64) return Buffer.from(h, 'hex').toString('utf8').replace(/\0+$/, '')
  } catch (_) { /* not text */ }
  return null
}

/** A decimals() return as the uint8 the token lists format takes, or null when it is not one. */
export function decodeDecimals (hex) {
  const h = String(hex || '').replace(/^0x/, '')
  if (h.length !== 64 || !/^[0-9a-f]+$/i.test(h)) return null
  const v = BigInt('0x' + h)
  return v <= 255n ? Number(v) : null
}

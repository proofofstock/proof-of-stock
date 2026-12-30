// @ts-check
// scripts/stocks/logs-limits.mjs: how wide one eth_getLogs may be on a node, for one contract and for several, kept for a
// run and narrowed by what the node itself says.
//
// Why (28.12): the host's keyed drpc.org node takes several contracts in one log query on Robinhood Chain, but only up to
// a number of ADDRESSES TIMES BLOCKS ("eth_getLogs on robinhood is limited to 200000 addresses x blocks and this request
// needs 399604", HTTP 500, code 22), beside its limit of blocks alone ("range over 100000 blocks is not supported"). So a
// window for several contracts is that number divided by how many there are.
// ⚠ A refusal for size is an answer about the window, never about the contracts in it: the caller asks a narrower one, and
//   no contract and no group is held to have failed.
// The buyers' count (impostor-buyers.mjs) and the site's code reader (apps/code-reader.mjs) ask up to a hundred contracts at
// once and take their windows from here too.
// The known values are where a run starts, so it does not spend a refused call to learn them again every hour. A node with
// no known value is asked what it always was, and what it says is kept until the run ends.
import { logsSpanFor, operatorOf, AREA_REFUSED, SPAN_REFUSED } from './rpc-operators.mjs'

/** @typedef {{ span: number, area: number }} LogsLimits  span: blocks in one query; area: addresses x blocks in one query (Infinity: none known) */

/** The most addresses x blocks an operator serves in one eth_getLogs on a chain, as its own refusal says. */
export const OPERATOR_LOGS_AREA = Object.freeze(/** @type {Record<string, Readonly<Record<string, number>>>} */ ({ 'drpc.org': Object.freeze({ robinhood: 200_000 }) }))

/** A limit that leaves a query fewer blocks for each contract than this is not believed: no node a sweep can use serves so
 * little, and kept, it would make every window of the run that small (outside review, 28.12). The window is halved. */
export const LEAST_BLOCKS = 1_000

/** What is known of a node before it is asked. @param {string} chain @param {string} url @param {number} widest the caller's own cap @param {{ own?: boolean, env?: Record<string, string | undefined> }} [opts] as for logsSpanFor @returns {LogsLimits} */
export function logsLimitsFor (chain, url, widest, opts = {}) {
  const op = operatorOf(url)
  return { span: logsSpanFor(chain, url, widest, opts), area: (op && OPERATOR_LOGS_AREA[op]?.[chain]) || Infinity }
}

/** The blocks one query for `addresses` contracts may span: at least one. @param {LogsLimits} limits @param {number} addresses */
export const windowOf = ({ span, area }, addresses) => Math.max(1, Math.min(span, Math.floor(area / Math.max(1, addresses))))

/**
 * Whether a node's refusal of a query for `addresses` contracts names a limit of size. The limit it names is kept in
 * `limits`, which it only ever narrows: a node's word never widens what is known, and one under LEAST_BLOCKS is not kept.
 * @param {LogsLimits} limits @param {unknown} words @param {number} [addresses]
 */
export function learnLimits (limits, words, addresses = 1) {
  const area = AREA_REFUSED.exec(String(words)), span = SPAN_REFUSED.exec(String(words))
  if (area && Number(area[1]) >= LEAST_BLOCKS * addresses) limits.area = Math.min(limits.area, Number(area[1]))
  if (span && Number(span[1]) >= LEAST_BLOCKS) limits.span = Math.min(limits.span, Number(span[1]))
  return Boolean(area || span)
}

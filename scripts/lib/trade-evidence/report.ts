// scripts/lib/trade-evidence/report.ts: from what was read to a report: one line per question, one conclusion out of a
// closed list, and what none of it shows. Pure: no file, no network, no clock.
//
// ⚠ "WHOSE REQUEST THIS WAS IS NOT PROVEN" STANDS BESIDE EVERY CONCLUSION, the good one included. An answer is about a
//   token, not a buyer, so anybody can hold a genuine one up against somebody else's transaction.
// ⚠ A GAP IS NEVER A YES. A conclusion other than cannot_tell needs every fact it rests on read and confirmed.
// ⚠ AN ANSWER WITHOUT STANDING PROVES NO TIME. The times in an unsigned receipt, or one signed by a test key, are the
//   word of whoever holds the file: they can show it was not in time, never that it was.
import type { Answer, ChainRead, Finding, ReadAnswer, TxFacts, Word } from './types.ts'
import type { Trade } from './trade.ts'

export const FORMAT = 'proofofstock-trade-evidence/0'
export const WHOSE_REQUEST = 'Whose request this was is not proven.'
export const EARLY = 'An early step of a tool still being built: its wording, its fields and its exit codes may change.'
/** How far apart two honest clocks may be, as everywhere else in the signed formats (signed-verdict.mjs MAX_SKEW_S). */
export const CLOCK_SKEW_S = 30

export type OutcomeId = 'allowed_before_trade' | 'answer_not_intact' | 'answer_not_in_time' | 'issuer_not_shown' | 'cannot_tell' | 'received_payment_not_shown' | 'token_not_received' | 'answer_did_not_allow'
/** The closed list. 0 to 4 mean what they mean in receipt-check.mjs and verdict-check.mjs; append only. What a wallet did
 *  is said as it was seen, "received" and "gave money", never as "bought": a loan can look the same. */
export const OUTCOMES: Readonly<Record<OutcomeId, { exit: number, says: string }>> = Object.freeze({
  allowed_before_trade: { exit: 0, says: 'Proof of Stock had signed an answer that allowed buying this token before this transaction, and it was still valid. In the transaction an address received the token and gave money.' },
  answer_not_intact: { exit: 1, says: 'The answer file does not hold: it was changed, is malformed, breaks a rule of its format, or its key was revoked.' },
  answer_not_in_time: { exit: 2, says: 'The answer does not cover this transaction: it was issued after it, or had already expired.' },
  issuer_not_shown: { exit: 3, says: 'Nothing with standing shows that Proof of Stock issued this answer, so this is not evidence that it did.' },
  cannot_tell: { exit: 4, says: 'Cannot tell: something this rests on is missing or was not confirmed.' },
  received_payment_not_shown: { exit: 5, says: 'Proof of Stock had signed an answer that allowed buying this token before this transaction. An address received the token, but that it gave money for it is not shown.' },
  token_not_received: { exit: 6, says: 'This transaction did not bring this token to the wallet named, or to any wallet it shows.' },
  answer_did_not_allow: { exit: 7, says: 'Proof of Stock had signed an answer about this token before this transaction, and that answer did not allow a buy. An address received the token all the same.' },
})
/** Beside the conclusion when the nodes are not this tool's own choice. */
export const OWN_NODES = 'The nodes were chosen by whoever ran this tool. What it says about the transaction is the word of those nodes and nothing more, so the conclusion is never a yes.'

export type LineId = 'intact' | 'issued' | 'transaction' | 'received' | 'paid' | 'in_time' | 'allowed'
export interface Line extends Finding { id: LineId, question: string }
export interface Report {
  format: string, note: string, outcome: OutcomeId, exit: number, conclusion: string, whose_request: string
  /** Said right under the conclusion whenever our issue of the answer is not shown. */
  standing: string | null
  /** Who chose the nodes the transaction was read from, and what that means when it was not this tool. */
  nodes: 'this_tools_list' | 'chosen_by_the_user'
  nodes_note: string | null
  made_at: string
  answer: { kind: string, id: string, chain: string, token: string } | null
  transaction: string
  lines: Line[]
  said: string[]
  limits: string[]
}

export interface Parts {
  read: ReadAnswer
  chain: ChainRead | null
  trade: Trade | null
  hash: string
  /** The nodes were chosen by whoever runs the tool, not from its own list. */
  ownNodes: boolean
  nowS: number
}

/** A time as people read it, always UTC. */
export const utc = (s: number): string => new Date(s * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC')
const span = (s: number): string => (s < 120 ? `${s} s` : s < 7200 ? `${Math.floor(s / 60)} min` : s < 172800 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} days`)
const CHAIN_WORDS = Object.freeze({ base: 'Base', robinhood: 'Robinhood Chain' })
const NODE_WORDS = Object.freeze({ no_answer: 'did not answer', wrong_chain: 'is on another chain', malformed: 'gave an answer that does not parse', not_found: 'does not have the transaction', too_large: 'gave more than this tool reads' })

function transactionLine (chain: ChainRead | null, answer: Answer | null, ownNodes: boolean): Finding {
  if (!chain || !answer) return { word: 'cannot_tell', reason: 'not_asked', evidence: ['Not looked at: the answer file does not hold, so no node was asked.'] }
  if (!chain.ok) {
    const why = {
      too_few_nodes: chain.operators.length ? `Only ${chain.operators[0]} gave this transaction, and one node is not enough.` : 'Two nodes run by different operators did not both answer.',
      not_found: 'The nodes do not have this transaction. It may be on another chain, or older than free nodes keep: this does not show that it does not exist.',
      nodes_disagree: `Two nodes gave different facts about it (${chain.operators.join(', ')}). Neither is believed.`,
      out_of_time: 'The nodes took too long.',
    }[chain.reason]
    return { word: 'cannot_tell', reason: chain.reason, evidence: [why, ...(chain.errors.length ? [chain.errors.map((e) => `${e.operator} ${NODE_WORDS[e.code]}`).join('; ') + '.'] : [])] }
  }
  const f = chain.facts, where = `block ${f.block} on ${CHAIN_WORDS[answer.chain]}, the same from two operators' nodes (${chain.operators.join(', ')})`
  if (!f.final) return { word: 'cannot_tell', reason: 'not_final', evidence: [`It is in ${where}, but the block is not final yet and could still change. Run this again in half an hour.`] }
  if (!f.succeeded) return { word: 'no', reason: 'failed', evidence: [`It is in ${where}, and it failed.`] }
  if (ownNodes) return { word: 'cannot_tell', reason: 'own_nodes', evidence: [`They say it succeeded in ${where}, and that the block is final. No node of this tool's own list was asked.`] }
  return { word: 'yes', reason: 'final', evidence: [`It succeeded in ${where}. The block is final.`] }
}

/** Was the answer issued before the block and valid at it, by the clocks and by the order of the blocks. */
export function timeLine (answer: Answer | null, f: TxFacts | null, standing: boolean): Finding {
  const cannot = (reason: string, ...evidence: string[]): Finding => ({ word: 'cannot_tell', reason, evidence })
  if (!answer || !f) return cannot('not_read', 'Not looked at: the answer or the transaction was not read, or the transaction is not final.')
  const { issuedAt, validUntil } = answer
  if (issuedAt === null || validUntil === null) return cannot('no_times', 'The answer does not say when it was issued or until when it was valid.')
  const whose = standing ? 'Proof of Stock\'s clock, inside the signature' : answer.signer ? 'the clock of whoever holds the signing key' : 'the word of whoever holds the file'
  const times = [`Issued ${utc(issuedAt)}, valid until ${utc(validUntil)}: ${whose}.`, `The block's time is ${utc(f.blockTime)}: the clock of the chain's sequencer.`]
  const no = (reason: string, why: string): Finding => ({ word: 'no', reason, evidence: [...times, why] })
  if (issuedAt > f.blockTime + CLOCK_SKEW_S) return no('issued_after', 'The answer was issued after the transaction.')
  // An answer that names a block was made when that block was already there, and the transaction inside it too.
  if (answer.block !== null && answer.block >= f.block) return no('later_block', `The answer names block ${answer.block}, which is ${answer.block === f.block ? 'the transaction\'s own' : 'later than the transaction\'s'}, so it was made after it.`)
  if (f.blockTime > validUntil + CLOCK_SKEW_S) return no('expired', `The answer had expired ${span(f.blockTime - validUntil)} before the transaction.`)
  if (!standing) return cannot('holders_word', ...times, 'Nothing shows who wrote the first two times, so whether they fit proves nothing.')
  // A signed verdict names a block by its hash, which nobody knows before that block exists: the chain's own order.
  if (!f.answerBlock || f.answerBlock.hash !== answer.blockHash) return cannot('answer_block_not_on_chain', ...times, 'The block the answer names is not on the chain as these nodes see it.')
  if (f.answerBlock.time > issuedAt + CLOCK_SKEW_S) return cannot('clocks_disagree', ...times, 'The block the answer names is later than the answer\'s own time, so one of the clocks is wrong.')
  // The answer cannot be older than the block it names, whatever our clock said.
  const gap = f.blockTime - Math.max(issuedAt, f.answerBlock.time), left = validUntil - f.blockTime
  if (gap <= 0 || left < 0) return cannot('clocks_too_close', ...times, `The times are within ${CLOCK_SKEW_S} s of the limit, and two clocks can differ by that much.`)
  const order = `The block the answer names, ${answer.block}, is on the chain and before the transaction's.`
  if (gap < CLOCK_SKEW_S || left < CLOCK_SKEW_S) return { word: 'yes', reason: 'in_time_by_two_clocks', evidence: [...times, `${gap < CLOCK_SKEW_S ? `Only ${gap} s between them` : `Only ${left} s before it ran out`}, so this rests on two clocks agreeing. ${order}`] }
  return { word: 'yes', reason: 'in_time', evidence: [...times, `${span(gap)} between them. ${order}`] }
}
/** Added to a conclusion that rests on the time, when the time rests on two clocks. */
export const TWO_CLOCKS = 'This rests on two clocks agreeing: the times are less than 30 seconds apart.'

function allowedLine (answer: Answer | null, ours: boolean): Finding {
  if (!answer) return { word: 'cannot_tell', reason: 'not_read', evidence: ['The answer was not read.'] }
  if (answer.action === null) return { word: 'no', reason: 'receipt_carries_no_go_ahead', evidence: ['A receipt says whether the address was on the issuer\'s list. That alone is not a go-ahead to buy.'] }
  // A yes here would read as ours, and it is not shown to be.
  if (answer.action === 'buy_ok' && !ours) return { word: 'cannot_tell', reason: 'not_shown_to_be_ours', evidence: ['The file says buy_ok. That Proof of Stock said it is not shown.'] }
  return answer.action === 'buy_ok'
    ? { word: 'yes', reason: 'buy_ok', evidence: ['Its action is buy_ok.'] }
    : { word: 'no', reason: 'other_action', evidence: [`Its action is ${answer.action}, not buy_ok.`] }
}

const VERDICT_WORDS: Readonly<Record<string, string>> = Object.freeze({
  listed: 'listed: the address was on the issuer\'s list', not_listed: 'not_listed: the address was not on the issuer lists read',
  impostor: 'impostor: not listed, and it copies a listed token', unknown: 'unknown: no verdict was given',
})

/** What the answer said, quoted: only values that passed a strict form. */
function saidBy (a: Answer | null): string[] {
  if (!a) return []
  const out = [`verdict: ${VERDICT_WORDS[a.verdict] ?? 'not a known word'}`]
  if (a.symbol) out.push(`symbol, as the file writes it: ${a.symbol}`)
  out.push(a.action === null ? 'action: none, a receipt carries no action' : `action: ${a.action} (code ${a.code})`)
  out.push(a.kind !== 'signed_verdict' ? 'policy: none, a receipt names no policy' : a.policyHash ? `policy: only its hash is in the answer, ${a.policyHash}` : 'policy: none was named')
  if (a.requestNonce) out.push(`request nonce: ${a.requestNonce}, chosen by whoever asked. It does not say who that was`)
  return out
}

/** The conclusion: the definite faults first, worst first, then the gaps, then what is true and still not a yes. */
export function conclude (w: Readonly<Record<LineId, { word: Word, reason: string }>>): OutcomeId {
  if (w.intact.word === 'no') return 'answer_not_intact'
  if (w.transaction.word === 'no' || w.received.word === 'no') return 'token_not_received'
  if (w.in_time.word === 'no') return 'answer_not_in_time'
  if (w.transaction.word !== 'yes' || w.received.word !== 'yes') return 'cannot_tell'
  if (['unsigned', 'unknown_key', 'test_key', 'own_key_file'].includes(w.issued.reason)) return 'issuer_not_shown'
  if (w.intact.word !== 'yes' || w.issued.word !== 'yes' || w.in_time.word !== 'yes') return 'cannot_tell'
  // What our answer said comes before what the wallet gave: a refusal is never hidden behind an open question.
  if (w.allowed.word !== 'yes') return w.allowed.word === 'no' ? 'answer_did_not_allow' : 'cannot_tell'
  if (w.paid.word !== 'yes') return 'received_payment_not_shown'
  return 'allowed_before_trade'
}

export function makeReport ({ read, chain, trade, hash, ownNodes, nowS }: Parts): Report {
  const { answer } = read
  // A transaction that is not final can still be undone: what it did, and when, is not a fact yet.
  const facts = chain && chain.ok && chain.facts.final ? chain.facts : null
  const signedByUs = read.issued.word === 'yes'
  const unread = { word: 'cannot_tell' as const, reason: 'not_read', evidence: ['Not looked at: the transaction was not read, or is not final.'] }
  const line = (id: LineId, question: string, f: Finding): Line => ({ id, question, word: f.word, reason: f.reason, evidence: f.evidence })
  const received: Finding = trade && facts ? trade.received : unread
  const lines = [
    line('intact', 'Is the answer file intact?', read.intact),
    line('issued', 'Is it shown that Proof of Stock issued it?', read.issued),
    line('transaction', 'Did the transaction succeed, and is it final?', transactionLine(chain, answer, ownNodes)),
    line('received', 'Did it bring this token to a wallet?', received),
    line('paid', 'Did that wallet give money in the same transaction?', trade && facts ? trade.paid : unread),
    line('in_time', 'Was the answer issued before that, and still valid?', timeLine(answer, facts, signedByUs)),
    line('allowed', 'Did the answer allow a buy?', allowedLine(answer, signedByUs)),
  ]
  const outcome = conclude(Object.fromEntries(lines.map((l) => [l.id, l])) as unknown as Record<LineId, Line>)
  const byClocks = ['allowed_before_trade', 'received_payment_not_shown', 'answer_did_not_allow'].includes(outcome) && lines.some((l) => l.reason === 'in_time_by_two_clocks')
  const limits = [
    'This shows that an answer existed. It does not show that the agent, or anyone, read it.',
    'It does not show that the answer was right, or that buying was a good idea.',
    'An answer is about a token, not a buyer. Anyone who has the file can hold it up against somebody else\'s transaction.',
    'It does not show what the money was for, or who is behind the addresses on either side: one person can hold both.',
    'A loan repaid with the token handed back can look like a purchase. So can taking the token out of one liquidity position while adding money to another.',
    'Money is read from token transfers and from ETH sent with the transaction. ETH that moves inside it does not show.',
    'This report is not signed, and anyone can write one like it. To rely on it, run the tool yourself on the same file and transaction.',
  ]
  if (!signedByUs || answer?.verdict !== 'listed') limits.push('A token contract writes its own transfer logs. One that is not on an issuer\'s list can write whatever it likes.')
  return {
    format: FORMAT, note: EARLY, outcome, exit: OUTCOMES[outcome].exit, conclusion: byClocks ? `${OUTCOMES[outcome].says} ${TWO_CLOCKS}` : OUTCOMES[outcome].says, whose_request: WHOSE_REQUEST,
    standing: signedByUs ? null : read.issued.reason === 'not_asked' ? 'It is not shown that Proof of Stock issued this answer.' : `It is not shown that Proof of Stock issued this answer. ${read.issued.evidence[0]}`,
    nodes: ownNodes ? 'chosen_by_the_user' : 'this_tools_list', nodes_note: ownNodes ? OWN_NODES : null,
    made_at: new Date(nowS * 1000).toISOString(),
    answer: answer ? { kind: answer.kind, id: answer.id, chain: answer.chain, token: answer.token } : null,
    transaction: hash, lines, said: saidBy(answer), limits,
  }
}

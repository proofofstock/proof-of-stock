// scripts/lib/trade-evidence/types.ts: the words the trade evidence tool uses, and nothing that runs.
//
// Every question gets one of three answers. "cannot_tell" is the answer whenever something is missing, unread or
// unconfirmed: a gap never turns into a yes.

export type Word = 'yes' | 'no' | 'cannot_tell'
export type ChainName = 'base' | 'robinhood'

/** One answer to one question: the word, a closed code for why, and the evidence in our own words. */
export interface Finding<Reason extends string = string> { word: Word, reason: Reason, evidence: string[] }

export type IntactReason = 'holds' | 'changed_or_malformed' | 'rule_broken' | 'key_revoked' | 'not_by_named_key' | 'clock_behind' | 'key_file_not_read' | 'signer_unknown' | 'file_not_read' | 'format_not_read' | 'two_answers'
export type IssuedReason = 'signed' | 'unsigned' | 'unknown_key' | 'test_key' | 'own_key_file' | 'key_file_not_read' | 'not_asked'

export type AnswerKind = 'receipt' | 'attested_receipt' | 'signed_verdict'

/** What a saved answer says, every field already checked for its form. Times are whole unix seconds. */
export interface Answer {
  kind: AnswerKind
  chain: ChainName
  token: string
  /** Rounded up to a whole second, so rounding can only make an answer look later. */
  issuedAt: number | null
  /** Rounded down, so rounding can only make it look shorter-lived. */
  validUntil: number | null
  block: number | null
  /** Only a signed verdict carries the hash of the block it was made at. */
  blockHash: string | null
  verdict: string
  code: string | null
  action: string | null
  policyHash: string | null
  requestNonce: string | null
  symbol: string | null
  /** The receipt's own SHA-256, or the digest the signature is over. */
  id: string
  signer: string | null
}

export interface ReadAnswer { intact: Finding<IntactReason>, issued: Finding<IssuedReason>, answer: Answer | null }

export interface Log { address: string, topics: string[], data: string }

/** The facts about one transaction, as one node gave them, parsed strictly. */
export interface TxFacts {
  succeeded: boolean
  block: number
  blockHash: string
  blockTime: number
  from: string
  to: string | null
  value: bigint
  logs: Log[]
  final: boolean
  /** The block the answer names, as the chain has it: null when the node has no such block. */
  answerBlock: { hash: string, time: number } | null
}

export type NodeError = 'no_answer' | 'wrong_chain' | 'malformed' | 'not_found' | 'too_large'
export type ChainReason = 'too_few_nodes' | 'not_found' | 'nodes_disagree' | 'out_of_time'
export type ChainRead =
  | { ok: true, facts: TxFacts, operators: string[] }
  | { ok: false, reason: ChainReason, operators: string[], errors: { operator: string, code: NodeError }[] }

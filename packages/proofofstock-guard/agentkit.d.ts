// Types for @proofofstock/guard/agentkit.
import type { GuardOptions, Guard } from './index.js'

export declare const ACTION_NAME: 'check_stock_token_before_buy'
export declare const ACTION_DESCRIPTION: string
export declare const ACTION_INPUT_SCHEMA: Readonly<Record<string, unknown>>
export declare const BUY_ACTION_NAME: 'buy_stock_token'
export declare const BUY_ACTION_DESCRIPTION: string
export declare const BUY_INPUT_SCHEMA: Readonly<Record<string, unknown>>

/** What a model may send; anything else is dropped. */
export interface ActionInput {
  chain: 'base' | 'robinhood'
  tokenAddress: string
  claimedSymbol?: string
  /** The dollars of this buy. Required by the buy, and by the check when the guard has a policy. */
  usd?: number
}

export interface Action {
  name: string
  description: string
  inputSchema: Readonly<Record<string, unknown>>
  guard: Guard
  /** A short text for the model, starting with ALLOW or REFUSE. Never throws. */
  invoke (args: ActionInput): Promise<string>
}

/** The check as an action. On its own it is advisory: nothing ties a later swap to what it checked. */
export declare function guardAction (guardOptions?: GuardOptions): Action

/** What the host's swap answers. */
export type SwapResult =
  /** Made: recorded against the day; the model is told BOUGHT. */
  | { ok: true, txHash?: string, summary?: string }
  /** Never broadcast, so nothing can have been spent: the hold is given back; the model is told NOT BOUGHT. */
  | { ok: false, sent: false }
  /**
   * Anything else (a throw too, or sent without ok) may have been sent: recorded against the day as spent, and the
   * model is told OUTCOME UNKNOWN, do not retry, check the wallet.
   */
  | { ok?: boolean, sent?: boolean, txHash?: string }

/** The host's swap of exactly the contract and dollars checked. */
export type Swap = (buy: { chain: 'base' | 'robinhood', tokenAddress: string, usd: number }) => Promise<SwapResult>

/**
 * The buy as an action: the guard is asked about this buy's own contract and dollars, and swap is called only on an
 * allow, with exactly those. An unknown is refused here even with failOpen. The text starts with BOUGHT, REFUSE,
 * NOT BOUGHT or OUTCOME UNKNOWN.
 */
export declare function buyAction (guardOptions: GuardOptions | undefined, o: { swap: Swap }): Action

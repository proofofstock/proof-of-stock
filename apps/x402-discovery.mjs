// apps/x402-discovery.mjs: how the paid pass is described to x402 catalogues (22.11, owner: x402 v2 for x402scan).
//
// Two documents about the paid routes:
//   - the Bazaar extension (x402 v2, specs/extensions/bazaar.md in coinbase/x402), sent inside the 402 of GET /api/pass:
//     what to call and what comes back, so a catalogue or an agent knows the route without reading our docs;
//   - /openapi.json, the first place x402scan looks (Merit-Systems/x402scan docs/DISCOVERY.md): each paid route
//     (/api/pass, /api/history/series), its price in x-payment-info, and its 402.
// /openapi.json also lists the main free routes (outside audit, 07.12: a description that names only the pass reads
// as if the pass were the API). Each free operation carries `security: []`, which x402scan reads as free and skips
// without probing (its integration spec, "Free (Unprotected) Endpoints"); without it a free route would be probed for a
// 402, answer 200 and be marked failed. Every route and field is in /docs/reference/http-api.md and /llms.txt.
//
// What x402scan reads (its discovery library, @agentcash/discovery, and apps/scan/src/lib in Merit-Systems/x402scan,
// read 08.12): a route is listed only when a stranger's request is answered 402, so a route free under a rate limit is
// never a resource there, however it is declared. The input schema is
// extensions.bazaar.schema.properties.input.properties.body or .queryParams of the 402, else the OpenAPI operation's
// parameters or requestBody; a paid route with neither is refused ("Missing input schema"), which is why the pass, a GET
// that takes nothing, declares an empty query. x-payment-info.protocols is a list of objects ({ x402: {} }); a list of
// strings fails its schema. The server's description on x402scan is not taken from here: it is the page's own
// <meta name="description">, scraped from the origin at registration (evm/core/stocks/page-meta.mjs).

import { SERIES_CREDITS_PER_PASS, SERIES_AGE_RULE } from './stocks-series.mjs'
import { ADDRESSES_PER_UNIT } from './stocks-mcp-http.mjs'
import { OBO_MIN_CHARS, OBO_MAX_CHARS, OBO_NOT_COUNTED, OBO_STATUS_HEADER, OBO_IGNORED, headerName } from './on-behalf-log.mjs'
import { PAID_VERIFY_BATCH, KEY_SERIES_WINDOW_MIN, KEY_OPENS_PASS } from './key-opens.mjs'
import { KEY_TERMS_ANY_STATE, KEY_CONTACT, PUBLIC_WINDOW_DAYS } from './stocks-impostors-public.mjs'
import { SOLD_UNITS_PER_MINUTE, SOLD_KEY_DAYS } from './partner-keys.mjs'
import { chainsFor, isChain } from '../evm/core/stocks/chains.mjs'
import { BASE58_KEY_SHAPE } from '../evm/core/stocks/base58.mjs'

/** The one public contact, the address on every page and in security.txt. */
export const CONTACT_EMAIL = 'hello@proofofstock.com'

/** What GET /api/pass answers once paid, as the example both documents show. */
export function passExample ({ passMinutes, passRate }) {
  return { pass: { active: true, until: '2026-11-22T12:10:00.000Z', minutes: passMinutes, units_per_minute: passRate } }
}

/** A query that takes nothing: what x402scan needs to see as the input of a GET with no parameters. */
const NO_QUERY = Object.freeze({ type: 'object', properties: {}, additionalProperties: false })

const PASS_OUTPUT_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    pass: {
      type: 'object',
      properties: {
        active: { type: 'boolean' },
        until: { type: 'string', format: 'date-time', description: 'when the pass ends (UTC)' },
        minutes: { type: 'integer', description: 'how long a pass lasts' },
        units_per_minute: { type: 'integer', description: 'the rate limit while the pass is live, in units a minute' },
      },
      required: ['active', 'until', 'minutes', 'units_per_minute'],
    },
  },
  required: ['pass'],
})

/** The x402 v2 Bazaar extension for GET /api/pass: no input, a JSON pass back. */
export function passBazaar ({ passMinutes, passRate }) {
  return {
    bazaar: {
      info: {
        input: { type: 'http', method: 'GET' },
        output: { type: 'json', example: passExample({ passMinutes, passRate }) },
      },
      schema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          input: {
            type: 'object',
            properties: { type: { type: 'string', const: 'http' }, method: { type: 'string', enum: ['GET'] }, queryParams: NO_QUERY },
            required: ['type', 'method'],
            additionalProperties: false,
          },
          output: { type: 'object', properties: { type: { type: 'string' }, example: PASS_OUTPUT_SCHEMA }, required: ['type'] },
        },
        required: ['input'],
      },
    },
  }
}

/**
 * The x402 v2 Bazaar extension for GET /api/key30: a GET with no query, and the key back once in a JSON body, with how
 * to use it: the key alone opens nothing, a session from the paying wallet does (owner, 19.12). Only the
 * description of the call; the price and the payee are the key30 offer's own. Kept short: the whole offer rides in the
 * PAYMENT-REQUIRED header, which nginx reads in 4 KB.
 */
/** The key's call takes no query at all, as the pass's (NO_QUERY). */
const KEY30_QUERY = NO_QUERY
export function key30Bazaar () {
  return {
    bazaar: {
      info: {
        input: { method: 'GET', type: 'http' },
        output: { type: 'json', example: { key: 'pos_pk_…', valid_days: 30, ref: '<32 hex>', session: 'POST /api/key30/session, key in X-POS-Key, no body: {nonce,message}; personal_sign it with the paying wallet (no contract wallets); POST {nonce,signature}: {session} for X-POS-Key, 1 h; another client is a takeover' } },
      },
      schema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          input: {
            type: 'object',
            properties: { type: { type: 'string', const: 'http' }, method: { type: 'string', enum: ['GET'] }, queryParams: KEY30_QUERY },
            required: ['type', 'method'],
            additionalProperties: false,
          },
          output: { type: 'object', properties: { type: { type: 'string' }, example: { type: 'object', required: ['key', 'valid_days', 'ref', 'session'] } }, required: ['type'] },
        },
        required: ['input'],
      },
    },
  }
}

/**
 * The x402 v2 Bazaar extension for GET /api/history/series: a GET whose query names the chain, the token and the days,
 * and a JSON series back. Only the description of the call; the price, the payee and the payment are the pass's own.
 */
export function seriesBazaar () {
  const query = {
    type: 'object',
    properties: {
      chain: { type: 'string', enum: [...chainsFor('peg')] },
      token: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
      from: { type: 'string', format: 'date' },
      to: { type: 'string', format: 'date' },
      interval: { type: 'string', enum: ['day', 'hour'] },
    },
    required: ['chain', 'token', 'from'],
    additionalProperties: false,
  }
  return {
    bazaar: {
      info: {
        input: { type: 'http', method: 'GET', queryParams: { chain: 'base', token: EXAMPLE_TOKEN, from: '2026-11-10', to: '2026-11-16', interval: 'day' } },
        // Kept short: the whole offer rides in the PAYMENT-REQUIRED header, which nginx reads in 4 KB (stocks-web.mjs passGate).
        output: { type: 'json', example: { symbol: 'NVDAc', interval: 'day', points: [], credits: { cost: 7, left: 24, per_pass: 31 } } },
      },
      schema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          input: {
            type: 'object',
            properties: { type: { type: 'string', const: 'http' }, method: { type: 'string', enum: ['GET'] }, queryParams: query },
            required: ['type', 'method', 'queryParams'],
            additionalProperties: false,
          },
          output: { type: 'object', properties: { type: { type: 'string' }, example: { type: 'object' } }, required: ['type'] },
        },
        required: ['input'],
      },
    },
  }
}

// Each route advertises the chains of its own capability, never a shared list: a chain that can verify but not yet
// simulate must not be offered on /api/simulate, where the parser and the MCP tool refuse it.
/** @param {import('../evm/core/stocks/chains.mjs').Capability} cap */
export const chainParam = (cap) => Object.freeze({ name: 'chain', in: 'query', required: true, schema: { type: 'string', enum: [...chainsFor(cap)] }, example: 'base' })
const ADDRESS = Object.freeze({ type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' })
/** An address as /verify takes it: base58 too, while Solana is served. */
const VERIFY_ADDRESS = isChain('solana') ? Object.freeze({ type: 'string', pattern: `^(0x[0-9a-fA-F]{40}|${BASE58_KEY_SHAPE})$` }) : ADDRESS
const USD = Object.freeze({ type: 'number', minimum: 1, maximum: 1000000 })
// The token the examples name: NVDAc on Base, the issuer's own contract.
export const EXAMPLE_TOKEN = '0xb20000000000000000000078ee7ce2fe4908108c'
const answer = (description) => ({ description, content: { 'application/json': { schema: { type: 'object' } } } })
const ERRORS = Object.freeze({
  400: { description: 'Bad input: { "error": "<what is wrong>" }' },
  429: { description: 'Over the free rate: { "error": ... } with Retry-After; where passes are sold, a 402 that offers one' },
  503: { description: 'No verdict: the issuer list is not loaded, is stale, or holds this record; never "not listed"' },
})
/** One free GET: no payment and no key. `security: []` is what tells x402scan not to probe it for a 402. */
const freeGet = ({ operationId, summary, description, parameters, docs }) => ({
  get: {
    operationId, summary, description, tags: ['Verification'], security: [], parameters, externalDocs: { url: docs },
    responses: { 200: answer('The answer'), ...ERRORS },
  },
})

/**
 * What Proof of Stock is, for a catalogue: infrastructure for AI agents buying tokenized stocks. Every number comes from
 * the server's own configuration: the price, the pass and the free rate.
 */
/** Where the 30-day key is had: bought at its route while it is on sale, else by writing to us. */
const keyHowOf = (keySale) => keySale
  ? `, at ${SOLD_UNITS_PER_MINUTE} units a minute shared by every address it is used from: buy it at GET ${keySale.path} over x402 for ${keySale.usd} USDC${keySale.testnet ? ' (Base Sepolia test network, test USDC)' : ''}`
  : `; it is not on sale yet: write to ${KEY_CONTACT}`

export function infraDescription ({ origin, priceUsd, passMinutes, passRate, freeRate, keySale = null, passLifts = true }) {
  return `Tokenized stock (RWA) pre-trade infrastructure for AI agents, on Base and Robinhood Chain. Issuer verification: is this contract the issuer's own token (Coinbase, Robinhood) or a look-alike, and how far is its price from the issuer's. simulate_buy: a live quote for a USD size and an unsigned dry run of the swap; nothing is signed or sent. check_before_buy: allow, deny or unknown under your policy, with each rule's evidence. Free at ${freeRate} units a minute; ${passLifts ? `a pass lifts that to ${passRate} units a minute for ${passMinutes} minutes, for ${priceUsd} USDC on Base over x402, and with it History:` : `as much as a pass gives, so for now no pass is sold for its rate; History is sold with a pass, for ${priceUsd} USDC on Base over x402:`} ${SERIES_CREDITS_PER_PASS} series credits of one token's recorded premium and depth (GET /api/history/series). Impostor case events older than ${PUBLIC_WINDOW_DAYS} days need a 30-day key, a partner key sent in the X-POS-Key header${keyHowOf(keySale)}. The pass does not open them. ${KEY_OPENS_PASS} The API: ${origin}/docs/reference/http-api.md.`
}

/** The x-guidance line: which route first, and when to pay. */
function guidanceOf ({ priceUsd, passMinutes, passRate, freeRate, keySale = null, passLifts = true }) {
  return `Before an agent buys a tokenized stock: GET /api/check_before_buy (or /verify for the issuer check alone), then GET /api/simulate for a quote at your size. ${passLifts ? `These are free at ${freeRate} units a minute and answer 402 with an x402 offer once the minute is spent. GET /api/pass buys a ${passMinutes}-minute pass at ${passRate} units a minute for ${priceUsd} USDC on Base;` : `These are free at ${freeRate} units a minute, as much as a pass gives, so for now no pass is sold for its rate and past the minute they answer 429;`} History, GET /api/history/series, is ${SERIES_CREDITS_PER_PASS} series credits of one token's recorded premium and depth for ${passLifts ? 'the same ' : ''}${priceUsd} USDC, sold with a pass. Impostor case events older than ${PUBLIC_WINDOW_DAYS} days (GET /api/history/cases with an older since, or any until) need a 30-day key, a partner key sent in the X-POS-Key header${keyHowOf(keySale)}. The pass does not open them.`
}

/** /openapi.json: the paid routes with their price and 402, and the main free routes, for catalogues that read OpenAPI first. */
export function openApiOf ({ origin, priceUsd, passMinutes, passRate, freeRate, version, keySale = null, passLifts = true }) {
  // One price for both paid routes: what a pass costs, the one thing either of them sells. Protocols as objects, the
  // shape x402scan's schema reads (a list of strings fails it and the price is lost with it).
  const paymentInfo = { protocols: [{ x402: {} }], price: { mode: 'fixed', currency: 'USD', amount: String(priceUsd) } }
  const doc = {
    openapi: '3.1.0',
    info: {
      title: 'Proof of Stock',
      version: String(version || '0'),
      // x402scan reads the contact email to verify ownership and to let users reach the provider (22.11).
      contact: { name: 'Proof of Stock', email: CONTACT_EMAIL, url: origin },
      // The terms page (docs/legal.md as a page): catalogues such as x402-list check for one.
      termsOfService: `${origin}/terms`,
      description: infraDescription({ origin, priceUsd, passMinutes, passRate, freeRate, keySale, passLifts }),
      // How an agent should use the routes, in a line each (x402scan's spec lists info.x-guidance at the top level).
      'x-guidance': guidanceOf({ priceUsd, passMinutes, passRate, freeRate, keySale, passLifts }),
    },
    servers: [{ url: origin }],
    tags: [{ name: 'RWA', description: 'Tokenized real-world assets: stock tokens' }, { name: 'Verification', description: "Is this token the issuer's own, or a look-alike?" }],
    paths: {
      '/verify': freeGet({
        operationId: 'verify',
        summary: "Is this exact contract on the issuer's own list for this chain?",
        description: 'Free: 1 unit of the rate limit, a batch one unit per ' + ADDRESSES_PER_UNIT + ' addresses. listed: false means not on this issuer\'s list, never "fake"; a look-alike carries impostor.',
        parameters: [
          chainParam('verify'),
          { name: 'address', in: 'query', schema: VERIFY_ADDRESS, example: EXAMPLE_TOKEN, description: 'one address; or addresses' },
          { name: 'addresses', in: 'query', schema: { type: 'string' }, description: `up to 50 comma-separated addresses, free; up to ${PAID_VERIFY_BATCH} with a pass or a key that opens what a pass opens (X-POS-Key)` },
          { name: 'receipt', in: 'query', schema: { type: 'string', enum: ['1'] }, description: 'with address: add a receipt to keep' },
        ],
        docs: `${origin}/docs/reference/http-api.md#route-verify`,
      }),
      '/api/passport': freeGet({
        operationId: 'passport',
        summary: "One token's passport: the verdict, the issuer's reference price and the premium over it, depth, transfer rules",
        description: 'Free: 3 units of the rate limit.',
        parameters: [
          chainParam('passport'),
          { name: 'address', in: 'query', required: true, schema: ADDRESS, example: EXAMPLE_TOKEN },
          { name: 'hours', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 24 }, description: 'the window of the series, 1 to 24 (default 24)' },
          { name: 'series', in: 'query', schema: { type: 'string', enum: ['1'] }, description: 'include the chart points' },
        ],
        docs: `${origin}/docs/reference/http-api.md#route-passport`,
      }),
      '/api/simulate': freeGet({
        operationId: 'simulateBuy',
        summary: 'What a dollar amount of a stock token would get right now: a live quote, the premium, the sell-back. Nothing is signed or sent',
        description: 'Free: 10 units of the rate limit. A token not on the issuer\'s list is refused and never quoted. With a wallet, for a dry run of the swap, POST a JSON body instead: a wallet is never taken in the URL.',
        parameters: [
          chainParam('simulate'),
          { name: 'token', in: 'query', required: true, schema: { type: 'string' }, example: EXAMPLE_TOKEN, description: 'a contract address, or a ticker that matches exactly one listed token' },
          { name: 'usd', in: 'query', required: true, schema: USD, example: 25 },
          { name: 'slippage_bps', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500 } },
          { name: 'max_premium', in: 'query', schema: { type: 'number', minimum: 0, maximum: 0.5 } },
        ],
        docs: `${origin}/docs/reference/http-api.md#route-simulate`,
      }),
      '/api/check_before_buy': freeGet({
        operationId: 'checkBeforeBuy',
        summary: "Allow, deny or unknown before buying a tokenized stock, under your policy, with each rule's evidence",
        description: 'Free: 10 units of the rate limit. No evidence, no allow: a rule that could not be checked makes the answer unknown, with unchecked_detail (each such rule, its reason and what clears it) and, when action is ask_human, human_question (the question to pass to your human word for word; null otherwise). One rule only a human clears is enough for buy_unverified and ask_human, even while other rules wait for time; next then gives ask_human first and the timed re-check after it. Decide by code and action. A signed_verdict, given only when asked for (signed=1) and only while this server signs, with a test-stage key, covers those two; human_question and next are advice without a signature. Policy fields go in the query by name; with a wallet, POST a JSON body instead.',
        parameters: [
          chainParam('check_before_buy'),
          { name: 'token', in: 'query', required: true, schema: ADDRESS, example: EXAMPLE_TOKEN },
          { name: 'usd', in: 'query', required: true, schema: USD, example: 500 },
          { name: 'slippage_bps', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500 } },
        ],
        docs: `${origin}/docs/reference/http-api.md#route-check-before-buy`,
      }),
      // The wallet scan (apps/stocks-wallet-scan.mjs): POST only, the wallet in the body, never a URL.
      '/api/scan_wallet': {
        post: {
          operationId: 'scanWallet',
          summary: 'What a wallet holds in tokenized stocks, and whether any of it is a look-alike of the issuer\'s token',
          description: 'Free: 15 units of the rate limit. Reads at one block the wallet\'s balance of every stock token on the issuers\' own lists and every flagged look-alike. Returns wallet_verdict (clean, lookalike, mixed, empty, or incomplete when a chain or a token could not be read) and per holding the ticker, token_address, listed and, for a look-alike, real_address. clean and empty are about the tokens we know: one never seen, or a look-alike flagged later, is not read, and each balance is that token\'s own contract\'s answer. The wallet is a 0x address (resolve an ENS name first) in the JSON body only, and the full address is not stored or logged; a GET with a wallet in the URL is refused.',
          tags: ['Verification'],
          security: [],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { type: 'object', required: ['wallet'], additionalProperties: false, properties: { wallet: ADDRESS, chain: { type: 'string', enum: [...chainsFor('wallet_scan'), 'both'], default: 'both' } } }, example: { wallet: '0x000000000000000000000000000000000000dead', chain: 'base' } } },
          },
          externalDocs: { url: `${origin}/docs/reference/http-api.md#route-scan-wallet` },
          responses: { 200: answer('The answer'), ...ERRORS },
        },
      },
      // Free to a stranger for the last 14 days, so declared free (no catalogue probes it for a 402); events older than
      // that need a 30-day key, a partner key (owner, 17.12: not sold with the pass, not for cents).
      '/api/history/cases': freeGet({
        operationId: 'historyCases',
        summary: 'Impostor case events: tokens flagged as look-alikes of tokenized stocks, newest first, the last 14 days free',
        description: 'Free: 1 unit of the rate limit, the last 7 days by default and back to 14 days with since, at most 50 events. The answer carries free_window_days, free_from and older: "30_day_key". Events older than 14 days (an older since, or until to walk the archive back) need a 30-day key; without one, 403 with the field with_key. ' + KEY_TERMS_ANY_STATE,
        parameters: [
          { name: 'chain', in: 'query', schema: { type: 'string', enum: [...chainsFor('impostors')] } },
          { name: 'event', in: 'query', schema: { type: 'string', enum: ['opened', 'kind_changed', 'listed', 'gone'] } },
          { name: 'since', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'until', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'needs a partner key (the 30-day key)' },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50 } },
        ],
        docs: `${origin}/docs/reference/http-api.md#route-history`,
      }),
      '/api/pass': {
        get: {
          operationId: 'buyPass',
          summary: `Tokenized stock (RWA) pre-trade checks for AI agents: a ${passMinutes}-minute pass at ${passRate} units a minute`,
          tags: ['RWA', 'Verification'],
          description: 'Without a live pass this answers 402 with the x402 offer (v2 in the PAYMENT-REQUIRED header and the body; pay with PAYMENT-SIGNATURE, or X-PAYMENT for v1). Paid, the pass is bound to the calling client and the answer says until when it runs.',
          'x-payment-info': paymentInfo,
          responses: {
            200: { description: 'The pass is live', content: { 'application/json': { schema: PASS_OUTPUT_SCHEMA, example: passExample({ passMinutes, passRate }) } } },
            402: { description: 'Payment required: the x402 offer' },
          },
        },
      },
      // The 30-day key, only while it is on sale (the server serves this file per sale state): its own price, one payment.
      ...(keySale ? { [keySale.path]: {
        get: {
          operationId: 'buyKey30',
          summary: `A 30-day key: ${SOLD_UNITS_PER_MINUTE} units a minute shared by every address it is used from, and impostor case events back ${SOLD_KEY_DAYS} days, for ${keySale.usd} USDC once`,
          tags: ['RWA', 'Verification'],
          description: `Without a payment this answers 402 with the x402 offer of the key (${keySale.usd} USDC on Base${keySale.testnet ? ' Sepolia, test USDC' : ''}, no renewal). Paid, the answer carries the key once; it works only through a session signed every hour by the wallet that paid (POST ${keySale.path}/session), so a contract wallet cannot use it. ${KEY_TERMS_ANY_STATE}`,
          externalDocs: { url: `${origin}/docs/reference/http-api.md#route-key30` },
          'x-payment-info': { protocols: [{ x402: {} }], price: { mode: 'fixed', currency: 'USD', amount: String(keySale.usd) } },
          responses: {
            200: { description: 'The key, shown once' },
            402: { description: 'Payment required: the x402 offer' },
          },
        },
      } } : {}),
      // Paid by the same pass. Its parameters carry examples so a catalogue's probe passes the input checks, which run
      // before the payment, and reaches the 402.
      '/api/history/series': {
        get: {
          operationId: 'historySeries',
          summary: `History: ${SERIES_CREDITS_PER_PASS} series credits of one tokenized stock's (RWA) recorded premium and depth, by day or by hour, for ${priceUsd} USDC`,
          tags: ['RWA', 'Verification'],
          description: `Without a live pass this answers 402 with the x402 offer of a pass (${priceUsd} USDC on Base), a bare request with no query included, so a catalogue's probe sees the offer. A pass buys ${SERIES_CREDITS_PER_PASS} series credits beside its rate, a day costing 1 by the day or 4 by the hour. ${SERIES_AGE_RULE} A range one pass cannot pay for is a 400 and sold-out older days a 429, both before payment. A request that carries a payment or holds a pass gets 400 for bad input, and nothing is taken for it. A key in X-POS-Key (a partner key, or a 30-day key's session) needs no pass: it gets ${SERIES_CREDITS_PER_PASS} credits every ${KEY_SERIES_WINDOW_MIN} minutes, and the request is charged to the key's own minute.`,
          externalDocs: { url: `${origin}/docs/reference/http-api.md#route-series` },
          parameters: [
            chainParam('peg'),
            { name: 'token', in: 'query', required: true, schema: ADDRESS, example: EXAMPLE_TOKEN },
            { name: 'from', in: 'query', required: true, schema: { type: 'string', format: 'date' }, example: '2026-11-10' },
            { name: 'to', in: 'query', schema: { type: 'string', format: 'date' }, example: '2026-11-16' },
            { name: 'interval', in: 'query', schema: { type: 'string', enum: ['day', 'hour'] } },
          ],
          'x-payment-info': paymentInfo,
          responses: {
            200: answer('The series, with what it cost in credits and what is left'),
            400: ERRORS[400],
            402: { description: 'Payment required: the x402 offer of a pass' },
          },
        },
      },
    },
    // The header an integrator may send with a partner key (/integrators, apps/on-behalf-log.mjs): counted, never stored.
    components: {
      parameters: {
        OnBehalfOf: {
          name: 'X-POS-On-Behalf-Of', in: 'header', required: false,
          schema: { type: 'string', pattern: `^[A-Za-z0-9_-]{${OBO_MIN_CHARS},${OBO_MAX_CHARS}}$` },
          description: `Optional, only with a partner key in X-POS-Key, on any limited route: an opaque id of your own for the end agent a call serves, used only to count how many end agents a key serves a day. ${OBO_MIN_CHARS} to ${OBO_MAX_CHARS} letters, digits, - and _; anything else is a 400 before the key is charged. ${OBO_NOT_COUNTED}: such a call is served as usual, and the answer carries ${headerName(OBO_STATUS_HEADER)}: ${OBO_IGNORED}. We cannot detect a username, so never send one. The value is never stored. Ignored without a key. See ${origin}/integrators`,
        },
      },
    },
  }
  // Every limited operation takes the header (the pass purchase itself is not a limited route).
  for (const [route, ops] of Object.entries(doc.paths)) {
    if (route === ON_BEHALF_NOT_ON) continue
    for (const op of Object.values(ops)) op.parameters = [...(op.parameters || []), { $ref: ON_BEHALF_REF }]
  }
  // While the free minute reaches the pass's rate, /api/pass sells nothing (a plain 429), so it is not listed.
  if (!passLifts) delete doc.paths['/api/pass']
  return doc
}
/** The route the on-behalf header is not documented on, and the reference the others carry. */
export const ON_BEHALF_NOT_ON = '/api/pass'
export const ON_BEHALF_REF = '#/components/parameters/OnBehalfOf'

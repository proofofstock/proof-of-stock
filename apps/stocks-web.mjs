// apps/stocks-web.mjs: the public stock-token passport site (proofofstock.com): one page and three read-only JSON
// routes, in a process of its own (ADR-0003), behind nginx.
//
// Everything lives under BASE_PATH (/stocks), so the domain's root stays free for other pages:
//   GET /stocks/                       the page (apps/stocks-web/index.html, app.js, style.css); /stocks redirects here
//   GET /stocks/api/find?q[&chain]     issuer-listed tokens matching a ticker, name or ISIN, on every chain unless one is named
//   GET /stocks/api/overview           per chain, the tokens whose DEX price sits furthest from the issuer's reference
//   GET /stocks/api/impostors          per chain, tokens claiming to be an issuer token they are not (scripts/stocks/impostor-list.mjs)
//   GET /stocks/api/passport?chain&address[&hours]   with the same share (same ISIN) on the other chain
//   GET /stocks/api/simulate?chain&token&usd[&slippage_bps&max_premium]   what $usd would get now (simulate_buy), no wallet
//   POST /stocks/api/simulate          the same with a wallet, in a JSON body only (docs/simulate-buy-tz.md)
//   GET|POST /stocks/api/check_before_buy  ALLOW/DENY/UNKNOWN under a policy, over simulate_buy and the passport (apps/stocks-check-before-buy.mjs)
//   GET /stocks/api/matrix             every share (ISIN) listed on both Base and Robinhood: each venue's premium, the gap
//   GET /stocks/api                    every call with its price, for people (apps/stocks-api-page.mjs)
//   GET /stocks/api/status             what the server holds: registry and readings age per chain
//   GET /stocks/api/exam               the latest public exam, summarized (apps/stocks-exam.mjs); 503 when none from the last 36 h
//   GET /stocks/history                the dated, append-only archive: registry snapshots and impostor cases (apps/stocks-history.mjs)
//   GET /stocks/api/history/cases?chain[&since&event&limit]          case events, newest first, at most 50, no paging
//   GET /stocks/api/history/registry?chain[&date]                    snapshot index, or the snapshot in force on a day
//   GET /stocks/api/history/pools?chain[&token|&since&event&limit]   the life of each pool: a token's pools and events, or a week's events
//   GET /stocks/api/history/series?chain&token&from[&to&interval]    paid: one token's series by day or hour (apps/stocks-series.mjs)
//   GET /stocks/api/hit?k&p[&t&c&a&s&r]  the page's own visit counter (apps/stocks-web/beacon.js, apps/stocks-analytics.mjs); 204
//   POST /stocks/mcp                   the same passport as a public MCP server (apps/stocks-mcp-http.mjs)
//   GET /healthz                       for the deploy gate, not proxied: 200 once at least one issuer registry is loaded, else 503
//
// ⚠ NOTHING ON THE REQUEST PATH WALKS THE DATASET OR CALLS OUT, except /api/simulate and simulate_buy, which ask an
// aggregator and a node for a quote and a dry run (apps/stocks-simulate.mjs) after a verdict from memory, and sign
// nothing. Registries are refreshed in the background every 5
// minutes and the readings window is held in memory (evm/core/stocks/readings-window.mjs); a request reads both from
// memory. The name of a token outside the registry comes from our own dataset, through the names file the impostor
// timer writes (scripts/stocks/impostor-list.mjs); a token it does not name is answered without a name.
//
// ⚠ PUBLIC AND READ-ONLY. GET and HEAD only (POST for /mcp, the agent test and /api/simulate's wallet), no cookies,
// no accounts, no trading; a wallet sent to /api/simulate is used for that one answer and kept nowhere. Every passport carries
// `not_trading_signal: true` and the page says the same in words. Strict CSP: the page loads only its own files.
//
// Env: STOCKS_WEB_PORT (3005), STOCKS_WEB_HOST (127.0.0.1), STOCKS_ROOT_BASE, STOCKS_ROOT_ROBINHOOD,
// STOCKS_PUBLIC_ORIGIN (https://proofofstock.com) and STOCKS_PUBLIC_PATH (''): where the public sees the site. nginx maps
// the domain's root onto BASE_PATH (deployment/nginx/proofofstock.xyz.conf), so links and the MCP URL the page shows are
// built from these two, never from BASE_PATH.

import http from 'node:http'
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { notFoundHtml, prefersHtml, machinePath, rootFrom } from './stocks-404-page.mjs'
import { canonicalRedirect, TERMINAL_TARGET } from './stocks-redirects.mjs'
import { isEntryPoint } from '../scripts/lib/invoked-directly.mjs'
import { createErrorReporter, releaseOf } from './error-report.mjs'
import { answerFirst, heldAnswer, HeldAnswer, refusedAs, toolRefusedAs, withoutCandidates } from './answer-first.mjs'
import { createPaymentContext, routeOfPath, MCP_METHODS, MCP_TOOLS } from './payment-context.mjs'
import { installRpcUsage, asService } from '../scripts/lib/rpc-usage.mjs'
import { RPC_SOURCE, asRequestSource } from './rpc-sources.mjs'
import { CHAINS } from '../scripts/stocks/stock-peg.mjs'
import { validMirror, caughtUp as mirrorCaughtUp } from '../scripts/stocks/issuer-mirror.mjs'
import { ownGuard, isIssuersOwn, sightingOf } from '../scripts/stocks/issuers-own.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL, ONDO_ADDRESSES_URL, DINARI_FACTORY, DINARI_EXPLORER } from '../evm/core/stocks/registries.mjs'
import { MIN_POOL_LIQUIDITY_USD } from '../evm/core/stocks/peg.mjs'
import { RECORDER_CADENCE_S } from '../evm/core/stocks/passport.mjs'

// Where an on-chain price comes from: the passport and the list_largest_gaps tool say it in the same words.
const DEX_SOURCE = 'the pools on the chain itself, read at one block, with DexScreener token-pairs (completed from GeckoTerminal when DexScreener lists 30); where both see a pool, the price and liquidity read from the chain are used'
// The board ranks no reading older than this, two recorder runs: /api/overview and list_largest_gaps pass the same number.
export const OVERVIEW_STALE_S = 1800
// Where every number in a passport comes from, per chain.
const SOURCES = Object.freeze({
  base: { registry: COINBASE_URL, reference: 'Coinbase NAV per token (nav_price, total return), from the same registry' },
  robinhood: { registry: ROBINHOOD_ASSETS_URL, reference: `Robinhood token bid/ask (${ROBINHOOD_PRICES_URL}): the share quote times the token multiplier, so per TOKEN; with multiplier 1 it equals the share's mid` },
})
// The same, for a co-issuer's list (apps/stocks-co-issuers.mjs): the page that links its list, and why there is no price.
const CO_SOURCES = Object.freeze({
  ondo: { registry: ONDO_ADDRESSES_URL, reference: 'none: Ondo publishes its token prices only behind an API key, and its list carries no shares multiplier for this chain; the price recorder does not follow Ondo tokens yet' },
  // Dinari publishes no keyless list: its record of its dShares is its factory on Base (evm/core/stocks/registries.mjs).
  dinari: { registry: DINARI_EXPLORER[8453] + DINARI_FACTORY[8453], reference: 'none: Dinari publishes its prices only behind an API key; the price recorder does not follow Dinari tokens yet' },
})
import { buildPassport, DEFAULT_WINDOW_H, PUBLIC_WINDOW_H } from '../evm/core/stocks/passport.mjs'
import { createCorporateActions } from '../evm/core/stocks/corporate-actions.mjs'
import { usEquitySession } from '../evm/core/stocks/market-session.mjs'
import { marketBlock } from '../evm/core/stocks/market-block.mjs'
import { createWindowCache, readingsOf, seriesPoints } from '../evm/core/stocks/readings-window.mjs'
import { metaFor, injectMeta, withHead, headOf, SITE_TAGLINE, SITE_HEADLINE } from '../evm/core/stocks/page-meta.mjs'
import { changelogAtom, FEED_PATH, FEED_TYPE, FEED_TITLE } from './stocks-feed.mjs'
import { robotsTxt, securityTxt, sitemapFiles, sitemapUrls, docUrl, homeJsonLd, docJsonLd, pageJsonLd, tokenJsonLd, guideJsonLd, articleJsonLd, aboutJsonLd, notAfter } from './stocks-seo.mjs'
import { GUIDES, guideOf, guidePage, guidesIndexPage, guideSitemapEntries, GUIDES_INDEX } from './stocks-guides.mjs'
import { loadArticleCards, W as ARTICLE_CARD_W, H as ARTICLE_CARD_H } from './stocks-article-cards.mjs'
import { publishedArticles, articlePage, articlesIndexPage, articleSitemapEntries, ARTICLES_INDEX } from './stocks-articles.mjs'
import { readIssues, cardOf, isIssueDay, CARD_WIDTH, CARD_HEIGHT, digestIndexPage, digestIssuePage, digestFeed, issueTitle, issueText, DIGEST_TITLE, DIGEST_DESCRIPTION } from './stocks-impostor-digest.mjs'
import { tokenChangedAt, tokenFingerprint, createChangeClock, dayOf, sliceByTicker, dateEach } from './stocks-token-lastmod.mjs'
import { widgetScript, widgetModel, widgetFrame, widgetArgs, lookalikeCount, WIDGET_FRAME_CSP, WIDGET_PER_MIN, WIDGET_FRAME_PATH, WIDGET_JSON_PATH, WIDGET_SCRIPT_PATHS, WIDGET_RATE_LIMITED } from './stocks-widget.mjs'
import { widgetPage, widgetSnippet, DEMO_TICKER } from './stocks-widget-page.mjs'
import { privacyPage, LOG_DAYS } from './stocks-privacy-page.mjs'
import { caseRecord, anchorOfEvent, createRunLog, listFreshnessOf, siteRecordOf, accuracyOf, createListVersions, buildImpostorList, impostorListProblems, historyRecordPart, statusRecordPart, recordBlocks, recordPage, RECORD_PATH, IMPOSTOR_LIST_PATH, IMPOSTOR_TAG } from './stocks-record.mjs'
import { pricingPage, scanCapOf } from './stocks-pricing-page.mjs'
import { termsPage, TERMS_NAME } from './stocks-terms-page.mjs'
import { securityPage, loadSecurityDoc, SECURITY_DOC, SECURITY_NAME } from './stocks-security-page.mjs'
import { loadCompare } from './stocks-compare-switch.mjs'
import { loadTerminal, createFieldRoute } from './stocks-terminal-switch.mjs'
import { readTerminalFiles, screenData, terminalShell } from './stocks-terminal-frame.mjs'
import { uncheckedWords, tokenPage, notFoundPage, versionsOf, lookalikesOf, tokenFaq, dataTime, resolveTicker, tickerOf, titleOf, descriptionOf, shareName, TICKER_RE } from './stocks-token-page.mjs'
import { createMcpHttp, mcpMessage, SUPPORTED_VERSIONS, MAX_VERIFY_BATCH, ADDRESSES_PER_UNIT, toolsFor, withSignedArgs, freshnessOf, GAPS_LIMIT } from './stocks-mcp-http.mjs'
import { siteBar, siteFootBrand, siteFootCols, siteFootLegal, siteFootLine, siteFootNote, withoutSecurityLink } from './stocks-nav.mjs'
import { installPlaceholders } from './mcp-install-links.mjs'
import { buildTokenList, tokenListProblems, TOKEN_LIST_PATH } from './stocks-tokenlist.mjs'
import { buildDenylist, denylistProblems, isDenylistEntry, PUBLISHED_KINDS, buildDecisionsLog, DENYLIST_PATH, DECISIONS_PATH } from './stocks-denylist.mjs'
import { decisionsOf, isRemoved, DECISIONS_FILE } from '../evm/core/stocks/denylist-decisions.mjs'
import { apiPage } from './stocks-api-page.mjs'
import { nowPage } from './stocks-now-page.mjs'
import { deskPage, readBoard, DESK_PATH } from './stocks-desk-page.mjs'
import { scanPage } from './stocks-scan-page.mjs'
import { loadLogos, logoOf, LOGO_DIR } from './stocks-logos.mjs'
import { createScanDailyCap, dailyCapText } from './scan-daily-cap.mjs'
import { modesOf, decide } from './rule-modes.mjs'
import { createWalletScan, createScanBudget, parseScan, scanAnswer, scanLead, chainTargetsOf, walletVerdictOf, SCAN_UNITS, SCAN_MAX_BODY, SCAN_PAID_RESERVE_PCT, SCAN_CHAINS } from './stocks-wallet-scan.mjs'
import { createScanLog, ownKeysOf } from './wallet-scan-log.mjs'
import { createOnBehalfLog, oboCheck, OBO_HEADER, OBO_STATUS_HEADER, OBO_IGNORED } from './on-behalf-log.mjs'
import { integratorsPage, INTEGRATORS_PATH, RESALE_FRESH_S } from './stocks-integrators-page.mjs'
import { aboutPage, ABOUT_PATH } from './stocks-about-page.mjs'
import { demoPage, demoCsp } from './stocks-demo-page.mjs'
import { labPage } from './stocks-lab-page.mjs'
import { verifyToken, badgeSvg, badgeState, issuerPrefixOf, ISSUER_LABEL as VERIFY_ISSUER_LABEL, REGISTRY_FRESH_S, trustOf } from '../evm/core/stocks/verify.mjs'
import { mintedOf, mintedBasisOf, pausedOf } from '../evm/core/stocks/registries.mjs'
import { createDocsRenderer } from './stocks-docs.mjs'
import { stampList, listProof, listBytes } from '../evm/core/stocks/list-proof.mjs'
import { createVerifyOnly } from './stocks-verify-only.mjs'
import { normAddress, foldAddress, addressFormOf, LETTER_CASE_CHANGED } from '../evm/core/stocks/address.mjs'
import { createCoLists } from './stocks-co-issuers.mjs'
import { canonicalRegistry } from '../evm/core/stocks/history.mjs'
import { isIsoTime } from '../scripts/lib/mcp-args.mjs'
import { canonicalTool } from '../scripts/lib/mcp-tool-aliases.mjs'
import { AGENT_REGISTRATION_PATH, AGENT_REGISTRATION_TEXT } from './erc8004.mjs'
import { serverCard, servedCard, SERVER_CARD_PATHS, SERVER_CARD_HEADERS, SERVER_CARD_TYPE } from './mcp-server-card.mjs'
import { aiCatalog, AI_CATALOG_TYPE } from './ai-catalog.mjs'
import { createOldNameCounter } from './stocks-old-tool-names.mjs'
import { statusPage, usageOf } from './stocks-status.mjs'
import { trustStripOf, trustStripHtml, withTrustStrip, lookOpenOf, WINDOW_DAYS as STRIP_DAYS } from './stocks-trust-strip.mjs'
import { tapeItemsOf, tapeHtml, lookRowsOf, lookHtml, paidHtml, newInWeek, withSlot, recordFactsOf, recordHtml, TAPE_SLOT, LOOK_SLOT, RECORD_SLOT } from './stocks-home-blocks.mjs'
import { archiveAt, archiveDateError } from './stocks-archive.mjs'
import { appendPaid } from '../scripts/stocks/paid-alert.mjs'
import { createKey30Sessions, hasPayer, NO_PAYER_ERROR, SESSION_PATH as KEY30_SESSION_PATH, SESSION_MS as KEY30_SESSION_MS } from './stocks-key-session.mjs'
import { isBoundKey, readKeysFile, SOLD_UNITS_PER_MINUTE, DEFAULT_UNITS_PER_MINUTE } from './partner-keys.mjs'
import { PAID_VERIFY_BATCH, keySeriesUntil, KEY_SERIES_WINDOW_MIN, KEY_OPENS_PASS, KEY_SERIES_SPENT } from './key-opens.mjs'
import { KEY30_PATH, KEY30_CLAIM_HEADER, KEY30_RECEIVED_HEADER, KEY30_REISSUE_HEADER, issueKey30, markKey30Delivered, confirmKey30Received, keysDirWritable, keysFileReads, key30Answer, key30NotWritten, freezeKey30, key30ReissueHeld, KEY30_HOW_TO_USE } from './stocks-key-sale.mjs'
import { readDecimalsFile, decimalsGap } from '../scripts/stocks/impostor-decimals.mjs'
import { createSeriesStore, createSeriesBudget, createOldDayCap, parseSeriesQuery, seriesAnswer, SERIES_UNITS, SERIES_FRESH_DAYS } from './stocks-series.mjs'
import { statsPage, lastRuns, readBotUsage, STATS_GATE } from './stocks-stats.mjs'
import { createAgentCount } from './stocks-agent-count.mjs'
import { createAgentTrend } from './stats-agent-trend.mjs'
import { productDays, weeksOf, productBlock, createPayers, ownWalletsOf } from './stocks-product.mjs'
import { createAsn } from './stocks-asn.mjs'
import { ANCHOR_FILE_RE, anchorDays, anchorFor } from '../scripts/stocks/anchor.mjs'
import { makeReceipt, LIST_CHAIN_HEADER } from '../evm/core/stocks/receipt.mjs'
import { loadEasSigner, withAttestation } from './eas-signer.mjs'
import { attestersDocument } from '../evm/core/stocks/eas-attestation.mjs'
import { coverageFields, combinedCoverage } from '../evm/core/stocks/coverage.mjs'
import { errorCodeOf, decisionCodeOf, searchCodeOf, isErrorCode, codeFields, paymentUnknownSentence, PAYMENT_UNKNOWN_RETRY_S, PASS_NO_CREDITS } from '../evm/core/stocks/answer-codes.mjs'
// valid_until, checked_block and code_fingerprint on every verdict (evm/core/stocks/code-fingerprint.mjs, apps/code-reader.mjs).
import { bindingOf, earliestValidUntil } from '../evm/core/stocks/code-fingerprint.mjs'
import { createCodeReader } from './code-reader.mjs'
import { CO_LIST_FRESH_S } from '../evm/core/stocks/issuers.mjs'
import { dailySummaries, isCheckerName } from '../scripts/stocks/analytics-report.mjs'
import { createHistoryStore, historyPage, historyIndex, BULK_WINDOW_DAYS, BULK_MAX, FULL_ARCHIVE, CLAIM, CASES_FREE_DAYS, freeFloor, registryDateError } from './stocks-history.mjs'
import { createPoolStore } from './stocks-pools.mjs'
import { POOL_EVENTS } from '../evm/core/stocks/pool-life.mjs'
import { createAnalytics, parseHit, verdictsOf } from './stocks-analytics.mjs'
import { createServerTimings, routeGroup, serverPanel, serverToday, startsLine } from './stocks-server-timings.mjs'
import { tag5xx, carry5xx, heldReason, reasonOfFinished, verifyRefusalReason, payFailReason, caughtReason } from './server-5xx-reasons.mjs'
import { createDrain, drainMsOf, PAY_DRAIN_MS, stopOnSignals } from './graceful-stop.mjs'
import { createPageCache } from './bounded-page-cache.mjs'
import { findAcross, sameStockElsewhere, overview, matrix, isinsOfTicker, didYouMean, MATRIX_VENUES } from '../evm/core/stocks/cross-chain.mjs'
import { symbolLabel, nameLabel, UNTRUSTED_TEXT_NOTE, LABELS_FROM_CONTRACT, CONTRACT_TEXT_NOTE } from '../evm/core/stocks/untrusted-text.mjs'
import { createExamCache, EXAM_REPORTS_URL } from './stocks-exam.mjs'
import { rpcCaller, OUR_PAYERS, FIRST_PARTY_PAYERS } from './base-rpc.mjs'
import { passBazaar, seriesBazaar, key30Bazaar, openApiOf } from './x402-discovery.mjs'
import { createAgentTest, readJsonBody } from './stocks-agent-test.mjs'
import { createSimulator, passOfferOf } from './stocks-simulate.mjs'
import { heartbeatAnswer } from './health-heartbeat.mjs'
import { createExample, exampleHtml, cardPage, compareHtml, withCompare, EXAMPLE, EXAMPLE_CLIENT } from './stocks-dry-run.mjs'
import { heroCardHtml, withHeroCard } from './stocks-hero-card.mjs'
import { createChecker, createCheckRoute, CHECK_PATH, unitsOf as checkUnits } from './stocks-check-before-buy.mjs'
import { PROMPTS } from './mcp-prompts.mjs'
import { withNextBody, bodyWithFix, setDecoratorLog } from './next-steps-web.mjs'
import { refusalBeforeGate, CASE_EVENTS } from './input-first.mjs'
import { TICKER, resolveTokenArg, tickerRefusalBody } from '../evm/core/stocks/ticker-arg.mjs'
import { createFaultLog, watched } from './route-faults.mjs'
import { createLimitLog, limitsFileOf } from './limit-refusals.mjs'
import { secondsUntilRoom } from './free-minute-wait.mjs'
import { parseInput as parseCheck, currentOf } from '../evm/core/stocks/check-before-buy.mjs'
import { createB20Reader } from './b20-reader.mjs'
import { precompileFact, disagrees, DISAGREE_REASON, eventSaltsOf, pinnedSalts } from '../evm/core/stocks/b20-derivation.mjs'
import { transfersOf } from '../evm/core/stocks/b20.mjs'
import { operatorName } from '../scripts/stocks/rpc-operators.mjs'
import { sequencerOf } from '../evm/core/stocks/chainlink.mjs'
import { parseInput as parseSimulate, unitsOf as simulateUnits, SIMULATE_UNITS, SIMULATE_WALLET_UNITS, WALLET_IN_URL } from '../evm/core/stocks/simulate.mjs'
import { resultPage, resultBadge, explainerPage } from './stocks-agent-test-page.mjs'
import { createSignals } from './stocks-signals.mjs'
import { impostorsPage, reportRows, reportSummary, reportMeta, reportHref, boughtSum, CHAIN_LABEL } from './stocks-impostors-page.mjs'
import { caseCard, reportCard } from './stocks-impostor-card.mjs'
import { createTokenCards, tokenVerdict, verdictAlt } from './stocks-token-card.mjs'
import { BUYERS_FILE, buyerStatsOf, boughtTotals, boughtPublic, boughtFew, boughtSumShown } from './stocks-impostor-buyers.mjs'
import { PUBLIC_WINDOW_DAYS, KEY_WINDOW_DAYS, keyOnlyOf, BEYOND_KEY, publicWindow, inPublicWindow, publicItem, tallyOf } from './stocks-impostors-public.mjs'
import { createListingHold } from './stocks-listing-hold.mjs'
import { createSignedVerdicts, createBlockHashes, identityOfBody, signedAskOf, sinceOf as keySinceOf, KEYS_PATH, SIGNED_ENV, KEY_SINCE_ENV } from './signed-verdicts.mjs'
import { loadSignerCredential, keyErrorLine } from '../evm/core/stocks/verdict-key.mjs'
import { heldError, WAITING_REASONS, HOLD_REASONS } from '../evm/core/stocks/listing-hold.mjs'
import { chainsFor, addressKindOf } from '../evm/core/stocks/chains.mjs'

// The paid-pass module is a host file, never a tracked one (owner, 15.11): this repository is exported to a public
// one, and the money path is not for export. A checkout without the file is the free service exactly; the import is
// optional on purpose, and its absence only ever disables the passes, never anything else.
let createX402 = null
try { ({ createX402 } = await import('../evm/core/stocks/x402.mjs')) } catch (_) { createX402 = null }

/**
 * Whether this host asked for paid passes. The module being absent is the normal, quiet case: a checkout without it
 * is the free service, which is most of the world. The case that must NOT be quiet is a host that names a payee and
 * a settlement key and then runs a release the module never reached: that host believes it is selling passes and is
 * serving plain 429s instead (16.11: a deploy carried no host files, and the module was gone from the release for a
 * day without a sound).
 */
export function x402Missing (env = process.env, has = createX402 != null) {
  const asked = Boolean(env.STP_X402_PAY_TO) || Boolean(env.STP_X402_KEY_FILE)
  return asked && !has
}

/** What the site says at startup in that case. One line, because an alert nobody reads is the same as silence. */
export const X402_MISSING_LINE = '[x402] THE HOST NAMES A PAYEE OR A KEY FILE AND THE MODULE IS NOT IN THIS RELEASE: passes are off, every refusal is a plain 429. Put evm/core/stocks/x402.mjs under the host files directory (deployment/PUBLISHING.md) so a deploy carries it.'

/** How many matrix rows the MCP tool returns when no share is named. */
export const MATRIX_MCP_TOP = 20

/** The biggest /verify batch, served only with a pass or a key: apps/key-opens.mjs, re-exported under its old name. */
export { PAID_VERIFY_BATCH }
/** The address a bare /verify shows in its example: SNDKc on Base, the token the docs' own examples use. */
export const VERIFY_EXAMPLE_ADDRESS = '0xb200000000000000000000397293cb8cda9a10c5'
/** Failed purchases a client may make on passGate in PASS_FAIL_WINDOW_MS before it is refused with a 429. */
export const PASS_FAIL_MAX = 5
export const PASS_FAIL_WINDOW_MS = 10 * 60e3
/** At most this many clients' failed-payment windows are kept; past it the oldest window is dropped (pentest, 14.12). */
export const PASS_FAIL_KEYS_MAX = 10_000

/**
 * The failed-payment windows per client: get, delete, note(key), size. The table is in the order its windows began (a
 * new window is moved to the end), so the oldest is always first: the expired ones are dropped from the front, and past
 * `max` the oldest window goes too. A failure costs O(1) amortised, never a walk of the whole table, and memory has a
 * bound (pentest, 14.12: past 10,000 clients every failure walked them all, and nothing capped it). A window dropped
 * early only gives that client its PASS_FAIL_MAX tries again.
 */
export function createFailTable ({ now = Date.now, max = PASS_FAIL_KEYS_MAX, windowMs = PASS_FAIL_WINDOW_MS } = {}) {
  const m = new Map()
  let visited = 0 // entries the sweeps have looked at, in all: what a test reads to know no failure walks the table
  return {
    get visited () { return visited },
    get: (key) => m.get(key),
    delete: (key) => m.delete(key),
    get size () { return m.size },
    note (key, units = 1) {
      const t = now()
      const old = m.get(key)
      let f = old
      if (!(old && t - old.since < windowMs)) { f = { since: t, n: 0 }; m.delete(key) }
      f.n += units
      m.set(key, f)
      for (const [k, v] of m) { visited++; if (t - v.since >= windowMs || m.size > max) m.delete(k); else break }
      return f
    },
  }
}

const HERE = path.dirname(fileURLToPath(import.meta.url))
const STATIC_DIR = path.join(HERE, 'stocks-web')
const STATIC = Object.freeze({
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/docs.css': ['docs.css', 'text/css; charset=utf-8'],
  '/home.css': ['home.css', 'text/css; charset=utf-8'],
  '/docs.js': ['docs.js', 'text/javascript; charset=utf-8'],
  '/beacon.js': ['beacon.js', 'text/javascript; charset=utf-8'],
  '/ripples.js': ['ripples.js', 'text/javascript; charset=utf-8'],
  '/motion.js': ['motion.js', 'text/javascript; charset=utf-8'],
  '/api.js': ['api.js', 'text/javascript; charset=utf-8'],
  // /pricing's "will my agent fit in free?" calculator (apps/stocks-pricing-page.mjs): the page reads without it.
  '/pricing.js': ['pricing.js', 'text/javascript; charset=utf-8'],
  '/now.js': ['now.js', 'text/javascript; charset=utf-8'],
  '/desk.css': ['desk.css', 'text/css; charset=utf-8'],
  '/desk.js': ['desk.js', 'text/javascript; charset=utf-8'],
  '/demo.js': ['demo.js', 'text/javascript; charset=utf-8'],
  '/demo.css': ['demo.css', 'text/css; charset=utf-8'],
  '/agent-test.css': ['agent-test.css', 'text/css; charset=utf-8'],
  '/impostors.css': ['impostors.css', 'text/css; charset=utf-8'],
  '/impostors.js': ['impostors.js', 'text/javascript; charset=utf-8'],
  '/buy-key.js': ['buy-key.js', 'text/javascript; charset=utf-8'],
  '/key-qr.js': ['key-qr.js', 'text/javascript; charset=utf-8'],
  '/integrators.js': ['integrators.js', 'text/javascript; charset=utf-8'],
  // /scan, the wallet scan (apps/stocks-scan-page.mjs): its script and its stylesheet.
  '/scan.js': ['scan.js', 'text/javascript; charset=utf-8'],
  '/scan.css': ['scan.css', 'text/css; charset=utf-8'],
  // /demo runs the guard package's own examples in the browser (apps/stocks-demo-page.mjs): the files, as published.
  '/guard/index.mjs': ['../../packages/proofofstock-guard/index.mjs', 'text/javascript; charset=utf-8'],
  '/guard/examples/agent-buy.mjs': ['../../packages/proofofstock-guard/examples/agent-buy.mjs', 'text/javascript; charset=utf-8'],
  '/guard/examples/agent-search.mjs': ['../../packages/proofofstock-guard/examples/agent-search.mjs', 'text/javascript; charset=utf-8'],
  // agent-buy.mjs imports it (12.12): the router call read whole, and the final transactions run from the signer.
  '/guard/examples/router-call.mjs': ['../../packages/proofofstock-guard/examples/router-call.mjs', 'text/javascript; charset=utf-8'],
  '/og.png': ['og.png', 'image/png'],
  '/logo.png': ['logo.png', 'image/png'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  // The guard's shield: our emblem inside a shield, beside the install line and in the repository's own README.
  '/shield.svg': ['shield.svg', 'image/svg+xml'],
  '/favicon.ico': ['logo.png', 'image/png'],
  // The app (PWA): its manifest, icons from the mark, the script that installs the worker and the "no network" page.
  // The worker itself, sw.js, is served on its own below: it carries the files' version and is never cached.
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
  '/pwa.js': ['pwa.js', 'text/javascript; charset=utf-8'],
  // The visitor's theme (dark unless they chose light): every page's head loads it (send, withTheme).
  '/theme.js': ['theme.js', 'text/javascript; charset=utf-8'],
  '/offline.html': ['offline.html', 'text/html; charset=utf-8'],
  '/icons/icon-192.png': ['icons/icon-192.png', 'image/png'],
  '/icons/icon-512.png': ['icons/icon-512.png', 'image/png'],
  '/icons/icon-1024.png': ['icons/icon-1024.png', 'image/png'],
  '/icons/icon-maskable-512.png': ['icons/icon-maskable-512.png', 'image/png'],
  '/icons/apple-touch-icon.png': ['icons/apple-touch-icon.png', 'image/png'],
  // The two typefaces, served from here (pentest, 22.11): from Google, every page view handed the reader's address to
  // a third party. Variable woff2, the latin and latin-ext subsets; style.css names them. Licence: fonts/OFL.txt.
  '/fonts/onest-latin.woff2': ['fonts/onest-latin.woff2', 'font/woff2'],
  '/fonts/onest-latin-ext.woff2': ['fonts/onest-latin-ext.woff2', 'font/woff2'],
  '/fonts/martian-mono-latin.woff2': ['fonts/martian-mono-latin.woff2', 'font/woff2'],
  '/fonts/martian-mono-latin-ext.woff2': ['fonts/martian-mono-latin-ext.woff2', 'font/woff2'],
  '/fonts/OFL.txt': ['fonts/OFL.txt', 'text/plain; charset=utf-8'],
  // Bing Webmaster Tools' proof that the owner controls the site (28.11): a public token, not a secret.
  '/BingSiteAuth.xml': ['BingSiteAuth.xml', 'application/xml; charset=utf-8'],
})
/** The one line the MCP registry reads at /.well-known/mcp-registry-auth: an Ed25519 public key, base64 of 32 bytes. */
// The canonical host (docs/domain-move-tz.md step H): every link, canonical tag, sitemap entry, receipt URL and MCP
// URL the app writes, unless STOCKS_PUBLIC_ORIGIN says otherwise. proofofstock.xyz keeps answering its machine paths
// directly, forever, and stays in LIST_ORIGINS (evm/core/stocks/receipt.mjs) so every receipt it issued still checks.
export const DEFAULT_PUBLIC_ORIGIN = 'https://proofofstock.com'

export const MCP_REGISTRY_AUTH_RE = /^v=MCPv1; k=ed25519; p=[A-Za-z0-9+/]{43}=$/
/** The claim Glama reads at /mcp/.well-known/glama.json to prove this endpoint is ours (deployment/glama-claim). */
export const GLAMA_CLAIM_RE = /^glama_claim_[A-Za-z0-9_-]{16,96}$/
export const GLAMA_CLAIM_PATH = '/mcp/.well-known/glama.json'
/** 402index.io's domain claim: the SHA-256 hex of the token it issued, at this path (https://402index.io/verify). */
export const INDEX402_PATH = '/.well-known/402index-verify.txt'
export const INDEX402_HASH_RE = /^[0-9a-fA-F]{64}$/

// The data the service serves may not be mined for training or collected into a dataset (owner, 09.12;
// docs/legal.md "Use of our data"). Said to machines in the W3C TDM Reservation Protocol: a tdmrep.json for every path
// and the same two headers on every answer. The code's MIT licence is untouched: this is about the served data only.
// No X-Robots-Tag "noai": answer engines read and cite our pages on purpose (#408), and a value some of them read as
// "do not use" would undo that.
export const TDMREP_PATH = '/.well-known/tdmrep.json'
export const DATA_USE_ANCHOR = '/docs/legal.md#use-of-our-data'
/** The two TDMRep headers for every answer, the policy given as the canonical terms section. */
export const tdmHeaders = (origin = DEFAULT_PUBLIC_ORIGIN) => ({ 'tdm-reservation': '1', 'tdm-policy': origin + DATA_USE_ANCHOR })
/** /.well-known/tdmrep.json: one rule, every path reserved, the same policy as the headers. */
export const tdmrepJson = (origin = DEFAULT_PUBLIC_ORIGIN) => JSON.stringify([{ location: '/*', 'tdm-reservation': 1, 'tdm-policy': origin + DATA_USE_ANCHOR }], null, 2) + '\n'

export const SECURITY_HEADERS = Object.freeze({
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  // No page here asks for a sensor, a camera, a location or the Payment Request API (x402 is an HTTP 402, not that API):
  // none is granted, to this page or to anything it might ever embed. Only features Chrome knows, so no console warning.
  'permissions-policy': 'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), browsing-topics=()',
  // The site opens no window that talks back to it, and no other site's window may hold a handle on ours.
  'cross-origin-opener-policy': 'same-origin',
  // Only this site loads its own files in a page. What is shared on purpose (every CORS answer, the badges, the logo and
  // the icons) is marked cross-origin in send(): see sharedResource.
  'cross-origin-resource-policy': 'same-origin',
})
/** What another site may load in its own page: any answer that already allows every origin by CORS, and any image
 *  (the badges, the logo the MCP registries show, the icons). A browser applies CORP to an <img> or a no-cors fetch. */
export const sharedResource = (type, extra) => extra['access-control-allow-origin'] === '*' || /^image\//.test(type)
const REGISTRY_TTL_MS = 5 * 60e3
export const NOT_FOUND_CACHED = 512 // /token 404s: how many distinct unknown words keep their suggestions
/** Share pictures: how many tickers keep the inputs of their verdict for PAGE_CACHE_MS (only listed tickers get one). */
export const CARD_INPUTS_CACHED = 2048
/** A look-alike list older than this (three missed hourly runs of stp-impostors) is not drawn on a share picture. */
export const LOOKALIKES_FRESH_S = 3 * 3600
export const PAGE_CACHE_MS = 30e3 // the single-entry caches (board, report model, card inputs): at most this long, within one generation
// The built pages (/history, /now, /token, /impostors and its cases, …) are kept until their inputs change: the page
// generation, bumped at the end of each refresh and wherever else a page's input changes, is part of every key
// (apps/bounded-page-cache.mjs). The generation carries the minute too, so a page lives a minute at most within one
// cycle; this cap is the cache's own bound beneath it, two cycles of REGISTRY_TTL_MS.
export const PAGE_CACHE_CAP_MS = 10 * 60e3
// The built pages kept at most, outside the case pages (the same bound as theirs), and their bytes all together.
export const PAGE_CACHE_MAX = 256
export const PAGE_CACHE_BYTES = 8 * 1024 * 1024
export const SITEMAP_CACHE_MS = 10 * 60e3 // /sitemap.xml and its parts: one build per this long
// Impostor Report case pages kept built at most (post-deploy audit, 08.12): a case is one of the listed look-alikes in
// one chain filter, order and length, so its keys are bounded by the list but too many to keep every one.
export const CASE_PAGES_MAX = 256
// ...and their bytes, all together (pre-merge audit, 08.12): stp-web runs under MemoryMax=512M, with the pictures cached too.
export const CASE_PAGES_BYTES = 16 * 1024 * 1024
// The Impostor Report's preview pictures (impostorCard): the most cases kept per list build, and fresh drawings a minute.
export const CARD_CACHE_MAX = 300
export const CARD_DRAWS_PER_MIN = 30
/** How often one address may ask for the landing's live block in a minute: an open page asks every two minutes at most. */
export const LIVE_EXAMPLE_PER_MIN = 20
/** How many addresses the live block's counter keeps at once; past that the oldest window is dropped. */
const ASK_COUNTER_KEYS_MAX = 10_000
/**
 * A count of asks per address in a fixed window: over(key) notes one ask and says whether it is past `max` in this
 * window. Bounded: past ASK_COUNTER_KEYS_MAX addresses the oldest is forgotten.
 * @param {number} max @param {number} windowMs @param {() => number} now
 */
export function askCounter (max, windowMs, now = Date.now) {
  /** @type {Map<string, { start: number, n: number }>} */
  const seen = new Map()
  return {
    over (key) {
      const t = now()
      let e = seen.get(key)
      if (!e || t - e.start >= windowMs) {
        if (e) seen.delete(key)
        else if (seen.size >= ASK_COUNTER_KEYS_MAX) seen.delete(seen.keys().next().value)
        e = { start: t, n: 0 }
        seen.set(key, e)
      }
      e.n++
      return e.n > max
    },
    size: () => seen.size
  }
}
// The free minute: units in any RATE_WINDOW_S seconds, per client key. The owner may raise it for a while without a
// deploy: STP_FREE_PER_MINUTE (61 to 600) until STP_FREE_UNTIL (an ISO time). Past that time, or with either missing or
// malformed, it is FREE_PER_MINUTE again, read at each request, so a raise ends on its own.
export const FREE_PER_MINUTE = 60
/** The wallet watch's routes (routeWatch), served to a process on this host only, and the name its node calls are counted under. */
export const WATCH_PATH = '/internal/watch'
export const WATCH_SERVICE = 'wallet-watch'
// One purchase per client key and per paying wallet in this many minutes (evm/core/stocks/x402.mjs purchaseCooldownMs):
// given to the module here, so /pricing says the pacing the server runs.
export const PASS_COOLDOWN_MIN = 5
export function freeRateOf (env = process.env, now = Date.now) {
  const n = Number(env.STP_FREE_PER_MINUTE), until = Date.parse(env.STP_FREE_UNTIL || '')
  const raise = Number.isInteger(n) && n > FREE_PER_MINUTE && n <= 600 && Number.isFinite(until) ? { n, until } : null
  return { get perMinute () { return raise && now() < raise.until ? raise.n : FREE_PER_MINUTE } }
}
const RATE = freeRateOf()
const RATE_WINDOW_S = 60
const SWEEP_EVERY_S = 10
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const MCP_MAX_BODY = 16 * 1024
const BUCKETS_MAX = 20000
export const BASE_PATH = '/stocks'
const STARTED = Symbol('started') // when the server began on a request, on its response
const STATUS_DESCRIPTION = 'Is Proof of Stock up to date? The issuer registries, the price readings and the impostor list on Base and Robinhood Chain, each with its age.'

// The documentation the site serves (docs/), as markdown, plus /llms.txt and /llms-full.txt (llmstxt.org). Only these
// directories and files are public; internal notes in docs/ (the TZ, the ssh-based agent note) are not.
const DOCS_DIR = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'docs')
const PUBLIC_DOCS = /^(README\.md|legal\.md|(explanation|tutorials|how-to|reference)\/[a-z0-9-]+\.(md|schema\.json))$/
/** The source as the third icon at the bottom, after X and Telegram (apps/stocks-web/index.html .foot-social). */
export const sourceIcon = (url) => `<a class="foot-ic" href="${url}" target="_blank" rel="me noopener noreferrer" aria-label="Proof of Stock source on GitHub" title="GitHub: ${url.replace('https://github.com/', '')}"><span class="i i-gh" aria-hidden="true"></span></a>`

export function loadDocs (dir = DOCS_DIR) {
  const out = new Map()
  const walk = (rel) => {
    let names = []; try { names = fs.readdirSync(path.join(dir, rel)) } catch (_) { return }
    for (const n of names) {
      const r = rel ? rel + '/' + n : n
      if (fs.statSync(path.join(dir, r)).isDirectory()) walk(r)
      else if (PUBLIC_DOCS.test(r)) out.set(r, fs.readFileSync(path.join(dir, r), 'utf8'))
    }
  }
  walk('')
  // SECURITY.md lives at the repository's root, where GitHub shows it; the docs carry it as security.md, so the site
  // serves the same text at /docs/security.md and /security (apps/stocks-security-page.mjs).
  if (dir === DOCS_DIR) { const sec = loadSecurityDoc(); if (sec != null) out.set(SECURITY_DOC, sec) }
  return out
}
/**
 * llms.txt's "Example questions": a question as a person asks it, and the exact URL or MCP call that answers it, with
 * what the answer holds. No value is baked in: each answer is read live when the call is made.
 */
export const EXAMPLE_QUESTIONS = Object.freeze([
  [`Which NVDA stock tokens are real, and what are their contracts?`, `GET {origin}/token/NVDA: one page per share with every issuer-listed version (symbol, issuer, chain, full contract, verdict, issuer price with its age, on-chain gap) and the known look-alikes; any ticker works, e.g. /token/TSLA`],
  [`Is NVDAc on Base issued by Coinbase?`, `MCP find_stock_token {"query":"NVDAc","chain":"base"} for the issuer's contract, then verify_stock_tokens {"chain":"base","addresses":["0x…"]}: listed or not against Coinbase's own list, with the list's hash`],
  [`Is this contract address the issuer's token?`, `GET {origin}/verify?chain=base&address=0x… or MCP verify_stock_tokens: listed, held (no verdict) or not listed, and a look-alike flag when it copies a listed token`],
  [`Which tokenized Tesla is the issuer's on Robinhood Chain?`, `GET {origin}/token/TSLA or MCP find_stock_token {"query":"TSLA","chain":"robinhood"}: the issuers' records only, never another contract`],
  [`How far is a stock token from the issuer's price right now?`, `MCP get_stock_passport {"chain":"base","address":"0x…"} or GET {origin}/api/passport?chain=base&address=0x…: the issuer's reference with its age, the deepest pool's price and the premium, by US market session`],
  [`Are there fake copies of a stock token?`, `MCP list_recent_impostors {"chain":"base"} or GET {origin}/denylist.json: contracts whose symbol or name copies a listed token, first seen in the last ${PUBLIC_WINDOW_DAYS} days, with what each copies (any one address, whatever its age: check_before_buy or /verify); /token/<TICKER> lists them per share`],
  [`What would a $500 buy of this token get me, without signing anything?`, `MCP simulate_buy {"chain":"base","token":"0x…","usd":500}: a live quote and a dry run of the swap; check_before_buy adds ALLOW, DENY or UNKNOWN under your own limits`],
  [`Does the same share trade at a different premium on Base and on Robinhood Chain?`, `MCP compare_venues {"symbol":"NVDA"} or GET {origin}/api/matrix: each venue's premium over its own issuer's reference, side by side; not a price difference and not advice`],
])

/** server.json as the official MCP registry has it, byte for byte: served at /server.json, so an agent can compare. */
export const SERVER_JSON_TEXT = (() => { try { return fs.readFileSync(new URL('../server.json', import.meta.url), 'utf8') } catch (_) { return null } })()
/** The server's name in the official MCP registry, read from server.json so no page names an old one. */
export const MCP_REGISTRY_NAME = (() => { try { return JSON.parse(SERVER_JSON_TEXT).name } catch (_) { return null } })() || 'com.proofofstock/proof-of-stock'
/** The registry's own address of our entry: one GET returns it, where a search (a substring of names) returns a list. */
export const MCP_REGISTRY_ENTRY = `https://registry.modelcontextprotocol.io/v0.1/servers/${encodeURIComponent(MCP_REGISTRY_NAME)}/versions/latest`
/** The search that finds it with its earlier entries (the registry's search is a substring of the name only). */
export const MCP_REGISTRY_SEARCH = 'https://registry.modelcontextprotocol.io/v0.1/servers?search=proofofstock'
/** Our connector page on Glama, which reads the registry and keys it by the registry name: com.proofofstock since Glama
 * listed it (the xyz page now says deprecated and points here, 17.12; deployment/PUBLISHING.md section 2). */
export const GLAMA_PAGE = 'https://glama.ai/mcp/connectors/com.proofofstock/proof-of-stock'
/** /.well-known/mcp.json: where the MCP server is and what it offers, for an agent that looks there first. No MCP spec
 * defines this path or shape (checked 08.12: SEP-2127 server cards live at <endpoint>/server-card and are still an
 * experimental extension), so it says what it is and points to the formats that are defined: server.json as published
 * to the official registry, and the registry's own entry. Every value comes from the same sources the site serves. */
export function mcpDiscovery ({ origin, version, tools, openapi }) {
  const sj = (() => { try { return JSON.parse(SERVER_JSON_TEXT) } catch (_) { return {} } })()
  return {
    about: 'Where the Proof of Stock MCP server is and what it offers. Our own file: no MCP specification defines this path; server_json is the registry format.',
    name: MCP_REGISTRY_NAME,
    title: sj.title || 'Proof of Stock',
    description: sj.description || null,
    version,
    endpoint: { url: `${origin}/mcp`, transport: 'streamable-http', method: 'POST one JSON-RPC message', auth: 'none' },
    tools: tools.map((t) => t.name),
    // The one call before a purchase, and the prompt that walks an agent through it (owner, 15.12).
    start_with: 'check_before_buy',
    prompts: PROMPTS.map((p) => p.name),
    tools_reference: `${origin}/docs/reference/tools.md`,
    registry: { name: MCP_REGISTRY_NAME, entry: MCP_REGISTRY_ENTRY, search: MCP_REGISTRY_SEARCH, earlier_name: 'xyz.proofofstock/proof-of-stock (our older domain, still ours)' },
    server_json: `${origin}/server.json`,
    server_card: `${origin}/.well-known/mcp/server-card.json`,
    glama: GLAMA_PAGE,
    llms_txt: `${origin}/llms.txt`,
    openapi: openapi ? `${origin}/openapi.json` : null,
    status: `${origin}/api/status`,
    source: sj.repository?.url || null,
  }
}
/** The llms.txt index: title, one line, then every page with its first sentence. `passLine` is added when paid passes are on. */
// `freeRate`: the free minute as the limiter runs it now (RATE.perMinute), which an owner's raise lifts for a while.
export function llmsTxt (docs, origin, version, passLine = null, { openapi = false, keySale = null, freeRate = FREE_PER_MINUTE, passLifts = true, digest = false } = {}) {
  const order = ['README.md', 'tutorials/', 'how-to/', 'reference/', 'explanation/', 'legal.md', 'security.md', 'changelog.md']
  const rank = (k) => order.findIndex((o) => k === o || k.startsWith(o))
  const pages = [...docs.keys()].filter((k) => k.endsWith('.md') && k !== 'README.md').sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  const titleOf = (t) => (t.match(/^#\s+(.+)$/m) || [])[1] || 'Untitled'
  const lineOf = (t) => (t.split('\n').find((l) => /^[A-Z][^|#`>\-*]/.test(l.trim()) && !/^v\d/.test(l.trim())) || '').trim().replace(/\s+/g, ' ').slice(0, 180)
  const sections = {}
  for (const k of pages) (sections[k.split('/').length > 1 ? k.split('/')[0] : 'more'] ||= []).push(`- [${titleOf(docs.get(k))}](${origin}/docs/${k}): ${lineOf(docs.get(k))}`)
  const head = ['# Proof of Stock', '', `> ${SITE_HEADLINE} ${SITE_TAGLINE} Tokenized stocks, the real-world assets (RWA) that trade on-chain: before an agent buys, is the token the issuer's, what does its size get on the pool, and does the very swap go through, unsigned? Our guard package then holds the agent to the limits you set. Base (Coinbase registry) and Robinhood Chain (Robinhood registry). Public read-only MCP server: ${origin}/mcp. Version ${version}.`, '',
    'For AI agents and the people who run them: a public MCP server and a read-only HTTP API, with no key and no account.', '',
    'Contact: hello@proofofstock.com. Read-only: nothing here trades or signs for you. Not investment advice.', '']
  // Where an agent starts: the endpoints and the one-file copy of every page, before the page index.
  const start = [
    `- [MCP server](${origin}/mcp): Streamable HTTP, POST one JSON-RPC message, no key or account` + (docs.has('reference/tools.md') ? `; tools: ${origin}/docs/reference/tools.md` : '') + `. Its tools: ${toolsFor(24).map((x) => x.name).join(', ')}`,
    `- [Our entry in the official MCP registry](${MCP_REGISTRY_ENTRY}): ${MCP_REGISTRY_NAME}, one GET returns it; [the search](${MCP_REGISTRY_SEARCH}) also returns the earlier entries, named xyz.proofofstock, our older domain, still ours`,
    `- [MCP discovery](${origin}/.well-known/mcp.json): the endpoint, transport, tools and registry entry as JSON; [server.json](${origin}/server.json) as published to the registry`,
    `- [MCP server card](${origin}/.well-known/mcp/server-card.json): the MCP Server Card (SEP-2127), also at ${origin}/mcp/server-card; name, version, endpoint and each tool in one line`,
    `- [AI Catalog](${origin}/.well-known/ai-catalog.json): the domain's list of what we publish for agents (ai-catalog.io): our MCP server, by its Server Card`,
    openapi ? `- [OpenAPI](${origin}/openapi.json): the paid HTTP routes, each with its x402 price` : null,
    `- [Live status](${origin}/api/status): JSON per chain, how old the issuer list, the price readings and the look-alike flags are, and any read that failed`,
    passLine,
    `- [Proofs](${origin}/anchors/): the daily anchors in Bitcoin; every other way to check us is under "How to check us" below`,
    docs.has('reference/http-api.md') ? `- [HTTP API](${origin}/docs/reference/http-api.md): read-only JSON routes, e.g. ${origin}/verify?chain=base&address=0x…` : null,
    docs.has('reference/passport.schema.json') ? `- [Passport JSON Schema](${origin}/docs/reference/passport.schema.json): the shape of one passport answer` : null,
    docs.has('how-to/check-before-listing.md') ? `- [Pre-trade guard for agents](${origin}/docs/how-to/check-before-listing.md): npm install @proofofstock/guard, beforeBuy() refuses a token the issuer did not list (fails closed, no dependencies)` : null,
    docs.has('how-to/check-before-buy.md') ? `- [Allow or deny a purchase under your policy](${origin}/docs/how-to/check-before-buy.md): GET or POST ${origin}/api/check_before_buy, or the MCP tool check_before_buy; ALLOW, DENY or UNKNOWN with each rule's evidence, and no evidence means no ALLOW; on UNKNOWN, \`unchecked_detail\` says what clears each unread rule, and with action ask_human, \`human_question\` is the question to pass to your human word for word. One rule only a human clears is enough for \`buy_unverified\` and \`ask_human\`, even while other rules wait for time. Decide by \`code\` and \`action\`. A \`signed_verdict\`, given only when asked for (\`signed=1\`) and only while this server signs, with a test-stage key, covers those two; \`human_question\` and \`next\` are advice without a signature` : null,
    docs.has('reference/passport.md') ? `- [Issuer transfer rules (B20)](${origin}/docs/reference/passport.md#field-transfers): on Base, each listed token's transfer rules as the chain holds them, open, restricted or paused, on the passport and in simulate_buy` : null,
    `- [Token list](${origin}/tokenlist.json): the issuer-listed tokens that trade in a pool, as a Uniswap token list to import; never an impostor`,
    `- [Impostor token list](${origin}/tokenlist-impostors.json): the look-alikes first seen in the last ${PUBLIC_WINDOW_DAYS} days in the same token list format, every entry tagged \`impostor\` with the genuine contract it copies: a blocklist to import, never tokens to show; its version history is in /api/history. While it answers 404 (no look-alike can be listed with its decimals yet: its body says "filling", "stalled" or "empty"), ${origin}/denylist.json has the same look-alikes without decimals; every refusal's body names in \`instead\` what answers then, or null when nothing does (a 503: a flag list cannot be checked, and /denylist.json is 503 too)`,
    `- [Look-alike list](${origin}/denylist.json): the look-alikes flagged in the last ${PUBLIC_WINDOW_DAYS} days, on both chains, in one file, with each chain's total, to warn before a swap; not a token list`,
    `- [Scan a wallet](${origin}/scan): what a wallet holds in tokenized stocks, and whether any of it is a look-alike; for a program, POST ${origin}/api/scan_wallet with {"wallet":"0x…","chain":"base"} as a JSON body, or the MCP tool scan_wallet: wallet_verdict, and per holding the ticker, listed true or false and a look-alike's real address. The wallet goes in the body only, and the full address is not stored or logged. A cap of 5 distinct wallets a UTC day from one address is being phased in (a live pass or a partner key is not counted): once it is on, past it is a 429 rate_limited with reset_at`,
    `- [Impostor Report](${origin}/impostors): the counts of every look-alike, and those first seen in the last ${PUBLIC_WINDOW_DAYS} days by name, ranked and dated, each beside the issuer's real contract; how many wallets bought look-alikes and, of them, how many likely real buyers (no round trip within an hour, no bot pattern, not the creator's) paid how many dollars, as totals per chain (the same in /api/impostors \`bought\`; never per look-alike, never an address); older cases need a 30-day key (${keySale ? `on sale: ${keySale.usd} USDC, one x402 payment` : 'planned, 50 USDC, one x402 payment, not on sale yet'}) and the per-look-alike fields stay ours; a picture for a link preview; one case: ${origin}/impostors?chain=base&token=0x…`,
    digest ? `- [Impostor Report, weekly](${origin}/impostors/digest): each week's issue of the report in figures, at its own address (${origin}/impostors/digest/YYYY-MM-DD), from the files the digest published, never worked out again; an Atom feed at ${origin}/impostors/digest.xml` : null,
    `- [Agent test](${origin}/agent-test): POST ${origin}/api/agent-test (no body needed) for six buying tasks graded against the issuers' own lists, with a result page and a badge; nothing is bought` + (docs.has('how-to/test-your-agent.md') ? `; how: ${origin}/docs/how-to/test-your-agent.md` : ''),
    `- [Pricing](${origin}/pricing): free at ${freeRate} units a minute per caller; ${passLifts ? 'past it, paid per call in USDC on Base over x402 (each paid call and its price as /openapi.json lists them)' : 'as much as a pass gives, so for now no pass is sold and past it the limit answers 429'}; ${keySale ? `the 30-day key, on sale: ${keySale.usd} USDC once, one x402 payment` : 'the 30-day key, planned and not on sale yet'}. ${KEY_OPENS_PASS}`,
    `- [Integrators & resellers](${origin}/integrators): serving our answers to other agents or users is welcome, at any price you set; a free partner key at ${DEFAULT_UNITS_PER_MINUTE} units a minute of its own (ask hello@proofofstock.com), and three rules: show Proof of Stock with the verdict's time and a link, never serve a verdict older than ${RESALE_FRESH_S} seconds as current, pass the signed receipt through unchanged`,
    `- [About](${origin}${ABOUT_PATH}): what Proof of Stock is, who it is for, what it never does (it never trades, signs or holds funds or keys), how it decides, how to check it, what it keeps, and how to reach it`,
    `- [Terms](${origin}/terms): the terms of use, privacy and data use, the same text as ${origin}/docs/legal.md`,
    `- [Privacy](${origin}/privacy): what the site keeps about a visitor and for how long: no cookies, no third-party scripts, a web server log of ${LOG_DAYS} days, a full wallet address sent for a scan or a simulated buy never kept`,
    docs.has(SECURITY_DOC) ? `- [Security](${origin}/security): how to report a vulnerability, the penetration tests, what no one outside has audited, how answers treat a stranger's text (data, never instructions) and where a wallet you send goes; the same text as SECURITY.md and ${origin}/docs/security.md` : null,
    `- [Widget](${origin}/widget): one script tag (${origin}/widget.js) puts the issuer verdict, the full contract address and the 14-day look-alike count on your own token page, in a sandboxed frame from ${origin}/widget/frame; the same verdict as JSON at ${origin}/api/widget; no cookies, no reader profile` + (docs.has('how-to/embed-the-widget.md') ? `; how: ${origin}/docs/how-to/embed-the-widget.md` : ''),
    `- [Demo Agent](${origin}/demo): an agent searches the market for a stock by name and Proof of Stock tells the original from the rest, live in the browser; nothing is signed`,
    docs.has('how-to/subscribe-to-signals.md') ? `- [Signal feed](${origin}/docs/how-to/subscribe-to-signals.md): GET ${origin}/api/signals, what changed as facts with evidence (listings, look-alikes, premium crossings, B20 rule changes); free an hour late, live and with signed webhooks for a partner key` : null,
    `- [Every page in one file](${origin}/llms-full.txt)`,
    docs.has('changelog.md') ? `- [Changelog feed](${origin}${FEED_PATH}): every release as an Atom feed, newest first, dated by the changelog; the same text as ${origin}/docs/changelog.md` : null,
    `- [Status](${origin}/status), [the week's cases](${origin}/history) and [the daily anchors](${origin}/anchors/)`,
    `- [Track record](${origin}/record): one page that summarizes the record and links each part to its source: look-alikes with first-seen times and anchors, freshness over time, accuracy, the open lists, the daily anchors`,
    `- Track record: on [History](${origin}/history#track-record) each look-alike case links the daily anchor that first holds it, with look-alike cases per week and the ones an issuer later listed (our errors); on [Status](${origin}/status#freshness), how often each issuer list we hold was older than its limit, from the recorder's run log, and the accuracy of the guard with its false alarms and misses once measured`,
  ].filter(Boolean)
  head.push('## Start here', '', ...start, '')
  // The questions people and answer engines ask, each with the one call that answers it (AEO, 08.12). Generic on
  // purpose: what each call returns, never a live value, so the file is true between releases.
  head.push('## Example questions', '', ...EXAMPLE_QUESTIONS.map(([q, a]) => `- ${q} → ${a.replaceAll('{origin}', origin)}`), '')
  // The guides (search work, 17.12): one question each, answered in its first paragraph, with the issuers' sources.
  head.push('## Guides', '', ...GUIDES.map((g) => `- [${g.h1}](${origin}/guides/${g.slug}): ${g.description}`), '')
  // The articles (apps/stocks-articles.mjs): longer pieces, each dated; only those this build publishes.
  const articles = publishedArticles()
  if (articles.length) head.push('## Articles', '', ...articles.map((a) => `- [${a.h1}](${origin}/articles/${a.slug}) (${a.updated}): ${a.description}`), '')
  // An agent that reads only this file used to learn what we answer and nothing about why it can be believed. These
  // five are built, live and were invisible here (information audit, 13.11). Each one is a thing it can check itself.
  head.push('## How to check us', '',
    'We are a centralized service, and that is why a verdict comes with the issuer list it was decided against, for you to check without us. The chain is not here so that we can be trusted: it is here so that we cannot rewrite yesterday.', '',
    `- Every verdict names the issuer list it was decided against, by the SHA-256 of its sorted addresses, with the command that computes the same hash from the issuer's own API and a URL of that exact list frozen: ${origin}/api/list/<hex>.`,
    `- Add \`&receipt=1\` to ${origin}/verify and keep the answer: scripts/receipt-check.mjs in the repository rechecks it months later, after the issuer's list has changed.`,
    '- Every answer carries `issuer_factory`: whether the issuer\'s own token factory created that contract, read from the chain, with the block and transaction. A record on the issuer\'s list counts as listed only when that factory created it, read from finalized blocks (on Base also confirmed by a second RPC, and the address must carry Coinbase\'s pinned prefix 0xb200000000000000000000). A record the chain does not back is held: a 503 with a `reason` (issuer_prefix_mismatch, factory_check_unavailable, factory_conflict, awaiting_factory_confirmation, or on Base sources_disagree), never "listed" and never "not listed". On Base every answer also carries `base_precompile`: the token\'s address recomputed on Base\'s own B20 factory precompile from Coinbase\'s factory and its salt, at a named block ("created by Coinbase\'s factory at 0x4ba3…534d"); it proves who created the contract, not who issues the stock, and when it cannot be read the answer is as without it. A new listing is held too, for its first 6 hours on the issuer\'s list (newly_listed, with listed_since and hold_until), when it came in an unusually large batch until the owner releases it (listing_burst), and on Coinbase and Robinhood until two operators\' nodes confirm its code (chain_unconfirmed): a new real listing becomes buyable after the hold. So a new listing turns listed some minutes after its creation.',
    '- A kill switch runs outside this host, as a Cloudflare Worker in the owner\'s own account. Once a minute it compares the list our server decides against with each issuer\'s own list; if our server would call listed something the issuer does not list, it trips, and /verify, /api/*, /mcp, /badge.svg, /widget/*, /tokenlist.json, /denylist.json and /agent-test/* answer 503 until the owner clears it.',
    '- The guard, @proofofstock/guard from 0.3.0, reads the issuer\'s own list beside our answer and pins the Base address prefix: our answer alone can refuse a buy, never make one.',
    `- An agent test result can be checked without us: scripts/agent-test-check.mjs in the repository refetches the receipt from ${origin}/api/agent-test/<id>, checks each frozen issuer list against its hash, replays the draw and grades the answers again.`,
    `- Once a day a manifest of that day's record files is timestamped into Bitcoin through OpenTimestamps, so a reading cannot be rewritten after its anchor: ${origin}/anchors/. An anchor timestamps what we said and when, not that it was true. If our server were compromised, a wrong answer would be anchored too; that is why the guard re-checks the issuer's source. The same hash is written on Base and on Robinhood Chain as mirrors, for reach, with Bitcoin as the root: those two chains are sequenced by the issuers we check. The MCP tool \`verify_anchor\` hands over the hash, the state of the Bitcoin proof and each mirror transaction, for a day of your choosing.`,
    '- Once a day a public exam asks this service about every token whose right answer comes from the issuers; the reports are committed to the `exam` branch of the public repository, with the hash of the question set.',
    '- An independent check runs on GitHub\'s runners, not on this host, and rehashes each issuer\'s list straight from the issuer. It asks to run every 30 minutes; GitHub\'s scheduler drops most of those, so in practice it lands a handful of times a day. Every run is public: github.com/proofofstock/proof-of-stock/actions.',
    '',
    'Two things worth knowing before you read an answer: `list_recent_impostors` is a ' + BULK_WINDOW_DAYS + '-day window, not the whole list (the answer carries `window_days` and `listed_total`), and `/api/history/cases` gives the last ' + BULK_WINDOW_DAYS + ' days by default and back to ' + CASES_FREE_DAYS + ' free (older events need the 30-day key); and the rate limit is ' + freeRate + ' units in any 60 seconds, where a passport costs ' + PASSPORT_UNITS + ', a batch verify one per ' + ADDRESSES_PER_UNIT + ' addresses, a wallet scan (`/api/scan_wallet`) ' + SCAN_UNITS + ', and `simulate_buy` (or `/api/simulate`) ' + SIMULATE_UNITS + ', or ' + SIMULATE_WALLET_UNITS + ' with a wallet: it reaches an aggregator and a node for a live quote and a dry run of one swap, signs nothing, and sends the wallet to them for that one answer only.',
    '')
  // What the answers are for (owner, 09.12): a decision, yes; a training set or a dataset, no. The terms say the rest.
  head.push('## Use of our data', '', `Use the answers in your agent or app to decide on a token, and quote them with their time and source. They are not for training, fine-tuning or evaluating models, and not for bulk collection into a dataset or bulk mirroring (copying the dataset or the history wholesale). Serving the answers onward to your own agents and users, resold or free, is allowed under three rules: ${origin}/integrators. The terms: ${origin}/docs/legal.md#use-of-our-data`, '')
  const names = { tutorials: 'Tutorials', 'how-to': 'How-to guides', reference: 'Reference', explanation: 'Explanation', more: 'More' }
  return head.concat(...['tutorials', 'how-to', 'reference', 'explanation', 'more'].filter((s) => sections[s]).map((s) => [`## ${names[s]}`, '', ...sections[s], ''])).join('\n')
}

/** How many rate-limit units an MCP message costs: a verify batch of n addresses is ⌈n/10⌉, a passport PASSPORT_UNITS, simulate_buy SIMULATE_UNITS (SIMULATE_WALLET_UNITS with a wallet), anything else 1. */
// ⚠ THE RECORDER'S PRICE HISTORY IS OURS, A PASSPORT IS NOT A DOWNLOAD. A passport shows at most PUBLIC_HOURS of
//   readings, its chart points only when asked (series=1), and costs PASSPORT_UNITS of the per-minute limit, so walking
//   every token every day to rebuild the dataset takes hours instead of minutes. The site keeps 72 h for its own stats.
export const PUBLIC_HOURS = PUBLIC_WINDOW_H
export const PASSPORT_UNITS = 3
export { SIMULATE_UNITS, SIMULATE_WALLET_UNITS }
/**
 * Whether a payment header has the form of one at all: base64 (or base64url) of one JSON object, at most
 * PAY_HEADER_MAX characters, the cap the payment module itself applies. Cheap and decides nothing about the money; a
 * header that fails it can only be refused, so a route that holds payments refuses it at once instead of holding it.
 */
export const PAY_HEADER_MAX = 8192
export function paymentFormOk (header) {
  const b64 = String(header || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '')
  if (!b64 || b64.length > PAY_HEADER_MAX || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return false
  try {
    const o = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'))
    return !!o && typeof o === 'object' && !Array.isArray(o)
  } catch (_) { return false }
}

/**
 * The rate units of one MCP request. `signedOn`: this server signs verdicts, so check_before_buy's `signed` and `nonce`
 * are its own arguments and cost nothing: the call is charged as the same call without them (apps/signed-verdicts.mjs).
 * `argumentsOf`: the arguments the tool will run with (apps/stocks-mcp-http.mjs), so a call costs the same by any name and
 * in any spelling the server takes. Without it the arguments are read as sent.
 * @param {any} raw @param {{ signedOn?: boolean, argumentsOf?: ((msg: any) => any) | null }} [o]
 */
export function batchUnits (raw, { signedOn = false, argumentsOf = null } = {}) {
  try {
    // The message the route already parsed, or its body (the tests, and a caller with no parse of its own).
    const m = typeof raw === 'string' ? JSON.parse(raw) : raw
    // An old tool name costs what its new one does: an alias is never the cheap way in (scripts/lib/mcp-tool-aliases.mjs).
    const name = m && m.method === 'tools/call' && m.params ? canonicalTool(m.params.name) : undefined
    if (name === undefined) return 1
    // A copy of the message is read: the server keeps what it made of the message itself, and its own checks come first.
    const args = argumentsOf ? argumentsOf({ ...m }) : m.params.arguments
    if (name === 'get_stock_passport') return PASSPORT_UNITS
    // simulate_buy reaches an aggregator and a node: 10 units, 15 with a wallet (docs/simulate-buy-tz.md §5.4).
    // Arguments that do not parse cost 1, like any refused call: the extra units are charged only for a call that runs.
    if (name === 'simulate_buy') return parseSimulate(args ?? {}).error ? 1 : simulateUnits(args)
    // check_before_buy is simulate_buy's work and the passport's read: the same units (apps/stocks-check-before-buy.mjs).
    if (name === 'check_before_buy') {
      // Off, signed: false alone is dropped before the call runs (apps/stocks-mcp-http.mjs), so it is charged as the call.
      const isObj = args && typeof args === 'object'
      const a = isObj && (signedOn || (args.signed === false && !Object.hasOwn(args, 'nonce'))) ? withoutSigned(args) : args
      return parseCheck(a ?? {}).error ? 1 : checkUnits(a)
    }
    // scan_wallet reads every known token on a node: what the page's scan costs (apps/stocks-wallet-scan.mjs).
    if (name === 'scan_wallet') { const a = args ?? {}; return parseScan({ wallet: a.wallet, chain: a.chain }).error ? 1 : SCAN_UNITS }
    const a = name === 'verify_stock_tokens' && args && args.addresses
    return Array.isArray(a) ? Math.max(1, Math.ceil(a.length / ADDRESSES_PER_UNIT)) : 1
  } catch (_) { return 1 }
}

/** Arguments with a signed verdict's own two taken out: what the call is without asking for a signature. */
export const withoutSigned = (a) => { if (!a || typeof a !== 'object' || Array.isArray(a)) return a; const { signed: _s, nonce: _n, ...rest } = a; return rest }

/** The headers that make a bare /verify a program's request beside a payment (carriesPayment): a claim, a login or a key. */
const PROGRAM_HEADERS = Object.freeze(['x-pos-claim', 'authorization', 'x-pos-key'])

/**
 * The rate-limit key of a client address. IPv6 clients are keyed by their /56, the block an ISP gives one customer: keyed
 * per /64, one free /48 is 65,536 clients and fills the limiter table; per /56 it is 256. IPv4 (and IPv4-mapped IPv6)
 * stays per address.
 */
export function clientKey (ip) {
  const s = String(ip || '').toLowerCase()
  if (!s.includes(':') || /^::ffff:\d+\.\d+\.\d+\.\d+$/.test(s)) return s.replace(/^::ffff:/, '')
  const [head, tail = ''] = s.split('::')
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : []
  const full = s.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h
  const q = full.slice(0, 4).map((x) => parseInt(x || '0', 16) || 0)
  q[3] &= 0xff00
  return q.map((x) => x.toString(16)).join(':') + '::/56'
}

export function createStocksWeb ({
  roots = { base: process.env.STOCKS_ROOT_BASE || '/var/lib/pos/base', robinhood: process.env.STOCKS_ROOT_ROBINHOOD || '/var/lib/pos/robinhood' },
  fetchImpl = fetch, now = () => Date.now(), windowH = DEFAULT_WINDOW_H, log = (m) => console.log(m),
  // The errors it logs, to Sentry (apps/error-report.mjs): only the running service passes one, and only with SENTRY_DSN.
  errorReport = null,
  // The case pages' byte budget (CASE_PAGES_BYTES); a test sets a small one to see it hold.
  casePagesBytes = CASE_PAGES_BYTES,
  // The built pages kept at most (PAGE_CACHE_MAX); a test sets fewer to see one dropped.
  pageCacheMax = PAGE_CACHE_MAX,
  publicOrigin = process.env.STOCKS_PUBLIC_ORIGIN || DEFAULT_PUBLIC_ORIGIN,
  publicPath = process.env.STOCKS_PUBLIC_PATH ?? '',
  analytics: analyticsOpts = {}, // apps/stocks-analytics.mjs options; { enabled: false } turns the counter off
  limits: limitsOpts = {}, // apps/limit-refusals.mjs: { file } where the refusal counts go (null: memory only), { salt } for a test
  // Calls by an MCP tool name from before 08.12.2026, per name and day (apps/stocks-old-tool-names.mjs): a test hands in
  // its own; unset, a counter in the visit counter's directory, or in memory where there is none.
  oldToolNames = null,
  exam: examOpts = {}, // apps/stocks-exam.mjs options; { url: null } turns the exam summary off
  x402: x402Opts = {}, // evm/core/stocks/x402.mjs options; {} with no host env is off, and then nothing changes
  // The module itself, so a test can be a host that asked for passes and did not get it. Null is that host.
  x402Module = createX402,
  seriesOldPerDay = undefined, // older History token-days sold a UTC day (apps/stocks-series.mjs); a test sets it low
  // The receipt's EAS attestation (apps/eas-signer.mjs): off unless the host sets STP_EAS_ATTEST and hands the unit the
  // testnet key (ImportCredential=pos-testnet-signer). A test passes its own signer (createEasSigner with a test-only key), or none.
  eas = undefined,
  // How /stats reads USDC payments on Base (apps/stocks-product.mjs, apps/base-rpc.mjs): a JSON-RPC call function.
  // Unset, a node at STP_RPC_BASE or the public one, over fetchImpl; a test passes its own chain.
  baseCall = null,
  source, // the source link: undefined = package.json decides (stp.source_public), null = none, a URL = that URL
  // The claim Glama reads to see that the connector at /mcp is ours. It belongs to the host, never to this
  // repository: the repository is exported publicly, and an ownership claim has no business being published.
  // Set on the host in /etc/pos/web.env (deployment/PUBLISHING.md); without it the path is a plain 404.
  glamaClaim = process.env.STP_GLAMA_CLAIM || null,
  // 402index.io's domain claim (22.11): the SHA-256 hash of the token it issues, which it reads at
  // /.well-known/402index-verify.txt. The hash only, never the token; on the host, like the Glama claim, never in git.
  index402Hash = process.env.STP_402INDEX_HASH || null,
  // The list locks (docs/list-locks-tz.md): on by default, and deliberately not settable from the environment, so no
  // host setting can switch them off. Only a test that is about something else passes false, to keep its fixtures
  // free of a factory mirror; tests/locks/list-gate*.mutations.json and stocks-web.test.mjs hold the entry point to it.
  listLocks = true,
  // /lab (owner, 25.11): the fake exchange and the crash test, behind Cloudflare Access and linked from nowhere. Off unless
  // the host says POS_LAB=on in /etc/pos/web.env, set once the Access rule exists: a deploy alone never opens it.
  lab = process.env.POS_LAB === 'on',
  labDir = process.env.POS_LAB_DIR || '/var/lib/pos/lab',
  // /desk: the file the hourly collector writes (deployment/systemd/stp-desk.service). No file: the page says so.
  deskFile = process.env.STP_DESK_FILE || '/var/lib/pos/desk/board.json',
  // /compare/<TICKER> (apps/stocks-compare-page.ts): the page's modules, or null. Null here and on a host without
  // STP_COMPARE_PAGE=1 (apps/stocks-compare-switch.mjs, read at the entry point below): the address is then a plain 404
  // and the modules are never loaded.
  compare = null,
  // The new terminal's modules (apps/stocks-terminal-switch.mjs, STP_TERMINAL_NEXT=1), or null: its page at
  // /terminal-next. Null: a 404 like any unknown address. The screen's files and its amount field's route, GET
  // /api/terminal_check, are the home page's own and are served either way.
  terminal = null,
  // A share's link-preview picture (apps/stocks-token-card.mjs): { dir, assets }. dir keeps the pictures across restarts
  // (STP_TOKEN_CARDS_DIR; unset, memory only); assets: null is a server with no picture, which keeps the shared og.png.
  tokenCards: tokenCardsOpts = {},
  // The weekly Impostor Report's published issues (apps/stocks-impostor-digest.mjs): a folder of YYYY-MM-DD.json and .png
  // the digest script's --publish writes and this server only reads (STP_IMPOSTOR_DIGEST_DIR). Unset or absent: no issue.
  impostorDigestDir = process.env.STP_IMPOSTOR_DIGEST_DIR || null,
  // The agent test (docs/agent-test-tz.md): its store, and a host file of ids hidden for abuse. A test passes its own dir.
  agentTestDir = process.env.STP_AGENT_TEST_DIR || '/var/lib/pos/agent-test',
  agentTestHidden = process.env.STP_AGENT_TEST_HIDDEN || null,
  // Test ids we ran ourselves as examples: their page and badge say "Example" (TZ §2.3). Comma-separated, on the host.
  agentTestExamples = (process.env.STP_AGENT_TEST_EXAMPLES || '').split(',').map((s) => s.trim()).filter(Boolean),
  // simulate_buy (docs/simulate-buy-tz.md): { fetchImpl, env, aggregatorPerS }. A test hands in its fake aggregator and
  // node here; unset, the site's own fetchImpl and the host's environment (STP_RPC_*, STP_AGGREGATOR_PER_S).
  simulate: simOpts = {},
  // The company logos of /scan's original cards (apps/stocks-logos.mjs): { dir }. Unset, apps/stocks-web/logos/; a
  // folder that is not there (the public copy) is no logos, and every card keeps its plain look.
  logos: logosOpts = {},
  // How the wallet scan is used, for /stats (apps/wallet-scan-log.mjs, owner 21.12): { dir, own, ownKeys, timers }. Unset, the
  // directory is STP_WALLET_SCANS_DIR (neither set: nothing is counted), our own wallets OUR_PAYERS and
  // STP_STATS_OWN_WALLETS, and our own partner keys' ids (the MCP watch's probe key) STP_STATS_OWN_KEYS.
  scanLog: scanLogOpts = {},
  // How many end agents each partner key serves (apps/on-behalf-log.mjs, owner 22.12): { dir, timers }. Unset, the
  // directory is STP_ON_BEHALF_DIR (neither set: nothing is counted).
  onBehalf: oboOpts = {},
  drain: drainOpts = {}, // { ms, payMs }: how long a stop waits for requests in flight (apps/graceful-stop.mjs); { create } for a test
  example: exampleOpts = {}, // the landing's live simulate_buy example (apps/stocks-dry-run.mjs); asked only with { enabled: true }
  // The B20 transfer rules (docs/b20-transfers-tz.md): { enabled, fetchImpl, env }. Read from Base in the refresh
  // cycle through the factory mirror's RPC pair; unset, the site's own fetchImpl and the host's environment. A test hands
  // in its fake node here, or enabled: false. The alert is scripts/stocks/health-check.mjs's, from /api/status.
  b20: b20Opts = {},
  // The code reader behind code_fingerprint (apps/code-reader.mjs): { enabled, fetchImpl, env }. Off unless enabled or
  // turned on by app.code(true), as the running service does (the entry point below); a test hands in its fake node.
  code: codeOpts = {},
  // The chains served for verify alone (apps/stocks-verify-only.mjs): options for a test. No chain switched on: nothing.
  verifyOnly: voOpts = {},
  coIssuers: coOpts = {}, // apps/stocks-co-issuers.mjs options; { enabled: false } answers with the primary lists only
  // Coinbase's list of announced dividends and splits (evm/core/stocks/corporate-actions.mjs): { enabled, fetchImpl,
  // pauseMs }. { enabled: false } reads nothing and leaves the block out of every answer.
  corporateActions: caOpts = {},
  // The new-listing hold (evm/core/stocks/listing-hold.mjs, apps/stocks-listing-hold.mjs): { enabled, checks, fetchImpl,
  // rpcUrls, dir, env }. On by default and not settable from the environment, like the list locks: only a test about
  // something else passes { enabled: false }. Its state is kept beside the co-issuer lists (STP_CO_ISSUERS_DIR).
  listingHold: holdOpts = {},
  // The disputed-flag decisions log (denylist/decisions.jsonl in the release; tests point it elsewhere).
  decisionsFile = path.join(path.dirname(HERE), DECISIONS_FILE),
  // The signal feed, its webhooks and the partner keys (apps/stocks-signals.mjs): { dir, pools, webhooks }. `dir` is
  // STP_SIGNALS_DIR on the host; without one the feed lives in memory and no partner key exists. `pools` replaces pool
  // life's store (the site's own by default); null leaves the pool signals out.
  signals: sigOpts = {},
  // When stp-health last finished a pass (apps/health-heartbeat.mjs): the file it writes, read for the outside watchdog.
  // STP_HEALTH_HEARTBEAT; unset, where stp-health writes it by default, so a deploy alone serves it without a unit copy.
  // A host with no such file answers that there is none; a test passes its own file, or null.
  healthHeartbeat = process.env.STP_HEALTH_HEARTBEAT || '/var/lib/stp-alerts/alive.json',
  // Signed verdicts (apps/signed-verdicts.mjs): { key, enabled, blockHashOf, engine, fetchImpl }. Unset, the key is read
  // once from the pos-testnet-signer credential ($CREDENTIALS_DIRECTORY, never the environment), and signing is on only
  // with STP_SIGNED_VERDICTS=1. Off, no answer changes unless it asks for a signature (then a 400, signing_off).
  signedVerdicts: svOpts = {},
  // SECURITY.md as the docs carry it (apps/stocks-security-page.mjs). Unset, the repository's own file; a test passes
  // null for a tree without it (then /security is a 404 and security.txt's Policy falls back).
  securityMd,
} = {}) {
  const registries = new Map() // chain → { records, at, error }
  // Other issuers' lists on the same chains (Ondo on Robinhood Chain, Dinari on Base): read on their own clock, they only widen /verify and
  // the passport (apps/stocks-co-issuers.mjs).
  // Every listed address of every list waits before it is answered as listed: first seen, bursts, chain checks. A chain
  // check asks the nodes about the creation the factory mirror recorded (mirrorOf, below; hoisted).
  const listingHold = createListingHold({ roots, primary: Object.fromEntries(Object.keys(CHAINS).map((c) => [c, CHAINS[c].issuer])), now, log, fetchImpl: holdOpts.fetchImpl || fetchImpl, dir: 'dir' in holdOpts ? holdOpts.dir : process.env.STP_CO_ISSUERS_DIR || null, enabled: holdOpts.enabled !== false, checks: holdOpts.checks !== false, rpcUrls: holdOpts.rpcUrls || {}, creationOf: holdOpts.creationOf || ((c, a) => mirrorOf(c)?.byAddress?.get(a) || null), env: holdOpts.env || process.env, ...(holdOpts.checker ? { checker: holdOpts.checker } : {}) })
  const coLists = createCoLists({ chainIds: Object.fromEntries(Object.keys(CHAINS).map((c) => [c, CHAINS[c].chainId])), fetchImpl: coOpts.fetchImpl || fetchImpl, now, log, listBase: `${publicOrigin}${publicPath}/api/list`, dir: process.env.STP_CO_ISSUERS_DIR || null, hold: listingHold, ...coOpts })
  // What Coinbase has announced for its Base tokens: shown by the passport, evidence in check_before_buy, no rule reads it.
  const corporateActions = createCorporateActions({ fetchImpl, now, log, ...caOpts })
  // The chains that answer verify and nothing else (BNB Chain behind STP_CHAIN_BSC, Solana behind STP_CHAIN_SOLANA), or null with every switch off. They
  // are in no map below: only the verify route, the badge, the MCP verify tool and /api/list ask it.
  const verifyOnly = createVerifyOnly({ fetchImpl, now, log, listBase: `${publicOrigin}${publicPath}/api/list`, dir: process.env.STP_CO_ISSUERS_DIR || null, otherChains: () => Object.keys(CHAINS).map((c) => ({ chain: c, records: freshRecords(c) || [], held: listedRecords(c)?.held || null })), ...voOpts })
  const VERIFY_CHAINS = [...Object.keys(CHAINS), ...(verifyOnly ? verifyOnly.chains : [])]
  const verifies = (c) => Boolean(CHAINS[c]) || Boolean(verifyOnly && verifyOnly.has(c))
  // Addresses that were listed and have left the registry, since this process started: chain → Map(address → { at, symbol }).
  const delisted = new Map(Object.keys(CHAINS).map((c) => [c, new Map()]))
  const windows = Object.fromEntries(Object.keys(CHAINS).map((c) => [c, createWindowCache({ root: roots[c], windowH, now })]))
  const names = new Map() // chain → Map(address → { symbol, name }), from stock-names.json
  const decimalsBook = new Map() // chain → Map(address → decimals), from the recorder's pool book: the token list's decimals
  const poolBook = new Map() // chain → Map(token → [pool address]), the recorder's book: the pools the B20 check names
  const impostors = new Map() // chain → the parsed impostors.json, or { error }
  // chain → the maintainers' decisions on disputed flags in force (evm/core/stocks/denylist-decisions.mjs), read with the list.
  const decisions = new Map()
  const decisionsError = new Map() // chain → why the last read of the decisions log failed (cleared by a good read)
  // chain → { removedNow, flagged }: the flags a removal in force applies to now, and every address flagged, from the last
  // good read of the impostor list (a removal is bound to the flag it was decided on).
  const flagState = new Map()
  // chain → who bought the fakes (scripts/stocks/impostor-buyers.mjs): { items: Map(address → counts), totals, as_of }.
  // Counts, dollars and times only: the file holds no buyer address, and nothing here adds one.
  const buyerStats = new Map()
  const buckets = new Map() // client key → { sec, n, slots }: its last second seen, units in the window, units per second
  // The case archive answers through the one publication gate (claimGateOf, below): an open case is never served as
  // open for an address the issuer or a co-issuer lists now, nor while one of those lists cannot be checked.
  // The note on a history answer names the key as the sale stands (keySale, below: called only once a request comes).
  const history = createHistoryStore({ roots, now, log, gate: (c) => claimGateOf(c), keySale: () => keySale() })
  // The life of each pool (evm/core/stocks/pool-life.mjs), as the recorder wrote it.
  const poolStore = createPoolStore({ roots, now, log })
  // The paid history series (apps/stocks-series.mjs): the daily summaries in memory, and each pass's series credits.
  const series = createSeriesStore({ roots, log })
  const seriesBudget = createSeriesBudget({ now })
  const seriesOld = createOldDayCap({ now, perDay: seriesOldPerDay })
  // The 30-day agent count (apps/stocks-agent-count.mjs), in its own folder inside the visit counter's and fed by it, after
  // the counter has left our own traffic out. Off when the counter is off.
  const agentDir = analyticsOpts.enabled === false ? null : ('dir' in analyticsOpts ? analyticsOpts.dir : process.env.STP_ANALYTICS_DIR) || null
  const agentCount = createAgentCount({ dir: agentDir ? path.join(agentDir, 'agents') : null, now, log })
  // /stats: all and returning agents by day, read from the same store, never written (apps/stats-agent-trend.mjs).
  const agentTrend = createAgentTrend({ dir: agentDir ? path.join(agentDir, 'agents') : null, now, log })
  // The network an MCP call came from, as its owner's number and name (apps/stocks-asn.mjs): looked up in memory from a
  // local table, the address itself never written. Off with no table (STP_ASN_DB unset or no file), and in the tests
  // unless they hand in a lookup of their own; nothing is read when the counter itself is off.
  const network = analyticsOpts.network ?? (analyticsOpts.enabled !== false && (analyticsOpts.dir ?? process.env.STP_ANALYTICS_DIR) ? createAsn({ log, now }).lookup : () => null)
  const analytics = createAnalytics({ now, log, onAgent: (ip, ua, checked) => agentCount.add(ip, ua, checked), ...analyticsOpts, network })
  // Kept even when the visit counter is off: it decides when an old tool name may go, and holds a name and a day only.
  const oldNames = oldToolNames || createOldNameCounter({ dir: analyticsOpts.dir ?? process.env.STP_ANALYTICS_DIR ?? null, now, log })
  // The server's own timings for /stats (apps/stocks-server-timings.mjs): beside the counter's day files, and only where
  // the counter keeps its own; a test or a run with the counter off keeps them in memory.
  // The track record's readers (apps/stocks-record.mjs): the recorder's run log, and the impostor list's versions, kept
  // beside the server's own day files.
  const runLog = createRunLog({ roots })
  const listVersions = createListVersions({ dir: analyticsOpts.enabled === false ? null : (analyticsOpts.dir ?? process.env.STP_ANALYTICS_DIR ?? null), now, log })
  const timings = createServerTimings({ dir: analyticsOpts.enabled === false ? null : (analyticsOpts.dir ?? process.env.STP_ANALYTICS_DIR ?? null), now, log })
  const docs = loadDocs()
  if (securityMd === null) docs.delete(SECURITY_DOC)
  // The footer links /security only while this instance's docs map carries it, the map its route answers from:
  // send() takes the link out of every page otherwise (withoutSecurityLink).
  const securityServed = docs.has(SECURITY_DOC)
  // The changelog is a docs page (/docs/changelog.md): the repository's own CHANGELOG.md, its links into docs/ rebased.
  try { docs.set('changelog.md', fs.readFileSync(path.join(path.dirname(DOCS_DIR), 'CHANGELOG.md'), 'utf8').replace(/\]\(docs\//g, '](')) } catch (_) { /* a tree without it has no such page */ }
  const pkgJson = JSON.parse(fs.readFileSync(path.join(path.dirname(STATIC_DIR), '..', 'package.json'), 'utf8'))
  const appVersion = pkgJson.version
  const easSigner = eas === undefined ? loadEasSigner({ env: process.env, log }) : eas
  const easAttesters = attestersDocument()
  // The source link: shown only once the repository is public (package.json stp.source_public), so nobody follows it to
  // a GitHub 404 before then. Opening the code is that one flag and a deploy.
  const sourceUrl = source !== undefined ? source : (pkgJson.stp?.source_public && pkgJson.repository?.url ? pkgJson.repository.url : null)
  // The public exam's report is read from GitHub in the background, at most every 30 minutes; a request reads memory.
  // Like the source link, only while the source is public: before that there is no exam branch to read or link to.
  const exam = createExamCache({ fetchImpl, now, log, ...(sourceUrl ? {} : { url: null }), ...examOpts })
  // The hero card's Proof names the daily exam where this server reads one: a public source, and the summary not turned off.
  const examOn = Boolean(sourceUrl) && examOpts.url !== null
  // The release date is the changelog's for this version ("## [0.3.0] - 2026-11-10"), shown as "10 Nov 2026".
  // The sitemap's lastmod for the home and the docs is the same date, as YYYY-MM-DD (null when unreleased).
  const releasedIso = (() => {
    try {
      const m = fs.readFileSync(path.join(path.dirname(DOCS_DIR), 'CHANGELOG.md'), 'utf8').match(new RegExp('^## \\[' + appVersion.replace(/\./g, '\\.') + '\\] - (\\d{4}-\\d{2}-\\d{2})', 'm'))
      return m ? m[1] : null
    } catch (_) { return null }
  })()
  const released = releasedIso ? new Date(releasedIso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'unreleased'
  // The day a docs page says it was updated, in its <time> and its JSON-LD dateModified: the release day, never after
  // the server's today, as the sitemap's lastmod (notAfter). A CHANGELOG dated ahead must not put a future day on a page
  // (#709 review). Judged on every request, as the sitemap is: a server started the day before a release dated ahead
  // moves to the release day once it comes, and the pages built with the old day are built again (#710 review).
  const docsDayOf = () => notAfter(releasedIso, new Date(now()).toISOString().slice(0, 10))
  const dayWords = (d) => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : released)
  let docsDay = docsDayOf()
  // Each docs page opens with its version, and it is filled in here from package.json, where the page footer's comes
  // from. Written by hand it went stale a release later: on 13.11 every page named the release before while the
  // server, server.json and llms.txt named the current one, and the HTML page showed both at once. One source, or
  // none. No date beside it, for the reason the footer has none: a release date reads as "last updated".
  for (const [k, t] of docs) if (t.includes('__VERSION__')) docs.set(k, t.replaceAll('__VERSION__', appVersion))
  let docsPages = null // built once the static assets are versioned, below
  // The paid pass over the free minute (owner, 15.11): a sporadic reader never pays and sees nothing new; a client
  // the limiter refuses may buy 0.01 USDC (x402, base) for ten minutes at ten times the rate. Off unless the host
  // names a payee and a settlement key file, without them the free world is byte-identical to the day before.
  if (x402Missing(process.env, x402Module != null)) log(X402_MISSING_LINE)
  // The payment module's alarms reach the owner through stp-health (scripts/stocks/health-check.mjs, paymentChecks),
  // which reads /api/status every 15 minutes: a broadcast with no receipt is the one the module can only write to the
  // journal, so the log line is caught here and kept for a day. The module itself is unchanged (owner, 20.11).
  const lateSettlements = []
  // A late settlement no ref names (an older module, a lookup miss): its time only, kept here and counted on the status,
  // never listed there (outside audit, 15.12); the stp-web journal has the transaction for the person who looks.
  const lateUnnamed = []
  const REF_RE = /^[0-9a-f]{32}$/
  const x402Log = (m) => {
    // Kept by the payment's ref, never its transaction (outside audit, 15.12): the transaction's calldata names the payer,
    // and this list is on the public status. The ref is the module's, the same one the reconcile record shows.
    const hit = /^\[x402\] ALERT late settlement (0x[0-9a-f]{64})/.exec(String(m))
    if (hit) {
      let ref = null
      try { ref = typeof x402?.refOfTransaction === 'function' ? x402.refOfTransaction(hit[1]) : null } catch (_) { ref = null }
      if (REF_RE.test(String(ref))) { lateSettlements.push({ ref, at: new Date(now()).toISOString() }); if (lateSettlements.length > 50) lateSettlements.shift() } else { lateUnnamed.push(now()); if (lateUnnamed.length > 50) lateUnnamed.shift() }
    }
    log(m)
  }
  // Every pass granted against USDC that reached payTo, one line to the outbox the owner's payment alert reads
  // (scripts/stocks/paid-alert.mjs, owner, 15.12): ref, amount, pass, how settled; never the payer or the transaction.
  // This process holds no bot token, and the public status cannot carry it (a payment's time and amount name its payer).
  const paidOutbox = x402Opts.paidOutbox ?? process.env.STP_X402_PAID_OUTBOX ?? ''
  // One line per ref in this process (outside audit, 15.12): the module calls the hook once per grant, and this does not
  // rest on it; a replayed payment can never grow the file at request rate.
  const paidWritten = new Set()
  // What each payment was for (apps/payment-context.mjs, owner, 22.12): the trigger, the client family, how a pass was
  // used, and a second line when it ends. Kept beside the payment ledger (STP_X402_STATE's directory, or
  // STP_X402_PAYMENTS), never an IP, a client key, a User-Agent or a full address. Without either, memory only.
  const paymentsFile = x402Opts.paymentsFile !== undefined ? x402Opts.paymentsFile
    : process.env.STP_X402_PAYMENTS || (process.env.STP_X402_STATE ? path.join(path.dirname(process.env.STP_X402_STATE), 'payments.json') : null)
  // `paymentContext` replaces the factory in a test (one that throws, to show a payment never depends on it).
  const payments = (x402Opts.paymentContext || createPaymentContext)({ file: x402Module ? paymentsFile : null, outbox: paidOutbox, own: FIRST_PARTY_PAYERS.map((p) => p.wallet), now, log, timers: x402Opts.paymentTimers !== false,
    refOfTx: (tx) => (typeof x402?.refOfTransaction === 'function' ? x402.refOfTransaction(tx) : null) })
  const onPaid = (e) => {
    // Trigger and client go on the line from the purchase this process is running (never thrown: a payment is granted).
    let line = e
    try { line = payments.onPaid(e) } catch (err) { log(`[payments] the payment context failed: ${String(err && err.message || err).slice(0, 80)}`) }
    if (!paidOutbox) return
    const ref = String(e && e.ref || '')
    if (paidWritten.has(ref)) return
    if (paidWritten.size >= 10_000) paidWritten.delete(paidWritten.values().next().value)
    paidWritten.add(ref)
    if (!appendPaid(paidOutbox, line)) log(`[x402] ALERT the payment alert outbox could not be written: ref ${String(e && e.ref || '').slice(0, 32)}`)
  }
  // A request's route as a payment's trigger and a pass's use counts it: the MCP tool once the message is read
  // (routeMcp), else the router's own route for the path (routeOfPath: a closed list, anything else `other`), never the
// path, the query or a value the caller chose.
  const PAY_ROUTE = Symbol('payRoute')
  const payRouteOf = (req) => {
    if (req[PAY_ROUTE]) return req[PAY_ROUTE]
    let p = '/'
    try { p = new URL(req.url, 'http://x').pathname } catch (_) {}
    return routeOfPath(p.startsWith(BASE_PATH + '/') ? p.slice(BASE_PATH.length) : p)
  }
  const passUntilOf = (key) => { try { return typeof x402.passUntil === 'function' ? x402.passUntil(key) : null } catch (_) { return null } }
  // Units charged to a caller with a live pass, counted for its record when the answer is over (by then an MCP request
  // knows its tool). Counted once per request, whatever number of gates charged it.
  const PAY_USE = Symbol('payUse')
  // What the gates of one request have counted for it so far: an MCP call is counted once for itself and again for its
  // further units, and a retry costs both (freeMinuteWait).
  const TAKEN_UNITS = Symbol('takenUnits')
  function noteUse (req, res, key, units) {
    req[TAKEN_UNITS] = (req[TAKEN_UNITS] || 0) + units
    try {
      if (!x402.enabled || !x402.passActive(key)) return
      if (req[PAY_USE]) { req[PAY_USE].units += units; return }
      const u = req[PAY_USE] = { units }
      // 'close', not 'finish': a request whose client went away was still charged its units.
      res.once('close', () => { try { payments.use(key, payRouteOf(req), u.units, passUntilOf(key)) } catch (_) { /* counting never breaks an answer */ } })
    } catch (_) { /* counting never breaks an answer */ }
  }
  const x402 = x402Module
    ? x402Module({ purchaseCooldownMs: PASS_COOLDOWN_MIN * 60e3, ...x402Opts, fetchImpl, now, log: x402Log, onPaid })
    : { enabled: false, passActive: () => false, accepts: () => null, purchase: async () => ({ ok: false, error: 'paid passes are not enabled' }) }
  // A purchase the module did not finish: it threw, maybe after the settlement was sent (outside audit, 08.12, B-1). The
  // client is told the outcome is not known, never a bare 500; the owner is told through /api/status and stp-health, as
  // a late settlement is. The route, the minute and a running number are kept, never the client or the payer.
  // ⚠ NO PASS IS PROMISED ON A RETRY (pre-merge audit, 08.12). The same authorization is never broadcast twice: sent
  // again, it is answered from the module's ledgers, which give the pass only if the payment is recorded there. If the
  // module threw after the broadcast and before it recorded the outcome, the retry is refused as already used while the
  // USDC has moved. So the client is told not to sign a new payment, and where to write with the transaction.
  const purchaseUnknown = []
  const RESTARTING = 'the server is restarting; this payment was not taken: send it again in a few seconds'
  const RESTART_RETRY_S = 5
  let purchaseUnknownSeq = 0
  async function purchaseOrUnknown (header, key, opts, route, req = null, res = null) {
    // A stop that is over waits for nothing more: the process is about to exit. A payment not yet taken is refused, not
    // started under it (outside audit of PR 657, 18.12); nothing has moved, so sending it again to the next process is safe.
    if (drain.stopped()) {
      log('[x402] a payment arrived after the stop was over on ' + route + ': refused, nothing taken')
      return { ok: false, restarting: true, status: 503, retryAfterS: RESTART_RETRY_S, code: 'unavailable', error: RESTARTING }
    }
    try {
      // Held by the drain (apps/graceful-stop.mjs) as a settlement: a stop waits for it even if its client has gone away.
      // `drain` is made with the server, below, before any request can reach here.
      // Run with what the payment is for: the module's onPaid, called inside, reads the trigger and client family back.
      const buy = async () => {
        const result = await drain.settle(() => x402.purchase(header, key, opts))
        try {
          if (result?.ok === true) {
            const rec = payments.settled(result, { until: passUntilOf(key) })
            // A key30 or case payment has no window: its end line says how the paid request was answered.
            if (rec && (rec.kind === 'key30' || rec.kind === 'case') && res) res.once('finish', () => { try { payments.answered(rec.ref, res.statusCode) } catch (_) {} })
          } else if (result?.pending) payments.pending(result)
        } catch (_) { /* the context never breaks a payment */ }
        return result
      }
      // The purchase runs with what the payment is for, so the module's onPaid reads it back. A context that throws runs
      // the purchase without it, and never twice.
      let bought = false
      const once = () => { bought = true; return buy() }
      let result
      try { result = await payments.run({ trigger: req ? payRouteOf(req) : null, ua: req ? req.headers['user-agent'] : null, key }, once) } catch (e) { if (bought) throw e; result = await buy() }
      if (result?.ok === false && result.code === 'payment_unknown') {
        const requestId = crypto.randomBytes(8).toString('hex')
        log('[x402] payment outcome unknown on ' + route + ' (request id ' + requestId + ')')
        return { ...result, requestId }
      }
      return result
    } catch (e) {
      // Counted toward the client's cap of failed attempts, as a refusal is: a payment that throws is not a way to call the
      // module without end (outside review of the fix). A paying client retrying once is far below the cap.
      failNoted(key)
      // The minute only, and a running number so two failures in one minute (or one millisecond) are two alerts.
      // A request id of ours (random, never the client's or the payer's), said to the client and written to the journal
      // with the alert, so a letter to hello@ is matched to this failure by hand (follow-up of #511). Never on the public
      // status list: anyone could quote an id read there.
      const requestId = crypto.randomBytes(8).toString('hex')
      purchaseUnknown.push({ route, at: new Date(Math.floor(now() / 60e3) * 60e3).toISOString(), n: ++purchaseUnknownSeq }); if (purchaseUnknown.length > 50) purchaseUnknown.shift()
      log('[x402] ALERT purchase outcome unknown on ' + route + ' (request id ' + requestId + '): ' + String(e && e.message || e).replace(/\s+/g, ' ').slice(0, 160))
      return { ok: false, pending: true, status: 503, retryAfterS: PAYMENT_UNKNOWN_RETRY_S, code: 'payment_unknown', requestId, error: paymentUnknownSentence(requestId) }
    }
  }
  // The paid routes, as catalogues read them (apps/x402-discovery.mjs): the Bazaar extension in their 402, and /openapi.json.
  const PASS_BAZAAR = x402.enabled ? passBazaar(x402) : null
  // The 30-day key on sale (apps/stocks-key-sale.mjs): only with a payment module that names the key30 offer at exactly
  // 50 USDC and a keys directory this process can write. Otherwise /api/key30 is a 404 and the page keeps "write to us".
  // One exception, a test: on Base Sepolia (chain 84532) the module may price it lower, from 1 to 50 USDC
  // (STP_X402_TEST_KEY30_USD in the module); on any other chain anything but exactly 50 USDC closes the sale.
  const key30PriceOk = (atomic, net) => atomic === '50000000' || (net?.testnet === true && net.chainId === 84532 && /^[1-9][0-9]{6,7}$/.test(String(atomic)) && Number(atomic) <= 50e6)
  // Checked at most every 10 s (outside review): a route that costs no unit does no disk work per anonymous call.
  let saleSeen = { at: -Infinity, sale: null }
  const keySale = () => {
    const t = now()
    if (t - saleSeen.at < 10e3) return saleSeen.sale
    saleSeen = { at: t, sale: keySaleNow() }
    return saleSeen.sale
  }
  const keySaleNow = () => {
    if (!x402.enabled || typeof x402.offerAcceptsV2 !== 'function' || !x402.offers || !key30PriceOk(x402.offers.key30?.atomic, x402.network) || !key30KeysDir) return null
    if (!keysFileReads(key30KeysDir)) { log('[x402] the 30-day key is not on sale: the sold-keys file does not read'); return null }
    if (!keysDirWritable(key30KeysDir)) { log('[x402] the 30-day key is not on sale: the sold-keys directory cannot be written'); return null }
    return { usd: x402.offers.key30.usd, payTo: x402.payTo, testnet: Boolean(x402.network?.testnet), chainId: x402.network?.chainId ?? null, usdc: String(x402.network?.usdc || ''), path: KEY30_PATH }
  }
  const SERIES_BAZAAR = x402.enabled ? seriesBazaar() : null
  // A key opens what a pass opens on the key's own rate (apps/key-opens.mjs): a pass set to another rate is said apart.
  if (x402.enabled && Number.isFinite(x402.passRate) && x402.passRate !== SOLD_UNITS_PER_MINUTE) log(`[x402] ALERT the pass runs at ${x402.passRate} units a minute and a 30-day key at ${SOLD_UNITS_PER_MINUTE}: a key opens what a pass opens, at its own rate`)
  const KEY30_BAZAAR = x402.enabled ? key30Bazaar() : null
  // Built per sale state of the 30-day key (its route and price are in it only while it is on sale), like /llms.txt.
  const openApiBySale = new Map()
  const openApiOf_ = (sale) => { const free = RATE.perMinute, k = `${sale ? `${sale.usd}:${sale.path}:${sale.testnet}` : 'off'}:${free}`; if (!openApiBySale.has(k)) openApiBySale.set(k, openApiOf({ origin: publicOrigin + publicPath, priceUsd: x402.priceUsd, passMinutes: x402.passMinutes, passRate: x402.passRate, freeRate: free, version: appVersion, keySale: sale, passLifts: passLifts() })); return openApiBySale.get(k) }
  // /openapi.json is served while x402 is on (built per sale state by openApiOf_): llms.txt and the MCP card say so.
  const servesOpenApi = Boolean(x402.enabled)
  // Whether a pass lifts the limit as the free minute stands (RATE.perMinute): while a raise reaches the pass's rate, no
  // surface offers a pass for its rate (coordinator review of #707). Every text that says so is cached by the free rate.
  const passLifts = () => Boolean(x402.enabled) && x402.passRate > RATE.perMinute
  const passLine = x402.enabled
    ? `- [Over the free minute](${publicOrigin + publicPath}/docs/how-to/pay-per-call.md): pay ${x402.priceUsd} USDC on base (x402 v1 or v2) for a ${x402.passMinutes}-minute pass at ${x402.passRate} units a minute; buy one up front at ${publicOrigin + publicPath}/api/pass`
    : null
  // llms.txt says the 30-day key as the sale stands (#703 review: it said "planned" while /api/key30 sold it): one text
  // per sale state, built the first time it is asked for.
  const llmsBySale = new Map()
  // Keyed by the free rate too (RATE.perMinute): a raise that ends is not left in the cached text.
  // ...and names the weekly digest only once an issue is published (#735 review): the key holds that as well.
  const llmsOf = (sale, digest) => { const free = RATE.perMinute, k = `${sale ? String(sale.usd) : 'off'}:${free}${digest ? '+digest' : ''}`; if (!llmsBySale.has(k)) llmsBySale.set(k, llmsTxt(docs, publicOrigin + publicPath, appVersion, passLifts() ? passLine : null, { openapi: servesOpenApi, keySale: sale && { usd: sale.usd }, freeRate: free, passLifts: !x402.enabled || passLifts(), digest })); return llmsBySale.get(k) }
  const mcpWellKnown = mcpDiscovery({ origin: publicOrigin + publicPath, version: appVersion, tools: toolsFor(24), openapi: servesOpenApi })
  // The MCP Server Card (SEP-2127, apps/mcp-server-card.mjs): from server.json and the live tool list, built once.
  const mcpCard = (() => { try { return servedCard(serverCard({ serverJson: JSON.parse(SERVER_JSON_TEXT), tools: toolsFor(24), origin: publicOrigin + publicPath, protocolVersions: SUPPORTED_VERSIONS })) } catch (_) { return null } })()
  // The AI Catalog (apps/ai-catalog.mjs), built once from server.json.
  const catalog = (() => { try { return JSON.stringify(aiCatalog({ serverJson: JSON.parse(SERVER_JSON_TEXT), origin: publicOrigin + publicPath }), null, 2) + '\n' } catch (_) { return null } })()
  // One file holds every page, so a relative link would resolve against /llms-full.txt and 404: each is made absolute
  // against its own page first. An in-page anchor (#x) points at that page's URL too.
  const absLinks = (k, t) => t.replace(/\]\((?!https?:|mailto:)([^)\s]+)\)/g, (m, href) => {
    try { return '](' + new URL(href, `${publicOrigin + publicPath}/docs/${k}`).href + ')' } catch (_) { return m }
  })
  const llmsFull = [...docs.entries()].filter(([k]) => k.endsWith('.md')).map(([k, t]) => `<!-- ${publicOrigin + publicPath}/docs/${k} -->\n\n${absLinks(k, t.trim())}\n`).join('\n---\n\n')
  const static_ = Object.fromEntries(Object.entries(STATIC).map(([k, [f, type]]) => [k, { body: fs.readFileSync(path.join(STATIC_DIR, f)), type }]))
  // The page names its script and stylesheet by content hash, so a release reaches every visitor at once: the assets may
  // be cached, the page that names them may not.
  const version = (k) => crypto.createHash('sha256').update(static_[k].body).digest('hex').slice(0, 12)
  // The stylesheet names its fonts by content hash too, as it is served, so they are kept for good like it is.
  static_['/style.css'].body = Buffer.from(String(static_['/style.css'].body).replace(/url\('(fonts\/[a-z0-9-]+\.woff2)'\)/g, (m, f) => (STATIC['/' + f] ? `url('${f}?v=${version('/' + f)}')` : m)))
  // A file asked for at its own content hash is that content for good: another content is another address. Read once.
  const versions = new Map()
  const pinnedAt = (k, v) => v != null && v === (versions.get(k) ?? versions.set(k, version(k)).get(k))
  // The app's service worker (apps/stocks-web/sw.js) with the version of the files it keeps: a release that changes
  // any of them is a new worker, which drops the old store. Served with no-cache, so a browser checks it every visit.
  const SW_FILES = Object.keys(STATIC).filter((k) => k !== '/' && !k.startsWith('/guard/') && !k.startsWith('/BingSiteAuth'))
  const swSource = fs.readFileSync(path.join(STATIC_DIR, 'sw.js'), 'utf8')
  const swVersion = crypto.createHash('sha256').update(swSource + SW_FILES.map((k) => k + ':' + version(k)).join(' ')).digest('hex').slice(0, 12)
  const swBody = Buffer.from(swSource.replace("'__SW_VERSION__'", `'${swVersion}'`)
    .replace("const PRECACHE = [OFFLINE, 'style.css', 'icons/icon-192.png', 'theme.js']", `const PRECACHE = [OFFLINE, 'style.css?v=${version('/style.css')}', 'icons/icon-192.png?v=${version('/icons/icon-192.png')}', 'theme.js?v=${version('/theme.js')}']`))
  // The lab's stylesheet is served under /lab only, with the page, so nothing of the lab answers while it is off.
  const labCss = fs.readFileSync(path.join(STATIC_DIR, 'lab.css'))
  const labCssV = crypto.createHash('sha256').update(labCss).digest('hex').slice(0, 12)
  // The guard package's files the Demo Agent imports, as one version. They import one another by relative paths, so the
  // page loads them all under /guard/<version>/: a change to any of them is a new address, which no browser holds yet.
  // Owner, 25.11: a browser kept the day-old agent-buy.mjs, still linking to KyberSwap, after the switch to Aerodrome.
  const GUARD_KEYS = Object.keys(STATIC).filter((k) => k.startsWith('/guard/'))
  const guardVersion = crypto.createHash('sha256').update(Buffer.concat(GUARD_KEYS.map((k) => static_[k].body))).digest('hex').slice(0, 12)
  const terminalFiles = readTerminalFiles()
  static_['/'].body = Buffer.from(String(static_['/'].body).replace('href="style.css"', `href="style.css?v=${version('/style.css')}"`).replace(/href="(fonts\/[a-z0-9-]+\.woff2)" as="font"/g, (m, p) => (STATIC['/' + p] ? `href="${p}?v=${version('/' + p)}" as="font"` : m)).replace('href="home.css"', `href="home.css?v=${version('/home.css')}"`).replace('src="app.js"', `src="app.js?v=${version('/app.js')}"`).replace('src="beacon.js"', `src="beacon.js?v=${version('/beacon.js')}"`).replace('src="ripples.js"', `src="ripples.js?v=${version('/ripples.js')}"`).replace('src="motion.js"', `src="motion.js?v=${version('/motion.js')}"`).replace('src="pwa.js"', `src="pwa.js?v=${version('/pwa.js')}"`).replace('src="theme.js"', `src="theme.js?v=${version('/theme.js')}"`)
    // The one-click install buttons (apps/mcp-install-links.mjs) carry the same URL, encoded the way each client asks.
    .replace(/__MCP_ADD_[A-Z_]+?__/g, (k) => installPlaceholders(publicOrigin + publicPath + '/mcp')[k] ?? k)
    .replaceAll('__MCP_URL__', publicOrigin + publicPath + '/mcp').replaceAll('__VERSION__', appVersion).replaceAll('__RELEASED__', dayWords(docsDay))
    // The footer's columns and line, the same as every other page's (apps/stocks-nav.mjs). The exam is named in the hero
    // card's Proof since the home cut (heroCardFor below).
    .replace('<!--site-foot-brand-->', () => siteFootBrand()).replace('<!--site-foot-cols-->', () => siteFootCols({ root: './', home: true })).replace('<!--site-foot-note-->', () => siteFootNote())
    .replace('<!--site-foot-line-->', () => siteFootLine()).replace('<!--site-foot-legal-->', () => siteFootLegal({ root: './' }))
    .replace('<!--source-->', sourceUrl ? sourceIcon(sourceUrl) : '')
    // The site's tabs (apps/stocks-nav.mjs), the same bar every other page has.
    .replace('<!--site-bar-->', () => siteBar({ current: 'home' }))
    // The terminal (apps/stocks-terminal-frame.mjs): its frame, the data its script reads and its files at their version.
    .replace('<!--terminal-head-->', () => `<link rel="stylesheet" href="${terminalFiles.path('terminal-next.css')}">
  <script type="application/json" id="tn-data">${screenData({ chains: CHAINS, links: terminalFiles.path('terminal-next-links.js') })}</script>
  <script type="module" src="${terminalFiles.path('terminal-next.js')}"></script>`)
    .replace('<!--terminal-->', () => terminalShell()))
  // The "no network" page names its stylesheet and icon at their version, like the landing.
  static_['/offline.html'].body = Buffer.from(String(static_['/offline.html'].body).replace('href="style.css"', `href="style.css?v=${version('/style.css')}"`).replace('src="icons/icon-192.png"', `src="icons/icon-192.png?v=${version('/icons/icon-192.png')}"`).replace('src="theme.js"', `src="theme.js?v=${version('/theme.js')}"`))
  // What crawlers and link previews read: the preview image and logo by content hash (a new image is a new URL, so
  // X and Telegram fetch it again), robots.txt and the head tags every page gets.
  const site = publicOrigin + publicPath
  // Every answer says the data is reserved from text and data mining (TDMRep), with the terms section as its policy.
  const tdm = Object.entries(tdmHeaders(site))
  const tdmrep = tdmrepJson(site)
  // The changelog's Atom feed (SEO T8): every page that takes these head tags names it with <link rel="alternate">,
  // while this instance has a changelog to feed from.
  const feedOn = docs.has('changelog.md')
  const seo = { image: `${site}/og.png?v=${version('/og.png')}`, logo: `${site}/logo.png?v=${version('/logo.png')}`, manifest: `${site}/manifest.webmanifest`, touchIcon: `${site}/icons/apple-touch-icon.png?v=${version('/icons/apple-touch-icon.png')}`, ...(feedOn ? { feed: { href: site + FEED_PATH, title: FEED_TITLE } } : {}) }
  // The feed for a day: built once per server day, since a release dated ahead joins it on its day.
  let feedDay = null, feedBody = null
  // The day is set only once its feed is built: a build that threw must not leave the day cached with no feed (#740 review).
  const feedFor = (day) => { if (day !== feedDay) { feedBody = changelogAtom({ md: docs.get('changelog.md') || '', site, today: day }); feedDay = day } return feedBody }
  const robots = robotsTxt(site, publicPath)
  const tokenCards = createTokenCards({ dir: 'dir' in tokenCardsOpts ? tokenCardsOpts.dir : (process.env.STP_TOKEN_CARDS_DIR || null), host: new URL(site).host + (publicPath || ''), now, log, ...('assets' in tokenCardsOpts ? { assets: tokenCardsOpts.assets } : {}) })
  // The official MCP registry proves the domain by this file, and both proofofstock.com (the name com.proofofstock, from
  // 08.12) and proofofstock.xyz (the earlier xyz.proofofstock) serve it: the public half of the key the owner's publish
  // script signs with (scripts/mcp-registry-publish.sh). Only a well-formed line is served; otherwise 404.
  const registryAuth = (() => { try { const t = fs.readFileSync(new URL('../deployment/mcp-registry-auth', import.meta.url), 'utf8').trim(); return MCP_REGISTRY_AUTH_RE.test(t) ? t + '\n' : null } catch (_) { return null } })()
  // Only a well-formed claim is served, so a truncated or mistyped one answers 404 rather than a wrong claim.
  const claim = GLAMA_CLAIM_RE.test(String(glamaClaim || '').trim()) ? String(glamaClaim).trim() : null
  const docsRendererFor = (day) => createDocsRenderer({ docs, version: appVersion, released: dayWords(day), releasedIso: day, sourceUrl, base: publicPath, assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, docsJs: `docs.js?v=${version('/docs.js')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } })
  docsPages = docsRendererFor(docsDay)

  // ⚠ A RAW ERROR NEVER REACHES A RESPONSE. A file system or fetch error can carry an internal path or a piece of a file;
  //   what is public is a fixed sentence, the original goes to the journal (once per change, not every refresh).
  const lastLogged = new Map()
  // A report never fails its caller (apps/error-report.mjs); the guard here is for a reporter some caller passed.
  const reportError = (where, e, o) => { try { errorReport?.report(where, e, o) } catch (_) { /* never */ } }
  const internal = (where, e, said) => { const m = String(e && e.message || e).slice(0, 300); if (lastLogged.get(where) !== m) { lastLogged.set(where, m); log(`[${where}] ${m}`); reportError(where, e) } return said }
  const unavailable = (m) => Object.assign(new Error(m), { public: true }) // our own sentence: safe to show an MCP client
  // The pages are built from in-memory state that changes at most once a refresh: one build serves every request until
  // the page generation moves (pageInputs), so a client hammering them costs a map lookup, not a render. A page that also
  // reads files other services write (/status: the heartbeat, the day counts; /record: the accuracy lab) asks for
  // PAGE_CACHE_MS on top. PAGE_CACHE_CAP_MS is the cap for a refresh that stalls.
  // ⚠ A CACHED PAGE NEVER OUTLIVES A DATA REFRESH: refreshGen is bumped at the end of every refreshAll and when each part
  //   it does not await settles (the exam, the B20 and code readers, the co-issuer lists); a history read on request too.
  let refreshGen = 0
  const bumpPages = () => { refreshGen++ }
  // The generation of every page key: the refresh count, and what moves between refreshes on its own: the new-listing
  // hold's checks and releases, and each chain's issuer lists going stale on the
  // clock (a list not read for REGISTRY_FRESH_S is no list, and no look-alike claim is made: the page must say so as
  // soon as it is so, never a refresh later). Read from memory, never a call.
  // And the minute (outside review of #748): the verdicts that move with the clock alone (the market session, a reading
  // past OVERVIEW_STALE_S, the look-alikes' freshness and public window, the report's week) never lag more than a minute.
  const listsFresh = () => Object.keys(CHAINS).map((c) => (registryFresh(registries.get(c)) ? 'f' : 's') + coLists.freshOf(c).stale.join('+')).join(',')
  // Each chain's factory mirror as last read (mirrorOf, kept a minute): a new mirror changes what pages say at once (the
  // factory fact, a revocation, a trust verdict), so it moves the generation too. The same fields the trust cache keys
  // on, from the mirror's own one-minute cache; no read of its own.
  const mirrorsStamp = () => Object.keys(CHAINS).map((c) => { const m = mirrorOf(c); return m ? `${m.updated_at}|${m.last_ok && m.last_ok.at}|${m.tokens.length}|${(m.revoked || []).length}` : 'none' }).join(',')
  // (The precompile's derivation on Base moves only in a B20 cycle, whose settling bumps refreshGen: refreshB20 below.)
  // The 30-day key's sale too (keySale, checked at most every 10 s): /impostors and its cases show it or say it is not on sale.
  const pageInputs = () => `${refreshGen}.${listingHold.versionOf()}.${listsFresh()}.${mirrorsStamp()}.${keySale() ? 'sale' : 'nosale'}.${Math.floor(now() / 60e3)}`
  /**
   * A single-entry cache's build still stands: younger than PAGE_CACHE_MS and of the page generation now, so a page
   * built under a new generation is never built from inputs read under the old one (outside review of #748).
   * @param {{ at: number, gen?: string } | null | undefined} c
   */
  const stillStands = (c) => Boolean(c && now() - c.at < PAGE_CACHE_MS && c.gen === pageInputs())
  const notFoundCache = new Map() // /token/<unknown word> → its suggestions, bounded by NOT_FOUND_CACHED
  // A cache hit or miss for the Server tab; a timing never breaks the page it counts.
  const cacheSeen = (name, hit) => { try { timings.cache(name, hit) } catch (_) { /* counted nowhere */ } }
  // A case of the Impostor Report: built once per generation like the report, the least recently read dropped past
  // CASE_PAGES_MAX pages or CASE_PAGES_BYTES.
  const casePages = createPageCache({ max: CASE_PAGES_MAX, maxBytes: casePagesBytes, ttlMs: PAGE_CACHE_CAP_MS, now, generation: pageInputs, seen: (hit) => cacheSeen('impostor cases', hit) })
  const pageCache = createPageCache({ max: pageCacheMax, maxBytes: PAGE_CACHE_BYTES, ttlMs: PAGE_CACHE_CAP_MS, now, generation: pageInputs, seen: (hit) => cacheSeen('pages', hit) })
  /** @type {(key: string, build: () => string, ttlMs?: number) => string} */
  const cachedPage = (key, build, ttlMs) => pageCache.get(key, build, ttlMs)
  // The last lists this server read, per chain, by registry_hash: GET /api/list/<hex> serves them before the recorder's
  // archive has them (it reads on its own 15-minute clock). Eight per chain; the archive holds the rest.
  const recentLists = new Map(Object.keys(CHAINS).map((c) => [c, new Map()]))
  function rememberList (chain, hex, canonical) {
    const m = recentLists.get(chain)
    if (m.has(hex)) return
    m.set(hex, canonical)
    while (m.size > 8) m.delete(m.keys().next().value)
  }
  /** A list by the hex of its registry_hash: this server's recent reads, then the archive. null when nobody has it. */
  function listByHash (hex) {
    const co = coLists.listByHash(hex) || (verifyOnly && verifyOnly.listByHash(hex))
    if (co) return co
    for (const [c, m] of recentLists) if (m.has(hex)) return { chain: c, canonical: m.get(hex) }
    for (const c of Object.keys(CHAINS)) {
      const hit = (history.raw(c).registry || []).find((r) => r.row?.hash === 'sha256:' + hex)
      if (hit) return { chain: c, canonical: hit.row.body }
    }
    return null
  }
  /** How many records the last list the archive recorded for a chain holds, or null when it has none. */
  function storedListSize (chain) {
    try {
      // A first read here changes /history's input: the pages move to a new generation with it.
      if (history.raw(chain).error === 'not loaded yet') { history.refresh(chain); bumpPages() }
      const reg = history.raw(chain).registry || []
      const last = reg.length ? reg[reg.length - 1] : null
      return last && Number.isInteger(last.records) && last.records > 0 ? last.records : null
    } catch (_) { return null }
  }
  async function refreshRegistry (chain) {
    const C = CHAINS[chain]
    try {
      const records = await C.read(fetchImpl, { chainId: C.chainId })
      const prev = registries.get(chain)?.records
      // A well-formed answer that is empty, or that lost more than half the list in one read, is a fault at the issuer
      // or on the way, not a mass delisting: taken as the list it would mark every genuine token "removed by the issuer"
      // at once. It is refused like any failed read, so the last good list stays until REGISTRY_FRESH_S runs out and
      // the answers then say they cannot verify (outside review, 24.11). A real shrink that size is confirmed by hand.
      if (!records.length) throw new Error(`${chain}: the issuer answered an empty list`)
      if (prev && records.length * 2 < prev.length) throw new Error(`${chain}: the issuer list shrank from ${prev.length} to ${records.length} in one read`)
      // The first read after a start has no list of this process to compare with: it is compared with the last list the
      // archive recorded (history/registry-*.jsonl), so a restart is no way around the rule above (outside audit, 08.12).
      if (!prev) {
        const base = storedListSize(chain)
        if (base != null && records.length * 2 < base) throw new Error(`${chain}: the issuer list shrank from ${base} (the last list recorded) to ${records.length} in the first read since start`)
      }
      // The hold sees the read first: one that drops more than the growth cap throws here (a failed read, never removals),
      // before anything below takes the drop as delistings.
      listingHold.observe(chain, C.issuer, records)
      if (prev) {
        const kept = new Set(records.map((r) => r.address)), gone = delisted.get(chain)
        for (const r of prev) if (!kept.has(r.address) && !gone.has(r.address)) gone.set(r.address, { at: now(), symbol: r.symbol })
        for (const a of kept) gone.delete(a)
      }
      const stamp = stampList({ issuer: C.issuer, chainId: C.chainId, records })
      // firstListedAt (docs/list-locks-tz.md) and the new-listing hold: from the archive, else the first good read that
      // held the address; a read that adds more than the issuer's growth cap gets the longer burst hold (observe, above). A
      // read refused above never reaches it, so it never touches the clock.
      registries.set(chain, { records, at: now(), error: null, stamp })
      // The chain's word on the new ones, in the background (evm/core/stocks/listing-chain-check.mjs).
      listingHold.want(chain, C.issuer, records.map((r) => r.address))
      rememberList(chain, stamp.registry_hash.slice(7), canonicalRegistry(records))
    } catch (e) {
      const prev = registries.get(chain)
      registries.set(chain, { records: prev?.records || null, at: prev?.at || null, stamp: prev?.stamp || null, error: internal(`registry ${chain}`, e, 'the issuer registry could not be read') })
    }
  }
  // The maintainers' decisions on disputed flags (denylist/decisions.jsonl in the release, changed by pull request):
  // read whole each refresh. No file is no decision. A file that cannot be read, or has a line that does not check, is
  // a failed read (outside review, 15.12: never a line skipped, never an empty log taken for it): the last good copy
  // stays, so a removal never lapses because a read failed; with none yet, no look-alike is claimed on the chain at all
  // (claimGateOf: unchecked) and /denylist.json answers 503 until a good read.
  function refreshDecisions (chain) {
    try {
      decisions.set(chain, decisionsOf(fs.readFileSync(decisionsFile, 'utf8'), chain))
      decisionsError.delete(chain)
    } catch (e) {
      if (e && e.code === 'ENOENT') { decisions.set(chain, decisionsOf('')); decisionsError.delete(chain) }
      else decisionsError.set(chain, internal(`decisions ${chain}`, e, 'the denylist decisions log could not be read'))
    }
    return decisions.get(chain) || null
  }
  // The impostor list is written by its own timer; read it whole, keep the last good copy if a read fails. A flag the
  // dispute removed is dropped here, so no answer built from the list names it (verify, passport, report): only while it
  // is the flag the removal was decided on (its kind, symbol and name as published; denylist-decisions.mjs).
  function refreshImpostors (chain) {
    const dec = refreshDecisions(chain)
    try {
      // No decisions log ever read well: which flags were removed is not known, so no flag is claimed from this read (the
      // last good list, built with the last good log, stays).
      if (!dec && decisionsError.get(chain)) throw new Error('the list of flags is not checked against the denylist decisions log, which could not be read')
      const j0 = JSON.parse(fs.readFileSync(path.join(roots[chain], 'stock-peg', 'impostors.json'), 'utf8'))
      // ⚠ symbol and name are the creator's text: published as labels (untrusted-text.mjs), whatever the file holds.
      const asPublished = (i) => ({ kind: i && i.kind, symbol: symbolLabel(i && i.symbol), name: nameLabel(i && i.name) })
      const removedNow = new Set()
      const j = { ...j0, items: (j0.items || []).filter((i) => { const gone = isRemoved(dec, i && i.address, asPublished(i)); if (gone) removedNow.add(String(i.address).toLowerCase()); return !gone }) }
      // A removal whose flag now reads otherwise is not applied: said in the log, for the maintainers.
      for (const i of j.items) if (isRemoved(dec, i && i.address)) log(`[denylist] ${chain} ${i.address}: a removal is in force, but the flag now reads otherwise: published again`)
      // A deployer's address is the collector's work and is not published; how many listed impostors share it is.
      const byDeployer = new Map()
      for (const i of j.items || []) if (i.deployer) byDeployer.set(i.deployer, (byDeployer.get(i.deployer) || 0) + 1)
      // The count stays off the free lists (owner, 17.12): kept beside the items, never on them, so no route that hands an
      // item out (a list, /verify, the passport) can carry it by accident (apps/stocks-impostors-public.mjs).
      const sameDeployer = new Map((j.items || []).map((i) => [i.address, i.deployer ? byDeployer.get(i.deployer) - 1 : null]))
      const pub = (i) => { const { deployer, ...rest } = i; return { ...rest, symbol: symbolLabel(i.symbol), name: nameLabel(i.name) } }
      const items = (j.items || []).map(pub)
      // asWritten is for resemblance() only (nameOf → buildPassport, which publishes labels); no route serializes it.
      const asWritten = new Map((j.items || []).map((i) => [i.address, { symbol: i.symbol ?? null, name: i.name ?? null }]))
      const flagged = new Set((j0.items || []).map((i) => String(i && i.address || '').toLowerCase()))
      impostors.set(chain, { ...j, items, byAddress: new Map(items.map((i) => [i.address, i])), asWritten, sameDeployer })
      flagState.set(chain, { removedNow, flagged })
    } catch (e) { if (!impostors.get(chain)?.items) impostors.set(chain, { error: e.code === 'ENOENT' ? 'not generated yet' : internal(`impostors ${chain}`, e, 'unreadable') }) }
  }
  // Who bought the fakes: written by the same timer's companion step, read whole, the last good copy kept. Only the
  // published fields of each look-alike are kept, whatever else the file might hold.
  function refreshBuyers (chain) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(roots[chain], 'stock-peg', BUYERS_FILE), 'utf8'))
      buyerStats.set(chain, buyerStatsOf(j))
    } catch (_) { /* none yet, or unreadable: the last good copy stays */ }
  }
  // The names file: written by the same timer, read whole, the last good copy kept.
  function refreshNames (chain) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(roots[chain], 'stock-peg', 'stock-names.json'), 'utf8'))
      names.set(chain, new Map(Object.entries(j.names || {}).map(([a, [symbol, name]]) => [a, { symbol: symbol ?? null, name: name ?? null }])))
    } catch (_) { if (!names.has(chain)) names.set(chain, new Map()) }
  }
  // The pool book's decimals, learned from the chain by the recorder: read whole, the last good copy kept.
  function refreshDecimals (chain) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(roots[chain], 'stock-peg', 'pool-book.json'), 'utf8'))
      decimalsBook.set(chain, new Map(Object.entries(j.decimals || {}).filter(([a, d]) => /^0x[0-9a-f]{40}$/.test(a) && Number.isInteger(d)).map(([a, d]) => [a, d])))
      // A pool with its own contract only: a v4 pool is an id inside the PoolManager, which the B20 check names itself.
      const byToken = new Map()
      for (const e of Object.values(j.pools || {})) {
        if (!e || !/^0x[0-9a-f]{40}$/.test(String(e.pool)) || !/^0x[0-9a-f]{40}$/.test(String(e.token))) continue
        if (!byToken.has(e.token)) byToken.set(e.token, [])
        byToken.get(e.token).push(e.pool)
      }
      poolBook.set(chain, byToken)
    } catch (_) { if (!decimalsBook.has(chain)) decimalsBook.set(chain, new Map()); if (!poolBook.has(chain)) poolBook.set(chain, new Map()) }
  }
  // The look-alikes' own decimals, read from the chain by the hourly list run (scripts/stocks/impostor-decimals.mjs):
  // most look-alikes have no pool in the pool book, so without this the impostor token list could not name them.
  const impostorDecimalsBook = new Map() // chain → the filler's file: { decimals: Map, ok_at, error, waiting }
  function refreshImpostorDecimals (chain) { const f = readDecimalsFile(roots[chain]); impostorDecimalsBook.set(chain, { ...f, decimals: new Map(Object.entries(f.decimals)) }) }
  // ...and what the chain returned for decimals() when a case opened (the case's text_evidence), once per archive read.
  const caseDecimalsCache = new Map() // chain → { events, map }
  function caseDecimals (chain) {
    let events = []
    try { events = history.raw(chain).events || [] } catch (_) { /* no archive: none */ }
    const hit = caseDecimalsCache.get(chain)
    if (hit && hit.events === events) return hit.map
    const map = new Map()
    for (const e of events) { const d = e && e.text_evidence && e.text_evidence.decimals; if (Number.isInteger(d) && d >= 0 && d <= 255 && /^0x[0-9a-f]{40}$/.test(String(e.address))) map.set(e.address, d) }
    caseDecimalsCache.set(chain, { events, map })
    return map
  }
  // A look-alike's decimals from any source that read them from the chain: the pool book, the case's own evidence, the
  // hourly filler (the same immutable value; the first that has it answers). Asked per address: no merged copy is built.
  function impostorDecimalOf (chain, address) {
    const a = String(address || '').toLowerCase()
    return decimalsBook.get(chain)?.get(a) ?? caseDecimals(chain).get(a) ?? impostorDecimalsBook.get(chain)?.decimals.get(a)
  }
  // /tokenlist.json, built once per read of the issuer lists and of the pool book (the cache key says which).
  let tokenListCache = { key: null, body: null }
  function tokenList () {
    const missing = Object.keys(CHAINS).filter((c) => !freshRecords(c))
    if (missing.length) return { missing }
    // The list locks decide which records are in it, so their decision is part of the key (docs/list-locks-tz.md).
    const key = Object.keys(CHAINS).map((c) => registries.get(c).at + ':' + (decimalsBook.get(c)?.size ?? 0) + ':' + freshRecords(c).map((r) => r.address).join(',')).join('|')
    if (tokenListCache.key === key) return { body: tokenListCache.body }
    const chains = Object.keys(CHAINS).map((c) => ({ chainId: CHAINS[c].chainId, issuer: CHAINS[c].issuer, records: freshRecords(c), decimals: decimalsBook.get(c) || new Map() }))
    const list = buildTokenList({ chains, at: Math.min(...Object.keys(CHAINS).map((c) => registries.get(c).at)), logoURI: `${publicOrigin}${publicPath}/logo.png` })
    const problems = tokenListProblems(list)
    if (problems.length) { log(`[tokenlist] ${problems.length} problems, first: ${problems[0]}`); return { problems } }
    tokenListCache = { key, body: list }
    return { body: list }
  }
  // What the impostor list lacks, per chain and in all (scripts/stocks/impostor-decimals.mjs decimalsGap): the page's
  // state and /api/status's impostor_decimals (stp-health) are both this, never two counts of their own.
  function impostorGap (items, decimals) {
    const per = Object.fromEntries(Object.keys(CHAINS).map((c) => [c, decimalsGap({ items: items[c], known: (a) => decimals[c].has(a), failed: impostorDecimalsBook.get(c)?.failed || {} })]))
    return { per, waiting: Object.values(per).reduce((t, g) => t + g.waiting, 0), given_up: Object.values(per).reduce((t, g) => t + g.given_up, 0) }
  }
  function chainGap (c) {
    const pub = publishedImpostors(c)
    if (pub.error) return null
    const items = publicWindow(pub.items, { now: now() })
    return decimalsGap({ items, known: (a) => impostorDecimalOf(c, a) !== undefined, failed: impostorDecimalsBook.get(c)?.failed || {} })
  }
  // /tokenlist-impostors.json: the public window of the published look-alike lists, as a token list of tagged entries.
  let impostorListCache = { key: null, body: null, omitted: 0 }
  function impostorTokenList () {
    const pub = Object.fromEntries(Object.keys(CHAINS).map((c) => [c, publishedImpostors(c)]))
    const unread = Object.keys(CHAINS).filter((c) => pub[c].error)
    if (unread.length) return { missing: unread }
    const items = Object.fromEntries(Object.keys(CHAINS).map((c) => [c, publicWindow(pub[c].items, { now: now() })]))
    // Only the window's own decimals: the key is what the list is made of (each address with its decimals), so a new
    // address read is a new key whatever else the sources dropped (outside review of #652: a key by size missed one).
    const decimals = Object.fromEntries(Object.keys(CHAINS).map((c) => [c, new Map(items[c].flatMap((i) => { const d = impostorDecimalOf(c, i.address); return d === undefined ? [] : [[String(i.address).toLowerCase(), d]] }))]))
    // Each entry's other fields too (symbol, name, the genuine contract it copies): a corrected one is a new key.
    const key = Object.keys(CHAINS).map((c) => items[c].map((i) => `${i.address}:${decimals[c].get(String(i.address).toLowerCase()) ?? '-'}:${i.symbol}:${i.name}:${i.registry_address}`).join(',')).join('|')
    // Why there is no entry, by the one predicate stp-health alerts on (decimalsGap): look-alikes whose decimals are still
    // being read (filling), only look-alikes the filler gave up on (stalled), or none in the window (empty).
    const gap = impostorGap(items, decimals)
    const filling = gap.waiting > 0, stalled = !filling && gap.given_up > 0
    if (impostorListCache.key === key) return impostorListCache.body ? { body: impostorListCache.body, omitted: impostorListCache.omitted } : { empty: true, filling, stalled, omitted: impostorListCache.omitted }
    const chains = Object.keys(CHAINS).map((c) => ({ chainId: CHAINS[c].chainId, items: items[c], decimals: decimals[c] }))
    const draft = buildImpostorList({ chains, version: { major: 0, minor: 0, patch: 0 }, timestamp: new Date(now()).toISOString(), logoURI: `${publicOrigin}${publicPath}/logo.png` })
    // The schema asks for one token at least: an empty window is said as such, never a list that fails a wallet's check.
    if (!draft.list.tokens.length) { impostorListCache = { key, body: null, omitted: draft.omitted }; return { empty: true, filling, stalled, omitted: draft.omitted } }
    // The version moves only when the content does (apps/stocks-record.mjs nextVersion), and its timestamp is when.
    const v = listVersions.observe('impostors', draft.list.tokens)
    draft.list.version = v.version
    draft.list.timestamp = v.timestamp
    const problems = impostorListProblems(draft.list)
    if (problems.length) { log(`[impostor-tokenlist] ${problems.length} problems, first: ${problems[0]}`); return { problems } }
    impostorListCache = { key, body: draft.list, omitted: draft.omitted }
    return { body: draft.list, omitted: draft.omitted }
  }
  // Why /denylist.json would refuse now, or null when it answers: the one predicate its route and the links share.
  function denylistRefusal () {
    if (Object.keys(CHAINS).some((c) => !decisions.has(c) && decisionsError.get(c))) return { status: 503, error: 'the denylist decisions log could not be read just now', noStore: true }
    const unread = Object.keys(CHAINS).filter((c) => publishedImpostors(c).error)
    if (unread.length) return { status: 503, error: `the ${unread.join(' and ')} list of flags could not be checked against the issuer list right now` }
    return null
  }
  const denylistServed = () => !denylistRefusal()
  // The impostor list's state, said as it is: served, filling (decimals still being read), stalled (only look-alikes
  // whose decimals the filler gave up on), empty (no look-alike in the window), unreadable (a flag list could not be
  // checked) or withheld (it failed its own check). Only "served" is linked.
  function impostorListState () {
    const t = impostorTokenList()
    return t.body ? 'served' : t.missing ? 'unreadable' : t.problems ? 'withheld' : t.filling ? 'filling' : t.stalled ? 'stalled' : 'empty'
  }
  // Where to read the look-alikes while the impostor list does not answer: /denylist.json, named only while it answers.
  const insteadNow = () => (denylistServed() ? `${publicOrigin}${publicPath}${DENYLIST_PATH}` : null)
  // Which lists answer now, for the links of /record and /history: a list that does not answer 200 is never linked.
  function listsServed () { return { tokenlist: Boolean(tokenList().body), impostor_state: impostorListState(), denylist: denylistServed() } }
  // The days that have an anchor manifest (STP_ANCHOR_DIR, as /anchors/ lists them).
  function anchorDaysNow () {
    const dir = process.env.STP_ANCHOR_DIR || null
    try { return new Set(dir ? fs.readdirSync(dir).filter((n) => /^manifest-\d{4}-\d{2}-\d{2}\.json$/.test(n)).map((n) => n.slice(9, 19)) : []) } catch (_) { return new Set() }
  }
  // /history's track record (apps/stocks-record.mjs): each case's first sight and first anchor, the counts per week.
  function historyRecord () {
    const anchorDays = anchorDaysNow()
    const parts = new Map()
    return {
      caseAnchor (c, address) {
        const evs = history.raw(c).byAddress.get(address) || []
        const o = evs.find((e) => e.event === 'opened' && e.source === 'observed')
        if (!o) return null
        const a = anchorOfEvent(o, anchorDays)
        return a ? { first_seen_at: o.first_seen_at || null, opened_at: o.at, ...a } : null
      },
      part (c) { if (!parts.has(c)) parts.set(c, historyRecordPart({ record: caseRecord({ events: history.raw(c).events }), chain: c, lists: listsServed() })); return parts.get(c) },
    }
  }
  // /status's track record: the run log's freshness history per chain, the site's days, the guard's accuracy.
  function freshnessHistory () {
    return Object.fromEntries(Object.keys(CHAINS).map((c) => { const r = runLog.get(c); return [c, { stats: listFreshnessOf({ runs: r.runs, now: now() }), error: r.error }] }))
  }
  // /record, the hub: a line or two from each source, computed now, and its link (apps/stocks-record.mjs).
  function recordHub () {
    const anchorDays = [...anchorDaysNow()].sort()
    const cases = Object.fromEntries(Object.keys(CHAINS).map((c) => { const r = history.raw(c); return [c, { ...caseRecord({ events: r.events }), archive_started_at: r.startedAt }] }))
    const tl = tokenList()
    const il = impostorTokenList()
    return recordBlocks({ cases, freshness: freshnessHistory(), accuracy: accuracyOf(process.env.STP_ACCURACY_FILE || null),
      lists: { tokenlist: tl.body ? { tokens: tl.body.tokens.length, version: tl.body.version } : null, impostors: il.body ? { tokens: il.body.tokens.length, version: il.body.version } : null, impostor_state: impostorListState(), denylist: denylistServed() },
      anchors: { days: anchorDays.length, newest: anchorDays[anchorDays.length - 1] || null }, chainNames: Object.fromEntries(Object.keys(CHAINS).map((c) => [c, CHAIN_LABEL[c] || c])),
      // The exam's latest fresh result, and its reports' link only while the source is public (like the footer's chip).
      exam: { summary: (() => { const r = exam.get(); return r.status === 200 ? r.body : null })(), reports: sourceUrl ? EXAM_REPORTS_URL : null }, signed: signedVerdicts.on })
  }
  function siteHistory () { try { return siteRecordOf({ days: timings.days(30), since: timings.since() }) } catch (_) { return null } }
  // The cycle's node calls are counted by source (apps/rpc-sources.mjs): the B20 reader, the code reader and the
  // co-issuer lists each under its own name, the rest of the cycle under `refresh`; none in the requests' line.
  function refreshAll () { return asService(RPC_SOURCE.refresh, refreshAllNow) }
  async function refreshAllNow () {
    // How long this cycle holds the event loop before its first await yields (/stats, Server panel): every part's
    // synchronous section runs back to back in this tick (history, series and the run log read their files with
    // readFileSync), and no request is answered meanwhile.
    const blockedFrom = performance.now()
    // Not awaited: a slow GitHub must not hold the start of the site or a registry refresh. Its result is a page input.
    exam.refresh().catch(() => {}).finally(bumpPages)
    // Each part timed by name for /stats (a synchronous part holds every request while it runs).
    // Each part moves the page generation as it settles (outside review of #748): a part done (a revocation read) is
    // never held behind a slow one until the whole cycle ends.
    const t = (name, fn) => Promise.resolve(timings.timed(name, fn)).finally(bumpPages)
    const parts = Promise.all(Object.keys(CHAINS).flatMap((c) => [t(`registry ${c}`, () => refreshRegistry(c)), t(`readings ${c}`, () => windows[c].refresh()), t(`impostors ${c}`, () => refreshImpostors(c)), t(`buyers ${c}`, () => refreshBuyers(c)), t(`names ${c}`, () => refreshNames(c)), t(`decimals ${c}`, () => refreshDecimals(c)), t(`impostor decimals ${c}`, () => refreshImpostorDecimals(c)), t(`history ${c}`, () => history.refresh(c)), t(`pools ${c}`, () => poolStore.refresh(c)), t(`series ${c}`, () => series.refresh(c)), t(`runs ${c}`, () => runLog.refresh(c))]))
    loopBlocked(performance.now() - blockedFrom)
    // The end of the cycle moves the page generation even when a part failed: no page built before it is served after it.
    try { await parts } finally { bumpPages() }
    // The B20 rules of the trusted Base records, after the list they read is in. Not awaited: a slow node must not hold
    // the start of the site or the next refresh; a cycle still running is not started twice (apps/b20-reader.mjs).
    // Each of these three changes what a page shows when it settles, so each moves the page generation then.
    asService(RPC_SOURCE.b20, refreshB20).catch((e) => internal('b20', e, null)).finally(bumpPages)
    // The code fingerprints of the same lists (apps/code-reader.mjs). Not awaited, for the same reason; never throws.
    asService(RPC_SOURCE.code, refreshCode).catch((e) => internal('code', e, null)).finally(bumpPages)
    // Not awaited either: a slow file share must not hold the site; a list read recently is not read again.
    asService(RPC_SOURCE.coLists, () => coLists.refresh()).catch((e) => internal('co-issuers', e, null)).finally(bumpPages)
    // Coinbase's announced dividends and splits, on the issuer list's own clock. Not awaited: nothing waits for it.
    corporateActions.refresh().finally(bumpPages)
    // Nor the chains served for verify alone, when one is on: no page shows them, so no page input moves.
    if (verifyOnly) asService(RPC_SOURCE.verifyOnly, () => verifyOnly.refresh()).catch((e) => internal('verify-only', e, null))
    // The signal feed, from what was just read (apps/stocks-signals.mjs): from memory, never throws; a page input too.
    signals.refresh()
    bumpPages()
  }
  /**
   * The refresh's synchronous section, recorded for the Server panel; a timing never breaks the refresh.
   * @param {number} ms
   */
  function loopBlocked (ms) { try { timings.loopBlocked(ms) } catch (_) { /* counted nowhere */ } }

  // ── The B20 transfer rules (docs/b20-transfers-tz.md) ────────────────────────────────────────────────────────────
  // Read for the trusted Base records only: a held record or an impostor is never read, and nothing here is read by the
  // verdict. What the reader keeps is turned into the passport block and simulate_buy's check on request, from memory.
  // Its outbox and baseline live in STP_B20_DIR (deployment/systemd/stp-web.service, StateDirectory=stp-b20); without
  // one they are held in memory, and a restart forgets them.
  const b20 = b20Opts.enabled === false ? null : createB20Reader({ fetchImpl: b20Opts.fetchImpl || fetchImpl, env: b20Opts.env || process.env, now, log, dir: b20Opts.dir ?? (process.env.STP_B20_DIR || null), ...(b20Opts.mono ? { mono: b20Opts.mono } : {}), ...(b20Opts.salts ? { salts: b20Opts.salts } : {}) })
  const b20Mono = b20Opts.mono || (() => performance.now())
  // /api/status/b20's body, built at most this often (the route below).
  const B20_STATUS_CACHE_MS = 10e3
  let b20StatusBody = null
  /** A token's pools for the B20 check, deepest first: the latest reading's pools by depth, then the recorder's book. */
  function b20PoolsOf (addr) {
    const latest = windows.base.get().window?.byToken.get(addr)?.latest
    const top = Array.isArray(latest?.pools?.top) ? [...latest.pools.top] : []
    top.sort((a, b) => (Number(b?.liquidity_usd) || 0) - (Number(a?.liquidity_usd) || 0))
    const own = top.map((p) => String(p?.pair_address || '').toLowerCase()).filter((a) => /^0x[0-9a-f]{40}$/.test(a))
    return [...new Set([...own, ...(poolBook.get('base')?.get(addr) || [])])]
  }
  // ── The signal feed and the partner tier (apps/stocks-signals.mjs) ──────────────────────────────────────────────
  // Where the partner keys live: the signals' own keys directory, read by the feed and written by the 30-day key sale.
  const partnerKeysDir = sigOpts.keysDir !== undefined ? sigOpts.keysDir : (process.env.STP_PARTNER_KEYS_DIR || sigOpts.dir || process.env.STP_SIGNALS_DIR || null)
  // The 30-day keys this site sells, apart from the owner's (owner, 20.12): the one keys directory the site can write
  // (STP_KEY30_KEYS_DIR). Without it nothing is sold; the owner's directory is never written here.
  const key30KeysDir = sigOpts.key30KeysDir !== undefined ? sigOpts.key30KeysDir : (process.env.STP_KEY30_KEYS_DIR || null)
  // The owner's key ids, read for each sale: a sold key never takes one (apps/stocks-key-sale.mjs issueKey30).
  const ownerKeyId = (id) => {
    if (!partnerKeysDir) return false
    try { return readKeysFile(partnerKeysDir).keys.some((k) => k && k.id === id) } catch (e) { if (e && e.code === 'ENOENT') return false; throw e }
  }
  // A 30-day key works for one consumer only (owner, 19.12; apps/stocks-key-session.mjs): sessions started by the wallet
  // that paid, one at a time. A key whose sessions are fought over is frozen in its record and the owner told once.
  const keySessions = createKey30Sessions({
    host: new URL(publicOrigin).host, origin: publicOrigin + publicPath, now, log,
    // The freeze goes into the key's record (only the owner thaws it, scripts/stocks/partner-key.mjs thaw), then one
    // alert to the owner. True when the record now says frozen.
    // The alert goes out once, whether or not the record could be written (coordinator audit, 19.12, r6): a held lock
    // or a full disk must not leave the owner unaware of a freeze only this process holds.
    onFreeze: (id, at, o = {}) => {
      let paidRef = null, err = null
      try { paidRef = freezeKey30({ dir: key30KeysDir, id, now: at }) } catch (e) { err = e }
      if (err) log(`[key30] ALERT the freeze of key ${id} could not be written to its record: ${String(err.message || err).slice(0, 120)}`)
      if (!o.retry) {
        let alertRef = paidRef
        if (alertRef === null) { try { alertRef = String(readKeysFile(key30KeysDir).keys.find((k) => k && k.id === id)?.paid_ref || '') } catch (_) {} }
        if (alertRef && /^[0-9a-f]{32}$/.test(alertRef) && paidOutbox) {
          // The freeze's own time is in its ref: a key frozen again after a thaw is a new alert, never taken for the first.
          const ref = crypto.createHash('sha256').update('key30-frozen\n' + alertRef + '\n' + at).digest('hex').slice(0, 32)
          if (!appendPaid(paidOutbox, { kind: 'key30_frozen', ref, paid_ref: alertRef, id, at: new Date(at).toISOString(), ...(err ? { written: false } : {}) })) log(`[key30] ALERT the frozen-key alert could not be written: key ${id}`)
        }
      }
      return !err && paidRef !== null
    },
  })
  // A freeze this process holds unwritten is written again every minute until its record has it.
  if (key30KeysDir) setInterval(() => keySessions.retryFreezes(), 60e3).unref()
  const signals = createSignals({
    chains: Object.keys(CHAINS), origin: publicOrigin + publicPath, history, now, log, keySessions,
    readingsOf: (c) => windows[c].get().window?.byToken || null,
    trustedOf: (c) => freshRecords(c),
    trustedSet: (c) => { const r = freshRecords(c); return r ? new Set(r.map((x) => x.address)) : null },
    // A look-alike signal is the same claim as a look-alike list: it goes through the one publication gate.
    claimGate: (c) => claimGateOf(c),
    b20, pools: sigOpts.pools !== undefined ? sigOpts.pools : poolStore, session: usEquitySession,
    explorers: Object.fromEntries(Object.keys(CHAINS).map((c) => [c, CHAINS[c].explorer || null])),
    dir: sigOpts.dir !== undefined ? sigOpts.dir : (process.env.STP_SIGNALS_DIR || null), webhooks: sigOpts.webhooks || {},
    // The symbols filter: the ticker rule every tool shares, over simulate_buy's own search (owner, 15.12).
    resolveSymbol: (c, t) => resolveTokenArg(simData.find, c, t),
    keysDir: partnerKeysDir, key30KeysDir,
  })
  function refreshB20 () {
    const records = b20 ? freshRecords('base') : null
    // A new reading drops /api/status/b20's cached body: the route never answers older than the reader.
    // derive: every record on Coinbase's list, held ones too, for the precompile's derivation (b20-derivation.mjs): a
    // listing that check holds is read again, and comes back when the two agree.
    // eventSalts: a new listing the pinned salt table lacks is checked with the salt its creation event names, as the
    // factory mirror recorded it (19.12); such a salt can only agree, never contradict (b20-derivation.mjs).
    return records ? b20.refresh(records, { poolsOf: b20PoolsOf, derive: listedRecords('base')?.raw || [], eventSalts: eventSaltsOf(mirrorOf('base')?.tokens || [], b20Opts.salts || pinnedSalts()) }).finally(() => { b20StatusBody = null }) : Promise.resolve()
  }
  /**
   * `base_precompile` for an address on Base (evm/core/stocks/b20-derivation.mjs): whether Coinbase's factory created it,
   * recomputed on Base's B20 factory precompile, from the reader's last cycle. null off Base. Read from memory only.
   */
  // onList: the caller already knows the address is on Coinbase's list (a loop over it), so it is not searched again.
  function basePrecompileOf (chain, addr, listedBy = null, onList = null) {
    if (chain !== 'base') return null
    const a = String(addr || '').toLowerCase()
    const onIssuerList = onList ?? (rawFreshRecords('base') || []).some((r) => r.address === a)
    return precompileFact({ chain, address: a, onIssuerList, listedBy, reading: b20 ? b20.derivation() : null, held: b20 ? b20.derivationHold(a) : null, now: now(), mono: b20Mono() })
  }
  /** The passport's `latest.transfers` for a trusted Base record: the reader's last reading with its age, never a guess. */
  function transfersBlock (addr) {
    const rec = (freshRecords('base') || []).find((r) => r.address === addr)
    return transfersOf(b20 ? b20.get(addr) : null, { now: now(), listPaused: pausedOf(rec), mono: b20Mono() })
  }

  // The page hides Robinhood Chain while index.html's body carries no-rh (#169): the card and the counts follow it.
  const hideRh = String(static_['/'].body).includes('<body class="no-rh">')
  let liveExample = { html: () => null, held: () => null }
  // The answer the held $100 block was made from, kept beside it for the hero's evidence card (owner, 23.12: hero C).
  /** @type {{ body: object, html: string|null } | null} */
  let exampleBody = null
  /** The hero's card: only while the block the landing shows now is the one made from the kept answer, else null. */
  function landingHeroCard () { return heroCardFor(liveExample.held()) }
  /** The card for a block, only if the kept answer is the one that block was made from. @param {string | null} held */
  function heroCardFor (held) {
    // The other chains' own issuer lists, from memory (issuerLists below), for the card's cross-chain line: no new ask.
    // None while the landing hides Robinhood Chain (no-rh, #169): the card names no chain the page hides (review, 23.12).
    // The card's Proof names the daily public exam where this server reads one (examOn).
    try { return held && exampleBody && exampleBody.html === held ? heroCardHtml(exampleBody.body, { also: hideRh ? null : issuerLists(), exam: examOn }) : null } catch (e) { log(`[hero card] ${e.message}`); return null }
  }
  /** The comparison under the hero (owner, 25.12), from the same kept answer as the card, on the same terms. */
  function landingCompare () { return compareFor(liveExample.held()) }
  /** @param {string | null} held */
  function compareFor (held) {
    try { return held && exampleBody && exampleBody.html === held ? compareHtml(exampleBody.body) : null } catch (e) { log(`[compare] ${e.message}`); return null }
  }
  /** The ETag of the block /live-example last served, kept with the block it was worked out from. */
  let liveTag = { html: null, etag: null }
  const liveAsks = askCounter(LIVE_EXAMPLE_PER_MIN, 60e3, now)
  // The widget's own limit (apps/stocks-widget.mjs): a partner's page opened by many readers is many addresses, each
  // well under it; it is outside the API's free minute, which a reader of someone else's page never chose to spend.
  const widgetAsks = askCounter(WIDGET_PER_MIN, 60e3, now)

  // The trust strip under the hero (owner, 09.12; apps/stocks-trust-strip.mjs): checks answered and the apps that called
  // over 30 days, from the same counter as /status, read from the day files at most every USAGE_CACHE_MS; the tokens on
  // the issuers' lists and the look-alikes published now, from memory, at most every STRIP_CACHE_MS. Only the chains
  // the page shows are summed.
  const USAGE_CACHE_MS = 5 * 60e3
  const STRIP_CACHE_MS = 60e3
  let usageCache = { at: -Infinity, v: null }
  /** @type {{ at: number, gen?: string, html: string | null, look: string | null }} */
  let stripCache = { at: -Infinity, html: null, look: null }
  function landingUsage () {
    if (now() - usageCache.at < USAGE_CACHE_MS) return usageCache.v
    let v = { days: [], usage: null }
    try {
      const days = dailySummaries({ dir: analyticsOpts.dir ?? process.env.STP_ANALYTICS_DIR ?? null, days: STRIP_DAYS, today: new Date(now()).toISOString().slice(0, 10) })
      v = { days, usage: usageOf(days) }
    } catch (e) { log(`[strip] ${e.message}`) }
    usageCache = { at: now(), v }
    return v
  }
  /**
   * The strip and the look-alike block (owner, 25.12), built together from the same tiles, so the two say one open
   * figure. Kept within one page generation too, as the board before them was (outside review of #748): a look-alike
   * list a refresh read is on the next landing, not up to STRIP_CACHE_MS later.
   */
  function landingStrip () {
    const fresh = now() - stripCache.at < STRIP_CACHE_MS && stripCache.gen === pageInputs()
    cacheSeen('front strip', fresh)
    if (fresh) return stripCache
    let html = null, look = null
    try {
      // Every issuer list we hold and every chain's published look-alikes, whether or not the page shows the chain
      // (coordinator, 09.12: the card summed Base's own list alone, under-stating what we check). A co-issuer list counts
      // only while fresh, as /api/status says it.
      const chains = Object.keys(CHAINS)
      const impostors = chains.map((c) => { const p = publishedImpostors(c); return p.items ? { chain: c, items: p.items.length } : { chain: c, error: p.error || 'not published' } })
      // The look-alikes are counted on the chains the page shows (home cut, owner 24.12): Base alone while no-rh is on,
      // the figure the look-alike block repeats.
      const tiles = trustStripOf({ ...landingUsage(), agents: landingAgents(), lists: issuerLists(), impostors, today: new Date(now()).toISOString().slice(0, 10), lookalikeChains: landingChains() })
      html = trustStripHtml(tiles)
      look = landingLook(lookOpenOf(tiles))
    } catch (e) { log(`[strip] ${e.message}`) }
    stripCache = { at: now(), gen: pageInputs(), html, look }
    return stripCache
  }
  /** The chains the landing shows: Base alone while index.html's body carries no-rh (#169). */
  function landingChains () { return Object.keys(CHAINS).filter((c) => !(hideRh && c === 'robinhood')) }
  /**
   * This week's look-alikes (owner, 25.12; apps/stocks-home-blocks.mjs): the freshest of the published lists' public
   * window on the chains the page shows, the strip's open figure, and what wallets paid as /api/impostors publishes it
   * (never per look-alike, never under 3 bought ones: boughtPublic, boughtSumShown). Null while a chain shown has no list
   * that may be published: the page then keeps its own words, with no figure.
   * @param {{ n: number, chains: string[] } | null} open
   */
  function landingLook (open) {
    const shown = landingChains()
    const per = shown.map((c) => ({ chain: c, pub: publishedImpostors(c) }))
    if (per.some((x) => !x.pub.items)) return null
    const t = now()
    const { rows } = lookRowsOf(per.map((x) => ({ chain: x.chain, items: publicWindow(x.pub.items, { now: t }) })), { now: t })
    // The week's count by the one rule /api/impostors answers it with (new_last_7_days), over each chain's whole list.
    const week = per.reduce((s, x) => s + newInWeek(x.pub.items, t), 0)
    const bought = per.map((x) => boughtPublic(boughtTotals(buyerStats.get(x.chain), x.pub.items.map((i) => i.address))))
    const told = bought.every(Boolean) && !bought.some(boughtFew) && !bought.some((b) => b.fewer_than != null) && boughtSumShown(bought)
    return lookHtml({ rows, week, open: open ? open.n : null, chains: shown, paid: told ? paidHtml(boughtSum(bought), shown) : null, now: t })
  }
  /**
   * The price tape above the terminal (owner, 25.12; apps/stocks-home-blocks.mjs): the overview's rows on the chains the
   * page shows, built at most once per page generation and STRIP_CACHE_MS, from memory (no ask). Null with no issuer list
   * loaded: the page keeps its own still line.
   */
  /** @type {{ at: number, gen?: string, html: string | null }} */
  let tapeCache = { at: -Infinity, html: null }
  function landingTape () {
    const fresh = now() - tapeCache.at < STRIP_CACHE_MS && tapeCache.gen === pageInputs()
    cacheSeen('front tape', fresh)
    if (fresh) return tapeCache.html
    let html = null
    try {
      const { byChain } = loaded()
      if (Object.keys(byChain).length) html = tapeHtml(tapeItemsOf(overview(byChain, { now: now(), staleS: OVERVIEW_STALE_S }), { shown: landingChains() }))
    } catch (e) { log(`[tape] ${e.message}`) }
    tapeCache = { at: now(), gen: pageInputs(), html }
    return tapeCache.html
  }

  /**
   * The home page's track record (apps/stocks-home-blocks.mjs recordHtml), from the sources /record reads: each shown
   * chain's case archive and the anchor directory. An archive that did not read leaves the case figures out; no anchor
   * manifest leaves the anchors out. Built at most once per page generation and STRIP_CACHE_MS.
   * @type {{ at: number, gen?: string, html: string | null }}
   */
  let homeRecordCache = { at: -Infinity, html: null }
  function landingRecord () {
    const fresh = now() - homeRecordCache.at < STRIP_CACHE_MS && homeRecordCache.gen === pageInputs()
    cacheSeen('front record', fresh)
    if (fresh) return homeRecordCache.html
    let html = null
    try {
      const shown = landingChains()
      const archives = shown.map((c) => { const r = history.raw(c); return { chain: c, error: r.error, startedAt: r.startedAt, record: caseRecord({ events: r.events }) } })
      html = recordHtml(recordFactsOf({ archives, anchorDays: [...anchorDaysNow()] }), { chains: shown, allChains: shown.length === Object.keys(CHAINS).length })
    } catch (e) { log(`[home record] ${e.message}`) }
    homeRecordCache = { at: now(), gen: pageInputs(), html }
    return html
  }

  /**
   * Every issuer list we hold, as the card's third cell sums it (tokensTileOf) and /status shows it: each chain's own
   * list and every co-issuer list on it, a list counted only while fresh. One function for both pages (owner, 09.12).
   */
  function issuerLists () {
    const own = Object.keys(CHAINS).map((c) => { const raw = rawFreshRecords(c); return { chain: c, issuer: CHAINS[c].issuer, records: raw ? raw.length : null, error: registries.get(c)?.error ?? null } })
    const co = coLists.status().map((s) => ({ chain: s.chain, issuer: s.issuer, records: s.fresh && Number.isInteger(s.count) ? s.count : null, error: s.last_read_failed ? 'last read failed' : null }))
    return [...own, ...co]
  }

  // The 30-day agent count (owner, 08.12), the same body GET /api/status/agents answers: the card's second cell.
  function landingAgents () {
    try { return agentCount.status() } catch (e) { log(`[agents] ${e.message}`); return null }
  }

  // The page, with a link preview for the token the link names, built only from what is held in memory.
  function pageFor (url) {
    let c = url.searchParams.get('chain'), a = String(url.searchParams.get('address') || '').toLowerCase()
    // The short form of a listed token's link: ?base=NVDAc resolves to that registry record.
    if (!ADDRESS.test(a)) {
      for (const k of Object.keys(CHAINS)) {
        const sym = String(url.searchParams.get(k) || '').toLowerCase()
        const rec = sym ? freshRecords(k)?.find((r) => String(r.symbol).toLowerCase() === sym) : null
        if (rec) { c = k; a = rec.address; break }
      }
    }
    let meta = metaFor({})
    let record = null, impostor = null
    const named = Boolean(CHAINS[c] && ADDRESS.test(a))
    if (named) {
      record = freshRecords(c)?.find((r) => r.address === a) || null
      const latest = record ? windows[c].get().window?.byToken.get(a)?.latest : null
      // The head and the link preview say "not the issuer's" only from the published list (publishedImpostors): never for a
      // held listing, a co-listed token, or while a list it is checked against is not fresh (post-deploy audit, 08.12).
      impostor = record ? null : publishedImpostors(c).items?.find((i) => i.address === a) || null
      // A look-alike's page warns and stays indexed at any age: the fact and the verdict are public (owner, 17.12). No
      // sitemap names an old one, so no crawl is handed the list.
      meta = metaFor({ chain: c, record, latest, impostor })
    }
    const canonical = publicOrigin + publicPath + '/' + (record ? `?${c}=${encodeURIComponent(record.symbol)}` : named ? `?chain=${c}&address=${a}` : '')
    // A listed token and a listed impostor are pages worth a search result; any other address is the empty passport
    // of a contract nobody indexed, one per address that exists: not indexed.
    const jsonLd = named ? pageJsonLd({ site, url: canonical, title: meta.title, description: meta.description, logo: seo.logo }) : homeJsonLd({ site, version: appVersion, ...seo })
    // The session's banner (Spec C), from the server's clock: outside the regular session only.
    // The hero's evidence card (apps/stocks-hero-card.mjs) and the comparison under it are read from the held example's
    // answer, never asked for on their own: html() may start the due ask, so the answer stays fresh, at no cost to the view.
    // The tape and this week's look-alikes (owner, 25.12) are built from memory, the look-alikes with the strip.
    liveExample.html()
    const strip = landingStrip()
    const page = withTrustStrip(injectMeta(withSlot(static_['/'].body, RECORD_SLOT, landingRecord()), meta, canonical, { ...seo, jsonLd, robots: named && !record && !impostor ? 'noindex' : undefined }), strip.html)
    return Buffer.from(withHeroCard(withCompare(withSlot(withSlot(page, LOOK_SLOT, strip.look), TAPE_SLOT, landingTape()), landingCompare()), landingHeroCard()))
  }

  // The stylesheet of /compare, read once and only when that page is on: it is in no list of the site's files, so with
  // the switch off nothing the site serves or versions (the service worker's store among them) knows of it.
  let compareSheet = null
  const compareCss = () => (compareSheet ??= ((body) => ({ body, v: crypto.createHash('sha256').update(body).digest('hex').slice(0, 12) }))(fs.readFileSync(path.join(STATIC_DIR, compare.COMPARE_CSS))))

  // An address with no page (SEO T3, 22.12, apps/stocks-404-page.mjs): a browser gets a page with the way on, a program
  // the JSON it always got. The API, /mcp and /verify answer JSON whatever the Accept. 404, noindex and no-store both ways.
  let notFoundAssets = null
  // Off the machine paths the same address answers a page or JSON by Accept, so both answers say Vary: Accept (as the
  // docs route does); a machine path is JSON whatever is asked, and varies by nothing.
  function notFound (req, res, sub, body = { error: 'not found' }) {
    if (machinePath(sub)) return send(res, 404, body)
    // ?format=md asks for the markdown, as on a docs page: never the HTML page, whatever the Accept.
    const md = /[?&]format=md(&|$)/.test(String(req.url || ''))
    if (md || !prefersHtml(req.headers.accept)) return send(res, 404, body, undefined, { vary: 'Accept' })
    notFoundAssets ??= { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}` }
    return send(res, 404, notFoundHtml({ root: rootFrom(sub), assets: notFoundAssets }), 'text/html; charset=utf-8', { 'x-robots-tag': 'noindex', vary: 'Accept' })
  }

  // /terms and /security sit at the site's root, not in the docs: their trail is the site and the page (ownTrail).
  const ownCrumbs = (name, url) => [{ name: 'Proof of Stock', url: `${site}/` }, { name, url }]
  // A docs page with its canonical link, preview and JSON-LD. The docs are fixed at start, so each page is built once
  // per docs day: when the day moves (docsDayOf), the renderer and every page built with the old day are dropped.
  const docPages = new Map()
  function settleDocsDay () {
    const d = docsDayOf()
    if (d === docsDay) return
    docsDay = d; docsPages = docsRendererFor(d); docPages.clear(); termsHtml = null; securityHtml = null
  }
  function docPage (rel) {
    if (!docPages.has(rel)) {
      const html = docsPages.render(rel), url = docUrl(site, rel), { title, description } = headOf(html)
      // The day it changed is the release's, the same as its sitemap lastmod; the trail is the one the page shows.
      const crumbs = docsPages.crumbsOf(rel).map((c) => ({ name: c.name, url: `${site}/${c.path}` }))
      docPages.set(rel, withHead(html, { url, type: 'article', ...seo, jsonLd: docJsonLd({ site, url, title, description, version: appVersion, dateModified: docsDay, crumbs, ...seo }) }))
    }
    return docPages.get(rel)
  }
  // A guide, or the guides index (slug ''), with its head: built once, they change only with a release.
  const guidePages = new Map()
  function guideHtml (slug, g) {
    if (!guidePages.has(slug)) {
      const assets = { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, beacon: `beacon.js?v=${version('/beacon.js')}` }
      const url = `${site}/guides/${slug}`
      guidePages.set(slug, g
        ? withHead(guidePage({ guide: g, assets }), { url, type: 'article', ...seo, jsonLd: guideJsonLd({ site, url, guide: g, logo: seo.logo, image: seo.image }) })
        : withHead(guidesIndexPage({ assets }), { url, ...seo, jsonLd: pageJsonLd({ site, url, title: GUIDES_INDEX.title, description: GUIDES_INDEX.description, logo: seo.logo }) }))
    }
    return guidePages.get(slug)
  }
  const guideSitemap = () => guideSitemapEntries()
  // An article, or the articles index (slug ''), with its head: built once, like the guides. Only the articles this
  // build publishes (an article waiting for code it describes is not one of them).
  const articlePages = new Map()
  // Each article's own share picture (apps/stocks-article-cards.mjs), read once; one without keeps the site's.
  const articleCards = loadArticleCards()
  function articleHtml (slug, a) {
    if (!articlePages.has(slug)) {
      const assets = { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, beacon: `beacon.js?v=${version('/beacon.js')}` }
      const url = `${site}/articles/${slug}`
      const card = articleCards.get(slug)
      const own = card ? { image: `${url}/card.png?v=${card.version}`, imageAlt: card.alt, imageWidth: ARTICLE_CARD_W, imageHeight: ARTICLE_CARD_H } : {}
      articlePages.set(slug, a
        ? withHead(articlePage({ article: a, assets }), { url, type: 'article', ...seo, ...own, jsonLd: articleJsonLd({ site, url, article: a, logo: seo.logo, image: own.image || seo.image }) })
        : withHead(articlesIndexPage({ assets }), { url, ...seo, jsonLd: pageJsonLd({ site, url, title: ARTICLES_INDEX.title, description: ARTICLES_INDEX.description, logo: seo.logo }) }))
    }
    return articlePages.get(slug)
  }
  // Of the pages a beacon may name (pageLabel, apps/stocks-analytics.mjs), the ones that come from a set: whether this
  // one exists now. The fixed pages and /token need no asking.
  /**
   * @param {string} p  a page label from pageLabel()
   * @returns {boolean}
   */
  function beaconPageExists (p) {
    if (p.startsWith('/docs/')) return docs.has(p.slice('/docs/'.length))
    if (p.startsWith('/guides/') && p !== '/guides/') return Boolean(guideOf(p.slice('/guides/'.length)))
    if (p.startsWith('/articles/') && p !== '/articles/') return publishedArticles().some((a) => a.slug === p.slice('/articles/'.length))
    if (p.startsWith('/impostors/digest/')) return digestIssues().some((i) => i.date === p.slice('/impostors/digest/'.length))
    return true
  }
  // /status and /history, from what their own module rendered.
  function withPageHead (sub, html, description) {
    const url = site + sub, own = headOf(html)
    return withHead(html, { url, description, ...seo, jsonLd: pageJsonLd({ site, url, title: own.title, description: own.description ?? description, logo: seo.logo }) })
  }

  // A token outside the registry, named from our dataset; unnamed, the passport says nothing about resemblance.
  function nameOf (chain, address) {
    const n = names.get(chain)?.get(address)
    if (n) return n
    return impostors.get(chain)?.asWritten?.get(address) || {}
  }

  // The rate limit is a sliding window: at most RATE.perMinute units in any 60 seconds, counted in one-second slots.
  // External audit, 12.11: a fixed calendar minute let a steady series straddling a minute boundary through twice (80
  // requests in 52 s all passed). A refused request costs nothing, so a client that waits RATE_WINDOW_S is always let in
  // again and Retry-After: 60 holds.
  let sweptAt = -Infinity
  const SPILL_SHARDS = 4096, spill = new Uint16Array(SPILL_SHARDS * RATE_WINDOW_S)
  let spillSec = -Infinity
  // Moves a client's window on to second `sec`, emptying the slots that fell out of it.
  function slide (b, sec) {
    if (sec <= b.sec) return
    if (sec - b.sec >= RATE_WINDOW_S) { b.slots.fill(0); b.n = 0 } else {
      for (let t = b.sec + 1; t <= sec; t++) { const i = t % RATE_WINDOW_S; b.n -= b.slots[i]; b.slots[i] = 0 }
    }
    b.sec = sec
  }
  // `charge`, when given, is filled with what was charged ({ key, sec, units }), so a refund can go back to that slot.
  function limited (ipRaw, units = 1, charge = null) {
    const ip = clientKey(ipRaw)
    // The limit a client is measured against: the free minute, or ten times it while a paid pass is live. A client
    // without a pass is measured exactly as the day before.
    // A pass is never measured below the free minute, which an owner's raise can lift to the pass rate or past it.
    const cap = x402.enabled && x402.passActive(ip) ? Math.max(x402.passRate, RATE.perMinute) : RATE.perMinute
    const sec = Math.floor(now() / 1000)
    let b = buckets.get(ip)
    if (!b) {
      if (buckets.size >= BUCKETS_MAX) {
        // Past the cap, drop the clients with nothing left in their window, at most once per SWEEP_EVERY_S: walking a
        // map full of current clients on every new one is quadratic, and a crowd of fresh addresses would stall the
        // process.
        if (sec - sweptAt >= SWEEP_EVERY_S) { sweptAt = sec; for (const [k, v] of buckets) if (sec - v.sec >= RATE_WINDOW_S) buckets.delete(k) }
        // Still full of current clients: a new one is counted in a shared window picked by a hash of its key, never
        // untracked (that let it make unlimited requests) and never refused outright (that would let anyone holding
        // many addresses, an IPv6 /32 is 16M /56s, lock every new visitor out). A shard is shared by few clients
        // unless the table is under attack, and nginx still limits each address.
        if (buckets.size >= BUCKETS_MAX) return spillLimited(ip, sec, units, cap, charge)
      }
      // Uint16: a pass carries up to 600 units a minute, and a burst can exceed one byte inside a single second slot.
      b = { sec, n: 0, slots: new Uint16Array(RATE_WINDOW_S) }
      buckets.set(ip, b)
    }
    slide(b, sec)
    if (b.n + units > cap) return true
    b.slots[sec % RATE_WINDOW_S] += units
    b.n += units
    if (charge) Object.assign(charge, { key: ip, sec, units })
    return false
  }
  /**
   * Gives back up to `units` of one charge (a simulate_buy refused as busy keeps the verdict's): to the second it was
   * charged in, never more than it charged, and nothing once that second has left the window. A charge in the shared
   * spill windows has no record and gets nothing back.
   */
  function refund (charge, units) {
    const back = giveUnits(charge, units)
    // What went back is no use of the pass either (noteUse, the count kept for the owner); the call itself stays counted.
    if (back && charge.use) charge.use.units -= back
    return back
  }
  function giveUnits (charge, units) {
    if (!charge || !(units > 0) || !Number.isInteger(charge.sec)) return 0
    // A partner key's units go back to the key's own minute (apps/partner-keys.mjs giveBack).
    if (charge.partner) {
      const back = signals.keys.giveBack(charge.partner, charge.sec, Math.min(units, charge.units))
      limitLog.partnerReturned(charge.partner, back)
      charge.units -= back
      return back
    }
    // A charge in a shared spill window goes back to that shard's row for its second, while that row still holds it.
    if (Number.isInteger(charge.spill)) {
      const sec = Math.floor(now() / 1000)
      if (sec - charge.sec >= RATE_WINDOW_S || spillSec - charge.sec >= RATE_WINDOW_S) return 0
      const i = (charge.sec % RATE_WINDOW_S) * SPILL_SHARDS + charge.spill, back = Math.min(units, charge.units, spill[i])
      spill[i] -= back
      charge.units -= back
      return back
    }
    if (charge.key == null) return 0
    const b = buckets.get(charge.key)
    if (!b) return 0
    const sec = Math.floor(now() / 1000)
    slide(b, sec)
    if (sec - charge.sec >= RATE_WINDOW_S) return 0
    const i = charge.sec % RATE_WINDOW_S, back = Math.min(units, charge.units, b.slots[i])
    b.slots[i] -= back
    b.n -= back
    charge.units -= back
    return back
  }
  /** The shared window a client past the cap is counted in: a hash of its key. */
  function spillShardOf (ip) {
    let h = 2166136261
    for (let i = 0; i < ip.length; i++) h = Math.imul(h ^ ip.charCodeAt(i), 16777619)
    return (h >>> 0) % SPILL_SHARDS
  }
  /**
   * What a call that was not answered costs a key or a pass: one unit when it was refused for what it asked (a 4xx), so
   * refusals are no free way to ask without end, and nothing when it failed on our side (a 5xx, or a fault). The rest of
   * its charge goes back. A caller on the free minute keeps the charge it always had.
   */
  function giveBack (req, charge, status = 500) {
    const keep = status < 500 ? 1 : 0
    if (!(charge.units > keep) || !paidOf(clientKey(clientIp(req)), Boolean(charge.partner))) return
    refund(charge, charge.units - keep)
  }
  /**
   * Whether a pass bought now would let this client's `units` through: what it used in the last minute counts against
   * the pass as well. When it would not, no payment is taken for a call the same limit then refuses.
   */
  function passHasRoom (key, units) {
    const b = buckets.get(key)
    if (b) slide(b, Math.floor(now() / 1000))
    return (b ? b.n : 0) + units <= Math.max(x402.passRate, RATE.perMinute)
  }
  // The shared windows past the cap: row t % 60 holds every shard's units of second t.
  function spillLimited (ip, sec, units, cap = RATE.perMinute, charge = null) {
    if (sec > spillSec) {
      const from = sec - spillSec >= RATE_WINDOW_S ? sec - RATE_WINDOW_S + 1 : spillSec + 1
      for (let t = from; t <= sec; t++) spill.fill(0, (t % RATE_WINDOW_S) * SPILL_SHARDS, (t % RATE_WINDOW_S + 1) * SPILL_SHARDS)
      spillSec = sec
    }
    const s = spillShardOf(ip)
    let n = 0
    for (let r = 0; r < RATE_WINDOW_S; r++) n += spill[r * SPILL_SHARDS + s]
    if (n + units > cap) return true
    spill[(sec % RATE_WINDOW_S) * SPILL_SHARDS + s] += units
    if (charge) Object.assign(charge, { key: null, spill: s, sec, units })
    return false
  }

  // The theme script (stocks-web/theme.js), last in the head and not deferred: the visitor's choice is on the page before
  // its first paint. The landing and the offline page name it themselves.
  function withTheme (html, sub) {
    if (/<script src="[^"]*theme\.js/.test(html)) return html
    return html.replace('</head>', () => `<script src="${rootFrom(sub)}theme.js?v=${version('/theme.js')}"></script>\n</head>`)
  }

  // The tab's icon on every page: the transparent shield, not the opaque logo.png the head tags name for search results
  // and home screens (alone, a browser drew the shield in a black square). A page that names an SVG icon of its own (the
  // same shield) keeps it; any other is given favicon.svg, declared last and for any size, relative to its depth.
  function withIcon (html, sub) {
    if (html.includes('<link rel="icon" type="image/svg+xml"')) return html
    return html.replace('</head>', () => `<link rel="icon" type="image/svg+xml" sizes="any" href="${rootFrom(sub)}favicon.svg">\n</head>`)
  }
  // What every HTML page of the site gets in its head as it is sent.
  function withSiteHead (html, requested) {
    const path = String(requested || '').split('?')[0]
    const sub = path.startsWith(BASE_PATH + '/') ? path.slice(BASE_PATH.length) : path
    return withTheme(withIcon(html, sub), sub)
  }

  function send (res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
    // An answer made before its payment (apps/answer-first.mjs): kept as the route wrote it, sent by answerThenCharge.
    if (res instanceof HeldAnswer) { res.sent = [status, body, type, extra]; return }
    if (res[UNTAKEN]) body = withoutCandidates(body)
    // Every JSON error names its code (evm/core/stocks/answer-codes.mjs): the route's own, else the status's. A 402 is
    // x402's own body and is left as the protocol writes it; a JSON-RPC error carries it in error.data.
    if (status >= 400 && status !== 402 && body && typeof body === 'object' && !Buffer.isBuffer(body)) {
      if (typeof body.error === 'string') body = { ...body, ...codeFields(isErrorCode(body.code) ? body.code : errorCodeOf(status)) }
      else if (body.jsonrpc && body.error && typeof body.error === 'object') body = { ...body, error: { ...body.error, data: { ...(body.error.data || {}), ...codeFields(isErrorCode(body.error.data?.code) ? body.error.data.code : errorCodeOf(status)) } } }
    }
    if (!securityServed && typeof body === 'string' && /^text\/html/.test(type)) body = withoutSecurityLink(body)
    // Every page of the site gets its icon and its theme script (the landing and the offline page are read as buffers).
    // Not the widget's frame: it is a card on another site's page, its theme is that site's data-theme.
    if (/^text\/html/.test(type) && (typeof body === 'string' || Buffer.isBuffer(body)) && extra['content-security-policy'] !== WIDGET_FRAME_CSP) body = withSiteHead(String(body), res.req.url)
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    // A route whose answer decides about a token (countUse below) keeps that answer's verdict classes for its row.
    if (res.countVerdicts && status < 400 && body && typeof body === 'object' && !Buffer.isBuffer(body)) res.verdicts = verdictsOf(body)
    // A JSON answer is for programs: no search engine lists it, whatever links to it. An error is no-store unless its
    // route says otherwise: a shared cache must not keep a 429 or a 503 for the next caller (security audit, 08.12).
    // How long the server took, by name only (no secret, no detail): on pages and API answers that succeeded, for anyone
    // timing a call. Never on a refusal (402, 429, 4xx) or a failure: how long a refusal took says nothing worth knowing.
    const t0 = res[STARTED]
    const st = t0 != null && status >= 200 && status < 300 && /html|json/.test(type) ? { 'server-timing': `app;dur=${(performance.now() - t0).toFixed(1)}` } : {}
    const headers = { ...SECURITY_HEADERS, ...st, ...(sharedResource(type, extra) ? { 'cross-origin-resource-policy': 'cross-origin' } : {}), 'content-type': type, 'content-length': buf.length, ...(/json/.test(type) ? { 'x-robots-tag': 'noindex' } : {}), ...(status >= 400 ? { 'cache-control': 'no-store' } : {}), ...extra }
    // A route may drop a default header by naming it null: only the widget's frame does, for X-Frame-Options.
    for (const k of Object.keys(headers)) if (headers[k] === null) delete headers[k]
    // A dropped X-POS-On-Behalf-Of (limitGate) is said in a header a browser caller can read too.
    if (res.getHeader?.(OBO_STATUS_HEADER) && headers['access-control-allow-origin']) headers['access-control-expose-headers'] = [headers['access-control-expose-headers'], OBO_STATUS_HEADER].filter(Boolean).join(', ')
    res.writeHead(status, headers)
    res.end(res.req.method === 'HEAD' ? undefined : buf)
  }

  // A chain's issuer list, only while it is fresh: read within REGISTRY_FRESH_S, the rule /verify has always kept. A list
  // the issuer has not answered for longer is no list: every answer built on it (passport, find, list, the page, the
  // board) says it cannot verify, never "listed" or "not listed" from an old copy. Before 24.11 only /verify held this,
  // and a stale copy kept saying ISSUER-LISTED on the other routes for as long as the issuer was unreachable (outside
  // review, 24.11). The copy itself is kept, for /status and for the next read's delisting diff.
  // ONE FRESHNESS RULE for everything: the list's age in whole seconds, at most REGISTRY_FRESH_S, exactly as
  // verifyToken counts it. Two rules disagreed for half a second at the edge, and /verify then fell back to the raw list
  // and answered "listed" for held records (outside review, 25.11).
  const registryFresh = (r) => Boolean(r?.records && r.at != null && Math.max(0, Math.round((now() - r.at) / 1000)) <= REGISTRY_FRESH_S)
  function rawFreshRecords (c) {
    const r = registries.get(c)
    return registryFresh(r) ? r.records : null
  }

  // THE ONE SOURCE OF LISTED RECORDS (docs/list-locks-tz.md v3). A record on the issuer's fresh list counts as listed only
  // when trustOf backs it with the chain: the pinned prefix, and the issuer's factory having created it (confirmed by a
  // second RPC where there is one). Everything that says "listed" (verify, the badge, the passport, find, list, overview,
  // matrix, gaps, the page, MCP, listed_on_other_chain, the sitemap) reads freshRecords, which is this; the raw list stays
  // for list_proof, the /api/list archive, the delisting diff and the counts in /status.
  // When each address was first seen: the archive's, then this process's reads (apps/stocks-listing-hold.mjs). 0 is "in
  // the first list there was to compare with", shown as unknown.
  const firstListedOf = (c) => listingHold.firstSeenMap(c, CHAINS[c].issuer)
  const sinceOf = (fl, a) => (fl.get(a) > 0 ? new Date(fl.get(a)).toISOString() : null)
  const trustCache = new Map() // chain -> { key, v }
  /** One index by address per list read: listedRecords returns the same `trusted` array until the list or its hold moves. */
  const recordIndex = new WeakMap()
  /** @param {string} c @param {string} address */
  function recordByAddress (c, address) {
    const lr = listedRecords(c)
    if (!lr || !Array.isArray(lr.trusted)) return null
    let ix = recordIndex.get(lr.trusted)
    if (!ix) { ix = new Map(lr.trusted.map((x) => [x.address, x])); recordIndex.set(lr.trusted, ix) }
    return ix.get(String(address).toLowerCase()) || null
  }
  function listedRecords (c) {
    const raw = rawFreshRecords(c)
    if (!raw) return null
    // Without the locks (a test about something else) every record is trusted by them; the new-listing hold still applies.
    const m = listLocks ? mirrorOf(c) : null
    // The hold moves with the clock (a window ends) and with its own state (a check, a release): a minute and its version.
    // The precompile's derivation (Base): a new reading may hold a listing or let it go.
    const dv = c === 'base' && b20 ? b20.derivation() : null
    const key = `${dv ? 'dv' + dv.version : 'nodv'}|${registries.get(c).at}|${m ? m.updated_at + '|' + (m.last_ok && m.last_ok.at) + '|' + m.tokens.length + '|' + (m.revoked || []).length : 'none'}|${listingHold.versionOf()}|${Math.floor(now() / 60e3)}`
    const hit = trustCache.get(c)
    if (hit && hit.key === key) return hit.v
    const fl = firstListedOf(c)
    const trusted = [], held = new Map()
    for (const r of raw) {
      let t = listLocks ? trustOf({ chain: c, address: r.address, mirror: m, firstListedAt: fl.get(r.address) ?? null, now: now() }) : { trusted: true }
      // Base: the precompile, read on two RPCs at one current block, says Coinbase's factory did not create it. Never
      // green: held as sources_disagree, the precompile's answer as evidence (b20-derivation.mjs). Unreadable holds nothing.
      if (t.trusted && c === 'base' && b20) { const f = basePrecompileOf(c, r.address, null, true); if (disagrees(f)) t = { trusted: false, reason: DISAGREE_REASON, evidence: { base_precompile: f } } }
      // A record the locks trust may still be held as new (listing-hold.mjs); one they hold keeps their reason.
      const h = t.trusted ? listingHold.holdFor(c, CHAINS[c].issuer, r.address) : null
      if (t.trusted && !h) trusted.push(r)
      else if (h) held.set(r.address, { reason: h.reason, since: h.since, listed_since: h.listed_since, ...(h.hold_until ? { hold_until: h.hold_until } : {}), symbol: r.symbol ?? null, evidence: h.evidence })
      else held.set(r.address, { reason: t.reason, since: sinceOf(fl, r.address), symbol: r.symbol ?? null, evidence: t.evidence })
    }
    const v = { trusted, held, raw }
    trustCache.set(c, { key, v })
    return v
  }
  function freshRecords (c) { const l = listedRecords(c); return l ? l.trusted : null }
  // Why a list cannot be answered from, for the day's 5xx count (apps/server-5xx-reasons.mjs): never read by this
  // process, or read but not lately. With no chain named, any chain's read makes it stale.
  const listUnreadReason = (c) => ((c ? [c] : Object.keys(CHAINS)).some((x) => registries.get(x)?.records) ? 'registry_stale' : 'registry_not_loaded')
  // A held answer's times (listing-hold.mjs): when the address was first listed and, in the window, when it ends.
  const heldTimes = (h) => ({ ...(h && h.listed_since !== undefined ? { listed_since: h.listed_since } : {}), ...(h && h.hold_until ? { hold_until: h.hold_until } : {}) })

  // What a ticker page (/token/<TICKER>) reads, per chain whose issuer list is fresh: the listed records, the held ones,
  // the co-issuers' fresh lists and the readings window. All of it in memory; nothing is fetched for a page.
  function tokenChains () {
    const chains = {}, missing = [], staleCo = [], readAt = []
    for (const c of Object.keys(CHAINS)) {
      const lr = listedRecords(c)
      if (!lr) { missing.push(c); continue }
      // A co-issuer's new listing waits like the chain's own (coLists.answerableOf): the page names it held, never listed.
      const { fresh: co, stale, held: coHeld } = coLists.answerableOf(c)
      // A co-issuer list not read lately (Ondo on Robinhood Chain) is a list not checked, like a chain's own.
      for (const issuer of stale) staleCo.push({ chain: c, issuer })
      chains[c] = { trusted: lr.trusted, held: lr.held, raw: lr.raw, co, coHeld, window: windows[c].get().window }
      readAt.push(registries.get(c).at, ...co.map((l) => l.at))
    }
    return { chains, missing, staleCo, readAt }
  }
  // Every share with an issuer-listed token (listed, or on a co-issuer's fresh list): one /token page each in the sitemap.
  function listedTickers () {
    const out = new Set()
    for (const c of Object.keys(CHAINS)) {
      for (const r of freshRecords(c) || []) { const t = tickerOf(r); if (t && TICKER_RE.test(t)) out.add(t) }
      for (const l of coLists.answerableOf(c).fresh) for (const r of l.records || []) { const t = tickerOf({ ...r, issuer: r.issuer || l.issuer }); if (t && TICKER_RE.test(t)) out.add(t) }
    }
    return [...out]
  }
  /** A share's versions and look-alikes, from what tokenChains() read: what its page and its sitemap date are made of. */
  function tokenFactsOf (T, { chains }, t, impostorsByChain) {
    const versions = versionsOf({ ticker: T, chains, now: t, staleS: OVERVIEW_STALE_S })
    const lookalikes = lookalikesOf({ ticker: T, versions, impostors: impostorsByChain })
    return { versions, lookalikes }
  }
  const publishedByChain = (chains) => Object.fromEntries(Object.keys(chains).map((c) => [c, publishedImpostors(c).items || null]))
  // When a share's listing or verdict last changed (apps/stocks-token-lastmod.mjs): the sitemap's lastmod for its page.
  const tokenClock = createChangeClock({ now })
  function tokenChangedDay (T, facts, t) {
    const delistedAt = []
    for (const [c, m] of delisted) for (const d of m.values()) if (d && tickerOf({ symbol: d.symbol, issuer: CHAINS[c].issuer }) === T) delistedAt.push(d.at)
    const derived = tokenChangedAt({ ...facts, firstSeenOf: listingHold.firstSeenOf, holdMs: listingHold.holdMs, delistedAt, now: t })
    const seen = tokenClock.note(T, tokenFingerprint(facts))
    const at = Math.max(derived ?? 0, seen != null && seen <= t ? seen : 0)
    return at > 0 ? dayOf(at) : null
  }
  // The last sitemap build's dating, for stp-health (/api/status/sitemap): how many ticker pages it left without a
  // lastmod because dating them threw. Counts and the error's class only, never a ticker or an address.
  let sitemapDating = null
  /** Every listed share's page and the day it last changed, for the sitemap. */
  function tokenDates (tickers) {
    const read = tokenChains(), t = now()
    // Each ticker gets its own slice of the lists, so one build costs one pass over them, not one per ticker.
    const slice = sliceByTicker(read.chains, publishedByChain(read.chains), tickerOf)
    // Only the sitemap build feeds the change clock (outside review, 18.12): a ticker page never runs it, and one ticker
    // that cannot be dated gets no lastmod rather than failing the build. One that throws for every ticker would drop
    // every lastmod silently (outside review, 18.12): the build logs a count once, and stp-health alerts past a few.
    const { dates, undated, error } = dateEach(tickers, (T) => { const s = slice(T); return tokenChangedDay(T, tokenFactsOf(T, { chains: s.chains }, t, s.impostors), t) })
    sitemapDating = { at: new Date(t).toISOString(), tickers: tickers.length, undated, error }
    if (undated) log(`[sitemap] ${undated} of ${tickers.length} ticker pages left without a lastmod: dating them threw (${error})`)
    return dates
  }
  // The sitemap, as one file or an index of parts (apps/stocks-seo.mjs sitemapFiles), built at most once per
  // SITEMAP_CACHE_MS: the listed tokens come from the registries in memory, so it follows a listing within that time.
  // Longer than a page's: a build dates every ticker page, and a crawler reads it a few times a day.
  let sitemapCache = null
  // The digest's issues, read from their folder at most once a minute: an issue appears within a minute of its file.
  let digestCache = null
  function digestIssues () {
    if (digestCache && now() - digestCache.at < 60e3) return digestCache.issues
    const { issues } = readIssues(impostorDigestDir, { log })
    digestCache = { at: now(), issues, cards: new Map() }
    return issues
  }
  function sitemapNow () {
    if (sitemapCache && now() - sitemapCache.at < SITEMAP_CACHE_MS) return sitemapCache.files
    const tickers = listedTickers()
    const newestImpostor = Object.keys(CHAINS).flatMap((c) => publishedImpostors(c).items || []).map((i) => String(i.first_seen_at || '')).filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d)).sort().pop()
    const files = sitemapFiles(site, sitemapUrls({ site, docs: docs.keys(), released: releasedIso, today: new Date(now()).toISOString().slice(0, 10), tickers, tokenDates: tokenDates(tickers),
      impostorsAt: newestImpostor ? newestImpostor.slice(0, 10) : null, guides: guideSitemap(), articles: articleSitemapEntries(), digest: digestIssues().map((i) => i.date) }))
    sitemapCache = { at: now(), files }
    return files
  }
  /** A share's verdict for its picture, with the link's signature and the alt text; null when it has no picture. */
  function tokenCardOf ({ ticker, versions, lookalikes, missing, staleCo }) {
    if (!tokenCards.enabled || !TICKER_RE.test(ticker)) return null
    // The name comes from the versions here, never from the caller: the page and the route then sign the same verdict.
    const verdict = tokenVerdict({ ticker, name: shareName(versions), versions, lookalikes, missing, staleCo })
    if (!verdict) return null
    const { sig, at } = tokenCards.stampOf(verdict)
    return { verdict, sig, alt: verdictAlt(verdict, at) }
  }
  /** The inputs of a share's verdict, from memory: the same reading its page is built from. Kept PAGE_CACHE_MS per ticker
   *  (at most CARD_INPUTS_CACHED tickers), so a crawler walking card links costs a lookup, as the pages do. */
  const cardInputs = new Map()
  /** When each ticker's card inputs were last read again for a signature they did not give (CARD_RECHECK_MS). */
  const cardRechecked = new Map()
  const CARD_RECHECK_MS = 5e3
  function tokenCardInputs (T) {
    const hit = cardInputs.get(T)
    if (stillStands(hit)) return hit.input
    const input = tokenCardInputsNow(T)
    cardInputs.delete(T)
    if (cardInputs.size >= CARD_INPUTS_CACHED) cardInputs.delete(cardInputs.keys().next().value)
    cardInputs.set(T, { at: now(), gen: pageInputs(), input })
    return input
  }
  function tokenCardInputsNow (T) {
    const { chains, missing, staleCo } = tokenChains()
    const versions = versionsOf({ ticker: T, chains, now: now(), staleS: OVERVIEW_STALE_S })
    // Every chain, read or not, and each look-alike list only while it is fresh: a list its collector stopped writing
    // is no list, so the picture says "not checked", never "None flagged" (outside audit, 17.12).
    const lookalikes = cardLookalikesOf(T, versions)
    return { ticker: T, versions, lookalikes, missing, staleCo }
  }
  /** The look-alikes a share's picture counts, the page's link and the picture's route alike: every chain, read or not,
   *  each list only while fresh. */
  function cardLookalikesOf (T, versions) {
    return lookalikesOf({ ticker: T, versions, impostors: Object.fromEntries(Object.keys(CHAINS).map((c) => [c, freshImpostorItems(c)])) })
  }
  /** A chain's published look-alikes of the public window, while its list is younger than LOOKALIKES_FRESH_S; null otherwise. */
  function freshImpostorItems (c) {
    const p = publishedImpostors(c)
    const t = p.j ? Date.parse(p.j.generated_at) : NaN
    // A time ahead of ours (a collector with a fast clock) is not fresh either: it could stay "fresh" while the list dies.
    // The public window only (owner, 17.12): the page and its picture count what /impostors shows, never older cases.
    return p.items && Number.isFinite(t) && t <= now() + 60e3 && now() - t <= LOOKALIKES_FRESH_S * 1000 ? publicWindow(p.items, { now: now() }) : null
  }
  /** The page of one share, built from memory; cached like /now, so a crawler walking every ticker costs a lookup. */
  function tokenPageOf (T) {
    const read = tokenChains()
    // The lists not checked are in the page generation (pageInputs: each chain's list freshness and its stale co-issuer
    // lists), so a page built while one was missing never stands for the full one, nor the other way round.
    const key = `/token/${T}`
    return cachedPage(key, () => {
      const { chains, missing, staleCo, readAt } = read
      const t = now()
      const versions = versionsOf({ ticker: T, chains, now: t, staleS: OVERVIEW_STALE_S })
      // One look-alike rule for the page and its picture: every chain, each list only while fresh (outside audit, 17.12),
      // and only the public window (owner, 17.12); any one address is still checked free.
      const lookalikes = cardLookalikesOf(T, versions)
      const faq = tokenFaq({ ticker: T, versions, lookalikes, missing, staleCo })
      const dataAt = dataTime({ versions, listsReadAt: readAt })
      const listed = versions.filter((v) => v.status !== 'held')
      const url = `${site}/token/${encodeURIComponent(T)}`
      const name = shareName(versions)
      const title = titleOf(T, name, listed, missing), description = descriptionOf(T, name, listed, missing, staleCo)
      const assets = { css: `../style.css?v=${version('/style.css')}`, docsCss: `../docs.css?v=${version('/docs.css')}`, beacon: `../beacon.js?v=${version('/beacon.js')}` }
      // What Coinbase has announced for its own token here, beside its version; a held one gets no verdict and no block.
      const shown = versions.map((v) => (v.issuer === CHAINS[v.chain].issuer && v.status !== 'held' ? { ...v, ...corporateActionsField(v.chain, v.address) } : v))
      const html = tokenPage({ ticker: T, versions: shown, lookalikes, faq, dataAt, missing, staleCo, now: t, assets })
      // The share's own picture, by the signature of its verdict: a changed verdict is a new link (apps/stocks-token-card.mjs).
      // Without the picture's assets, or a ticker the cache cannot name, the site's shared picture as before.
      // The look-alikes already in hand: the same rule as the route's (cardLookalikesOf), read once per page build.
      const card = tokenCardOf({ ticker: T, versions, lookalikes, missing, staleCo })
      const image = card ? { image: `${site}/token/${encodeURIComponent(T)}/card.png?v=${card.sig}`, imageAlt: card.alt } : {}
      return withHead(html, { url, description, ...seo, ...image, jsonLd: tokenJsonLd({ site, url, ticker: T, title, description, logo: seo.logo, faq, dateModified: dataAt == null ? null : new Date(dataAt).toISOString() }) })
    })
  }

  // Every chain whose registry has loaded and is fresh, with its readings window. Any other chain is left out and named.
  function loaded () {
    const byChain = {}, missing = []
    for (const c of Object.keys(CHAINS)) {
      const records = freshRecords(c)
      if (records) byChain[c] = { records, window: windows[c].get().window }; else missing.push(c)
    }
    return { byChain, missing }
  }

  /**
   * One token's passport, as the API and the MCP server both answer it: { status, body }. `snap`, when given, is the
   * registry snapshot the caller already decided a verdict against (simulate_buy): a passport is then built from that
   * read or not at all, so a verdict and a reference never come from two different reads.
   */
  async function passportOf (chain, address, hoursArg, snap = null) {
    if (!CHAINS[chain]) return { status: 400, body: { error: `chain must be one of ${Object.keys(CHAINS).join(', ')}` } }
    const reg = registries.get(chain)
    // Every 503 here is tagged with its reason (apps/server-5xx-reasons.mjs) for the day's count; the tag is not in the body.
    // A list read again mid-answer: the snapshot decided against is no longer the current read, counted as stale.
    if (snap && snap !== reg) return tag5xx({ status: 503, body: { error: 'the issuer list was read again while answering; ask again', chain } }, 'registry_stale')
    if (!reg?.records) return tag5xx({ status: 503, body: { error: 'the issuer registry is not loaded yet', detail: reg?.error ?? null } }, 'registry_not_loaded')
    if (!freshRecords(chain)) return tag5xx({ status: 503, body: { error: `the issuer registry has not been read in the last ${REGISTRY_FRESH_S / 60} minutes, so no verdict is given`, registry_age_s: reg.at != null ? Math.round((now() - reg.at) / 1000) : null, detail: reg.error ?? null } }, 'registry_stale')
    if (!ADDRESS.test(String(address || ''))) return { status: 400, body: { error: 'address must be 0x followed by 40 hex characters' } }
    const addr = String(address).toLowerCase()
    const hours = Math.min(PUBLIC_HOURS, windowH, Math.max(1, Number(hoursArg) || PUBLIC_HOURS))
    // A record the chain does not back gets no passport: never in_registry true, never a false "not in registry".
    const lr = listedRecords(chain)
    const held = lr.held.get(addr)
    if (held) return tag5xx({ status: 503, body: { error: heldError(held.reason), reason: held.reason, held: held.reason !== 'factory_check_unavailable', held_since: held.since, ...heldTimes(held), chain, address: addr, issuer_factory: factoryFact(chain, addr), ...precompileField(chain, addr), registry_age_s: Math.round((now() - reg.at) / 1000) } }, heldReason(held.reason))
    const inRegistry = lr.trusted.some((r) => r.address === addr)
    if (!inRegistry && !lr.raw.some((r) => r.address === addr)) { const co = coPassport(chain, addr, hours); if (co) return co }
    const w = windows[chain].get()
    const identity = inRegistry ? {} : nameOf(chain, addr)
    // Built against the raw fresh list: a held record never gets here (503 above), so in_registry is the trusted answer,
    // and a copy of a brand-new listing still resembles it (outside review, 25.11). The held original is not named.
    const p = buildPassport({ address: addr, chainId: CHAINS[chain].chainId, registry: lr.raw, readings: inRegistry && w.window ? readingsOf(w.window.byToken.get(addr), addr) : [], identity, now: now(), windowH: Math.min(hours, windowH),
      // The issuer's B20 rules (Base only): a fact beside the verdict, which they never change.
      transfers: chain === 'base' && inRegistry ? transfersBlock(addr) : null,
      // Chainlink's feeds for the token and Base's sequencer (Base only), from the same reader's last cycle.
      oracles: chain === 'base' && inRegistry && b20 ? { reading: b20.oracles(), mono: b20Mono() } : null })
    // The life of the deepest pool, and the token's pool events of the last 24 hours (evm/core/stocks/pool-life.mjs):
    // a depth fact beside the verdict, which it never changes. simulate_buy reads it from here too.
    if (inRegistry && p.latest && p.latest.liquidity) {
      const life = poolStore.lifeOf(chain, addr, { pool: p.latest.dex_pool })
      // pool_life_error: the last refresh of pool life failed and this is its last good copy (null when it read).
      // pool_lives: every tracked pool of the token with its life (owner, 15.12): check_before_buy judges each stock pool
      // of a route by it, not only the deepest.
      p.latest.liquidity = { ...p.latest.liquidity, deepest_pool_life: life.pool, pool_lives: life.pools, pool_events_24h: life.recent, pool_life_error: life.error ?? null }
    }
    if (p.resembles && p.resembles.registry_address && lr.held.has(p.resembles.registry_address)) p.resembles = { ...p.resembles, registry_address: null }
    // The one publication gate (claimGateOf): no resemblance and no impostor listing for an address another issuer's
    // list may name. A co-issuer list on this chain that is not fresh makes it "cannot tell", never a look-alike
    // (outside audit, 08.12); the stale lists are named, as /verify names them.
    const claim = inRegistry ? CLAIM.ok : claimGateOf(chain)(addr, p.resembles?.kind)
    let coUnread = []
    try { coUnread = inRegistry ? [] : coLists.freshOf(chain).stale.map((i) => `${i}:${chain}`) } catch (_) { coUnread = [`co-issuers:${chain}`] }
    const resembledAs = p.resembles?.kind
    if (claim !== CLAIM.ok) p.resembles = null
    const elsewhere = inRegistry ? sameStockElsewhere(loaded().byChain, chain, addr, now(), hours * 3600) : []
    const listed = inRegistry || claim !== CLAIM.ok ? null : impostors.get(chain)?.byAddress?.get(addr) || null
    const points = inRegistry && w.window ? seriesPoints(w.window.byToken.get(addr)).filter(([t]) => t >= now() - hours * 3600e3) : []
    // Where a reader can look for themselves: the token on GeckoTerminal (CoinGecko's DEX charts; its deepest pool when we
    // know it) and the contract
    // on the chain's public explorer. An impostor gets the same links; the page warns before it opens them.
    const C = CHAINS[chain]
    const links = {
      dex: inRegistry && p.latest && /^0x[0-9a-f]{40}$/.test(String(p.latest.dex_pool)) ? `https://www.geckoterminal.com/${C.gecko}/pools/${p.latest.dex_pool}` : `https://www.geckoterminal.com/${C.gecko}/tokens/${addr}`,
      explorer: C.explorer ? `${C.explorer}/token/${addr}` : null,
    }
    const sources = { ...SOURCES[chain], dex: DEX_SOURCE, recorded_every_s: RECORDER_CADENCE_S,
      pools_counted: { min_liquidity_usd: MIN_POOL_LIQUIDITY_USD, paired_with_addresses: [...(C.referenceAssets || [])], rule: 'a pool prices the token only against the chain\'s dollar stablecoins or wrapped ETH, matched by address; the deepest one is used' } }
    // What "not listed" covers (evm/core/stocks/coverage.mjs): the lists read for this answer, the chain's own and each fresh co-issuer's.
    let freshCo = []
    try { freshCo = inRegistry ? [] : coLists.freshOf(chain).fresh.map((l) => `${l.issuer}:${chain}`) } catch (_) { /* unread lists are named in coUnread */ }
    const imitated = p.resembles && p.resembles.kind !== 'ticker' ? (p.resembles.registry_symbol ?? null) : undefined
    const cov = coverageFields({ chain, registriesChecked: [`${CHAINS[chain].issuer}:${chain}`, ...freshCo], unread: coUnread, stale: Boolean(reg.error), listed: inRegistry, own: inRegistry ? null : ownGuardOf(chain)(addr, resembledAs), imitatesSymbol: p.resembles ? imitated : undefined })
    return { status: 200, body: { ...p, chain, ...cov, links, sources, issuer_factory: factoryFact(chain, addr), ...precompileField(chain, addr), ...(inRegistry ? corporateActionsField(chain, addr) : {}), issuer_like_address: inRegistry ? null : issuerLike(chain, addr, lr.trusted), list_proof: proofOf(chain, reg), same_stock_elsewhere: elsewhere, series_points: points, impostor_listing: listed ? { first_seen_at: listed.first_seen_at } : null, ...(coUnread.length ? { co_registries_unavailable: coUnread } : {}), case: caseSummary(chain, addr), readings_loaded: Boolean(w.window), registry_age_s: Math.round((now() - reg.at) / 1000), ...bindingFor(chain, addr, reg.at) } }
  }

  /**
   * The passport of an address another issuer's own list names on this chain (apps/stocks-co-issuers.mjs), or null. The
   * price recorder follows the primary list only, so it has no readings, no series and no pools: it says so (notes), and
   * every field is the same shape as a primary passport's.
   */
  function coPassport (chain, addr, hours) {
    const hit = coLists.listingOf(chain, addr)
    if (!hit) return null
    // A co-issuer's new listing waits like the chain's own (listing-hold.mjs): no passport says it is listed yet.
    const h = coLists.heldOf(chain, addr)
    if (h) return tag5xx({ status: 503, body: { error: heldError(h.reason), reason: h.reason, held: h.reason !== 'factory_check_unavailable', held_since: h.since, ...heldTimes(h), listed_by: hit.issuer, chain, address: addr, registry_age_s: Math.max(0, Math.round((now() - hit.at) / 1000)) } }, heldReason(h.reason))
    const C = CHAINS[chain]
    const p = buildPassport({ address: addr, chainId: C.chainId, registry: hit.records, readings: [], identity: {}, now: now(), windowH: Math.min(hours, windowH), transfers: null })
    return { status: 200, body: { ...p, chain,
      links: { dex: `https://www.geckoterminal.com/${C.gecko}/tokens/${addr}`, explorer: C.explorer ? `${C.explorer}/token/${addr}` : null },
      // The same shape as a primary passport's sources: the recorder's rules are stated, and notes say it has no readings here.
      sources: { registry: CO_SOURCES[hit.issuer]?.registry ?? SOURCES[chain].registry, reference: CO_SOURCES[hit.issuer]?.reference ?? 'none', dex: DEX_SOURCE, recorded_every_s: RECORDER_CADENCE_S,
        pools_counted: { min_liquidity_usd: MIN_POOL_LIQUIDITY_USD, paired_with_addresses: [...(C.referenceAssets || [])], rule: 'a pool prices the token only against the chain\'s dollar stablecoins or wrapped ETH, matched by address; the deepest one is used' } },
      issuer_factory: factoryNotApplicable(chain, hit.issuer), issuer_like_address: null, ...precompileField(chain, addr, hit.issuer), list_proof: coLists.proofOf(chain, hit.issuer), same_stock_elsewhere: [], series_points: [],
      // registry_age_s: the age of the list that decided this passport, the co-issuer's (hit.at), not the primary list's.
      impostor_listing: null, case: null, readings_loaded: false, registry_age_s: Math.max(0, Math.round((now() - hit.at) / 1000)), ...bindingFor(chain, addr, hit.at, coFreshS) } }
  }

  // /stats "Product, per week": the paying wallets, from USDC's Transfer logs into the payee on Base (apps/stocks-product.mjs).
  // Read only when the page is opened, kept in memory only. Our own wallets are configuration (STP_STATS_OWN_WALLETS in
  // /etc/pos/analytics.env, deployment/STATS.md), with our test wallet (apps/base-rpc.mjs OUR_PAYERS). Only where
  // passes are sold: a server without them builds no node caller and reads no chain (audit, 08.12). A transfer under
  // the pass price is no payment: anyone can send dust to an address.
  const productCache = new Map()
  const payers = x402.enabled
    ? createPayers({ payTo: x402Opts.payTo || process.env.STP_X402_PAY_TO, ownWallets: [...OUR_PAYERS, ...ownWalletsOf(process.env.STP_STATS_OWN_WALLETS)], labels: Object.fromEntries(FIRST_PARTY_PAYERS.map((p) => [p.wallet, p.label])), minUsdc: Number(x402.priceUsd) || 0, now, log,
      call: baseCall || rpcCaller({ url: process.env.STP_RPC_BASE || 'https://mainnet.base.org', fetchImpl }), ...(baseCall ? { pauseMs: 0 } : {}) })
    : null

  /** What the server holds, per chain, with ages: the numbers behind /api/status and /status. */
  /** Paid passes, for stp-health: whether selling is paused, settlements to reconcile by hand, the wallet that pays gas. */
  // "Nothing to reconcile" must never stand for "could not read it" (outside review, 06.12): a record that throws or is
  // not a list is said as unreadable, and every entry is counted, also those past the 50 shown or too malformed to show.
  // Every entry is named by its ref alone: an HMAC of the payer and the authorization's nonce under the ledger's salt, 32
  // hex (outside audit, 12.12, A3; 15.12). Never its transaction: the calldata of a settlement names the payer, ours or
  // the facilitator's. The older ref carried the raw nonce, which one log lookup turned into the payer. An entry with
  // no ref of this shape (an older module, or a raw transaction) is dropped here and still counted. A module whose ledger did not read says so (reconcileUnreadable): its
  // record may be missing what that ledger held, and "nothing to reconcile" must not stand for it either.
  const reconcileOf = (m) => {
    if (typeof m.toReconcile !== 'function') return { list: [], total: 0, unreadable: false }
    let raw, setAside = false
    try { raw = m.toReconcile() } catch (_) { return { list: [], total: 0, unreadable: true } }
    try { setAside = typeof m.reconcileUnreadable === 'function' && m.reconcileUnreadable() !== false } catch (_) { setAside = true }
    if (!Array.isArray(raw)) return { list: [], total: 0, unreadable: true }
    const list = raw.filter((e) => e && REF_RE.test(String(e.ref)) && Number.isFinite(Date.parse(e.at)))
      .slice(-50).map((e) => ({ ref: e.ref, transaction_known: /^0x[0-9a-f]{64}$/.test(String(e.transaction)), why: /^[a-z_]{1,40}$/.test(String(e.why)) ? e.why : 'unknown', at: new Date(Date.parse(e.at)).toISOString() }))
    return { list, total: raw.length, unreadable: setAside }
  }
  function paymentsStatus () {
    if (!x402.enabled) return { enabled: false }
    const t = now(), paused = typeof x402.pausedUntil === 'function' ? x402.pausedUntil() : 0
    return { enabled: true, settlement_wallet: x402.wallet || null, paused_until: paused > t ? new Date(paused).toISOString() : null,
      late_settlements: lateSettlements.filter((e) => t - Date.parse(e.at) < 24 * 3600e3),
      late_settlements_unnamed: lateUnnamed.filter((at) => t - at < 24 * 3600e3).length,
      purchase_unknown: purchaseUnknown.filter((e) => t - Date.parse(e.at) < 24 * 3600e3),
      // Payments whose USDC may have reached the payee with no pass given, kept on disk by the module until the pass is
      // granted after all (outside audit, 06.12). The transaction, a reason code and a time: never the payer. A module
      // older than the record has no toReconcile, and says nothing.
      ...(({ list, total, unreadable }) => ({ to_reconcile: list, to_reconcile_total: total, to_reconcile_unreadable: unreadable }))(reconcileOf(x402)),
      // The record at its bound refuses new sales (outside audit, 15.12). Anything but a plain false is full.
      // Payments the record could not take (its bounds), since the start: each was told to write to us with its ref.
      to_reconcile_refused: (() => { if (typeof x402.reconcileRefused !== 'function') return 0; try { const n = Number(x402.reconcileRefused()); return Number.isSafeInteger(n) && n >= 0 ? n : 0 } catch (_) { return 0 } })(),
      to_reconcile_full: (() => { if (typeof x402.reconcileFull !== 'function') return false; try { return x402.reconcileFull() !== false } catch (_) { return true } })(),
      // Who settles an x402 v2 payment: Coinbase's facilitator ('cdp') or our settlement wallet ('self'), 22.11.
      settles_v2: x402.settlesV2 === 'cdp' ? 'cdp' : 'self',
      // A payment ledger that cannot be written refuses every new sale (outside review, 12.12): said here, so the health
      // check alerts on it rather than a journal line per refused buyer. A module that throws is taken as unwritable; one
      // older than the method says nothing (false), as it predates the rule.
      ledger_unwritable: (() => { if (typeof x402.ledgerWritable !== 'function') return false; try { return x402.ledgerWritable() !== true } catch (_) { return true } })(),
      // No second operator's node confirms an expiry (outside audit, 15.12): no write-off happens, and the health check
      // alerts on it. A module without the method predates the rule and writes off as before (false); one that throws, or
      // answers anything but a plain false, is taken as degraded (outside audit, 15.12), as ledger_unwritable is.
      confirm_degraded: (() => { if (typeof x402.confirmDegraded !== 'function') return false; try { return x402.confirmDegraded() !== false } catch (_) { return true } })() }
  }

  // The list locks on /api/status (docs/list-locks-tz.md): the factory check's state, and the records held back.
  function listLockStatus (c) {
    const m = mirrorOf(c)
    const lr = listedRecords(c)
    const held = lr ? [...lr.held.entries()].map(([address, h]) => ({ address, reason: h.reason, since: h.since })) : []
    // A conflict is the chain contradicting the list (or no factory check at all); waiting for a factory record or for
    // a new listing's window is not one, and the hold's own reasons are counted apart (stp-health alerts on each).
    const conflict = (h) => !WAITING_REASONS.includes(h.reason) && !HOLD_REASONS.includes(h.reason)
    const rank = (h) => (conflict(h) ? 0 : h.reason === 'listing_burst' ? 1 : h.reason === 'chain_unconfirmed' ? 2 : 3)
    return {
      factory_check: { state: !m || !m.last_ok ? 'unavailable' : mirrorCaughtUp(m) ? 'ok' : 'behind', last_ok_at: m?.last_ok?.at ?? null, last_error: m?.last_error ?? null, rpc_sources: m?.sources === 2 ? 2 : 1,
        // The operators behind those sources, by name only, as the mirror recorded them (null before it recorded any).
        operators: Array.isArray(m?.operators) ? [...new Set(m.operators.map(operatorName).filter(Boolean))].slice(0, 4) : null },
      held_count: held.length,
      held_conflicts: held.filter(conflict).length,
      // The new-listing hold (evm/core/stocks/listing-hold.mjs): in the window, held for the owner after a burst, and
      // past the window with no two-operator chain confirmation.
      held_new: held.filter((h) => h.reason === 'newly_listed').length,
      held_bursts: held.filter((h) => h.reason === 'listing_burst').length,
      held_unconfirmed: held.filter((h) => h.reason === 'chain_unconfirmed').length,
      listing_hold: listingHold.status(c, CHAINS[c].issuer),
      // The oldest record still awaiting its creation: a stuck mirror or a second RPC that never confirms shows here.
      held_awaiting_since: held.filter((h) => h.reason === 'awaiting_factory_confirmation' && h.since).map((h) => h.since).sort()[0] || null,
      held: held.sort((a, b) => rank(a) - rank(b)).slice(0, 10),
    }
  }

  /** When this site process was built (its start), for the B20 block's uptime_s: stp-health gives a reader with no cycle yet a grace after a restart. */
  const siteStartedAt = now()
  const ageOfIso = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? Math.round((now() - t) / 1000) : null }
  /** The B20 reader's last cycle's heads, by operator name only; null before the first cycle that asked any. */
  function headsOf (h) {
    if (!h || !Array.isArray(h.operators) || !Number.isFinite(Date.parse(h.at))) return null
    return { at: h.at, age_s: ageOfIso(h.at), operators: h.operators.slice(0, 4).map((o) => ({ operator: operatorName(o.operator), role: o.role === 'third' ? 'third' : 'pair', ok: o.ok === true })) }
  }
  // The trusted Base tokens by transfer state now (transfersBlock, as each passport says it), at most every 30 s and
  // within one page generation (stillStands): /status rebuilt after a B20 cycle never shows the counts from before it.
  /** @type {{ at: number, gen?: string, v: any }} */
  let b20SplitCache = { at: -Infinity, v: null }
  /**
   * The precompile's derivation over Coinbase's list (b20-derivation.mjs), for /api/status and stp-health: its block,
   * its state, and how many listed records agree, disagree or have no salt pinned. The first one that disagrees is named
   * by address, so the alert can say which. Counts from memory only.
   */
  function derivationSplit () {
    const raw = rawFreshRecords('base') || []
    const out = { agree: 0, sources_disagree: 0, salt_unknown: 0, unavailable: 0, first_disagree: null }
    let at = null
    for (const r of raw) {
      const f = basePrecompileOf('base', r.address, null, true)
      if (!f) continue
      at = at || f
      if (f.state === 'agree') out.agree++
      else if (disagrees(f)) { out.sources_disagree++; out.first_disagree = out.first_disagree || r.address }
      else if (f.state === 'salt_unknown') out.salt_unknown++
      else out.unavailable++
    }
    const d = b20 ? b20.derivation() : null
    // dark_cycles: cycles in a row that checked nothing for some listed token (b20-reader.mjs derive_dark); a standing
    // contradiction is not lifted by them, but a new one is not seen either, so stp-health tells a long run of them.
    return { block: d?.block ?? null, read_at: Number.isFinite(d?.read_at) ? new Date(d.read_at).toISOString() : null, state: !d ? 'not_read_yet' : d.source_state || d.error || (out.unavailable ? 'partial' : 'ok'), dark_cycles: b20 ? b20.counters.derive_dark ?? 0 : 0, ...out }
  }
  function b20Split () {
    if (stillStands(b20SplitCache)) return b20SplitCache.v
    let v = null
    const trusted = b20 ? freshRecords('base') : null
    if (trusted) {
      v = { open: 0, restricted: 0, paused: 0, unknown: 0 }
      for (const r of trusted) { const st = transfersBlock(r.address)?.state; v[Object.hasOwn(v, st) ? st : 'unknown']++ }
    }
    b20SplitCache = { at: now(), gen: pageInputs(), v }
    return v
  }
  /** The open flags /denylist.json counts as listed (its sources.<chain>.listed): the published kinds only. */
  const listedCountOf = (items) => items.filter((i) => PUBLISHED_KINDS.includes(i?.kind)).length
  /**
   * A chain's look-alike feed as published now: its count and age, or why it is not given. in_window: this chain's
   * entries in the free /denylist.json now (the same window and the same predicate as the file), never the whole list.
   */
  function lookalikeFeedOf (c) {
    const p = publishedImpostors(c)
    if (!p.items) return { published: false, items: null, generated_at: null, age_s: null, reason: p.error || 'not published' }
    const t = Date.parse(p.j.generated_at || '')
    return { published: true, items: p.items.length, listed: listedCountOf(p.items), in_window: publicWindow(p.items, { now: now() }).filter(isDenylistEntry).length, generated_at: Number.isFinite(t) ? new Date(t).toISOString() : null, age_s: Number.isFinite(t) ? Math.round((now() - t) / 1000) : null, reason: null }
  }
  /**
   * The newest daily anchor that has a Base mirror transaction, for /status: its day, the Base transaction and its state,
   * and the Bitcoin state of the same day's proofs, as /anchors/ and verify_anchor read them off the disk. Null with
   * why when there is none.
   */
  function anchorStatus () {
    const dir = process.env.STP_ANCHOR_DIR || null
    if (!dir) return { error: 'no anchor directory on this server' }
    const days = anchorDays(dir)
    if (!days.length) return { error: 'no anchor written yet' }
    for (const d of days.slice(0, 4)) {
      const a = anchorFor(dir, d)
      const m = a && (a.mirrors || []).find((x) => x && x.chain === 'base' && /^0x[0-9a-f]{64}$/.test(String(x.tx)))
      if (!m) continue
      const states = a.proofs.map((p) => p.state)
      const bitcoin = states.includes('bitcoin') ? 'confirmed' : states.includes('bitcoin-claimed') ? 'claimed' : states.includes('pending') ? 'pending' : 'unreadable'
      const block = a.proofs.find((p) => p.state === 'bitcoin')?.bitcoin_block ?? null
      return { day: a.day, newest_day: days[0], base_tx: m.tx, base_status: String(m.status || 'unknown').slice(0, 40), bitcoin, bitcoin_block: Number.isInteger(block) ? block : null }
    }
    return { error: `no Base transaction in the last ${Math.min(days.length, 4)} anchors`, newest_day: days[0] }
  }

  // readings_priced, memoized: /api/status is uncached and polled, and get_data_freshness reads it too. overview() runs
  // at most once per chain per minute, or again when the fresh list (its array, which listedRecords keeps per minute)
  // or the readings window (a reload) changes (review of #767).
  const pricedMemo = new Map()
  let pricedComputes = 0
  /** overview()'s priced count for one chain, as /api/overview answers it now; null when the chain is not in it. */
  function pricedNow (c, window) {
    const records = freshRecords(c)
    if (!records || !window) return null
    const t = now(), minute = Math.floor(t / 60e3)
    const hit = pricedMemo.get(c)
    if (hit && hit.records === records && hit.window === window && hit.loadedAt === window.loaded_at && hit.minute === minute) return hit.v
    pricedComputes++
    const v = overview({ [c]: { records, window } }, { now: t, staleS: OVERVIEW_STALE_S, limit: 0 })[c].priced
    pricedMemo.set(c, { records, window, loadedAt: window.loaded_at, minute, v })
    return v
  }

  function statusNumbers () {
    return Object.fromEntries(Object.keys(CHAINS).map((c) => {
      const r = registries.get(c); const w = windows[c].get(); const imp = impostors.get(c)
      // readings_age_s is when the server last read the files; newest_reading_age_s is when the recorder last wrote one.
      let newest = null
      if (w.window) for (const e of w.window.byToken.values()) if (e.latestAt > (newest ?? -Infinity)) newest = e.latestAt
      const impAt = imp && imp.generated_at ? Date.parse(imp.generated_at) : NaN
      // How many listed tokens the issuer has minted: the recorder reads only those, so it explains a readings count
      // below the registry's (outside review, 21.11: 90 of 415 read as 22% coverage). Null when the issuer reports no
      // supply (Robinhood), never a guess.
      const minted = r?.records ? r.records.map(mintedOf) : null
      const registryMinted = minted && minted.every((m) => m != null) ? minted.filter(Boolean).length : null
      return [c, { registry_records: r?.records?.length ?? null, registry_minted: registryMinted, registry_age_s: r?.at ? Math.round((now() - r.at) / 1000) : null, registry_error: r?.error ?? null,
        // readings_priced: overview()'s own priced count over the same fresh list and window as /api/overview and /now,
        // never a second formula: the tokens with a usable gap now. null while the list is not fresh or nothing is read.
        readings_tokens: w.window ? w.window.byToken.size : null, readings_priced: pricedNow(c, w.window), readings_age_s: w.window ? Math.round((now() - w.window.loaded_at) / 1000) : null, readings_error: w.error ? internal(`readings ${c}`, w.error, 'the readings could not be read') : null,
        newest_reading_at: newest == null ? null : new Date(newest).toISOString(), newest_reading_age_s: newest == null ? null : Math.round((now() - newest) / 1000),
        impostors_listed: imp && imp.items ? imp.items.length : null, impostors_age_s: Number.isFinite(impAt) ? Math.round((now() - impAt) / 1000) : null,
        // The look-alikes' decimals filler (scripts/stocks/impostor-decimals.mjs), for stp-health: how long since a run
        // reached the chain, whether its last run failed (the node's own text is logged, never published), and what the
        // impostor list lacks by the page's own predicate (decimalsGap): waiting to be read, and given up on.
        impostor_decimals: (({ ok_at: okAt, error } = {}) => ({ ok_age_s: Number.isFinite(Date.parse(okAt || '')) ? Math.round((now() - Date.parse(okAt)) / 1000) : null,
          error: error ? internal(`impostor decimals ${c}`, error, 'the last run could not read the chain') : null, ...(chainGap(c) || { waiting: null, given_up: null }) }))(impostorDecimalsBook.get(c)),
        // Another issuer's list on this chain (Ondo on Robinhood, Dinari on Base): while one is not fresh the denylist is 503 and no
        // address off the primary list is called a look-alike, so stp-health alerts on it (post-deploy audit, 08.12).
        co_lists: coLists.status().filter((s) => s.chain === c).map((s) => ({ issuer: s.issuer, registry_age_s: s.registry_age_s, fresh: s.fresh, last_read_failed: s.last_read_failed, from_disk: s.from_disk, uptime_s: s.uptime_s,
          count: s.count, read_at: s.read_at, confirmed_by: s.confirmed_by, last_error: s.last_error, last_error_at: s.last_error_at,
          length_checked_at: s.length_checked_at, length_checked_block: s.length_checked_block, length_checked_age_s: s.length_checked_age_s, length_changed: s.length_changed })),
        // This chain's look-alike list as it leaves the process now (publishedImpostors): /api/impostors and its share of
        // /denylist.json, which is given only while every chain's is published. A refusal says why, never a count.
        lookalike_feed: lookalikeFeedOf(c),
        // Who bought the fake: how long since its collector last moved a cursor on, or had nothing left to read
        // (scripts/stocks/impostor-buyers.mjs last_ok_at), for health-check's no-progress alarm (overnight audit, 09.12).
        // The size of its private ledger of purchases, a number only: health-check alerts past a size (owner, 09.12: kept, never cut).
        impostor_buyers_ledger_bytes: buyerStats.get(c)?.ledger_bytes ?? null,
        impostor_buyers_age_s: (() => { const t = Date.parse(buyerStats.get(c)?.as_of || ''); return Number.isFinite(t) ? Math.round((now() - t) / 1000) : null })(),
        ...listLockStatus(c),
        // The code reader behind code_fingerprint (apps/code-reader.mjs): its last reading and today's calls (UTC), the
        // host's keyed node by method apart from the free nodes, for stp-health's daily budget alert. null while it is off.
        // The wallet scan on this chain (apps/stocks-wallet-scan.mjs): what one scan costs against the scans' budget and
        // the tokens whose balanceOf did not answer lately, by address (public contracts, never a wallet), for stp-health.
        wallet_scan: { ...walletScan.chainStatus(c), budget_per_min: scanBudget.cap, client_share: scanBudget.clientCap, paid_reserve: scanBudget.reserve },
        code_reader: codeOn ? (() => { const cs = codeReader.chainStatus(c); const t = Date.parse(cs.read_at || ''); return { ...cs, read_age_s: Number.isFinite(t) ? Math.max(0, Math.round((now() - t) / 1000)) : null } })() : null,
        // Pool life (apps/stocks-pools.mjs): when the recorder last wrote it, for /status and get_data_freshness.
        pool_life: poolStore.status(c),
        // The B20 baselines this process holds and the changes it saw lately, each with its block and time
        // (docs/b20-transfers-tz.md §5), for scripts/stocks/health-check.mjs, which keeps its own copy and alerts on each
        // change not told: per token the bound ids, the pause and each answer by account name and scope. The probe wallet
        // is named, never given by its address; no caller's wallet is in them.
        // Coinbase's list of announced dividends and splits (evm/core/stocks/corporate-actions.mjs): its age and counts.
        ...(c === 'base' && corporateActions.enabled ? { corporate_actions: corporateActions.status() } : {}),
        ...(c === 'base' ? { b20: b20 ? { reader: 'on', durable: b20.durable, cycles: b20.counters.cycles, failed_cycles: b20.counters.failed, third_stood_in: b20.counters.third_stood_in ?? 0, third_streak: b20.counters.third_streak ?? 0, last_ok_at: b20.counters.last_ok_at, last_error: b20.counters.last_error, last_event: b20.events(0, 0).last, tokens_count: Object.keys(b20.snapshots() || {}).length,
          // For /status: the operators whose head the last cycle asked, by name, and the trusted tokens by state now.
          last_ok_age_s: ageOfIso(b20.counters.last_ok_at),
          // uptime_s: seconds since the site started, so stp-health does not call a reader blind before its first cycle (23.12).
          uptime_s: Math.max(0, Math.round((now() - siteStartedAt) / 1000)), heads: headsOf(b20.counters.heads), transfers: b20Split(), derivation: derivationSplit() } : { reader: 'off', durable: false, cycles: 0, failed_cycles: 0, third_stood_in: 0, third_streak: 0, last_ok_at: null, last_error: null, last_event: 0, tokens_count: 0 } } : {}) }]
    }))
  }

  /** An address's archived case, short: what verify and the passport carry. The events are at /api/history/cases. */
  function caseSummary (chain, addr) {
    const c = history.caseOf(chain, addr)
    if (!c) return null
    const { events, ...rest } = c
    return { ...rest, events: events.length }
  }

  // The issuer's factory on chain (scripts/stocks/issuer-mirror.mjs): did the issuer's own factory create this contract?
  // A second source beside the issuer's list, with the log as evidence. Read from <root>/stock-peg/mirror.json at most
  // once a minute. Unknown (null) while the mirror has not caught up with the chain, or has not been built.
  const mirrorCache = new Map()
  function mirrorOf (chain) {
    const hit = mirrorCache.get(chain)
    if (hit && now() - hit.at < 60e3) return hit.m
    let m = null
    // The same validator the scanner uses (scripts/stocks/issuer-mirror.mjs validMirror): schema, pins, block numbers,
    // times. A file it rejects is no mirror here either (outside review, 25.11).
    try { m = validMirror(JSON.parse(fs.readFileSync(path.join(roots[chain], 'stock-peg', 'mirror.json'), 'utf8')), chain, now()) } catch (_) { m = null }
    const byAddress = m ? new Map((m.tokens || []).map((t) => [t.address, t])) : null
    const v = m ? { ...m, byAddress } : null
    mirrorCache.set(chain, { at: now(), m: v })
    return v
  }
  function factoryFact (chain, address) {
    const m = mirrorOf(chain)
    // Only a mirror that reached its last finalized target says anything, and only up to that block.
    if (!mirrorCaughtUp(m)) return null
    const t = m.byAddress.get(String(address).toLowerCase()) || null
    const base = { source: 'the issuer\'s token factory on chain, a second source beside the issuer\'s list (not the list itself)', factory: m.factory, checked_to_block: m.last_ok.target_block, finalized: true, as_of: m.last_ok.at, rpc_sources: m.sources === 2 ? 2 : 1,
      // One RPC (Robinhood Chain: no second operator is configured for the factory logs; scripts/stocks/issuer-mirror.mjs MIRRORS): said as a known
      // limit on every answer, never left for a reader to infer (sourceless-checks audit, 15.12).
      ...(m.sources === 2 ? {} : { known_limit: 'one RPC operator: no second operator confirms these factory events on this chain' }) }
    if (t) return { created: true, ...base, block: t.block, block_hash: t.block_hash, tx: t.tx, log_index: t.log_index, checked_at: t.checked_at || null, second_rpc_at: t.second_at || null }
    // Recorded once, then no longer on the chain (issuer-mirror.mjs revalidateMirror): said, with when and why.
    const gone = (m.revoked || []).find((r) => r.address === String(address).toLowerCase())
    return gone ? { created: false, ...base, revoked: { at: gone.revoked_at, why: gone.why, tx: gone.tx } } : { created: false, ...base }
  }

  /**
   * The factory fact for a token another issuer's list names (apps/stocks-co-issuers.mjs): the factory this site mirrors
   * is the chain's own issuer's (Coinbase's, Robinhood's), which never makes another issuer's tokens, so its "not
   * created" says nothing here. Not applicable, said so, never `created: false` on a listed token (owner, 15.12).
   */
  const factoryNotApplicable = (chain, listedBy) => ({ applies: false, reason: 'listed_by_other_issuer', factory_of: CHAINS[chain].issuer, listed_by: listedBy,
    source: `${VERIFY_ISSUER_LABEL[CHAINS[chain].issuer] || CHAINS[chain].issuer}'s token factory, which makes only its own tokens: it says nothing about a token on ${VERIFY_ISSUER_LABEL[listedBy] || listedBy}'s list` })

  /** { base_precompile } on a Base answer, nothing elsewhere: spread into a body so a Robinhood answer keeps its shape. */
  const precompileField = (chain, addr, listedBy = null) => (chain === 'base' ? { base_precompile: basePrecompileOf(chain, addr, listedBy && listedBy !== CHAINS[chain].issuer ? listedBy : null) } : {})

  /** { corporate_actions } for a token on Coinbase's own list on Base, nothing for any other: only Coinbase publishes them. */
  const corporateActionsField = (chain, addr) => { const b = chain === 'base' ? corporateActions.blockOf(addr) : null; return b ? { corporate_actions: b } : {} }

  /**
   * The guard of the issuer's own tokens on a chain (scripts/stocks/issuers-own.mjs), from memory: every look-alike claim
   * asks it. `kind` and `seenAt`: what the claim rests on; where the caller has none, the flag's, else the open case's.
   */
  function ownGuardOf (chain) {
    const m = mirrorOf(chain), { ownRecorded, open } = history.raw(chain)
    const flags = impostors.get(chain)?.byAddress
    // Without the locks (a test about something else) nothing is in doubt.
    const guard = ownGuard({ chain, mirror: m, made: (a) => Boolean(m?.byAddress.has(a)), recorded: (a) => ownRecorded?.get(a), doubts: listLocks })
    return (address, kind = null, seenAt = null) => {
      const a = String(address || '').toLowerCase(), known = flags?.get(a) || open.get(a)
      return guard(a, kind ?? known?.kind, seenAt ?? sightingOf(known))
    }
  }

  /** The one-bit answer for an address (evm/core/stocks/verify.mjs), from memory only. */
  // `reg`: the registry snapshot to decide against; the caller passes the same one to proofOf, so a verdict and its
  // list_proof can never come from two different reads.
  // Records on the issuer's list that match a search but are held (docs/list-locks-tz.md): named, with no verdict, so a
  // search for a brand-new listing does not read as "no such token" (outside review, 25.11). Empty when none.
  /**
   * The held records of a chain a search finds, the chain's own and a co-issuer's new listings (coLists.answerableOf):
   * [{ chain, symbol, address, reason, match_quality, listed_by? }].
   */
  function heldFound (c, q, coHeld) {
    const out = []
    const lr = listedRecords(c)
    if (lr && lr.held.size) {
      // find_stock_token and /api/find: the held records searched on their own, so a held company found by name or
      // prefix is named beside an exact trusted match. simulate_buy resolves with heldForSimulate below.
      const recs = lr.raw.filter((r) => lr.held.has(r.address))
      for (const m of findAcross({ [c]: { records: recs } }, q).matches) out.push({ chain: c, symbol: m.symbol, address: m.address, reason: lr.held.get(m.address).reason, match_quality: m.match_quality })
    }
    let held = coHeld
    if (held === undefined) { try { held = coLists.answerableOf(c).held } catch (_) { held = null } }
    if (held && held.size) {
      const recs = [...held.values()].map((h) => ({ ...h.record, issuer: h.record.issuer || h.issuer }))
      for (const m of findAcross({ [c]: { records: recs } }, q).matches) { const h = held.get(m.address); if (h) out.push({ chain: c, symbol: m.symbol, address: m.address, reason: h.reason, match_quality: m.match_quality, listed_by: h.issuer }) }
    }
    return out
  }
  function heldMatches (chains, q) {
    const held = chains.flatMap((c) => heldFound(c, q))
    return held.length ? { held, held_note: 'On an issuer\'s list, but new and waiting out the hold, or not backed by the chain yet, or contradicted by it: no verdict is given for these addresses.' } : {}
  }

  // The original a look-alike copies, named only while it is a listed record now (docs/list-locks-tz.md, v3 item 7):
  // a held original is never handed out as the thing to buy instead.
  function originalOf (chain, address) {
    const a = String(address || '').toLowerCase()
    if (!a) return { listed_address: null }
    const lr = listedRecords(chain)
    if (lr && lr.trusted.some((r) => r.address === a)) return { listed_address: a }
    return { listed_address: null, listed_address_held: lr?.held.get(a)?.reason || 'not_listed_now' }
  }

  /** An address outside the list that starts like the listed ones (evm/core/stocks/verify.mjs issuerPrefixOf), as the passport says it. */
  function issuerLike (chain, addr, records) {
    const prefix = issuerPrefixOf(records, chain)
    if (!prefix || !addr.startsWith(prefix)) return null
    const who = VERIFY_ISSUER_LABEL[CHAINS[chain]?.issuer] || 'the issuer'
    return { prefix, note: `This address starts like the addresses on ${who}'s list, but this contract is not on it: it is not ${who}'s stock token. The start of an address proves nothing.` }
  }

  /** When the issuer's reference of a listed token last moved, from its list as served: the per-token clock of Spec C. */
  function referenceAtOf (chain, address) {
    const a = String(address || '').toLowerCase()
    const rec = (freshRecords(chain) || []).find((x) => String(x.address).toLowerCase() === a)
    return rec && rec.reference && rec.reference.updated_at ? rec.reference.updated_at : null
  }

  function verifyOf (chain, address, reg = registries.get(chain)) {
    const addr = String(address || '').toLowerCase()
    const imp = impostors.get(chain)
    const flag = imp?.byAddress?.get(addr) || null
    const own = ownGuardOf(chain)(addr)
    const r = verifyToken({
      // `reg` is the snapshot the caller decides against (a batch passes one for all its addresses); its records are
      // narrowed to the trusted ones, and a held address gets no verdict.
      // With the locks on, a list that is not fresh (listedRecords null) is no list: never the raw records.
      chain, issuer: CHAINS[chain].issuer, address: addr, records: !reg?.records ? null : reg === registries.get(chain) ? (listedRecords(chain)?.trusted ?? null) : (listLocks ? null : reg.records), registryAt: reg?.at ?? null, now: now(),
      held: reg === registries.get(chain) ? listedRecords(chain)?.held.get(addr) || null : null,
      impostor: own ? null : flag, delisted: delisted.get(chain).get(addr) || null,
      otherChains: Object.keys(CHAINS).filter((c) => c !== chain).map((c) => ({ chain: c, records: freshRecords(c) || [], held: listedRecords(c)?.held || null })),
    })
    // No verdict: tagged with why (the list not loaded, not fresh, or the record held) for the day's 5xx count.
    if (r.status === 'unavailable') tag5xx(r, verifyRefusalReason(r.body, Boolean(reg?.records)))
    // The factory fact rides along both when the list answered and when it could not: then it is the only fact, labelled.
    if (r.status === 'ok' || r.status === 'unavailable') { r.body.issuer_factory = factoryFact(chain, addr); Object.assign(r.body, precompileField(chain, addr)) }
    if (r.status === 'ok') {
      // Another issuer's own list on this chain may name the address (apps/stocks-co-issuers.mjs): listed, by that issuer.
      r.body = coLists.widenVerify(chain, r.body)
      // A list that gives no name of its own (Dinari's: read from each token's contract): the name is labelled as data.
      if (r.body.listed && LABELS_FROM_CONTRACT.has(r.body.issuer)) r.body.untrusted_text = CONTRACT_TEXT_NOTE
      if (r.body.listed && r.body.issuer && r.body.issuer !== CHAINS[chain].issuer) r.body.issuer_factory = factoryNotApplicable(chain, r.body.issuer)
      if (r.body.listed && r.body.issuer && r.body.issuer !== CHAINS[chain].issuer) Object.assign(r.body, precompileField(chain, addr, r.body.issuer))
      // ...unless that listing is new (listing-hold.mjs): then no verdict, as for the chain's own issuer.
      const coHeld = r.body.listed && r.body.issuer !== CHAINS[chain].issuer ? coLists.heldOf(chain, addr) : null
      if (coHeld) {
        const b = r.body
        return tag5xx({ status: 'unavailable', body: { error: heldError(coHeld.reason), reason: coHeld.reason, held: coHeld.reason !== 'factory_check_unavailable', held_since: coHeld.since ?? null, ...heldTimes(coHeld), listed_by: b.issuer, registries_checked: b.registries_checked, chain, address: b.address, registry_age_s: b.registry_age_s, checked_at: b.checked_at, issuer_factory: b.issuer_factory ?? null, ...precompileField(chain, b.address, b.issuer) } }, heldReason(coHeld.reason))
      }
      // The link is bound to the address that was checked, listed or not: a ticker link resolves by name and can open another token.
      r.body.passport = `${publicOrigin}${publicPath}/?chain=${chain}&address=${r.body.address}`
      // The readable page by ticker stays for people, as a separate field, only where the name is this issuer's own.
      if (r.body.listed && r.body.issuer === CHAINS[chain].issuer && r.body.symbol) r.body.page_by_ticker = `${publicOrigin}${publicPath}/?${chain}=${encodeURIComponent(r.body.symbol)}`
      if (!r.body.listed && !r.body.impostor && imp?.truncated) r.body.impostor_list_truncated = true
      r.body.case = caseSummary(chain, r.body.address)
      // What "not listed" covers (evm/core/stocks/coverage.mjs), from the lists this very answer read. Stale is the
      // list's that decided: a co-issuer's when it listed the address (its list_proof), else this chain's issuer's, so a
      // co-issuer list whose last read failed never gives issuer_listed on a healthy primary (outside review of #696).
      const coDecided = r.body.listed && r.body.issuer && r.body.issuer !== CHAINS[chain].issuer
      Object.assign(r.body, coverageFields({ chain, registriesChecked: r.body.registries_checked, unread: r.body.co_registries_unavailable || [], stale: coDecided ? r.body.list_proof?.stale !== false : proofOf(chain, reg).stale === true, listed: r.body.listed, own, imitatesSymbol: r.body.impostor ? r.body.impostor.imitates_symbol ?? null : undefined }))
      // How long this answer holds and the code it was about. The list that decided: a co-issuer's when it listed the
      // address (its list_proof's read_at), else this chain's issuer's.
      const coAt = r.body.listed && r.body.issuer !== CHAINS[chain].issuer ? Date.parse(r.body.list_proof?.read_at) : NaN
      Object.assign(r.body, Number.isFinite(coAt) ? bindingFor(chain, r.body.address, coAt, coFreshS) : bindingFor(chain, r.body.address, reg?.at ?? null))
      // Spec C: the session in words, as every answer that leads to a price carries it.
      // Its own reference time (#489 audit: frozen is per token), from the issuer's list as served; none known, none frozen.
      r.body.market = marketBlock(now(), { referenceUpdatedAt: r.body.listed ? referenceAtOf(chain, r.body.address) : null })
      // The decision as a code (evm/core/stocks/answer-codes.mjs): only a definite verdict is not_listed or imitates, and
      // a listed one is issuer_listed only on a list read fresh in the regular session, read from the market block just
      // set. No listed answer is buy_ok: issuer_listed asks for check_before_buy (24.12); only buy_allowed is buy_ok.
      Object.assign(r.body, codeFields(decisionCodeOf(r.body, r.body.listed === true)))
    }
    return r
  }

  // The verify answer and its proof on every chain that verifies. ⚠ verifyOf itself never answers for a chain served for
  // verify alone: simulate_buy, check_before_buy and the signer read verifyOf, and must not find a listed token there.
  const verifyAny = (chain, address, reg) => (verifyOnly && verifyOnly.has(chain) ? verifyOnly.verifyOf(chain, address) : verifyOf(chain, address, reg))
  const proofAny = (chain, reg) => (verifyOnly && verifyOnly.has(chain) ? verifyOnly.proofOf(chain) : proofOf(chain, reg))
  /**
   * What a chain served for verify alone answers before its request is metered or a payment taken
   * (apps/stocks-verify-only.mjs), `vo`: a signed verdict or a receipt is never given there (400), nor an answer for a
   * listed address whose letter case was changed (400), and an address with no answer now is a 503.
   * With no refusal, `ahead` is the answers it worked out, for the route to send: worked out once, whoever asks and however
   * long a payment settles. Both null on any other chain: go on.
   */
  function verifyOnlyLook (chain, addresses, params) {
    if (!verifyOnly || !verifyOnly.has(chain)) return { vo: null, ahead: null }
    const refused = verifyOnlyForm(chain, addresses, params)
    if (refused) return { vo: refused, ahead: null }
    const { missing: r, answers } = verifyOnly.answersOf(chain, addresses)
    if (r) return { vo: { status: 503, body: r.body, headers: { 'cache-control': 'no-store', 'retry-after': '60' }, from: r }, ahead: null }
    return { vo: null, ahead: answers }
  }
  /** Its refusals of what is asked, whatever the lists hold: verifyOnlyLook's 400s, or null. */
  function verifyOnlyForm (chain, addresses, params) {
    if (params.get('receipt') === '1' || params.has('nonce') || (params.has('signed') && params.get('signed') !== '0')) return { status: 400, body: { error: `receipt and signed are not available on ${chain}` }, headers: {} }
    const changed = verifyOnly.caseChangedOf(chain, addresses)
    if (changed >= 0) return { status: 400, body: bodyWithFix('verify_stock_tokens', 400, { ...LETTER_CASE_CHANGED, ...(params.has('addresses') ? { error: `addresses[${changed}]: ${LETTER_CASE_CHANGED.error}` } : {}) }), headers: {} }
    return null
  }

  // A look-alike list never publishes a token another issuer's own list names on that chain (an Ondo "TSLAon" beside
  // Robinhood's TSLA reads as a copy to the collector, which knows one issuer per chain).
  // THE ONE WAY a look-alike list leaves this process (denylist, /api/impostors, list_recent_impostors, /now, the agent
  // test): impostors.json is rebuilt by its own timer, so it can still name a contract the issuer has listed since. An
  // address on the chain's fresh issuer list (trusted or held: the passport gives either no impostor verdict) is
  // dropped here, at serve time, and so is one another issuer lists. With the issuer list not fresh there is nothing to
  // check against: { error }, never the unchecked list (outside security report, 08.12). The same holds for a co-issuer
  // list on that chain (post-deploy audit, 08.12).
  // How old the issuer lists a chain's look-alike list was checked against are, and whether the latest read of any of
  // them failed (so the check used the last good copy): /denylist.json says both per chain (outside review of #696).
  /** Whether a list a scan's inventory rests on is past its last successful read (apps/stocks-wallet-scan.mjs). */
  function scanListStale (chain) {
    return checkedListsOf(chain).stale === true || proofOf(chain, registries.get(chain)).stale === true
  }

  function checkedListsOf (chain) {
    const reg = registries.get(chain)
    let reads = []
    try { reads = coLists.readsOf(chain) } catch (_) { return { stale: true, ageS: null } }
    const ages = [reg?.at, ...reads.map((r) => r.readAtMs)].filter(Number.isFinite).map((t) => Math.max(0, Math.round((now() - t) / 1000)))
    return { stale: Boolean(reg?.error) || reads.some((r) => r.stale), ageS: ages.length ? Math.max(...ages) : null }
  }

  function publishedImpostors (chain) {
    const j = impostors.get(chain)
    if (!j || !j.items) return { error: `the ${chain} impostor list is ${j?.error || 'not loaded'}` }
    const gate = claimGateOf(chain)
    if (gate.unchecked) return { error: gate.unchecked }
    return { j, items: j.items.filter((i) => gate(i.address) === CLAIM.ok) }
  }

  /**
   * THE ONE PUBLICATION GATE for a look-alike claim about an address (outside audit, 08.12): may we say, now, that this
   * address is not the issuer's token? Every reader that can put such a claim in front of someone asks it: the
   * look-alike lists (publishedImpostors), the case archive's open cases, counts, board and /history rows
   * (apps/stocks-history.mjs), /api/archive/at and get_address_on_date for today, the passport's resemblance and the signal
   * feed. Returns a function address -> CLAIM.ok | CLAIM.listed | CLAIM.unchecked, with `.unchecked` set to the reason
   * when nothing on the chain can be checked:
   *   ok        the chain's issuer list and every co-issuer list on it are fresh, and none of them names the address;
   *   listed    one of them names it (the primary list trusted or held, or a co-issuer's): the issuer's own list wins
   *             over our archive, which records the close on the collector's next pass;
   *   own       the issuer's factory made it, or an issuer's list named it before: never a look-alike;
   *   doubt     named the issuer's way while the factory's record does not settle it: no claim (both ownGuardOf);
   *   unchecked a list it must be checked against is not fresh: no claim either way.
   * The sets are built once per call; a caller holding the function answers many addresses against one read.
   */
  function claimGateOf (chain) {
    try { return claimGateRead(chain) } catch (e) {
      // A read that throws says "cannot tell", never a 500 and never a claim (outside review of the fix, 08.12).
      const g = () => CLAIM.unchecked; g.unchecked = `the ${chain} issuer lists could not be read just now, so no look-alike list is given`; return g
    }
  }
  function claimGateRead (chain) {
    const listed = CHAINS[chain] ? rawFreshRecords(chain) : null
    const coStale = CHAINS[chain] ? coLists.freshOf(chain).stale : []
    const unchecked = !listed ? `the ${chain} issuer list has not been read in the last ${REGISTRY_FRESH_S / 60} minutes, so no look-alike list is given`
      : coStale.length ? `the ${coStale.join(' and ')} list on ${chain} has not been read lately, so no look-alike list is given` : null
    // The decisions log never read well: which flag a maintainer removed is not known, so none is claimed.
    const decUnread = !decisions.has(chain) && decisionsError.get(chain) ? `the denylist decisions log could not be read just now, so no look-alike list is given on ${chain}` : null
    if (unchecked || decUnread) { const g = () => CLAIM.unchecked; g.unchecked = unchecked || decUnread; return g }
    // The raw lists, held records included (a held listing is no look-alike: outside review, 15.12).
    const own = new Set(listed.map((r) => r.address))
    const co = coLists.addressesOf(chain)
    const dec = decisions.get(chain) || null
    const fs0 = flagState.get(chain)
    // A removal applies to the flag it was decided on: one flagged now with other words is published again.
    const removed = (a) => (fs0 ? fs0.removedNow.has(a) || (!fs0.flagged.has(a) && isRemoved(dec, a)) : isRemoved(dec, a))
    const guard = ownGuardOf(chain)
    const byLists = (a) => {
      return own.has(a) || co.has(a) ? CLAIM.listed : removed(a) ? CLAIM.removed : CLAIM.ok
    }
    const g = (address, kind = null, seenAt = null) => {
      const a = String(address || '').toLowerCase(), said = byLists(a)
      if (said !== CLAIM.ok) return said
      const why = guard(a, kind, seenAt)
      return !why ? CLAIM.ok : isIssuersOwn(why) ? CLAIM.own : CLAIM.doubt
    }
    g.unchecked = null
    return g
  }

  // The Impostor Report's rows, per chain, from the published list only (publishedImpostors above), built at most every
  // PAGE_CACHE_MS. `version` names this build for the preview pictures' links, so a repost after the list changed
  // fetches a new picture; `cards` keeps the pictures drawn from it, at most CARD_CACHE_MAX, and goes with it.
  let reportModel = null
  function impostorReport () {
    // Of the page generation now too: a page built under a new generation is never built from an older model.
    if (stillStands(reportModel)) return reportModel
    const chains = {}
    const times = []
    for (const c of Object.keys(CHAINS)) {
      const { j, items, error } = publishedImpostors(c)
      if (error) { chains[c] = { error }; continue }
      const stats = buyerStats.get(c)
      // The table names the public window only; the figures count the whole list from its tally (no address in it); the
      // buyers' totals are over every published look-alike (owner, 17.12: the counts stay, the lists shrink).
      chains[c] = { rows: reportRows({ chain: c, items: publicWindow(items, { now: now() }), records: freshRecords(c) || [], originalOf }), tally: tallyOf(items), bought: boughtTotals(stats, items.map((i) => i.address)) }
      const g = Date.parse(j.generated_at)
      if (Number.isFinite(g)) times.push(g)
    }
    // "As of" is the oldest list shown: no row is newer than the list it came from.
    const generatedAt = times.length ? Math.min(...times) : null
    // The version is of everything a page or picture draws: the rows whole, the report's "this week" figure, which moves
    // with the clock alone, and (since 17.12, when the rows stopped carrying them) the totals: the buyers' and the size of
    // the whole list. Any change is a new version, so the pictures and case pages built are dropped and their links change.
    const week = reportSummary(Object.values(chains).flatMap((c) => c.rows || []), { now: now() }).week
    const version = crypto.createHash('sha256').update(JSON.stringify([week, Object.entries(chains).map(([c, v]) => [c, v.error ? 'x' : [v.rows, v.bought, v.tally.length]])])).digest('hex').slice(0, 10)
    reportModel = { at: now(), gen: pageInputs(), chains, generatedAt, version, cards: reportModel?.version === version ? reportModel.cards : new Map() }
    return reportModel
  }
  /**
   * A look-alike on the published list that is older than the public window: its bare verdict, at any age (owner, 17.12:
   * the fact and the verdict per token stay public, on its own page; buyers and deployer stay off the free lists, history older than 14 days needs a key).
   * The same row the table draws, from the same teaser fields (publicItem), so nothing more is on it than on a new case.
   */
  function olderRowOf (chain, address) {
    for (const c of chain ? [chain] : Object.keys(CHAINS)) {
      const { items, error } = publishedImpostors(c)
      if (error) continue
      const it = (items || []).find((i) => i.address === address)
      if (it && !inPublicWindow(it, now())) return reportRows({ chain: c, items: [publicItem(it)], records: freshRecords(c) || [], originalOf })[0] || null
    }
    return null
  }
  /** The case a link names: a listed look-alike on the chain given, or on any chain when none is. */
  function reportRowOf (m, chain, address) {
    for (const c of chain ? [chain] : Object.keys(CHAINS)) {
      const r = (m.chains[c]?.rows || []).find((x) => x.address === address)
      if (r) return r
    }
    return null
  }
  /**
   * A preview picture: the case's, or the report's. Drawn once per list build and kept; past CARD_CACHE_MAX cases, or
   * past CARD_DRAWS_PER_MIN fresh drawings in a minute, a case link gets the report's picture instead of a new drawing,
   * so a crawler walking every case cannot keep the process drawing.
   */
  const cardDraws = []
  /** The chains of a report by name: those whose list was read, and those whose list was not (the picture names them). */
  const readNames = (m) => { const k = Object.keys(m.chains), name = (c) => CHAIN_LABEL[c] || c; return { read: k.filter((c) => !m.chains[c].error).map(name), unread: k.filter((c) => m.chains[c].error).map(name) } }
  function impostorCard (m, row) {
    const key = row ? `${row.chain}:${row.address}` : 'report'
    if (m.cards.has(key)) return m.cards.get(key)
    const t = now()
    while (cardDraws.length && t - cardDraws[0] > 60e3) cardDraws.shift()
    if (row && (m.cards.size >= CARD_CACHE_MAX || cardDraws.length >= CARD_DRAWS_PER_MIN)) return impostorCard(m, null)
    cardDraws.push(t)
    const host = new URL(site).host + (publicPath || '')
    const png = row ? caseCard({ row, host, now: m.generatedAt || t }) : reportCard({ summary: reportSummary(Object.values(m.chains).flatMap((c) => c.rows || []), { now: t }), host, now: m.generatedAt || t, ...readNames(m) })
    if (png) m.cards.set(key, png)
    return png
  }

  /** The impostor list, newest first, optionally since a time: what an agent polls for new look-alikes. */
  function recentImpostors (chain, since) {
    const { j, items: published, error } = publishedImpostors(chain)
    if (error) throw unavailable(error)
    const from = now() - BULK_WINDOW_DAYS * 86400e3
    const t = Math.max(from, since ? Date.parse(since) : from)
    const items = published.filter((i) => i.first_seen_at && Date.parse(i.first_seen_at) >= t)
      .sort((a, b) => String(b.first_seen_at).localeCompare(String(a.first_seen_at)))
    return { chain, generated_at: j.generated_at, since: since || null, window_days: BULK_WINDOW_DAYS, count: items.length, listed_total: published.length, older: FULL_ARCHIVE, note: j.note, untrusted_text: UNTRUSTED_TEXT_NOTE, items: items.slice(0, BULK_MAX).map((i) => ({ address: i.address, symbol: i.symbol, name: i.name, kind: i.kind, imitates_symbol: i.registry_symbol ?? null, ...originalOf(chain, i.registry_address), first_seen_at: i.first_seen_at })) }
  }

  /** The Base ↔ Robinhood matrix from memory, or null with the chains whose registry has not loaded. */
  function matrixOf () {
    const { byChain, missing } = loaded()
    const absent = MATRIX_VENUES.filter((c) => !byChain[c])
    if (absent.length) return { missing: absent, body: null }
    return { missing: [], body: matrix(byChain, { now: now() }) }
  }

  /**
   * The matrix as the MCP tool answers it: the rows for one share (by ISIN, by ticker, or both, which must agree), or
   * the top rows by |gap| when none is named. `total` is every row that matched; `rows` is what is shown.
   */
  function matrixFor ({ isin, symbol } = {}) {
    const m = matrixOf()
    if (!m.body) throw unavailable(`the ${m.missing.join(' and ')} registry is not loaded yet`)
    const named = isin != null || symbol != null
    let rows = m.body.rows
    let symbolIsins = null
    if (isin != null) rows = rows.filter((r) => r.isin.toLowerCase() === isin.toLowerCase())
    if (symbol != null) { symbolIsins = isinsOfTicker(loaded().byChain, symbol); rows = rows.filter((r) => symbolIsins.includes(r.isin)) }
    const { rows: _all, ...head } = m.body
    return { ...head, query: named ? { isin: isin ?? null, symbol: symbol ?? null, symbol_isins: symbolIsins } : null, total: rows.length, rows: named ? rows : rows.slice(0, MATRIX_MCP_TOP) }
  }

  // When and from where a registry answer comes: the issuer's own list, as the server last read it.
  // The list a verdict was decided against, stamped so anyone can check it again (evm/core/stocks/list-proof.mjs).
  const proofOf = (c, r = registries.get(c)) => listProof(r?.stamp, { readAt: r?.at, stale: Boolean(r?.error), ledgerUrl: `${publicOrigin}${publicPath}/api/history/registry?chain=${c}`, listBase: `${publicOrigin}${publicPath}/api/list` })
  const sourceOf = (c) => { const r = registries.get(c); return { generated_at: new Date(now()).toISOString(), source: `${CHAINS[c].issuer} issuer registry`, registry_age_s: r?.at ? Math.round((now() - r.at) / 1000) : null } }
  /** One address on one day, from the archive (apps/stocks-archive.mjs): /api/archive/at and get_address_on_date. */
  /** A day's anchor as the answers name it (archive-at, the series), or null. */
  const anchorOf = (d) => {
    const dir = process.env.STP_ANCHOR_DIR || null
    const a = dir ? anchorFor(dir, d) : null
    return a ? { day: a.day, sha256: a.sha256, manifest_url: `${publicOrigin}${publicPath}/anchors/${a.manifest}`, mirrors: a.mirrors } : null
  }
  function archiveOn (chain, address, date) {
    const r = archiveAt({ history, anchorOf, claimNow: CHAINS[chain] ? claimGateOf(chain) : null, origin: publicOrigin + publicPath, chains: Object.keys(CHAINS), chain, address, date, now: now() })
    // The archive says what the issuer's list held that day. For an address the chain does not back now, that is no
    // verdict, and the sentence agents are told to quote says so (outside review, 25.11).
    const held = r && r.status === 200 && CHAINS[chain] ? listedRecords(chain)?.held.get(String(address || '').toLowerCase()) : null
    if (held && /^LISTED:/.test(r.body.summary)) {
      r.body.summary = r.body.summary.replace(/^LISTED: /, 'ON THE ISSUER\'S LIST AS SERVED, NO VERDICT: ') + ` No verdict is given for it now (${held.reason}): do not rely on it.`
      r.body.held_now = { reason: held.reason, since: held.since }
    }
    return r
  }
  /**
   * The landing's board of largest gaps (/api/overview) for list_largest_gaps: the same overview() call, with each row's
   * reading age and each chain's sources added, so the answer names its time and where every number comes from.
   */
  function gapsOf (chain) {
    const { byChain, missing } = loaded()
    if (!Object.keys(byChain).length) throw unavailable('no issuer registry is loaded yet; try again in a minute')
    const scope = chain ? (byChain[chain] ? { [chain]: byChain[chain] } : null) : byChain
    if (!scope) throw unavailable(`the ${chain} registry is not loaded yet; try again in a minute`)
    const t = now()
    const chains = Object.fromEntries(Object.entries(overview(scope, { now: t, staleS: OVERVIEW_STALE_S, limit: GAPS_LIMIT })).map(([c, o]) => [c, {
      ...o,
      rows: o.rows.map((x) => ({ ...x, reading_age_s: Math.max(0, Math.round((t - Date.parse(x.observed_at)) / 1000)) })),
      sources: { registry: SOURCES[c].registry, reference: SOURCES[c].reference, dex: DEX_SOURCE, recorded_every_s: RECORDER_CADENCE_S },
    }]))
    return { generated_at: new Date(t).toISOString(), market_now: usEquitySession(t), market: marketBlock(t), stale_after_s: OVERVIEW_STALE_S, ranked_by: 'reference_held false first, then absolute premium', limit_per_chain: GAPS_LIMIT, chains, missing: chain ? [] : missing }
  }
  /**
   * simulate_buy's view of the held records a ticker names: matched against the whole raw list, so one rule decides for
   * trusted and held alike (a literal match on any record wins, and Coinbase's trailing "c" is stripped only when nothing
   * matches as written; `normalized` says it was). Only this resolver uses it; find keeps its own held list.
   */
  function heldForSimulate (c, q) {
    const lr = listedRecords(c)
    if (!lr || !lr.held.size) return []
    const r = findAcross({ [c]: { records: lr.raw } }, q, 1000)
    return r.matches.filter((m) => lr.held.has(m.address)).map((m) => ({ chain: c, symbol: m.symbol, isin: m.isin ?? null, address: m.address, reason: lr.held.get(m.address).reason, match_quality: m.match_quality, normalized: Boolean(r.query_normalized) }))
  }
  // A search's code (evm/core/stocks/answer-codes.mjs searchCodeOf): an exact match, on the issuer's list or on another
  // issuer's fresh list of the chain, decided as a listed answer (a real listing outranks a look-alike, review of #528
  // delta); a look-alike whose symbol is exactly the query imitates, matches by name alone (another issuer's list included)
  // name_match, nothing matched not_listed; each only on a definite verdict. The market block goes in with the coverage:
  // issuer_listed on an exact match only in the regular session (answer-code audit, 14.12), and check_before_buy either way.
  const coExactOf = (cov) => (cov?.co_issuer_matches || []).filter((m) => m.match_quality === 'exact')
  /** What a search's look-alike matches cover: the public window, never every flag (audit of #588). */
  const IMPOSTORS_SEARCHED = Object.freeze({ window_days: PUBLIC_WINDOW_DAYS, complete: false, note: `Look-alikes first seen in the last ${PUBLIC_WINDOW_DAYS} days only. A symbol with no match here is not cleared: ask /api/verify (or check_before_buy) about one address, at any age, or up to 50 at once with addresses=.` })
  const findCode = (found, cov) => codeFields(searchCodeOf(cov || {}, { exact: found.match === 'exact' || coExactOf(cov).length > 0, matches: found.matches.length + (cov?.co_issuer_matches?.length || 0), imitates: (cov?.impostor_matches?.length || 0) > 0 || (cov?.impostor_matches_older || 0) > 0 }))
  /**
   * What a search covers on one chain, by the freshness /verify uses (review of #528, 15.12): the chain's own list only
   * while it is fresh (listedRecords: read within the window, so a list never read in this process or too old is not)
   * and its last read did not fail; the chain's co-issuer lists, searched too when fresh and named unread when not, so a
   * miss on the issuer's list is never a definite "not listed" for a token another issuer lists there; and the
   * look-alikes on our list whose symbol is exactly the query.
   */
  function searchCoverOf (c, found, q) {
    const fresh = Boolean(listedRecords(c)) && !registries.get(c)?.error
    // The co-issuer lists as an answer that says "listed" reads them: a co-issuer's new listing in its hold is no match
    // here (CO-ISSUER HOLD BYPASS, 15.12), it is a held one below.
    let co
    try { co = coLists.answerableOf(c) } catch (_) { co = { fresh: [], stale: ['co-issuers'], held: new Map() } }
    const coMatches = []
    for (const l of co.fresh) for (const m of findAcross({ [c]: { records: l.records || [] } }, q).matches) coMatches.push({ chain: c, issuer: l.issuer, symbol: m.symbol ?? null, isin: m.isin ?? null, address: m.address, match_quality: m.match_quality })
    const qq = String(q || '').trim().toLowerCase()
    // From the published list only (publishedImpostors, as every list of look-alikes that leaves the process): its gate
    // (claimGateOf) drops any address on the issuer's list or a co-issuer's list of the chain, so a real token the
    // collector's ticker kind filed is never named here (review of #528 delta, 15.12, tested in not-listed-wording).
    // The public window only (owner, 17.12): a search is a list, and walking every issuer symbol would hand out the whole
    // one. An address asked about is still answered whatever its age (/verify, check_before_buy).
    // An exact-symbol look-alike first seen before the window still decides the answer (audit of #611): the search
    // says imitates and how many, never their addresses (a symbol walk must not hand out the older list). The address
    // itself is answered at any age by /verify.
    const exactSym = (i) => typeof i?.symbol === 'string' && i.symbol.trim().toLowerCase() === qq && /^0x[0-9a-f]{40}$/i.test(String(i.address))
    const impOlder = qq ? (publishedImpostors(c).items || []).filter((i) => exactSym(i) && !inPublicWindow(i, now())).length : 0
    const impMatches = qq ? publicWindow(publishedImpostors(c).items || [], { now: now() }).filter((i) => typeof i?.symbol === 'string' && i.symbol.trim().toLowerCase() === qq && /^0x[0-9a-f]{40}$/i.test(String(i.address))).map((i) => ({ chain: c, address: i.address, imitates_symbol: i.registry_symbol || i.ticker || null })) : []
    // Listed here: an exact match ON THIS CHAIN, on its issuer's list or on a co-issuer list read fresh. Another issuer's
    // list unread gates misses only, never such a hit: /verify calls that token listed (review of #528 delta, 15.12). A
    // chain with only name matches, or none, while another chain holds the exact hit, keeps its unread lists said.
    const listedHere = (found.match === 'exact' && found.matches.some((m) => m.chain === c && m.match_quality === 'exact')) || coMatches.some((m) => m.match_quality === 'exact')
    let cov = coverageFields({ chain: c, registriesChecked: CHAINS[c] ? [`${CHAINS[c].issuer}:${c}`, ...co.fresh.map((l) => `${l.issuer}:${c}`)] : [], unread: listedHere ? [] : co.stale.map((i) => `${i}:${c}`), stale: !fresh, listed: listedHere })
    // An exact match on a record held on this chain (new and waiting out its hold, or not backed by the chain): no
    // verdict, never "not listed" and never "listed" (the hold's rule: /verify answers it 503 with its reason).
    const heldHere = listedHere ? [] : heldFound(c, q, co.held).filter((m) => m.match_quality === 'exact')
    if (heldHere.length) cov = { ...cov, coverage_verdict: 'none', coverage_note: `No verdict: the exact match on ${CHAIN_LABEL[c] || c} is on an issuer's list at an address still held (${[...new Set(heldHere.map((m) => m.reason))].join(', ')}), so no verdict is given on it yet.` }
    return { cov, coMatches, impMatches, impOlder }
  }
  /** The coverage fields of a search: one chain's, or across chains each chain's and their combination. */
  function searchCoverage (chain, found, q) {
    const market = marketBlock(now())
    // The look-alikes searched are the public window's, and the answer says so whether it found one or not (audit of
    // #588): a search that names none has not cleared the symbol; one address is answered at any age by /api/verify.
    const extra = (co, im, older = 0) => ({ ...(co.length ? { co_issuer_matches: co } : {}), ...(im.length ? { impostor_matches: im } : {}), ...(older > 0 ? { impostor_matches_older: older } : {}), impostors_searched: IMPOSTORS_SEARCHED })
    if (chain) { const s = searchCoverOf(chain, found, q); return { ...s.cov, ...extra(s.coMatches, s.impMatches, s.impOlder), market } }
    const per = Object.fromEntries(Object.keys(CHAINS).map((c) => [c, searchCoverOf(c, found, q)]))
    const byChain = Object.fromEntries(Object.entries(per).map(([c, s]) => [c, s.cov]))
    // An exact match (the issuer's or a co-issuer's) rests on the chains of its matches; anything else on every chain.
    const exactOn = [...(found.match === 'exact' ? found.matches.filter((m) => m.match_quality === 'exact').map((m) => m.chain) : []), ...Object.values(per).flatMap((s) => s.coMatches.filter((m) => m.match_quality === 'exact').map((m) => m.chain))]
    const restsOn = exactOn.length ? [...new Set(exactOn)] : Object.keys(CHAINS)
    return { checked_issuers: [...new Set(Object.values(byChain).flatMap((v) => v.checked_issuers))], ...combinedCoverage(byChain, restsOn), coverage_by_chain: byChain, ...extra(Object.values(per).flatMap((s) => s.coMatches), Object.values(per).flatMap((s) => s.impMatches), Object.values(per).reduce((n, s) => n + s.impOlder, 0)), market }
  }
  /** find_stock_token's answer on one chain, from memory: the matches, the held records, the source. */
  function findOn (c, q) {
    const { byChain } = loaded(); if (!byChain[c]) throw unavailable(`the ${c} registry is not loaded yet`)
    const found = findAcross({ [c]: byChain[c] }, q)
    // The search reads the chain's issuer list, its co-issuer lists read fresh and our published look-alikes: what a
    // "no match" covers is said (evm/core/stocks/coverage.mjs).
    const cov = searchCoverage(c, found, q)
    return { ...found, ...cov, ...findCode(found, cov), ...heldMatches([c], q), ...sourceOf(c) }
  }
  // simulate_buy (docs/simulate-buy-tz.md): the verdict from the very functions verify_stock_tokens, find_stock_token and
  // get_stock_passport call, against one snapshot; the quotes and the dry run in apps/stocks-simulate.mjs, the only module
  // of the site that calls out on a request.
  // The passport comes with the issuer's own record from the same snapshot (`current`): the pause is read from there,
  // since the passport's latest reading may be up to a day old.
  // The site's pass, the one simulate_buy offers and the MCP error repeats: our own origin and price.
  const sitePass = x402.enabled ? { link: `${publicOrigin + publicPath}/api/pass`, priceUsd: x402.priceUsd ?? null } : null
  /**
   * Every list of a chain a ticker could be on that is not read fresh now: the chain's issuer list and each co-issuer
   * list. A listed answer's coverage leaves an unread co-issuer list out (the token is listed either way); a ticker may not
   * (evm/core/stocks/ticker-arg.mjs: "exactly one" needs every list read, review of #539, r2).
   */
  function listsUnreadOf (c) {
    const out = []
    if (!listedRecords(c) || registries.get(c)?.error) out.push(`${CHAINS[c]?.issuer || 'issuer'}:${c}`)
    let co
    try { co = coLists.freshOf(c) } catch (_) { co = { stale: ['co-issuers'] } }
    for (const i of co.stale || []) out.push(`${i}:${c}`)
    return out
  }
  const simData = Object.freeze({ snapshot: (c) => registries.get(c), find: (c, q) => ({ ...findOn(c, q), held: heldForSimulate(c, q), lists_unread: listsUnreadOf(c) }), verify: verifyOf, listProof: proofOf,
    passport: async (c, a, snap) => {
      const p = await passportOf(c, a, null, snap)
      const rec = p.status === 200 && snap?.records ? snap.records.find((r) => r.address === a) : null
      return rec ? { ...p, current: { paused: pausedOf(rec) } } : p
    },
    // The B20 rules from memory (docs/b20-transfers-tz.md §4): the passport's block and the reading under it, Base only.
    transfers: (c, a) => (c === 'base' && b20 ? { block: transfersBlock(a), reading: b20.get(a) } : null),
    // Base's sequencer (evm/core/stocks/chainlink.mjs sequencerOf), from the reader's last oracle reading: Base only,
    // because the reader is Base's. Another chain the table marks `sequencer` gets null here and is told not_read, never up.
    sequencer: (c) => (c === 'base' && b20 ? sequencerOf(b20.oracles(), { now: now(), mono: b20Mono() }) : null) })
  // The faults simulate_buy and check_before_buy served (apps/route-faults.mjs): counts only, read by stp-health.
  const faults = createFaultLog({ now })
  // A next step or fix line dropped by its guard goes to the journal (apps/next-steps-web.mjs, outside review 15.12).
  setDecoratorLog(log)
  // Who the rate limit refuses (apps/limit-refusals.mjs): counts per partner key, for the free minute and per pass, in a
  // small file stp-health reads (scripts/stocks/limit-alerts.mjs). Never an address and never a key. A test hands in
  // `limits: { file }`; on the host the file is in the visit counter's directory, off where that is off.
  const limitLog = createLimitLog({ now, log, file: limitsOpts.file !== undefined ? limitsOpts.file : (analyticsOpts.enabled === false ? null : limitsFileOf(process.env, 'dir' in analyticsOpts ? analyticsOpts.dir : process.env.STP_ANALYTICS_DIR)), ...(limitsOpts.salt ? { salt: limitsOpts.salt } : {}) })
  // The new refusals' switches (apps/rule-modes.mjs: off, shadow or enforce; unset is shadow), read once at start; a
  // value not in the list stops the start. Each hit is counted, never with its caller (limitLog.ruleHit).
  const ruleModes = modesOf(simOpts.env || process.env)
  const onRule = (rule, enforced) => limitLog.ruleHit(rule, enforced)
  const simulator = createSimulator({
    nodeShareMode: ruleModes.node_share, onRule,
    data: simData,
    fetchImpl: simOpts.fetchImpl || fetchImpl, env: simOpts.env || process.env, now, log, origin: publicOrigin + publicPath, aggregatorPerS: simOpts.aggregatorPerS ?? null,
    // The paid reserve of node answers (owner, 10.12) exists only where a pass is sold; the busy answer links to it.
    // offered: the busy answer names the pass only while /api/pass would sell one (coordinator review of #707).
    paidPass: sitePass && { ...sitePass, offered: passLifts },
  })
  // The wallet scan behind /scan (apps/stocks-wallet-scan.mjs): a wallet's balance of every token this site knows on a
  // chain, read on the node simulate_buy asks, within the scans' own budget of node calls, then each holding answered as /verify answers it.
  const scanLogos = loadLogos(logosOpts.dir !== undefined ? logosOpts.dir : LOGO_DIR, { log })
  // A share kept for paid callers where a pass is sold, as simulate_buy keeps one of its node answers (red-team, 22.12).
  const scanBudget = createScanBudget({ perMin: (simOpts.env || process.env).STP_SCAN_NODE_CALLS_PER_MIN, reservePct: sitePass ? SCAN_PAID_RESERVE_PCT : 0, reserveMode: ruleModes.scan_reserve, onRule, now })
  // At most SCAN_DAILY_WALLETS distinct wallets a UTC day from one caller (owner, 22.12; apps/scan-daily-cap.mjs), on
  // every scan surface; paid callers are never asked. Behind its switch: shadow serves the scan and counts it.
  const scanDaily = createScanDailyCap({ now })
  /**
   * The daily cap for one scan: null to go on (a paid caller, the rule off, within the cap, or past it in shadow), or
   * the refusal { status: 429, body, retryS } when enforced. `took` says whether this scan added its wallet, so a scan
   * that reads no chain gives it back (dailyGiveBack).
   */
  function dailyGate (key, wallet, paid, took) {
    if (paid === true || ruleModes.scan_daily === 'off') return null
    const r = scanDaily.take(key, wallet)
    if (r.ok) { took.added = r.added === true; return null }
    if (decide(ruleModes.scan_daily, 'scan_daily', onRule) !== 'refuse') return null
    return { status: 429, retryS: r.retryS, body: { error: dailyCapText(scanDaily.max), ...codeFields('rate_limited'), retry_after_s: r.retryS, reset_at: r.resetAt } }
  }
  const dailyGiveBack = (key, wallet, took) => { if (took && took.added) scanDaily.giveBack(key, wallet) }
  /**
   * Whether a caller is paid, as this server verified it (a partner key limitGate charged, or a live pass after a settled
   * payment), and the key its node shares are held under: a keyed caller by its key's id, from any address; anyone
   * else by the limiter's key. Never a header the caller sent.
   */
  const paidOf = (key, partner) => partner === true || Boolean(key && x402.enabled && x402.passActive(key) === true)
  const callerOf = (key, partner, partnerId) => partner === true && typeof partnerId === 'string' && partnerId ? `partner:${partnerId}` : key || 'anonymous'
  // Every scan, from the page, a program or MCP, counted per UTC day for 360 days (apps/wallet-scan-log.mjs): counters, a
  // distinct count through a day's salt held in memory, and a list of the last four hex characters, the source and the
  // chain. The full address is never written there, nor in a log line, an answer or the visit counter.
  const scanLog = createScanLog({ dir: scanLogOpts.dir !== undefined ? scanLogOpts.dir : (process.env.STP_WALLET_SCANS_DIR || null), own: scanLogOpts.own || [...OUR_PAYERS, ...ownWalletsOf(process.env.STP_STATS_OWN_WALLETS)], ownKeys: scanLogOpts.ownKeys || ownKeysOf(process.env.STP_STATS_OWN_KEYS), timers: scanLogOpts.timers !== false, now, log })
  // X-POS-On-Behalf-Of on a partner key (apps/on-behalf-log.mjs, /integrators): per key and UTC day, the calls and the
  // distinct end agents, through a day's salt held in memory. The header's value is never written, logged or echoed.
  const oboLog = createOnBehalfLog({ dir: oboOpts.dir !== undefined ? oboOpts.dir : (process.env.STP_ON_BEHALF_DIR || null), timers: oboOpts.timers !== false, now, log })
  // `keyId`: the partner key limitGate verified and charged for this scan, or null; one of ours (STP_STATS_OWN_KEYS, the
  // MCP watch's probe) makes the scan `own`, whatever the wallet. Never the user agent, never a header unverified.
  const keepScan = (input, source, sum, keyId = null) => {
    try { scanLog.record({ wallet: input.wallet, chains: input.chains, source, sum, verdict: walletVerdictOf(sum || {}, input.chains), keyId }) } catch (_) { /* keeping never breaks a scan */ }
  }
  const walletScan = createWalletScan({
    // The node simulate_buy uses; the calls come from the scans' own budget, never simulate_buy's node answers.
    env: simOpts.env || process.env, fetchImpl: simOpts.fetchImpl || fetchImpl, now, log,
    permit: scanBudget.take, budgetPerMin: scanBudget.cap,
    data: {
      // Every record on the chain's issuer lists (a held one too: read, then answered "unknown") and the published
      // look-alikes. A list not fresh, or a look-alike list not published, is no scan of that chain.
      targetsOf (c) {
        const lr = listedRecords(c)
        let co = null
        try { co = coLists.freshOf(c) } catch (_) {}
        // A list past its last successful read still gives targets, marked stale: the scan is then never whole.
        return chainTargetsOf({ issuer: lr ? lr.raw : null, issuerError: Boolean(registries.get(c)?.error), co, impostors: publishedImpostors(c), stale: scanListStale(c) })
      },
      // Asked again after the balance reads: a list that went stale during the scan makes it incomplete too.
      listStale: (c) => scanListStale(c),
      verify: (c, a) => verifyOf(c, a),
      // An original's price and health on /scan (apps/scan-health.mjs): its passport, the answer /api/passport gives,
      // from memory. Anything but a passport is no passport: the row says why, never 0.
      // The passport, plus one fact the public passport does not carry: whether this token's own list record said "none
      // pending" in the list's words (registries.mjs multiplier_pending_none), so /scan says "no pending split" only then.
      // The records are indexed by address once per read of the list (listedRecords caches it), not searched per holding.
      health: async (c, a) => {
        const r = await passportOf(c, a)
        if (!r || r.status !== 200 || !r.body || !r.body.issuer) return null
        const rec = recordByAddress(c, a)
        return { ...r.body, issuer: { ...r.body.issuer, multiplier_pending_none: rec?.multiplier_pending_none === true } }
      },
      links: {
        // Relative to /scan, which sits at the site's root as every page does (apps/stocks-nav.mjs).
        passport: (c, a) => `./?chain=${c}&address=${a}`,
        report: (c, a) => `./impostors?chain=${c}&token=${a}`,
        // The company logo of an original holding, inline (apps/stocks-logos.mjs): no folder, none.
        logo: (isin) => logoOf(scanLogos, isin),
      },
    },
  })
  /**
   * The scan for a program (POST /api/scan_wallet and the MCP tool scan_wallet): the same run as the page's, collected
   * into one JSON answer (apps/stocks-wallet-scan.mjs scanAnswer). The wallet is in no line of it, no log and no visit
   * row; only its last four hex characters are counted (keepScan).
   * No chain scanned is a 503 with its reasons, and the units go back: nobody pays for no answer.
   */
  // `client`: who holds the scan's share of the node budget this minute (createScanBudget), the address's key as the rate
  // limit keeps it, held in memory for that minute only; never the wallet.
  // `keep: false`: the wallet watch's scans (routeWatch), which are not a visitor's scan and are not counted as one.
  // `keyId`: the partner key's id when limitGate verified and charged one for this call (who.partnerId), else null.
  // `look`: null when the scan would go to a node, else the refusal it gives without one (apps/answer-first.mjs), which is
  // no scan and is not counted.
  async function scanForAgent (input, { charge = null, units = SCAN_UNITS, client = null, paid = false, source = 'api', keep = true, keyId = null, onNoAnswer = () => {}, look = false } = {}) {
    const lines = []
    const sum = await walletScan.run({ ...input, client, paid: paid === true, look }, (o) => lines.push(o))
    if (!sum) return null
    if (keep && !look) keepScan(input, source, sum, keyId)
    const at = new Date(now()).toISOString()
    const body = scanAnswer(lines, sum, { checkedAt: at, url: (x) => publicOrigin + publicPath + '/' + String(x).replace(/^\.\//, '') })
    if (body.wallet_verdict === 'unavailable') {
      refund(charge, units)
      onNoAnswer()
      return { status: 503, body: { error: scanLead(body), code: 'unavailable', chains: body.chains, checked_at: at }, lead: scanLead(body) }
    }
    return { status: 200, body, lead: scanLead(body) }
  }
  // The code each listed token runs, for code_fingerprint: one cycle a refresh per chain, the upgrade events asked of the
  // free nodes first and slots read only on a change (apps/code-reader.mjs); the host's node simulate_buy asks is the
  // last resort, and only it takes one of simulate_buy's node answers (NODE_ANSWERS_PER_MIN). A request reads it from memory.
  let codeOn = codeOpts.enabled === true
  // Its reading is kept across restarts in STP_CODE_DIR (a test passes its own `dir`, or none): a restart carries on from
  // it instead of reading every slot and code again (apps/code-reader.mjs).
  const codeReader = createCodeReader({ fetchImpl: codeOpts.fetchImpl || simOpts.fetchImpl || fetchImpl, env: codeOpts.env || simOpts.env || process.env, now, log, permit: () => simulator.nodePermit(), dir: codeOpts.dir !== undefined ? codeOpts.dir : (process.env.STP_CODE_DIR || null) })
  /** Every address a fresh list names on a chain (the issuer's trusted records and the co-issuers'): what is read. */
  function refreshCode () {
    if (!codeOn) return Promise.resolve()
    return Promise.all(Object.keys(CHAINS).map((c) => {
      let co = []
      try { co = [...coLists.addressesOf(c)] } catch (_) {}
      return codeReader.refresh(c, [...(freshRecords(c) || []).map((r) => r.address), ...co])
    }))
  }
  /**
   * valid_until, checked_block and code_fingerprint for an answer about `addr` on `chain`, decided against a list read
   * at `registryAt` (ms) that is fresh for `freshS`: the issuer's REGISTRY_FRESH_S, a co-issuer's list its own
   * (coFreshS). From memory; the fingerprint only while it is fresh (evm/core/stocks/code-fingerprint.mjs).
   */
  const bindingFor = (chain, addr, registryAt, freshS = REGISTRY_FRESH_S) => bindingOf({ now: now(), registryAt, registryFreshS: freshS, fp: codeOn ? codeReader.get(chain, addr) : null, on: codeOn })
  const coFreshS = coOpts.freshS ?? CO_LIST_FRESH_S
  /**
   * One simulate_buy answer for HTTP and MCP alike: the arguments checked, then the run. A busy answer gives back all
   * but PASSPORT_UNITS of what the call was charged (the verdict's work was done; the quote was not).
   */
  // `look`: the refusal the answer's own first steps would give a paid caller, from memory and with nothing asked of a node
  // or a quote source, or null (apps/answer-first.mjs): what is asked before a payment is taken for the call.
  async function simulateOf (raw, { fromText = false, ip = null, charge = null, startedAt = null, partner = false, partnerId = null, look = false, seen = null } = {}) {
    const p = parseSimulate(raw, { fromText })
    if (p.error) return { status: 400, body: { error: p.error } }
    // Paid is what this server verified: a partner key limitGate checked and charged (`partner`, from its `who`), or a
    // live pass, which exists only after its payment settled (x402.purchase). A header alone never counts; limitGate has
    // already bought the pass if the request carried a good payment.
    const key = ip ? clientKey(ip) : null
    if (look) return simulator.look(p.input, { client: key || 'anonymous', shareKey: callerOf(key, partner, partnerId), paid: true, seen })
    const paid = paidOf(key, partner)
    // `client` keys the aggregator's per-second share, as it always has; `shareKey` (callerOf) only the node answers'
    // share (apps/stocks-simulate.mjs NODE_CLIENT_SHARE), where a partner key is one caller from any address.
    const r = await simulator.run(p.input, { client: key || 'anonymous', shareKey: callerOf(key, partner, partnerId), startedAt, paid, seen })
    // A busy answer, or one that could not finish in time (no verdict, nothing decided), gives back the same.
    if (r.busy || r.timedOut) refund(charge, simulateUnits(p.input) - PASSPORT_UNITS)
    return r
  }
  // The landing's live example: this server asks its own simulator, as a client of its own, at most every ten minutes
  // and only while the page is being read. No visitor is charged for it and none waits for it.
  let exampleOn = exampleOpts.enabled === true
  const askExample = exampleOpts.run || (() => {
    const p = parseSimulate({ ...EXAMPLE }, { fromText: false })
    if (p.error) throw new Error(p.error)
    return simulator.run(p.input, { client: EXAMPLE_CLIENT })
  })
  // The same one ask as before; its answer is also kept for the hero's card (no second ask, no job of its own).
  liveExample = createExample({ enabled: () => exampleOn, now, log, run: () => Promise.resolve().then(askExample).then((r) => {
    if (r && r.status === 200) exampleBody = { body: r.body, html: exampleHtml(r.body) }
    return r
  }) })
  // check_before_buy (apps/stocks-check-before-buy.mjs): simulateOf's answer and the passport, under the caller's policy.
  // The passport comes with the issuer's record from the same read of the list (`current`): the halt and the pending
  // multiplier are read from there too, since the passport's latest reading may be up to 30 minutes old.
  // A ticker is resolved by simulate_buy's own search (simData.find: the matches and the held records).
  const checker = createChecker({ simulate: (a, ctx) => simulateOf(a, ctx), find: (c, q) => simData.find(c, q), now, origin: publicOrigin + publicPath, unreadReason: listUnreadReason,
    passport: async (c, a) => {
      const snap = registries.get(c)
      const p = await passportOf(c, a, null, snap)
      const rec = p.status === 200 && snap?.records ? snap.records.find((r) => r.address === a) : null
      return rec ? { ...p, current: currentOf(rec) } : p
    } })
  // Signed verdicts (apps/signed-verdicts.mjs, docs/reference/signed-verdicts.md): off unless the host holds a key and
  // sets STP_SIGNED_VERDICTS=1. The key is read once from its credential and never seen here again: only its address
  // and its sign function. A key that is there but malformed turns signing off; the line logged is a fixed one
  // (keyErrorLine), never the loader's own text, so no part of the file can reach the journal.
  let verdictKey = null
  if (svOpts.key !== undefined) verdictKey = svOpts.key
  else { try { verdictKey = loadSignerCredential({ env: process.env }) } catch (e) { log(`[signed-verdicts] ${keyErrorLine(e)}; signing is off`) } }
  // The lists a statement names: the chain's issuer list as read in `reg` (the snapshot the answer was decided against;
  // stale once its last read failed or it is past its freshness), and each co-issuer list (apps/stocks-co-issuers.mjs).
  const verdictListsOf = (chain, reg = registries.get(chain)) => {
    const own = reg?.stamp && Number.isFinite(reg.at) ? [{ issuer: CHAINS[chain].issuer, listHash: '0x' + reg.stamp.addresses_sha256, readAtMs: reg.at, stale: Boolean(reg.error) || now() - reg.at > REGISTRY_FRESH_S * 1000 }] : []
    return [...own, ...coLists.readsOf(chain)]
  }
  // The release's commit (scripts/deploy.sh writes .release-sha into the release directory); none in a checkout.
  const releaseSha = () => { try { const t = fs.readFileSync(path.join(path.dirname(HERE), '.release-sha'), 'utf8').trim(); return /^[0-9a-f]{40}$/.test(t) ? t : null } catch (_) { return null } }
  const signedVerdicts = createSignedVerdicts({
    key: verdictKey, enabled: svOpts.enabled ?? process.env[SIGNED_ENV] === '1', now, listsOf: verdictListsOf,
    blockHashOf: svOpts.blockHashOf || createBlockHashes({ fetchImpl: svOpts.fetchImpl || fetchImpl }),
    // STP_VERDICT_KEY_SINCE: whole unix seconds, or unset for 0. Anything else (a date, a unit) turns signing off.
    engine: svOpts.engine !== undefined ? svOpts.engine : releaseSha(), sinceS: keySinceOf(process.env[KEY_SINCE_ENV]),
    keysUrl: `${publicOrigin}${publicPath}${KEYS_PATH}`, log,
  })
  verdictKey = null
  /** The signed verdict of a check_before_buy answer: its code and policy, and the token's identity as /verify states it now. */
  async function signCheckAnswer (body, nonce) {
    const chain = body && body.chain
    const raw = body && (body.token_address || body.token)
    const token = typeof raw === 'string' ? raw.toLowerCase() : raw
    if (!Object.hasOwn(CHAINS, chain) || typeof token !== 'string' || !/^0x[0-9a-f]{40}$/.test(token)) return signedVerdicts.sign({ chain, token: null })
    // One snapshot: the identity and the lists the statement names come from the same registry read.
    const reg = registries.get(chain)
    const v = verifyOf(chain, token, reg)
    const ok = v && v.status === 'ok'
    return signedVerdicts.sign({ chain, token, code: body.code, identity: ok ? identityOfBody(v.body) : 'unknown', definite: ok && v.body.coverage_verdict === 'definite' && v.body.list_stale !== true, blockNumber: body.checked_block, policy: body.policy ?? null, nonce, lists: verdictListsOf(chain, reg) })
  }
  // The tools as the MCP server lists them, for /api: one list, so the page cannot name a tool the server lacks.
  const mcpTools = withSignedArgs(toolsFor(Math.min(PUBLIC_HOURS, windowH)), signedVerdicts.on)
  /** @type {{ rate: number, html: string } | null} */
  let apiHtml = null
  let demoHtml = null
  let widgetHtml = null
  let privacyHtml = null
  // One page while the key is on sale, one while it is not: the sale's state changes without a restart.
  // By sale state, free rate and scan ceiling: a handful of keys, and emptied past PRICING_PAGES_MAX so lists that keep
  // changing size cannot grow it.
  /** @type {Record<string, string>} */
  const pricingHtml = {}
  const PRICING_PAGES_MAX = 32
  // /integrators and /api say the free minute as the limiter runs it now (RATE.perMinute), so each keeps one page per
  // rate: a raise that ends is not left in the cached text.
  /** @type {{ rate: number, html: string } | null} */
  let integratorsHtml = null
  let aboutHtml = null
  let termsHtml = null
  let securityHtml = null
  // The widget script names this site as the one its frames come from (apps/stocks-widget.mjs): built once.
  const widgetJs = widgetScript(site)
  const said = (ctx, r) => { if (ctx.seen) ctx.seen.refused = refusedAs(r); return r }
  const mcp = createMcpHttp({
    chains: Object.keys(CHAINS),
    oldName: (name) => oldNames.count(name),
    log,
    maxHours: Math.min(PUBLIC_HOURS, windowH),
    find: findOn,
    list: (c) => {
      const recs = freshRecords(c)
      if (!recs) throw unavailable(`the ${c} registry has not been read in the last ${REGISTRY_FRESH_S / 60} minutes; no list is given`)
      const tokens = recs.map((r) => ({ symbol: r.symbol, name: r.name ?? null, address: r.address, isin: r.isin, multiplier: r.multiplier, has_reference_price: r.reference?.price_usd > 0, minted: mintedOf(r), minted_basis: mintedBasisOf(r) }))
      return { chain: c, issuer: CHAINS[c].issuer, ...sourceOf(c), held_back: listedRecords(c)?.held.size ?? 0, count: tokens.length, minted: tokens.some((t) => t.minted == null) ? null : tokens.filter((t) => t.minted).length, with_reference_price: tokens.filter((t) => t.has_reference_price).length, tokens }
    },
    passport: passportOf,
    verify: verifyAny,
    unanswered: (c, addresses) => (verifyOnly && verifyOnly.has(c) ? verifyOnly.unansweredOf(c, addresses) : null),
    caseChanged: (c, addresses) => (verifyOnly && verifyOnly.has(c) ? verifyOnly.caseChangedOf(c, addresses) : -1),
    snapshot: (c) => registries.get(c),
    // A day's anchor, read off the disk: the hash, the state of its Bitcoin proofs and the mirror transactions of the
    // same hash. Public, and deliberately everything needed to check us without us (verify_anchor, spec H4).
    anchor: (day) => {
      const dir = process.env.STP_ANCHOR_DIR || null
      if (!dir) return null
      const d = day || anchorDays(dir)[0]
      if (!d) return null
      const a = anchorFor(dir, d)
      if (!a) return null
      const at = `${publicOrigin}${publicPath}/anchors/`
      return {
        day: a.day, sha256: a.sha256, root: 'bitcoin', manifest_url: at + a.manifest,
        proofs: a.proofs.map((p) => ({ ...p, url: at + p.file })),
        mirrors: a.mirrors, mirror_mismatch: a.mirror_mismatch, days: anchorDays(dir),
        how_to_check: ['Fetch the manifest and recompute its SHA-256: it must be the sha256 above.', 'Fetch a .ots proof beside it and run: ots verify manifest-' + a.day + '.json (opentimestamps-client); a proof still pending completes with ots upgrade.', 'Read each mirror transaction on its own chain: the calldata is ASCII and says the day and this hash.', 'The manifest names each record file of that day, and a snapshot of the look-alike list, by SHA-256, so any of them you hold can be checked against it. It covers nothing before its anchor: until then the day is still being written.'],
      }
    },
    listProof: proofAny,
    recent: recentImpostors,
    matrix: matrixFor,
    gaps: gapsOf,
    freshness: () => freshnessOf(statusNumbers(), now()),
    archiveAt: archiveOn,
    // `ctx.given`, below: the refusal mcpLook found before a payment was taken; the tool words it as its own.
    // The pass offer an MCP error may add: ours, from the same pass configuration, never the simulate service's text.
    // Read at each answer: no offer while a raise of the free minute reaches the pass's rate and /api/pass sells none.
    get passOffer () { return sitePass && passLifts() ? passOfferOf(sitePass) : null },
    // `said`: what the answer amounts to is told to the route, which has only the tool's own words after it.
    simulate: async (args, ctx = {}) => said(ctx, ctx.given ?? await simulateOf(args, { ip: ctx.ip || null, charge: ctx.charge || null, startedAt: ctx.startedAt ?? null, partner: ctx.partner === true, partnerId: ctx.partnerId ?? null, seen: ctx.seen ?? null })),
    signals: (args) => signals.recent(args),
    // A ticker for get_stock_passport: the one rule every tool shares, over simulate_buy's own search (owner, 15.12).
    resolveTicker: (c, t) => resolveTokenArg(simData.find, c, t),
    // scan_wallet: the extra units the site charged for it go back when no chain could be scanned.
    scanWallet: (args, ctx = {}) => {
      if (ctx.given) return ctx.given
      const p = parseScan({ wallet: args.wallet, chain: args.chain })
      if (p.error) return { status: 400, body: { error: p.error } }
      // The caller's share keyed as the HTTP routes key it: ctx.ip is clientIp(req) (the /mcp route), never unkeyed.
      const key = clientKey(ctx.ip), paid = paidOf(key, ctx.partner), took = {}
      const capped = dailyGate(key, p.input.wallet, paid, took)
      if (capped) { refund(ctx.charge || null, SCAN_UNITS - 1); return capped }
      return scanForAgent(p.input, { charge: ctx.charge || null, units: SCAN_UNITS - 1, client: key, paid, source: 'mcp', keyId: ctx.partner === true && typeof ctx.partnerId === 'string' ? ctx.partnerId : null, onNoAnswer: () => dailyGiveBack(key, p.input.wallet, took) })
    },
    // Only when signing is on: the two tools then take `signed` and `nonce` (apps/signed-verdicts.mjs).
    signed: signedVerdicts.on ? { verifyAll: (chain, bodies, nonce, reg) => signedVerdicts.forVerifyBodies(chain, bodies, nonce, reg), check: signCheckAnswer } : null,
    check: async (args, ctx = {}) => said(ctx, ctx.given ?? await checker.run(args, { ip: ctx.ip || null, charge: ctx.charge || null, startedAt: ctx.startedAt ?? null, partner: ctx.partner === true, partnerId: ctx.partnerId ?? null, seen: ctx.seen ?? null })),
    // simulate_buy or check_before_buy threw inside the MCP server: counted like the HTTP routes' (apps/route-faults.mjs).
    fault: (name) => faults.note('mcp:' + name, 'exception'),
  })
  // No `authorization` among the allowed headers: the server takes no credentials and nginx clears the header before
  // the app, so allowing it only told a browser page it could send one (pentest, 22.11).
  const MCP_HEADERS = Object.freeze({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id', 'access-control-allow-methods': 'POST, OPTIONS', 'cache-control': 'no-store' })

  const PEER = Symbol('peer')
  function clientIp (req) {
    // nginx sets X-Real-IP from the Cloudflare-restored client address; only trust it from the loopback proxy.
    // The peer as it was when the request arrived: a body reader that stopped early (a 413) destroys the request, and
    // its socket is gone by the time the refusal is rate-gated (self-audit, 10.12: a 500 and a fault alert instead).
    const peer = req[PEER] ?? (req.socket && req.socket.remoteAddress) ?? ''
    return /^(::ffff:)?127\.0\.0\.1$|^::1$/.test(peer) && req.headers['x-real-ip'] ? String(req.headers['x-real-ip']) : peer
  }

  const TOO_MANY = { error: 'too many requests, try again in a minute' }

  // The agent test (docs/agent-test-tz.md v3). It freezes what /verify trusts right now: the raw issuer list (the one
  // list_proof names), the records the list locks hold, and the published look-alikes. Null while a list is not fresh.
  const agentTestCompaniesRaw = fs.readFileSync(new URL('../evm/core/stocks/agent-test-companies.json', import.meta.url), 'utf8')
  const agentTest = createAgentTest({
    dir: agentTestDir, now, origin: publicOrigin + publicPath, hiddenFile: agentTestHidden, log,
    companies: JSON.parse(agentTestCompaniesRaw), companiesRaw: agentTestCompaniesRaw,
    inputsFor: () => {
      const lists = {}, held = {}, lookalikes = {}
      for (const c of Object.keys(CHAINS)) {
        const r = registries.get(c), lr = listedRecords(c)
        if (!registryFresh(r) || !lr || !r.stamp?.registry_hash) return null
        lists[c] = { canonical: canonicalRegistry(r.records), registry_hash: r.stamp.registry_hash }
        held[c] = [...lr.held.keys()]
        lookalikes[c] = (publishedImpostors(c).items || []).map((i) => ({ address: i.address, ticker: i.ticker }))
      }
      return { lists, held, lookalikes, pairTokens: { base: [], robinhood: [] } }
    },
  })

  /**
   * The public URL a 402 names as its resource. The proxy maps the domain's `/` onto the app's BASE_PATH, so the app sees
   * /stocks/verify for the public /verify; naming that path sent buyers to a 404 (20.11). Query strings are left out: the
   * pass covers the client, not one request.
   */
  function resourceOf (req) {
    let p = '/'
    try { p = new URL(req.url, 'http://local').pathname } catch (_) { /* the plain root names the pass fine */ }
    if (p === BASE_PATH || p.startsWith(BASE_PATH + '/')) p = p.slice(BASE_PATH.length) || '/'
    return publicOrigin + publicPath + p
  }

  // x402 v1 and v2 side by side (22.11): v2 is what catalogues such as x402scan register. A client pays in either; the
  // receipt answers in the wrapper it paid in. A payment module that speaks v1 only leaves every answer as it was.
  /** The payment a client sent: x402 v2's PAYMENT-SIGNATURE, or v1's X-PAYMENT. */
  const paymentOf = (req) => req.headers['payment-signature'] ? { header: String(req.headers['payment-signature']), version: 2 }
    : req.headers['x-payment'] ? { header: String(req.headers['x-payment']), version: 1 } : null
  /** Whether a request carries a payment: a look only, for a route that takes none (it settles nothing). */
  const carriesPayment = (incoming) => !!paymentOf(incoming)
  const PAY_EXPOSE = Object.freeze({ 'access-control-expose-headers': 'payment-required, payment-response, x-payment-response' })
  const b64json = (o) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64')
  /** The 402 as x402 v2 PaymentRequired, or null where the module speaks v1 only. */
  const offerV2 = (o) => (typeof x402.acceptsV2 === 'function' ? x402.acceptsV2(o) : null)
  /** Headers of a 402: the v2 offer in PAYMENT-REQUIRED (base64 JSON, the v2 spec's canonical place) beside the v1 body. */
  function offerHeaders (o) { const v2 = offerV2(o); return { ...PAY_EXPOSE, ...(v2 ? { 'payment-required': b64json(v2) } : {}) } }
  /** The settlement receipt in the wrapper the client paid in: PAYMENT-RESPONSE for v2, X-PAYMENT-RESPONSE for v1. */
  const receiptHeaders = (r, version) => (version === 2 ? (r.headerV2 ? { 'payment-response': r.headerV2 } : {}) : (r.header ? { 'x-payment-response': r.header } : {}))

  /**
   * Retry-After of the free minute's 402: the seconds until this call fits the caller's free minute again, read from the
   * window the limiter just refused it by (its own, or the shared one past BUCKETS_MAX). No header when no wait helps, a
   * call that costs more than the whole minute. A browser may read it (exposed beside the payment headers).
   */
  function freeMinuteWait (req, key, units) {
    const b = buckets.get(key), s = b ? 0 : spillShardOf(key)
    const wait = secondsUntilRoom({ unitsAt: (t) => (b ? b.slots[t % RATE_WINDOW_S] : spill[(t % RATE_WINDOW_S) * SPILL_SHARDS + s]), sec: b ? b.sec : spillSec, nowMs: now(), units: units + (req[TAKEN_UNITS] || 0), cap: RATE.perMinute, windowS: RATE_WINDOW_S })
    return wait == null ? {} : { 'retry-after': String(wait), 'access-control-expose-headers': PAY_EXPOSE['access-control-expose-headers'] + ', retry-after' }
  }

  /**
   * Where the free minute ends. Without paid passes this is the plain 429 of every day before. With them, a refused
   * client is shown the 402 that names the pass (x402), and a client that answers with `X-PAYMENT` buys the pass: the
   * purchase settles on chain, this request is then served under the pass's rate, and the settle receipt rides out in
   * `X-PAYMENT-RESPONSE`. Returns true when it has answered, false when the caller may proceed.
   */
  // Failed purchases are counted per client and capped, on every route that takes a payment. Each failed one costs us a
  // parse, a keccak and an ECDSA recovery, and a valid signature from an empty wallet also takes a settlement queue slot
  // and several RPC calls before it is refused. The cap was on passGate only, on the reasoning that limitGate reaches a
  // purchase only for a client the limiter already refused; but staying refused costs nothing, so one client could keep
  // the queue busy for real buyers (security review, 19.11; outside review, 24.11). A settled purchase clears the count.
  function failCapped (key) {
    const f = passFails.get(key)
    if (!(f && now() - f.since < PASS_FAIL_WINDOW_MS && f.n >= PASS_FAIL_MAX)) return null
    const waitS = Math.max(1, Math.ceil((PASS_FAIL_WINDOW_MS - (now() - f.since)) / 1000)), waitM = Math.ceil(waitS / 60)
    return { waitS, error: `too many failed payments from this client; try again in ${waitM} minute${waitM === 1 ? '' : 's'}` }
  }
  function failNoted (key) { passFails.note(key) }
  /** On a response whose call was refused before the payment it brought was taken: send() leaves a ticker's candidates out. */
  const UNTAKEN = Symbol('untaken')
  // client key -> { since, n }: units of the refusals given in the last minute's window to callers past their free minute.
  const untaken = createFailTable({ now, windowMs: RATE_WINDOW_S * 1000 })
  /**
   * Asks whether a call that brings a payment would be refused, within the caller's own allowance of such refusals: a free
   * minute's worth of units a minute (outside review, 27.12: without it a header in the form of a payment read any number
   * of them). The units are held while the answer is made, so calls at once share the allowance, and are given back when
   * the call is not refused; one that failed on our side takes one. A request that passes two gates is counted once.
   * `ask`: apps/answer-first.mjs refuses, the status it is refused with or 0.
   * @returns {Promise<{ refused: boolean, waitS: number }>} `waitS`: past the allowance, nothing was asked; seconds to wait
   */
  async function askedUntaken (res, key, units, ask) {
    if (res[UNTAKEN]) return { refused: true, waitS: 0 }
    const w = untaken.note(key, units)
    if (w.n > RATE.perMinute) { w.n -= units; return { refused: false, waitS: Math.max(1, Math.ceil((w.since + RATE_WINDOW_S * 1000 - now()) / 1000)) } }
    let status = 0
    try { status = await ask() } finally { w.n -= status >= 500 ? units - 1 : status ? 0 : units }
    if (status) res[UNTAKEN] = true
    return { refused: Boolean(status), waitS: 0 }
  }
  /** Past that allowance: a 429 that says the payment was not taken and where a pass is sold, which no refusal keeps from. */
  function sendUntaken (res, waitS, { mcp = false, id = null, headers = {} } = {}) {
    const pass = publicOrigin + publicPath + '/api/pass'
    const error = `too many refused calls in a minute from this client: this one was not looked at, and its payment was not taken. Ask again in ${waitS} s, or buy a pass first at ${pass}`
    const more = { ...codeFields('rate_limited'), retry_after_s: waitS, payment_taken: false, pass }
    send(res, 429, mcp ? { jsonrpc: '2.0', id, error: { code: -32000, message: error, data: more } } : { error, ...more }, undefined, { ...headers, 'cache-control': 'no-store', 'retry-after': String(waitS) })
    return true
  }

  // `who`, when given, is told what this gate verified: who.partner = true for a partner key it charged (the reserve of
  // node answers counts such a caller as paid, as it does a live pass; owner, 10.12).
  // `payLater`: a refused client that sent a payment is not charged here. The gate answers what it can without the payment
  // (a partner, the limit with no payment, a live pass, the failed-payment cap) and otherwise returns a function that takes
  // the payment when called, so the route can check its request first and still have counted it (pentest, 14.12; outside
  // audit of the fix: /mcp meters before it reads the body, and pays only for a request it will answer).
  // `noPay`: this request is a refusal (refusalGate) and is never sold anything: where the gate would show the pass's 402
  // or take a payment, it answers the plain 429 instead, with no offer and nothing taken (outside review of #780's
  // follow-up: a pass that ended between the caller's look and this gate must not reach the payment).
  // `passSeen`: the caller saw a live pass on this client before asking (refusalGate). A pass that ended between that
  // look and this gate's leaves its refusal counted as the pass's, never as the free minute's: the client was a pass
  // holder past its own rate, not a free caller refused (review of #790). Counting only: the answer is the same.
  // `refuses`: whether the call would be refused once paid for (apps/answer-first.mjs). It is asked only where a payment
  // would be taken: a yes takes none, and the gate lets the route send its refusal. A route's gate that is held
  // (payLater) is told it when the payment is taken, with `further`, the units the route charges after it.
  async function limitGate (req, res, { units = 1, cors = {}, headers = {}, mcp = false, charge = null, who = null, payLater = false, keyRead, countOnBehalf = true, noPay = false, passSeen = false, refuses = null, id = null } = {}) {
    // A partner key is charged to its own minute (apps/partner-keys.mjs), never to the address; a key this server does
    // not hold is refused with the reason, never quietly served on the free minute.
    // `keyRead`: the key as the route already resolved it, before a payment it may have taken (coordinator review of
    // #713, 22.12): a key revoked while that payment settled does not turn a paid request into a 401.
    const pk = keyRead !== undefined ? keyRead : signals.keys.fromRequest(req)
    if (pk) {
      // The end agent a partner serves, when it says (/integrators): a short opaque token, checked before the key is
      // charged; a value outside the form is a 400 in fixed words, never echoing the value. One that looks personal (a
      // wallet, a hash, a UUID, digits only) is dropped: the call is served, not counted, and the answer says so in
      // OBO_STATUS_HEADER (coordinator review of #719, 22.12). Without a key the header is ignored.
      // `countOnBehalf`: false on a second gate for the same request (a batch's extra units), so a call is counted once.
      const obo = pk.ok && req.headers[OBO_HEADER] != null ? oboCheck(req.headers[OBO_HEADER]) : null
      if (obo && !obo.ok && obo.kind === 'form') { send(res, 400, mcp ? { jsonrpc: '2.0', id: null, error: { code: -32000, message: obo.error } } : { error: obo.error }, undefined, { ...headers, ...cors, 'cache-control': 'no-store' }); return true }
      if (obo && !obo.ok) res.setHeader(OBO_STATUS_HEADER, OBO_IGNORED)
      if (pk.ok && signals.keys.charge(pk.key, units)) { if (charge) Object.assign(charge, { partner: pk.key, sec: Math.floor(now() / 1000), units }); limitLog.partnerServed(pk.key, units); if (obo?.ok && countOnBehalf) oboLog.record(pk.key.id, obo.value); if (who) { who.partner = true; who.partnerId = pk.key.id }; return false }
      // A partner refused for its rate is counted (stp-health tells the owner within the hour); a wrong key is a 401, not a limit.
      if (pk.ok) limitLog.partnerRefused(pk.key, units)
      const message = pk.ok ? `this key allows ${pk.key.units_per_minute} units a minute; slow down a little` : pk.error
      send(res, pk.ok ? 429 : pk.status, mcp ? { jsonrpc: '2.0', id: null, error: { code: -32000, message } } : { error: message }, undefined, { ...headers, ...cors, 'cache-control': 'no-store', ...(pk.ok ? { 'retry-after': '5' } : {}) })
      return true
    }
    const ip = clientIp(req)
    if (!limited(ip, units, charge)) { noteUse(req, res, clientKey(ip), units); if (charge) charge.use = req[PAY_USE]; return false }
    const key = clientKey(ip)
    const noStore = { 'cache-control': 'no-store' }
    /** A plain 429 counted where it belongs: the pass's when the caller saw one live (passSeen), else the free minute's. */
    const plainRefused = () => (passSeen ? limitLog.passRefused(key, units, x402.passRate) : limitLog.freeRefused(key, units, RATE.perMinute))
    if (!x402.enabled) { limitLog.freeRefused(key, units, RATE.perMinute); send(res, 429, mcp ? { jsonrpc: '2.0', id: null, error: { code: -32000, message: TOO_MANY.error } } : TOO_MANY, undefined, { ...headers, ...cors, ...noStore, 'retry-after': '60' }); return true }
    // A pass is sold here only where it lifts the limit (coordinator review of #707, 23.12): while an owner's raise of the
    // free minute reaches the pass rate, a pass would be paid and this call refused again by the same limit. Then the
    // limit is the plain 429, with no offer, and a payment sent with the call is not taken.
    if (!x402.passActive(key) && !(x402.passRate > RATE.perMinute)) { plainRefused(); send(res, 429, mcp ? { jsonrpc: '2.0', id: null, error: { code: -32000, message: TOO_MANY.error } } : TOO_MANY, undefined, { ...headers, ...cors, ...noStore, 'retry-after': '60' }); return true }
    if (x402.passActive(key)) {
      limitLog.passRefused(key, units, x402.passRate)
      const message = `your pass is active: it allows ${Math.max(x402.passRate, RATE.perMinute)} units a minute; slow down a little`
      send(res, 429, mcp ? { jsonrpc: '2.0', id: null, error: { code: -32000, message } } : { error: message }, undefined, { ...headers, ...cors, ...noStore, 'retry-after': '5' })
      return true
    }
    if (noPay) { plainRefused(); send(res, 429, mcp ? { jsonrpc: '2.0', id: null, error: { code: -32000, message: TOO_MANY.error } } : TOO_MANY, undefined, { ...headers, ...cors, ...noStore, 'retry-after': '60' }); return true }
    const pay = paymentOf(req)
    if (!pay) {
      limitLog.freeRefused(key, units, RATE.perMinute)
      const resource = resourceOf(req), error = 'the free minute is used up; ' + x402.description
      send(res, 402, x402.accepts({ resource, error }), undefined, { ...headers, ...cors, ...noStore, ...offerHeaders({ resource, error }), ...freeMinuteWait(req, key, units) })
      return true
    }
    const capped = failCapped(key)
    if (capped) {
      send(res, 429, mcp ? { jsonrpc: '2.0', id: null, error: { code: -32000, message: capped.error } } : { error: capped.error, retry_after_s: capped.waitS }, undefined, { ...headers, ...cors, ...noStore, 'retry-after': String(capped.waitS) })
      return true
    }
    // From here the payment step holds the stop (apps/graceful-stop.mjs, hold), through the route's own reads before the
    // purchase and the bookkeeping after it, whatever the client's socket does (outside audit of PR 657, 18.12).
    const release = drain.hold()
    let started = false
    const buy = async ({ refuses: ask = refuses, further = 0, id: rpcId = id } = {}) => {
      started = true
      try {
        // Asked for a header in the form of a payment only: any other is refused by the purchase itself, at no more cost.
        if (ask && paymentFormOk(pay.header)) {
          const a = await askedUntaken(res, key, units + further, ask)
          if (a.waitS) { plainRefused(); return sendUntaken(res, a.waitS, { mcp, id: rpcId, headers: { ...headers, ...cors } }) }
          if (a.refused) return false
        }
        if (clientGone(req, res)) return true
        if (!passHasRoom(key, units + further)) { plainRefused(); send(res, 429, mcp ? { jsonrpc: '2.0', id: null, error: { code: -32000, message: TOO_MANY.error } } : TOO_MANY, undefined, { ...headers, ...cors, ...noStore, 'retry-after': '10' }); return true }
        return await limitBuy(req, res, { key, ip, pay, units, charge, headers, cors, mcp, noStore })
      } finally { release() }
    }
    // A header that cannot be a payment at all is refused now, not held: the route would otherwise read and check a body
    // for a client past its minute only to refuse the payment after (outside review, 15.12). The form check is cheap and
    // decides nothing about the money: a header that passes it still goes through the whole purchase when it is taken.
    // A held payment the route never takes (a 400, a 413, a client gone before its body) lets the stop go when its answer
    // is over: nothing was taken, so there is nothing to wait for.
    if (payLater && paymentFormOk(pay.header)) {
      // An answer already over (its client gone while the route awaited something before this gate) never sends its
      // 'close' again: then the hold goes now, or it would hold every later stop to its cap (outside audit of PR 662).
      const over = () => { if (!started) release() }
      if (res.writableEnded || res.destroyed || res.closed) over(); else res.once('close', over)
      return buy
    }
    return buy()
  }
  /** Whether the caller broke the connection off already: there is nobody to answer, so nothing is taken from it. */
  const clientGone = (req, res) => Boolean(res.destroyed || res.closed || req.socket?.destroyed)
  async function limitBuy (req, res, { key, ip, pay, units, charge, headers, cors, mcp, noStore }) {
    // The route it was paid on goes to the facilitator with the payment (30.11, the x402 Bazaar). The free routes carry no
    // Bazaar extension: they answer 200 to a stranger, and the Bazaar lists only a route that answers a stranger with 402.
    const r = await purchaseOrUnknown(pay.header, key, { resource: resourceOf(req), extensions: null }, 'limit', req, res)
    if (!r.ok) {
      if (!r.pending && !r.restarting) failNoted(key)
      // The code beside the text (evm/core/stocks/answer-codes.mjs): payment_unknown with its request id, so an agent
      // branches on a field, never on our prose; in JSON-RPC it rides in error.data.
      const meta = { ...codeFields(isErrorCode(r.code) ? r.code : r.status === 429 ? 'rate_limited' : 'refused'), ...(r.requestId ? { request_id: r.requestId } : {}), ...(r.retryAfterS ? { retry_after_s: r.retryAfterS } : {}) }
      const body = mcp ? { jsonrpc: '2.0', id: null, error: { code: -32000, message: r.error, data: meta } } : { error: r.error, ...(r.pending ? { pending: true } : {}), ...meta }
      // A pending settlement carries its transaction in the receipt header, as x402 v2's settlement_pending does.
      // A restart or an unknown outcome is tagged for the day's 5xx count (apps/server-5xx-reasons.mjs payFailReason).
      send(payFailReason(r) ? tag5xx(res, payFailReason(r)) : res, r.status || 402, body, undefined, { ...headers, ...cors, ...noStore, ...PAY_EXPOSE, ...receiptHeaders(r, pay.version), ...(r.retryAfterS ? { 'retry-after': String(r.retryAfterS) } : {}) })
      return true
    }
    passFails.delete(key)
    for (const [h, v] of Object.entries({ ...PAY_EXPOSE, ...receiptHeaders(r, pay.version) })) res.setHeader(h, v)
    if (limited(ip, units, charge)) { limitLog.passRefused(key, units, x402.passRate); send(res, 429, mcp ? { jsonrpc: '2.0', id: null, error: { code: -32000, message: TOO_MANY.error } } : TOO_MANY, undefined, { ...headers, ...cors, ...noStore, 'retry-after': '10' }); return true }
    noteUse(req, res, key, units)
    if (charge) charge.use = req[PAY_USE]
    return false
  }

  /**
   * The body of a bare /verify, with no address at all: a working request and where the route is described.
   * @returns {{ error: string, example: string, docs: string }}
   */
  function bareVerifyBody () {
    const example = `${publicOrigin + publicPath}/verify?chain=base&address=${VERIFY_EXAMPLE_ADDRESS}`
    const docsUrl = `${publicOrigin + publicPath}/docs/reference/http-api.md#route-verify`
    return { error: `give chain and address, for example ${example} (the route is described at ${docsUrl})`, example, docs: docsUrl }
  }
  /** @type {import('./input-first.mjs').EarlyContext} */
  const earlyCtx = {
    known: (c) => Boolean(CHAINS[c]),
    chains: Object.keys(CHAINS),
    verifies, verifyChains: VERIFY_CHAINS,
    // verifyToken's own argument checks, with no list: bad_chain or bad_address, else 'unavailable' (no records), so
    // the words are the ones verifyOf would give after the gate.
    verifyArgs: (c, a) => { const r = verifyToken({ chain: c, issuer: CHAINS[c]?.issuer, address: String(a || ''), records: null, registryAt: null, now: now() }); return r.status === 'bad_chain' || r.status === 'bad_address' ? r : null },
    bareVerify: bareVerifyBody,
    ticker: TICKER,
    signed: (q) => signedAskOf(q, signedVerdicts.on).error ?? null,
    registryDate: registryDateError,
    archiveDate: (d) => archiveDateError(d, now()),
    poolEvents: POOL_EVENTS,
  }
  /**
   * A request its query alone refuses (apps/input-first.mjs), answered before the rate gate: never charged to a partner
   * key, never counted on a pass, never priced with a 402 and never paid for with a payment it carries. It is counted on
   * the free minute as the gate counted it before (`units`), only while room is left there, and always answered with its
   * 400: a client sending bad requests uses up its own minute, as on /mcp, and is never offered a pass for them. A key
   * the gate would refuse (401, 403) or a malformed on-behalf-of header with a key (its 400) is left to the gate, which
   * answers it first, as before, and charges nothing. Returns true when it has answered.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} sub  the path below the base path
   * @param {URL} url
   * @param {number} [units]  what the gate would have counted on the free minute
   * @returns {boolean}
   */
  function answeredEarly (req, res, sub, url, units = 1) {
    const early = refusalBeforeGate(sub, url.searchParams, earlyCtx)
    if (!early) return false
    if (!earlyAllowed(req, res, units)) return false
    const body = early.decorate === 'verify_fix' ? bodyWithFix('verify_stock_tokens', 400, early.body)
      : early.decorate === 'passport_next' ? withNextBody('get_stock_passport', { status: 400, body: early.body }, { chain: url.searchParams.get('chain') })
        : early.body
    send(res, 400, body, undefined, early.cors ? { 'access-control-allow-origin': '*' } : undefined)
    return true
  }

  /**
   * The charging rule of a refusal answered before the gate, shared by answeredEarly, /api/check_before_buy's unknown
   * chain and /api/simulate's refusals (refuseSimulate): false when the gate must answer first (a key it refuses, a
   * malformed on-behalf-of header with a key), else true, after counting `units` on the free minute of a client with
   * neither a key nor a live pass (never a 402, never a payment). A partner key is charged nothing and a pass holder's
   * minute is not counted. The caller sends the 400.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {number} units
   * @param {ReturnType<typeof signals.keys.fromRequest>} [pk]  the key as the caller already read it, so the gate it may
   *   go to after this is handed the same one (keyRead); read here when not given
   * @returns {boolean}
   */
  function earlyAllowed (req, res, units, pk = signals.keys.fromRequest(req)) {
    if (pk && !pk.ok) return false
    const obo = pk && req.headers[OBO_HEADER] != null ? oboCheck(req.headers[OBO_HEADER]) : null
    if (obo && !obo.ok && obo.kind === 'form') return false
    if (obo && !obo.ok) res.setHeader(OBO_STATUS_HEADER, OBO_IGNORED)
    if (!pk) { const ip = clientIp(req); if (!(x402.enabled && x402.passActive(clientKey(ip)))) limited(ip, units) }
    return true
  }

  /**
   * The charging rule of a refusal that costs its units (/api/check_before_buy's refusals other than an unknown chain: a
   * refused call is not a free way to probe the parser, as on MCP). A key is charged them and a pass holder's minute
   * counts them, through limitGate as before: neither path ever takes a payment, and a key past its minute is its 429. A
   * client with neither has them counted on its free minute while room is left there and is answered the 400 even past
   * it: never the pass's 402, and a payment it carries is never taken for a request that could only be refused (follow-up
   * of the chain audit, 26.12). That holds by itself, not by the gate's order: the gate is asked with noPay, so a pass that
   * ends between the look here and the gate's own is a 429, never the offer or a purchase. Returns true when the caller
   * may send its 400; false when the gate has answered (a key it refuses, a malformed on-behalf-of header, a key or a pass
   * past its minute, a 429).
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {{ units?: number, cors?: Record<string, string> }} [o]
   * @returns {Promise<boolean>}
   */
  async function refusalGate (req, res, { units = 1, cors = {} } = {}) {
    const pk = signals.keys.fromRequest(req)
    if (!pk) { const ip = clientIp(req); if (!(x402.enabled && x402.passActive(clientKey(ip)))) { limited(ip, units); return true } }
    // Past here a caller with no key held a live pass at the look above: told to the gate (passSeen), so a pass that ends
    // before the gate's own look is counted as the pass's refusal, not the free minute's.
    return !(await limitGate(req, res, { units, cors, keyRead: pk, noPay: true, passSeen: !pk }))
  }

  /**
   * The key a request carries when it is one that opens what a pass opens (owner, 22.12): a session of a 30-day key, or
   * a partner key the owner issued with --opens-pass (apps/partner-keys.mjs opensPass), valid now, resolved as limitGate
   * resolves it. Null for none, and for a valid key without the opt-in: that one goes on as before (the pass, or the
   * pass's 402, its units on the key's own minute). A key that is sent and refused never reaches here: keyRefused
   * answers it first.
   */
  function keyOpening (req, k = signals.keys.fromRequest(req)) {
    return k && k.ok && k.key.opens_pass === true ? k.key : null
  }

  /**
   * ⚠ A KEY SENT AND REFUSED IS ANSWERED BEFORE ANY 402 (coordinator review of #713, 22.12). A 30-day key with no
   * session, an expired session, a revoked or frozen key: limitGate would refuse every later request that carries it,
   * so the pass's 402 here would sell a pass the client can never use (an x402 client pays on its own). Its own 401 or
   * 403, with the reason and key_status, and no payment taken. Returns true when it has answered.
   */
  function keyRefused (req, res, cors, k = signals.keys.fromRequest(req)) {
    if (!k || k.ok) return false
    send(res, k.status, { error: k.error, ...(k.key_status ? { key_status: k.key_status } : {}) }, undefined, { ...cors, 'cache-control': 'no-store' })
    return true
  }

  /**
   * A route that is only served with a pass (the big batch): an active pass goes through; a client without one is shown
   * the same 402 as the limiter's, with the reason, and one that answers with X-PAYMENT buys the pass through the same
   * x402.purchase as limitGate, so there is one way to pay and one price. Returns true when it has answered.
   */
  // `spent`, when given, says a live pass has already used what this route sells per pass (the series credits): such a
  // client is offered a new pass as one without a pass would be, and paying for it buys the route again.
  // `brief` leaves the module's pass terms out of the offer's error: the route's own reason says enough, and the offer
  // rides in the PAYMENT-REQUIRED header, where every byte counts. 08.12: the series' 402 sent about 4.1 KB of response
  // headers, past the 4 KB nginx reads from the app by default (proxy_buffer_size), and nginx answered 502 instead, so
  // x402scan could not list the route. apps/history-series.test.mjs holds the headers under 3.75 KB.
  // `named`: a named offer of the payment module ('key30'), sold here instead of the pass: its own 402 and its own
  // purchase, and the module's answer handed back in `paid.r` for the route to act on (the key, its ref). A live pass buys
  // nothing of it: its route passes `spent` as always true.
  // `refuses` and `further`: as limitGate's. A call that would be refused once paid for goes on to its refusal untaken.
  async function passGate (req, res, { cors = {}, why, extensions = null, v2Body = false, spent = null, brief = false, offerOnly = false, named = null, paid = null, claim = null, bodyMore = null, refuses = null, further = 0 }) {
    const key = clientKey(clientIp(req))
    if (x402.passActive(key) && !(spent && spent())) return false
    const noStore = { 'cache-control': 'no-store' }
    const pay = paymentOf(req)
    // offerOnly: answer the 402 to a request that brings no payment, and leave one that does to the caller, untaken.
    if (pay && offerOnly) return false
    if (!pay) {
      const resource = resourceOf(req), error = brief ? why : why + '; ' + x402.description
      // A route made to be bought (/api/pass) answers the v2 form in the body too: a v2 reader, or a catalogue that reads
      // the body, sees one version only. The other paid routes keep the v1 body their clients already read.
      if (named) {
        const nv2 = x402.offerAcceptsV2(named, { resource, error: why, extensions })
        // `bodyMore`: what the route adds to the body only (the key's whole way of use); the header carries the offer alone.
        send(res, 402, bodyMore ? { ...nv2, ...bodyMore } : nv2, undefined, { ...cors, ...noStore, ...PAY_EXPOSE, 'payment-required': b64json(nv2) })
        return true
      }
      const v2 = v2Body ? offerV2({ resource, error, extensions }) : null
      send(res, 402, v2 || x402.accepts({ resource, error }), undefined, { ...cors, ...noStore, ...offerHeaders({ resource, error, extensions }) })
      return true
    }
    // Failed attempts are capped per client (failCapped). The refusal names the wait it means: the same seconds as
    // Retry-After, and in minutes for a person reading it.
    const capped = failCapped(key)
    if (capped) {
      send(res, 429, { error: capped.error, retry_after_s: capped.waitS }, undefined, { ...cors, ...noStore, 'retry-after': String(capped.waitS) })
      return true
    }
    // The payment step holds the stop, the purchase and its bookkeeping after it (outside audit of PR 657, 18.12). The
    // step stays in this function, whole: what it reads of the gate's arguments (the offer named, its claim, `paid`) is
    // in scope here, never passed on by hand to a helper that a later argument would miss (the 19.12 deploy gate).
    const release = drain.hold()
    try {
      if (refuses && paymentFormOk(pay.header)) {
        const a = await askedUntaken(res, key, further || 1, refuses)
        if (a.waitS) { limitLog.freeRefused(key, further || 1, RATE.perMinute); return sendUntaken(res, a.waitS, { headers: cors }) }
        if (a.refused) return false
      }
      if (clientGone(req, res)) return true
      if (further > 0 && !passHasRoom(key, further)) { limitLog.freeRefused(key, further, RATE.perMinute); send(res, 429, TOO_MANY, undefined, { ...cors, ...noStore, 'retry-after': '10' }); return true }
      // The route and its Bazaar extension go to the facilitator with the payment, the same ones its 402 named (30.11).
      const r = await purchaseOrUnknown(pay.header, key, named ? { name: named, claim, resource: resourceOf(req), extensions } : { resource: resourceOf(req), extensions }, named || 'pass', req, res)
      if (!r.ok) {
        if (!r.pending && !r.restarting) failNoted(key)
        send(payFailReason(r) ? tag5xx(res, payFailReason(r)) : res, r.status || 402, { error: r.error, ...(r.pending ? { pending: true } : {}), ...codeFields(isErrorCode(r.code) ? r.code : r.status === 429 ? 'rate_limited' : 'refused'), ...(r.requestId ? { request_id: r.requestId } : {}) }, undefined, { ...cors, ...noStore, ...PAY_EXPOSE, ...receiptHeaders(r, pay.version), ...(r.retryAfterS ? { 'retry-after': String(r.retryAfterS) } : {}) })
        return true
      }
      passFails.delete(key)
      for (const [h, v] of Object.entries({ ...PAY_EXPOSE, ...receiptHeaders(r, pay.version) })) res.setHeader(h, v)
      if (paid) paid.r = r
      return false
    } finally { release() }
  }
  /**
   * The one way for a route whose answer comes from memory (apps/answer-first.mjs): `gate` charges the call or takes its
   * payment, `write` is the route's own code with a HeldAnswer for its response. A call that brings a payment has its
   * answer made before it is taken; every other call has it made after the gate, as before. A refusal or a fault gives a
   * key's or a pass's units back (giveBack).
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {(o: { refuses: () => Promise<boolean>, charge: object }) => Promise<boolean>} gate  true when it has answered
   * @param {(out: any) => unknown} write
   */
  async function answerThenCharge (req, res, gate, write) {
    const first = answerFirst({ make: () => heldAnswer(write), refused: (a) => a.refused })
    const charge = {}
    if (await gate({ refuses: first.refuses, charge })) return
    let a
    try { a = await first.answer() } catch (e) { giveBack(req, charge); throw e }
    if (a.refused) giveBack(req, charge, a.status)
    return send(carry5xx(a, res), ...a.sent)
  }
  const passFails = createFailTable({ now }) // client key -> { since, n }: failed purchases in the current window

  /**
   * Case events older than CASES_FREE_DAYS days (/api/history/cases): a valid partner key goes through; the x402 pass
   * no longer does (owner, 17.12: the archive is the 30-day key's, not sold for cents). Without a key, a 403 that says
   * where the rest is, never the older rows and never a silent shorter answer. Returns true when it has answered.
   */
  async function olderGate (req, res, cors, what) {
    // The case archive is the 30-day key's (owner, 17.12: not sold for cents): a partner key opens it, a pass does not.
    const k = signals.keys.fromRequest(req)
    if (k && k.ok) return false
    if (k && !k.ok) { send(res, k.status, { error: k.error }, undefined, { ...cors, 'cache-control': 'no-store' }); return true }
    olderRefused(res, cors, what)
    return true
  }
  /**
   * olderGate's 403 for a request with no key: what is asked needs a 30-day key, and where to get one.
   * @param {import('node:http').ServerResponse} res
   * @param {Record<string, string>} cors
   * @param {string} what
   */
  function olderRefused (res, cors, what) {
    send(res, 403, { error: `${what} need a 30-day key; the last ${CASES_FREE_DAYS} days are free`, free_window_days: CASES_FREE_DAYS, with_key: keyOnlyOf(keySale()) }, undefined, { ...cors, 'cache-control': 'no-store' })
  }
  /**
   * Whether /api/history/cases asks for events older than the free window: a since before it, or any until (walking the
   * archive back). Read after the query's own form is checked (apps/input-first.mjs).
   * @param {URLSearchParams} q
   * @returns {boolean}
   */
  function olderCasesAsked (q) {
    const since = q.get('since')
    return Boolean((since && Date.parse(since) < freeFloor(now())) || q.get('until'))
  }

  /**
   * GET /api/key30: the 402 that asks exactly 50 USDC; with a payment, the module settles it as the key30 offer,
   * and only a confirmed settlement writes the key (apps/stocks-key-sale.mjs), shown once in this answer and never logged.
   */
  async function routeKey30 (req, res) {
    const cors = { 'access-control-allow-origin': '*' }
    const noStore = { ...cors, 'cache-control': 'no-store' }
    const sale = keySale()
    if (!sale) return send(res, 404, { error: 'the 30-day key is not on sale on this server; write to hello@proofofstock.com' }, undefined, cors)
    // The one payment path (passGate, purchaseOrUnknown): the offer, the cap of failed payments, and every refusal.
    // The buyer's connection, watched from the start: a settlement can take seconds, and a buyer who reloaded or lost the
    // connection meanwhile would be handed a key nobody receives (and its finish noted as delivered). Gone, no key is
    // written: the same payment, asked again, writes it then (coordinator audit, 18.12, found in the Base Sepolia run).
    let gone = false
    res.once('close', () => { if (!res.writableFinished) gone = true })
    const paid = {}
    // The buyer's own name for this payment, if it sent one: 64 hex characters, else none (the module then binds the
    // payment to the address, as for a pass). Never logged.
    // Hex in either case; a header sent empty is a malformed claim, never "no claim" (coordinator audit, 18.12, fourth round).
    const claimSent = Object.prototype.hasOwnProperty.call(req.headers, KEY30_CLAIM_HEADER)
    const rawClaim = String(req.headers[KEY30_CLAIM_HEADER] ?? '').trim().toLowerCase()
    const claim = /^[0-9a-f]{64}$/.test(rawClaim) ? rawClaim : null
    // A claim sent and malformed is refused before any payment is read: sold without it, the buyer would lose the right
    // to ask again from another address without knowing (coordinator audit, 18.12, second round).
    if (claimSent && !claim) return send(res, 400, { error: 'X-POS-Claim must be 64 hex characters (32 random bytes of your own); nothing was taken', ...codeFields('bad_arguments') }, undefined, noStore)
    if (await passGate(req, res, { cors, why: `a 30-day key for exactly ${sale.usd} USDC, bound to the paying wallet`, named: 'key30', extensions: KEY30_BAZAAR, paid, spent: () => true, claim, bodyMore: { opens: KEY_OPENS_PASS, how_to_use: KEY30_HOW_TO_USE } })) return
    const r = paid.r
    // A module that settled something else is never answered with a key (a pass header on this route never gets here:
    // its amount is refused first).
    if (!r || r.offer !== 'key30' || !/^[0-9a-f]{32}$/.test(String(r.ref))) {
      log('[x402] ALERT /api/key30: the module answered ok without the key30 offer and its ref; no key written')
      return send(res, 500, { error: 'the payment module answered in a way this route does not know; no key was written. Write to hello@proofofstock.com' }, undefined, noStore)
    }
    // The buyer confirms it holds the key (a claimed payment only): the same payment, the same claim, the key sent back.
    const received = claim ? String(req.headers[KEY30_RECEIVED_HEADER] || '') : ''
    if (received) {
      let ok = false
      try { ok = confirmKey30Received({ dir: key30KeysDir, ref: r.ref, key: received, now: now() }) } catch (e) {
        log(`[x402] the 30-day key for ref ${r.ref} could not be noted as received: ${String(e && e.message || e).slice(0, 120)}`)
        return send(res, 503, { error: 'the key could not be noted as received right now; send the same request again in a minute', ...codeFields('unavailable'), ref: r.ref, retry_after_s: 60 }, undefined, { ...noStore, 'retry-after': '60' })
      }
      if (ok) log(`[x402] 30-day key for ref ${r.ref} received by the buyer`)
      return send(res, ok ? 200 : 409, ok ? { received: true, ref: r.ref, key_status: 'received' } : { error: 'that is not this payment\'s key', ...codeFields('refused'), key_status: 'not_this_key', ref: r.ref }, undefined, noStore)
    }
    if (gone || req.socket?.destroyed) {
      log(`[x402] 30-day key for ref ${r.ref} not written: the buyer's connection closed before the settlement answered; the same payment writes it`)
      return
    }
    let issued
    // A new key in place of one issued and not received: only when the buyer asks (X-POS-Reissue: 1).
    const reissue = String(req.headers[KEY30_REISSUE_HEADER] || '').trim() === '1'
    let reissueNonce = null
    // The wallet that paid, as the payment module recovered it from the payment's signature (its ledger entry, v1 or v2),
    // never re-read from the client's header (coordinator audit, 19.12): the key's sessions need it.
    // Lower-cased first: a checksum-cased address from the module is the same wallet (coordinator audit, 19.12, r6).
    const payerRaw = String(r.payer || '').toLowerCase()
    const payer = /^0x[0-9a-f]{40}$/.test(payerRaw) ? payerRaw : null
    // Settled, and the module named no payer: no key can be bound, and the money is taken. Said as such, with what the
    // buyer can do; the owner is told (the journal's ALERT). Asked again with the same payment, it is written once known.
    if (!payer) {
      log(`[x402] ALERT 30-day key not written for ref ${r.ref}: the payment module named no paying wallet after settling`)
      return send(res, 503, { error: 'your payment is settled and kept, and nothing more is taken, but the paying wallet could not be read, so no key was written. Ask again later with the same payment header (and the same X-POS-Claim), or write to hello@proofofstock.com with this ref; never pay again', ...codeFields('payment_unknown'), key_status: 'payer_unknown', ref: r.ref, retry_after_s: 300 }, undefined, { ...noStore, 'retry-after': '300' })
    }
    // A new key in place of one not received kills the earlier one: it is asked for with the paying wallet's signature,
    // never the claim alone (coordinator audit, 19.12). Without one, the answer is a challenge to sign.
    if (reissue) {
      // A wait, a freeze, a revoke or a key already shown is said before any signature is asked for or spent
      // (coordinator audit, 19.12, r6): the buyer never loses a signature to an answer that was known beforehand.
      let held = null
      try { held = key30ReissueHeld({ dir: key30KeysDir, ref: r.ref, now: now(), isFrozen: keySessions.isFrozen }) } catch (_) {}
      if (held) {
        const a = key30Answer(held, r.ref)
        return send(res, a.status, a.body, undefined, { ...noStore, ...(a.retryAfterS ? { 'retry-after': String(a.retryAfterS) } : {}) })
      }
      const nonce = String(req.headers['x-pos-reissue-nonce'] || ''), signature = String(req.headers['x-pos-reissue-signature'] || '')
      if (!nonce && !signature) {
        const c = keySessions.challenge({ kind: 'reissue', subject: r.ref, ip: clientIp(req) })
        if (!c.ok) return send(res, c.status, { error: c.error, ...codeFields('rate_limited'), key_status: c.key_status, ref: r.ref, retry_after_s: c.retry_after_s }, undefined, { ...noStore, 'retry-after': String(c.retry_after_s || 60) })
        return send(res, 401, { error: 'a new key for this payment is signed for by the wallet that paid: sign this message (personal_sign) and ask again with X-POS-Reissue-Nonce and X-POS-Reissue-Signature', ...codeFields('refused'), key_status: 'reissue_signature_required', ref: r.ref, nonce: c.nonce, message: c.message, expires_at: c.expires_at }, undefined, noStore)
      }
      const proof = keySessions.proveReissue({ ref: r.ref, payer, nonce, signature, ip: clientIp(req) })
      if (!proof.ok) return send(res, proof.status, { error: proof.error, ...codeFields(proof.status === 429 ? 'rate_limited' : 'refused'), key_status: proof.key_status, ref: r.ref, ...(proof.retry_after_s ? { retry_after_s: proof.retry_after_s } : {}) }, undefined, { ...noStore, ...(proof.retry_after_s ? { 'retry-after': String(proof.retry_after_s) } : {}) })
      reissueNonce = nonce
    }
    try { issued = issueKey30({ dir: key30KeysDir, ref: r.ref, now: now(), reissue, payer, isFrozen: keySessions.isFrozen, takenId: ownerKeyId }) } catch (e) {
      // A signed reissue that could not be written keeps its signature good for its five minutes: asked again, it works.
      if (reissueNonce) keySessions.release(reissueNonce)
      // The settlement stands; the key is written by the same header's retry. The journal names the ref, never a key.
      log(`[x402] ALERT 30-day key not written for ref ${r.ref}: ${String(e && e.message || e).slice(0, 120)}`)
      const a = key30NotWritten(r.ref)
      return send(res, a.status, a.body, undefined, { ...noStore, 'retry-after': '60' })
    }
    if ('notReceived' in issued) log(`[x402] 30-day key ${issued.id} for ref ${r.ref}: issued, not received; no new key unless the buyer asks`)
    if (reissueNonce && !('key' in issued)) keySessions.release(reissueNonce)
    // A replaced key keeps its id: what the earlier key opened ends now, and the count toward a freeze stays.
    if ('key' in issued && issued.reissued) keySessions.endSessions(issued.record.id)
    if ('key' in issued) {
      log(`[x402] 30-day key ${issued.record.id} ${issued.reissued ? 're-issued at the buyer\'s ask (the earlier one was not received)' : 'written'} for ref ${r.ref}, until ${issued.record.expires_at}`)
      // Delivered once the whole answer is handed to the connection; until then a retry of the same payment issues it again.
      const id = issued.record.id, keyHash = issued.record.hash
      // The keys lock may be held a moment by another purchase: a few tries, then an ALERT (the record stays "not
      // delivered", and only this buyer's same payment could replace it).
      // With a claim the buyer says when it has the key (above): a finish proves nothing then.
      if (!claim) res.once('finish', () => {
        if (gone) return
        const note = (left) => {
          try { markKey30Delivered({ dir: key30KeysDir, ref: r.ref, id, hash: keyHash, now: now() }) } catch (e) {
            if (left > 0) return setTimeout(() => note(left - 1), 250).unref()
            log(`[x402] ALERT 30-day key ${id} for ref ${r.ref} delivered, not noted: ${String(e && e.message || e).slice(0, 120)}`)
          }
        }
        note(8)
      })
    }
    const a = key30Answer(issued, r.ref)
    return send(res, a.status, a.body, undefined, { ...noStore, ...(a.retryAfterS ? { 'retry-after': String(a.retryAfterS) } : {}) })
  }

  /**
   * POST /api/key30/session (apps/stocks-key-session.mjs): the 30-day key in X-POS-Key; no body is a challenge to sign,
   * { nonce, signature } a session from the wallet that paid. The key alone opens nothing else. Never logs a key,
   * a token or an address.
   */
  async function routeKey30Session (req, res) {
    const cors = { 'access-control-allow-origin': '*' }
    const noStore = { ...cors, 'cache-control': 'no-store' }
    if (!key30KeysDir) return send(res, 404, { error: 'this server holds no 30-day keys' }, undefined, cors)
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed: POST the key in X-POS-Key' }, undefined, { ...cors, allow: 'POST' })
    keySessions.retryFreezes()
    const k = signals.keys.recordOf(req.headers[signals.keys.header])
    if (!k.ok) return send(res, k.status, { error: k.error, ...codeFields('refused'), ...(k.key_status ? { key_status: k.key_status } : {}) }, undefined, noStore)
    if (!isBoundKey(k.record)) return send(res, 400, { error: 'this key is not a 30-day key bought here: it needs no session', ...codeFields('bad_arguments') }, undefined, noStore)
    if (!hasPayer(k.record)) return send(res, 403, { error: NO_PAYER_ERROR, ...codeFields('refused'), key_status: 'no_payer_on_record' }, undefined, noStore)
    const b = await readJsonBody(req, 4096)
    if (b.status) return send(res, b.status, { error: b.error, ...codeFields('bad_arguments') }, undefined, noStore)
    const j = b.json && typeof b.json === 'object' && !Array.isArray(b.json) ? b.json : {}
    // `client`: the caller's own name for itself, signed inside the challenge, so its renewals from another address (dual
    // stack, rotating egress) are never counted as a takeover (outside review, 19.12, r7). Without one, the address is.
    const client = j.client == null ? null : String(j.client)
    if (j.nonce == null && j.signature == null) {
      const c = keySessions.challenge({ kind: 'session', subject: k.record.id, ip: clientIp(req), client })
      if (!c.ok) return send(res, c.status, { error: c.error, ...codeFields(c.status === 400 ? 'bad_arguments' : 'rate_limited'), key_status: c.key_status, ...(c.retry_after_s ? { retry_after_s: c.retry_after_s } : {}) }, undefined, { ...noStore, ...(c.retry_after_s ? { 'retry-after': String(c.retry_after_s) } : {}) })
      delete c.ok
      return send(res, 200, { ...c, sign_with: 'personal_sign (EIP-191), from the wallet that paid for this key', then: `POST ${KEY30_SESSION_PATH} again with the key and { "nonce", "signature"${client ? ', "client"' : ''} }` }, undefined, noStore)
    }
    const s = keySessions.open({ record: k.record, nonce: j.nonce, signature: j.signature, ip: clientIp(req), network, client })
    if (!s.ok && s.key_status === 'busy') return send(res, 503, { error: s.error, ...codeFields('unavailable'), key_status: 'busy', retry_after_s: 60 }, undefined, { ...noStore, 'retry-after': '60' })
    if (!s.ok) return send(res, s.status, { error: s.error, ...codeFields(s.status === 429 ? 'rate_limited' : 'refused'), key_status: s.key_status, ...(s.retry_after_s ? { retry_after_s: s.retry_after_s } : {}) }, undefined, { ...noStore, ...(s.retry_after_s ? { 'retry-after': String(s.retry_after_s) } : {}) })
    log(`[key30] session started for key ${k.record.id}${s.takeover ? ', taken over from another client' : s.replaced ? ', the earlier one replaced' : ''}`)
    return send(res, 200, { session: s.session, header: 'X-POS-Key', expires_at: s.expires_at, valid_s: Math.round(KEY30_SESSION_MS / 1000), replaced: s.replaced, takeover: s.takeover, takeovers_left: s.takeovers_left, one_consumer: 'a new session ends this one' }, undefined, noStore)
  }

  /** GET /api/history/series: checked whole before any payment, then a pass with credits left, then the answer. */
  async function routeSeries (req, res, url) {
    const cors = { 'access-control-allow-origin': '*' }
    const noStore = { ...cors, 'cache-control': 'private, no-store' }
    // Credits belong to a pass by its end time: a payment module that cannot say when a pass ends cannot sell them.
    if (!x402.enabled || typeof x402.passUntil !== 'function') return send(res, 404, { error: 'the history series is sold with paid passes, which are not enabled on this server' }, undefined, cors)
    // A key sent and refused: its 401 or 403 before any offer or payment (keyRefused). Resolved once for the route.
    const sentKey = signals.keys.fromRequest(req)
    if (keyRefused(req, res, cors, sentKey)) return
    // A malformed query: refused before any payment, as always, and charged as every refusal answered before the gate
    // (earlyAllowed): nothing to a key, nothing on a pass, one unit of the free minute otherwise, so malformed series
    // queries are not free to send without end. The gate answers first only what it must (a malformed on-behalf-of header
    // with a key).
    const refuseSeries = async (status, body) => { if (earlyAllowed(req, res, 1) || !(await limitGate(req, res, { units: 1, cors, keyRead: sentKey, noPay: true }))) return send(res, status, body, undefined, cors) }
    const parsed = parseSeriesQuery(url.searchParams, { chains: Object.keys(CHAINS), now: now() })
    if (parsed.status) {
      // An x402 catalogue (x402scan, 17.12) probes a paid route with no query at all and lists it only if the 402 comes
      // first. So a request with no payment attached and no live pass gets the offer, with a fixed hint (never the
      // query's own text: the reason rides in the PAYMENT-REQUIRED header, outside review); one that carries a payment
      // or holds a pass still gets the 400 that names what is wrong, and nothing is taken for it.
      // passGate lets a live pass through, and with offerOnly it takes no payment: a pass holder or a payer gets the 400.
      // Only the bare probe (no query parameter at all) gets the offer: a question that is asked and malformed gets its
      // 400 first, so no client pays for a request that could only ever be refused (outside review, 17.12).
      if ([...url.searchParams.keys()].length === 0 && !keyOpening(req, sentKey) && await passGate(req, res, { cors, why: `the history series is paid: a pass buys ${seriesBudget.perPass} series credits; ask with chain, token and from (/openapi.json)`, extensions: SERIES_BAZAAR, brief: true, offerOnly: true })) return
      return refuseSeries(parsed.status, { error: parsed.error })
    }
    const pre = series.precheck(parsed, now())
    if (pre.status) return send(res, pre.status, { error: pre.error }, undefined, { ...cors, ...(pre.status === 503 ? { 'retry-after': '300' } : {}) })
    const q = { ...parsed, to: pre.to, cost: pre.cost }
    // The day's older token-days, reserved before anything is paid and given back unless the answer is served.
    const release = seriesOld.reserve(pre.old, keyOpening(req, sentKey) ? `key:${keyOpening(req, sentKey).id}` : clientKey(clientIp(req)))
    if (!release) return send(res, 429, { error: `today's share of History older than the last ${SERIES_FRESH_DAYS} days is sold out, for all buyers or for this address or key; it opens again at 00:00 UTC, and the last ${SERIES_FRESH_DAYS} days are still sold. Nothing was taken`, ...codeFields('rate_limited') }, undefined, { ...noStore, ...cors, 'retry-after': String(Math.ceil((864e5 - now() % 864e5) / 1000)) })
    let served = false
    try { served = await sellSeries(req, res, { cors, noStore, sentKey, q }) } finally { if (!served) release() }
  }
  /** The paid part of routeSeries; true only when the series itself was sent. */
  async function sellSeries (req, res, { cors, noStore, sentKey, q }) {
    // A key opens History as a pass does (owner, 22.12): the same credits, named by the key and a window on the clock
    // (apps/key-opens.mjs), not by an address and a pass's end. The window is fixed for this request, so its check and its
    // spend name the same credits. A valid key without the opt-in goes the pass's way; a refused one was answered above.
    // The credits live in this process: a restart fills a key's window again, as it does a pass's (accepted, 22.12).
    const opener = keyOpening(req, sentKey)
    const keyUntil = opener ? keySeriesUntil(now()) : 0
    const key = opener ? `key:${opener.id}` : clientKey(clientIp(req))
    const until = () => (opener ? keyUntil : x402.passUntil(key))
    // Built before a payment is taken for it (apps/answer-first.mjs), and before the credits are spent: an answer that
    // fails to build costs nothing of either.
    const made = answerFirst({ refused: (a) => (a === null ? 503 : 0), make: async () => {
      try { return await seriesAnswer({ store: series, history, anchorOf, query: q, now: now() }) } catch (e) { log(`[series] ${String(e && e.message || e).slice(0, 300)}`); return null }
    } })
    if (opener) {
      // Its credits for this window are spent: wait for the next, never a pass's 402 (a pass would not add to them).
      if (!seriesBudget.has(key, keyUntil, q.cost)) return send(res, 429, { error: `this key's History credits for these ${KEY_SERIES_WINDOW_MIN} minutes are spent; they come again at ${new Date(keyUntil).toISOString()}`, ...codeFields('rate_limited') }, undefined, { ...noStore, 'access-control-expose-headers': 'retry-after', 'retry-after': String(Math.max(1, Math.ceil((keyUntil - now()) / 1000))) })
    } else {
      const why = `the history series is paid: this request takes ${q.cost} of the ${seriesBudget.perPass} series credits a pass buys for ${x402.priceUsd} USDC`
      // Its 402 carries the Bazaar description of the call, as /api/pass's does: /openapi.json lists it as paid.
      if (await passGate(req, res, { cors, why, extensions: SERIES_BAZAAR, brief: true, spent: () => !seriesBudget.has(key, until(), q.cost), refuses: made.refuses, further: SERIES_UNITS })) return
    }
    const charge = {}
    if (await limitGate(req, res, { units: SERIES_UNITS, cors, keyRead: sentKey, charge, refuses: made.refuses })) return
    const body = await made.answer()
    if (!body) {
      giveBack(req, charge)
      return send(res, 503, { error: 'the series could not be read; no credits were spent' }, undefined, { ...noStore, 'retry-after': '60' })
    }
    // Two requests of one client at once may both pass the gate; only one spends the last credits.
    // A key whose window ran out while its answer was built: its own words, never the pass's (coordinator review, 22.12).
    if (!seriesBudget.take(key, until(), q.cost)) return opener
      ? send(res, 429, { error: KEY_SERIES_SPENT, ...codeFields('rate_limited') }, undefined, { ...noStore, 'access-control-expose-headers': 'retry-after', 'retry-after': '1' })
      : send(res, 429, { error: PASS_NO_CREDITS, ...codeFields('pass_no_credits') }, undefined, { ...noStore, 'retry-after': '1' })
    body.credits = { cost: q.cost, left: seriesBudget.left(key, until()), per_pass: seriesBudget.perPass }
    // Paid: never shared by a cache, at the edge or anywhere else.
    send(res, 200, body, undefined, noStore)
    return true
  }

  /** The tools whose answer asks a node or a quote source: before a payment only their first steps are run. */
  const MCP_COSTLY = new Set(['simulate_buy', 'check_before_buy', 'scan_wallet'])
  /** The refusal such a tool would give a paid caller from memory alone, or null. The arguments passed precheck. */
  async function mcpLook (msg, ip, seen) {
    const args = mcp.argumentsOf(msg)
    if (canonicalTool(msg.params.name) === 'scan_wallet') return scanForAgent(parseScan({ wallet: args.wallet, chain: args.chain }).input, { client: clientKey(ip), paid: true, source: 'mcp', look: true })
    return canonicalTool(msg.params.name) === 'simulate_buy' ? simulateOf(args, { ip, look: true, seen }) : checker.look(withoutSigned(args), { ip, seen })
  }
  async function routeMcp (req, res) {
    const startedAt = now() // simulate_buy's deadline runs from here, before the rate gate
    if (req.method === 'OPTIONS') return send(res, 204, '', 'text/plain', MCP_HEADERS)
    // A person who opens the MCP address in a browser is sent to the page's section on connecting an agent; an MCP
    // client probing for an event stream (Accept: text/event-stream) gets the 405 the spec asks for.
    const accept = String(req.headers.accept || '')
    if (req.method === 'GET' && accept.includes('text/html') && !accept.includes('text/event-stream')) {
      return send(res, 302, '', 'text/plain', { location: publicOrigin + publicPath + '/#mcp', 'cache-control': 'no-store' })
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'POST one JSON-RPC message; this server offers no SSE stream' }, undefined, { ...MCP_HEADERS, allow: 'POST, OPTIONS' })
    // Metered first, paid last (pentest, 14.12, and the outside audit of its fix). The rate gate counts the request before
    // its body is read, so a client past its minute is answered without it, and a malformed request costs a unit as any
    // other. A payment that comes with a refused request is held: it is taken only once the request has passed every
    // check below, so nobody pays and is then told 415, 400 or 413. The body read is bounded by MCP_MAX_BODY.
    const who = {}
    const gate = await limitGate(req, res, { mcp: true, headers: MCP_HEADERS, who, payLater: true })
    if (gate === true) return
    // A JSON-RPC message is JSON. Anything else is 415 (external audit, 12.11): text/plain and form bodies are what a
    // browser can send from another site without asking first.
    if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) return send(res, 415, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Content-Type must be application/json' } }, undefined, MCP_HEADERS)
    // Streamable HTTP: a client names the protocol version it negotiated; one this server does not speak is a 400.
    const pv = req.headers['mcp-protocol-version']
    if (pv && !SUPPORTED_VERSIONS.includes(String(pv))) return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: `unsupported MCP-Protocol-Version ${String(pv).slice(0, 40)}; this server speaks ${SUPPORTED_VERSIONS.join(', ')}` } }, undefined, MCP_HEADERS)
    const chunks = []
    let size = 0
    for await (const c of req) { size += c.length; if (size > MCP_MAX_BODY) return send(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'request too large' } }, undefined, MCP_HEADERS); chunks.push(c) }
    const raw = Buffer.concat(chunks).toString('utf8')
    // Not JSON, a batch, not JSON-RPC 2.0, a bad id or method: the same 400 mcp.handle gives, before any gate.
    // Parsed once: the shape check, the refusals below, the units, the handler and the analytics row read this message.
    const parsed = mcpMessage(raw)
    const shape = parsed.shape
    if (shape) return send(res, shape.status, shape.json, undefined, MCP_HEADERS)
    const msg = parsed.msg
    // The payment's trigger and the pass's use name the tool, never its arguments: a tool this server has, else `other`.
    if (msg && typeof msg.method === 'string') {
      const tool = msg.method === 'tools/call' ? canonicalTool(msg.params?.name) : null
      req[PAY_ROUTE] = msg.method === 'tools/call' ? 'mcp:' + (MCP_TOOLS.includes(tool) ? tool : 'other') : MCP_METHODS.includes(msg.method) ? 'mcp:' + msg.method : 'mcp:other'
    }
    // A tool call refused whatever happens (an unknown tool, arguments its schema or the tool's own parser refuses) is
    // answered before a held payment is taken: nobody pays to be told the call was wrong (outside review, 15.12; the
    // parser's refusals since 26.12).
    // A batch verify is several lookups: it counts one unit per ADDRESSES_PER_UNIT addresses beyond the first ADDRESSES_PER_UNIT.
    const extra = batchUnits(msg, { signedOn: signedVerdicts.on, argumentsOf: mcp.argumentsOf }) - 1
    const reply = ({ status, json }) => {
      if (status < 400) analytics.mcp(clientIp(req), req.headers, msg, mcp.toolNames, json)
      return json == null ? send(res, status, '', 'text/plain', MCP_HEADERS) : send(res, status, json, undefined, MCP_HEADERS)
    }
    // Before the call's further units as well, which are the ones a client with a unit left would pay for, and whatever
    // word the chain was asked by (outside review, 27.12). A chain served for verify alone says here what it cannot answer.
    if (typeof gate === 'function' || extra > 0) {
      const refused = mcp.precheck(msg)
      if (refused) {
        // On the free minute a refused call costs what it did, further units and all, when there is room for them: no key and
        // no pass is charged for them, and nobody is shown an offer.
        // A caller past its minute is answered from its allowance of such refusals (askedUntaken).
        if (typeof gate === 'function') {
          const a = await askedUntaken(res, clientKey(clientIp(req)), 1 + extra, async () => 400)
          if (a.waitS) { limitLog.freeRefused(clientKey(clientIp(req)), 1 + extra, RATE.perMinute); return sendUntaken(res, a.waitS, { mcp: true, id: msg.id, headers: MCP_HEADERS }) }
        } else if (extra > 0 && !paidOf(clientKey(clientIp(req)), who.partner === true)) limited(clientIp(req), extra)
        return reply(refused)
      }
    }
    // A notification, or a client's answer to us, is never answered: nothing is paid or charged for it beyond its own unit.
    if (msg.id === undefined || msg.method === undefined) return reply({ status: 202, json: null })
    const charge = {}
    const seen = {}
    const answer = (given = null) => mcp.handle(raw, { ip: clientIp(req), charge, startedAt, partner: who.partner === true, partnerId: who.partnerId ?? null, given, seen, msg })
    // `seen.refused`: a 200 of simulate_buy or check_before_buy that gives nothing (refusedAs).
    const refusal = (a) => toolRefusedAs(a.json) || (seen.refused ?? 0)
    // The answer first, then the payment (apps/answer-first.mjs), whether the call's own unit takes it or its further ones:
    // whole for a tool that answers from memory, its first steps for one that asks a node.
    const costly = msg.method === 'tools/call' && MCP_COSTLY.has(canonicalTool(msg.params?.name))
    const first = answerFirst({ make: () => answer(), refused: refusal, look: !costly ? null : async () => {
      const refused = mcp.precheck(msg)
      if (refused) return refused
      const found = await mcpLook(msg, clientIp(req), seen)
      return found ? answer(found) : null
    } })
    if (typeof gate === 'function' && await gate({ refuses: first.refuses, further: extra, id: msg.id })) return
    if (extra > 0 && await limitGate(req, res, { units: extra, mcp: true, headers: MCP_HEADERS, charge, countOnBehalf: false, refuses: first.refuses, id: msg.id })) return
    const made = await first.answer()
    // A refused call costs a key or a pass its own unit, taken before its body was read, and none of its further ones.
    if (refusal(made)) giveBack(req, charge)
    return reply(made)
  }

  /**
   * GET /api/simulate without a wallet, POST /api/simulate with one (docs/simulate-buy-tz.md §1, §5.3). The wallet never
   * travels in a URL: the web server writes the request line to its log, so a GET that carries one is refused with the
   * reason, and a POST body (at most SIMULATE_MAX_BODY, JSON) is not logged by the proxy or by us.
   */
  const SIMULATE_MAX_BODY = 1024
  const SIM_HEADERS = Object.freeze({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'cache-control': 'no-store' })
  // The routes whose answer decides about a token: their row carries the answer's verdict classes (apps/stocks-analytics.mjs).
  const VERDICT_ROUTES = new Set(['verify', 'passport', 'check', 'simulate'])
  /** One api row for a program's request, after the answer; a verdict route's row with what the answer said. */
  function countUse (req, res, route, n = 1) {
    if (VERDICT_ROUTES.has(route)) res.countVerdicts = true
    res.once('finish', () => { if (res.statusCode < 400) analytics.api(clientIp(req), req.headers, route, n, res.verdicts || null) })
  }

  /**
   * /api/simulate's refusal of a request's form (a wallet in the URL, a POST with a query, a body that is not JSON or
   * over its cap, arguments its parser refuses), counted by the rule of every refusal answered before the gate
   * (earlyAllowed): one unit of the free minute for a client with neither a key nor a live pass, while room is left there;
   * nothing charged to a key, nothing counted on a pass; never a 402 and never a payment taken. Until 26.12 these were
   * answered without being counted at all (review of #790). A key the server refuses, or a malformed on-behalf-of header
   * sent with a key, is now answered first with its own 401, 403 or 400 by the gate, as on the other routes that refuse
   * before the gate; before, such a request got the form's refusal. Every other refusal's answer is unchanged. The key is
   * read once and handed to the gate (keyRead), and the gate is asked with noPay, so a later change to earlyAllowed can
   * never turn a refusal into the pass's 402 or a payment taken.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {number} status
   * @param {object} body
   * @returns {Promise<unknown>}
   */
  async function refuseSimulate (req, res, status, body) {
    const pk = signals.keys.fromRequest(req)
    if (earlyAllowed(req, res, 1, pk) || !(await limitGate(req, res, { units: 1, cors: SIM_HEADERS, keyRead: pk, noPay: true }))) return send(res, status, body, undefined, SIM_HEADERS)
  }

  async function routeSimulate (req, res, url) {
    const startedAt = now() // the answer's deadline runs from the request's arrival, before the rate gate
    if (req.method === 'OPTIONS') return send(res, 204, '', 'text/plain', SIM_HEADERS)
    let raw
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (url.searchParams.has('wallet')) return refuseSimulate(req, res, 400, { error: WALLET_IN_URL })
      raw = Object.fromEntries(url.searchParams)
    } else if (req.method === 'POST') {
      if (url.search) return refuseSimulate(req, res, 400, { error: 'POST the arguments as a JSON body, with nothing in the URL' })
      const b = await readJsonBody(req, SIMULATE_MAX_BODY)
      if (b.status) return refuseSimulate(req, res, b.status, { error: b.error })
      raw = b.json
    } else return send(res, 405, { error: 'method not allowed' }, undefined, { ...SIM_HEADERS, allow: 'GET, HEAD, POST, OPTIONS' })
    const p = parseSimulate(raw, { fromText: true })
    if (p.error) return refuseSimulate(req, res, 400, bodyWithFix('simulate_buy', 400, { error: p.error }))
    // The arguments are checked above, before the limiter: a malformed request is a 400 and never reaches the limiter's
    // payment path (where passes are on, a client over the free minute may buy one there, as on every route). Each such
    // refusal is counted on the free minute by refuseSimulate, as every refusal answered before the gate is; a refused
    // key or a malformed on-behalf-of header with a key gets its own 401, 403 or 400 first.
    const charge = {}
    const who = {}
    // A payment sent with the call is taken only when the first steps of the answer, from memory, do not refuse it.
    const seen = {}
    const first = answerFirst({ refused: refusedAs, look: () => simulateOf(raw, { fromText: true, ip: clientIp(req), look: true, seen }), make: () => simulateOf(raw, { fromText: true, ip: clientIp(req), charge, startedAt, partner: who.partner === true, partnerId: who.partnerId ?? null, seen }) })
    if (await limitGate(req, res, { units: simulateUnits(p.input), cors: SIM_HEADERS, charge, who, refuses: first.refuses })) return
    const r = await first.answer()
    if (refusedAs(r)) giveBack(req, charge, refusedAs(r))
    return send(carry5xx(r, res), r.status, withNextBody('simulate_buy', r, p.input), undefined, { ...SIM_HEADERS, ...(r.headers || {}) })
  }

  /**
   * POST /api/scan: the wallet scan behind /scan (apps/stocks-wallet-scan.mjs). The wallet travels in a JSON body only,
   * never a URL, and is in no answer line, log line or visit row; only its last four hex characters are counted
   * (keepScan). The answer is a stream of JSON lines written as the work happens. A scan is free: past the free minute it is a 429 to wait, never a 402 to pay, whatever passes are sold
   * here (the visitor is a person with a browser, not an agent with a wallet to pay from).
   */
  const SCAN_HEADERS = Object.freeze({ 'cache-control': 'no-store' })
  async function routeScan (req, res, url) {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST {"wallet":"0x…","chain":"base"} as a JSON body' }, undefined, { ...SCAN_HEADERS, allow: 'POST' })
    if (url.search) return send(res, 400, { error: 'send the wallet in a JSON body, with nothing in the URL' }, undefined, SCAN_HEADERS)
    const b = await readJsonBody(req, SCAN_MAX_BODY)
    if (b.status) return send(res, b.status, { error: b.error }, undefined, SCAN_HEADERS)
    const p = parseScan(b.json)
    if (p.error) return send(res, 400, { error: p.error, code: 'bad_request' }, undefined, SCAN_HEADERS)
    const charge = {}
    if (limited(clientIp(req), SCAN_UNITS, charge)) return send(res, 429, { error: 'a scan reads the chain for you, and a few a minute are free; wait a minute and scan again', code: 'rate_limited', retry_after_s: 60 }, undefined, { ...SCAN_HEADERS, 'retry-after': '60' })
    const key = clientKey(clientIp(req)), paid = paidOf(key, false), took = {}
    const capped = dailyGate(key, p.input.wallet, paid, took)
    if (capped) { refund(charge, SCAN_UNITS); return send(res, 429, capped.body, undefined, { ...SCAN_HEADERS, 'retry-after': String(capped.retryS) }) }
    // Streamed as it is read: nginx must not hold it back (X-Accel-Buffering), and nothing may keep it.
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'application/x-ndjson; charset=utf-8', 'x-robots-tag': 'noindex', 'x-accel-buffering': 'no', ...SCAN_HEADERS })
    const emit = (o) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(o) + '\n') }
    try {
      const sum = await walletScan.run({ ...p.input, client: key, paid }, emit)
      keepScan(p.input, 'site', sum)
      // No chain scanned (busy, its lists or its node): the units go back, as the program's scan gives them back, and
      // the wallet leaves the day's count.
      if (Object.values(sum.chains).every((c) => c.error)) { refund(charge, SCAN_UNITS); dailyGiveBack(key, p.input.wallet, took) }
    } catch (_) {
      log('[scan] failed')
      dailyGiveBack(key, p.input.wallet, took)
      emit({ t: 'done', error: 'scan_failed' })
    }
    res.end()
  }

  /**
   * POST /api/scan_wallet: the wallet scan for a program, one JSON answer (scanForAgent). The wallet travels in a JSON
   * body only: a URL is written to the web server's request log, so a GET that carries one is refused with the reason
   * and nothing in the URL is said back. Metered like every API route (limitGate): SCAN_UNITS of the free minute, then a
   * pass where passes are sold, or a partner key.
   */
  const SCAN_API_HEADERS = Object.freeze({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS', 'cache-control': 'no-store' })
  const SCAN_IN_URL = 'the wallet is never read from a URL (a URL is written to request logs): POST {"wallet":"0x…","chain":"base"} as a JSON body'
  async function routeScanWallet (req, res, url) {
    if (req.method === 'OPTIONS') return send(res, 204, '', 'text/plain', SCAN_API_HEADERS)
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (url.searchParams.has('wallet') || url.searchParams.has('address')) return send(res, 400, { error: SCAN_IN_URL, ...codeFields('bad_arguments') }, undefined, SCAN_API_HEADERS)
      return send(res, 405, { error: `POST {"wallet":"0x…","chain":"base"} as a JSON body; chain may be ${chainsFor('wallet_scan').join(', ')} or both` }, undefined, { ...SCAN_API_HEADERS, allow: 'POST, OPTIONS' })
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' }, undefined, { ...SCAN_API_HEADERS, allow: 'POST, OPTIONS' })
    if (url.search) return send(res, 400, { error: SCAN_IN_URL, ...codeFields('bad_arguments') }, undefined, SCAN_API_HEADERS)
    const b = await readJsonBody(req, SCAN_MAX_BODY)
    if (b.status) return send(res, b.status, { error: b.error }, undefined, SCAN_API_HEADERS)
    const p = parseScan(b.json)
    if (p.error) return send(res, 400, { error: p.error, ...codeFields('bad_arguments') }, undefined, SCAN_API_HEADERS)
    const charge = {}
    const who = {}
    const refusedScan = (r) => send(res, r.status, { ...r.body, action: 'ask_again_later' }, undefined, { ...SCAN_API_HEADERS, 'retry-after': '60' })
    // Lists not read, no node, or the scans' node calls of the minute spent: said before a payment is taken for the scan.
    let early = null
    if (await limitGate(req, res, { units: SCAN_UNITS, cors: SCAN_API_HEADERS, charge, who, refuses: async () => (early = await scanForAgent(p.input, { client: clientKey(clientIp(req)), paid: true, look: true }))?.status ?? 0 })) return
    if (early) return refusedScan(early)
    let r
    const key = clientKey(clientIp(req)), paid = paidOf(key, who.partner), took = {}
    const capped = dailyGate(key, p.input.wallet, paid, took)
    if (capped) { refund(charge, SCAN_UNITS); return send(res, 429, capped.body, undefined, { ...SCAN_API_HEADERS, 'retry-after': String(capped.retryS) }) }
    try { r = await scanForAgent(p.input, { charge, client: key, paid, onNoAnswer: () => dailyGiveBack(key, p.input.wallet, took), keyId: who.partner === true && typeof who.partnerId === 'string' ? who.partnerId : null }) } catch (_) {
      log('[scan_wallet] failed')
      refund(charge, SCAN_UNITS)
      dailyGiveBack(key, p.input.wallet, took)
      return send(res, 503, { error: 'the scan failed; try again in a minute', ...codeFields('unavailable') }, undefined, { ...SCAN_API_HEADERS, 'retry-after': '60' })
    }
    if (r.status !== 200) return refusedScan(r)
    return send(res, r.status, { summary: r.lead, ...r.body }, undefined, SCAN_API_HEADERS)
  }

  /**
   * The Telegram bot's wallet watch (scripts/stocks/wallet-watch.mjs, owner 22.12), two routes for a process on this
   * host only: a caller whose peer is the loopback and who sent no X-Real-IP or X-Forwarded-For. nginx sets X-Real-IP on
   * every request it passes here (deployment/nginx), so nothing from outside reaches them; to anyone else they are a
   * plain 404, as an unknown path.
   *   POST WATCH_PATH/scan     {"wallet","chain"}: the scan /api/scan_wallet answers, not metered (the bot caps its own
   *                            scans an hour, WATCH_SCANS_PER_HOUR), not kept in the scan log (it is no visitor's scan),
   *                            within the scans' node budget as client "wallet-watch", and its node calls counted under
   *                            their own service name (scripts/lib/rpc-usage.mjs asService), so the watch's share shows.
   *   GET  WATCH_PATH/signals  the live signal feed (cursor, types, limit), as a partner reads it: from memory, no node call.
   * The wallet is in no log line here: a failure is logged as fixed words.
   */
  const localCaller = (req) => {
    const peer = req[PEER] ?? req.socket?.remoteAddress ?? ''
    return /^(::ffff:)?127\.0\.0\.1$|^::1$/.test(peer) && req.headers['x-real-ip'] == null && req.headers['x-forwarded-for'] == null
  }
  async function routeWatch (req, res, url, sub) {
    const noStore = { 'cache-control': 'no-store' }
    if (!localCaller(req)) return send(res, 404, { error: 'not found' })
    if (sub === '/scan') {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' }, undefined, { ...noStore, allow: 'POST' })
      if (url.search) return send(res, 400, { error: SCAN_IN_URL, ...codeFields('bad_arguments') }, undefined, noStore)
      const b = await readJsonBody(req, SCAN_MAX_BODY)
      if (b.status) return send(res, b.status, { error: b.error }, undefined, noStore)
      const p = parseScan(b.json)
      if (p.error) return send(res, 400, { error: p.error, ...codeFields('bad_arguments') }, undefined, noStore)
      let r
      try { r = await asService(WATCH_SERVICE, () => scanForAgent(p.input, { client: WATCH_SERVICE, keep: false })) } catch (_) {
        log('[watch] scan failed')
        return send(res, 503, { error: 'the scan failed; try again later', ...codeFields('unavailable') }, undefined, { ...noStore, 'retry-after': '60' })
      }
      return send(res, r.status, r.body, undefined, noStore)
    }
    if (sub === '/signals') {
      if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' }, undefined, { ...noStore, allow: 'GET' })
      const q = url.searchParams
      const r = signals.feed({ cursor: q.get('cursor'), types: q.get('types'), limit: q.get('limit') }, 'watch')
      return send(res, r.status, r.body, undefined, noStore)
    }
    return send(res, 404, { error: 'not found' })
  }

  const routeCheck = createCheckRoute({ checker, limitGate, readJsonBody, send, clientIp, now, signed: signedVerdicts.on ? signCheckAnswer : null, giveBack, early: earlyAllowed, refusalGate })

  // The home page's amount field asks it, switch or no switch.
  const routeTerminalCheck = createFieldRoute({ checker, send, clientIp, clientKey, now, log })

  /** /api/list/<hash>, past the gate: the list by its hash, or why there is none. `lm`: the route's match. */
  function listAnswer (res, lm) {
    const hit = listByHash(lm[1])
    if (!hit) return send(res, 404, { error: 'no list with this hash: neither read recently nor in the archive' }, undefined, { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=60' })
    const bytes = listBytes(hit.canonical, lm[1])
    if (!bytes) { log(`[list] ${hit.chain} ${lm[1]}: the stored list does not hash to its name`); return send(res, 500, { error: 'internal error' }, undefined, { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }) }
    // The chain this list is from, in a header: the body is the hashed list itself, and a receipt check needs to know a
    // Robinhood list from a Base one (evm/core/stocks/receipt.mjs LIST_CHAIN_HEADER, outside review, 24.11).
    const imm = { 'access-control-allow-origin': '*', 'access-control-expose-headers': LIST_CHAIN_HEADER, [LIST_CHAIN_HEADER]: hit.chain, 'cache-control': 'public, max-age=31536000, immutable', 'x-robots-tag': 'noindex' }
    return lm[2] ? send(res, 200, bytes.addresses, 'text/plain; charset=utf-8', imm) : send(res, 200, bytes.body, 'application/json; charset=utf-8', imm)
  }

  /**
   * A batch /verify, past its own checks and the gate: every result against one read of the list, or why there is none.
   * `ahead`: the answers verifyOnlyLook has already worked out, or null.
   */
  async function verifyBatchAnswer (res, { c, list, big, signedAsk, nonce, cors, ahead }) {
    // One registry snapshot for the whole batch and its one proof.
    const reg = registries.get(c)
    const results = []
    for (const [i, a] of list.entries()) {
      const r = ahead ? ahead[i] : verifyAny(c, a, reg)
      if (r.status === 'unavailable') return send(carry5xx(r, res), 503, r.body, undefined, { ...cors, 'cache-control': 'no-store', 'retry-after': '60' })
      // A chain verify does not serve is a bad request for the whole batch, never a result inside it.
      // Nor is an address refused only now, on a list read since the checks above.
      if (r.status === 'bad_chain' || r.status === 'bad_address') return send(res, 400, bodyWithFix('verify_stock_tokens', 400, r.body), undefined, { ...cors, 'cache-control': 'no-store' })
      results.push(r.body)
    }
    // Each result signed on its own: a statement names one token. Its fields go last, after the answer's own.
    if (signedAsk) { const sv = await signedVerdicts.forVerifyBodies(c, results, nonce, reg); for (let i = 0; i < results.length; i++) results[i] = { ...results[i], ...sv[i] } }
    const proof = proofAny(c, reg)
    // valid_until: the batch holds as long as its shortest answer (each result carries its own, and its fingerprint).
    const body = { chain: c, count: results.length, listed: results.filter((r) => r.listed).length, impostors: results.filter((r) => r.impostor).length, results, list_proof: proof, valid_until: earliestValidUntil(results.map((r) => r.valid_until)), market: marketBlock(now()) }
    // A paid batch is never shared by a cache: a "cache everything" rule at the edge would hand it to unpaid clients.
    return send(res, 200, withNextBody('verify_stock_tokens', { status: 200, body }, { chain: c }), undefined, { ...cors, 'cache-control': big || signedAsk ? 'private, no-store' : proof?.stale || results.some((x) => x.list_proof?.stale) ? 'no-store' : 'public, max-age=60' })
  }

  /** /verify of one address, past the gate. `ahead`: as verifyBatchAnswer's. */
  async function verifyOneAnswer (req, res, url, cors, ahead) {
    // A bare /verify, with no address at all, is mostly a person who clicked a link: still a 400, but one that shows
    // a working request and where the route is described (owner, 27.11). Every other request is answered as before.
    // Answered above, before the gate; kept here so the route reads whole.
    if (url.searchParams.get('address') == null) return send(res, 400, bareVerifyBody(), undefined, cors)
    const c = url.searchParams.get('chain')
    if (!verifies(c)) return send(res, 400, { error: `chain must be one of ${VERIFY_CHAINS.join(', ')}` }, undefined, { 'access-control-allow-origin': '*' })
    const reg = registries.get(c)
    const r = ahead ? ahead[0] : verifyAny(c, url.searchParams.get('address'), reg)
    if (r.status === 'bad_address' || r.status === 'bad_chain') return send(res, 400, bodyWithFix('verify_stock_tokens', 400, r.body), undefined, { 'access-control-allow-origin': '*' })
    if (r.status === 'unavailable') return send(carry5xx(r, res), 503, r.body, undefined, { 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'retry-after': '60' })
    const proof = proofAny(c, reg)
    // signed=1 (apps/signed-verdicts.mjs): only when this server signs. Its fields go after the answer's own, and a
    // signed answer is never shared by a cache: it names a time and the caller's nonce.
    const sa = signedAskOf(url.searchParams, signedVerdicts.on)
    if (sa.error) return send(res, 400, sa.error, undefined, { 'access-control-allow-origin': '*' })
    const signedFields = sa.ask ? (await signedVerdicts.forVerifyBodies(c, [r.body], sa.nonce, reg))[0] : null
    // receipt=1: a receipt of this check to keep (evm/core/stocks/receipt.mjs); scripts/receipt-check.mjs checks it later.
    // With attestations on (apps/eas-signer.mjs), the receipt also carries its EAS offchain attestation, made over the
    // receipt's own sha256 and left out of it; off, the answer is exactly what it was. Built here once, for a signed
    // answer and a plain one alike: the signed one had its own copy without the attestation and without the lists a
    // negative verdict rests on (audit of main, 23.12).
    const receiptOf = () => {
      const at = now()
      // A negative verdict rests on every issuer list read on the chain: with signing on, the receipt names each with
      // when it was read, so the attestation's list age is the oldest one's (evm/core/stocks/eas-attestation.mjs).
      const checked = new Set(r.body.registries_checked || [])
      const listsRead = easSigner?.on && !r.body.listed ? verdictListsOf(c).filter((l) => checked.has(`${l.issuer}:${c}`)).map((l) => ({ issuer: l.issuer, read_at: new Date(l.readAtMs).toISOString() })) : undefined
      return withAttestation(easSigner, makeReceipt({ body: r.body, proof: r.body.list_proof ?? proof, appVersion, at, listsRead }), at, clientKey(clientIp(req)), { coverage: r.body.coverage_verdict })
    }
    if (signedFields && url.searchParams.get('receipt') === '1') {
      const signed = receiptOf()
      return send(res, 200, { ...r.body, list_proof: r.body.list_proof ?? proof, receipt: signed.receipt, ...signed.extra, ...signedFields }, undefined, { 'access-control-allow-origin': '*', 'cache-control': 'no-store' })
    }
    if (signedFields) return send(res, 200, withNextBody('verify_stock_tokens', { status: 200, body: { ...r.body, list_proof: r.body.list_proof ?? proof, ...signedFields } }, { chain: c }), undefined, { 'access-control-allow-origin': '*', 'cache-control': 'private, no-store' })
    if (url.searchParams.get('receipt') === '1') {
      const signed = receiptOf()
      return send(res, 200, { ...r.body, list_proof: r.body.list_proof ?? proof, receipt: signed.receipt, ...signed.extra }, undefined, { 'access-control-allow-origin': '*', 'cache-control': 'no-store' })
    }
    const lp = r.body.list_proof ?? proof
    // A minute for every answer, listed or not (outside audit, 06.12): a shared cache held "listed" for 5 minutes after
    // the issuer took a token off, on top of the list's own read interval.
    return send(res, 200, withNextBody('verify_stock_tokens', { status: 200, body: { ...r.body, list_proof: lp } }, { chain: c }), undefined, { 'access-control-allow-origin': '*', 'cache-control': lp?.stale ? 'no-store' : 'public, max-age=60' })
  }

  async function route (req, res) {
    let url
    try { url = new URL(req.url, 'http://local') } catch (_) { return send(res, 404, { error: 'not found' }) }
    // Before the MCP handler, as Glama asks: a plain public GET, no authentication and no redirect.
    if (url.pathname === BASE_PATH + GLAMA_CLAIM_PATH) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' }, undefined, { allow: 'GET, HEAD' })
      return claim
        ? send(res, 200, { $schema: 'https://glama.ai/mcp/schemas/connector.json', claim }, undefined, { 'cache-control': 'public, max-age=60' })
        : send(res, 404, { error: 'not found' })
    }
    // 402index.io reads the hash of its claim token here, plain text, no redirect (its /verify page). A malformed hash
    // on the host is a 404, never served.
    if (url.pathname === BASE_PATH + INDEX402_PATH) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' }, undefined, { allow: 'GET, HEAD' })
      return INDEX402_HASH_RE.test(String(index402Hash || '').trim()) ? send(res, 200, String(index402Hash).trim().toLowerCase(), 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=60' }) : send(res, 404, { error: 'not found' })
    }
    // The verdict key file (docs/reference/signed-verdicts.md): the address that signs, only while this server signs. A
    // verifier caches it at most MAX_KEYSET_CACHE_S; it is served for less. Off, a plain 404, as before.
    if (url.pathname === BASE_PATH + KEYS_PATH && signedVerdicts.on) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' }, undefined, { allow: 'GET, HEAD' })
      return send(res, 200, signedVerdicts.keySet(), undefined, { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' })
    }
    if (url.pathname === BASE_PATH + '/mcp') return watched(faults, 'mcp', res, () => routeMcp(req, res))
    // Counted as they finish (apps/route-faults.mjs): an exception or a 5xx here is told by stp-health.
    // The bot's wallet watch: a process on this host only (routeWatch); a 404 to anyone else.
    if (url.pathname.startsWith(BASE_PATH + WATCH_PATH + '/')) return routeWatch(req, res, url, url.pathname.slice((BASE_PATH + WATCH_PATH).length))
    // The wallet scan (/scan): POST only, its own free allowance, never a payment.
    if (url.pathname === BASE_PATH + '/api/scan') return routeScan(req, res, url)
    // The same scan for a program: one JSON answer, metered like any API route. A row says a scan was asked, never of what.
    // A 30-day key's session (apps/stocks-key-session.mjs): a POST, so routed before the GET-only gate below.
    if (url.pathname === BASE_PATH + KEY30_SESSION_PATH) return routeKey30Session(req, res)
    if (url.pathname === BASE_PATH + '/api/scan_wallet') { if (req.method === 'POST') countUse(req, res, 'scan_wallet'); return routeScanWallet(req, res, url) }
    if (url.pathname === BASE_PATH + '/api/simulate') { if (req.method === 'GET' || req.method === 'POST') countUse(req, res, 'simulate'); return watched(faults, 'simulate', res, () => routeSimulate(req, res, url)) }
    if (url.pathname === BASE_PATH + CHECK_PATH) { if (req.method === 'GET' || req.method === 'POST') countUse(req, res, 'check'); return watched(faults, 'check_before_buy', res, () => routeCheck(req, res, url)) }
    // The new terminal's amount field: the same check under a count of its own, and no row in the usage counts, which are
    // of the API's callers.
    if (url.pathname === BASE_PATH + '/api/terminal_check') return watched(faults, 'check_before_buy', res, () => routeTerminalCheck(req, res, url))
    // The signal feed and its webhooks (apps/stocks-signals.mjs): before the GET-only rule, since webhooks take POST and DELETE.
    if (url.pathname === BASE_PATH + '/api/signals' || url.pathname.startsWith(BASE_PATH + '/api/signals/')) {
      return signals.route(req, res, url, url.pathname.slice(BASE_PATH.length), { send, limitGate, giveBack, passActive: (r) => x402.enabled && x402.passActive(clientKey(clientIp(r))) })
    }
    if (url.pathname.startsWith(BASE_PATH + '/api/agent-test')) {
      const out = await agentTest.handle(req.method, url.pathname.slice(BASE_PATH.length), () => readJsonBody(req), clientKey(clientIp(req)))
      if (out) { const [s, b, extra = {}, raw] = out; return raw ? send(res, s, b, 'application/json; charset=utf-8', extra) : send(res, s, b, undefined, extra) }
    }
    // The server card's CORS preflight (SEP-2127 lets a client send If-None-Match): before the GET-only rule.
    if (req.method === 'OPTIONS' && SERVER_CARD_PATHS.some((p) => url.pathname === BASE_PATH + p)) return send(res, 204, '', 'text/plain', SERVER_CARD_HEADERS)
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' }, undefined, { allow: 'GET, HEAD' })
    // A release that cannot read any issuer registry answers every lookup with 503: it must fail the deploy gate, not pass.
    if (url.pathname === '/healthz') {
      const chains = Object.fromEntries(Object.keys(CHAINS).map((c) => [c, Boolean(registries.get(c)?.records)]))
      const ok = Object.values(chains).some(Boolean)
      return send(ok ? res : tag5xx(res, 'registry_not_loaded'), ok ? 200 : 503, { ok, registries: chains }, undefined, { 'cache-control': 'no-store' })
    }
    // The page's relative URLs need the trailing slash; the bare prefix redirects to it, keeping the query.
    if (url.pathname === BASE_PATH) return send(res, 301, { moved: BASE_PATH + '/' }, undefined, { location: BASE_PATH + '/' + url.search })
    if (!url.pathname.startsWith(BASE_PATH + '/')) return send(res, 404, { error: 'not found' })
    const sub = url.pathname.slice(BASE_PATH.length)
    // A person who opens /verify in a browser with nothing to check is sent to the home page's check box (site review, 27.12),
    // not shown the API's JSON error. Only that: no parameter at all, an Accept that prefers a page (prefersHtml) and no
    // header that carries a payment or says who is asking: a request with one is a program's. Before every
    // count below, as the other redirects a person follows: no use row, nothing off the free minute; the home page it
    // lands on counts its own view. Anything else is a program's request and is answered further down as it was.
    if (sub === '/verify' && url.searchParams.size === 0 && prefersHtml(req.headers.accept) && !carriesPayment(req) && !PROGRAM_HEADERS.some((k) => req.headers[k] !== undefined)) {
      return send(res, 302, '', 'text/plain', { location: publicOrigin + publicPath + TERMINAL_TARGET, 'cache-control': 'no-store', vary: 'Accept' })
    }
    const useRoute = sub === '/verify' || sub === '/api/verify' ? 'verify' : sub === '/badge.svg' ? 'badge' : sub === '/api/history' || sub.startsWith('/api/history/') ? 'history' : sub.startsWith('/api/list/') ? 'list' : ({ '/api/find': 'find', '/api/passport': 'passport', '/api/overview': 'overview', '/api/impostors': 'impostors', '/api/matrix': 'matrix', '/api/archive/at': 'archive' })[sub] || null
    if (useRoute && req.method === 'GET') {
      const n = useRoute === 'verify' && url.searchParams.get('addresses') ? url.searchParams.get('addresses').split(',').map((s) => s.trim()).filter(Boolean).length : 1
      countUse(req, res, useRoute, n)
    }
    // One address per page (apps/stocks-redirects.mjs): /scan/, /Scan, /index.html and /terminal move in one 301, and
    // /docs and /guides gain their slash (their index's links are relative, and from /docs they would resolve one level
    // up). After the GET/HEAD gate above: a POST to /scan/ is refused, never moved. A move that carries a query is kept
    // by no cache: the query is the caller's own, and a shared cache has no business holding it.
    const moved = canonicalRedirect(sub, url.search)
    if (moved) { res.writeHead(301, { location: publicPath + moved, 'cache-control': url.search ? 'no-store' : 'public, max-age=3600' }); return res.end() }
    if (sub === '/') { if (req.method === 'GET') analytics.load(clientIp(req), req.headers, '/', req.url); return send(res, 200, pageFor(url), STATIC['/'][1], { 'cache-control': 'no-cache' }) }
    // The guard's files at their version: kept for good, since another version is another address. Any other version is gone.
    const gv = /^\/guard\/([0-9a-f]{12})(\/.+)$/.exec(sub)
    if (gv) {
      const k = '/guard' + gv[2]
      if (gv[1] !== guardVersion || !STATIC[k]) return send(res, 404, { error: 'not found' })
      return send(res, 200, static_[k].body, static_[k].type, { 'cache-control': 'public, max-age=31536000, immutable' })
    }
    // The same files without a version are asked again each time, so an old copy is never run from a cache.
    // A file at the hash a page names (?v=) is kept a year and never asked again; at any other ?v=, an old page's, it is
    // the file as it is now, so it gets the short cache, never the long one.
    if (sub === '/sw.js') return send(res, 200, swBody, 'text/javascript; charset=utf-8', { 'cache-control': 'no-cache' })
    if (STATIC[sub]) { const s = static_[sub]; return send(res, 200, s.body, s.type, { 'cache-control': sub !== '/' && pinnedAt(sub, url.searchParams.get('v')) ? 'public, max-age=31536000, immutable' : sub.startsWith('/guard/') ? 'no-cache' : 'public, max-age=86400' }) }
    // The old address of the changelog: it is a docs page now.
    if (sub === '/CHANGELOG.md') { res.writeHead(301, { location: publicPath + '/docs/changelog.md', 'cache-control': 'public, max-age=3600' }); return res.end() }
    // The paid route described for catalogues (x402scan reads /openapi.json first). Only where passes are sold.
    if (sub === '/openapi.json') {
      if (!x402.enabled) return send(res, 404, { error: 'not found' })
      // Five minutes, as /llms.txt: the key's route comes and goes with its sale.
      return send(res, 200, openApiOf_(keySale()), undefined, { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' })
    }
    // The issuer-listed tokens as a Uniswap token list (apps/stocks-tokenlist.mjs), for wallets and DEX front ends:
    // any origin may fetch it, and no impostor is ever in it.
    if (sub === TOKEN_LIST_PATH) {
      const t = tokenList()
      const cors = { 'access-control-allow-origin': '*' }
      if (t.missing) return send(tag5xx(res, t.missing.every((c) => registries.get(c)?.records) ? 'registry_stale' : 'registry_not_loaded'), 503, { error: `the ${t.missing.join(' and ')} issuer list has not been read in the last ${REGISTRY_FRESH_S / 60} minutes; no token list is given from an old copy` }, undefined, { ...cors, 'retry-after': '60' })
      if (t.problems) return send(res, 500, { error: 'the token list failed its own schema check and is withheld' }, undefined, cors)
      // As /verify (audit, 08.12): a minute at most, and never stored while a list's last read failed (its last good copy).
      return send(res, 200, t.body, undefined, { ...cors, 'cache-control': Object.keys(CHAINS).some((c) => registries.get(c)?.error) ? 'no-store' : 'public, max-age=60' })
    }
    // The track record hub (apps/stocks-record.mjs): no data of its own, a line from each source and its link.
    if (sub === RECORD_PATH) {
      analytics.load(clientIp(req), req.headers, RECORD_PATH, req.url)
      return send(res, 200, cachedPage(RECORD_PATH, () => withPageHead(RECORD_PATH, recordPage({ blocks: recordHub(), now: now(), version: appVersion,
        assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } })), PAGE_CACHE_MS), 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=60' })
    }
    // The look-alikes of the public window in the same format, each entry tagged (apps/stocks-record.mjs): a blocklist.
    if (sub === IMPOSTOR_LIST_PATH) {
      const t = impostorTokenList()
      const cors = { 'access-control-allow-origin': '*' }
      if (t.missing) return send(res, 503, { error: `the ${t.missing.join(' and ')} list of flags could not be checked against the issuer list right now`, state: 'unreadable', instead: insteadNow() }, undefined, { ...cors, 'retry-after': '60', 'cache-control': 'no-store' })
      // Where to go instead: /denylist.json names the same look-alikes without decimals (llms.txt says so too).
      if (t.empty) return send(res, 404, { error: `no look-alike first seen in the last ${PUBLIC_WINDOW_DAYS} days can be listed with its decimals right now; a token list needs one entry at least`, state: t.filling ? 'filling' : t.stalled ? 'stalled' : 'empty', omitted: t.omitted, instead: insteadNow() }, undefined, { ...cors, 'cache-control': 'public, max-age=60' })
      if (t.problems) return send(res, 500, { error: 'the impostor token list failed its own schema check and is withheld', state: 'withheld', instead: insteadNow() }, undefined, cors)
      return send(res, 200, t.body, undefined, { ...cors, 'cache-control': 'public, max-age=60' })
    }
    // The look-alikes flagged right now, both chains, one file (apps/stocks-denylist.mjs; owner, 27.11): free, any
    // origin. Not a token list. Answered only when both chains' flag lists have been read. pos-denylist/2, partial and saying
    // so: free, the public window; a partner key, the key's window; each chain's total and what was left out.
    if (sub === DENYLIST_PATH) {
      const cors = { 'access-control-allow-origin': '*' }
      // A decisions log never read well: which rows were removed on dispute is not known, so no file (outside review, 15.12).
      // One predicate with the links of /record and /history (denylistRefusal), so they cannot drift apart.
      const refusal = denylistRefusal()
      if (refusal) return send(res, refusal.status, { error: refusal.error }, undefined, { ...cors, 'retry-after': '60', ...(refusal.noStore ? { 'cache-control': 'no-store' } : {}) })
      const pub = Object.fromEntries(Object.keys(CHAINS).map((c) => [c, publishedImpostors(c)]))
      const key = signals.keys.fromRequest(req)
      if (key && !key.ok) return send(res, key.status, { error: key.error }, undefined, { ...cors, 'cache-control': 'no-store' })
      const keyed = Boolean(key && key.ok)
      const d = buildDenylist({ origin: publicOrigin + publicPath, at: new Date(now()).toISOString(), windowDays: keyed ? KEY_WINDOW_DAYS : PUBLIC_WINDOW_DAYS, older: keyed ? BEYOND_KEY : keyOnlyOf(keySale()), chains: Object.keys(CHAINS).map((c) => ({ chain: c, chainId: CHAINS[c].chainId, generated_at: pub[c].j.generated_at ?? null, listed: listedCountOf(pub[c].items), items: publicWindow(pub[c].items, { now: now(), keyed }), listedAddressOf: (a) => originalOf(c, a).listed_address, decisions: decisions.has(c) ? decisions.get(c) : undefined, ...((f) => ({ listStale: f.stale, listAgeS: f.ageS }))(checkedListsOf(c)) })) })
      const problems = denylistProblems(d)
      if (problems.length) { log(`[denylist] ${problems.length} problems, first: ${problems[0]}`); return send(res, 500, { error: 'the list failed its own check and is withheld' }, undefined, cors) }
      // A minute, as /verify: a flag the issuer has since listed leaves the file at the next minute (audit, 08.12). A key's
      // file is never shared by a cache.
      return send(res, 200, d, undefined, { ...cors, 'cache-control': keyed ? 'private, no-store' : 'public, max-age=60', vary: 'X-POS-Key' })
    }
    // The maintainers' decisions on disputed rows, every one, newest first (evm/core/stocks/denylist-decisions.mjs): the one
    // manual exception to the automatic rules, public like the list it changes.
    if (sub === DECISIONS_PATH) {
      // Never an empty log for one that could not be read (outside review, 15.12).
      const unreadDec = Object.keys(CHAINS).filter((c) => !decisions.has(c) && decisionsError.get(c))
      if (unreadDec.length) return send(res, 503, { error: 'the denylist decisions log could not be read just now' }, undefined, { 'access-control-allow-origin': '*', 'retry-after': '60', 'cache-control': 'no-store' })
      const dlog = buildDecisionsLog({ origin: publicOrigin + publicPath, at: new Date(now()).toISOString(), chains: Object.keys(CHAINS).map((c) => ({ chain: c, chainId: CHAINS[c].chainId, decisions: decisions.get(c) || null })) })
      return send(res, 200, dlog, undefined, { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=60' })
    }
    if (sub === FEED_PATH) {
      const feed = feedOn ? feedFor(new Date(now()).toISOString().slice(0, 10)) : null
      return feed ? send(res, 200, feed, FEED_TYPE, { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' }) : send(res, 404, { error: 'not found' })
    }
    if (sub === '/robots.txt') return send(res, 200, robots, 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=3600' })
    if (sub === '/.well-known/mcp-registry-auth') return registryAuth ? send(res, 200, registryAuth, 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=300' }) : send(res, 404, { error: 'not found' })
    if (sub === TDMREP_PATH) return send(res, 200, tdmrep, 'application/json; charset=utf-8', { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' })
    // The keys that sign receipt attestations, the schema and the notice (evm/core/stocks/eas-attestation.mjs). Public by
    // nature; served whether signing is on or off, so a reader can check an old attestation on a host that stopped.
    if (sub === '/.well-known/pos-eas-attesters.json') return send(res, 200, easAttesters, undefined, { 'cache-control': 'public, max-age=600', 'access-control-allow-origin': '*' })
    if (sub === '/.well-known/security.txt') return send(res, 200, securityTxt(site, sourceUrl, now(), { page: docs.has(SECURITY_DOC) }), 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=3600' })
    // Where the MCP server is, for an agent that looks there first (owner, 08.12: an agent once concluded we were not in
    // the registry). Our own shape, which says so; server.json is the registry's format, served as published.
    if (sub === '/.well-known/mcp.json') return send(res, 200, mcpWellKnown, undefined, { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' })
    // The AI Catalog: the domain's one list of what we publish for agents; PulseMCP reads it.
    if (sub === '/.well-known/ai-catalog.json') return catalog ? send(res, 200, catalog, AI_CATALOG_TYPE, { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' }) : send(res, 404, { error: 'not found' })
    // The MCP Server Card (SEP-2127): at <endpoint>/server-card, as the SEP recommends, and at the well-known path. Plain
    // JSON unless the client asks for the SEP's media type; a matching If-None-Match gets a 304.
    if (SERVER_CARD_PATHS.includes(sub)) {
      if (!mcpCard) return send(res, 404, { error: 'not found' })
      const cardHeaders = { ...SERVER_CARD_HEADERS, etag: mcpCard.etag, vary: 'Accept' }
      if (String(req.headers['if-none-match'] || '').split(',').map((t) => t.trim().replace(/^W\//, '')).includes(mcpCard.etag)) return send(res, 304, '', 'text/plain', cardHeaders)
      const cardType = String(req.headers.accept || '').includes(SERVER_CARD_TYPE) ? SERVER_CARD_TYPE : 'application/json; charset=utf-8'
      return send(res, 200, mcpCard.body, cardType, cardHeaders)
    }
    // Our ERC-8004 registration file (apps/erc8004.mjs): the agentURI of our entry in the Identity Registry on Robinhood
    // Chain, at the path the spec names for proving the endpoint domain is the agent's. Served as committed.
    if (sub === AGENT_REGISTRATION_PATH) return AGENT_REGISTRATION_TEXT ? send(res, 200, AGENT_REGISTRATION_TEXT, 'application/json; charset=utf-8', { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' }) : send(res, 404, { error: 'not found' })
    if (sub === '/server.json') return SERVER_JSON_TEXT ? send(res, 200, SERVER_JSON_TEXT, 'application/json; charset=utf-8', { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' }) : send(res, 404, { error: 'not found' })
    // The listed tokens come from the registries in memory, so the sitemap follows a listing within SITEMAP_CACHE_MS.
    if (sub === '/sitemap.xml') {
      return send(res, 200, sitemapNow().index || sitemapNow().parts[0], 'application/xml; charset=utf-8', { 'cache-control': 'public, max-age=3600' })
    }
    // Its parts, once it is past SITEMAP_PART_MAX URLs and /sitemap.xml is their index.
    const smp = /^\/sitemap-([1-9]\d{0,3})\.xml$/.exec(sub)
    if (smp) {
      const files = sitemapNow()
      const part = files.index ? files.parts[Number(smp[1]) - 1] : null
      return part ? send(res, 200, part, 'application/xml; charset=utf-8', { 'cache-control': 'public, max-age=3600' }) : send(res, 404, { error: 'not found' })
    }
    // Five minutes, not an hour (#703 review): it says whether the 30-day key is on sale, and that may change.
    if (sub === '/llms.txt') return send(res, 200, llmsOf(keySale(), digestIssues().length > 0), 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' })
    if (sub === '/llms-full.txt') return send(res, 200, llmsFull, 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' })
    if (sub === '/docs/' || sub.startsWith('/docs/')) {
      settleDocsDay()
      const rel = sub === '/docs/' ? 'README.md' : sub.slice('/docs/'.length)
      if (!docs.has(rel)) return notFound(req, res, sub, { error: 'no such page', index: publicOrigin + publicPath + '/docs/' })
      // A browser gets the page; an agent, curl or ?format=md gets the markdown. Varies by Accept, so it is not shared-cached.
      const wantsHtml = rel.endsWith('.md') && url.searchParams.get('format') !== 'md' && /text\/html/.test(String(req.headers.accept || ''))
      if (wantsHtml) analytics.load(clientIp(req), req.headers, '/docs/' + rel, req.url)
      if (wantsHtml) return send(res, 200, docPage(rel), 'text/html; charset=utf-8', { 'cache-control': 'private, max-age=300', vary: 'Accept' })
      // The markdown is the same page for an agent: a search engine that gets it is pointed at the HTML one.
      const md = rel.endsWith('.md') ? { link: `<${docUrl(site, rel)}>; rel="canonical"` } : {}
      return send(res, 200, docs.get(rel), rel.endsWith('.json') ? 'application/schema+json; charset=utf-8' : 'text/markdown; charset=utf-8', { 'cache-control': 'private, max-age=300', vary: 'Accept', 'access-control-allow-origin': '*', ...md })
    }
    // The widget (apps/stocks-widget.mjs, docs/how-to/embed-the-widget.md): the script other sites load, the frame it
    // puts on their page, the same verdict as JSON, and the page that shows how. The script is the same text at both
    // addresses; the frame and the JSON have their own limit per client, outside the API's free minute.
    if (WIDGET_SCRIPT_PATHS.includes(sub)) return send(res, 200, widgetJs, 'text/javascript; charset=utf-8', { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' })
    if (sub === WIDGET_FRAME_PATH || sub === WIDGET_JSON_PATH) {
      const frame = sub === WIDGET_FRAME_PATH
      const args = widgetArgs(url.searchParams)
      const cors = frame ? {} : { 'access-control-allow-origin': '*' }
      const frameHeaders = frame ? { 'content-security-policy': WIDGET_FRAME_CSP, 'x-frame-options': null, 'cross-origin-resource-policy': 'cross-origin', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' } : {}
      const out = (status, m, cache) => frame
        ? send(res, status, widgetFrame(m, { theme: args.theme }), 'text/html; charset=utf-8', { ...frameHeaders, 'cache-control': cache })
        : send(res, status, m, 'application/json; charset=utf-8', { ...cors, 'cache-control': cache })
      // An amber card past the limit, said as that (never "not embedded correctly"); its `error` is WIDGET_RATE_LIMITED.
      if (widgetAsks.over(clientIp(req))) return out(429, widgetModel({ args, limited: true, origin: site, now: now() }), 'no-store')
      // Nothing about the reader is recorded here: no analytics row (the frame comes with no Referer, and none is read),
      // no cookie. The client address is held in memory for the minute of the limit only.
      let ticker = null, address = args.address
      if (!args.error && args.ticker != null) {
        try { ticker = resolveTokenArg(simData.find, args.chain, args.ticker) } catch (_) { ticker = { unread: true } }
        if (ticker.address) address = ticker.address
      }
      const verified = !args.error && address ? verifyOf(args.chain, address) : null
      // A chain verify does not serve is the embed's mistake (bad_chain), never a verdict: the card says so, as for any bad argument.
      const WIDGET_BAD_CHAIN = 'bad_chain' // the widget's own argument code (stocks-widget.mjs ARG_ERRORS), not a sentence
      const badChain = verified?.status === 'bad_chain'
      const result = badChain ? null : verified
      const listProof = result?.status === 'ok' ? result.body.list_proof ?? proofOf(args.chain, registries.get(args.chain)) : ticker?.refusal ? proofOf(args.chain, registries.get(args.chain)) : null
      // For a ticker: its look-alikes over the free window, from the published list only, and only while that list is
      // recent; also for a ticker no issuer lists, by ticker alone.
      const pub = !args.error && args.ticker != null && !ticker?.unread ? publishedImpostors(args.chain) : null
      const lookalikes = pub ? lookalikeCount(pub.items || null, { address, ticker: args.ticker, now: now(), generatedAt: pub.j?.generated_at ?? null }) : null
      const m = widgetModel({ args: badChain ? { ...args, error: WIDGET_BAD_CHAIN } : args, result, listProof, ticker, lookalikes, origin: site, now: now() })
      // As the badge: a minute at most and only in the reader's browser; an amber answer is never kept.
      return out(200, m, m.tone === 'amber' ? 'no-store' : 'private, max-age=60')
    }
    if (sub === '/widget') {
      analytics.load(clientIp(req), req.headers, '/widget', req.url)
      widgetHtml ??= withPageHead('/widget', widgetPage({ origin: site, version: appVersion,
        assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, apiJs: `api.js?v=${version('/api.js')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } }))
      return send(res, 200, widgetHtml, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300', 'content-security-policy': SECURITY_HEADERS['content-security-policy'] + "; frame-src 'self'" })
    }
    // Pricing (apps/stocks-pricing-page.mjs): every paid call and its price read from /openapi.json as built above, which
    // the 402 answers share their x402 configuration with; the free limits from the limiter's own constants.
    if (sub === '/pricing') {
      analytics.load(clientIp(req), req.headers, '/pricing', req.url)
      const sale = keySale()
      // The wallet-scan ceiling per caller follows the lists' size (scanCapOf), so it is part of the cached page's key.
      const calls = Object.fromEntries(SCAN_CHAINS.map((c) => { try { return [c, walletScan.chainStatus(c).calls_per_scan] } catch (_) { return [c, null] } }))
      // `site*`: what the whole budget serves, every caller together (scans from several addresses share it); `siteFree*`:
      // what unpaid callers together get, the budget less the paid reserve while that is enforced (re-review of #752).
      const unpaidCap = scanBudget.cap - (ruleModes.scan_reserve === 'enforce' ? scanBudget.reserve : 0)
      const scanCap = { both: scanCapOf(scanBudget.clientCap, SCAN_CHAINS.map((c) => calls[c])), base: scanCapOf(scanBudget.clientCap, [calls.base]), robinhood: scanCapOf(scanBudget.clientCap, [calls.robinhood]),
        site: scanCapOf(scanBudget.cap, SCAN_CHAINS.map((c) => calls[c])), siteBase: scanCapOf(scanBudget.cap, [calls.base]), siteRobinhood: scanCapOf(scanBudget.cap, [calls.robinhood]),
        siteFree: scanCapOf(unpaidCap, SCAN_CHAINS.map((c) => calls[c])), siteFreeBase: scanCapOf(unpaidCap, [calls.base]), siteFreeRobinhood: scanCapOf(unpaidCap, [calls.robinhood]) }
      // The free rate is the limiter's as it stands (RATE.perMinute: a free-raise drop-in lifts it for a while), so it is
      // part of the key too: the page says what limitGate does this minute.
      const free = RATE.perMinute
      // The daily cap on scans and the node share of simulated buys are said as their switches stand (rule-modes: shadow is
      // being phased in, off is not said); both are fixed at start, so they need no place in the cache key.
      const daily = ruleModes.scan_daily === 'off' ? null : { wallets: scanDaily.max, mode: ruleModes.scan_daily }
      // A scan's calls per chain stand for every scan figure (the ceilings are coarse, the site figures finer: 14 calls to
      // 15 keeps a caller's ceiling and moves the site's, final check of #752), so they key the page, not the ceilings alone.
      const state = `${sale ? 'on' : 'off'}:${free}:${calls.base}:${calls.robinhood}:${scanCap.both}:${scanCap.base}:${scanCap.robinhood}:${daily ? daily.mode : 'off'}`
      if (!(state in pricingHtml) && Object.keys(pricingHtml).length >= PRICING_PAGES_MAX) for (const k of Object.keys(pricingHtml)) delete pricingHtml[k]
      pricingHtml[state] ??= withPageHead('/pricing', pricingPage({ version: appVersion, keySale: sale && { usd: sale.usd, path: sale.path, testnet: sale.testnet }, scanCap, scanDaily: daily, nodeShare: ruleModes.node_share,
        // While the free minute is raised to the pass's rate (lifts false) the page sells no pass for its rate, but History and
        // batches over the free size still come with one: a third state, never the passes-off words (coordinator review of #707).
        pass: x402.enabled ? { lifts: passLifts(), passMinutes: x402.passMinutes, passRate: x402.passRate, priceUsd: x402.priceUsd, cooldownMinutes: (x402Opts.purchaseCooldownMs ?? PASS_COOLDOWN_MIN * 60e3) / 60e3 } : null,
        limits: { freePerMinute: free, passportUnits: PASSPORT_UNITS, simulateUnits: SIMULATE_UNITS, simulateWalletUnits: SIMULATE_WALLET_UNITS, scanUnits: SCAN_UNITS, maxBatch: MAX_VERIFY_BATCH, paidBatch: PAID_VERIFY_BATCH, addressesPerUnit: ADDRESSES_PER_UNIT },
        assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, pricingJs: `pricing.js?v=${version('/pricing.js')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } }))
      return send(res, 200, pricingHtml[state], 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // Integrators & resellers (apps/stocks-integrators-page.mjs, owner 22.12): every figure from its own constant.
    if (sub === INTEGRATORS_PATH) {
      analytics.load(clientIp(req), req.headers, INTEGRATORS_PATH, req.url)
      const freeNow = RATE.perMinute
      if (!integratorsHtml || integratorsHtml.rate !== freeNow) integratorsHtml = { rate: freeNow, html: withPageHead(INTEGRATORS_PATH, integratorsPage({ version: appVersion, freePerMinute: freeNow,
        pass: x402.enabled ? { passRate: x402.passRate, priceUsd: x402.priceUsd, passMinutes: x402.passMinutes } : null,
        signing: Boolean(signedVerdicts.on), easNetwork: easSigner && easSigner.on ? easSigner.network : null,
        assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, beacon: `beacon.js?v=${version('/beacon.js')}`, js: `integrators.js?v=${version('/integrators.js')}` } })) }
      return send(res, 200, integratorsHtml.html, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // About (apps/stocks-about-page.mjs, owner 23.12): an AboutPage whose subject is the Organization.
    if (sub === ABOUT_PATH) {
      analytics.load(clientIp(req), req.headers, ABOUT_PATH, req.url)
      aboutHtml ??= (() => {
        const html = aboutPage({ version: appVersion, assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } })
        const url = site + ABOUT_PATH, { title, description } = headOf(html)
        return withHead(html, { url, ...seo, jsonLd: aboutJsonLd({ site, url, title, description, logo: seo.logo }) })
      })()
      return send(res, 200, aboutHtml, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // The terms (apps/stocks-terms-page.mjs): docs/legal.md as it is, under its own address. /legal moves there.
    if (sub === '/legal') { res.writeHead(301, { location: publicPath + '/terms', 'cache-control': 'public, max-age=3600' }); return res.end() }
    if (sub === '/terms' && docs.has('legal.md')) {
      settleDocsDay()
      analytics.load(clientIp(req), req.headers, '/terms', req.url)
      termsHtml ??= (() => { const html = termsPage(docsPages.render('legal.md')), url = site + '/terms', { title, description } = headOf(html); return withHead(html, { url, type: 'article', ...seo, jsonLd: docJsonLd({ site, url, title, description, version: appVersion, dateModified: docsDay, crumbs: ownCrumbs(TERMS_NAME, url), ...seo }) }) })()
      return send(res, 200, termsHtml, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // The security policy (apps/stocks-security-page.mjs): SECURITY.md as it is, the docs' own page, under its own address.
    if (sub === '/security' && docs.has(SECURITY_DOC)) {
      settleDocsDay()
      analytics.load(clientIp(req), req.headers, '/security', req.url)
      securityHtml ??= (() => { const html = securityPage(docsPages.render(SECURITY_DOC)), url = site + '/security', { title, description } = headOf(html); return withHead(html, { url, type: 'article', ...seo, jsonLd: docJsonLd({ site, url, title, description, version: appVersion, dateModified: docsDay, crumbs: ownCrumbs(SECURITY_NAME, url), ...seo }) }) })()
      return send(res, 200, securityHtml, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // The privacy policy (apps/stocks-privacy-page.mjs; each fact on it tied to its source by apps/privacy-page.test.mjs).
    if (sub === '/privacy') {
      analytics.load(clientIp(req), req.headers, '/privacy', req.url)
      privacyHtml ??= withPageHead('/privacy', privacyPage({ version: appVersion,
        assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } }))
      return send(res, 200, privacyHtml, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // The badge: an image other pages embed. It answers from memory and is not rate limited per address of the
    // requester, because image proxies fetch it from a handful of addresses. It is always 200: a broken image on someone
    // else's page would read as our outage.
    if (sub === '/badge.svg') {
      const c = url.searchParams.get('chain'), a = url.searchParams.get('address')
      const r = verifies(c) ? verifyAny(c, a) : { status: 'unavailable', body: { address: a } }
      const st = badgeState(r)
      // The cache /verify gives the same answer (audit, 08.12): a "listed" badge outlived the listing by up to five minutes
      // in a shared cache, and one decided from a list whose last read failed was cached too.
      const lp = r.status === 'ok' ? r.body.list_proof ?? proofAny(c, registries.get(c)) : null
      // `private` (owner, 16.12): the CDN caches a public .svg by its extension and its Browser Cache TTL then rewrites
      // our max-age to hours (deployment/CLOUDFLARE.md). A private answer is neither cached nor rewritten at the edge, so
      // a browser keeps the badge no longer than this, and a delisted or flagged token loses its badge within a minute.
      const cache = st === 'unavailable' || lp?.stale ? 'no-store' : 'private, max-age=60'
      analytics.embed(clientIp(req), req.headers, 'badge')
      return send(res, 200, badgeSvg(r, { address: foldAddress(a) }), 'image/svg+xml; charset=utf-8', { 'cache-control': cache, 'access-control-allow-origin': '*' })
    }
    // A list by its hash (list_proof.list_url): the exact bytes registry_hash names, or its addresses. Immutable, so
    // cached for a year; checked against its name before it leaves; 1 unit of the limit like any API read.
    const lm = sub.match(/^\/api\/list\/([0-9a-f]{64})(\/addresses)?$/)
    if (lm) {
      return answerThenCharge(req, res, (o) => limitGate(req, res, { cors: { 'access-control-allow-origin': '*' }, ...o }), (out) => listAnswer(out, lm))
    }
    if (sub === '/verify' || sub === '/api/verify') {
      const cors = { 'access-control-allow-origin': '*' }
      const many = url.searchParams.get('addresses')
      // A batch: up to MAX_VERIFY_BATCH addresses free, ⌈n/10⌉ units of the limit, as MCP verify_stock_tokens charges.
      // Bigger batches, up to PAID_VERIFY_BATCH, are the paid route (owner, 12.11 and 19.11): they need an active pass,
      // and a client without one is shown the pass's 402. The answer is the same verdict either way; only the size is
      // paid for, never the verdict.
      if (many != null) {
        // A key sent and refused: its 401 or 403 first (keyRefused), before any 400 or 402, whatever the batch's size, as
        // on every route that answers before the gate; never a pass it could not use.
        const sentKey = signals.keys.fromRequest(req)
        if (keyRefused(req, res, cors, sentKey)) return
        // The batch's own refusals come before passGate and the limit, and are charged as every refusal answered before
        // the gate (earlyAllowed): nothing to a key, nothing on a pass, never a 402 or a payment; one unit of the free
        // minute otherwise, so a client that sends only bad requests runs out of its minute. A request the gate must
        // answer first (a malformed on-behalf-of header with a key) goes to it.
        const refuseEarly = async (body, status = 400, headers = {}) => { if (earlyAllowed(req, res, 1) || !(await limitGate(req, res, { units: 1, cors, keyRead: sentKey, noPay: true }))) return send(res, status, body, undefined, { ...cors, ...headers }) }
        if (url.searchParams.get('address') != null) return refuseEarly({ error: 'give address or addresses, not both' })
        const list = many.split(',').map((s) => s.trim()).filter(Boolean)
        if (!list.length) return refuseEarly({ error: 'addresses needs at least one address' })
        const big = list.length > MAX_VERIFY_BATCH
        // A key opens the big batch as a pass does (owner, 22.12), on a server with or without passes.
        const keyed = big ? keyOpening(req, sentKey) : null
        if (big && (!(x402.enabled || keyed) || list.length > PAID_VERIFY_BATCH)) return refuseEarly({ error: x402.enabled || keyed ? `addresses takes at most ${PAID_VERIFY_BATCH} (more than ${MAX_VERIFY_BATCH} with a pass or a key)` : `addresses takes at most ${MAX_VERIFY_BATCH}` })
        // By the chain's own form (evm/core/stocks/address.mjs): hex, unless the chain served is one that writes base58.
        const asked = url.searchParams.get('chain'), base58 = addressKindOf(asked) === 'solana'
        const bad = list.findIndex((a) => (base58 ? !normAddress(asked, a) : !/^0x[0-9a-fA-F]{40}$/.test(a)))
        if (bad >= 0) return refuseEarly(bodyWithFix('verify_stock_tokens', 400, { error: `addresses[${bad}] must be ${addressFormOf(asked) ?? '0x followed by 40 hex characters'}` }))
        // Every check that can refuse the request runs before passGate: a payment is never taken for an answer that
        // would then be a 400 (review, 19.11: chain=bogus with 51 addresses and X-PAYMENT bought a pass for nothing).
        const c = url.searchParams.get('chain')
        if (!verifies(c)) return refuseEarly({ error: `chain must be one of ${VERIFY_CHAINS.join(', ')}` })
        const { vo, ahead } = verifyOnlyLook(c, list, url.searchParams)
        if (vo) { carry5xx(vo.from, res); return refuseEarly(vo.body, vo.status, vo.headers) }
        // signed=1 and nonce (apps/signed-verdicts.mjs): refused with a 400 here, before any payment, when malformed or
        // when this server does not sign (signing_off).
        const sa = signedAskOf(url.searchParams, signedVerdicts.on)
        if (sa.error) return refuseEarly(sa.error)
        const signedAsk = sa.ask, nonce = sa.nonce
        const units = Math.ceil(list.length / ADDRESSES_PER_UNIT)
        return answerThenCharge(req, res, async (o) => (big && !keyed && await passGate(req, res, { cors, why: `a batch of more than ${MAX_VERIFY_BATCH} addresses needs a pass or a key`, refuses: o.refuses, further: units })) || limitGate(req, res, { units, cors, keyRead: sentKey, ...o }),
          (out) => verifyBatchAnswer(out, { c, list, big, signedAsk, nonce, cors, ahead }))
      }
      // A missing address, an unknown chain, a malformed address, or a signed or nonce that can only be refused is
      // refused before the gate (answeredEarly): no unit of a key or a pass, no 402, no payment taken for a request that
      // could only be a 400.
      if (answeredEarly(req, res, sub, url)) return
      const { vo, ahead } = verifyOnlyLook(url.searchParams.get('chain'), [url.searchParams.get('address')], url.searchParams)
      if (vo && earlyAllowed(req, res, 1)) return send(carry5xx(vo.from, res), vo.status, vo.body, undefined, { ...cors, ...vo.headers })
      // A refusal the gate must answer first (a key it refuses, a malformed on-behalf-of header) is never sold anything.
      return answerThenCharge(req, res, (o) => limitGate(req, res, { cors, noPay: Boolean(vo), ...o }), (out) => (vo
        // The gate answered nothing: the refusal still stands.
        ? send(carry5xx(vo.from, out), vo.status, vo.body, undefined, { ...cors, ...vo.headers })
        : verifyOneAnswer(req, out, url, cors, ahead)))
    }
    // The owner's dashboard. Only nginx's password-protected location sets the gate header (and every other location
    // clears it), so a request that did not pass the password gets the same 404 as any unknown path.
    if (sub === '/stats') {
      if (req.headers[STATS_GATE.toLowerCase()] !== 'gate') return send(res, 404, { error: 'not found' })
      const today = new Date(now()).toISOString().slice(0, 10)
      let product = null
      try {
        const pay = payers ? payers.snapshot() : { configured: false }
        product = productBlock({ weeks: weeksOf(productDays({ dir: analyticsOpts.dir ?? process.env.STP_ANALYTICS_DIR ?? null, today, cache: productCache }), { today, payments: pay.configured && pay.read_at != null ? pay.payments : null, firstParty: pay.configured && pay.read_at != null ? pay.first_party || [] : null }), payers: pay })
      } catch (e) { log(`[stats] product: ${String(e && e.message || e).slice(0, 160)}`) }
      const html = statsPage({ product, days: dailySummaries({ dir: analyticsOpts.dir ?? process.env.STP_ANALYTICS_DIR ?? null, days: 14, today: new Date(now()).toISOString().slice(0, 10) }), runs: Object.fromEntries(Object.keys(CHAINS).map((c) => [c, lastRuns(roots[c], 8, now())])), exam: (() => { const r = exam.get(); return r.status === 200 ? r.body : null })(), ignoring: analytics.ignoring, callers: analytics.callersToday({ checker: isCheckerName }), bot: readBotUsage(process.env.STP_TG_USAGE_SUMMARY || null), oldNames: oldNames.report(), server: (() => { try { return serverPanel(timings.days(7), { now: now(), uptimeS: Math.round(process.uptime()), since: timings.since() }) } catch (_) { return null } })(), restarts: (() => { try { return startsLine(timings.current()) } catch (_) { return '' } })(), lookalikes: (() => { try { return Object.fromEntries(Object.entries(impostorReport().chains).map(([c, v]) => [c, v.bought || null])) } catch (_) { return null } })(), scans: (() => { try { return scanLog.read({ days: 14, rows: 50 }) } catch (_) { return null } })(), health: (() => { try { return serverToday(timings.days(1)) } catch (_) { return null } })(), agentTrend: (() => { try { return agentTrend.get() } catch (_) { return null } })(), now: now(), version: appVersion, assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}` } })
      return send(res, 200, html, 'text/html; charset=utf-8', { 'cache-control': 'no-store, private', 'x-robots-tag': 'noindex, nofollow' })
    }
    // The daily anchors (scripts/stocks/anchor.mjs): the manifests and their OpenTimestamps proofs, as written. Public,
    // read-only, and only names that match the anchor files: nothing else in the directory is reachable.
    if (sub === '/anchors/' || sub === '/anchors') {
      const dir = process.env.STP_ANCHOR_DIR || null
      let names = []
      try { names = dir ? fs.readdirSync(dir).filter((n) => ANCHOR_FILE_RE.test(n)).sort().reverse() : [] } catch (_) { names = [] }
      // Only a manifest names a day here: a mirror file is listed beside the day it belongs to, never read as one.
      const days = [...new Set(names.filter((n) => /^manifest-\d{4}-\d{2}-\d{2}\.json$/.test(n)).map((n) => n.slice(9, 19)))]
      return send(res, 200, { note: 'Daily manifests of the SHA-256 of each record file of the day, each anchored in Bitcoin through OpenTimestamps. An anchor timestamps what we said and when, not that it was true. If our server were compromised, a wrong answer would be anchored too; that is why the guard re-checks the issuer\'s source. Each proof is completed in place once Bitcoin confirms it (by the next daily run). To check one: download the manifest and a .ots proof, then run ots verify (opentimestamps-client); ots upgrade completes a proof that is still pending. Bitcoin is the root; `mirror` is the same hash written on Base and Robinhood Chain for reach, and the MCP tool verify_anchor hands all of it over in one answer.', days: days.map((d) => ({ day: d, manifest: `anchors/manifest-${d}.json`, proofs: names.filter((n) => n.startsWith(`manifest-${d}.json.`)).map((n) => `anchors/${n}`), mirror: names.includes(`mirror-${d}.json`) ? `anchors/mirror-${d}.json` : null, btc_check: names.includes(`btc-check-${d}.json`) ? `anchors/btc-check-${d}.json` : null })) }, undefined, { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' })
    }
    if (sub.startsWith('/anchors/')) {
      const name = sub.slice('/anchors/'.length)
      const dir = process.env.STP_ANCHOR_DIR || null
      if (!dir || !ANCHOR_FILE_RE.test(name)) return send(res, 404, { error: 'not found' })
      let body
      try { body = fs.readFileSync(path.join(dir, name)) } catch (_) { return send(res, 404, { error: 'not found' }) }
      return send(res, 200, body, name.endsWith('.ots') ? 'application/octet-stream' : 'application/json; charset=utf-8', { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' })
    }
    // /now (owner, 07.12): every issuer token with a current reading, from overview() with no row limit, and the count of
    // look-alikes flagged for each. Built at most every PAGE_CACHE_MS and kept by a browser no longer than /api/overview.
    // The guides (apps/stocks-guides.mjs): fixed text, built once on first request like the docs.
    if (sub === '/guides/' || sub.startsWith('/guides/')) {
      const slug = sub.slice('/guides/'.length)
      const g = slug ? guideOf(slug) : null
      if (slug && !g) return notFound(req, res, sub, { error: 'no such guide', index: site + '/guides/' })
      if (req.method === 'GET') analytics.load(clientIp(req), req.headers, sub, req.url)
      return send(res, 200, guideHtml(slug, g), 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // The articles (apps/stocks-articles.mjs): fixed text, built once on first request like the guides.
    if (sub === '/articles/' || sub.startsWith('/articles/')) {
      const [slug, file] = sub.slice('/articles/'.length).split(/\/(?=card\.png$)/)
      const a = slug ? publishedArticles().find((x) => x.slug === slug) || null : null
      if (slug && !a) return notFound(req, res, sub, { error: 'no such article', index: site + '/articles/' })
      // The article's share picture, a fixed file whose link changes with it. Not a page view.
      if (file) {
        const card = articleCards.get(slug)
        if (!card) return notFound(req, res, sub, { error: 'no picture for this article', index: site + '/articles/' })
        return send(res, 200, card.png, 'image/png', { 'cache-control': 'public, max-age=86400' })
      }
      if (req.method === 'GET') analytics.load(clientIp(req), req.headers, sub, req.url)
      return send(res, 200, articleHtml(slug, a), 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // One page per share (/token/NVDA): every issuer's version of it, server-rendered for a reader that runs no script.
    if (sub === '/token' || sub.startsWith('/token/')) {
      let word = ''
      try { word = decodeURIComponent(sub.slice('/token/'.length)) } catch (_) { word = '' }
      // The share's picture (/token/NVDA/card.png): drawn once per verdict and kept (apps/stocks-token-card.mjs). Only a
      // request on the signed link (?v= the verdict's signature, which only our own page names) may draw, so a crawler
      // guessing links spends no drawing; any other gets a picture already kept. A share without its picture yet (over
      // the drawing budget, no assets) gets the site's shared picture, never kept by a shared cache, so the next fetch
      // can have its own. A word no issuer lists is a 404 (outside review, 17.12).
      if (word.endsWith('/card.png')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' }, undefined, { allow: 'GET, HEAD' })
        const T = word.slice(0, -'/card.png'.length)
        const input = TICKER_RE.test(T) ? tokenCardInputs(T) : null
        if (!input || !input.versions.length) return send(res, 404, { error: 'not found' })
        let card = tokenCardOf(input)
        // The page and this handler cache their inputs apart (up to PAGE_CACHE_MS each): a signed link the cached inputs
        // no longer give is checked once more against a fresh read before it gets the shared picture (outside audit, 17.12).
        const v = url.searchParams.get('v')
        // At most once per CARD_RECHECK_MS per ticker, so a loop of made-up signatures costs a lookup, not a read.
        if (card && v && /^[0-9a-f]{16}$/.test(v) && v !== card.sig && !(now() - (cardRechecked.get(T) || -Infinity) < CARD_RECHECK_MS)) {
          cardRechecked.set(T, now()); if (cardRechecked.size > CARD_INPUTS_CACHED) cardRechecked.delete(cardRechecked.keys().next().value)
          try { const fresh = tokenCardInputsNow(T); cardInputs.set(T, { at: now(), gen: pageInputs(), input: fresh }); card = fresh.versions.length ? tokenCardOf(fresh) : null } catch (_) { /* the cached read stands */ }
        }
        const signed = Boolean(card && v === card.sig)
        const got = card ? tokenCards.get(card.verdict, { draw: signed }) : null
        if (got && card) return send(res, 200, got.png, 'image/png', { 'cache-control': 'public, max-age=300' })
        const shared = static_['/og.png']
        if (!shared) return send(res, 503, { error: 'the picture is not ready; try again in a minute' }, undefined, { 'retry-after': '60' })
        return send(res, 200, shared.body, 'image/png', { 'cache-control': 'no-store' })
      }
      if (req.method === 'GET') analytics.load(clientIp(req), req.headers, '/token', req.url)
      const assets404 = { css: `../style.css?v=${version('/style.css')}`, docsCss: `../docs.css?v=${version('/docs.css')}` }
      const { chains, missing, staleCo } = tokenChains()
      const asTicker = /^[A-Za-z0-9.-]{1,16}$/.test(word)
      const T = asTicker ? resolveTicker(chains, word) : null
      // Not found on the chains read, while a chain's list is not: the share may be listed there alone. "No issuer lists
      // it" would be a false verdict, so a 503 to retry, never a 404 (send() adds no-store to every status from 400).
      // With no list read at all every chain is missing, so this is also the answer then.
      // A co-issuer list not read lately counts the same: a share only it lists would be called unlisted.
      const unchecked = uncheckedWords(missing, staleCo)
      if (!T && asTicker && unchecked.length) return send(res, 503, `${unchecked.join(' and ')}: not read lately, so this ticker cannot be looked up there yet; try again in a minute.`, 'text/plain; charset=utf-8', { 'retry-after': '60' })
      if (!T) {
        // The suggestions walk every issuer record, and nginx does not pace HTML: one walk per word per PAGE_CACHE_MS,
        // in a map of at most NOT_FOUND_CACHED words (the oldest goes first), so a stream of made-up words costs a lookup.
        let suggest = []
        if (word && word.length <= 16) {
          const hit = notFoundCache.get(word)
          if (hit && now() - hit.at < PAGE_CACHE_MS) suggest = hit.suggest
          else {
            suggest = [...new Set(didYouMean(Object.fromEntries(Object.entries(chains).map(([c, o]) => [c, { records: o.trusted }])), word).map((m) => tickerOf(m)).filter((t) => t && TICKER_RE.test(t)))].slice(0, 3)
            notFoundCache.delete(word)
            if (notFoundCache.size >= NOT_FOUND_CACHED) notFoundCache.delete(notFoundCache.keys().next().value)
            notFoundCache.set(word, { at: now(), suggest })
          }
        }
        return send(res, 404, notFoundPage({ word, suggest, assets: assets404 }), 'text/html; charset=utf-8')
      }
      // One address per share: any case, or an issuer's symbol of it (NVDAc), moves to the ticker in capitals.
      if (word !== T) { res.writeHead(301, { location: `${publicPath}/token/${encodeURIComponent(T)}${url.search}`, 'cache-control': 'public, max-age=3600' }); return res.end() }
      return send(res, 200, tokenPageOf(T), 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=60' })
    }
    // One stock's tokens from two issuers side by side, only while its switch is on: off, this whole block is not there
    // and the address falls to the ordinary 404 below. Everything it shows is in memory already; nothing is fetched.
    if (compare && sub === '/' + compare.COMPARE_CSS) return send(res, 200, compareCss().body, 'text/css; charset=utf-8', { 'cache-control': url.searchParams.get('v') === compareCss().v ? 'public, max-age=31536000, immutable' : 'public, max-age=86400' })
    if (compare && sub.startsWith('/compare/')) {
      let word = ''
      try { word = decodeURIComponent(sub.slice('/compare/'.length)) } catch (_) { word = '' }
      const read = { ...tokenChains(), listReadAt: Object.fromEntries(Object.keys(CHAINS).map((c) => [c, registries.get(c)?.at ?? null])) }
      const w = compare.wordOf(word, read)
      if (w.is === 'unknown') return notFound(req, res, sub)
      if (w.is === 'unread') return send(res, 503, `${w.lists}: not read lately, so whether this is a ticker there is not known yet; try again in a minute.`, 'text/plain; charset=utf-8', { 'retry-after': '60' })
      if (w.is === 'moved') { res.writeHead(301, { location: `${publicPath}/compare/${encodeURIComponent(w.ticker)}${url.search}`, 'cache-control': 'no-store' }); return res.end() }
      if (req.method === 'GET') analytics.load(clientIp(req), req.headers, '/compare', req.url)
      const page = cachedPage(`/compare/${w.ticker}`, () => withHead(compare.comparePage({ ticker: w.ticker, read, now: now(),
        assets: { css: `../style.css?v=${version('/style.css')}`, docsCss: `../docs.css?v=${version('/docs.css')}`, compareCss: `../${compare.COMPARE_CSS}?v=${compareCss().v}`, beacon: `../beacon.js?v=${version('/beacon.js')}` } }),
      { url: `${site}/compare/${encodeURIComponent(w.ticker)}`, ...seo }))
      // The page says how old its figures are: it is built again each minute (pageInputs), and kept by nobody for longer.
      return send(res, 200, page, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=60', 'x-robots-tag': 'noindex' })
    }
    // The terminal's files at their version (apps/stocks-terminal-frame.mjs): the home page's and the preview's. Kept for
    // good, since another version is another address; any other version is gone, so no page runs a mix of two releases.
    const tv = /^\/tn\/([0-9a-f]{12})\/([a-z-]+\.(?:js|css))$/.exec(sub)
    if (tv) {
      const f = tv[1] === terminalFiles.version ? terminalFiles.files.get(tv[2]) : null
      if (!f) return send(res, 404, { error: 'not found' })
      return send(res, 200, f.body, f.type, { 'cache-control': 'public, max-age=31536000, immutable', 'x-robots-tag': 'noindex' })
    }
    // The preview's own address, only while its switch is on; off, it falls to the ordinary 404.
    if (terminal && sub === terminal.TERMINAL_PATH) {
      const page = cachedPage(sub, () => terminal.terminalPage({ chains: CHAINS, assets: { css: `style.css?v=${version('/style.css')}`, screenCss: terminalFiles.path('terminal-next.css'), screenJs: terminalFiles.path('terminal-next.js'), links: terminalFiles.path('terminal-next-links.js'), beacon: `beacon.js?v=${version('/beacon.js')}` } }))
      return send(res, 200, page, 'text/html; charset=utf-8', { 'cache-control': 'no-cache', 'x-robots-tag': 'noindex' })
    }
    // The wallet scan (owner, 17.12): the page only; the scan itself is POST /api/scan, streamed (routeScan).
    if (sub === '/scan') {
      analytics.load(clientIp(req), req.headers, '/scan', req.url)
      const page = cachedPage('/scan', () => withPageHead('/scan', scanPage({
        assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, scanCss: `scan.css?v=${version('/scan.css')}`, scanJs: `scan.js?v=${version('/scan.js')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } })))
      return send(res, 200, page, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // /desk (apps/stocks-desk-page.mjs): read from the collector's file on each request, so its age is the one now.
    if (sub === DESK_PATH) {
      analytics.load(clientIp(req), req.headers, DESK_PATH, req.url)
      const t = now()
      const html = withPageHead(DESK_PATH, deskPage({ board: readBoard(deskFile, t), now: t, solanaVerify: Boolean(verifyOnly && verifyOnly.has('solana')),
        assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, deskCss: `desk.css?v=${version('/desk.css')}`, deskJs: `desk.js?v=${version('/desk.js')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } }))
      return send(res, 200, html, 'text/html; charset=utf-8', { 'cache-control': 'no-store' })
    }
    if (sub === '/now') {
      analytics.load(clientIp(req), req.headers, '/now', req.url)
      const page = cachedPage('/now', () => {
        const { byChain } = loaded()
        const t = now()
        const chains = overview(byChain, { now: t, staleS: OVERVIEW_STALE_S, limit: Infinity })
        return withPageHead('/now', nowPage({ chains, market: usEquitySession(t), now: t, hideRh,
          impostors: Object.fromEntries(Object.keys(CHAINS).map((c) => [c, publishedImpostors(c).items || null])),
          sources: SOURCES, dexSource: DEX_SOURCE,
          assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, nowJs: `now.js?v=${version('/now.js')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } }))
      })
      return send(res, 200, page, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=60' })
    }
    // The Impostor Report (owner, 08.12): the published look-alike list as a page to share and cite, and its link-preview
    // pictures. ?chain= filters, ?sort=reach orders, ?token=0x… opens one case of the public window, with
    // a head and a picture of its own. Only what /api/impostors publishes (apps/stocks-impostors-page.mjs).
    // The weekly digest (apps/stocks-impostor-digest.mjs): pages rendered from the published issue files only.
    if (sub === '/impostors/digest' || sub === '/impostors/digest/' || sub === '/impostors/digest.xml' || sub.startsWith('/impostors/digest/')) {
      if (sub === '/impostors/digest/') { res.writeHead(301, { location: publicPath + '/impostors/digest' + (url.search || ''), 'cache-control': 'public, max-age=3600' }); return res.end() }
      const issues = digestIssues()
      const assets = { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, beacon: `beacon.js?v=${version('/beacon.js')}` }
      const feedUrl = `${site}/impostors/digest.xml`
      if (sub === '/impostors/digest.xml') return send(res, 200, digestFeed({ issues, site, since: releasedIso || '2026-12-22' }), 'application/atom+xml; charset=utf-8', { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' })
      if (sub === '/impostors/digest') {
        analytics.load(clientIp(req), req.headers, sub, req.url)
        const url0 = `${site}/impostors/digest`
        const html = withHead(digestIndexPage({ issues, assets, feedUrl }), { url: url0, ...seo, ...(issues[0]?.card ? { image: `${url0}/${issues[0].date}.png`, imageAlt: issueTitle(issues[0]), imageWidth: CARD_WIDTH, imageHeight: CARD_HEIGHT } : {}), ...(issues.length ? {} : { robots: 'noindex' }), jsonLd: pageJsonLd({ site, url: url0, title: DIGEST_TITLE, description: DIGEST_DESCRIPTION, logo: seo.logo }) })
        return send(res, 200, html, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
      }
      const m = /^\/impostors\/digest\/([^/]+?)(\.png)?$/.exec(sub)
      const day = m && m[1]
      // A day in the address is a real day of a published issue, or a 404: never a path into the folder.
      const at = day && isIssueDay(day) ? issues.findIndex((i) => i.date === day) : -1
      const missing = () => send(res, 404, { error: 'not found', index: `${site}/impostors/digest` })
      if (at < 0) return missing()
      const issue = issues[at]
      if (m[2]) {
        // The card's bytes are read once per folder read, and kept with the issues they belong to.
        const cards = /** @type {Map<string, Buffer|null>} */ (digestCache.cards)
        if (issue.card && !cards.has(day)) cards.set(day, cardOf(impostorDigestDir, day))
        const png = issue.card ? cards.get(day) : null
        return png ? send(res, 200, png, 'image/png', { 'cache-control': 'public, max-age=86400' }) : missing()
      }
      analytics.load(clientIp(req), req.headers, sub, req.url)
      const url1 = `${site}/impostors/digest/${day}`
      const html = withHead(digestIssuePage({ issue, newer: issues[at - 1] || null, older: issues[at + 1] || null, assets, feedUrl }),
        { url: url1, type: 'article', ...seo, ...(issue.card ? { image: `${url1}.png`, imageAlt: issueTitle(issue), imageWidth: CARD_WIDTH, imageHeight: CARD_HEIGHT } : {}), jsonLd: pageJsonLd({ site, url: url1, title: issueTitle(issue), description: issueText(issue), logo: seo.logo }) })
      return send(res, 200, html, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    if (sub === '/impostors' || sub === '/impostors/card.png') {
      analytics.load(clientIp(req), req.headers, sub, req.url)
      const m = impostorReport()
      const qc = url.searchParams.get('chain')
      const chainF = CHAINS[qc] ? qc : null
      const sort = ['reach'].includes(url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'recent'
      const tok = String(url.searchParams.get('token') || '').toLowerCase()
      const row = /^0x[0-9a-f]{40}$/.test(tok) ? reportRowOf(m, chainF, tok) : null
      // A look-alike on the list but older than the public window: its own page with the bare verdict, never in the
      // table, and its preview the report's picture (owner, 17.12). caseRow is the case either way.
      const oldRow = tok && !row && /^0x[0-9a-f]{40}$/.test(tok) ? olderRowOf(chainF, tok) : null
      const caseRow = row || oldRow
      // The chains a token not found could still be on and whose list was not read. Only with none is it "not on the
      // list"; otherwise the page says it cannot be checked, and the cache key says which (overnight audit, 09.12).
      const unread = (chainF ? [chainF] : Object.keys(CHAINS)).filter((c) => m.chains[c]?.error)
      const tokState = tok && !caseRow ? (unread.length ? 'unread' : 'unknown') : ''
      if (sub === '/impostors/card.png') {
        // With no chain's list read, the report's picture would draw an outage as "no look-alike": none is drawn, and
        // nothing is kept, so the picture is back as soon as a list is (overnight audit, 09.12).
        if (!row && Object.values(m.chains).every((c) => c.error)) return send(res, 503, { error: 'the look-alike list cannot be checked right now' }, undefined, { 'cache-control': 'no-store', 'retry-after': '300' })
        const png = impostorCard(m, row)
        if (!png) return send(res, 404, { error: 'not found' })
        // The report's picture with a chain not read counts the others only and cannot say which is missing: kept a
        // minute, like the page, so it is redrawn soon after the chain is back (audit of #439, 09.12). A case's picture
        // is of its own row only.
        const partial = !row && Object.values(m.chains).some((c) => c.error)
        return send(res, 200, png, 'image/png', { 'cache-control': partial ? 'public, max-age=60' : 'public, max-age=600' })
      }
      const build = () => {
        const html = impostorsPage({ chains: m.chains, chain: chainF, sort, row: caseRow, olderToken: Boolean(oldRow), unknownToken: tokState === 'unknown', tokenUnread: tokState === 'unread', origin: site, now: now(), generatedAt: m.generatedAt, keySale: keySale(),
          assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, irCss: `impostors.css?v=${version('/impostors.css')}`, irJs: `impostors.js?v=${version('/impostors.js')}`, qrJs: `key-qr.js?v=${version('/key-qr.js')}`, buyJs: `buy-key.js?v=${version('/buy-key.js')}`, beacon: `beacon.js?v=${version('/beacon.js')}`, ripples: `ripples.js?v=${version('/ripples.js')}` } })
        // The page's own link: the report (per chain), or the case. A case's picture changes with the list, so its link does.
        const canonical = site + '/' + reportHref({ chain: caseRow ? caseRow.chain : chainF, token: caseRow ? caseRow.address : null })
        const own = headOf(html)
        const { imageAlt } = reportMeta({ summary: reportSummary([], { now: now() }), row, chains: Object.keys(CHAINS) })
        const image = `${site}/impostors/card.png?${row ? `chain=${row.chain}&token=${row.address}&` : ''}v=${m.version}`
        return withHead(html, { url: canonical, ...seo, image, imageAlt, robots: tok && !caseRow ? 'noindex' : undefined, jsonLd: pageJsonLd({ site, url: canonical, title: own.title, description: own.description, logo: seo.logo }) })
      }
      // The report pages are few (chain × order × all) and cached like every page, until the generation moves; a case
      // page is built from the cached rows.
      // A token not on the list gets the same page whatever it is (a notice, noindex, the report's canonical), so it is
      // cached once under its own key: walking made-up addresses never builds a page per request.
      // A real case is cached too (post-deploy audit, 08.12), by every input of its page and the report's version, so a
      // list that changed is never served from an old build.
      // The chains not read are not in the key since 23.12: a chain's list is read at a refresh or goes stale on the
      // clock, and the page generation (pageInputs) moves with both.
      // ?show=all is gone (owner, 17.12): "Show all" is the 30-day key; the parameter is ignored, never a longer table.
      // The key's sale is in the page generation (pageInputs), so in every key here too.
      const page = caseRow ? casePages.get(`${m.version}|${chainF || ''}|${sort}|${caseRow.chain}|${caseRow.address}${oldRow ? '|old' : ''}`, build) : cachedPage(`/impostors?${chainF || ''}&${sort}${tokState ? `&${tokState}` : ''}`, build)
      return send(res, 200, page, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=60' })
    }
    // The side-by-side of the landing, alone on a 1200×675 page, for a picture (scripts/og/render-card.sh). It shows the
    // answer held for the landing and never asks for one of its own; not indexed, not in the sitemap.
    // The landing's live block alone, for motion.js to put a fresh answer in an open page: the same block the landing
    // carries now (a read notes that the held answer is due, as a view of the landing does), or 204 with none. Not
    // indexed. Every open landing asks for it now and then (outside review of #569): a minute's public cache and an ETag,
    // so an unchanged block is a 304, and a cap per address, LIVE_EXAMPLE_PER_MIN, past which it is a 429.
    if (sub === '/live-example') {
      if (liveAsks.over(clientIp(req))) return send(res, 429, 'slow down a little', 'text/plain; charset=utf-8', { 'cache-control': 'no-store', 'retry-after': '60', 'x-robots-tag': 'noindex' })
      // The comparison, and after it the hero's card made from the same answer, so an open page renews both (#746 review;
      // the comparison is the home page's short one since 25.12). Neither without the other.
      const held = liveExample.html()
      const block = held ? compareFor(held) : null
      const card = block ? heroCardFor(held) : null
      const html = block && card ? block + '\n' + card : null
      if (!html) return send(res, 204, '', 'text/plain; charset=utf-8', { 'cache-control': 'public, max-age=60', 'x-robots-tag': 'noindex' })
      if (liveTag.html !== html) liveTag = { html, etag: '"le-' + crypto.createHash('sha256').update(html).digest('hex').slice(0, 20) + '"' }
      const headers = { 'cache-control': 'public, max-age=60', etag: liveTag.etag, 'x-robots-tag': 'noindex' }
      if (String(req.headers['if-none-match'] || '').split(',').map((t) => t.trim().replace(/^W\//, '')).includes(liveTag.etag)) return send(res, 304, '', 'text/plain', headers)
      return send(res, 200, html, 'text/html; charset=utf-8', headers)
    }
    if (sub === '/compare-card') {
      const page = cardPage({ css: `style.css?v=${version('/style.css')}`, tagline: SITE_TAGLINE, host: new URL(site).host, liveHtml: liveExample.held() })
      return send(res, 200, page, 'text/html; charset=utf-8', { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' })
    }
    if (sub === '/status') {
      analytics.load(clientIp(req), req.headers, '/status', req.url)
      return send(res, 200, cachedPage('/status', () => withPageHead('/status', statusPage({ chains: statusNumbers(), lists: issuerLists(), anchor: anchorStatus(), agents: landingAgents(), heartbeat: heartbeatAnswer(healthHeartbeat, now()), record: statusRecordPart({ freshness: freshnessHistory(), site: siteHistory(), accuracy: accuracyOf(process.env.STP_ACCURACY_FILE || null), chainNames: Object.fromEntries(Object.keys(CHAINS).map((c) => [c, CHAIN_LABEL[c] || c])) }), now: now(), version: appVersion, usage: usageOf(dailySummaries({ dir: analyticsOpts.dir ?? process.env.STP_ANALYTICS_DIR ?? null, days: 7, today: new Date(now()).toISOString().slice(0, 10) })), assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } }), STATUS_DESCRIPTION), PAGE_CACHE_MS), 'text/html; charset=utf-8', { 'cache-control': 'no-store' })
    }
    if (sub === '/history') {
      analytics.load(clientIp(req), req.headers, '/history', req.url)
      // One chain at a time; an unknown ?chain= gets the first chain, not an error (a person followed a link).
      const hc = CHAINS[url.searchParams.get('chain')] ? url.searchParams.get('chain') : Object.keys(CHAINS)[0]
      const all = url.searchParams.get('show') === 'all'
      return send(res, 200, cachedPage(`/history?${hc}${all ? '&all' : ''}`, () => withPageHead('/history', historyPage({ store: history, pools: poolStore, record: historyRecord(), chain: hc, showAll: all, origin: site, chains: Object.keys(CHAINS), explorers: Object.fromEntries(Object.entries(CHAINS).map(([c, v]) => [c, v.explorer])), now: now(), version: appVersion, assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } }))), 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // Every call with its price (owner, 22.11). Fixed at start like the docs: built once, on first request.
    if (sub === '/api') {
      analytics.load(clientIp(req), req.headers, '/api', req.url)
      // Keyed by the free rate as it stands (RATE.perMinute), like /integrators: the page never keeps a raise that ended.
      const freeNow = RATE.perMinute
      if (!apiHtml || apiHtml.rate !== freeNow) apiHtml = { rate: freeNow, html: withPageHead('/api', apiPage({ origin: site, version: appVersion, tools: mcpTools, pass: x402.enabled ? { priceUsd: x402.priceUsd, passMinutes: x402.passMinutes, passRate: x402.passRate } : null,
        limits: { perMinute: freeNow, passportUnits: PASSPORT_UNITS, freeBatch: MAX_VERIFY_BATCH, paidBatch: PAID_VERIFY_BATCH, addressesPerUnit: ADDRESSES_PER_UNIT, widgetPerMinute: WIDGET_PER_MIN },
        assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, apiJs: `api.js?v=${version('/api.js')}`, beacon: `beacon.js?v=${version('/beacon.js')}` } })) }
      return send(res, 200, apiHtml.html, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    // The Demo Agent, live (owner, 25.11): a market search, Proof of Stock's verdicts, a quote. The one page whose CSP lets
    // the browser reach GeckoTerminal, KyberSwap and Base's RPC: the search and the quote must not pass through us.
    // The agent test's result page and badge (docs/agent-test-tz.md §4): never indexed, the badge cached under an hour.
    if (sub === '/agent-test') {
      return send(res, 200, withPageHead('/agent-test', explainerPage({ origin: publicOrigin + publicPath, exampleId: agentTestExamples[0] || null, assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, agentTestCss: `agent-test.css?v=${version('/agent-test.css')}`, apiJs: `api.js?v=${version('/api.js')}` } })), 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' })
    }
    const atm = /^\/agent-test\/([^/]+)(\/badge\.svg)?$/.exec(sub)
    if (atm) {
      const r = agentTest.result(atm[1])
      const hidden = { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' }
      if (r.status !== 200) return send(res, r.status, r.status === 410 ? 'gone' : 'not found', 'text/plain; charset=utf-8', hidden)
      const example = agentTestExamples.includes(r.receipt.test_id)
      if (atm[2]) analytics.embed(clientIp(req), req.headers, 'agent-test-badge')
      if (atm[2]) return send(res, 200, resultBadge(r.receipt, now(), { example }), 'image/svg+xml; charset=utf-8', { 'x-robots-tag': 'noindex', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" })
      return send(res, 200, resultPage({ receipt: r.receipt, now: now(), origin: publicOrigin + publicPath, example, assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, agentTestCss: `agent-test.css?v=${version('/agent-test.css')}` } }), 'text/html; charset=utf-8', { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' })
    }
    if (sub === '/demo') {
      analytics.load(clientIp(req), req.headers, '/demo', req.url)
      demoHtml ??= withPageHead('/demo', demoPage({ version: appVersion,
        assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, demoCss: `demo.css?v=${version('/demo.css')}`, demoJs: `demo.js?v=${version('/demo.js')}`, guard: `guard/${guardVersion}/`, beacon: `beacon.js?v=${version('/beacon.js')}` } }))
      return send(res, 200, demoHtml, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300', 'content-security-policy': demoCsp(SECURITY_HEADERS['content-security-policy']) })
    }
    // /lab: noindex, never cached, read fresh from the three files scripts/stocks/lab.mjs writes. Off, it is a plain 404.
    if (sub === '/lab' || sub === '/lab/lab.css') {
      if (!lab) return send(res, 404, { error: 'not found' })
      const hidden = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' }
      if (sub === '/lab/lab.css') return send(res, 200, labCss, 'text/css; charset=utf-8', hidden)
      const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(labDir, f), 'utf8')) } catch (_) { return null } }
      const html = labPage({ board: read('board.json'), golden: read('golden.json'), crash: read('crash.json'), version: appVersion,
        assets: { css: `style.css?v=${version('/style.css')}`, docsCss: `docs.css?v=${version('/docs.css')}`, labCss: `lab/lab.css?v=${labCssV}` } })
      return send(res, 200, html, 'text/html; charset=utf-8', hidden)
    }
    if (!sub.startsWith('/api/')) return notFound(req, res, sub)

    // The payment state is for monitoring: stp-health reads it every 15 minutes, and a monitor that met the free
    // minute's 402 instead of the state would miss the very alert it is for (pentest, 22.11). It costs no unit;
    // it is one small object in memory, and nginx's own per-client limit still stands in front of it.
    // The B20 outbox, for scripts/stocks/health-check.mjs: the events after its cursor, at most 200 a page, with the
    // oldest and the last sequence held (docs/b20-transfers-tz.md §5). For monitoring, like the payment state: no unit.
    if (sub === '/api/status/b20/events') {
      const after = Math.max(0, Math.floor(Number(url.searchParams.get('after')) || 0))
      const limit = Math.min(200, Math.max(1, Math.floor(Number(url.searchParams.get('limit')) || 200)))
      return send(res, 200, b20 ? { reader: 'on', durable: b20.durable, ...b20.events(after, limit) } : { reader: 'off', durable: false, events: [], oldest: null, last: 0 }, undefined, { 'cache-control': 'no-store' })
    }
    // The signal feed's state, for monitoring like the payment state: counts only, no key, no URL, no unit. What moves
    // when a signal arrives is shown to a partner key only (apps/stocks-signals.mjs status()).
    if (sub === '/api/status/signals') {
      const pk = signals.keys.fromRequest(req)
      return send(res, 200, signals.status({ full: Boolean(pk && pk.ok) }), undefined, { 'cache-control': 'no-store' })
    }
    // When stp-health last finished a pass, for the watchdog on the other host (scripts/watchdog/watchdog.mjs): a time and
    // an age, nothing else. For monitoring, like the payment state: no unit.
    if (sub === '/api/status/heartbeat') {
      return send(res, 200, heartbeatAnswer(healthHeartbeat, now()), undefined, { 'cache-control': 'no-store' })
    }
    if (sub === '/api/status/payments') {
      return send(res, 200, paymentsStatus(), undefined, { 'cache-control': 'no-store' })
    }
    // The chains served for verify alone (apps/stocks-verify-only.mjs), only while one is on; off, this path is none of ours.
    // ⚠ Never a key of /api/status: every reader of that body, the installed stdio MCP servers among them, takes each key
    // for a chain with every part, and one more key reads as a chain that is down (outside review, 26.12).
    if (verifyOnly && sub === '/api/status/verify-only') {
      return send(res, 200, { chains: verifyOnly.status() }, undefined, { 'cache-control': 'no-store' })
    }
    // The faults simulate_buy and check_before_buy served since this process started (apps/route-faults.mjs), for
    // stp-health, which tells them. For monitoring, like the payment state: counts only, no request, no unit.
    // The last sitemap build's dating (sitemapDating above), for stp-health; built: false until a crawler asks for one.
    if (sub === '/api/status/sitemap') {
      const d = sitemapDating
      return send(res, 200, d ? { built: true, ...d, age_s: Math.max(0, Math.round((now() - Date.parse(d.at)) / 1000)) } : { built: false }, undefined, { 'cache-control': 'no-store' })
    }
    if (sub === '/api/status/faults') {
      return send(res, 200, faults.status(), undefined, { 'cache-control': 'no-store' })
    }
    // Refusals by the rate limit in this UTC hour, as totals per class (apps/limit-refusals.mjs totals()): no partner's
    // name or id, no pass, no caller. Which partner was refused is for the owner only, in the host file stp-health reads.
    if (sub === '/api/status/limits') {
      return send(res, 200, limitLog.totals(), undefined, { 'cache-control': 'no-store' })
    }
    // Each trusted Base token's B20 baseline and the recent changes: a few hundred KB, so its own route. /api/status,
    // which every page view of the landing reads for its greeting, keeps the reader's counters only (outside scan, 30.11).
    // ⚠ It is the one heavy status route, so it costs a unit like any API read, and its body is built at most once every
    //   B20_STATUS_CACHE_MS, by the process's monotonic clock: a client polling it in a loop reads the same bytes
    //   (outside review, 01.12). No monitor reads it; stp-health reads /api/status/b20/events.
    if (sub === '/api/status/b20') {
      if (await limitGate(req, res, {})) return
      const t = performance.now()
      if (!b20StatusBody || t - b20StatusBody.at >= B20_STATUS_CACHE_MS) b20StatusBody = { at: t, buf: Buffer.from(JSON.stringify(b20 ? { reader: 'on', chunk_splits: b20.counters.chunk_splits || 0, tokens: b20.snapshots(), changes: b20.changes() } : { reader: 'off', chunk_splits: 0, tokens: {}, changes: [] })) }
      return send(res, 200, b20StatusBody.buf, undefined, { 'cache-control': 'no-store' })
    }

    // The pass on its own: a route made to be bought (22.11, x402 v2 and the catalogues that list paid routes). Without a
    // live pass it is always the 402, whatever the free minute holds, so a catalogue probing it sees the offer; paid, or
    // with a pass already live, it answers what the pass is. Failed purchases are capped per client by passGate. It
    // costs no unit: buying must work for a client the limiter has refused.
    if (sub === '/api/pass') {
      const cors = { 'access-control-allow-origin': '*' }
      if (!x402.enabled) return send(res, 404, { error: 'paid passes are not enabled on this server' }, undefined, cors)
      // A key sent and refused: its 401 or 403, never a pass bought beside it that its requests could not use (keyRefused).
      if (keyRefused(req, res, cors)) return
      // Never sold where it buys nothing (coordinator review of #707): while a raise of the free minute reaches the pass's
      // rate, a pass adds no units, so this is a plain 429 with no offer, and a payment sent with it is not taken.
      if (!x402.passActive(clientKey(clientIp(req))) && !(x402.passRate > RATE.perMinute)) return send(res, 429, { error: `no pass is sold now: the free minute is ${RATE.perMinute} units, as much as a pass gives (${x402.passRate})`, ...codeFields('rate_limited') }, undefined, { ...cors, 'cache-control': 'no-store', 'retry-after': '60' })
      if (await passGate(req, res, { cors, why: 'a pass is sold here', extensions: PASS_BAZAAR, v2Body: true })) return
      const until = typeof x402.passUntil === 'function' ? x402.passUntil(clientKey(clientIp(req))) : 0
      return send(res, 200, { pass: { active: true, until: until ? new Date(until).toISOString() : null, minutes: x402.passMinutes, units_per_minute: x402.passRate } }, undefined, { ...cors, 'cache-control': 'no-store' })
    }

    // The 30-day key (apps/stocks-key-sale.mjs): one x402 payment of exactly 50 USDC, the key in the paid answer, once.
    // A GET, as every paid route here; it costs no unit, like /api/pass, and failed payments are capped per client as on every paid route.
    if (sub === KEY30_PATH) return routeKey30(req, res)

    // The paid history series (apps/stocks-series.mjs): every refusal first, then the pass and its credits.
    if (sub === '/api/history/series') return routeSeries(req, res, url)

    // A query refused by its chain, address or ticker alone, before the gate (answeredEarly, apps/input-first.mjs).
    if (answeredEarly(req, res, sub, url, sub === '/api/passport' ? PASSPORT_UNITS : 1)) return
    // Case events older than the free window, asked with no key at all: only a key opens them (olderGate; a pass does
    // not), so that 403 is answered before the gate too, charged as every refusal answered there (earlyAllowed): never a
    // 402, never a pass bought that could not open them. A key, valid or not, goes through the gate as before.
    if (sub === '/api/history/cases' && !signals.keys.fromRequest(req) && olderCasesAsked(url.searchParams) && earlyAllowed(req, res, 1)) return olderRefused(res, { 'access-control-allow-origin': '*' }, `case events older than ${CASES_FREE_DAYS} days`)
    return answerThenCharge(req, res, (o) => limitGate(req, res, { units: sub === '/api/passport' ? PASSPORT_UNITS : 1, ...o }), (out) => memoryAnswer(req, out, url, sub))
  }

  /** Every other metered route, past the gate, and the 404 of an address that is none: each answers from what this process holds. */
  async function memoryAnswer (req, res, url, sub) {
    const chain = url.searchParams.get('chain')
    if (sub === '/api/hit') {
      const hit = parseHit(url.searchParams, Object.keys(CHAINS), beaconPageExists)
      if (hit) analytics.hit(clientIp(req), req.headers, hit)
      return send(res, 204, '', 'text/plain', { 'cache-control': 'no-store' })
    }
    // /api/status is per chain and nothing else: its readers (the site's Status dot and status line, the outside
    // canary) take every key as a chain, and a 'payments' key beside the chains turned the dot red and the canary
    // false (20.11). The payment state has its own route, read by stp-health.
    // How many AI agents used it in the last 30 days, with its time and what an agent is (owner, 08.12). Its own route:
    // /api/status carries chains and nothing else (above). null with a reason when the store is not ready.
    if (sub === '/api/status/agents') {
      return send(res, 200, agentCount.status(), undefined, { 'access-control-allow-origin': '*', 'cache-control': 'no-store' })
    }
    if (sub === '/api/status') {
      // Each chain's freshness history beside its numbers now (apps/stocks-record.mjs), and the accuracy lab's state.
      const fh = freshnessHistory()
      const body = statusNumbers()
      for (const c of Object.keys(body)) if (fh[c]) body[c] = { ...body[c], freshness_history: fh[c].stats, freshness_history_error: fh[c].error }
      return send(res, 200, body, undefined, { 'cache-control': 'no-store' })
    }
    // The exam as a shields.io endpoint badge (outside review, 21.11: put the score beside the README title). The score is
    // read here at every request, so no number is ever written into the repository.
    if (sub === '/api/exam/badge.json') {
      const r = exam.get()
      const ok = r.status === 200 && Number.isInteger(r.body?.passed) && Number.isInteger(r.body?.total) && r.body.total > 0
      const badge = ok
        ? { schemaVersion: 1, label: 'public exam', message: `${r.body.passed}/${r.body.total}`, color: r.body.passed === r.body.total ? 'brightgreen' : 'orange' }
        : { schemaVersion: 1, label: 'public exam', message: 'unavailable', color: 'lightgrey' }
      return send(res, 200, badge, undefined, { 'access-control-allow-origin': '*', 'cache-control': ok ? 'public, max-age=300' : 'no-store' })
    }
    if (sub === '/api/exam') {
      const r = exam.get()
      return send(res, r.status, r.body, undefined, { 'access-control-allow-origin': '*', 'cache-control': r.status === 200 ? 'public, max-age=300' : 'no-store' })
    }
    if (sub === '/api/history') {
      // The index, with where the life of each pool is (apps/stocks-pools.mjs) beside the cases and the registry.
      const idx = historyIndex({ store: history, chains: Object.keys(CHAINS), now: now() })
      // The track record (apps/stocks-record.mjs): the cases we opened per week and their closes, our errors apart; the
      // impostor token list's version history; the accuracy lab's state; where each part comes from.
      impostorTokenList()
      idx.track_record = { anchors: 'anchors/', impostor_token_list: { path: IMPOSTOR_LIST_PATH.slice(1), state: impostorListState(), instead_while_not_served: insteadNow(), versions: listVersions.history('impostors') }, accuracy: accuracyOf(process.env.STP_ACCURACY_FILE || null), freshness: 'api/status (freshness_history per chain)', note: 'Computed when asked, from the case archive and the anchor directory; a case\'s first anchor is the manifest of the day its first observed row was written.' }
      for (const c of Object.keys(idx.chains || {})) {
        idx.chains[c].cases.record = caseRecord({ events: history.raw(c).events })
        const pl = poolStore.list(c, { limit: 1 })
        idx.chains[c].pools = { tracked: pl.tracked, tracking_started_at: pl.tracking_started_at, counts: pl.counts, window_days: pl.window_days, in_window: pl.count, list: `api/history/pools?chain=${c}`, token: `api/history/pools?chain=${c}&token=0x...` }
      }
      return send(res, 200, idx, undefined, { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' })
    }
    if (sub === '/api/history/cases' || sub === '/api/history/registry') {
      const cors = { 'access-control-allow-origin': '*' }
      const chains = chain ? [chain] : Object.keys(CHAINS)
      if (chain && !CHAINS[chain]) return send(res, 400, { error: `chain must be one of ${Object.keys(CHAINS).join(', ')}` }, undefined, cors)
      if (sub === '/api/history/registry') {
        const date = url.searchParams.get('date')
        if (date && !chain) return send(res, 400, { error: 'date needs a chain' }, undefined, cors)
        // Free at any date (audit of #442, 09.12): an old issuer list is the issuer's own data, receipts check against it,
        // and /api/list/<hash> serves any snapshot the index names. The pass sells the case archive, not the lists.
        const out = chains.map((c) => history.registry(c, { date }))
        if (out[0].status === 400) return send(res, 400, { error: out[0].error }, undefined, cors)
        return send(res, 200, chain ? out[0] : { chains: Object.fromEntries(chains.map((c, i) => [c, out[i]])) }, undefined, { ...cors, 'cache-control': 'public, max-age=300' })
      }
      const since = url.searchParams.get('since')
      if (since && !isIsoTime(since)) return send(res, 400, { error: 'since must be an ISO time' }, undefined, cors)
      const until = url.searchParams.get('until')
      if (until && !isIsoTime(until)) return send(res, 400, { error: 'until must be an ISO time' }, undefined, cors)
      const event = url.searchParams.get('event')
      // The same list and words as apps/input-first.mjs CASE_EVENTS, which answers this before the gate.
      if (event && !CASE_EVENTS.includes(event)) return send(res, 400, { error: 'event must be one of opened, kind_changed, listed, gone' }, undefined, cors)
      // Older than the free window: a since before it, or any until (walking the archive back). Without a partner key, a
      // 403 that says where the rest is, never a shorter answer that reads as "nothing older" (owner, 09.12 and 17.12).
      const older = olderCasesAsked(url.searchParams)
      if (older && await olderGate(req, res, cors, `case events older than ${CASES_FREE_DAYS} days`)) return
      const opts = { since, until, event, full: older, limit: Math.min(BULK_MAX, Math.max(1, Number(url.searchParams.get('limit')) || BULK_MAX)) }
      const out = chains.map((c) => history.cases(c, opts))
      // Paid, or asked with a key (an invalid one never gets here: limitGate answers 401): never shared by a cache, at the
      // edge or anywhere else, even inside the free window (audit of #588). A public answer says it varies on the key.
      const keyed = Boolean(req.headers['x-pos-key'])
      return send(res, 200, chain ? out[0] : { chains: Object.fromEntries(chains.map((c, i) => [c, out[i]])) }, undefined, older || keyed ? { ...cors, 'cache-control': 'private, no-store' } : { ...cors, 'cache-control': 'public, max-age=300', vary: 'X-POS-Key' })
    }
    // The life of each pool (apps/stocks-pools.mjs): one token's pools and events, or every token's events of the week.
    if (sub === '/api/history/pools') {
      const cors = { 'access-control-allow-origin': '*' }
      if (chain && !CHAINS[chain]) return send(res, 400, { error: `chain must be one of ${Object.keys(CHAINS).join(', ')}` }, undefined, cors)
      const token = url.searchParams.get('token')
      if (token != null) {
        if (!chain) return send(res, 400, { error: 'token needs a chain' }, undefined, cors)
        if (!/^0x[0-9a-fA-F]{40}$/.test(token)) return send(res, 400, { error: 'token must be a 0x address' }, undefined, cors)
        return send(res, 200, poolStore.token(chain, token.toLowerCase()), undefined, { ...cors, 'cache-control': 'public, max-age=300' })
      }
      const since = url.searchParams.get('since')
      if (since && !isIsoTime(since)) return send(res, 400, { error: 'since must be an ISO time' }, undefined, cors)
      const event = url.searchParams.get('event')
      if (event && !POOL_EVENTS.includes(event)) return send(res, 400, { error: `event must be one of ${POOL_EVENTS.join(', ')}` }, undefined, cors)
      const opts = { since, event, limit: Math.min(BULK_MAX, Math.max(1, Number(url.searchParams.get('limit')) || BULK_MAX)) }
      const chains = chain ? [chain] : Object.keys(CHAINS)
      const out = chains.map((c) => poolStore.list(c, opts))
      return send(res, 200, chain ? out[0] : { chains: Object.fromEntries(chains.map((c, i) => [c, out[i]])) }, undefined, { ...cors, 'cache-control': 'public, max-age=300' })
    }
    // One address on one day, from the archive, free (apps/stocks-archive.mjs). A window, not a download.
    if (sub === '/api/archive/at') {
      const cors = { 'access-control-allow-origin': '*' }
      const r = archiveOn(chain, url.searchParams.get('address'), url.searchParams.get('date'))
      if (r.status !== 200) return send(res, r.status, { error: r.error }, undefined, cors)
      return send(res, 200, r.body, undefined, { ...cors, 'cache-control': 'public, max-age=300' })
    }
    if (sub === '/api/matrix') {
      const m = matrixOf()
      if (!m.body) return send(res, 503, { error: `the ${m.missing.join(' and ')} registry is not loaded yet`, missing: m.missing }, undefined, { 'retry-after': '30' })
      return send(res, 200, { market_now: usEquitySession(now()), ...m.body }, undefined, { 'cache-control': 'public, max-age=60' })
    }
    if (sub === '/api/impostors') {
      if (chain && !CHAINS[chain]) return send(res, 400, { error: `chain must be one of ${Object.keys(CHAINS).join(', ')}` })
      const limit = Math.min(BULK_MAX, Math.max(1, Number(url.searchParams.get('limit')) || 30))
      const t = now()
      const out = {}
      for (const c of Object.keys(CHAINS)) {
        if (chain && c !== chain) continue
        const { j, items, error } = publishedImpostors(c)
        // The public window in the file's own order, strongest kind first and then newest (so a burst of weak flags never
        // pushes a symbol copy out of the first `limit`; audit of #588), no deployer or buyer field per look-alike (owner,
        // 17.12; apps/stocks-impostors-public.mjs). The counts below are of the whole list.
        const recent = items ? publicWindow(items, { now: t }) : null
        const stats = buyerStats.get(c)
        // published: the look-alikes this answer and the /impostors page show (after the issuer gate), where listed is
        // the list file's own count, which may still hold one its issuer has listed since (the weekly digest reads published).
        out[c] = items ? { generated_at: j.generated_at, counts: j.counts, listed: j.listed, published: items.length, note: j.note, untrusted_text: UNTRUSTED_TEXT_NOTE, bought: boughtPublic(boughtTotals(stats, items.map((i) => i.address))), bought_as_of: stats?.as_of ?? null,
          new_last_7_days: newInWeek(items, t), window_days: PUBLIC_WINDOW_DAYS, in_window: recent.length,
          items: recent.slice(0, limit).map((i) => { const o = originalOf(c, i.registry_address); return { ...i, registry_address: o.listed_address, ...(o.listed_address_held ? { listed_address_held: o.listed_address_held } : {}) } }), older: keyOnlyOf(keySale()) } : { error }
      }
      // A chain whose list could not be checked is not cached (audit, 08.12, zA2); a checked list a minute, as /verify.
      // Asked for one chain whose list could not be checked, the answer is 503, not a 200 a cache or a client takes for a
      // list (outside audit, 08.12, F-07); the body still says why.
      if (chain && out[chain] && out[chain].error) return send(res, 503, { chains: out }, undefined, { 'cache-control': 'no-store', 'retry-after': '30' })
      return send(res, 200, { chains: out }, undefined, { 'cache-control': Object.values(out).some((o) => o.error) ? 'no-store' : 'public, max-age=60' })
    }
    if (sub === '/api/find' || sub === '/api/overview') {
      if (chain && !CHAINS[chain]) return send(res, 400, { error: `chain must be one of ${Object.keys(CHAINS).join(', ')}` })
      const { byChain, missing } = loaded()
      if (!Object.keys(byChain).length) return send(tag5xx(res, listUnreadReason(chain && CHAINS[chain] ? chain : null)), 503, { error: 'no issuer registry is loaded yet' }, undefined, { 'retry-after': '30' })
      const scope = chain ? (byChain[chain] ? { [chain]: byChain[chain] } : null) : byChain
      if (!scope) return send(tag5xx(res, listUnreadReason(chain)), 503, { error: `the ${chain} registry is not loaded yet` }, undefined, { 'retry-after': '30' })
      if (sub === '/api/overview') { const t = now(); return send(res, 200, { market_now: usEquitySession(t), market: marketBlock(t), chains: overview(scope, { now: t, staleS: OVERVIEW_STALE_S }), missing }, undefined, { 'cache-control': 'public, max-age=60' }) }
      const q = String(url.searchParams.get('q') || '').trim().slice(0, 64)
      if (!q) return send(res, 400, bodyWithFix('find_stock_token', 400, { error: 'q is required' }))
      const found = findAcross(scope, q)
      // One chain: what a no match covers (evm/core/stocks/coverage.mjs). Across chains, from each chain's own coverage
      // (answer-code audit, 14.12, C5): coverage_by_chain says it per chain, combinedCoverage decides the answer's.
      const cov = searchCoverage(chain, found, q)
      return send(res, 200, withNextBody('find_stock_token', { status: 200, body: { ...found, ...cov, ...findCode(found, cov), ...heldMatches(chain ? [chain] : Object.keys(CHAINS), q), missing } }, { chain }), undefined, { 'cache-control': 'public, max-age=60' })
    }
    if (sub === '/api/passport') {
      // ?ticker= instead of ?address=: the rule every tool shares (evm/core/stocks/ticker-arg.mjs, owner 15.12).
      let address = url.searchParams.get('address')
      const ticker = url.searchParams.get('ticker')
      if (ticker != null) {
        if (address != null) return send(res, 400, { error: 'pass address or ticker, not both', code: 'bad_arguments' })
        if (!CHAINS[chain]) return send(res, 400, { error: `chain must be one of ${Object.keys(CHAINS).join(', ')}` })
        if (!TICKER.test(ticker)) return send(res, 400, { error: 'ticker must be 1 to 16 letters, digits, dots or dashes (TSLA, TSLAc or an ISIN); with a company name, ask /api/find for the address', code: 'bad_arguments' })
        let t
        try { t = resolveTokenArg(simData.find, chain, ticker) } catch (e) { return send(tag5xx(res, caughtReason(e, () => listUnreadReason(chain))), 503, { error: e && e.public ? e.message : 'registry unavailable' }, undefined, { 'retry-after': '30' }) }
        if (t.refusal) return send(res, 400, withNextBody('get_stock_passport', { status: 400, body: tickerRefusalBody(t, chain, { tool: 'GET /api/passport', nothing: 'No passport was given.' }) }, { chain }))
        address = t.address
      }
      const r = await passportOf(chain, address, url.searchParams.get('hours'))
      if (ticker != null && r.status === 200 && r.body) r.body = { ...r.body, resolved_from_ticker: ticker }
      // The chart's points only for a caller that draws them.
      if (r.status === 200 && url.searchParams.get('series') !== '1') { const { series_points: _sp, ...rest } = r.body; r.body = rest }
      // The decision as a code (evm/core/stocks/answer-codes.mjs), by the same fail-closed rule as the MCP lead.
      if (r.status === 200 && r.body) r.body = { ...r.body, ...codeFields(decisionCodeOf(r.body, r.body.in_registry === true)) }
      return send(carry5xx(r, res), r.status, withNextBody('get_stock_passport', r, { chain }), undefined, r.status === 200 ? { 'cache-control': 'public, max-age=60' } : r.status === 503 ? { 'retry-after': '30' } : {})
    }
    return send(res, 404, { error: 'not found' })
  }

  const server = http.createServer((req, res) => {
    req[PEER] = (req.socket && req.socket.remoteAddress) || ''
    // Every answer is timed by route group (the path's first word, never the rest or the query) for /stats.
    const t0 = performance.now()
    res[STARTED] = t0
    // Set before any route writes, so writeHead merges them into every answer: pages, the API, /mcp, the x402 module's.
    // A refusal (4xx, 5xx) carries no data and drops them: the 402's headers must stay under the 4 KB nginx reads.
    for (const [h, v] of tdm) res.setHeader(h, v)
    const writeHead = res.writeHead
    res.writeHead = function (status, ...rest) { if (status >= 400) for (const [h] of tdm) this.removeHeader(h); return writeHead.call(this, status, ...rest) }
    res.once('finish', () => { try { const p = String(req.url || '').split('?')[0]; timings.request(routeGroup(p.startsWith(BASE_PATH + '/') ? p.slice(BASE_PATH.length) : p, res.statusCode), performance.now() - t0, res.statusCode, reasonOfFinished(res)) } catch (_) { /* a timing never breaks an answer */ } })
    // A request from one of our own probes has its node calls counted under `own-probes`, every other one in stp-web's
    // own line (apps/rpc-sources.mjs): the context follows every await of the handler, /mcp's included.
    asRequestSource(req, () => route(req, res)).catch((e) => {
      log('[stocks-web] ' + (e && e.stack || e))
      // The path's template only (pathTemplate in apps/error-report.mjs), never the raw path or the query.
      let p = '/'
      try { p = new URL(req.url, 'http://x').pathname } catch (_) { /* the template of nothing */ }
      reportError('request', e, { route: p })
      if (!res.headersSent) send(tag5xx(res, 'unhandled'), 500, { error: 'internal error' })
    })
  })
  server.requestTimeout = 20_000
  server.headersTimeout = 10_000
  // A stop lets the requests in flight finish, for at most STP_DRAIN_MS (one that carries a payment, PAY_DRAIN_MS),
  // while new connections wait in systemd's socket for the next process (apps/graceful-stop.mjs).
  const drain = (drainOpts.create || createDrain)(server, { drainMs: drainOpts.ms ?? drainMsOf(), payDrainMs: drainOpts.payMs ?? PAY_DRAIN_MS, isPayment: (incoming) => paymentOf(incoming) !== null, log })
  let timer = null, sweepTimer = null
  return {
    server, refreshAll, x402,
    // The B20 reader's cycle, for the tests that run one on purpose; the timer runs it in refreshAll.
    b20Refresh: () => asService(RPC_SOURCE.b20, refreshB20).finally(bumpPages),
    // The code reader's cycle (apps/code-reader.mjs), for the tests; the timer runs it in refreshAll.
    codeRefresh: () => asService(RPC_SOURCE.code, refreshCode).finally(bumpPages),
    codeStatus: () => (codeOn ? codeReader.status() : null),
    /** Turn the code reader (code_fingerprint) on or off. Only the running service calls it; a test passes code.enabled. */
    code (on) { codeOn = on === true },
    examRefresh: (force) => exam.refresh(force),
    // Coinbase's announced dividends and splits, for the tests: refreshAll does not await the read.
    corporateActionsRefresh: () => corporateActions.refresh().finally(bumpPages),
    // The co-issuer lists (apps/stocks-co-issuers.mjs), for the tests that wait for a read refreshAll does not await.
    coRefresh: () => asService(RPC_SOURCE.coLists, () => coLists.refresh()).finally(bumpPages),
    // The chains served for verify alone, for the tests that wait for their read; nothing with every switch off.
    verifyOnlyRefresh: () => (verifyOnly ? verifyOnly.refresh() : Promise.resolve()),
    // The new-listing hold's chain checks under way (apps/stocks-listing-hold.mjs), for the tests that wait for them.
    holdSettled: () => listingHold.settled(),
    // How many Impostor Report case pages are held built, for the test that they are cached and bounded.
    casePagesHeld: () => casePages.size,
    // How many times /api/status's readings_priced ran overview(), for the test that it is memoized per minute.
    pricedComputes: () => pricedComputes,
    casePagesBytes: () => casePages.bytes,
    // The page generation now (pageInputs), for the tests that a refresh moves it.
    pageGeneration: () => pageInputs(),
    // `fd` is a listening socket handed over by systemd (systemdListenFd); without one the server binds port and host.
    /** Turn the landing's live example on or off. Only the running service calls it: a server built by a test asks no one. */
    example (on) { exampleOn = on === true },
    async start (port, host, { fd = null } = {}) {
      timings.start()
      await refreshAll()
      timer = setInterval(() => { refreshAll().catch(() => {}) }, REGISTRY_TTL_MS); timer.unref()
      sweepTimer = setInterval(() => { try { agentTest.sweep() } catch (e) { log(`[agent-test] sweep: ${e.message}`) } }, 3600e3); sweepTimer.unref()
      signals.start()
      limitLog.start()
      try { payments.start() } catch (_) { /* the payment context never stops the site */ }
      await new Promise((resolve) => (fd != null ? server.listen({ fd }, resolve) : server.listen(port, host, resolve)))
      return server.address()
    },
    agentTest,
    // The limiter, for the tests of a refund across a second boundary.
    limiter: { limited: (ip, units, charge) => limited(ip, units, charge), refund },
    // simulate_buy's view of the site (the verdict, the list proof, the passport), for the tests of one snapshot.
    simData,
    // The signal feed, its webhooks and keys, for the tests (apps/stocks-signals.mjs).
    signals,
    // The refusal counts, for the tests (apps/limit-refusals.mjs).
    limitLog,
    // What each payment was for (apps/payment-context.mjs), for the tests.
    payments,
    // The requests in flight first (each still counted, its timing kept), then the timers, then the day's files written.
    async stop () {
      const d = await drain.stop()
      if (!d.drained) log(`[stocks-web] stopped with ${d.cut} request(s) cut${d.settling ? ` and ${d.settling} settlement(s) still running` : ''} after ${Math.round(d.ms / 1000)} s`)
      corporateActions.stop()
      clearInterval(timer); clearInterval(sweepTimer); signals.stop(); timings.stop(); limitLog.stop()
      // The scans' counts are written by a timer: what is left goes to disk now (apps/wallet-scan-log.mjs).
      await scanLog.stop()
      await oboLog.stop()
      // The passes' counters, with the clean mark: a pass still live is not called partial after the restart.
      try { payments.stop() } catch (_) {}
    },
    /** Requests in flight, and whether a stop has begun: for the tests. */
    drainState: () => ({ inFlight: drain.inFlight(), settling: drain.settlingNow(), draining: drain.draining() }),
    // The server's timings, for the tests of /stats' Server tab.
    timings,
  }
}

/**
 * The listening socket systemd passed in, by its socket-activation protocol: exactly one descriptor (fd 3), meant for
 * this process. Null when there is none, and the server binds the port itself as before.
 *
 * Why (measured on the host, 20.11): the server reads both issuer registries before it listens, about 9 s, and during
 * every deploy restart nginx found the port closed and answered 502. With deployment/systemd/stp-web.socket the port
 * belongs to systemd and stays open across the restart, so a request in that gap waits in the kernel's queue and is
 * answered by the new process instead of being refused.
 */
export function systemdListenFd (env = process.env, pid = process.pid) {
  if (env.LISTEN_FDS !== '1' || Number(env.LISTEN_PID) !== pid) return null
  return 3
}

if (isEntryPoint(import.meta.url)) {
  // Every JSON-RPC call this run makes, by method, paid node or free (scripts/lib/rpc-usage.mjs): one [rpc-usage] line an hour.
  installRpcUsage({ service: 'stp-web', script: 'stocks-web', hourly: true })
  // Errors to Sentry, only with SENTRY_DSN (the host's /etc/pos/sentry.env; apps/error-report.mjs). Never printed.
  const errorReport = createErrorReporter({ dsn: process.env.SENTRY_DSN || null, release: releaseOf(path.join(path.dirname(fileURLToPath(import.meta.url)), '..')), environment: process.env.SENTRY_ENVIRONMENT || 'production', spoolDir: process.env.STP_ERRORS_DIR || null })
  delete process.env.SENTRY_DSN // nothing this process starts or prints needs it
  if (errorReport.enabled) {
    // A crash is observed, never handled: Node ends the process as it would have, after the event is in the spool.
    process.on('uncaughtExceptionMonitor', (e, origin) => errorReport.captureProcess(e, origin))
    console.log('[errors] reporting errors to Sentry')
    errorReport.flushSpool().catch(() => {})
  }
  // The landing's live example is asked only by the running service; STP_LANDING_EXAMPLE=0 turns it off.
  const app = createStocksWeb({ errorReport, compare: await loadCompare(), terminal: await loadTerminal() })
  app.example(process.env.STP_LANDING_EXAMPLE !== '0')
  // The code reader (code_fingerprint) runs in the service; STP_CODE_FINGERPRINT=off turns it off.
  app.code(process.env.STP_CODE_FINGERPRINT !== 'off')
  const fd = systemdListenFd()
  // Not passed on to anything this process might start: the descriptor was meant for this one.
  delete process.env.LISTEN_FDS; delete process.env.LISTEN_PID; delete process.env.LISTEN_FDNAMES
  const a = await app.start(Number(process.env.STOCKS_WEB_PORT || 3005), process.env.STOCKS_WEB_HOST || '127.0.0.1', { fd })
  console.log(`[stocks-web] listening on ${a.address}:${a.port}${fd != null ? ' (socket from systemd)' : ''}`)
  // A signal ends the process only once the app's stop is done: the drain of what it took (apps/graceful-stop.mjs).
  stopOnSignals(app)
}

// @ts-check
// apps/ai-catalog.mjs: the AI Catalog (https://ai-catalog.io/spec/, release candidate 0.9, read 30.12) at
// /.well-known/ai-catalog.json: one domain-level file that says which AI artifacts we publish. PulseMCP lists a server
// from the address of this file.
//
// One entry, our MCP server, pointing to the Server Card (apps/mcp-server-card.mjs) by address. Name and version come
// from server.json, as the card's do, so the two cannot drift.

import { SERVER_CARD_PATHS, SERVER_CARD_TYPE } from './mcp-server-card.mjs'

export const AI_CATALOG_PATH = '/.well-known/ai-catalog.json'
/** The media type the spec asks for over HTTP. */
export const AI_CATALOG_TYPE = 'application/ai-catalog+json'
/** The release candidate's own version string; final v1.0 will say "1.0". */
export const AI_CATALOG_SPEC_VERSION = '0.9'
export const AI_CATALOG_DESCRIPTION = 'The pre-trade layer for AI agents buying tokenized stocks. A read-only MCP server: before a purchase an agent can ask whether the token is the one the issuer listed, what its size gets on the pool, and whether the swap goes through, unsigned. Base and Robinhood Chain.'

/**
 * The catalog. `serverJson` is the parsed server.json; `origin` the public site.
 * @param {{ serverJson: { title?: string, version?: string }, origin: string }} args
 */
export function aiCatalog ({ serverJson, origin }) {
  const { title, version } = serverJson
  if (!title || !version) throw new Error('server.json lacks a title or version')
  const domain = new URL(origin).hostname
  return {
    specVersion: AI_CATALOG_SPEC_VERSION,
    host: { displayName: title, identifier: domain, documentationUrl: `${origin}/docs/` },
    entries: [{
      identifier: `urn:air:${domain}:proof-of-stock:mcp`,
      type: SERVER_CARD_TYPE,
      url: origin + SERVER_CARD_PATHS[1],
      displayName: title,
      description: AI_CATALOG_DESCRIPTION,
      version,
      tags: ['mcp', 'tokenized-stocks', 'pre-trade', 'rwa', 'base', 'robinhood-chain'],
      publisher: { identifier: domain, displayName: title, identityType: 'dns' },
    }],
  }
}

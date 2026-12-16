// apps/mcp-server-card.mjs: the MCP Server Card (SEP-2127, "MCP Server Cards - HTTP Server Discovery", Final, schema
// v1 of the modelcontextprotocol experimental-ext-server-card repository, read 16.12). Static metadata a client reads
// before it connects: who the server is and where it answers.
//
// Built from server.json (as published to the official registry) and the server's own tool list, never a copied list,
// so it cannot drift from either. Served at the path the SEP recommends, <endpoint>/server-card, and at
// /.well-known/mcp/server-card.json, where discovery drafts and crawlers look.
//
// The SEP leaves tools, resources and prompts out of the card on purpose. The card's own fields follow the schema
// exactly; the tool names with a one-line description each ride in _meta under our reverse-DNS key, which the schema
// allows, so a client that wants them before connecting has them and a strict validator still passes the card. Every
// line there is the first sentence of the description tools/list already publishes: nothing the public list does not.

import crypto from 'node:crypto'

export const SERVER_CARD_SCHEMA = 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json'
/** The SEP's media type, sent when a client asks for it; plain JSON otherwise. */
export const SERVER_CARD_TYPE = 'application/mcp-server-card+json'
/** Where the card answers: the SEP's recommended place beside the endpoint, and the well-known path. */
export const SERVER_CARD_PATHS = Object.freeze(['/mcp/server-card', '/.well-known/mcp/server-card.json'])
/** Our _meta key for the tool list (reverse DNS, as the schema asks; the modelcontextprotocol and mcp prefixes are reserved). */
export const SERVER_CARD_TOOLS_KEY = 'com.proofofstock/tools'
/** The SEP's CORS and caching for a card: anyone may read it, a GET only, and it may be cached for an hour. */
export const SERVER_CARD_HEADERS = Object.freeze({
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET',
  'access-control-allow-headers': 'Content-Type, If-None-Match',
  'access-control-expose-headers': 'ETag',
  'cache-control': 'public, max-age=3600',
})

const ONE_LINE_MAX = 200

/** A tool's description cut to its first sentence, at most ONE_LINE_MAX characters: a prefix of what tools/list says. */
export function oneLineOf (description) {
  const text = String(description || '').replace(/\s+/g, ' ').trim()
  const m = text.match(/^.*?[.?!](?=\s|$)/)
  const first = m ? m[0] : text
  if (first.length <= ONE_LINE_MAX) return first
  return first.slice(0, ONE_LINE_MAX - 1).replace(/\s+\S*$/, '') + '…'
}

/**
 * The card. `serverJson` is the parsed server.json; `tools` the server's tools/list (toolsFor); `origin` the public
 * site, so the endpoint is the one this site serves. Only the fields the schema defines, from server.json, plus the
 * tool names and their first sentences in _meta.
 */
export function serverCard ({ serverJson, tools, origin, protocolVersions = [] }) {
  const sj = serverJson || {}
  if (!sj.name || !sj.version || !sj.description) throw new Error('server.json lacks a name, version or description')
  const card = {
    $schema: SERVER_CARD_SCHEMA,
    name: sj.name,
    version: sj.version,
    description: sj.description,
  }
  if (sj.title) card.title = sj.title
  if (sj.websiteUrl) card.websiteUrl = sj.websiteUrl
  if (sj.repository?.url && sj.repository?.source) card.repository = { url: sj.repository.url, source: sj.repository.source }
  if (Array.isArray(sj.icons) && sj.icons.length) card.icons = sj.icons.map((i) => ({ src: i.src, ...(i.mimeType ? { mimeType: i.mimeType } : {}), ...(i.sizes ? { sizes: [...i.sizes] } : {}) }))
  card.remotes = [{ type: 'streamable-http', url: `${origin}/mcp`, ...(protocolVersions.length ? { supportedProtocolVersions: [...protocolVersions] } : {}) }]
  card._meta = { [SERVER_CARD_TOOLS_KEY]: tools.map((t) => ({ name: t.name, description: oneLineOf(t.description) })) }
  return card
}

/** The card as served: its bytes and a strong ETag over them, so a client's If-None-Match gets a 304. */
export function servedCard (card) {
  const body = Buffer.from(JSON.stringify(card, null, 2) + '\n')
  return { body, etag: `"${crypto.createHash('sha256').update(body).digest('hex').slice(0, 32)}"` }
}

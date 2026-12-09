// One-click install links for the MCP server, built from the URL the page already shows (`__MCP_URL__`), so a staging or
// preview host hands out its own address and never production's.
//
// Only formats a vendor documents (checked 08.12.2026):
// - Cursor: cursor://anysphere.cursor-deeplink/mcp/install?name=$NAME&config=$BASE64_ENCODED_CONFIG, where the config is
//   the server's own mcp.json entry without its name, base64 of JSON.stringify, then URL-encoded. The https form
//   cursor.com/install-mcp takes the same two parameters and opens the app, showing the same entry as a fallback.
// - VS Code: vscode:mcp/install?<encodeURIComponent(JSON.stringify({ name, ...config }))>, Insiders with vscode-insiders:.
//   A web page cannot rely on an app scheme, so the documented wrapper https://vscode.dev/redirect?url=<encoded link>
//   carries it (it answers 302 to the app link).
// - LM Studio: lmstudio://add_mcp?name=&config=<base64 JSON>, with the https button form lmstudio.ai/install-mcp.
// Claude (Desktop and claude.ai), ChatGPT and Windsurf document no link that pre-fills a remote server: those keep the
// copy blocks.

export const MCP_CLIENT_NAME = 'proofofstock'

const b64 = (o) => Buffer.from(JSON.stringify(o), 'utf8').toString('base64')

/** The install links for one MCP URL. Plain URLs, not HTML-escaped. */
export function installLinks (mcpUrl, name = MCP_CLIENT_NAME) {
  const u = String(mcpUrl)
  if (!/^https?:\/\/[^\s"'<>]+$/.test(u)) throw new Error('installLinks: not an http(s) URL: ' + u)
  const entry = b64({ url: u })
  const vs = encodeURIComponent(JSON.stringify({ name, type: 'http', url: u }))
  const q = `name=${encodeURIComponent(name)}&config=${encodeURIComponent(entry)}`
  return {
    cursor: `https://cursor.com/install-mcp?${q}`,
    cursorApp: `cursor://anysphere.cursor-deeplink/mcp/install?${q}`,
    vscode: `https://vscode.dev/redirect?url=${encodeURIComponent('vscode:mcp/install?' + vs)}`,
    vscodeApp: `vscode:mcp/install?${vs}`,
    vscodeInsiders: `https://vscode.dev/redirect?url=${encodeURIComponent('vscode-insiders:mcp/install?' + vs)}`,
    lmstudio: `https://lmstudio.ai/install-mcp?${q}`,
    lmstudioApp: `lmstudio://add_mcp?${q}`,
  }
}

/** The placeholders the landing page carries in its hrefs, and what each becomes (HTML-escaped for an attribute). */
export function installPlaceholders (mcpUrl) {
  const l = installLinks(mcpUrl)
  const attr = (s) => s.replaceAll('&', '&amp;')
  return {
    __MCP_ADD_CURSOR__: attr(l.cursor),
    __MCP_ADD_VSCODE__: attr(l.vscode),
    __MCP_ADD_VSCODE_INSIDERS__: attr(l.vscodeInsiders),
    __MCP_ADD_LMSTUDIO__: attr(l.lmstudio),
  }
}

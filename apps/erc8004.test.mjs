// apps/erc8004.test.mjs: our ERC-8004 registration file says what the spec asks and what the server offers, the site
// serves it at /.well-known/agent-registration.json, and the calldata the owner sends is register(string) of that URL,
// encoded byte for byte as the ABI says. Synthetic requests only; no network.
//
// Run: node apps/erc8004.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AGENT_REGISTRATION_PATH, AGENT_REGISTRATION_TEXT, AGENT_REGISTRATION_TYPE, AGENT_REGISTRY_ID, IDENTITY_REGISTRY, ROBINHOOD_CHAIN_ID,
  REGISTER_SIGNATURE, selectorOf, encodeStringArg, registerCalldata, registrationProblems } from './erc8004.mjs'
import { createStocksWeb, DEFAULT_PUBLIC_ORIGIN } from './stocks-web.mjs'
import { toolsFor } from './stocks-mcp-http.mjs'
import { registerInstructions, DEFAULT_AGENT_URI } from '../scripts/erc8004-register-calldata.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const TOOLS = toolsFor(24).map((t) => t.name)

console.log('the encoder, against known vectors')
{
  // Selectors everyone knows: if keccak or the slicing were wrong, these would be.
  check('transfer(address,uint256) is 0xa9059cbb', selectorOf('transfer(address,uint256)') === '0xa9059cbb')
  check('balanceOf(address) is 0x70a08231', selectorOf('balanceOf(address)') === '0x70a08231')
  // The three register overloads and setAgentURI, each found by its PUSH4 in the implementation the Robinhood Chain
  // proxy pointed to when this was written (read with eth_getCode on 12.12).
  check('register(string) is 0xf2c298be', selectorOf(REGISTER_SIGNATURE) === '0xf2c298be' && REGISTER_SIGNATURE === 'register(string)')
  check('register() is 0x1aa3a008, register(string,(string,bytes)[]) 0x8ea42286, setAgentURI 0x0af28bd3',
    selectorOf('register()') === '0x1aa3a008' && selectorOf('register(string,(string,bytes)[])') === '0x8ea42286' && selectorOf('setAgentURI(uint256,string)') === '0x0af28bd3')
  // The Solidity ABI spec's own example of a dynamic string: "Hello, world!" is 0x20, 13, then the bytes padded.
  check('a string argument is offset, length, then the bytes padded to 32 (the ABI spec example)', encodeStringArg('Hello, world!') ===
    '0000000000000000000000000000000000000000000000000000000000000020' +
    '000000000000000000000000000000000000000000000000000000000000000d' +
    '48656c6c6f2c20776f726c642100000000000000000000000000000000000000')
  check('...an empty string is offset and a zero length, no data word', encodeStringArg('') === '0'.repeat(62) + '20' + '0'.repeat(64))
  check('...exactly 32 bytes takes one data word, no padding word', encodeStringArg('a'.repeat(32)).length === 64 * 3)
  check('...multi-byte UTF-8 counts bytes, not characters', encodeStringArg('é').slice(64, 128) === '0'.repeat(63) + '2')
  let threw = false; try { registerCalldata('http://example.com/x') } catch (_) { threw = true }
  check('register calldata refuses a URI that is not https', threw)
}

console.log('the calldata the owner sends')
{
  const uri = 'https://proofofstock.com/.well-known/agent-registration.json'
  check('the default agentURI is the canonical site and the well-known path', DEFAULT_AGENT_URI === uri && DEFAULT_PUBLIC_ORIGIN + AGENT_REGISTRATION_PATH === uri)
  const cd = registerCalldata(uri)
  check('register(agentURI) for our URL, byte for byte', cd ===
    '0xf2c298be' +
    '0000000000000000000000000000000000000000000000000000000000000020' +
    '000000000000000000000000000000000000000000000000000000000000003c' +
    Buffer.from(uri).toString('hex') + '00000000', cd)
  const out = registerInstructions()
  check('the script names the chain, the registry, the function and the calldata', out.includes(`chain id ${ROBINHOOD_CHAIN_ID} (0x1237)`) && out.includes(IDENTITY_REGISTRY) && out.includes('register(string)') && out.includes(cd))
  check('...and what to add to the file afterwards', out.includes(AGENT_REGISTRY_ID))
  check('the registry is the one the official contracts repository lists for Robinhood Chain Mainnet', IDENTITY_REGISTRY === '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432' && ROBINHOOD_CHAIN_ID === 4663)
  const src = fs.readFileSync(new URL('../scripts/erc8004-register-calldata.mjs', import.meta.url), 'utf8') + fs.readFileSync(new URL('./erc8004.mjs', import.meta.url), 'utf8')
  check('neither the script nor the module reaches the network or a key', !/\bfetch\(|https?\.request|privateKey|PRIVATE_KEY|mnemonic|process\.env/.test(src))
}

console.log('the registration file')
{
  let j = null; try { j = JSON.parse(AGENT_REGISTRATION_TEXT) } catch (_) {}
  check('agent-registration.json is JSON', Boolean(j))
  const problems = registrationProblems(j, { origin: DEFAULT_PUBLIC_ORIGIN, toolNames: TOOLS })
  check('it has every field the spec asks, our MCP endpoint, and names only real tools', problems.length === 0, problems.join('; '))
  check('...the registration-v1 type', j?.type === AGENT_REGISTRATION_TYPE)
  check('...the description opens with what an agent calls it for', /^Call it before your agent buys a tokenized stock/.test(j?.description || ''))
  check('...and names check_before_buy, which is a tool', TOOLS.includes('check_before_buy') && j?.description.includes('check_before_buy'))
  check('...x402 support, as the paid pass is', j?.x402Support === true)
  check('...registrations is an array (empty until the owner registers and the agentId is known)', Array.isArray(j?.registrations))
  check('the registration check refuses a wrong registry in registrations', registrationProblems({ ...j, registrations: [{ agentId: 1, agentRegistry: 'eip155:1:' + IDENTITY_REGISTRY }] }).length > 0)
  check('...and accepts the right one', registrationProblems({ ...j, registrations: [{ agentId: 1, agentRegistry: AGENT_REGISTRY_ID }] }).length === 0)
  check('the registration check catches a tool name the server does not have', registrationProblems({ ...j, description: j.description + ' Try get_everything.' }, { toolNames: TOOLS }).some((p) => p.includes('get_everything')))
}

console.log('served')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'erc8004-web-'))
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
  const { port } = await app.start(0, '127.0.0.1')
  const o = `http://127.0.0.1:${port}/stocks`
  try {
    const r = await fetch(o + AGENT_REGISTRATION_PATH)
    const t = await r.text()
    check('/.well-known/agent-registration.json answers 200 JSON', r.status === 200 && /^application\/json/.test(r.headers.get('content-type')), r.status + ' ' + t.slice(0, 120))
    check('...the committed file, byte for byte', t === AGENT_REGISTRATION_TEXT)
    check('...readable from anywhere and cached for an hour', r.headers.get('access-control-allow-origin') === '*' && r.headers.get('cache-control') === 'public, max-age=3600')
    const post = await fetch(o + AGENT_REGISTRATION_PATH, { method: 'POST', body: '{}' })
    await post.text()
    check('...and a POST does not get the file', post.status !== 200)
  } finally {
    await app.stop()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

console.log('the nginx config')
{
  const conf = fs.readFileSync(new URL('../deployment/nginx/proofofstock.xyz.conf', import.meta.url), 'utf8')
  const blocks = conf.split('\n    server_name ').slice(1).filter((b) => b.includes('location ~ /\\. { return 404; }'))
  check('both served hosts pass the path to the app, GET only, before the dot-path refusal', blocks.length === 2 && blocks.every((b) => {
    const i = b.indexOf('location = /.well-known/agent-registration.json {')
    return i > 0 && i < b.indexOf('location ~ /\\. { return 404; }') && /location = \/\.well-known\/agent-registration\.json \{\n\s+limit_except GET HEAD \{ deny all; \}\n\s+proxy_pass http:\/\/127\.0\.0\.1:3005\/stocks\/\.well-known\/agent-registration\.json;/.test(b)
  }))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }

// evm/guard/scripts/mutate.mjs: targeted mutants of the audit fixes (18.12, its reviews, the hard audit of 25.12). Each
// mutant undoes one fix; the offline forge suite must fail on it (the mutant is "killed"). A mutant that survives is a
// fix no test holds.
//
//   node scripts/mutate.mjs            all mutants, one forge run each; exit 1 if any survives or does not apply
//   node scripts/mutate.mjs --list     the mutants only
//   node scripts/mutate.mjs --only <text>   only the mutants whose id contains <text>
//
// A kill is a named test failing (forge --json, or a "FAIL <check>" line of a node test), and, where a mutant names
// the test that must catch it, that one (review of #660, S4). A compile error is not a kill (BROKEN), nor a red run
// without a named failure (UNCLEAR). Each runner is first run on the unmutated source; a red baseline aborts.
//
// The source is restored after every mutant, also on error or Ctrl-C. Run from evm/guard with a clean src/.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const D = 'scripts/deploy-testnet.mjs'
const BH = 'ops/beat-health.mjs', BHT = 'ops/beat-health.test.mjs'
const G = 'src/PosGuard.sol', V = 'src/examples/GuardedVault.sol', H = 'src/examples/PosGuardHook.sol', VV = 'src/examples/VerdictVerifier.sol'

/**
 * [id, file, from, to, test?, expect?]: `from` must occur exactly once; `test` names a node test to run instead of
 * forge (null for forge); `expect` is a substring of the failing test or check that must be among the failures.
 */
export const MUTANTS = Object.freeze([
  ['1 probes off', G, '        _probePins(pins);\n', ''],
  ['1 rh factory probe', G, '            (ok,) = _readAddress(pins.rhFactory, abi.encodeCall(IRHFactory.tokenAddress, (bytes32(0))));\n            if (!ok) revert BadPins();\n', ''],
  ['1 beacon paused probe', G, '            (ok,) = _readBool(pins.rhBeacon, abi.encodeCall(IRHBeacon.paused, ()));\n            if (!ok) revert BadPins();\n', ''],
  ['1 beacon blocklist probe', G, '            (ok,) = _readBool(pins.rhBeacon, abi.encodeCall(IRHBeacon.isBlocked, (address(this))));\n            if (!ok) revert BadPins();\n', ''],
  ['1 b20 initialized probe', G, '            (ok,) = _readBool(pins.b20Factory, abi.encodeCall(IB20Factory.isB20Initialized, (address(this))));\n            if (!ok) revert BadPins();\n', ''],
  ['1 b20 derive probe', G, '            if (!ok || a == address(0)) revert BadPins();\n', ''],
  ['1 registry probe', G, '            (ok,) = _readBool(pins.b20PolicyRegistry, abi.encodeCall(IB20PolicyRegistry.policyExists, (uint64(0))));\n            if (!ok) revert BadPins();\n', ''],
  ['1 dshare probe', G, '            (ok,) = _readBool(pins.dshareFactory, abi.encodeCall(IDShareFactory.isTokenDShare, (address(this))));\n            if (!ok) revert BadPins();\n', ''],
  ['3 registry rule off', G, '        if ((pins.b20PolicyRegistry == address(0)) != (pins.cbFactory == address(0))) revert BadPins();\n', ''],
  ['2 no grace', G, '        if (block.timestamp > uint256(eta) + GRANT_GRACE) revert ProposalExpired(eta);\n', ''],
  ['2 no supersede', G, ' || roleRoundOf[role][account] != roleRound[role]) {', ') {'],
  ['7 beater delay = halter delay', G, '(role == BEATER ? BEATER_GRANT_DELAY : GRANT_DELAY)', 'GRANT_DELAY'],
  ['11 dead proposals block', G, 'if (hasRole[other][account] || isPending(other, account)) revert RoleConflict(account);', 'if (hasRole[other][account] || roleEta[other][account] != 0) revert RoleConflict(account);'],
  ['10 sitting guardian proposable', G, ' || next == guardian || ', ' || '],
  ['12 revoke silent', G, '            if (live) emit RoleProposalCancelled(role, account);\n', ''],
  ['12 cancel guardian silent', G, '        if (_guardianPending()) emit GuardianProposalCancelled(p);', '        if (_guardianPending()) {}', null, 'test_12_'],
  ['12 code clear silent', G, '                emit CodeChangeCleared(issuer, w.pending);\n', ''],
  ['12 extended always true', G, '        moved = u > l.until;\n', '        moved = true;\n'],
  ['s4 revoke reports dead proposals', G, '            if (live) emit RoleProposalCancelled(role, account);', '            emit RoleProposalCancelled(role, account);'],
  ['s4 cancel takes dead proposals', G, '        if (!isPending(role, account)) revert NoProposal();', '        if (roleEta[role][account] == 0) revert NoProposal();'],
  ['n6 guardian proposal never lapses', G, '        if (block.timestamp > uint256(pendingGuardianEta) + GRANT_GRACE) revert ProposalExpired(pendingGuardianEta);\n', ''],
  ['13 isB20 instead of initialized', G, 'abi.encodeCall(IB20Factory.isB20Initialized, (token))', 'abi.encodeCall(IB20Factory.isB20, (token))'],
  ['15 removal gated', H, '        if (params.liquidityDelta <= 0) return this.beforeAddLiquidity.selector;\n', ''],
  ['16 same quote twice', H, ' || quoteA == quoteB) {', ') {'],
  ['17 decimals fixed', V, '        decimals = IERC20Min(stock).decimals() + DECIMALS_OFFSET;', '        decimals = 18 + DECIMALS_OFFSET;'],
  ['s1 offset back to 1', V, '    uint256 internal constant VIRTUAL_SHARES = 1e18;', '    uint256 internal constant VIRTUAL_SHARES = 1;'],
  ['3 vault unknown is open', V, '        return issuer == DINARI ? 0 : 2;', '        return 0;'],
  ['n4 vault over an unlisted stock', V, '        if (!listed) revert NotAListedStock(stock);\n', ''],
  ['5 vault built anywhere', V, '            if (!known || !allowed) revert VaultNotAuthorized(address(this));\n', ''],
  ['8 nonce outside the typehash', VV, 'address keyId,bytes32 requestNonce,string notice', 'address keyId,string notice'],
  ['8 nonce outside the encoding', VV, 'v.keyId, v.requestNonce, keccak256', 'v.keyId, bytes32(0), keccak256'],
  ['8 nonce unchecked', VV, '        if (expectedNonce == bytes32(0) || v.requestNonce != expectedNonce) return false;\n', ''],
  ['8 zero nonce accepted', VV, 'if (expectedNonce == bytes32(0) || v.requestNonce != expectedNonce) return false;', 'if (v.requestNonce != expectedNonce) return false;'],
  ['r2-1 isAuthorized probe', G, '            (ok,) = _readBool(\n                pins.b20PolicyRegistry, abi.encodeCall(IB20PolicyRegistry.isAuthorized, (uint64(0), address(this)))\n            );\n            if (!ok) revert BadPins();\n', '', null, 'test_r2_1_registryWithoutIsAuthorizedIsRefused'],
  ['r2-4 deposit ignores the exit', V, '        if (!_exitOpen()) revert VaultCannotExit(address(this));\n', '', null, 'test_r2_4_noDeposit'],
  ['r2-4 maxDeposit ignores the exit', V, ' && _receiver(address(this)) == 0 && _exitOpen();', ' && _receiver(address(this)) == 0;', null, 'test_r2_4_noDeposit'],
  ['r2-4 vault built that cannot exit', V, '        if (issuer == COINBASE && !_canSend(guard, stock)) revert VaultCannotExit(address(this));\n', '', null, 'test_r2_4_noVaultBuiltThatCouldNotExit'],
  ['r2-4 executor scope unread', V, ' && _scopeAllows(reg, stock, B20_EXECUTOR_SCOPE)', '', null, 'test_r2_4_noDepositWhileTheExecutorPolicyStopsTheVault'],
  ['r2-4 sender scope unread', V, '_scopeAllows(reg, stock, B20_SENDER_SCOPE) && ', '', null, 'test_r2_4_noDepositWhileTheSenderPolicyStopsTheVault'],
  ['r2-4 unknown policy open', V, '        if (!ok || yes != 1) return false;\n', '', null, 'test_r2_4_noDeposit'],
  ['r2-5 displaced guardian silent', G, '        _endGuardianProposal(next); // displaced, not silently\n', '', null, 'test_r2_5_aGuardianProposalDisplacedEmits'],
  ['r2-5 lapsed guardian reported', G, '        return pendingGuardian != address(0) && block.timestamp <= uint256(pendingGuardianEta) + GRANT_GRACE;', '        return pendingGuardian != address(0);', null, 'test_s3_'],
  ['r2-5 new round silent', G, '        _reportEnded(role);\n', '', null, 'test_r2_5_aNewRoundCancelsTheLiveProposalsItDisplaces'],
  ['r2-5 dead round members reported', G, '            if (isPending(role, accounts[k])) emit RoleProposalCancelled(role, accounts[k]);', '            emit RoleProposalCancelled(role, accounts[k]);', null, 'test_r2_5_'],
  ['r2-5 new guardian silent', G, '        _reportEnded(HALTER);\n        _reportEnded(BEATER);\n', '', null, 'test_r2_5_aNewGuardianReportsTheProposalsItEnds'],
  ['r2-2 deploy ignores a paused read', D, ' PAUSED: 8n, NOT_LISTED', ' NOT_LISTED', 'guard.test.mjs', 'freshly anchored B20'],
  ['r2-2 deploy ignores an unknown receiver', D, "  if (recipientKnown !== 'true') out.push('recipientAllowed() is unknown')", "  if (false) out.push('recipientAllowed() is unknown')", 'guard.test.mjs', 'freshly anchored B20'],
  ['s1 deploy accepts a refusing receiver', D, "  else if (recipientAllowed !== 'true') out.push('recipientAllowed() refuses under policy 0')\n", '', 'guard.test.mjs', 'freshly anchored B20'],
  ['s1 record forgets the untested path', D, "symbol: 'TESTB20', non_zero_policy_path: NON_ZERO_POLICY_PATH } } : {}),", "symbol: 'TESTB20' } } : {}),", 'guard.test.mjs', 'the B20 test token, anchored at deploy'],
  ['s3 lapsed seat cleared silently', G, '        else emit GuardianProposalCleared(p);\n', '', null, 'test_s3_'],
  ['s3 lapsed successor still blocks roles', G, '(account == pendingGuardian && _guardianPending())', 'account == pendingGuardian', null, 'test_s3_aLapsedSuccessorIsNotTreatedAsPending'],
  ['n1 re-proposal reported as displaced', G, '        if (p == address(0) || p == next) return;', '        if (p == address(0)) return;', null, 'test_n1_'],
  ['n2 duplicates allowed', G, '            if (roleRoundOf[role][account] == round) revert BadAccount(account);\n', '', null, 'test_n2_'],
  ['p660 beat sends to an old guard', 'ops/beat.mjs', "  try { refuseOldGuard(rec) } catch (e) { fail('old_guard', e.message) }\n", '', 'ops/beat.test.mjs', 'is refused before any call'],
  ['p660 drill records a reverted send', 'ops/drill.mjs', "  if (Number(rc.status) !== 1) throw new Error(`the transaction ${rc.transactionHash} reverted`)\n", '', 'ops/drill.test.mjs', 'recorded only when it succeeded'],
  ['p660 superseded record written to', 'ops/guard-chain.mjs', 'rec.pre_audit === true || rec.superseded', 'rec.pre_audit === true', 'ops/drill.test.mjs', 'nothing is sent to an old guard'],
  ['p660 examples over the old guard', D, '  refuseOldGuard(rec) // examples over the previous guard would pin the code being replaced\n', '', 'guard.test.mjs', 'refuses the previous guard'],
  // Hard audit of 25.12: M-1 (new identities wait), M-2 (the dShare beacon watched), L-2 (vault limits match its paths).
  ['h1 no identity cooldown', G, '        if (since == 0 || block.timestamp < uint256(since) + IDENTITY_COOLDOWN) flags |= NEW_IDENTITY;\n', '', null, 'test_M1_'],
  ['h1 an unanchored dShare is not new', G, 'if (since == 0 || block.timestamp < uint256(since) + IDENTITY_COOLDOWN)', 'if (block.timestamp < uint256(since) + IDENTITY_COOLDOWN)', null, 'test_cooldown_aDShareNobodyAnchoredNeverOk'],
  ['h1 cooldown one second long', G, 'block.timestamp < uint256(since) + IDENTITY_COOLDOWN', 'block.timestamp <= uint256(since) + IDENTITY_COOLDOWN', null, 'test_cooldown_boundaryIsExactly24Hours'],
  ['h1 a re-anchor restarts the wait', G, '        if (holds || failed) return;\n        _anchors[token]', '        _anchors[token]', null, 'test_cooldown_noReanchorRestartsIt'],
  ['h1 an unreadable anchor is replaced', G, '        if (holds || failed) return;\n        _anchors[token]', '        if (holds) return;\n        _anchors[token]', null, 'test_anchor_neverReplacesAnUnreadableAnchor'],
  ['h1 clearAnchor on a failed read', G, '        if (failed) revert IssuerUnreadable(token);\n        if (holds) revert AnchorHolds(token);', '        if (holds) revert AnchorHolds(token);', null, 'test_clearAnchor_onlyADefiniteNo'],
  ['h1 clearAnchor on a holding anchor', G, '        if (holds) revert AnchorHolds(token);\n        delete', '        delete', null, 'test_clearAnchor_'],
  ['h1 clearAnchor clears nothing', G, '        delete _anchors[token];\n        emit AnchorCleared', '        emit AnchorCleared', null, 'test_preAging_clearedComebackWaits'],
  ['h1 clearAnchor silent', G, '        emit AnchorCleared(issuer, token);\n', '', null, 'test_clearAnchor_emitsAnchorCleared'],
  ['h1 clearAnchor of nothing', G, '        if (issuer == 0) revert NoAnchor(token);\n', '', null, 'test_clearAnchor_onlyADefiniteNo'],
  ['h1 a fallback to Dinari keeps the old time', G, '            if (ok && yes) return (true, ISSUER_DINARI, false, 0);', '            if (ok && yes) return (true, ISSUER_DINARI, false, a.at);', null, 'test_cooldown_aFallbackToDinariIsNew'],
  ['h1 anchorDinari without Dinari', G, '        if (!yes) revert NotFromIssuerFactory(token);\n        _anchor(ISSUER_DINARI', '        _anchor(ISSUER_DINARI', null, 'test_anchorDinari_onlyWhatDinariListsNow'],
  ['h1 anchorDinari: an outage reads as "not a dShare"', G, '        if (!ok) revert IssuerUnreadable(token);\n        if (!yes) revert NotFromIssuerFactory(token);', '        if (!ok || !yes) revert NotFromIssuerFactory(token);', null, 'test_anchorDinari_onlyWhatDinariListsNow'],
  ['h2 dShare code unwatched', G, '(issuer == ISSUER_ROBINHOOD || issuer == ISSUER_DINARI) && _codeChanged(issuer)', 'issuer == ISSUER_ROBINHOOD && _codeChanged(issuer)', null, 'test_M2_'],
  // The pairing and the beacon's code check back each other up (a missing beacon has no code; a beacon without code
  // cannot answer implementation()), so no single one is observable: the mutant removes both.
  ['h2 dShare beacon neither paired nor probed', G,
    '        if ((pins.dshareFactory == address(0)) != (pins.dshareBeacon == address(0))) revert BadPins();\n' +
    '        // Coinbase: the B20 factory (a precompile: no EVM code) and Coinbase\'s factory together.\n' +
    '        if ((pins.b20Factory == address(0)) != (pins.cbFactory == address(0))) revert BadPins();\n' +
    '        // The registry comes with Coinbase and only with it: without it the receiver rule could never be read.\n' +
    '        if ((pins.b20PolicyRegistry == address(0)) != (pins.cbFactory == address(0))) revert BadPins();\n' +
    '        if (pins.rhFactory != address(0)) {\n' +
    '            if (pins.rhFactory.code.length == 0 || pins.rhBeacon.code.length == 0) revert BadPins();\n' +
    '        }\n' +
    '        if (pins.cbFactory != address(0) && pins.cbFactory.code.length == 0) revert BadPins();\n' +
    '        if (pins.dshareFactory != address(0)) {\n' +
    '            if (pins.dshareFactory.code.length == 0 || pins.dshareBeacon.code.length == 0) revert BadPins();\n',
    '        // Coinbase: the B20 factory (a precompile: no EVM code) and Coinbase\'s factory together.\n' +
    '        if ((pins.b20Factory == address(0)) != (pins.cbFactory == address(0))) revert BadPins();\n' +
    '        // The registry comes with Coinbase and only with it: without it the receiver rule could never be read.\n' +
    '        if ((pins.b20PolicyRegistry == address(0)) != (pins.cbFactory == address(0))) revert BadPins();\n' +
    '        if (pins.rhFactory != address(0)) {\n' +
    '            if (pins.rhFactory.code.length == 0 || pins.rhBeacon.code.length == 0) revert BadPins();\n' +
    '        }\n' +
    '        if (pins.cbFactory != address(0) && pins.cbFactory.code.length == 0) revert BadPins();\n' +
    '        if (pins.dshareFactory != address(0)) {\n' +
    '            if (pins.dshareFactory.code.length == 0) revert BadPins();\n', null, 'test_dinari'],
  ['h2 dShare code not accepted at birth', G, '        if (pins.dshareBeacon != address(0)) _acceptAtBirth(ISSUER_DINARI, pins.dshareBeacon);\n', '', null, 'test_dinariCode_acceptedAtDeploy'],
  ['h2 the factory\'s beacon unread at deploy', G, '            if (!ok || a != pins.dshareBeacon) revert BadPins();\n', '', null, 'test_dinariBeacon_mustBeTheFactorysAtDeploy'],
  ['h2 the factory\'s beacon only read at deploy', G, 'if (!ok || a != pins.dshareBeacon) revert BadPins();', 'if (!ok) revert BadPins();', null, 'test_dinariBeacon_mustBeTheFactorysAtDeploy'],
  ['h2 the factory\'s beacon unwatched', G, '            if (!fok || named != DSHARE_BEACON) return true;\n', '', null, 'test_dinariBeacon_aFactoryNamingAnotherBeaconIsChanged'],
  ['h2 the factory\'s beacon read failing open', G, 'if (!fok || named != DSHARE_BEACON) return true;', 'if (fok && named != DSHARE_BEACON) return true;', null, 'test_dinariBeacon_aFactoryNamingAnotherBeaconIsChanged'],
  ['l2 maxWithdraw ignores a shut exit', V, '        return _exitShut() ? 0 : convertToAssets(balanceOf[owner]);', '        return convertToAssets(balanceOf[owner]);', null, 'test_L2_'],
  ['l2 maxRedeem ignores a shut exit', V, '        return _exitShut() ? 0 : balanceOf[owner];', '        return balanceOf[owner];', null, 'test_L2_'],
  ['l2 pause unread', V, '        if (flags & PAUSED != 0) return true;\n', '', null, 'test_L2_'],
  ['l2 B20 sender policy unread', V, '        if (issuer == COINBASE) return !_canSend(GUARD, asset);\n', '', null, 'test_vault_b20PauseOrSenderPolicyZeroesTheExit'],
  ['l2 blocklisted vault unread', V, '        if (issuer == ROBINHOOD) return _receiver(address(this)) != 0;\n', '', null, 'test_vault_blocklistedVaultZeroesEveryLimit'],
  ['l2 maxDeposit ignores the vault as receiver', V, ' && _receiver(receiver) == 0 && _receiver(address(this)) == 0 && _exitOpen();', ' && _receiver(receiver) == 0 && _exitOpen();', null, 'test_vault_blocklistedVaultZeroesEveryLimit'],
  ['l2 our own states shut the exit', V, '        if (flags & PAUSED != 0) return true;\n        if (issuer == COINBASE)', '        if (flags & PAUSED != 0 || flags & 6 != 0) return true;\n        if (issuer == COINBASE)', null, 'test_vault_ourStatesNeverShutTheExit'],
  ['l2 an unreadable identity keeps the exit limits', V, '        if (flags & IDENTITY_UNREADABLE != 0) return true;\n', '', null, 'test_vault_unreadableIdentityZeroesTheExit'],
  ['l2 a definite NOT_LISTED shuts the exit', V, '        if (issuer == 0) return false;\n        if (flags & PAUSED', '        if (issuer == 0) return true;\n        if (flags & PAUSED', null, 'test_vault_anUnlistedStockKeepsTheExitLimits'],
  ['l2 deposit into a vault the issuer will not let receive', V, '        if (_receiver(address(this)) != 0) revert VaultNotAuthorized(address(this));\n', '', null, 'test_vault_blocklistedVaultZeroesEveryLimit'],
  // Final review of #784, before mainnet: the anchors check's clearAnchor simulations are capped per pass and carried
  // over (pm1), and a scan position that cannot be saved is said (pm2).
  ['pm1 simulations uncapped', BH, '        if (sims >= maxSims || clock() - t0 >= simBudgetMs) break\n', '        if (clock() - t0 >= simBudgetMs) break\n', BHT, 'none over the cap'],
  ['pm1 simulations untimed', BH, '        if (sims >= maxSims || clock() - t0 >= simBudgetMs) break\n', '        if (sims >= maxSims) break\n', BHT, 'time budget stops the simulations'],
  ['pm1 round not carried', BH, '    const pending = order.filter((t) => !checked.has(t))', '    const pending = order', BHT, 'one round simulates every watched token once'],
  ['pm1 round never ends', BH, '    if (left === 0) newRound()\n', '', BHT, 'next pass starts a new round'],
  ['pm1 a pass with nothing left says "every anchor holds"', BH, '    if (order.every((t) => checked.has(t))) newRound()\n', '', BHT, 'nothing left to simulate as a pass starts'],
  ['pm1 a failing token holds up the round', BH, '      if (current) order = [...order.filter((t) => t !== current), current]\n', '', BHT, 'keeps failing'],
  ['pm1 the last round\'s not-holding tokens not first', BH, '      order = [...order.filter((t) => roundBad.has(t)), ...order.filter((t) => !roundBad.has(t))]\n', '', BHT, 'not-holding tokens first'],
  ['pm1 a token anchored mid-round left out', BH, '    order.push(...watched.filter((t) => !inOrder.has(t)))', '    if (!order.length) order.push(...watched.filter((t) => !inOrder.has(t)))', BHT, 'joins it'],
  ['pm1 the round order not kept', BH, 'roundBad: [...roundBad], order })', 'roundBad: [...roundBad] })', BHT, 'moved to the back'],
  ['pm1 round findings dropped', BH, '    const roundBad = new Set(scan.round.roundBad)', '    const roundBad = new Set()', BHT, 'carried through the round'],
  ['pm1 leftover reads as holding', BH, 'if ((read.catchingUp || read.unchecked) && !read.notHolding.length) return []', 'if (read.catchingUp && !read.notHolding.length) return []', BHT, 'tokens left over'],
  ['pm1 leftover not said', BH, '  if (anchors && anchors.unchecked && !anchors.notHolding.length) notChecked.push(', '  if (false) notChecked.push(', BHT, 'tokens left over'],
  ['pm1 a failed simulation drops the round', BH, '      const saved = save()\n      return { error', '      const saved = null\n      return { error', BHT, 'resumes after them'],
  ['pm2 unsaved not said', BH, '  if (anchors && anchors.unsaved) notChecked.push(', '  if (false) notChecked.push(', BHT, 'scan position not saved'],
  ['pm2 a failed write ignored', BH, '    if (saved === false) out.unsaved = stateFile\n', '', BHT, 'the result names it'],
  ['pm2 the log scan hides a failed write', BH, 'if (stateFile) wrote = writeScanState(', 'if (stateFile) writeScanState(', BHT, 'saved: false'],
  ['pm2 a node failure hides a failed write', BH, "if (wrote === false && e && typeof e === 'object') e.unsaved = true", 'if (false) e.unsaved = true', BHT, 'also when a node then fails'],
])

function forge () {
  const exe = process.platform === 'win32' ? 'forge.exe' : 'forge'
  const p = [path.join(os.homedir(), '.foundry', 'bin', exe), ...String(process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, exe))].find((f) => fs.existsSync(f))
  if (!p) throw new Error('forge is not installed')
  return p
}

export function apply (text, from, to) {
  const n = text.split(from).length - 1
  if (n !== 1) return null
  return text.replace(from, to)
}

/** One run: exit status, the named failures, and whether it failed to compile. */
function runOnce (test) {
  if (test) {
    const r = spawnSync(process.execPath, [test], { cwd: here, encoding: 'utf8', timeout: 900_000 })
    const out = (r.stdout || '') + (r.stderr || '')
    return { status: r.status, failing: (out.match(/^\s*FAIL\s+.*$/gm) || []).map((l) => l.trim().replace(/^FAIL\s+/, '')), broken: false }
  }
  const r = spawnSync(forge(), ['test', '--offline', '--json'], { cwd: here, encoding: 'utf8', timeout: 900_000, maxBuffer: 256 * 1024 * 1024 })
  const out = r.stdout || ''
  let suites = null
  try { suites = JSON.parse(out.slice(out.indexOf('{'))) } catch { suites = null }
  if (!suites) return { status: r.status, failing: [], broken: /Compiler run failed|Error \(\d+\)/.test(out + (r.stderr || '')) || r.status !== 0 }
  const failing = []
  for (const [suite, v] of Object.entries(suites)) {
    for (const [name, t] of Object.entries(v.test_results || {})) if (t.status !== 'Success' && t.status !== 'Skipped') failing.push(suite.split(':').pop() + '.' + name)
  }
  return { status: r.status, failing, broken: false }
}

/** killed, SURVIVED, BROKEN (no compile), UNCLEAR (red without a named failure), WRONG KILL (not the expected test). */
export function verdict ({ status, failing, broken }, expect) {
  if (broken) return 'BROKEN'
  if (!failing.length) return status === 0 ? 'SURVIVED' : 'UNCLEAR'
  if (expect && !failing.some((n) => n.includes(expect))) return 'WRONG KILL'
  return 'killed'
}

function main (argv) {
  if (argv.includes('--list')) { for (const [id, f] of MUTANTS) console.log(`${id}  (${f})`); return 0 }
  const originals = new Map()
  const restore = () => { for (const [f, t] of originals) fs.writeFileSync(path.join(here, f), t) }
  process.on('SIGINT', () => { restore(); process.exit(130) })
  let bad = 0
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null
  const chosen = MUTANTS.filter(([id]) => !only || id.includes(only))
  // The baseline: every runner the chosen mutants use, on the unmutated source, must be green.
  for (const test of new Set(chosen.map((m) => m[4] || null))) {
    const b = runOnce(test)
    if (b.broken || b.status !== 0 || b.failing.length) {
      console.log(`  BASELINE RED  ${test || 'forge test --offline'}: ${b.broken ? 'does not compile' : b.failing.slice(0, 3).join(', ') || 'exit ' + b.status}`)
      return 2
    }
    console.log(`  baseline green  ${test || 'forge test --offline'}`)
  }
  try {
    for (const [id, file, from, to, test, expect] of chosen) {
      const p = path.join(here, file)
      if (!originals.has(file)) originals.set(file, fs.readFileSync(p, 'utf8'))
      const mutated = apply(originals.get(file), from, to)
      if (mutated == null) { console.log(`  NOT APPLIED  ${id}: the text is not in ${file} exactly once`); bad++; continue }
      fs.writeFileSync(p, mutated)
      const r = runOnce(test)
      fs.writeFileSync(p, originals.get(file))
      const v = verdict(r, expect)
      if (v !== 'killed') bad++
      const by = r.failing.length ? '  by ' + r.failing.slice(0, 3).join(', ') : ''
      console.log(`  ${v === 'killed' ? 'killed  ' : v}  ${id}${by}${v === 'WRONG KILL' ? '  (expected ' + expect + ')' : ''}`)
    }
  } finally { restore() }
  console.log(`\n${chosen.length - bad} of ${chosen.length} mutants killed`)
  return bad ? 1 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) process.exitCode = main(process.argv.slice(2))

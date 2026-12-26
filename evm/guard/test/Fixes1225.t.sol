// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// The fixes of the hard audit of 25.12, beyond its own proofs (test/AuditHard1225.t.sol):
//   M-1  a new identity waits IDENTITY_COOLDOWN (NEW_IDENTITY), nobody can restart a proven identity's wait, a
//        dShare gets its first-seen time from anchorDinari, and an anchor whose proof definitely stopped holding is
//        cleared by anyone (clearAnchor), so an anchored-then-hidden identity waits again when it comes back.
//   M-2  Dinari's dShare beacon is pinned (DSHARE_BEACON), must be the one Dinari's factory names (getDShareBeacon),
//        and is watched like Robinhood's (CODE_CHANGED, CODE_COOLDOWN).
//   L-2  GuardedVault's max* functions answer 0 while the path they size would revert.

import {VmLog} from "./utils/Base.sol";
import {Fixture} from "./utils/Fixture.sol";
import {PosGuard} from "../src/PosGuard.sol";
import {IPosGuard} from "../src/IPosGuard.sol";
import {GuardedVault} from "../src/examples/GuardedVault.sol";
import {MockPausableToken, MockDShareBeacon, MockERC20, MockDShareFactory} from "./mocks/Mocks.sol";

contract IdentityCooldownTest is Fixture {
    bytes32 internal constant ID_2 = bytes32(uint256(0x22));

    function _newRh() internal returns (address t) {
        t = address(new MockPausableToken());
        rhFactory.set(ID_2, t);
    }

    /// NEW_IDENTITY up to the last second of the cooldown; ok at exactly anchoredAt + IDENTITY_COOLDOWN.
    function test_cooldown_boundaryIsExactly24Hours() public {
        address t = _newRh();
        guard.anchorRobinhood(ID_2);
        uint256 at = block.timestamp;
        assertEq(guard.anchoredAt(t), at, "time written");
        assertEq(guard.IDENTITY_COOLDOWN(), 24 hours, "a day");
        vm.warp(at + guard.IDENTITY_COOLDOWN() - 1);
        _beat();
        assertEq(_flags(t), guard.NEW_IDENTITY(), "one second before the end");
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotAcquirable.selector, t, guard.NEW_IDENTITY(), 0, 0));
        guard.requireAcquirable(t);
        vm.warp(at + guard.IDENTITY_COOLDOWN());
        _beat();
        assertTrue(_ok(t), "acquirable at exactly the end");
    }

    /// No call by anyone restarts the wait of an identity its stored anchor proves: anchoring again with the same key,
    /// another key that proves the same token, or anchorDinari on a token the Dinari answer already lists.
    function test_cooldown_noReanchorRestartsIt() public {
        address t = _newRh();
        guard.anchorRobinhood(ID_2);
        uint64 at = guard.anchoredAt(t);
        address ds = address(new MockPausableToken());
        dshares.set(ds, true);
        guard.anchorDinari(ds);
        uint64 dsAt = guard.anchoredAt(ds);

        vm.warp(block.timestamp + 23 hours);
        rhFactory.set(bytes32(uint256(0x23)), t); // the issuer's map names the token a second time
        vm.startPrank(STRANGER);
        guard.anchorRobinhood(ID_2);
        guard.anchorRobinhood(bytes32(uint256(0x23)));
        guard.anchorDinari(ds);
        guard.anchorCoinbase(address(cbToken), CB_SALT);
        vm.stopPrank();
        assertEq(guard.anchoredAt(t), at, "robinhood time kept");
        assertEq(guard.anchorKey(t), ID_2, "first key kept");
        assertEq(guard.anchoredAt(ds), dsAt, "dinari time kept");

        vm.warp(uint256(at) + guard.IDENTITY_COOLDOWN());
        _beat();
        assertTrue(_ok(t) && _ok(ds), "both acquirable a day after their first anchor");
    }

    /// Re-anchoring a matured token on its own proof writes nothing and emits nothing.
    function test_cooldown_reanchorOfAMaturedTokenIsSilent() public {
        uint64 before = guard.anchoredAt(address(dsToken));
        vm.recordLogs();
        guard.anchorRobinhood(RH_ID);
        guard.anchorCoinbase(address(cbToken), CB_SALT);
        guard.anchorDinari(address(dsToken));
        VmLog[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 0, "no Anchored event");
        assertEq(guard.anchoredAt(address(dsToken)), before, "time kept");
        assertTrue(_ok(address(rhToken)) && _ok(address(cbToken)) && _ok(address(dsToken)), "still ok");
    }

    /// A Robinhood id remapped by the factory to a new token: the new token waits a day (a halter can act), the old one
    /// is not listed at once, and its anchor can be cleared, so when the id comes back to it, it waits again.
    function test_cooldown_remappedRobinhoodIdWaitsADay() public {
        MockPausableToken fresh = new MockPausableToken();
        rhFactory.set(RH_ID, address(fresh));
        assertEq(_flags(address(rhToken)), guard.NOT_LISTED(), "the old token is not listed any more");
        guard.anchorRobinhood(RH_ID);
        assertEq(_flags(address(fresh)), guard.NEW_IDENTITY(), "the new token waits");
        uint32 lease = guard.MAX_LEASE();
        vm.prank(HALTER_A);
        guard.halt(_one(address(fresh)), 9, lease);
        assertEq(_flags(address(fresh)), guard.NEW_IDENTITY() | guard.HALTED(), "a halter acts inside the window");
        vm.warp(block.timestamp + 12 hours);
        _beat();
        assertEq(_flags(address(fresh)), guard.NEW_IDENTITY(), "still waiting; the halt was the halter's to renew");
        vm.warp(block.timestamp + 12 hours);
        _beat();
        assertTrue(_ok(address(fresh)), "a day later, nobody halted it again");

        // Uncleared, the old token would be ok at once when the id comes back (AnchorClearTest, the known limit).
        guard.clearAnchor(address(rhToken)); // anyone, while the id maps elsewhere
        rhFactory.set(RH_ID, address(rhToken));
        assertEq(_flags(address(rhToken)), guard.NOT_LISTED(), "cleared: not listed until anchored again");
        vm.prank(STRANGER);
        guard.anchorRobinhood(RH_ID);
        assertEq(_flags(address(rhToken)), guard.NEW_IDENTITY(), "and then it waits a day again");
    }

    /// A dShare Dinari lists is NEW_IDENTITY until someone anchors it and a day passes, however long it was listed.
    function test_cooldown_aDShareNobodyAnchoredNeverOk() public {
        address ds = address(new MockPausableToken());
        dshares.set(ds, true);
        (bool listed, uint8 issuer) = guard.isIssuerToken(ds);
        assertTrue(listed && issuer == 3, "listed: identity is Dinari's live answer");
        vm.warp(block.timestamp + 30 days);
        _beat();
        assertEq(_flags(ds), guard.NEW_IDENTITY(), "never anchored");
        assertEq(guard.anchoredAt(ds), 0, "no time");
        vm.prank(STRANGER);
        guard.anchorDinari(ds);
        assertEq(guard.anchoredIssuer(ds), 3, "anchored as Dinari");
        assertEq(guard.anchorKey(ds), bytes32(0), "no key");
        _mature();
        assertTrue(_ok(ds), "a day after its anchor");
        dshares.set(ds, false);
        assertEq(_flags(ds), guard.NOT_LISTED(), "identity stays live: dropped by Dinari");
        dshares.setBroken(true);
        assertEq(_flags(ds), guard.NOT_LISTED() | guard.IDENTITY_UNREADABLE(), "unreadable");
    }

    function test_anchorDinari_onlyWhatDinariListsNow() public {
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotFromIssuerFactory.selector, address(copycat)));
        guard.anchorDinari(address(copycat));
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotFromIssuerFactory.selector, address(0)));
        guard.anchorDinari(address(0));
        dshares.setBroken(true);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.IssuerUnreadable.selector, address(dsToken)));
        guard.anchorDinari(address(dsToken)); // a failed read is unknown, not "not a dShare"
        PosGuard rhOnly = new PosGuard(
            PosGuard.Pins(address(rhFactory), address(rhBeacon), address(0), address(0), address(0), address(0), address(0)),
            GUARDIAN
        );
        vm.expectRevert(IPosGuard.NotOnThisChain.selector);
        rhOnly.anchorDinari(address(dsToken));
    }

    /// anchorDinari emits Anchored(ISSUER_DINARI, token, 0).
    function test_anchorDinari_emitsAnchored() public {
        address ds = address(new MockPausableToken());
        dshares.set(ds, true);
        vm.recordLogs();
        guard.anchorDinari(ds);
        VmLog[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1, "one event");
        assertEq(logs[0].topics[0], keccak256("Anchored(uint8,address,bytes32)"), "Anchored");
        assertEq(uint256(logs[0].topics[1]), 3, "issuer");
        assertEq(address(uint160(uint256(logs[0].topics[2]))), ds, "token");
    }

    /// A Robinhood anchor that stopped holding does not carry its time to a Dinari answer for the same address.
    function test_cooldown_aFallbackToDinariIsNew() public {
        rhFactory.set(RH_ID, address(0));
        dshares.set(address(rhToken), true);
        (bool listed, uint8 issuer) = guard.isIssuerToken(address(rhToken));
        assertTrue(listed && issuer == 3, "listed by Dinari's answer");
        assertTrue(_flags(address(rhToken)) & guard.NEW_IDENTITY() != 0, "not anchored as Dinari: new");
        guard.anchorDinari(address(rhToken)); // the Robinhood anchor no longer holds, so it is replaced
        assertEq(guard.anchoredIssuer(address(rhToken)), 3, "re-anchored as Dinari");
        assertEq(guard.anchoredAt(address(rhToken)), block.timestamp, "with a new time");
    }

    /// However much gas an anchor call is given, it never moves the time of a proven identity.
    function testFuzz_noAnchorCallMovesAProvenTime(uint256 g, uint8 which, bytes32 key) public {
        address[3] memory ts = [address(rhToken), address(cbToken), address(dsToken)];
        uint64[3] memory before;
        for (uint256 i; i < 3; ++i) before[i] = guard.anchoredAt(ts[i]);
        rhFactory.set(ID_2, address(rhToken));
        g = 21_000 + (g % 400_000);
        which = which % 4;
        bytes memory data;
        if (which == 0) data = abi.encodeCall(guard.anchorRobinhood, (ID_2));
        else if (which == 1) data = abi.encodeCall(guard.anchorCoinbase, (address(cbToken), CB_SALT));
        else if (which == 2) data = abi.encodeCall(guard.anchorDinari, (ts[uint256(key) % 3]));
        else data = abi.encodeCall(guard.anchorRobinhood, (key));
        (bool success,) = address(guard).call{gas: g}(data);
        success;
        for (uint256 i; i < 3; ++i) assertEq(guard.anchoredAt(ts[i]), before[i], "a proven time moved");
    }
}

contract DinariCodeWatchTest is Fixture {
    address internal constant DS_IMPL_2 = address(0x2B2B);

    function _accepted(uint8 issuer) internal view returns (address a) {
        (a,,) = guard.codeWatch(issuer);
    }

    function test_dinariCode_acceptedAtDeploy() public view {
        assertEq(guard.DSHARE_BEACON(), address(dsBeacon), "pinned");
        assertEq(_accepted(3), dsImplV1, "dinari code accepted at deploy");
        assertEq(_accepted(1), implV1, "robinhood code accepted at deploy");
        assertEq(_accepted(2), address(0), "no beacon for coinbase");
    }

    function test_dinariCode_aChangeWaitsTheCooldown() public {
        dsBeacon.upgradeTo(DS_IMPL_2);
        assertEq(_flags(address(dsToken)), guard.CODE_CHANGED(), "changed");
        assertTrue(_ok(address(rhToken)) && _ok(address(cbToken)), "the other issuers are not affected");

        vm.recordLogs();
        guard.noteImplementation(3);
        VmLog[] memory logs = vm.getRecordedLogs();
        assertEq(logs[0].topics[0], keccak256("CodeChangeSeen(uint8,address,uint64)"), "seen");
        assertEq(uint256(logs[0].topics[1]), 3, "for Dinari");
        (, address pending, uint64 since) = guard.codeWatch(3);
        assertEq(pending, DS_IMPL_2, "pending");
        assertEq(since, block.timestamp, "since");

        vm.warp(block.timestamp + guard.CODE_COOLDOWN() - 1);
        _beat();
        guard.noteImplementation(3);
        assertEq(_accepted(3), dsImplV1, "not yet");
        assertEq(_flags(address(dsToken)), guard.CODE_CHANGED(), "still changed");
        vm.warp(block.timestamp + 1);
        _beat();
        vm.prank(STRANGER);
        guard.noteImplementation(3);
        assertEq(_accepted(3), DS_IMPL_2, "accepted by anyone after the cooldown");
        assertTrue(_ok(address(dsToken)), "ok again");
        assertEq(_accepted(1), implV1, "the robinhood watch did not move");
    }

    function test_dinariCode_unreadableBeaconIsChanged() public {
        dsBeacon.setBroken(true);
        assertEq(_flags(address(dsToken)), guard.CODE_CHANGED(), "an unreadable beacon is never ok");
        guard.noteImplementation(3); // a failed read changes nothing
        (, address pending,) = guard.codeWatch(3);
        assertEq(pending, address(0), "nothing pending");
        dsBeacon.setBroken(false);
        assertTrue(_ok(address(dsToken)), "readable again, same code");
    }

    function test_codeWatches_areIndependent() public {
        rhBeacon.upgradeTo(address(0x3333));
        assertEq(_flags(address(rhToken)), guard.CODE_CHANGED(), "robinhood changed");
        assertTrue(_ok(address(dsToken)), "dinari not");
        guard.noteImplementation(1);
        (, address dsPending,) = guard.codeWatch(3);
        assertEq(dsPending, address(0), "robinhood's note does not touch dinari's watch");
        rhBeacon.upgradeTo(implV1);
        dsBeacon.upgradeTo(DS_IMPL_2);
        assertTrue(_ok(address(rhToken)), "robinhood back");
        assertEq(_flags(address(dsToken)), guard.CODE_CHANGED(), "dinari changed");
    }

    function test_noteImplementation_onlyBeaconIssuers() public {
        for (uint8 i; i < 6; ++i) {
            if (i == 1 || i == 3) continue;
            vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadIssuer.selector, i));
            guard.noteImplementation(i);
        }
        PosGuard cbOnly = new PosGuard(
            PosGuard.Pins(address(0), address(0), address(b20), address(policies), cbFactory, address(0), address(0)),
            GUARDIAN
        );
        vm.expectRevert(IPosGuard.NotOnThisChain.selector);
        cbOnly.noteImplementation(3);
        vm.expectRevert(IPosGuard.NotOnThisChain.selector);
        cbOnly.noteImplementation(1);
    }

    function _deployExpectingBadPins(address factory, address beacon) internal {
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(PosGuard.Pins(address(0), address(0), address(0), address(0), address(0), factory, beacon), GUARDIAN);
    }

    function test_dinariPins_pairedProbedAndNamingCode() public {
        _deployExpectingBadPins(address(dshares), address(0)); // factory without beacon
        _deployExpectingBadPins(address(0), address(dsBeacon)); // beacon without factory
        _deployExpectingBadPins(address(dshares), address(0xBEEF)); // a beacon with no code
        _deployExpectingBadPins(address(dshares), address(dshares)); // code, but no implementation()
        _deployExpectingBadPins(address(dshares), address(new MockDShareBeacon(address(0)))); // names no code
        MockDShareBeacon broken = new MockDShareBeacon(dsImplV1);
        broken.setBroken(true);
        _deployExpectingBadPins(address(dshares), address(broken)); // does not answer
        PosGuard ok = new PosGuard(
            PosGuard.Pins(address(0), address(0), address(0), address(0), address(0), address(dshares), address(dsBeacon)),
            GUARDIAN
        );
        assertEq(ok.DSHARE_BEACON(), address(dsBeacon), "paired pins deploy");
    }
}

/// A B20 stock with ERC-20 balances (MockB20Token has none), so a vault over it can hold and pay out.
contract B20StockMock {
    uint8 public constant decimals = 18;
    mapping(uint8 => bool) public pausedFeature;
    mapping(bytes32 => uint64) public policy;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function setPaused(uint8 f, bool p) external {
        pausedFeature[f] = p;
    }

    function setPolicy(bytes32 scope, uint64 id) external {
        policy[scope] = id;
    }

    function isPaused(uint8 f) external view returns (bool) {
        return pausedFeature[f];
    }

    function policyId(bytes32 scope) external view returns (uint64) {
        return policy[scope];
    }

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
    }

    function approve(address s, uint256 v) external returns (bool) {
        allowance[msg.sender][s] = v;
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        require(!pausedFeature[0], "paused");
        balanceOf[msg.sender] -= v;
        balanceOf[to] += v;
        return true;
    }

    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        require(!pausedFeature[0], "paused");
        allowance[f][msg.sender] -= v;
        balanceOf[f] -= v;
        balanceOf[to] += v;
        return true;
    }
}

contract VaultLimitsTest is Fixture {
    address internal constant ALICE = address(0xA11CE);
    bytes32 internal constant SENDER_SCOPE = 0xb81736c875ab819dd97f59f2a6542cfb731ad52b4ae15a6f24df2fb02b0327f5;

    function _fund(GuardedVault v, address stock, uint256 amount) internal {
        MockERC20(stock).mint(ALICE, amount);
        vm.startPrank(ALICE);
        MockERC20(stock).approve(address(v), type(uint256).max);
        v.deposit(amount, ALICE);
        vm.stopPrank();
    }

    function _rhVault() internal returns (GuardedVault v, MockERC20 s) {
        s = new MockERC20();
        bytes32 id = bytes32(uint256(0x5151));
        rhFactory.set(id, address(s));
        guard.anchorRobinhood(id);
        _mature();
        v = new GuardedVault(guard, address(s), "V", "v");
        _fund(v, address(s), 10e18);
    }

    function _assertExitShut(GuardedVault v, string memory why) internal view {
        assertEq(v.maxWithdraw(ALICE), 0, why);
        assertEq(v.maxRedeem(ALICE), 0, why);
    }

    function _assertExitOpen(GuardedVault v, string memory why) internal view {
        assertTrue(v.maxWithdraw(ALICE) > 0 && v.maxWithdraw(ALICE) == v.convertToAssets(v.balanceOf(ALICE)), why);
        assertEq(v.maxRedeem(ALICE), v.balanceOf(ALICE), why);
    }

    /// A Robinhood pause (the token's or the beacon's) shuts the exit and the entry; both limits come back with it.
    function test_vault_robinhoodPauseZeroesEveryLimit() public {
        (GuardedVault v, MockERC20 s) = _rhVault();
        _assertExitOpen(v, "open");
        s.setPaused(true);
        _assertExitShut(v, "token paused");
        assertEq(v.maxDeposit(ALICE), 0, "no entry while paused");
        assertEq(v.maxMint(ALICE), 0, "no entry while paused");
        s.setPaused(false);
        rhBeacon.setPaused(true);
        _assertExitShut(v, "beacon paused");
        rhBeacon.setPaused(false);
        _assertExitOpen(v, "open again");
        uint256 max = v.maxWithdraw(ALICE);
        vm.prank(ALICE);
        v.withdraw(max, ALICE, ALICE); // the whole limit really exits
        assertEq(v.balanceOf(ALICE), 0, "all out");
    }

    /// Robinhood's blocklist naming the vault: no exit, no entry, and deposit says why.
    function test_vault_blocklistedVaultZeroesEveryLimit() public {
        (GuardedVault v,) = _rhVault();
        rhBeacon.setBlocked(address(v), true);
        _assertExitShut(v, "vault blocked");
        assertEq(v.maxDeposit(ALICE), 0, "no entry into a blocked vault");
        vm.prank(ALICE);
        vm.expectRevert(abi.encodeWithSelector(GuardedVault.VaultNotAuthorized.selector, address(v)));
        v.deposit(1e18, ALICE);
        rhBeacon.setBlocked(address(v), false);
        _assertExitOpen(v, "unblocked");
        rhBeacon.setBroken(true);
        _assertExitShut(v, "unreadable issuer: underestimated, as ERC-4626 allows");
    }

    /// The direction rule: a halt, a stale beat or a new code watch never shut the exit's limits; only entry closes.
    function test_vault_ourStatesNeverShutTheExit() public {
        (GuardedVault v, MockERC20 s) = _rhVault();
        vm.prank(HALTER_A);
        guard.halt(_one(address(s)), 1, 1 hours);
        _assertExitOpen(v, "halted: exit open");
        assertEq(v.maxDeposit(ALICE), 0, "halted: entry closed");
        vm.warp(block.timestamp + 2 hours);
        _assertExitOpen(v, "stale: exit open");
        assertEq(v.maxDeposit(ALICE), 0, "stale: entry closed");
        _beat();
        rhBeacon.upgradeTo(address(0x7777));
        _assertExitOpen(v, "code changed: exit open");
        assertEq(v.maxDeposit(ALICE), 0, "code changed: entry closed");
    }

    /// A dShare pause shuts the exit's limits too.
    function test_vault_dinariPauseZeroesTheExit() public {
        MockERC20 s = new MockERC20();
        dshares.set(address(s), true);
        guard.anchorDinari(address(s));
        _mature();
        GuardedVault v = new GuardedVault(guard, address(s), "V", "v");
        _fund(v, address(s), 5e18);
        _assertExitOpen(v, "open");
        s.setPaused(true);
        _assertExitShut(v, "dShare paused");
        assertEq(v.maxDeposit(ALICE), 0, "no entry");
    }

    /// A B20 stock: TRANSFER paused, or the issuer's sender policy stopping the vault, shuts the exit's limits.
    function test_vault_b20PauseOrSenderPolicyZeroesTheExit() public {
        bytes32 salt = bytes32(uint256(0xB2B2));
        address t = b20.markCreated(0, cbFactory, salt);
        vm.etch(t, type(B20StockMock).runtimeCode);
        guard.anchorCoinbase(t, salt);
        _mature();
        GuardedVault v = new GuardedVault(guard, t, "V", "v");
        _fund(v, t, 3e18);
        _assertExitOpen(v, "open");
        B20StockMock(t).setPaused(0, true);
        _assertExitShut(v, "TRANSFER paused");
        B20StockMock(t).setPaused(0, false);
        B20StockMock(t).setPolicy(SENDER_SCOPE, 9);
        policies.set(9, true);
        policies.setAuthorized(9, address(v), false);
        _assertExitShut(v, "the sender policy stops the vault");
        assertEq(v.maxDeposit(ALICE), 0, "and no entry");
        policies.setAuthorized(9, address(v), true);
        _assertExitOpen(v, "authorized again");
    }

    /// A stock first anchored less than a day ago: no entry (NEW_IDENTITY), the exit's limits untouched.
    function test_vault_aNewIdentityClosesOnlyTheEntry() public {
        (GuardedVault v, MockERC20 s) = _rhVault();
        rhFactory.set(bytes32(uint256(0x5151)), address(0)); // the issuer drops the id
        rhFactory.set(bytes32(uint256(0x5252)), address(s)); // and maps the token under another one
        guard.anchorRobinhood(bytes32(uint256(0x5252)));
        assertEq(_flags(address(s)), guard.NEW_IDENTITY(), "re-anchored on a new proof: new");
        assertEq(v.maxDeposit(ALICE), 0, "no entry while new");
        _assertExitOpen(v, "exit open");
    }

    /// Review nit 4: an identity that cannot be read (its pause cannot be either) zeroes the exit's limits.
    function test_vault_unreadableIdentityZeroesTheExit() public {
        (GuardedVault v,) = _rhVault();
        rhFactory.setBroken(true);
        assertEq(_flags(address(v.asset())), guard.NOT_LISTED() | guard.IDENTITY_UNREADABLE(), "unreadable");
        _assertExitShut(v, "identity unreadable: underestimated, as ERC-4626 allows");
        assertEq(v.maxDeposit(ALICE), 0, "no entry");
        rhFactory.setBroken(false);
        _assertExitOpen(v, "readable again");
    }

    /// A stock no issuer vouches for any more: its exit is not judged (it may still work), so the limits stay.
    function test_vault_anUnlistedStockKeepsTheExitLimits() public {
        (GuardedVault v,) = _rhVault();
        rhFactory.set(bytes32(uint256(0x5151)), address(0));
        _assertExitOpen(v, "not listed: exit limits stay");
        assertEq(v.maxDeposit(ALICE), 0, "no entry");
    }
}

/// Review of #784, blocker 1: a key that maps (lists) a token, anchors it and hides it in one block never shows
/// NEW_IDENTITY; a day later it brings the token back. clearAnchor closes this once anyone calls it in between.
contract AnchorClearTest is Fixture {
    bytes32 internal constant ID_9 = bytes32(uint256(0x99));

    /// The reviewer's proof, Robinhood: map, anchor, unmap in one block; a day later remap.
    function _rhPreAged() internal returns (address t) {
        t = address(new MockPausableToken());
        rhFactory.set(ID_9, t);
        guard.anchorRobinhood(ID_9);
        rhFactory.set(ID_9, address(0));
        assertEq(_flags(t), guard.NOT_LISTED(), "hidden: not listed");
    }

    /// The same for a dShare: list, anchor, delist in one block.
    function _dsPreAged() internal returns (address t) {
        t = address(new MockPausableToken());
        dshares.set(t, true);
        guard.anchorDinari(t);
        dshares.set(t, false);
        assertEq(_flags(t), guard.NOT_LISTED(), "hidden: not listed");
    }

    /// KNOWN LIMIT, written down: nobody cleared it, so the comeback is acquirable at once.
    function test_preAging_unclearedIsTheKnownLimit() public {
        address r = _rhPreAged();
        address d = _dsPreAged();
        vm.warp(block.timestamp + guard.IDENTITY_COOLDOWN());
        _beat();
        rhFactory.set(ID_9, r);
        dshares.set(d, true);
        assertTrue(_ok(r), "robinhood: back and acquirable in the same block (residual exposure)");
        assertTrue(_ok(d), "dinari: back and acquirable in the same block (residual exposure)");
    }

    /// Cleared while hidden: the comeback reads NEW_IDENTITY (Robinhood: not listed until anchored again).
    function test_preAging_clearedComebackWaits() public {
        address r = _rhPreAged();
        address d = _dsPreAged();
        vm.warp(block.timestamp + 1 hours);
        vm.startPrank(STRANGER);
        guard.clearAnchor(r);
        guard.clearAnchor(d);
        vm.stopPrank();
        assertEq(guard.anchoredAt(r), 0, "robinhood anchor gone");
        assertEq(guard.anchoredAt(d), 0, "dinari anchor gone");
        assertEq(guard.anchoredIssuer(r), 0, "no issuer");
        vm.warp(block.timestamp + guard.IDENTITY_COOLDOWN());
        _beat();
        rhFactory.set(ID_9, r);
        dshares.set(d, true);
        assertEq(_flags(r), guard.NOT_LISTED(), "robinhood: no stored proof, not listed");
        assertEq(_flags(d), guard.NEW_IDENTITY(), "dinari: listed live, never anchored again: new");
        guard.anchorRobinhood(ID_9);
        guard.anchorDinari(d);
        assertEq(_flags(r), guard.NEW_IDENTITY(), "robinhood: waits a day from the new anchor");
        assertEq(_flags(d), guard.NEW_IDENTITY(), "dinari: waits a day from the new anchor");
        vm.warp(block.timestamp + guard.IDENTITY_COOLDOWN());
        _beat();
        assertTrue(_ok(r) && _ok(d), "a day after the new anchors");
    }

    /// clearAnchor emits AnchorCleared(issuer, token).
    function test_clearAnchor_emitsAnchorCleared() public {
        address d = _dsPreAged();
        vm.recordLogs();
        guard.clearAnchor(d);
        VmLog[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1, "one event");
        assertEq(logs[0].topics[0], keccak256("AnchorCleared(uint8,address)"), "AnchorCleared");
        assertEq(uint256(logs[0].topics[1]), 3, "issuer");
        assertEq(address(uint160(uint256(logs[0].topics[2]))), d, "token");
    }

    /// Only a definite "no": a holding anchor, a missing one and an unreadable issuer are refused, each by name.
    function test_clearAnchor_onlyADefiniteNo() public {
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.AnchorHolds.selector, address(rhToken)));
        guard.clearAnchor(address(rhToken));
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.AnchorHolds.selector, address(cbToken)));
        guard.clearAnchor(address(cbToken));
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.AnchorHolds.selector, address(dsToken)));
        guard.clearAnchor(address(dsToken));
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NoAnchor.selector, address(copycat)));
        guard.clearAnchor(address(copycat));

        address r = _rhPreAged();
        address d = _dsPreAged();
        rhFactory.setBroken(true);
        dshares.setBroken(true);
        b20.setDerive(0, true);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.IssuerUnreadable.selector, r));
        guard.clearAnchor(r);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.IssuerUnreadable.selector, d));
        guard.clearAnchor(d);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.IssuerUnreadable.selector, address(cbToken)));
        guard.clearAnchor(address(cbToken));
        assertTrue(guard.anchoredAt(r) != 0 && guard.anchoredAt(d) != 0, "an outage clears nothing");
    }

    /// However little gas it is given, clearAnchor never deletes an anchor that holds, nor one whose issuer would
    /// answer "no" only with more gas than the call had (a starved read is a failed read, never a "no").
    function testFuzz_clearAnchorNeedsADefiniteNo(uint256 g, uint8 which) public {
        address[3] memory ts = [address(rhToken), address(cbToken), address(dsToken)];
        address t = ts[which % 3];
        uint64 before = guard.anchoredAt(t);
        g = 21_000 + (g % 400_000);
        (bool success,) = address(guard).call{gas: g}(abi.encodeCall(guard.clearAnchor, (t)));
        assertFalse(success, "a holding anchor is never cleared");
        assertEq(guard.anchoredAt(t), before, "its time kept");
    }

    /// Review nit 3: an anchor call never replaces a stored anchor whose read failed (an outage is not a "no").
    function test_anchor_neverReplacesAnUnreadableAnchor() public {
        uint64 at = guard.anchoredAt(address(cbToken));
        b20.setDerive(0, true); // Coinbase's derivation read fails
        dshares.set(address(cbToken), true); // and Dinari's factory would list the same address
        vm.warp(block.timestamp + 1 hours);
        guard.anchorDinari(address(cbToken));
        assertEq(guard.anchoredIssuer(address(cbToken)), 2, "still the Coinbase anchor");
        assertEq(guard.anchoredAt(address(cbToken)), at, "its time kept");
    }
}

/// Review of #784, should-fix 2: the pinned dShare beacon is the one Dinari's factory names.
contract DinariBeaconNamedTest is Fixture {
    function test_dinariBeacon_aFactoryNamingAnotherBeaconIsChanged() public {
        MockDShareBeacon other = new MockDShareBeacon(dsImplV1); // answers implementation() with the accepted code
        dshares.setDShareBeacon(address(other));
        assertEq(_flags(address(dsToken)), guard.CODE_CHANGED(), "the factory names another beacon: fail closed");
        assertTrue(_ok(address(rhToken)) && _ok(address(cbToken)), "the other issuers are not affected");
        dshares.setDShareBeacon(address(dsBeacon));
        assertTrue(_ok(address(dsToken)), "named again");
        dshares.setBeaconBroken(true);
        assertEq(_flags(address(dsToken)), guard.CODE_CHANGED(), "the factory's beacon read fails: fail closed");
        dshares.setBeaconBroken(false);
        assertTrue(_ok(address(dsToken)), "readable again");
    }

    function _deployExpectingBadPins(address factory, address beacon) internal {
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(PosGuard.Pins(address(0), address(0), address(0), address(0), address(0), factory, beacon), GUARDIAN);
    }

    function test_dinariBeacon_mustBeTheFactorysAtDeploy() public {
        MockDShareBeacon other = new MockDShareBeacon(dsImplV1);
        _deployExpectingBadPins(address(dshares), address(other)); // a beacon with code and code behind it, not named
        MockDShareFactory bare = new MockDShareFactory(); // names no beacon (address 0)
        _deployExpectingBadPins(address(bare), address(0)); // a factory alone
        _deployExpectingBadPins(address(bare), address(dsBeacon)); // a beacon the factory does not name
        dshares.setBeaconBroken(true);
        _deployExpectingBadPins(address(dshares), address(dsBeacon)); // the factory's beacon read fails
    }
}

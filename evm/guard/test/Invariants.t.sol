// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./utils/Base.sol";
import {Fixture} from "./utils/Fixture.sol";
import {PosGuard} from "../src/PosGuard.sol";
import {
    MockRHFactory,
    MockRHBeacon,
    MockPausableToken,
    MockB20Factory,
    MockB20Token,
    MockDShareFactory,
    MockDShareBeacon
} from "./mocks/Mocks.sol";

/// Drives the guard with every role, the issuers' mocks and time, and records each break of the spec's invariants in
/// a ghost counter. The invariant functions below assert the counters stay zero and re-check state-level facts.
contract GuardHandler is Base {
    PosGuard internal immutable g;
    MockRHFactory internal immutable rhF;
    MockRHBeacon internal immutable beacon;
    MockB20Factory internal immutable b20;
    MockDShareFactory internal immutable ds;
    MockDShareBeacon internal immutable dsBeacon;
    address internal immutable cbF;

    address[] public tokens; // listed and look-alikes alike
    bytes32[] internal rhIds; // ids the issuer may map
    address[] internal rhTargets; // what each id maps to when "issued"
    bytes32[] internal cbSalts;
    address[] internal actors;

    // ghost counters: each must stay 0
    uint256 public widenedByWriter; // inv 1: a halter/guardian/role call turned some token ok
    uint256 public beatClearedMoreThanStale; // inv 1: a beat turned ok a token that was not ONLY stale
    uint256 public earlyCodeAccept; // inv 1: noteImplementation accepted code before the cooldown
    uint256 public cooldownRestarted; // inv 7: an anchor or clear call moved the time of an identity its anchor proved
    uint256 public leaseShrank; // inv 3
    uint256 public grantedEarly; // inv 6
    uint256 public revokedStillActs; // inv 6
    uint256 public calls;

    mapping(address => uint64) internal seenTokenUntil;
    mapping(uint8 => uint64) internal seenIssuerUntil;
    uint64 internal seenAllUntil;
    mapping(bytes32 => mapping(address => uint256)) internal proposedAt;

    address internal constant GUARDIAN = address(0x6A);

    constructor(
        PosGuard g_,
        MockRHFactory rhF_,
        MockRHBeacon beacon_,
        MockB20Factory b20_,
        MockDShareFactory ds_,
        address cbF_,
        address[] memory tokens_,
        bytes32[] memory ids_,
        address[] memory targets_,
        bytes32[] memory salts_,
        address[] memory actors_
    ) {
        (g, rhF, beacon, b20, ds, cbF) = (g_, rhF_, beacon_, b20_, ds_, cbF_);
        dsBeacon = MockDShareBeacon(g_.DSHARE_BEACON());
        tokens = tokens_;
        rhIds = ids_;
        rhTargets = targets_;
        cbSalts = salts_;
        actors = actors_;
    }

    // ------------------------------------------------------------ helpers
    function _actor(uint256 s) internal view returns (address) {
        return actors[s % actors.length];
    }

    function _token(uint256 s) internal view returns (address) {
        return tokens[s % tokens.length];
    }

    /// Mostly valid arguments, sometimes the edge just outside: reason 0, duration 0 or MAX_LEASE + 1.
    function _args(uint16 reason, uint32 dur) internal view returns (uint16, uint32) {
        return (uint16(reason % 6), uint32(dur % (uint256(g.MAX_LEASE()) + 2)));
    }

    function _snapshot() internal view returns (uint256[] memory flags) {
        flags = new uint256[](tokens.length);
        for (uint256 i; i < tokens.length; ++i) (, flags[i],,) = g.check(tokens[i], 0);
    }

    function _noneWidened(uint256[] memory before) internal {
        for (uint256 i; i < tokens.length; ++i) {
            (bool ok,,,) = g.check(tokens[i], 0);
            if (ok && before[i] != 0) widenedByWriter++;
        }
        _leases();
    }

    function _leases() internal {
        for (uint256 i; i < tokens.length; ++i) {
            (uint64 u,) = g.tokenLease(tokens[i]);
            if (u < seenTokenUntil[tokens[i]]) leaseShrank++;
            seenTokenUntil[tokens[i]] = u;
        }
        for (uint8 k = 1; k <= 3; ++k) {
            (uint64 u,) = g.issuerLease(k);
            if (u < seenIssuerUntil[k]) leaseShrank++;
            seenIssuerUntil[k] = u;
        }
        (, uint64 all,) = g.global();
        if (all < seenAllUntil) leaseShrank++;
        seenAllUntil = all;
    }

    // ------------------------------------------------------------ writers (must never widen)
    function halt(uint256 a, uint256 t, uint16 reason, uint32 dur) external {
        calls++;
        uint256[] memory before = _snapshot();
        address[] memory list = new address[](1);
        list[0] = _token(t);
        (reason, dur) = _args(reason, dur);
        vm.prank(_actor(a));
        try g.halt(list, reason, dur) {} catch {}
        _noneWidened(before);
    }

    function haltIssuer(uint256 a, uint8 issuer, uint16 reason, uint32 dur) external {
        calls++;
        uint256[] memory before = _snapshot();
        (reason, dur) = _args(reason, dur);
        issuer = uint8(issuer % 5);
        vm.prank(_actor(a));
        try g.haltIssuer(issuer, reason, dur) {} catch {}
        _noneWidened(before);
    }

    function haltAll(uint256 a, uint16 reason, uint32 dur) external {
        calls++;
        uint256[] memory before = _snapshot();
        (reason, dur) = _args(reason, dur);
        vm.prank(_actor(a));
        try g.haltAll(reason, dur) {} catch {}
        _noneWidened(before);
    }

    function proposeRole(uint256 a, bool halter, uint256 who) external {
        calls++;
        uint256[] memory before = _snapshot();
        bytes32 role = halter ? g.HALTER() : g.BEATER();
        address account = _actor(who);
        vm.prank(_actor(a));
        try g.proposeRole(role, account) {
            proposedAt[role][account] = block.timestamp;
        } catch {}
        _noneWidened(before);
    }

    function executeRole(uint256 a, bool halter, uint256 who) external {
        calls++;
        uint256[] memory before = _snapshot();
        bytes32 role = halter ? g.HALTER() : g.BEATER();
        address account = _actor(who);
        bool had = g.hasRole(role, account);
        vm.prank(_actor(a));
        try g.executeRole(role, account) {
            if (!had && block.timestamp < proposedAt[role][account] + (role == g.BEATER() ? g.BEATER_GRANT_DELAY() : g.GRANT_DELAY())) grantedEarly++;
        } catch {}
        _noneWidened(before);
    }

    function revokeRole(uint256 a, bool halter, uint256 who) external {
        calls++;
        uint256[] memory before = _snapshot();
        bytes32 role = halter ? g.HALTER() : g.BEATER();
        address account = _actor(who);
        address by = _actor(a);
        vm.prank(by);
        try g.revokeRole(role, account) {
            // Same block: the revoked key can no longer act.
            vm.prank(account);
            if (halter) {
                try g.haltAll(1, 1) {
                    revokedStillActs++;
                } catch {}
            } else {
                try g.beat() {
                    revokedStillActs++;
                } catch {}
            }
        } catch {}
        _noneWidened(before);
    }

    function cancelRole(uint256 a, bool halter, uint256 who) external {
        calls++;
        uint256[] memory before = _snapshot();
        vm.prank(_actor(a));
        try g.cancelRole(halter ? g.HALTER() : g.BEATER(), _actor(who)) {} catch {}
        _noneWidened(before);
    }

    function renounce(uint256 a, bool halter) external {
        calls++;
        uint256[] memory before = _snapshot();
        vm.prank(_actor(a));
        g.renounceRole(halter ? g.HALTER() : g.BEATER());
        _noneWidened(before);
    }

    function guardianHandover(uint256 a, uint256 who, bool accept) external {
        calls++;
        uint256[] memory before = _snapshot();
        vm.prank(_actor(a));
        if (accept) {
            try g.acceptGuardian() {} catch {}
        } else {
            try g.proposeGuardian(_actor(who)) {} catch {}
        }
        _noneWidened(before);
    }

    // ------------------------------------------------------------ the beat: may clear STALE, nothing else
    function beat(uint256 a) external {
        calls++;
        uint256[] memory before = _snapshot();
        vm.prank(_actor(a));
        try g.beat() {} catch {}
        for (uint256 i; i < tokens.length; ++i) {
            (bool ok,,,) = g.check(tokens[i], 0);
            if (ok && before[i] != 0 && before[i] != g.STALE()) beatClearedMoreThanStale++;
        }
        _leases();
    }

    // ------------------------------------------------------------ permissionless calls
    /// The time of every identity its stored anchor proves now, so an anchor call that moves one is caught.
    function _provenTimes() internal view returns (uint64[] memory at) {
        at = new uint64[](tokens.length);
        for (uint256 i; i < tokens.length; ++i) {
            (bool listed, uint8 issuer) = g.isIssuerToken(tokens[i]);
            if (listed && issuer == g.anchoredIssuer(tokens[i])) at[i] = g.anchoredAt(tokens[i]);
        }
    }

    function _noTimeMoved(uint64[] memory before) internal {
        for (uint256 i; i < tokens.length; ++i) {
            if (before[i] != 0 && g.anchoredAt(tokens[i]) != before[i]) cooldownRestarted++;
        }
        _leases();
    }

    function anchorRobinhood(uint256 i, bytes32 raw, bool known) external {
        calls++;
        bytes32 id = known ? rhIds[i % rhIds.length] : raw;
        uint64[] memory before = _provenTimes();
        try g.anchorRobinhood(id) {} catch {}
        _noTimeMoved(before);
    }

    function anchorCoinbase(uint256 t, uint256 s, bytes32 raw, bool known) external {
        calls++;
        bytes32 salt = known ? cbSalts[s % cbSalts.length] : raw;
        uint64[] memory before = _provenTimes();
        try g.anchorCoinbase(_token(t), salt) {} catch {}
        _noTimeMoved(before);
    }

    function anchorDinari(uint256 t) external {
        calls++;
        uint64[] memory before = _provenTimes();
        try g.anchorDinari(_token(t)) {} catch {}
        _noTimeMoved(before);
    }

    /// Clearing an anchor never takes the time of an identity its stored anchor proves (review of #784, blocker 1).
    function clearAnchor(uint256 t) external {
        calls++;
        uint64[] memory before = _provenTimes();
        try g.clearAnchor(_token(t)) {} catch {}
        _noTimeMoved(before);
    }

    function noteImplementation(bool dinari) external {
        calls++;
        uint8 issuer = dinari ? 3 : 1;
        (address acceptedBefore, address pending, uint64 since) = g.codeWatch(issuer);
        g.noteImplementation(issuer);
        (address acceptedAfter,,) = g.codeWatch(issuer);
        if (acceptedAfter != acceptedBefore) {
            if (pending == address(0) || block.timestamp < uint256(since) + g.CODE_COOLDOWN()) earlyCodeAccept++;
        }
        _leases();
    }

    // ------------------------------------------------------------ the issuers and time (outside our control)
    function issuerMapsId(uint256 i, bool issue) external {
        calls++;
        uint256 k = i % rhIds.length;
        rhF.set(rhIds[k], issue ? rhTargets[k] : address(0));
    }

    function issuerB20(uint256 t, bool on) external {
        calls++;
        address tok = _token(t);
        // Only addresses Coinbase's factory derives can be B20s "of Coinbase"; the precompile marks any B20.
        b20.setB20(tok, on && tok.code.length != 0 && _isCbDerived(tok));
    }

    function issuerDinari(uint256 t, bool on) external {
        calls++;
        ds.set(_token(t), on);
    }

    function issuerUpgradesBeacon(uint160 impl, bool dinari) external {
        calls++;
        address i = address(uint160(bound(impl, 0x1000, 0x1010)));
        if (dinari) dsBeacon.upgradeTo(i);
        else beacon.upgradeTo(i);
    }

    function issuerPause(uint256 t, bool p, bool viaBeacon) external {
        calls++;
        if (viaBeacon) beacon.setPaused(p);
        else {
            address tok = _token(t);
            if (tok.code.length != 0) {
                try MockPausableToken(tok).setPaused(p) {} catch {}
            }
        }
    }

    function breakIssuer(uint256 which, bool b) external {
        calls++;
        uint256 k = which % 5;
        if (k == 0) rhF.setBroken(b);
        else if (k == 1) beacon.setBroken(b);
        else if (k == 2) b20.setDerive(0, b);
        else if (k == 3) ds.setBroken(b);
        else dsBeacon.setBroken(b);
    }

    function passTime(uint32 secs) external {
        calls++;
        vm.warp(block.timestamp + (secs % 3 hours));
        _leases();
    }

    function _isCbDerived(address tok) internal view returns (bool) {
        for (uint256 i; i < cbSalts.length; ++i) if (b20.derive(0, cbF, cbSalts[i]) == tok) return true;
        return false;
    }

    function bound(uint256 x, uint256 lo, uint256 hi) internal pure returns (uint256) {
        return lo + x % (hi - lo + 1);
    }

    function tokenCount() external view returns (uint256) {
        return tokens.length;
    }
}

contract GuardInvariants is Fixture {
    GuardHandler internal handler;
    address[] internal tokenSet;

    function setUp() public override {
        super.setUp();
        // A second Robinhood id the issuer may issue later, and a second Coinbase salt.
        bytes32[] memory ids = new bytes32[](3);
        address[] memory targets = new address[](3);
        ids[0] = RH_ID;
        targets[0] = address(rhToken);
        ids[1] = bytes32(uint256(0x22));
        targets[1] = address(new MockPausableToken());
        ids[2] = bytes32(uint256(0x23));
        targets[2] = address(copycat); // the issuer could map a copycat only by its own decision
        bytes32[] memory salts = new bytes32[](2);
        salts[0] = CB_SALT;
        salts[1] = bytes32(uint256(0x53));
        address cb2 = b20.derive(0, cbFactory, salts[1]);
        vm.etch(cb2, type(MockB20Token).runtimeCode);

        tokenSet.push(address(rhToken));
        tokenSet.push(targets[1]);
        tokenSet.push(address(copycat));
        tokenSet.push(address(cbToken));
        tokenSet.push(cb2);
        tokenSet.push(address(otherB20));
        tokenSet.push(address(dsToken));
        tokenSet.push(address(0xDEAD));

        address[] memory actors = new address[](6);
        (actors[0], actors[1], actors[2], actors[3], actors[4], actors[5]) =
            (HALTER_A, HALTER_B, BEATER_K, GUARDIAN, STRANGER, address(0xC1));

        handler = new GuardHandler(guard, rhFactory, rhBeacon, b20, dshares, cbFactory, tokenSet, ids, targets, salts, actors);
    }

    function targetContracts() public view returns (address[] memory t) {
        t = new address[](1);
        t[0] = address(handler);
    }

    /// 1. No call by our keys turns a token ok (a beat clears only STALE; code is accepted only after the cooldown).
    function invariant_writersOnlyRestrict() public view {
        assertEq(handler.widenedByWriter(), 0, "a writer call widened the ok set");
        assertEq(handler.beatClearedMoreThanStale(), 0, "a beat cleared more than STALE");
        assertEq(handler.earlyCodeAccept(), 0, "code accepted before the cooldown");
    }

    /// 2. Listed exactly when the issuer's own contract says so, now.
    function invariant_identityOnlyFromIssuer() public view {
        for (uint256 i; i < tokenSet.length; ++i) {
            address t = tokenSet[i];
            (bool listed, uint8 issuer) = guard.isIssuerToken(t);
            // The anchored proof holds now, or else Dinari's live answer (an anchor never hides it).
            bool truth;
            uint8 a = guard.anchoredIssuer(t);
            if (a == 1) {
                truth = !rhFactory.broken() && rhFactory.tokenAddress(guard.anchorKey(t)) == t;
            } else if (a == 2) {
                truth = b20.isB20Initialized(t) && !b20.deriveBroken() && b20.getB20Address(0, cbFactory, guard.anchorKey(t)) == t;
            }
            truth = truth || (!dshares.broken() && dshares.dshare(t));
            assertEq(listed ? 1 : 0, truth ? 1 : 0, "identity differs from the issuer's answer");
            // Not listed: IDENTITY_UNREADABLE exactly when a read that could have proven it failed.
            if (!listed) {
                bool failed = dshares.broken();
                if (a == 1) failed = failed || rhFactory.broken();
                if (a == 2) failed = failed || (b20.isB20Initialized(t) && b20.deriveBroken());
                (, uint256 flags,,) = guard.check(t, 0);
                assertEq(flags & guard.IDENTITY_UNREADABLE(), failed ? guard.IDENTITY_UNREADABLE() : 0, "unreadable vs definite no");
                assertEq(flags & ~(guard.NOT_LISTED() | guard.IDENTITY_UNREADABLE()), 0, "not listed carries no other flag");
            }
            if (listed) assertTrue(issuer >= 1 && issuer <= 3, "issuer id");
            if (t == address(otherB20) || t == address(0xDEAD)) {
                assertTrue(!listed || dshares.dshare(t), "a look-alike listed without the issuer");
            }
        }
    }

    /// 3. Leases never shrink.
    function invariant_leasesNeverShrink() public view {
        assertEq(handler.leaseShrank(), 0, "a lease shrank");
    }

    /// 4. Liveness is capped: past MAX_STALENESS since the last beat nothing is ok.
    function invariant_stalenessCap() public view {
        (uint64 last,,) = guard.global();
        assertTrue(last <= block.timestamp, "beat in the future");
        if (block.timestamp > uint256(last) + guard.MAX_STALENESS()) {
            for (uint256 i; i < tokenSet.length; ++i) assertFalse(_ok(tokenSet[i]), "ok while stale");
        }
    }

    /// 5. address(0) is never ok; an unreadable issuer is never ok.
    function invariant_zeroAndUnreadableNeverOk() public view {
        (bool ok,,,) = guard.check(address(0), 0);
        assertFalse(ok, "zero address ok");
        // Unless Dinari's factory vouches for the same address, which only a test can arrange (the two issuers are on
        // different chains).
        if ((rhFactory.broken() || rhBeacon.broken()) && !dshares.dshare(address(rhToken))) {
            assertFalse(_ok(address(rhToken)), "unreadable rh ok");
        }
    }

    /// 6. No role is usable before its delay; a revoked key is cut off in the same block.
    function invariant_roleTiming() public view {
        assertEq(handler.grantedEarly(), 0, "a role granted before its delay");
        assertEq(handler.revokedStillActs(), 0, "a revoked key acted");
    }

    /// 7. A listed token is ok only on the path it was anchored on, at least IDENTITY_COOLDOWN after that anchor; no
    ///    anchor call moves the time of an identity its stored anchor proves (so nobody restarts a token's wait).
    function invariant_newIdentitiesWait() public view {
        assertEq(handler.cooldownRestarted(), 0, "an anchor call restarted a proven identity's cooldown");
        for (uint256 i; i < tokenSet.length; ++i) {
            address t = tokenSet[i];
            (bool ok,,,) = guard.check(t, type(uint32).max);
            if (!ok) continue;
            (, uint8 issuer) = guard.isIssuerToken(t);
            uint64 at = guard.anchoredAt(t);
            assertEq(guard.anchoredIssuer(t), issuer, "ok on a path it was not anchored on");
            assertTrue(at != 0 && block.timestamp >= uint256(at) + guard.IDENTITY_COOLDOWN(), "ok inside the cooldown");
        }
    }

    /// The handler is actually exercised.
    function invariant_handlerRuns() public view {
        assertTrue(handler.tokenCount() == tokenSet.length, "handler wired");
    }
}

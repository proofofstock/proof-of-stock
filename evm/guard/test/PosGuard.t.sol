// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Fixture} from "./utils/Fixture.sol";
import {PosGuard} from "../src/PosGuard.sol";
import {IPosGuard} from "../src/IPosGuard.sol";
import {MockPausableToken, MockDShareFactory, MockRHFactory, MockRHBeacon} from "./mocks/Mocks.sol";

contract PosGuardIdentityTest is Fixture {
    function test_listedTokensOfEveryIssuerAreOk() public view {
        assertTrue(_ok(address(rhToken)), "robinhood");
        assertTrue(_ok(address(cbToken)), "coinbase");
        assertTrue(_ok(address(dsToken)), "dinari");
        (bool l1, uint8 i1) = guard.isIssuerToken(address(rhToken));
        (bool l2, uint8 i2) = guard.isIssuerToken(address(cbToken));
        (bool l3, uint8 i3) = guard.isIssuerToken(address(dsToken));
        assertTrue(l1 && l2 && l3, "listed");
        assertEq(i1, guard.ISSUER_ROBINHOOD(), "issuer rh");
        assertEq(i2, guard.ISSUER_COINBASE(), "issuer cb");
        assertEq(i3, guard.ISSUER_DINARI(), "issuer dinari");
    }

    function test_copycatFactoryTokenIsNotListed() public view {
        // A token from a contract that emits the issuer's event and has its create selector is still not in the
        // pinned factory's map.
        assertEq(_flags(address(copycat)), guard.NOT_LISTED(), "copycat");
    }

    function test_unanchoredContractIsNotListed_evenIfItWouldRunIssuerCode() public {
        // A proxy anyone deploys on the issuer's beacon runs the issuer's code but is not in the factory's map.
        MockPausableToken proxyOnBeacon = new MockPausableToken();
        assertEq(_flags(address(proxyOnBeacon)), guard.NOT_LISTED(), "stranger proxy");
    }

    function test_zeroAddress() public view {
        (bool ok, uint256 flags,,) = guard.check(address(0), 0);
        assertFalse(ok, "zero ok");
        assertEq(flags, guard.ZERO_ADDRESS() | guard.NOT_LISTED(), "zero flags");
    }

    function test_anchorRobinhood_isPermissionless_andChecked() public {
        bytes32 id = bytes32(uint256(0x22));
        MockPausableToken t = new MockPausableToken();
        rhFactory.set(id, address(t));
        vm.prank(STRANGER);
        address got = guard.anchorRobinhood(id);
        assertEq(got, address(t), "anchored token");
        assertEq(_flags(address(t)), guard.NEW_IDENTITY(), "a new identity waits");
        _mature();
        assertTrue(_ok(address(t)), "ok after anchor and the cooldown");
    }

    function test_anchorRobinhood_unknownOrZeroIdReverts() public {
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.UnknownAnchor.selector, bytes32(uint256(0x99))));
        guard.anchorRobinhood(bytes32(uint256(0x99)));
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.UnknownAnchor.selector, bytes32(0)));
        guard.anchorRobinhood(bytes32(0));
        rhFactory.setBroken(true);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.UnknownAnchor.selector, RH_ID));
        guard.anchorRobinhood(RH_ID);
    }

    function test_anchorTwiceKeepsTheFirstKey() public {
        bytes32 other = bytes32(uint256(0x33));
        rhFactory.set(other, address(rhToken)); // an issuer map that names the token twice
        guard.anchorRobinhood(other);
        assertEq(guard.anchorKey(address(rhToken)), RH_ID, "first key kept");
    }

    function test_robinhoodIdentityIsLive() public {
        rhFactory.set(RH_ID, address(0));
        assertEq(_flags(address(rhToken)), guard.NOT_LISTED(), "dropped by issuer");
        rhFactory.set(RH_ID, address(copycat));
        assertEq(_flags(address(rhToken)), guard.NOT_LISTED(), "rewritten by issuer");
        rhFactory.set(RH_ID, address(rhToken));
        assertTrue(_ok(address(rhToken)), "restored");
        rhFactory.setBroken(true);
        assertEq(_flags(address(rhToken)), guard.NOT_LISTED() | guard.IDENTITY_UNREADABLE(), "unreadable factory");
    }

    function test_anchorCoinbase_wrongSaltOrSenderOrNotB20Reverts() public {
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotFromIssuerFactory.selector, address(cbToken)));
        guard.anchorCoinbase(address(cbToken), bytes32(uint256(0x53)));
        // A real B20 created by someone else with the same salt.
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotFromIssuerFactory.selector, address(otherB20)));
        guard.anchorCoinbase(address(otherB20), CB_SALT);
        // The address Coinbase's factory WOULD get for a salt it never used: not a B20.
        address notYet = b20.derive(0, cbFactory, bytes32(uint256(0x54)));
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotFromIssuerFactory.selector, notYet));
        guard.anchorCoinbase(notYet, bytes32(uint256(0x54)));
        assertEq(_flags(address(otherB20)), guard.NOT_LISTED(), "other sender's B20");
    }

    function test_anchorCoinbase_permissionless() public {
        bytes32 salt = bytes32(uint256(0x60));
        address t = b20.markCreated(0, cbFactory, salt);
        vm.etch(t, address(cbToken).code);
        vm.prank(STRANGER);
        guard.anchorCoinbase(t, salt);
        assertEq(_flags(t), guard.NEW_IDENTITY(), "a new identity waits");
        _mature();
        assertTrue(_ok(t), "ok after anchor and the cooldown");
        assertEq(guard.anchorKey(t), salt, "salt kept");
    }

    function test_coinbaseIdentityIsLive() public {
        b20.setB20(address(cbToken), false);
        assertEq(_flags(address(cbToken)), guard.NOT_LISTED(), "not a B20 any more");
    }

    function test_dinariIdentityIsLive() public {
        dshares.set(address(dsToken), false);
        assertEq(_flags(address(dsToken)), guard.NOT_LISTED(), "dropped by dinari");
    }

    function test_pathsAbsentOnThisChainRefuse() public {
        PosGuard dinariOnly = new PosGuard(
            PosGuard.Pins({
                rhFactory: address(0),
                rhBeacon: address(0),
                b20Factory: address(0),
                b20PolicyRegistry: address(0),
                cbFactory: address(0),
                dshareFactory: address(dshares),
                dshareBeacon: address(dsBeacon)
            }),
            GUARDIAN
        );
        vm.expectRevert(IPosGuard.NotOnThisChain.selector);
        dinariOnly.anchorRobinhood(RH_ID);
        vm.expectRevert(IPosGuard.NotOnThisChain.selector);
        dinariOnly.anchorCoinbase(address(cbToken), CB_SALT);
        vm.expectRevert(IPosGuard.NotOnThisChain.selector);
        dinariOnly.noteImplementation(1);
        (bool listed,) = dinariOnly.isIssuerToken(address(rhToken));
        assertFalse(listed, "no robinhood path here");
    }

    function test_constructorPins() public {
        PosGuard.Pins memory p = PosGuard.Pins(address(rhFactory), address(0), address(0), address(0), address(0), address(0), address(0));
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(p, GUARDIAN); // factory without beacon
        p = PosGuard.Pins(address(0), address(0), address(b20), address(0), address(0), address(0), address(0));
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(p, GUARDIAN); // B20 factory without Coinbase's factory
        p = PosGuard.Pins(address(0), address(0), address(0), address(0), address(0), address(0), address(0));
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(p, GUARDIAN); // nothing pinned
        p = PosGuard.Pins(address(0xdead), address(rhBeacon), address(0), address(0), address(0), address(0), address(0));
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(p, GUARDIAN); // a factory with no code
        p = PosGuard.Pins(address(0), address(0), address(0), address(policies), address(0), address(dshares), address(dsBeacon));
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(p, GUARDIAN); // policy registry without B20
        p = PosGuard.Pins(address(0), address(0), address(0), address(0), address(0), address(dshares), address(dsBeacon));
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadAccount.selector, address(0)));
        new PosGuard(p, address(0));
        MockRHBeacon dead = new MockRHBeacon(address(0));
        p = PosGuard.Pins(address(rhFactory), address(dead), address(0), address(0), address(0), address(0), address(0));
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(p, GUARDIAN); // a beacon with no implementation
    }
}

contract PosGuardPauseTest is Fixture {
    function test_robinhoodTokenOrBeaconPause() public {
        rhToken.setPaused(true);
        assertEq(_flags(address(rhToken)), guard.PAUSED(), "token pause");
        rhToken.setPaused(false);
        rhBeacon.setPaused(true);
        assertEq(_flags(address(rhToken)), guard.PAUSED(), "beacon pause");
        assertTrue(_ok(address(cbToken)) && _ok(address(dsToken)), "other issuers unaffected");
    }

    function test_unreadablePauseIsPaused() public {
        rhToken.setBroken(true);
        assertEq(_flags(address(rhToken)), guard.PAUSED(), "rh token unreadable");
        rhToken.setBroken(false);
        rhBeacon.setBroken(true);
        assertEq(_flags(address(rhToken)), guard.PAUSED() | guard.CODE_CHANGED(), "rh beacon unreadable");
        cbToken.setBroken(true);
        assertEq(_flags(address(cbToken)), guard.PAUSED(), "cb unreadable");
        dsToken.setBroken(true);
        assertEq(_flags(address(dsToken)), guard.PAUSED(), "dinari unreadable");
    }

    function test_coinbaseTransferOrMintPause_notBurn() public {
        cbToken.setPaused(2, true); // BURN
        assertTrue(_ok(address(cbToken)), "burn pause is not a buy block");
        cbToken.setPaused(1, true); // MINT
        assertEq(_flags(address(cbToken)), guard.PAUSED(), "mint pause");
        cbToken.setPaused(1, false);
        cbToken.setPaused(0, true); // TRANSFER
        assertEq(_flags(address(cbToken)), guard.PAUSED(), "transfer pause");
    }

    function test_dinariPause() public {
        dsToken.setPaused(true);
        assertEq(_flags(address(dsToken)), guard.PAUSED(), "dinari pause");
    }
}

contract PosGuardBeatTest is Fixture {
    function test_staleAfterMaxStaleness() public {
        vm.warp(block.timestamp + guard.MAX_STALENESS());
        assertTrue(_ok(address(rhToken)), "at the limit");
        vm.warp(block.timestamp + 1);
        assertEq(_flags(address(rhToken)), guard.STALE(), "past the limit");
        _beat();
        assertTrue(_ok(address(rhToken)), "beat clears STALE");
    }

    function test_consumerMaxAgeIsTighterOnly() public {
        vm.warp(block.timestamp + 61);
        (bool ok, uint256 flags,,) = guard.check(address(rhToken), 60);
        assertFalse(ok, "tighter maxAge");
        assertEq(flags, guard.STALE(), "stale");
        (ok,,,) = guard.check(address(rhToken), 3600);
        assertTrue(ok, "looser maxAge within the cap");
        vm.warp(block.timestamp + guard.MAX_STALENESS());
        (ok,,,) = guard.check(address(rhToken), type(uint32).max);
        assertFalse(ok, "a looser maxAge never passes the cap");
    }

    function test_neverBeatenIsStale() public {
        PosGuard fresh = new PosGuard(
            PosGuard.Pins(address(0), address(0), address(0), address(0), address(0), address(dshares), address(dsBeacon)), GUARDIAN
        );
        fresh.anchorDinari(address(dsToken));
        vm.warp(block.timestamp + fresh.IDENTITY_COOLDOWN());
        (bool ok, uint256 flags) = fresh.isSafe(address(dsToken));
        assertFalse(ok, "fresh guard");
        assertEq(flags, fresh.STALE(), "stale");
    }

    function test_onlyBeaterBeats() public {
        vm.prank(HALTER_A);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.MissingRole.selector, guard.BEATER()));
        guard.beat();
        vm.prank(GUARDIAN);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.MissingRole.selector, guard.BEATER()));
        guard.beat();
        vm.prank(STRANGER);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.MissingRole.selector, guard.BEATER()));
        guard.beat();
    }
}

contract PosGuardLeaseTest is Fixture {
    function test_haltTokenIsALeaseThatTimeLifts() public {
        vm.prank(HALTER_A);
        guard.halt(_one(address(rhToken)), 1, 1 hours);
        (bool ok, uint256 flags, uint16 reason, uint64 until) = guard.check(address(rhToken), 0);
        assertFalse(ok, "halted");
        assertEq(flags, guard.HALTED(), "flag");
        assertEq(reason, 1, "reason");
        assertEq(until, block.timestamp + 1 hours, "until");
        vm.warp(block.timestamp + 1 hours - 1);
        _beat();
        assertFalse(_ok(address(rhToken)), "still halted");
        vm.warp(block.timestamp + 1);
        _beat();
        assertTrue(_ok(address(rhToken)), "lifted by time");
        assertTrue(_ok(address(cbToken)), "other token untouched");
    }

    function test_leaseNeverShortens_reasonFollowsTheLaterEnd() public {
        vm.prank(HALTER_A);
        guard.halt(_one(address(rhToken)), 1, 5 hours);
        vm.prank(HALTER_B);
        guard.halt(_one(address(rhToken)), 2, 1 hours);
        (uint64 until, uint16 reason) = guard.tokenLease(address(rhToken));
        assertEq(until, block.timestamp + 5 hours, "not shortened");
        assertEq(reason, 1, "reason of the later end");
        vm.prank(HALTER_B);
        guard.halt(_one(address(rhToken)), 3, 6 hours);
        (until, reason) = guard.tokenLease(address(rhToken));
        assertEq(until, block.timestamp + 6 hours, "extended");
        assertEq(reason, 3, "new reason");
    }

    function test_haltArgumentsAreChecked() public {
        vm.startPrank(HALTER_A);
        vm.expectRevert(IPosGuard.ZeroReason.selector);
        guard.halt(_one(address(rhToken)), 0, 1 hours);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadDuration.selector, uint32(0)));
        guard.halt(_one(address(rhToken)), 1, 0);
        uint32 tooLong = guard.MAX_LEASE() + 1;
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadDuration.selector, tooLong));
        guard.halt(_one(address(rhToken)), 1, tooLong);
        guard.halt(_one(address(rhToken)), 1, guard.MAX_LEASE()); // the maximum is allowed
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadIssuer.selector, uint8(0)));
        guard.haltIssuer(0, 1, 1 hours);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadIssuer.selector, uint8(4)));
        guard.haltIssuer(4, 1, 1 hours);
        vm.expectRevert(IPosGuard.ZeroReason.selector);
        guard.haltAll(0, 1 hours);
        vm.stopPrank();
    }

    function test_haltIssuer_onlyThatIssuer() public {
        uint8 coinbase = guard.ISSUER_COINBASE();
        vm.prank(HALTER_A);
        guard.haltIssuer(coinbase, 3, 2 hours);
        assertEq(_flags(address(cbToken)), guard.HALTED(), "coinbase halted");
        assertTrue(_ok(address(rhToken)) && _ok(address(dsToken)), "others not");
    }

    function test_haltAll_everyIssuer_latestReasonWins() public {
        vm.startPrank(HALTER_B);
        guard.halt(_one(address(rhToken)), 1, 1 hours);
        guard.haltAll(5, 2 hours);
        vm.stopPrank();
        (, uint256 flags, uint16 reason, uint64 until) = guard.check(address(rhToken), 0);
        assertEq(flags, guard.HALTED(), "halted");
        assertEq(reason, 5, "the later lease's reason");
        assertEq(until, block.timestamp + 2 hours, "the later end");
        assertEq(_flags(address(cbToken)), guard.HALTED(), "coinbase");
        assertEq(_flags(address(dsToken)), guard.HALTED(), "dinari");
    }

    function test_haltsHaveNoCap_aHundredTokensAtOnce() public {
        address[] memory many = new address[](100);
        for (uint256 i; i < 100; ++i) many[i] = address(uint160(0x10000 + i));
        vm.prank(HALTER_A);
        guard.halt(many, 4, 1 hours);
        (uint64 until,) = guard.tokenLease(many[99]);
        assertEq(until, block.timestamp + 1 hours, "the hundredth is halted");
    }

    function test_onlyHaltersHalt() public {
        address[] memory one = _one(address(rhToken));
        bytes memory err = abi.encodeWithSelector(IPosGuard.MissingRole.selector, guard.HALTER());
        vm.prank(BEATER_K);
        vm.expectRevert(err);
        guard.halt(one, 1, 1 hours);
        vm.prank(GUARDIAN);
        vm.expectRevert(err);
        guard.haltAll(1, 1 hours);
        vm.prank(STRANGER);
        vm.expectRevert(err);
        guard.haltIssuer(1, 1, 1 hours);
    }

    function test_requireAcquirableRevertsWithTheReason() public {
        vm.prank(HALTER_A);
        guard.halt(_one(address(rhToken)), 2, 1 hours);
        vm.expectRevert(
            abi.encodeWithSelector(
                IPosGuard.NotAcquirable.selector,
                address(rhToken),
                guard.HALTED(),
                uint16(2),
                uint64(block.timestamp + 1 hours)
            )
        );
        guard.requireAcquirable(address(rhToken));
        guard.requireAcquirable(address(cbToken)); // ok token: no revert
    }
}

contract PosGuardRoleTest is Fixture {
    address internal constant NEW_KEY = address(0xC1);

    function test_grantWaitsTheDelay_revokeIsImmediate() public {
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, NEW_KEY);
        uint64 eta = uint64(block.timestamp + guard.GRANT_DELAY());
        vm.warp(eta - 1);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotYet.selector, eta));
        guard.executeRole(halter, NEW_KEY);
        vm.warp(eta);
        vm.prank(STRANGER); // execution is permissionless once due
        guard.executeRole(halter, NEW_KEY);
        assertTrue(guard.hasRole(halter, NEW_KEY), "granted");

        vm.prank(GUARDIAN);
        guard.revokeRole(halter, NEW_KEY);
        vm.prank(NEW_KEY);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.MissingRole.selector, halter));
        guard.halt(_one(address(rhToken)), 1, 1 hours); // same block
    }

    function test_executeWithoutProposal_cancel() public {
        bytes32 halter = guard.HALTER();
        vm.expectRevert(IPosGuard.NoProposal.selector);
        guard.executeRole(halter, NEW_KEY);
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, NEW_KEY);
        vm.prank(GUARDIAN);
        guard.cancelRole(halter, NEW_KEY);
        vm.warp(block.timestamp + guard.GRANT_DELAY());
        vm.expectRevert(IPosGuard.NoProposal.selector);
        guard.executeRole(halter, NEW_KEY);
    }

    function test_noKeyHoldsTwoRoles_guardianHoldsNone() public {
        bytes32 beater = guard.BEATER();
        bytes32 halter = guard.HALTER();
        vm.startPrank(GUARDIAN);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.RoleConflict.selector, HALTER_A));
        guard.proposeRole(beater, HALTER_A);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadAccount.selector, GUARDIAN));
        guard.proposeRole(halter, GUARDIAN);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadAccount.selector, address(0)));
        guard.proposeRole(halter, address(0));
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadRole.selector, bytes32("OWNER")));
        guard.proposeRole(bytes32("OWNER"), NEW_KEY);
        // A pending proposal for one role blocks the other, and is re-checked at execution.
        guard.proposeRole(halter, NEW_KEY);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.RoleConflict.selector, NEW_KEY));
        guard.proposeRole(beater, NEW_KEY);
        vm.stopPrank();
    }

    function test_onlyGuardianProposesRevokesCancels() public {
        bytes32 halter = guard.HALTER();
        vm.startPrank(HALTER_A);
        vm.expectRevert(IPosGuard.NotGuardian.selector);
        guard.proposeRole(halter, NEW_KEY);
        vm.expectRevert(IPosGuard.NotGuardian.selector);
        guard.revokeRole(halter, HALTER_B);
        vm.expectRevert(IPosGuard.NotGuardian.selector);
        guard.proposeGuardian(NEW_KEY);
        vm.stopPrank();
    }

    function test_guardianHandover() public {
        vm.prank(GUARDIAN);
        guard.proposeGuardian(NEW_KEY);
        uint64 eta = guard.pendingGuardianEta();
        vm.prank(NEW_KEY);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotYet.selector, eta));
        guard.acceptGuardian();
        vm.warp(eta);
        vm.prank(STRANGER);
        vm.expectRevert(IPosGuard.NoProposal.selector);
        guard.acceptGuardian();
        vm.prank(NEW_KEY);
        guard.acceptGuardian();
        assertEq(guard.guardian(), NEW_KEY, "handed over");
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        vm.expectRevert(IPosGuard.NotGuardian.selector);
        guard.revokeRole(halter, HALTER_A);
    }

    function test_guardianCannotBeAHotKey() public {
        vm.prank(GUARDIAN);
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.BadAccount.selector, HALTER_A));
        guard.proposeGuardian(HALTER_A);
    }

    function test_renounce() public {
        bytes32 halter = guard.HALTER();
        vm.prank(HALTER_B);
        guard.renounceRole(halter);
        assertFalse(guard.hasRole(halter, HALTER_B), "renounced");
    }
}

contract PosGuardCodeWatchTest is Fixture {
    address internal implV2 = address(0x2222);

    function _accepted(uint8 issuer) internal view returns (address a) {
        (a,,) = guard.codeWatch(issuer);
    }

    function _pending(uint8 issuer) internal view returns (address p) {
        (, p,) = guard.codeWatch(issuer);
    }

    function _since(uint8 issuer) internal view returns (uint64 t) {
        (,, t) = guard.codeWatch(issuer);
    }

    function test_beaconUpgradeBlocksRobinhoodForTheCooldown() public {
        rhBeacon.upgradeTo(implV2);
        assertEq(_flags(address(rhToken)), guard.CODE_CHANGED(), "changed");
        assertTrue(_ok(address(cbToken)) && _ok(address(dsToken)), "other issuers unaffected");

        guard.noteImplementation(1); // seen
        assertEq(_pending(1), implV2, "pending");
        vm.warp(block.timestamp + guard.CODE_COOLDOWN() - 1);
        _beat();
        guard.noteImplementation(1); // too early: no-op
        assertEq(_accepted(1), implV1, "not yet accepted");
        assertEq(_flags(address(rhToken)), guard.CODE_CHANGED(), "still changed");
        vm.warp(block.timestamp + 1);
        _beat();
        vm.prank(STRANGER);
        guard.noteImplementation(1); // anyone accepts after the cooldown
        assertEq(_accepted(1), implV2, "accepted");
        assertTrue(_ok(address(rhToken)), "ok again");
    }

    function test_anotherChangeRestartsTheCooldown_revertClearsIt() public {
        rhBeacon.upgradeTo(implV2);
        guard.noteImplementation(1);
        vm.warp(block.timestamp + 20 hours);
        rhBeacon.upgradeTo(address(0x3333));
        guard.noteImplementation(1);
        assertEq(_since(1), block.timestamp, "restarted");
        vm.warp(block.timestamp + 5 hours); // 25 h after the first change, 5 h after the second
        guard.noteImplementation(1);
        assertEq(_accepted(1), implV1, "not accepted");
        rhBeacon.upgradeTo(implV1);
        guard.noteImplementation(1);
        assertEq(_pending(1), address(0), "pending cleared");
        _beat();
        assertTrue(_ok(address(rhToken)), "back on the accepted code");
    }
}

contract PosGuardRecipientTest is Fixture {
    address internal constant BUYER = address(0xBEEF);

    function test_robinhoodBlocklist() public {
        (bool known, bool allowed) = guard.recipientAllowed(address(rhToken), BUYER);
        assertTrue(known && allowed, "not blocked");
        rhBeacon.setBlocked(BUYER, true);
        (known, allowed) = guard.recipientAllowed(address(rhToken), BUYER);
        assertTrue(known && !allowed, "blocked");
        rhBeacon.setBroken(true);
        (known,) = guard.recipientAllowed(address(rhToken), BUYER);
        assertFalse(known, "unreadable");
    }

    function test_b20ReceiverPolicy() public {
        bytes32 scope = 0x8a4b3fa2d8b921852bc0089c6ef0958aa6961897be36fd731330fe2cd23f8363;
        (bool known, bool allowed) = guard.recipientAllowed(address(cbToken), BUYER);
        assertTrue(known && allowed, "policy 0 allows all");
        cbToken.setPolicy(scope, 7);
        (known,) = guard.recipientAllowed(address(cbToken), BUYER);
        assertFalse(known, "a policy the registry does not hold is unknown");
        policies.set(7, true);
        (known, allowed) = guard.recipientAllowed(address(cbToken), BUYER);
        assertTrue(known && !allowed, "not authorized");
        policies.setAuthorized(7, BUYER, true);
        (known, allowed) = guard.recipientAllowed(address(cbToken), BUYER);
        assertTrue(known && allowed, "authorized");
    }

    function test_unknownForDinariAndUnlisted() public view {
        (bool known,) = guard.recipientAllowed(address(dsToken), BUYER);
        assertFalse(known, "dinari: no rule read");
        (known,) = guard.recipientAllowed(address(copycat), BUYER);
        assertFalse(known, "unlisted");
    }
}

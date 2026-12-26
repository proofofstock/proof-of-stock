// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Fixture} from "./utils/Fixture.sol";
import {VmLog} from "./utils/Base.sol";
import {IPosGuard} from "../src/IPosGuard.sol";
import {PosGuardHook, PoolKey} from "../src/examples/PosGuardHook.sol";
import {GuardedVault} from "../src/examples/GuardedVault.sol";
import {
    MockERC20,
    MockPausableToken,
    GasBurner,
    ReturnBomb,
    LongReply,
    MockShortToken,
    MockReentrantToken
} from "./mocks/Mocks.sol";

/// Regressions for the findings of the adversarial review before testnet. Each test failed on the code before its fix.
contract GuardFindingsTest is Fixture {
    bytes32 internal constant ID_2 = bytes32(uint256(0xBEEF));

    /// Coinbase: the derivation from Coinbase's factory is re-read on every check, not only at anchoring.
    function test_coinbase_derivationReReadEveryCheck() public {
        assertTrue(_ok(address(cbToken)), "listed before");
        b20.setDerive(1, false); // the precompile no longer derives this token from (ASSET, CB_FACTORY, salt)
        assertEq(_flags(address(cbToken)), guard.NOT_LISTED(), "derivation gone, not listed");
        b20.setDerive(0, true); // the derivation read reverts
        assertEq(_flags(address(cbToken)), guard.NOT_LISTED() | UNREADABLE, "derivation unreadable: unknown");
        b20.setDerive(0, false);
        assertTrue(_ok(address(cbToken)), "listed again");
    }

    /// Identity that cannot be read is never a definite "not the issuer's": NOT_LISTED carries IDENTITY_UNREADABLE (64)
    /// on every path, and only a read that answered "no" gives NOT_LISTED alone.
    uint256 internal constant UNREADABLE = 64;

    function test_unreadableIdentity_isNotADefiniteNo() public {
        uint256 notListed = guard.NOT_LISTED();
        // Coinbase: the derivation read reverts, then the precompile is absent (empty replies).
        b20.setDerive(0, true);
        assertEq(_flags(address(cbToken)), notListed | UNREADABLE, "cb derivation unreadable");
        b20.setDerive(0, false);
        bytes memory code = address(b20).code;
        vm.etch(address(b20), "");
        assertEq(_flags(address(cbToken)), notListed | UNREADABLE, "cb precompile absent");
        vm.etch(address(b20), code);
        // Robinhood: the factory map reverts.
        rhFactory.setBroken(true);
        assertEq(_flags(address(rhToken)), notListed | UNREADABLE, "rh factory unreadable");
        rhFactory.setBroken(false);
        // Dinari: the factory reverts for a token no anchor proves.
        dshares.setBroken(true);
        assertEq(_flags(address(dsToken)), notListed | UNREADABLE, "dinari unreadable");
        assertEq(_flags(address(copycat)), notListed | UNREADABLE, "any unproven token is unknown then");
        dshares.setBroken(false);
    }

    function test_definiteNo_isNotListedAlone() public {
        uint256 notListed = guard.NOT_LISTED();
        assertEq(_flags(address(copycat)), notListed, "every issuer answered no");
        b20.setDerive(1, false);
        assertEq(_flags(address(cbToken)), notListed, "cb derivation answered another address");
        b20.setDerive(0, false);
        b20.setB20(address(cbToken), false);
        assertEq(_flags(address(cbToken)), notListed, "cb isB20 answered no");
        b20.setB20(address(cbToken), true);
        rhFactory.set(RH_ID, address(0));
        assertEq(_flags(address(rhToken)), notListed, "rh map answered another address");
    }

    /// An issuer read that burns its gas costs the caller a bounded stipend, and reads as paused.
    function test_gasBurningRead_boundedAndFailsClosed() public {
        address burner = address(new GasBurner());
        rhFactory.set(ID_2, burner);
        guard.anchorRobinhood(ID_2);
        uint256 g0 = gasleft();
        (bool ok, uint256 flags,,) = guard.check{gas: 5_000_000}(burner, 0);
        uint256 used = g0 - gasleft();
        assertFalse(ok, "not ok");
        assertTrue(flags & guard.PAUSED() != 0, "paused");
        assertTrue(used < 1_000_000, "a burning read must not take the caller's gas");
    }

    /// An issuer read that answers a huge returndata costs the caller a bounded stipend, and a reply that is not
    /// exactly one word reads as paused.
    function test_returnBomb_boundedAndFailsClosed() public {
        address bomb = address(new ReturnBomb());
        rhFactory.set(ID_2, bomb);
        guard.anchorRobinhood(ID_2);
        uint256 g0 = gasleft();
        (bool ok, uint256 flags,,) = guard.check{gas: 5_000_000}(bomb, 0);
        uint256 used = g0 - gasleft();
        assertFalse(ok, "not ok");
        assertTrue(flags & guard.PAUSED() != 0, "paused");
        assertTrue(used < 1_000_000, "a huge reply must not take the caller's gas");
    }

    /// A reply longer than one word is not read: it reads as paused, never as "not paused".
    function test_longReply_failsClosed() public {
        address t = address(new LongReply());
        rhFactory.set(ID_2, t);
        guard.anchorRobinhood(ID_2);
        (bool ok, uint256 flags,,) = guard.check(t, 0);
        assertFalse(ok, "not ok");
        assertTrue(flags & guard.PAUSED() != 0, "paused");
    }

    /// check(token, 0) is the strictest age (beaten in this block), never the loosest.
    function test_maxAgeZero_isStrictest() public {
        (bool ok,,,) = guard.check(address(rhToken), 0);
        assertTrue(ok, "beaten this block");
        vm.warp(block.timestamp + 1);
        (bool ok0, uint256 f0,,) = guard.check(address(rhToken), 0);
        assertFalse(ok0, "a second old is stale for maxAge 0");
        assertEq(f0, guard.STALE(), "stale");
    }

    /// A Robinhood id the factory dropped no longer holds a token: a current id re-anchors it, anyone may do it.
    function test_staleAnchor_currentProofReplacesIt() public {
        rhFactory.set(RH_ID, address(0));
        rhFactory.set(ID_2, address(rhToken));
        assertEq(_flags(address(rhToken)), guard.NOT_LISTED(), "old id dead");
        vm.prank(STRANGER);
        guard.anchorRobinhood(ID_2);
        assertEq(_flags(address(rhToken)), guard.NEW_IDENTITY(), "re-anchored on a new proof: it waits");
        _mature();
        assertTrue(_ok(address(rhToken)), "re-anchored");
        assertEq(guard.anchorKey(address(rhToken)), ID_2, "new key");
    }

    /// A valid anchor is never displaced: a second id for the same token while the first still proves it is ignored.
    function test_validAnchor_notDisplaced() public {
        rhFactory.set(ID_2, address(rhToken));
        guard.anchorRobinhood(ID_2);
        assertEq(guard.anchorKey(address(rhToken)), RH_ID, "kept the proving key");
    }

    /// An anchored path that fails does not hide a live Dinari answer.
    function test_failedAnchor_fallsThroughToDinari() public {
        rhFactory.set(RH_ID, address(0));
        dshares.set(address(rhToken), true);
        (bool listed, uint8 issuer) = guard.isIssuerToken(address(rhToken));
        assertTrue(listed, "listed by Dinari");
        assertEq(uint256(issuer), uint256(guard.ISSUER_DINARI()), "as Dinari");
    }

    /// A role proposal made under one guardian cannot be executed under the next.
    function test_roleProposal_diesWithItsGuardian() public {
        bytes32 halter = guard.HALTER();
        address next = address(0x6B);
        address x = address(0xC1);
        vm.prank(GUARDIAN);
        guard.proposeRole(halter, x);
        vm.prank(GUARDIAN);
        guard.proposeGuardian(next);
        vm.warp(block.timestamp + guard.GRANT_DELAY());
        vm.prank(next);
        guard.acceptGuardian();
        vm.expectRevert();
        guard.executeRole(halter, x);
        assertFalse(guard.hasRole(halter, x), "not granted");
    }

    /// The proposed guardian cannot have a role proposal pending, in either order.
    function test_pendingGuardian_andPendingRole_exclusive() public {
        bytes32 beater = guard.BEATER();
        address next = address(0x6B);
        vm.prank(GUARDIAN);
        guard.proposeRole(beater, next);
        vm.prank(GUARDIAN);
        vm.expectRevert();
        guard.proposeGuardian(next);

        vm.prank(GUARDIAN);
        guard.cancelRole(beater, next);
        vm.prank(GUARDIAN);
        guard.proposeGuardian(next);
        vm.prank(GUARDIAN);
        vm.expectRevert();
        guard.proposeRole(beater, next);
    }

    /// A halt event names the lease that is in force, not the request that did not extend it.
    function test_haltEvent_namesTheLeaseInForce() public {
        vm.prank(HALTER_A);
        guard.halt(_one(address(rhToken)), 7, 6 hours);
        (uint64 until, uint16 reason) = guard.tokenLease(address(rhToken));
        vm.recordLogs();
        vm.prank(HALTER_B);
        guard.halt(_one(address(rhToken)), 9, 1 hours); // ends earlier: changes nothing
        VmLog[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1, "one event");
        (uint16 r, uint64 u) = abi.decode(logs[0].data, (uint16, uint64));
        assertEq(uint256(r), uint256(reason), "event reason is the stored one");
        assertEq(uint256(u), uint256(until), "event end is the stored one");
        (, uint256 flags, uint16 hr,) = guard.check(address(rhToken), 0);
        assertTrue(flags & guard.HALTED() != 0, "halted");
        assertEq(uint256(hr), uint256(r), "check agrees with the event");
    }

    /// By design: a HALTER renewing forever is cut off by the guardian at once, and its last lease ends within
    /// MAX_LEASE. Revoking does not lift the lease (nothing lifts a lease but time).
    function test_revokedHalter_haltEndsWithinMaxLease() public {
        bytes32 halter = guard.HALTER();
        uint32 maxLease = guard.MAX_LEASE();
        for (uint256 k; k < 10; ++k) {
            vm.prank(HALTER_A);
            guard.haltAll(1, maxLease);
            vm.warp(block.timestamp + maxLease - 1);
            _beat();
            assertFalse(_ok(address(rhToken)), "held");
        }
        vm.prank(HALTER_A);
        guard.haltAll(1, maxLease);
        vm.prank(GUARDIAN);
        guard.revokeRole(halter, HALTER_A);
        vm.prank(HALTER_A);
        vm.expectPartialRevert(IPosGuard.MissingRole.selector);
        guard.haltAll(1, maxLease);
        vm.warp(block.timestamp + maxLease);
        _beat();
        assertTrue(_ok(address(rhToken)), "ends within MAX_LEASE of the last write");
    }
}

contract HookFindingsTest is Fixture {
    function test_nativeCurrency_neverTheStockSide() public {
        MockERC20 usdc = new MockERC20();
        address pm = address(0x9000);
        bytes memory init =
            abi.encodePacked(type(PosGuardHook).creationCode, abi.encode(guard, pm, address(usdc), address(0), false));
        bytes32 codeHash = keccak256(init);
        uint160 mask = (1 << 14) - 1;
        uint160 want = (1 << 13) | (1 << 11) | (1 << 7);
        PosGuardHook hook;
        for (uint256 s;; ++s) {
            address a = address(
                uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), bytes32(s), codeHash))))
            );
            if (uint160(a) & mask == want) {
                hook = new PosGuardHook{salt: bytes32(s)}(guard, pm, address(usdc), address(0), false);
                break;
            }
        }
        PoolKey memory k = PoolKey(address(0), address(usdc), 3000, 60, address(hook));
        vm.prank(pm);
        vm.expectRevert();
        hook.beforeInitialize(address(this), k, 0);
    }
}

contract VaultFindingsTest is Fixture {
    address internal constant ALICE = address(0xA11CE);
    address internal constant BOB = address(0xB0B);
    bytes32 internal constant ID_V = bytes32(uint256(0xCAFE));

    /// A stock on the Robinhood path, so recipientAllowed is known.
    function _rhVault() internal returns (GuardedVault v, MockERC20 s) {
        s = new MockERC20();
        rhFactory.set(ID_V, address(s));
        guard.anchorRobinhood(ID_V);
        _mature();
        v = new GuardedVault(guard, address(s), "Guarded", "gSTK");
        s.mint(ALICE, 1e30);
        vm.prank(ALICE);
        s.approve(address(v), type(uint256).max);
    }

    /// Audit of #649, S1: the first-depositor donation. An attacker deposits 1 wei, donates as much as the victim will
    /// deposit, and the victim deposits. With a virtual offset of 1 the victim's shares round to 1 of 2 and half the
    /// deposit is stranded; with an offset of 1e18 the victim gets back what was put in (to rounding), and the donation
    /// is the attacker's loss.
    function test_s1_firstDepositorDonationStrandsNothing() public {
        (GuardedVault v, MockERC20 s) = _rhVault();
        uint256 a = 10e18;
        vm.prank(ALICE);
        v.deposit(1, ALICE); // the attacker, first
        vm.prank(ALICE);
        s.transfer(address(v), a); // the donation
        s.mint(BOB, a);
        vm.prank(BOB);
        s.approve(address(v), type(uint256).max);
        vm.prank(BOB);
        uint256 shares = v.deposit(a, BOB);
        vm.prank(BOB);
        uint256 back = v.redeem(shares, BOB, BOB);
        assertTrue(back >= a - a / 1e6, "the victim gets the deposit back, to rounding");
        uint256 attackerShares = v.balanceOf(ALICE);
        vm.prank(ALICE);
        uint256 attacker = v.redeem(attackerShares, ALICE, ALICE);
        assertTrue(attacker < a, "the attacker loses on the donation");
    }

    /// A deposit that would mint zero shares is refused and moves nothing.
    function test_zeroShareDeposit_refused() public {
        (GuardedVault v, MockERC20 s) = _rhVault();
        vm.prank(ALICE);
        v.deposit(1, ALICE);
        vm.prank(ALICE);
        s.transfer(address(v), 100e18); // a donation: one share is now worth a lot
        s.mint(BOB, 1e18);
        vm.prank(BOB);
        s.approve(address(v), type(uint256).max);
        // With 10^18 virtual shares only a deposit far below one share's worth mints zero: one wei here.
        assertEq(v.previewDeposit(1), 0, "quotes zero shares");
        vm.prank(BOB);
        vm.expectRevert();
        v.deposit(1, BOB);
        assertEq(s.balanceOf(BOB), 1e18, "nothing pulled");
    }

    /// Previews quote while the stock is not acquirable (ERC-4626: previews ignore limits); entry still refuses.
    function test_previews_quoteDuringAHalt() public {
        (GuardedVault v,) = _rhVault();
        vm.prank(ALICE);
        v.deposit(10e18, ALICE);
        address[] memory one = _one(v.asset());
        vm.prank(HALTER_A);
        guard.halt(one, 1, 1 hours);
        assertEq(v.maxDeposit(ALICE), 0, "max 0");
        assertTrue(v.previewDeposit(1e18) > 0, "preview quotes");
        assertTrue(v.previewMint(1e18) > 0, "preview quotes");
        vm.prank(ALICE);
        vm.expectPartialRevert(IPosGuard.NotAcquirable.selector);
        v.deposit(1e18, ALICE);
    }

    /// Conversions do not overflow when the product exceeds 256 bits and the quotient fits.
    function test_conversion_fullPrecision() public {
        (GuardedVault v,) = _rhVault();
        vm.prank(ALICE);
        v.deposit(2 ** 90, ALICE);
        assertEq(v.convertToShares(2 ** 180), 2 ** 180 * 1e18, "1 : 10^18 (the virtual offset)");
        assertEq(v.convertToAssets(2 ** 180 * 1e18), 2 ** 180, "and back");
    }

    /// Entry refuses a receiver the issuer blocks; exits stay open to the same account.
    function test_blockedReceiver_refusedOnEntry_exitOpen() public {
        (GuardedVault v, MockERC20 s) = _rhVault();
        vm.prank(ALICE);
        v.deposit(10e18, ALICE);
        rhBeacon.setBlocked(BOB, true);
        vm.prank(ALICE);
        vm.expectRevert();
        v.deposit(1e18, BOB);
        vm.prank(ALICE);
        vm.expectRevert();
        v.mint(1e18, BOB);
        rhBeacon.setBlocked(ALICE, true);
        uint256 sh = v.balanceOf(ALICE);
        vm.prank(ALICE);
        v.redeem(sh, ALICE, ALICE);
        assertEq(v.balanceOf(ALICE), 0, "a blocked holder still exits");
        assertTrue(s.balanceOf(address(v)) < 2, "assets out");
    }

    /// A token that credits less than asked cannot mint shares for what never arrived.
    function test_shortCredit_refused() public {
        MockShortToken s = new MockShortToken();
        dshares.set(address(s), true);
        GuardedVault v = new GuardedVault(guard, address(s), "Guarded", "gSTK");
        s.mint(ALICE, 100e18);
        vm.prank(ALICE);
        s.approve(address(v), type(uint256).max);
        vm.prank(ALICE);
        vm.expectRevert();
        v.deposit(10e18, ALICE);
    }

    /// A token that calls back into the vault mid-transfer cannot nest any call, even one that moves nothing (a
    /// nested call that moves assets is also caught by the exact-credit check; this one only the lock stops).
    function test_reentry_refused() public {
        MockReentrantToken s = new MockReentrantToken();
        dshares.set(address(s), true);
        GuardedVault v = new GuardedVault(guard, address(s), "Guarded", "gSTK");
        s.mint(ALICE, 100e18);
        s.mint(address(s), 100e18);
        vm.prank(ALICE);
        s.approve(address(v), type(uint256).max);
        vm.prank(address(s));
        s.approve(address(v), type(uint256).max);
        s.arm(address(v), abi.encodeCall(GuardedVault.redeem, (0, address(s), address(s))));
        vm.prank(ALICE);
        vm.expectRevert();
        v.deposit(10e18, ALICE);
    }
}

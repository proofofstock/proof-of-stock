// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.sol";
import {PosGuard} from "../../src/PosGuard.sol";
import {
    MockRHFactory,
    MockRHBeacon,
    MockPausableToken,
    MockB20Factory,
    MockB20Token,
    MockPolicyRegistry,
    MockDShareFactory,
    MockDShareBeacon
} from "../mocks/Mocks.sol";

/// One guard with every path pinned (Robinhood, Coinbase, Dinari) against mocks, its roles granted, a fresh beat, and
/// one listed token per issuer plus look-alikes that are not listed. The three listed tokens are anchored and past
/// IDENTITY_COOLDOWN; a token a test lists later is NEW_IDENTITY until it is anchored and _mature() has passed.
abstract contract Fixture is Base {
    PosGuard internal guard;
    MockRHFactory internal rhFactory;
    MockRHBeacon internal rhBeacon;
    MockB20Factory internal b20;
    MockPolicyRegistry internal policies;
    MockDShareFactory internal dshares;
    MockDShareBeacon internal dsBeacon;
    address internal cbFactory;

    address internal constant GUARDIAN = address(0x6A);
    address internal constant HALTER_A = address(0xA1);
    address internal constant HALTER_B = address(0xA2);
    address internal constant BEATER_K = address(0xB1);
    address internal constant STRANGER = address(0xD00D);

    bytes32 internal constant RH_ID = bytes32(uint256(0x7c0032b6e6ad4c7f93fb2a5c6a5dab99));
    bytes32 internal constant CB_SALT = bytes32(uint256(0x52));

    MockPausableToken internal rhToken;
    MockB20Token internal cbToken;
    MockPausableToken internal dsToken;
    /// Not listed anywhere: a token from a copycat factory, a B20 from another sender, an unrelated contract.
    MockPausableToken internal copycat;
    MockB20Token internal otherB20;

    address internal implV1 = address(0x1111);
    /// The dShare beacon's first implementation: code that answers paused() = false, so a proxy over it works.
    address internal dsImplV1;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        rhFactory = new MockRHFactory();
        rhBeacon = new MockRHBeacon(implV1);
        b20 = new MockB20Factory();
        policies = new MockPolicyRegistry();
        dshares = new MockDShareFactory();
        dsImplV1 = address(new MockPausableToken());
        dsBeacon = new MockDShareBeacon(dsImplV1);
        dshares.setDShareBeacon(address(dsBeacon));
        cbFactory = address(new MockRHFactory()); // any contract with code: it is only a "sender" for derivation

        guard = new PosGuard(
            PosGuard.Pins({
                rhFactory: address(rhFactory),
                rhBeacon: address(rhBeacon),
                b20Factory: address(b20),
                b20PolicyRegistry: address(policies),
                cbFactory: cbFactory,
                dshareFactory: address(dshares),
                dshareBeacon: address(dsBeacon)
            }),
            GUARDIAN
        );

        rhToken = new MockPausableToken();
        rhFactory.set(RH_ID, address(rhToken));

        address cb = b20.markCreated(0, cbFactory, CB_SALT);
        vm.etch(cb, type(MockB20Token).runtimeCode);
        cbToken = MockB20Token(cb);

        address other = b20.markCreated(0, STRANGER, CB_SALT); // same salt, another sender
        vm.etch(other, type(MockB20Token).runtimeCode);
        otherB20 = MockB20Token(other);

        dsToken = new MockPausableToken();
        dshares.set(address(dsToken), true);

        copycat = new MockPausableToken();

        _grant(guard.HALTER(), HALTER_A);
        _grant(guard.HALTER(), HALTER_B);
        _grant(guard.BEATER(), BEATER_K);

        guard.anchorRobinhood(RH_ID);
        guard.anchorCoinbase(address(cbToken), CB_SALT);
        guard.anchorDinari(address(dsToken));
        _mature();
    }

    /// IDENTITY_COOLDOWN passes, and a beat follows: every identity anchored before this is acquirable.
    function _mature() internal {
        vm.warp(block.timestamp + guard.IDENTITY_COOLDOWN());
        _beat();
    }

    function _grant(bytes32 role, address who) internal {
        vm.prank(GUARDIAN);
        guard.proposeRole(role, who);
        vm.warp(block.timestamp + guard.GRANT_DELAY());
        guard.executeRole(role, who);
    }

    function _beat() internal {
        vm.prank(BEATER_K);
        guard.beat();
    }

    function _ok(address t) internal view returns (bool ok) {
        (ok,) = guard.isSafe(t);
    }

    function _flags(address t) internal view returns (uint256 flags) {
        (, flags) = guard.isSafe(t);
    }

    function _one(address t) internal pure returns (address[] memory a) {
        a = new address[](1);
        a[0] = t;
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./utils/Base.sol";
import {DeployTestnet} from "../script/DeployTestnet.s.sol";
import {PosGuard} from "../src/PosGuard.sol";
import {IPosGuard} from "../src/IPosGuard.sol";
import {TestnetB20Issuer, TestnetDShareFactory, TestnetDShare} from "../src/testnet/TestnetIssuers.sol";
import {MockB20Factory, MockPolicyRegistry} from "./mocks/Mocks.sol";

/// The testnet deploy script, run offline on a local chain that calls itself Base Sepolia. The B20 precompiles do not
/// exist here: the guard step (sent by the wrapper with cast on the real node) is built against mocks etched at the
/// precompile addresses; the precompile path itself is checked live by the wrapper after the deploy.
contract DeployTestnetTest is Base {
    DeployTestnet internal script;

    address internal constant DEPLOYER = address(0xD0);
    address internal constant GUARDIAN = address(0x6A);
    address internal constant HALTER_1 = address(0xA1);
    address internal constant HALTER_2 = address(0xA2);
    address internal constant BEATER_K = address(0xB1);
    address internal constant BEATER_2 = address(0xB2);

    function setUp() public {
        vm.warp(1_800_000_000);
        script = new DeployTestnet();
    }

    function _roles() internal pure returns (DeployTestnet.Roles memory) {
        return DeployTestnet.Roles(DEPLOYER, GUARDIAN, HALTER_1, HALTER_2, BEATER_K, BEATER_2);
    }

    /// Step 2 as the wrapper does it, with the precompiles stood in by mocks.
    function _guard(DeployTestnet.Deployed memory d) internal returns (PosGuard g) {
        vm.etch(script.B20_FACTORY(), type(MockB20Factory).runtimeCode);
        vm.etch(script.B20_POLICY_REGISTRY(), type(MockPolicyRegistry).runtimeCode);
        g = new PosGuard(script.pinsFor(d), GUARDIAN);
        script.verifyGuard(g, d, _roles());
    }

    function test_deploy_withoutThePrecompileTheGuardIsRefused() public {
        vm.chainId(84532);
        DeployTestnet.Deployed memory d = script.deploy(_roles());
        PosGuard.Pins memory p = script.pinsFor(d);
        vm.expectRevert(IPosGuard.BadPins.selector);
        new PosGuard(p, GUARDIAN);
    }

    function test_deploy_pinsAndOwners() public {
        vm.chainId(84532);
        DeployTestnet.Deployed memory d = script.deploy(_roles());
        PosGuard g = _guard(d);
        assertEq(g.guardian(), GUARDIAN, "guardian");
        assertEq(g.B20_FACTORY(), 0xB20f000000000000000000000000000000000000, "b20 precompile");
        assertEq(g.B20_POLICY_REGISTRY(), 0x8453000000000000000000000000000000000002, "policy registry");
        assertEq(g.CB_FACTORY(), address(d.b20Issuer), "coinbase stand-in");
        assertEq(g.DSHARE_FACTORY(), address(d.dshareFactory), "dinari stand-in");
        assertEq(g.RH_FACTORY(), address(0), "no robinhood");
        assertEq(d.b20Issuer.owner(), DEPLOYER, "b20 stand-in owner");
        assertEq(d.dshareFactory.owner(), DEPLOYER, "dinari stand-in owner");
        assertFalse(g.hasRole(g.HALTER(), HALTER_1), "no role at birth");
        assertFalse(g.hasRole(g.BEATER(), BEATER_K), "no role at birth");
        assertFalse(g.hasRole(g.BEATER(), BEATER_2), "no role at birth");
        assertFalse(g.hasRole(g.HALTER(), DEPLOYER), "deployer holds nothing");
    }

    function test_deploy_testDShareListedButStaleUntilABeat() public {
        vm.chainId(84532);
        DeployTestnet.Deployed memory d = script.deploy(_roles());
        PosGuard g = _guard(d);
        (bool listed, uint8 issuer) = g.isIssuerToken(d.dshareToken);
        assertTrue(listed && issuer == 3, "listed through the dinari stand-in");
        (bool ok, uint256 flags,,) = g.check(d.dshareToken, 30 minutes);
        assertFalse(ok, "no beat yet");
        assertEq(flags, g.STALE() | g.NEW_IDENTITY(), "not beaten, not anchored yet");
        g.anchorDinari(d.dshareToken); // anyone, after the deploy: it starts the test dShare's cooldown
        vm.warp(block.timestamp + g.IDENTITY_COOLDOWN());
        (ok, flags,,) = g.check(d.dshareToken, 30 minutes);
        assertEq(flags, g.STALE(), "stale only");
        // A token the stand-in did not create is not listed.
        TestnetDShare stranger = new TestnetDShare(address(this), "x", "X");
        (listed,) = g.isIssuerToken(address(stranger));
        assertFalse(listed, "stranger");
        // The issuer's pause reads through.
        vm.prank(DEPLOYER);
        TestnetDShare(d.dshareToken).setPaused(true);
        (, flags,,) = g.check(d.dshareToken, 30 minutes);
        assertEq(flags, g.STALE() | g.PAUSED(), "paused by the stand-in issuer");
    }

    function test_deploy_refusesAnyOtherChain() public {
        vm.chainId(8453);
        vm.expectRevert(abi.encodeWithSelector(DeployTestnet.WrongChain.selector, uint256(8453)));
        script.deploy(_roles());
    }

    function test_deploy_refusesSharedOrZeroRoles() public {
        vm.chainId(84532);
        DeployTestnet.Roles memory r = _roles();
        r.beater1 = HALTER_1;
        vm.expectRevert(abi.encodeWithSelector(DeployTestnet.SharedRole.selector, uint256(2), uint256(4)));
        script.deploy(r);
        r = _roles();
        r.beater2 = BEATER_K;
        vm.expectRevert(abi.encodeWithSelector(DeployTestnet.SharedRole.selector, uint256(4), uint256(5)));
        script.deploy(r);
        r = _roles();
        r.guardian = DEPLOYER;
        vm.expectRevert(abi.encodeWithSelector(DeployTestnet.SharedRole.selector, uint256(0), uint256(1)));
        script.deploy(r);
        r = _roles();
        r.guardian = address(0);
        vm.expectRevert(abi.encodeWithSelector(DeployTestnet.ZeroRole.selector, uint256(1)));
        script.deploy(r);
    }

    function test_deploy_hotKeysMayComeLater() public {
        vm.chainId(84532);
        DeployTestnet.Roles memory r = DeployTestnet.Roles(DEPLOYER, GUARDIAN, address(0), address(0), address(0), address(0));
        DeployTestnet.Deployed memory d = script.deploy(r);
        assertEq(_guard(d).guardian(), GUARDIAN, "deployed with the guardian alone");
        // Two hot keys left for later are not "the same key".
        r.halter1 = HALTER_1;
        script.checkRoles(r);
    }

    function test_standIns_onlyTheirOwnerCreates() public {
        TestnetB20Issuer b = new TestnetB20Issuer(DEPLOYER);
        TestnetDShareFactory f = new TestnetDShareFactory(DEPLOYER);
        vm.expectRevert(TestnetB20Issuer.NotOwner.selector);
        b.create(bytes32(uint256(1)), "x", "X");
        vm.expectRevert(TestnetDShareFactory.NotOwner.selector);
        f.createDShare("x", "X");
    }
}

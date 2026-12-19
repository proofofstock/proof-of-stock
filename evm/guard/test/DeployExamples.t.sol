// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./utils/Base.sol";
import {DeployTestnet} from "../script/DeployTestnet.s.sol";
import {DeployExamples} from "../script/DeployExamples.s.sol";
import {PosGuardHook} from "../src/examples/PosGuardHook.sol";
import {GuardedVault} from "../src/examples/GuardedVault.sol";
import {IPosGuard} from "../src/IPosGuard.sol";
import {PosGuard} from "../src/PosGuard.sol";
import {MockB20Factory, MockPolicyRegistry} from "./mocks/Mocks.sol";

/// The examples deploy script, run offline on a local chain that calls itself Base Sepolia. The guard and the test dShare
/// come from the testnet deploy script; the PoolManager, WETH and USDC are stand-in code at their real addresses (the
/// hook only stores them), and the canonical CREATE2 deployer is its real runtime code at its real address.
contract DeployExamplesTest is Base {
    DeployExamples internal script;
    DeployTestnet.Deployed internal t;
    PosGuard internal guard;

    address internal constant DEPLOYER = address(0xD0);
    address internal constant GUARDIAN = address(0x6A);
    // The deterministic deployment proxy's runtime code: calldata = salt (32 bytes) ++ initCode; returns the address.
    bytes internal constant CREATE2_RUNTIME =
        hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";

    function setUp() public {
        vm.warp(1_800_000_000);
        vm.chainId(84532);
        DeployTestnet dt = new DeployTestnet();
        t = dt.deploy(DeployTestnet.Roles(DEPLOYER, GUARDIAN, address(0), address(0), address(0), address(0)));
        // The guard step the wrapper sends with cast, against mocks at the precompile addresses.
        vm.etch(dt.B20_FACTORY(), type(MockB20Factory).runtimeCode);
        vm.etch(dt.B20_POLICY_REGISTRY(), type(MockPolicyRegistry).runtimeCode);
        guard = new PosGuard(dt.pinsFor(t), GUARDIAN);
        script = new DeployExamples();
        vm.etch(script.CREATE2_DEPLOYER(), CREATE2_RUNTIME);
        vm.etch(script.POOL_MANAGER(), hex"00");
        vm.etch(script.WETH(), hex"00");
        vm.etch(script.USDC(), hex"00");
    }

    function _inputs() internal view returns (DeployExamples.Inputs memory) {
        return DeployExamples.Inputs(DEPLOYER, address(guard), t.dshareToken);
    }

    function test_examples_hookAtAFlaggedAddressWithItsPins() public {
        DeployExamples.Deployed memory d = script.deploy(_inputs());
        PosGuardHook h = d.hook;
        uint160 flags = (1 << 13) | (1 << 11) | (1 << 7);
        assertEq(uint256(uint160(address(h)) & ((1 << 14) - 1)), uint256(flags), "low 14 bits are the flags");
        assertEq(uint256(h.FLAGS()), uint256(flags), "the hook's own flags");
        assertEq(address(h), script.hookAddress(d.salt, keccak256(script.hookInitCode(address(guard)))), "create2 address");
        assertEq(address(h.GUARD()), address(guard), "hook guard");
        assertEq(h.POOL_MANAGER(), 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408, "pool manager");
        assertEq(h.QUOTE_A(), 0x4200000000000000000000000000000000000006, "weth");
        assertEq(h.QUOTE_B(), 0x036CbD53842c5426634e7929541eC2318f3dCF7e, "usdc");
        assertFalse(h.GATE_EXITS(), "exits open");
    }

    function test_examples_vaultOverTheTestDShare() public {
        DeployExamples.Deployed memory d = script.deploy(_inputs());
        GuardedVault v = d.vault;
        assertEq(address(v.GUARD()), address(guard), "vault guard");
        assertEq(v.asset(), t.dshareToken, "vault asset");
        assertEq(keccak256(bytes(v.symbol())), keccak256("tvTESTDS"), "symbol");
        assertEq(keccak256(bytes(v.name())), keccak256("PosGuard testnet vault (TESTNET ONLY)"), "name");
    }

    function test_examples_refusesAnyOtherChain() public {
        vm.chainId(8453);
        vm.expectRevert(abi.encodeWithSelector(DeployExamples.WrongChain.selector, uint256(8453)));
        script.deploy(_inputs());
    }

    function test_examples_refusesMissingCodeOrAnUnlistedStock() public {
        DeployExamples.Inputs memory i = _inputs();
        i.stock = address(guard); // a contract, but not a dShare of the stand-in factory
        vm.expectRevert(abi.encodeWithSelector(DeployExamples.NotAListedDShare.selector, address(guard)));
        script.deploy(i);
        vm.etch(script.POOL_MANAGER(), "");
        vm.expectRevert(abi.encodeWithSelector(DeployExamples.NoCode.selector, "pool manager"));
        script.deploy(_inputs());
        vm.etch(script.POOL_MANAGER(), hex"00");
        vm.etch(script.CREATE2_DEPLOYER(), "");
        vm.expectRevert(abi.encodeWithSelector(DeployExamples.NoCode.selector, "create2 deployer"));
        script.deploy(_inputs());
        i = _inputs();
        i.deployer = address(0);
        vm.expectRevert(abi.encodeWithSelector(DeployExamples.ZeroInput.selector, uint256(0)));
        script.deploy(i);
    }

    function test_examples_rerunMinesTheNextFreeSalt() public {
        DeployExamples.Deployed memory a = script.deploy(_inputs());
        DeployExamples.Deployed memory b = script.deploy(_inputs());
        assertTrue(b.salt != a.salt && address(b.hook) != address(a.hook), "a second deploy takes another salt");
        assertEq(uint256(uint160(address(b.hook)) & ((1 << 14) - 1)), uint256(script.HOOK_FLAGS()), "still flagged");
    }

    function test_examples_theHookRefusesAnUnflaggedAddress() public {
        (address pm, address weth, address usdc) = (script.POOL_MANAGER(), script.WETH(), script.USDC());
        vm.expectRevert(PosGuardHook.WrongHookAddress.selector);
        new PosGuardHook(IPosGuard(address(guard)), pm, weth, usdc, false);
    }
}

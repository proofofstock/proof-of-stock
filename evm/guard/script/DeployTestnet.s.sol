// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PosGuard} from "../src/PosGuard.sol";
import {TestnetB20Issuer, TestnetDShareFactory} from "../src/testnet/TestnetIssuers.sol";

/// The cheatcodes this script uses (Foundry's Vm at its fixed address), with no library dependency.
interface ScriptVm {
    function envAddress(string calldata) external view returns (address);
    function envOr(string calldata, address) external view returns (address);
    function startBroadcast(address) external;
    function stopBroadcast() external;
}

/// PosGuard on Base Sepolia, TESTNET ONLY: the first of two steps, both run by scripts/deploy-testnet.mjs.
///   1. This script: the testnet issuer stand-ins and one test dShare (forge asks for the keystore's password; this
///      script never sees a key).
///   2. The wrapper: PosGuard itself, sent with cast after an eth_call simulation of its creation on the real node.
///      Its constructor probes every pin (audit 18.12, item 1), and the B20 pins are node precompiles that forge's
///      local simulation does not have: simulated here, the probe would refuse (correctly) and nothing would deploy.
///      pinsFor() is what the wrapper passes, and verifyGuard() is what the tests and the wrapper check afterwards.
///
/// Inputs (addresses only, never keys):
///   POS_DEPLOYER   sends the deploy transactions and owns the testnet issuer stand-ins. Holds no PosGuard role.
///   POS_GUARDIAN   the guardian, set in the constructor. Proposes and revokes roles; writes no status.
///   POS_HALTER_1, POS_HALTER_2, POS_BEATER_1, POS_BEATER_2   (optional: unset = not chosen yet)
///                  the hot keys the guardian will propose after the deploy (a HALTER takes 48 h, a BEATER 6 h). No role
///                  is granted here. Those given are checked, so a key in two roles stops the launch before it spends gas.
///
/// Pins on Base Sepolia: the real B20 factory precompile and policy registry precompile; Coinbase's factory and Dinari's
/// factory do not exist on this chain, so TestnetB20Issuer and TestnetDShareFactory stand in for them, and the beacon the
/// stand-in factory creates stands in for Dinari's dShare beacon. No Robinhood pins.
contract DeployTestnet {
    ScriptVm internal constant VM = ScriptVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 public constant BASE_SEPOLIA = 84532;
    address public constant B20_FACTORY = 0xB20f000000000000000000000000000000000000;
    address public constant B20_POLICY_REGISTRY = 0x8453000000000000000000000000000000000002;

    struct Roles {
        address deployer;
        address guardian;
        address halter1;
        address halter2;
        address beater1;
        address beater2;
    }

    struct Deployed {
        TestnetB20Issuer b20Issuer;
        TestnetDShareFactory dshareFactory;
        address dshareToken;
    }

    error WrongChain(uint256 chainId);
    error ZeroRole(uint256 index);
    error SharedRole(uint256 a, uint256 b);
    error PinMismatch(string what);

    function run() external returns (Deployed memory d) {
        Roles memory r = Roles({
            deployer: VM.envAddress("POS_DEPLOYER"),
            guardian: VM.envAddress("POS_GUARDIAN"),
            halter1: VM.envOr("POS_HALTER_1", address(0)),
            halter2: VM.envOr("POS_HALTER_2", address(0)),
            beater1: VM.envOr("POS_BEATER_1", address(0)),
            beater2: VM.envOr("POS_BEATER_2", address(0))
        });
        d = deploy(r);
    }

    function deploy(Roles memory r) public returns (Deployed memory d) {
        if (block.chainid != BASE_SEPOLIA) revert WrongChain(block.chainid);
        checkRoles(r);

        VM.startBroadcast(r.deployer);
        d.b20Issuer = new TestnetB20Issuer(r.deployer);
        d.dshareFactory = new TestnetDShareFactory(r.deployer);
        // One test dShare, so the Dinari path (plain EVM, unlike the B20 precompile) can be forked and checked at once.
        d.dshareToken = d.dshareFactory.createDShare("PosGuard testnet dShare (TESTNET ONLY)", "TESTDS");
        VM.stopBroadcast();

        verifyStandIns(d, r);
    }

    /// The pins PosGuard is built with on Base Sepolia: the real B20 and policy registry precompiles, the stand-ins in
    /// place of Coinbase's and Dinari's factories, no Robinhood.
    function pinsFor(Deployed memory d) public view returns (PosGuard.Pins memory) {
        return PosGuard.Pins({
            rhFactory: address(0),
            rhBeacon: address(0),
            b20Factory: B20_FACTORY,
            b20PolicyRegistry: B20_POLICY_REGISTRY,
            cbFactory: address(d.b20Issuer),
            dshareFactory: address(d.dshareFactory),
            dshareBeacon: address(d.dshareFactory.beacon())
        });
    }

    /// The deployer and guardian are required; a hot key may be left for later (zero). Every account given is distinct:
    /// no hot key in two roles, the guardian and the deployer in none.
    function checkRoles(Roles memory r) public pure {
        address[6] memory a = [r.deployer, r.guardian, r.halter1, r.halter2, r.beater1, r.beater2];
        if (a[0] == address(0)) revert ZeroRole(0);
        if (a[1] == address(0)) revert ZeroRole(1);
        for (uint256 i; i < 6; ++i) {
            if (a[i] == address(0)) continue;
            for (uint256 j = i + 1; j < 6; ++j) {
                if (a[i] == a[j]) revert SharedRole(i, j);
            }
        }
    }

    function verifyStandIns(Deployed memory d, Roles memory r) public view {
        if (d.b20Issuer.owner() != r.deployer || d.dshareFactory.owner() != r.deployer) revert PinMismatch("issuer owner");
        if (d.dshareFactory.beacon().owner() != r.deployer) revert PinMismatch("beacon owner");
        if (!d.dshareFactory.isTokenDShare(d.dshareToken)) revert PinMismatch("test dShare");
    }

    /// What was deployed is what was meant: read back from the contracts themselves.
    function verifyGuard(PosGuard g, Deployed memory d, Roles memory r) public view {
        if (g.guardian() != r.guardian) revert PinMismatch("guardian");
        (address rhCode,,) = g.codeWatch(g.ISSUER_ROBINHOOD());
        if (rhCode != address(0)) revert PinMismatch("accepted implementation (no Robinhood here)");
        (address dsCode,,) = g.codeWatch(g.ISSUER_DINARI());
        if (dsCode != d.dshareFactory.beacon().implementation()) revert PinMismatch("accepted dShare code");
        if (g.RH_FACTORY() != address(0) || g.RH_BEACON() != address(0)) revert PinMismatch("robinhood");
        if (g.B20_FACTORY() != B20_FACTORY) revert PinMismatch("b20 factory");
        if (g.B20_POLICY_REGISTRY() != B20_POLICY_REGISTRY) revert PinMismatch("b20 policy registry");
        if (g.CB_FACTORY() != address(d.b20Issuer)) revert PinMismatch("coinbase stand-in");
        if (g.DSHARE_FACTORY() != address(d.dshareFactory)) revert PinMismatch("dinari stand-in");
        if (g.DSHARE_BEACON() != address(d.dshareFactory.beacon())) revert PinMismatch("dinari beacon stand-in");
        verifyStandIns(d, r);
        (bool listed, uint8 issuer) = g.isIssuerToken(d.dshareToken);
        if (!listed || issuer != g.ISSUER_DINARI()) revert PinMismatch("test dShare not listed through the stand-in");
        // No account holds a role at birth: roles come only through the guardian's proposal and the delay.
        address[6] memory hot = [r.deployer, r.guardian, r.halter1, r.halter2, r.beater1, r.beater2];
        for (uint256 i; i < 6; ++i) {
            if (g.hasRole(g.HALTER(), hot[i]) || g.hasRole(g.BEATER(), hot[i])) revert PinMismatch("roles at birth");
        }
    }
}

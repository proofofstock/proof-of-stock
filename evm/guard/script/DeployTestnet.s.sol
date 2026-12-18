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

/// PosGuard on Base Sepolia, TESTNET ONLY. Run through scripts/deploy-testnet.mjs, which checks the chain first, passes
/// the deployer's keystore to forge (forge asks for its password; this script never sees a key) and writes
/// deployments/base-sepolia.json from forge's broadcast record.
///
/// Inputs (addresses only, never keys):
///   POS_DEPLOYER   sends the deploy transactions and owns the testnet issuer stand-ins. Holds no PosGuard role.
///   POS_GUARDIAN   the guardian, set in the constructor. Proposes and revokes roles; writes no status.
///   POS_HALTER_1, POS_HALTER_2, POS_BEATER   (optional: unset = not chosen yet)
///                  the hot keys the guardian will propose after the deploy (a role takes GRANT_DELAY = 48 h). No role
///                  is granted here. Those given are checked, so a key in two roles stops the launch before it spends gas.
///
/// Pins on Base Sepolia: the real B20 factory precompile and policy registry precompile; Coinbase's factory and Dinari's
/// factory do not exist on this chain, so TestnetB20Issuer and TestnetDShareFactory stand in for them. No Robinhood pins.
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
        address beater;
    }

    struct Deployed {
        PosGuard guard;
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
            beater: VM.envOr("POS_BEATER", address(0))
        });
        d = deploy(r);
    }

    function deploy(Roles memory r) public returns (Deployed memory d) {
        if (block.chainid != BASE_SEPOLIA) revert WrongChain(block.chainid);
        checkRoles(r);

        VM.startBroadcast(r.deployer);
        d.b20Issuer = new TestnetB20Issuer(r.deployer);
        d.dshareFactory = new TestnetDShareFactory(r.deployer);
        d.guard = new PosGuard(
            PosGuard.Pins({
                rhFactory: address(0),
                rhBeacon: address(0),
                b20Factory: B20_FACTORY,
                b20PolicyRegistry: B20_POLICY_REGISTRY,
                cbFactory: address(d.b20Issuer),
                dshareFactory: address(d.dshareFactory)
            }),
            r.guardian
        );
        // One test dShare, so the Dinari path (plain EVM, unlike the B20 precompile) can be forked and checked at once.
        d.dshareToken = d.dshareFactory.createDShare("PosGuard testnet dShare (TESTNET ONLY)", "TESTDS");
        VM.stopBroadcast();

        verify(d, r);
    }

    /// The deployer and guardian are required; a hot key may be left for later (zero). Every account given is distinct:
    /// no hot key in two roles, the guardian and the deployer in none.
    function checkRoles(Roles memory r) public pure {
        address[5] memory a = [r.deployer, r.guardian, r.halter1, r.halter2, r.beater];
        if (a[0] == address(0)) revert ZeroRole(0);
        if (a[1] == address(0)) revert ZeroRole(1);
        for (uint256 i; i < 5; ++i) {
            if (a[i] == address(0)) continue;
            for (uint256 j = i + 1; j < 5; ++j) {
                if (a[i] == a[j]) revert SharedRole(i, j);
            }
        }
    }

    /// What was deployed is what was meant: read back from the contracts themselves.
    function verify(Deployed memory d, Roles memory r) public view {
        PosGuard g = d.guard;
        if (g.guardian() != r.guardian) revert PinMismatch("guardian");
        if (g.RH_FACTORY() != address(0) || g.RH_BEACON() != address(0)) revert PinMismatch("robinhood");
        if (g.B20_FACTORY() != B20_FACTORY) revert PinMismatch("b20 factory");
        if (g.B20_POLICY_REGISTRY() != B20_POLICY_REGISTRY) revert PinMismatch("b20 policy registry");
        if (g.CB_FACTORY() != address(d.b20Issuer)) revert PinMismatch("coinbase stand-in");
        if (g.DSHARE_FACTORY() != address(d.dshareFactory)) revert PinMismatch("dinari stand-in");
        if (d.b20Issuer.owner() != r.deployer || d.dshareFactory.owner() != r.deployer) revert PinMismatch("issuer owner");
        if (!d.dshareFactory.isTokenDShare(d.dshareToken)) revert PinMismatch("test dShare");
        // No account holds a role at birth: roles come only through the guardian's proposal and the delay.
        address[3] memory hot = [r.halter1, r.halter2, r.beater];
        for (uint256 i; i < 3; ++i) {
            if (g.hasRole(g.HALTER(), hot[i]) || g.hasRole(g.BEATER(), hot[i])) revert PinMismatch("roles at birth");
        }
    }
}

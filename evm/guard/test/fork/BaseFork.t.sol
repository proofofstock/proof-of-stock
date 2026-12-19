// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "../utils/Base.sol";
import {PosGuard} from "../../src/PosGuard.sol";
import {IDShareFactory} from "../../src/IssuerInterfaces.sol";

contract DinariGasProbe {
    function measure(PosGuard g, address token) external view returns (uint256 first, uint256 second) {
        uint256 a = gasleft();
        g.check(token, 0);
        uint256 b = gasleft();
        g.check(token, 0);
        return (a - b, b - gasleft());
    }
}

/// Coinbase's token factory, as read on Base mainnet on 18.12.2026: an ERC-1967 proxy, OpenZeppelin AccessControl.
/// The selector's name and argument types come from the public signature database, and the trace on 18.12 decoded them.
struct CbTokenParams {
    bytes32 id;
    string name;
    string symbol;
    address a;
    address b;
    uint256 x;
    uint256 y;
    string s1;
    string s2;
}

interface ICoinbaseTokenFactory {
    function deployToken(CbTokenParams calldata p, bytes calldata extra) external returns (address);
    function hasRole(bytes32 role, address account) external view returns (bool);
    function getRoleAdmin(bytes32 role) external view returns (bytes32);
    function grantRole(bytes32 role, address account) external;
    function initialize(address a, address b, address c, address d, uint64 e) external;
    function upgradeToAndCall(address impl, bytes calldata data) external payable;
}

/// Read-only against Base mainnet state, run with POS_FORK=1 (optionally POS_FORK_RPC_BASE).
///
/// Only the Dinari path runs here. The Coinbase path reads the B20 precompiles (0xB20f..., 0x8453...0002), which live
/// in Base's node, not in EVM code, so a local fork cannot execute them: it is checked against a live node instead by
/// scripts/live-check.mjs (read-only eth_call), and on Base Sepolia once deployed there.
contract BaseForkTest is Base {
    address internal constant DSHARE_FACTORY = 0xBCE6410A175a1C9B1a25D38d7e1A900F8393BC4D;
    address internal constant B20_FACTORY = 0xB20f000000000000000000000000000000000000;
    /// The first dShare in the factory's own set (read 12.12).
    address internal constant DSHARE = 0x41F7A63713e76c0aB800Be03Bae9F17B8A356348;
    address internal constant GUARDIAN = address(0x6A);
    address internal constant BEATER_K = address(0xB1);

    /// Coinbase's factory (published at api.coinbase.com/v1/tokenized-stocks/chains), its implementation as read on
    /// 18.12, and the one externally owned account every creation log the nodes served was sent by (listing-chain-check).
    address internal constant CB_FACTORY = 0x4bA3E29E254F25E94E61C4c9d67b37027331534D;
    address internal constant CB_IMPL_1218 = 0xbBcb88b1E706624D7FB631b0b2557a173eF028Ca;
    address internal constant CB_DEPLOYER = 0xE090ecBee12d4b6aEe5E73FF60945F2545EF5C6f;
    bytes32 internal constant TOKEN_DEPLOYER_ROLE = keccak256("TOKEN_DEPLOYER_ROLE");
    bytes32 internal constant UPGRADER_ROLE = keccak256("UPGRADER_ROLE");
    bytes32 internal constant DEFAULT_ADMIN_ROLE = bytes32(0);
    /// The holders the factory's initialization granted (RoleGranted logs of its first block, 48459816), still holding
    /// on 18.12. Both are externally owned accounts, not multisigs.
    address internal constant CB_ADMIN = 0x38467bE00970af18076fd08F6b4Cf38Ba91572B1;
    address internal constant CB_UPGRADER = 0x7D4D28399AB14111D7A556ed65C2bEA333C6a106;
    /// Initializable.InvalidInitialization()
    bytes4 internal constant INVALID_INITIALIZATION = 0xf92ee8a9;
    bytes32 internal constant ERC1967_IMPL = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;
    /// AccessControlUnauthorizedAccount(address,bytes32)
    bytes4 internal constant UNAUTHORIZED = 0xe2517d3f;

    PosGuard internal guard;
    bool internal live;

    function setUp() public {
        live = vm.envOr("POS_FORK", false);
        if (!live) return;
        vm.createSelectFork(vm.envOr("POS_FORK_RPC_BASE", string("https://base-rpc.publicnode.com")));
        guard = new PosGuard(
            PosGuard.Pins(address(0), address(0), address(0), address(0), address(0), DSHARE_FACTORY), GUARDIAN
        );
        bytes32 beater = guard.BEATER();
        vm.prank(GUARDIAN);
        guard.proposeRole(beater, BEATER_K);
        vm.warp(block.timestamp + guard.GRANT_DELAY());
        guard.executeRole(beater, BEATER_K);
        vm.prank(BEATER_K);
        guard.beat();
    }

    modifier onlyLive() {
        if (!live) {
            vm.skip(true);
            return;
        }
        _;
    }

    function test_fork_dinariDShareIsListed_othersNot() public onlyLive {
        assertTrue(IDShareFactory(DSHARE_FACTORY).isTokenDShare(DSHARE), "dinari's own answer");
        (bool listed, uint8 issuer) = guard.isIssuerToken(DSHARE);
        assertTrue(listed && issuer == 3, "listed as Dinari");
        (, uint256 flags,,) = guard.check(DSHARE, 0);
        assertEq(flags & ~guard.PAUSED(), 0, "ok apart from an issuer pause");
        (listed,) = guard.isIssuerToken(address(0xDEAD));
        assertFalse(listed, "an arbitrary address");
        (listed,) = guard.isIssuerToken(DSHARE_FACTORY);
        assertFalse(listed, "the factory itself");
    }

    /// "Created by CB_FACTORY" means "vouched by Coinbase" only while Coinbase's factory refuses strangers. This holds
    /// for the implementation read on 18.12: deployToken checks TOKEN_DEPLOYER_ROLE before anything else, so the
    /// check reverts here although the B20 precompile it would call cannot run on a fork. The factory is upgradeable
    /// (UPGRADER_ROLE): a new implementation fails the first assertion, and the create path must be read again.
    /// POINT IN TIME: this pins the factory as read on the fork block, not as it will be. A role admin can grant
    /// TOKEN_DEPLOYER_ROLE to anyone without an upgrade; the holder assertions below catch that only when this runs.
    function test_fork_coinbaseFactoryCreatesOnlyForItsDeployerRole() public onlyLive {
        assertEq(
            address(uint160(uint256(vm.load(CB_FACTORY, ERC1967_IMPL)))),
            CB_IMPL_1218,
            "implementation changed since 18.12: read the create path again"
        );
        ICoinbaseTokenFactory f = ICoinbaseTokenFactory(CB_FACTORY);
        assertTrue(f.hasRole(TOKEN_DEPLOYER_ROLE, CB_DEPLOYER), "Coinbase's deployer holds the role");
        address stranger = address(0xBEEF);
        assertFalse(f.hasRole(TOKEN_DEPLOYER_ROLE, stranger), "a stranger does not");
        assertFalse(f.hasRole(UPGRADER_ROLE, stranger), "nor can upgrade");
        CbTokenParams memory p = CbTokenParams(bytes32(uint256(777)), "X", "X", stranger, stranger, 1, 1, "x", "x");
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(UNAUTHORIZED, stranger, TOKEN_DEPLOYER_ROLE));
        f.deployToken(p, "");
    }

    /// Who could change who creates: every role is administered by DEFAULT_ADMIN_ROLE, held by the account the
    /// initialization named; the upgrader likewise. A change of either holder fails here.
    function test_fork_coinbaseFactoryRoleAdminsAreTheKnownAccounts() public onlyLive {
        ICoinbaseTokenFactory f = ICoinbaseTokenFactory(CB_FACTORY);
        assertEq(f.getRoleAdmin(TOKEN_DEPLOYER_ROLE), DEFAULT_ADMIN_ROLE, "the deployer role is the default admin's");
        assertEq(f.getRoleAdmin(UPGRADER_ROLE), DEFAULT_ADMIN_ROLE, "the upgrader role is the default admin's");
        assertEq(f.getRoleAdmin(DEFAULT_ADMIN_ROLE), DEFAULT_ADMIN_ROLE, "the default admin administers itself");
        assertTrue(f.hasRole(DEFAULT_ADMIN_ROLE, CB_ADMIN), "the default admin named at initialization");
        assertTrue(f.hasRole(UPGRADER_ROLE, CB_UPGRADER), "the upgrader named at initialization");
        assertFalse(f.hasRole(DEFAULT_ADMIN_ROLE, CB_DEPLOYER), "the deployer is not an admin");
        assertFalse(f.hasRole(UPGRADER_ROLE, CB_DEPLOYER), "nor an upgrader");
    }

    /// The implementation's 19 selectors (read from its code on 18.12) are AccessControl's, UUPS's, a few getters,
    /// initialize and deployToken. deployToken is the only one that creates; every other one that writes refuses a
    /// stranger here, so none is a second create path or a way to take the roles.
    function test_fork_coinbaseFactoryOtherWritesRefuseAStranger() public onlyLive {
        ICoinbaseTokenFactory f = ICoinbaseTokenFactory(CB_FACTORY);
        address stranger = address(0xBEEF);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(UNAUTHORIZED, stranger, DEFAULT_ADMIN_ROLE));
        f.grantRole(TOKEN_DEPLOYER_ROLE, stranger);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(UNAUTHORIZED, stranger, UPGRADER_ROLE));
        f.upgradeToAndCall(stranger, "");
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(INVALID_INITIALIZATION));
        f.initialize(stranger, stranger, stranger, stranger, 0);
    }

    function test_fork_b20PrecompileIsNotEvmCode() public onlyLive {
        // Why the Coinbase path is not forked: the precompile has no code a local EVM can run.
        assertEq(B20_FACTORY.code.length, 0, "precompile");
    }

    function test_fork_gas() public onlyLive {
        (uint256 first, uint256 second) = new DinariGasProbe().measure(guard, DSHARE);
        emit log_named_uint("dinari check first call", first);
        emit log_named_uint("dinari check second call", second);
    }
}

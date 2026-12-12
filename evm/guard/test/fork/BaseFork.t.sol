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

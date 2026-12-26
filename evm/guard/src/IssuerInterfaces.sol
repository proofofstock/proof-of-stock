// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// The issuers' own contracts, as far as PosGuard reads them. Names follow what each contract answers on mainnet; where
// the source is unverified the selector is the evidence, and it is pinned by a test (test/Selectors.t.sol).

/// Robinhood Chain: the stock token factory (an ERC-1967 UUPS proxy at 0x4783c67b63de2b358ac5951a7d41f47a38f3c046).
interface IRHFactory {
    /// The token the factory created for an asset id (the UUID in the deploy event's topic1), or address(0).
    /// Selector 0x97bb3ce9. A stored map: unknown ids answer address(0).
    function tokenAddress(bytes32 id) external view returns (address);
}

/// Robinhood Chain: the beacon every stock token delegates through (0xe10b6f6b275de231345c20d14ab812db62151b00).
interface IRHBeacon {
    function implementation() external view returns (address);
    function paused() external view returns (bool);
    function isBlocked(address account) external view returns (bool);
}

/// A beacon as PosGuard watches it: Robinhood's (above) and Dinari's dShare beacon, an OpenZeppelin UpgradeableBeacon at
/// 0x6Aa1BDa7e764BC62589E64F371A4022B80B3c72a on Base (read 25.12: the DShareFactory's own dShareBeacon storage, and
/// the ERC-1967 beacon slot of every dShare in its set; its owner is an account without code).
interface IBeacon {
    function implementation() external view returns (address);
}

/// A Robinhood stock token (BeaconProxy) or a Dinari dShare: both answer paused().
interface IPausable {
    function paused() external view returns (bool);
}

/// Base: the B20 factory precompile (0xB20f000000000000000000000000000000000000).
interface IB20Factory {
    function isB20(address token) external view returns (bool);
    /// The address createB20 assigns for (variant, sender, salt). Variant 0 is ASSET.
    function getB20Address(uint8 variant, address sender, bytes32 salt) external view returns (address);
    /// True only once createB20 ran at this address. isB20 alone is an address-prefix check (true for any derived
    /// address, created or not: read on Base Sepolia, 18.12).
    function isB20Initialized(address token) external view returns (bool);
}

/// Base: a B20 token (code 0xEF; its logic is the node's precompile).
interface IB20Token {
    /// PausableFeature: TRANSFER 0, MINT 1, BURN 2, SEIZE 3.
    function isPaused(uint8 feature) external view returns (bool);
    function policyId(bytes32 scope) external view returns (uint64);
}

/// Base: the B20 policy registry precompile (0x8453000000000000000000000000000000000002).
interface IB20PolicyRegistry {
    function policyExists(uint64 policyId) external view returns (bool);
    function isAuthorized(uint64 policyId, address account) external view returns (bool);
}

/// Base: Dinari's DShareFactory (0xbce6410a175a1c9b1a25d38d7e1a900f8393bc4d).
interface IDShareFactory {
    function isTokenDShare(address token) external view returns (bool);
    /// The beacon every dShare the factory creates delegates through (read 25.12 on Base: 0x6Aa1...c72a, the pin).
    /// Not getWrappedDShareBeacon(): that is the wrapped dShares' beacon, which answers implementation() too.
    function getDShareBeacon() external view returns (address);
}

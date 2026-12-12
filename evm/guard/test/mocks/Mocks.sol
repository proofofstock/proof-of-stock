// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// Test stand-ins for the issuers' contracts, with the same read interfaces as mainnet (src/IssuerInterfaces.sol).
// `broken` makes a mock revert on every read, to prove an unreadable issuer is never ok.

contract MockRHFactory {
    mapping(bytes32 => address) internal map;
    bool public broken;

    function set(bytes32 id, address token) external {
        map[id] = token;
    }

    function setBroken(bool b) external {
        broken = b;
    }

    function tokenAddress(bytes32 id) external view returns (address) {
        require(!broken, "broken");
        return map[id];
    }
}

contract MockRHBeacon {
    address public impl;
    bool public isPaused;
    bool public broken;
    mapping(address => bool) public blocked;

    constructor(address impl_) {
        impl = impl_;
    }

    function upgradeTo(address i) external {
        impl = i;
    }

    function setPaused(bool p) external {
        isPaused = p;
    }

    function setBlocked(address a, bool b) external {
        blocked[a] = b;
    }

    function setBroken(bool b) external {
        broken = b;
    }

    function implementation() external view returns (address) {
        require(!broken, "broken");
        return impl;
    }

    function paused() external view returns (bool) {
        require(!broken, "broken");
        return isPaused;
    }

    function isBlocked(address a) external view returns (bool) {
        require(!broken, "broken");
        return blocked[a];
    }
}

/// A token whose paused() can be set or broken: a Robinhood BeaconProxy or a Dinari dShare.
contract MockPausableToken {
    bool public isPaused;
    bool public broken;

    function setPaused(bool p) external {
        isPaused = p;
    }

    function setBroken(bool b) external {
        broken = b;
    }

    function paused() external view returns (bool) {
        require(!broken, "broken");
        return isPaused;
    }
}

/// The B20 factory precompile: addresses derived from (variant, sender, salt); isB20 true for what was "created".
contract MockB20Factory {
    mapping(address => bool) public created;

    function derive(uint8 variant, address sender, bytes32 salt) public pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encode(variant, sender, salt)))));
    }

    function getB20Address(uint8 variant, address sender, bytes32 salt) external pure returns (address) {
        return derive(variant, sender, salt);
    }

    function isB20(address t) external view returns (bool) {
        return created[t];
    }

    /// What createB20 does for `sender`: marks the derived address as a B20. The caller etches the token code there.
    function markCreated(uint8 variant, address sender, bytes32 salt) external returns (address t) {
        t = derive(variant, sender, salt);
        created[t] = true;
    }

    function setB20(address t, bool b) external {
        created[t] = b;
    }
}

contract MockB20Token {
    mapping(uint8 => bool) public pausedFeature;
    mapping(bytes32 => uint64) public policy;
    bool public broken;

    function setPaused(uint8 f, bool p) external {
        pausedFeature[f] = p;
    }

    function setPolicy(bytes32 scope, uint64 id) external {
        policy[scope] = id;
    }

    function setBroken(bool b) external {
        broken = b;
    }

    function isPaused(uint8 f) external view returns (bool) {
        require(!broken, "broken");
        return pausedFeature[f];
    }

    function policyId(bytes32 scope) external view returns (uint64) {
        require(!broken, "broken");
        return policy[scope];
    }
}

contract MockPolicyRegistry {
    mapping(uint64 => bool) public exists;
    mapping(uint64 => mapping(address => bool)) public authorized;

    function set(uint64 id, bool e) external {
        exists[id] = e;
    }

    function setAuthorized(uint64 id, address a, bool b) external {
        authorized[id][a] = b;
    }

    function policyExists(uint64 id) external view returns (bool) {
        return exists[id];
    }

    function isAuthorized(uint64 id, address a) external view returns (bool) {
        return authorized[id][a];
    }
}

contract MockDShareFactory {
    mapping(address => bool) public dshare;

    function set(address t, bool b) external {
        dshare[t] = b;
    }

    function isTokenDShare(address t) external view returns (bool) {
        return dshare[t];
    }
}

/// A plain ERC-20 for the vault: the stock token as the vault sees it.
contract MockERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    bool public isPaused;

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
    }

    function setPaused(bool p) external {
        isPaused = p;
    }

    function paused() external view returns (bool) {
        return isPaused;
    }

    function approve(address s, uint256 v) external returns (bool) {
        allowance[msg.sender][s] = v;
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        balanceOf[msg.sender] -= v;
        balanceOf[to] += v;
        return true;
    }

    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        allowance[f][msg.sender] -= v;
        balanceOf[f] -= v;
        balanceOf[to] += v;
        return true;
    }
}

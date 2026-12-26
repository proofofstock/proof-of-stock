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

/// Dinari's dShare beacon: an UpgradeableBeacon (implementation() and an upgrade switch), nothing else.
contract MockDShareBeacon {
    address public impl;
    bool public broken;

    constructor(address impl_) {
        impl = impl_;
    }

    function upgradeTo(address i) external {
        impl = i;
    }

    function setBroken(bool b) external {
        broken = b;
    }

    function implementation() external view returns (address) {
        require(!broken, "broken");
        return impl;
    }
}

/// A token whose paused() can be set or broken: a Robinhood BeaconProxy or a Dinari dShare.
contract MockPausableToken {
    uint8 public constant decimals = 18;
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
    /// Nonzero: getB20Address answers another derivation than the one the tokens were created at.
    uint256 public deriveBump;
    bool public deriveBroken;

    function derive(uint8 variant, address sender, bytes32 salt) public pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encode(variant, sender, salt)))));
    }

    function getB20Address(uint8 variant, address sender, bytes32 salt) external view returns (address) {
        require(!deriveBroken, "broken");
        return address(uint160(derive(variant, sender, salt)) + uint160(deriveBump));
    }

    function setDerive(uint256 bump, bool broken) external {
        (deriveBump, deriveBroken) = (bump, broken);
    }

    /// As on the real precompile, a prefix check: true for any address in the B20 range, created or not (here every
    /// address stands in that range). The guard must not take it as proof of creation (audit 18.12, NIT 13).
    function isB20(address) external pure returns (bool) {
        return true;
    }

    /// The real precompile: isB20 is an address-prefix check, isB20Initialized is true only once createB20 ran.
    mapping(address => bool) public initialized;

    function isB20Initialized(address t) external view returns (bool) {
        return initialized[t];
    }

    function setInitialized(address t, bool b) external {
        initialized[t] = b;
    }

    /// What createB20 does for `sender`: marks the derived address as a B20. The caller etches the token code there.
    function markCreated(uint8 variant, address sender, bytes32 salt) external returns (address t) {
        t = derive(variant, sender, salt);
        created[t] = true;
        initialized[t] = true;
    }

    /// Created (and so initialized) or not. A derived address nobody created has neither.
    function setB20(address t, bool b) external {
        created[t] = b;
        initialized[t] = b;
    }
}

contract MockB20Token {
    uint8 public constant decimals = 18;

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
    bool public broken;
    address public dshareBeacon;
    bool public beaconBroken;

    function setBroken(bool b) external {
        broken = b;
    }

    function setDShareBeacon(address b) external {
        dshareBeacon = b;
    }

    function setBeaconBroken(bool b) external {
        beaconBroken = b;
    }

    function getDShareBeacon() external view returns (address) {
        require(!beaconBroken, "broken");
        return dshareBeacon;
    }

    function set(address t, bool b) external {
        dshare[t] = b;
    }

    function isTokenDShare(address t) external view returns (bool) {
        require(!broken, "broken");
        return dshare[t];
    }
}

/// A plain ERC-20 for the vault: the stock token as the vault sees it.
contract MockERC20 {
    uint8 public decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    bool public isPaused;

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
    }

    function setPaused(bool p) external {
        isPaused = p;
    }

    function setDecimals(uint8 d) external {
        decimals = d;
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

/// An issuer read that burns every unit of gas it is given.
contract GasBurner {
    fallback() external {
        while (true) {}
    }
}

/// An issuer read that answers with a huge returndata (1 MiB of zeros): the caller pays to copy it.
contract ReturnBomb {
    fallback() external {
        assembly {
            return(0, 0x100000)
        }
    }
}

/// An ERC-20 that answers paused() and credits less than it is asked to move (a fee on transfer).
contract MockShortToken {
    uint8 public constant decimals = 18;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
    }

    function paused() external pure returns (bool) {
        return false;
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
        balanceOf[to] += v - 1;
        return true;
    }
}

/// An ERC-20 that calls back into `hookTarget` from transferFrom while armed.
contract MockReentrantToken {
    uint8 public constant decimals = 18;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    address public hookTarget;
    bytes public hookData;

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
    }

    function arm(address target, bytes calldata data) external {
        (hookTarget, hookData) = (target, data);
    }

    function paused() external pure returns (bool) {
        return false;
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
        if (allowance[f][msg.sender] != type(uint256).max) allowance[f][msg.sender] -= v;
        balanceOf[f] -= v;
        balanceOf[to] += v;
        address t = hookTarget;
        if (t != address(0)) {
            hookTarget = address(0);
            (bool ok, bytes memory ret) = t.call(hookData);
            if (!ok) {
                assembly {
                    revert(add(ret, 32), mload(ret))
                }
            }
        }
        return true;
    }
}

/// An issuer read that answers two words where one is due (a "false" followed by junk).
contract LongReply {
    fallback() external {
        assembly {
            mstore(0, 0)
            mstore(32, 1)
            return(0, 64)
        }
    }
}

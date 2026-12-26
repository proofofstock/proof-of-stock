// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// TESTNET ONLY. Stand-ins for issuer contracts that do not exist on Base Sepolia, so PosGuard's Base paths can run there.
//
// Coinbase's token factory and Dinari's DShareFactory are mainnet contracts; neither is on Base Sepolia. The B20 factory
// precompile is (since Base's Beryl upgrade), so the Coinbase path runs against the real precompile with this file's
// TestnetB20Issuer pinned where Coinbase's factory is pinned on mainnet: a B20 token passes only if the precompile says
// it is a B20 and derives its address from this contract's address and the salt, exactly as on mainnet.
//
// A stand-in has one owner, the account that deployed it, playing the issuer. Only it can create or pause a token, as
// only Coinbase or Dinari can on mainnet. Nothing here is a real stock, a real issuer or worth anything, and no mainnet
// deployment of PosGuard pins any of these contracts (script/DeployTestnet.s.sol refuses any chain but Base Sepolia).

/// The B20 factory precompile's creation call (docs.base.org, specifications/b20, IB20Factory.createB20).
interface IB20Create {
    function createB20(uint8 variant, bytes32 salt, bytes calldata params, bytes[] calldata initCalls)
        external
        payable
        returns (address token);
}

/// Stands in for Coinbase's token factory: the "sender" a B20 address is derived from.
contract TestnetB20Issuer {
    address public constant B20_FACTORY = 0xB20f000000000000000000000000000000000000;
    uint8 internal constant ASSET = 0;
    /// B20AssetCreateParams version.
    uint8 internal constant PARAMS_VERSION = 1;

    struct AssetParams {
        uint8 version;
        string name;
        string symbol;
        address initialAdmin;
        uint8 decimals;
    }

    string public constant NOTICE = "TESTNET ONLY: a stand-in for an issuer's token factory. Not a real issuer.";
    address public immutable owner;

    event TestTokenCreated(address indexed token, bytes32 salt, string symbol);

    error NotOwner();

    constructor(address owner_) {
        owner = owner_;
    }

    /// Creates a B20 asset token at the address the precompile derives from (ASSET, this, salt). The owner becomes the
    /// token's admin, so it can grant itself the pause role for a pause drill, as an issuer could.
    function create(bytes32 salt, string calldata name, string calldata symbol) external returns (address token) {
        if (msg.sender != owner) revert NotOwner();
        bytes memory params = abi.encode(AssetParams(PARAMS_VERSION, name, symbol, owner, 18));
        token = IB20Create(B20_FACTORY).createB20(ASSET, salt, params, new bytes[](0));
        emit TestTokenCreated(token, salt, symbol);
    }
}

/// Stands in for Dinari's DShareFactory: isTokenDShare is true only for tokens it created. It creates the stand-in for
/// Dinari's dShare beacon at its own deployment (the factory's first CREATE), pinned in PosGuard as DSHARE_BEACON.
contract TestnetDShareFactory {
    string public constant NOTICE = "TESTNET ONLY: a stand-in for an issuer's token factory. Not a real issuer.";
    address public immutable owner;
    /// Storage slot 0, not immutable: the deploy's dry run places this contract's runtime code and sets the slot.
    TestnetDShareBeacon public beacon;
    mapping(address => bool) public isTokenDShare;

    event TestTokenCreated(address indexed token, string symbol);

    error NotOwner();

    constructor(address owner_) {
        owner = owner_;
        beacon = new TestnetDShareBeacon(owner_, address(this));
    }

    /// The beacon PosGuard pins as DSHARE_BEACON, named the way Dinari's factory names its own.
    function getDShareBeacon() external view returns (address) {
        return address(beacon);
    }

    function createDShare(string calldata name, string calldata symbol) external returns (address token) {
        if (msg.sender != owner) revert NotOwner();
        token = address(new TestnetDShare(owner, name, symbol));
        isTokenDShare[token] = true;
        emit TestTokenCreated(token, symbol);
    }
}

/// Stands in for Dinari's dShare beacon (an UpgradeableBeacon whose owner can point every dShare at new code). Here the
/// test dShares are plain contracts and do not delegate through it: it exists so that PosGuard's Dinari code watch runs
/// on this chain. Its first implementation is the factory (any address with code); when the owner points it elsewhere,
/// every test dShare reads CODE_CHANGED until PosGuard accepts the new code CODE_COOLDOWN later.
contract TestnetDShareBeacon {
    string public constant NOTICE = "TESTNET ONLY: a stand-in for an issuer's token beacon. Not a real issuer.";
    address public immutable owner;
    address public implementation;

    event Upgraded(address indexed implementation);

    error NotOwner();

    constructor(address owner_, address implementation_) {
        owner = owner_;
        implementation = implementation_;
        emit Upgraded(implementation_);
    }

    function upgradeTo(address implementation_) external {
        if (msg.sender != owner) revert NotOwner();
        implementation = implementation_;
        emit Upgraded(implementation_);
    }
}

/// A minimal pausable ERC-20 the testnet dShare factory creates. The owner (the stand-in issuer) mints and pauses.
contract TestnetDShare {
    string public constant NOTICE = "TESTNET ONLY: worthless test token, not a stock.";
    address public immutable owner;
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public totalSupply;
    bool public paused;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event PausedSet(bool paused);

    error NotOwner();
    error IsPaused();

    constructor(address owner_, string memory name_, string memory symbol_) {
        owner = owner_;
        name = name_;
        symbol = symbol_;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    function setPaused(bool p) external onlyOwner {
        paused = p;
        emit PausedSet(p);
    }

    function mint(address to, uint256 value) external onlyOwner {
        totalSupply += value;
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) allowance[from][msg.sender] = a - value;
        _move(from, to, value);
        return true;
    }

    function _move(address from, address to, uint256 value) private {
        if (paused) revert IsPaused();
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}

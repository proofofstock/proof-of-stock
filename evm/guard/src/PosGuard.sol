// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPosGuard} from "./IPosGuard.sol";
import {IRHFactory, IRHBeacon, IPausable, IB20Factory, IB20Token, IB20PolicyRegistry, IDShareFactory} from "./IssuerInterfaces.sol";

/// @title PosGuard
/// @notice An immutable registry a contract reads before letting anyone acquire a tokenized stock.
///
/// IDENTITY. Read live from the issuer's own contract, pinned by address at deployment; there is no setter.
///   Robinhood Chain  RH_FACTORY.tokenAddress(id) == token, the id anchored once by anyone (checked on chain).
///   Base, Coinbase   B20_FACTORY.isB20(token) and B20_FACTORY.getB20Address(ASSET, CB_FACTORY, salt) == token,
///                    the salt anchored once by anyone (checked on chain). Only CB_FACTORY can create at its own
///                    derived addresses, so this proves Coinbase's factory created the token.
///   Base, Dinari     DSHARE_FACTORY.isTokenDShare(token), live, no anchor.
///   Anything else is NOT_LISTED. A copycat factory, a proxy on the issuer's beacon, an event with the same
///   signature: none of them is the pinned factory's answer.
///
/// RESTRICT-ONLY KEYS. HALTER keys write leases that only extend, at most MAX_LEASE ahead, and only time lifts them.
///   The BEATER key moves one global lastBeat to block.timestamp. No call of ours makes a token ok except a beat
///   clearing STALE. The GUARDIAN (a cold Safe) grants roles after GRANT_DELAY and revokes at once; it writes nothing.
///
/// IMMUTABLE. No proxy, no owner, no selfdestruct. A new version is a new address.
contract PosGuard is IPosGuard {
    // ---------------------------------------------------------------- constants
    uint8 public constant ISSUER_ROBINHOOD = 1;
    uint8 public constant ISSUER_COINBASE = 2;
    uint8 public constant ISSUER_DINARI = 3;

    uint256 public constant NOT_LISTED = 1;
    uint256 public constant STALE = 2;
    uint256 public constant HALTED = 4;
    uint256 public constant PAUSED = 8;
    uint256 public constant CODE_CHANGED = 16;
    uint256 public constant ZERO_ADDRESS = 32;
    /// With NOT_LISTED: an issuer read that could have proven the token failed (reverted, no code, a reply that is not
    /// one word). Unknown, not a definite "not the issuer's". NOT_LISTED alone means every issuer read answered.
    uint256 public constant IDENTITY_UNREADABLE = 64;

    uint32 public constant MAX_LEASE = 6 hours;
    uint32 public constant MAX_STALENESS = 30 minutes;
    uint64 public constant GRANT_DELAY = 48 hours;
    uint64 public constant CODE_COOLDOWN = 24 hours;

    bytes32 public constant HALTER = keccak256("HALTER");
    bytes32 public constant BEATER = keccak256("BEATER");

    /// B20 PausableFeature values read for PAUSED.
    uint8 internal constant B20_TRANSFER = 0;
    uint8 internal constant B20_MINT = 1;
    /// Gas one issuer read may spend, and its reply must be exactly one word: a read that burns gas or answers a huge
    /// reply costs the caller this much at most and reads as failed (never ok).
    uint256 internal constant READ_GAS = 100_000;
    /// keccak256("TRANSFER_RECEIVER_POLICY"), the B20 scope checked against a transfer's `to`.
    bytes32 internal constant B20_RECEIVER_SCOPE = 0x8a4b3fa2d8b921852bc0089c6ef0958aa6961897be36fd731330fe2cd23f8363;

    // ---------------------------------------------------------------- pins (immutable, zero = not on this chain)
    address public immutable RH_FACTORY;
    address public immutable RH_BEACON;
    address public immutable B20_FACTORY;
    address public immutable B20_POLICY_REGISTRY;
    address public immutable CB_FACTORY;
    address public immutable DSHARE_FACTORY;

    struct Pins {
        address rhFactory;
        address rhBeacon;
        address b20Factory;
        address b20PolicyRegistry;
        address cbFactory;
        address dshareFactory;
    }

    // ---------------------------------------------------------------- state
    struct Lease {
        uint64 until;
        uint16 reason;
    }

    /// One slot: the beat and the global lease.
    struct Global {
        uint64 lastBeat;
        uint64 allUntil;
        uint16 allReason;
    }

    Global public global;
    mapping(address => Lease) public tokenLease;
    mapping(uint8 => Lease) public issuerLease;

    /// Anchors: which issuer path a token was proven on, and its key (Robinhood id or Coinbase salt).
    mapping(address => uint8) public anchoredIssuer;
    mapping(address => bytes32) public anchorKey;

    /// Robinhood code watch.
    address public acceptedImpl;
    address public pendingImpl;
    uint64 public pendingSince;

    /// Roles.
    address public guardian;
    address public pendingGuardian;
    uint64 public pendingGuardianEta;
    /// Bumped when a new guardian takes the seat: a role proposal made under an earlier guardian cannot be executed.
    uint64 public guardianEpoch;
    mapping(bytes32 => mapping(address => bool)) public hasRole;
    mapping(bytes32 => mapping(address => uint64)) public roleEta;
    mapping(bytes32 => mapping(address => uint64)) public roleEpoch;

    // ---------------------------------------------------------------- construction
    constructor(Pins memory pins, address guardian_) {
        if (guardian_ == address(0)) revert BadAccount(guardian_);
        // Robinhood: factory and beacon together, both with code.
        if ((pins.rhFactory == address(0)) != (pins.rhBeacon == address(0))) revert BadPins();
        // Coinbase: the B20 factory (a precompile: no EVM code) and Coinbase's factory together.
        if ((pins.b20Factory == address(0)) != (pins.cbFactory == address(0))) revert BadPins();
        if (pins.b20PolicyRegistry != address(0) && pins.b20Factory == address(0)) revert BadPins();
        if (pins.rhFactory != address(0)) {
            if (pins.rhFactory.code.length == 0 || pins.rhBeacon.code.length == 0) revert BadPins();
        }
        if (pins.cbFactory != address(0) && pins.cbFactory.code.length == 0) revert BadPins();
        if (pins.dshareFactory != address(0) && pins.dshareFactory.code.length == 0) revert BadPins();
        if (pins.rhFactory == address(0) && pins.cbFactory == address(0) && pins.dshareFactory == address(0)) {
            revert BadPins();
        }

        RH_FACTORY = pins.rhFactory;
        RH_BEACON = pins.rhBeacon;
        B20_FACTORY = pins.b20Factory;
        B20_POLICY_REGISTRY = pins.b20PolicyRegistry;
        CB_FACTORY = pins.cbFactory;
        DSHARE_FACTORY = pins.dshareFactory;
        guardian = guardian_;

        if (pins.rhBeacon != address(0)) {
            (bool ok, address impl) = _readAddress(pins.rhBeacon, abi.encodeCall(IRHBeacon.implementation, ()));
            if (!ok || impl == address(0)) revert BadPins();
            acceptedImpl = impl;
            emit CodeAccepted(impl);
        }
        emit GuardianChanged(address(0), guardian_);
    }

    // ================================================================ identity
    /// @notice Anchor a Robinhood stock token by its asset id. Anyone may call; the token is read from the factory.
    function anchorRobinhood(bytes32 id) external returns (address token) {
        if (RH_FACTORY == address(0)) revert NotOnThisChain();
        if (id == bytes32(0)) revert UnknownAnchor(id);
        bool ok;
        (ok, token) = _readAddress(RH_FACTORY, abi.encodeCall(IRHFactory.tokenAddress, (id)));
        if (!ok || token == address(0)) revert UnknownAnchor(id);
        // A first anchor, or one whose stored proof no longer holds: a valid anchor is never displaced.
        (bool holds,) = _anchorHolds(token);
        if (!holds) {
            anchoredIssuer[token] = ISSUER_ROBINHOOD;
            anchorKey[token] = id;
            emit Anchored(ISSUER_ROBINHOOD, token, id);
        }
    }

    /// @notice Anchor a Coinbase B20 stock token by its creation salt. Anyone may call; both facts are read on chain.
    function anchorCoinbase(address token, bytes32 salt) external {
        if (CB_FACTORY == address(0)) revert NotOnThisChain();
        (bool proves,) = _coinbaseProves(token, salt);
        if (!proves) revert NotFromIssuerFactory(token);
        (bool holds,) = _anchorHolds(token);
        if (!holds) {
            anchoredIssuer[token] = ISSUER_COINBASE;
            anchorKey[token] = salt;
            emit Anchored(ISSUER_COINBASE, token, salt);
        }
    }

    function isIssuerToken(address token) public view returns (bool listed, uint8 issuer) {
        (listed, issuer,) = _identity(token);
    }

    /// `unreadable`: not listed, and a read that could have proven it failed (so it is unknown, not a definite no).
    function _identity(address token) private view returns (bool listed, uint8 issuer, bool unreadable) {
        if (token == address(0)) return (false, 0, false);
        uint8 a = anchoredIssuer[token];
        if (a != 0) {
            (bool holds, bool failed) = _anchorHolds(token);
            if (holds) return (true, a, false);
            unreadable = failed;
        }
        // An anchor that no longer proves the token does not hide a live Dinari answer.
        if (DSHARE_FACTORY != address(0)) {
            (bool ok, bool yes) = _readBool(DSHARE_FACTORY, abi.encodeCall(IDShareFactory.isTokenDShare, (token)));
            if (ok && yes) return (true, ISSUER_DINARI, false);
            if (!ok) unreadable = true;
        }
    }

    /// The stored anchor proves the token right now, by the same reads anchoring made. `failed`: a read failed.
    function _anchorHolds(address token) private view returns (bool holds, bool failed) {
        uint8 a = anchoredIssuer[token];
        if (a == ISSUER_ROBINHOOD) {
            (bool ok, address t) =
                _readAddress(RH_FACTORY, abi.encodeCall(IRHFactory.tokenAddress, (anchorKey[token])));
            return (ok && t == token, !ok);
        }
        if (a == ISSUER_COINBASE) return _coinbaseProves(token, anchorKey[token]);
    }

    /// A B20 now, at the address Coinbase's factory derives for this salt. `failed`: a read failed.
    function _coinbaseProves(address token, bytes32 salt) private view returns (bool proves, bool failed) {
        if (B20_FACTORY == address(0)) return (false, false);
        (bool ok1, bool isB20) = _readBool(B20_FACTORY, abi.encodeCall(IB20Factory.isB20, (token)));
        if (!ok1) return (false, true);
        if (!isB20) return (false, false);
        (bool ok2, address derived) =
            _readAddress(B20_FACTORY, abi.encodeCall(IB20Factory.getB20Address, (uint8(0), CB_FACTORY, salt)));
        return (ok2 && derived == token, !ok2);
    }

    // ================================================================ the read
    function check(address token, uint32 maxAge)
        public
        view
        returns (bool ok, uint256 flags, uint16 haltReason, uint64 haltedUntil)
    {
        if (token == address(0)) return (false, ZERO_ADDRESS | NOT_LISTED, 0, 0);
        (bool listed, uint8 issuer, bool unreadable) = _identity(token);
        if (!listed) return (false, NOT_LISTED | (unreadable ? IDENTITY_UNREADABLE : 0), 0, 0);

        if (_paused(token, issuer)) flags |= PAUSED;
        if (issuer == ISSUER_ROBINHOOD && _codeChanged()) flags |= CODE_CHANGED;

        Global memory g = global;
        uint256 limit = maxAge > MAX_STALENESS ? MAX_STALENESS : maxAge;
        if (g.lastBeat == 0 || block.timestamp > uint256(g.lastBeat) + limit) flags |= STALE;

        Lease memory t = tokenLease[token];
        Lease memory i = issuerLease[issuer];
        haltedUntil = t.until;
        haltReason = t.reason;
        if (i.until > haltedUntil) (haltedUntil, haltReason) = (i.until, i.reason);
        if (g.allUntil > haltedUntil) (haltedUntil, haltReason) = (g.allUntil, g.allReason);
        if (haltedUntil > block.timestamp) flags |= HALTED;
        else (haltedUntil, haltReason) = (0, 0);

        ok = flags == 0;
    }

    function isSafe(address token) external view returns (bool ok, uint256 flags) {
        (ok, flags,,) = check(token, MAX_STALENESS);
    }

    function requireAcquirable(address token) external view {
        (bool ok, uint256 flags, uint16 reason, uint64 until) = check(token, MAX_STALENESS);
        if (!ok) revert NotAcquirable(token, flags, reason, until);
    }

    /// @notice The issuer's own rule for one recipient: Robinhood's blocklist, a B20 receiver policy. A fact about a
    ///         buyer, not part of check(). known=false when it cannot be read or the issuer has no such rule here.
    function recipientAllowed(address token, address account) external view returns (bool known, bool allowed) {
        (bool listed, uint8 issuer) = isIssuerToken(token);
        if (!listed) return (false, false);
        if (issuer == ISSUER_ROBINHOOD) {
            (bool ok, bool blocked) = _readBool(RH_BEACON, abi.encodeCall(IRHBeacon.isBlocked, (account)));
            return ok ? (true, !blocked) : (false, false);
        }
        if (issuer == ISSUER_COINBASE && B20_POLICY_REGISTRY != address(0)) {
            (bool ok, uint256 pid) = _readWord(token, abi.encodeCall(IB20Token.policyId, (B20_RECEIVER_SCOPE)));
            if (!ok || pid > type(uint64).max) return (false, false);
            if (pid == 0) return (true, true); // policy 0: always allow
            (bool ok2, bool exists) =
                _readBool(B20_POLICY_REGISTRY, abi.encodeCall(IB20PolicyRegistry.policyExists, (uint64(pid))));
            if (!ok2 || !exists) return (false, false);
            (bool ok3, bool yes) = _readBool(
                B20_POLICY_REGISTRY, abi.encodeCall(IB20PolicyRegistry.isAuthorized, (uint64(pid), account))
            );
            return ok3 ? (true, yes) : (false, false);
        }
        return (false, false);
    }

    // ================================================================ restrict-only writes
    function halt(address[] calldata tokens, uint16 reason, uint32 duration) external {
        _onlyRole(HALTER);
        for (uint256 k; k < tokens.length; ++k) {
            Lease storage l = tokenLease[tokens[k]];
            _extend(l, reason, duration);
            emit TokenHalted(tokens[k], l.reason, l.until, msg.sender);
        }
    }

    function haltIssuer(uint8 issuer, uint16 reason, uint32 duration) external {
        _onlyRole(HALTER);
        if (issuer < ISSUER_ROBINHOOD || issuer > ISSUER_DINARI) revert BadIssuer(issuer);
        Lease storage l = issuerLease[issuer];
        _extend(l, reason, duration);
        emit IssuerHalted(issuer, l.reason, l.until, msg.sender);
    }

    function haltAll(uint16 reason, uint32 duration) external {
        _onlyRole(HALTER);
        uint64 u = _leaseEnd(reason, duration);
        Global storage g = global;
        if (u > g.allUntil) (g.allUntil, g.allReason) = (u, reason);
        emit AllHalted(g.allReason, g.allUntil, msg.sender);
    }

    function beat() external {
        _onlyRole(BEATER);
        uint64 nowTs = uint64(block.timestamp);
        global.lastBeat = nowTs;
        emit Beat(nowTs, msg.sender);
    }

    function _leaseEnd(uint16 reason, uint32 duration) private view returns (uint64) {
        if (reason == 0) revert ZeroReason();
        if (duration == 0 || duration > MAX_LEASE) revert BadDuration(duration);
        return uint64(block.timestamp) + duration;
    }

    /// Extends, never shortens; the reason follows the later end. Events name the lease in force afterwards.
    function _extend(Lease storage l, uint16 reason, uint32 duration) private {
        uint64 u = _leaseEnd(reason, duration);
        if (u > l.until) (l.until, l.reason) = (u, reason);
    }

    // ================================================================ Robinhood code watch
    /// @notice Anyone may call. A new implementation behind Robinhood's beacon is seen, then accepted no sooner than
    ///         CODE_COOLDOWN later; until then every Robinhood token reads CODE_CHANGED.
    function noteImplementation() external {
        if (RH_BEACON == address(0)) revert NotOnThisChain();
        (bool ok, address live) = _readAddress(RH_BEACON, abi.encodeCall(IRHBeacon.implementation, ()));
        if (!ok || live == address(0)) return;
        if (live == acceptedImpl) {
            if (pendingImpl != address(0)) (pendingImpl, pendingSince) = (address(0), 0);
            return;
        }
        if (live != pendingImpl) {
            (pendingImpl, pendingSince) = (live, uint64(block.timestamp));
            emit CodeChangeSeen(live, uint64(block.timestamp));
            return;
        }
        if (block.timestamp >= uint256(pendingSince) + CODE_COOLDOWN) {
            (acceptedImpl, pendingImpl, pendingSince) = (live, address(0), 0);
            emit CodeAccepted(live);
        }
    }

    // ================================================================ roles
    modifier onlyGuardian() {
        if (msg.sender != guardian) revert NotGuardian();
        _;
    }

    function _onlyRole(bytes32 role) private view {
        if (!hasRole[role][msg.sender]) revert MissingRole(role);
    }

    function _checkGrantable(bytes32 role, address account) private view {
        if (role != HALTER && role != BEATER) revert BadRole(role);
        if (account == address(0) || account == guardian || account == pendingGuardian || account == address(this)) {
            revert BadAccount(account);
        }
        // No hot key holds both roles.
        bytes32 other = role == HALTER ? BEATER : HALTER;
        if (hasRole[other][account] || roleEta[other][account] != 0) revert RoleConflict(account);
    }

    function proposeRole(bytes32 role, address account) external onlyGuardian {
        _checkGrantable(role, account);
        uint64 eta = uint64(block.timestamp) + GRANT_DELAY;
        roleEta[role][account] = eta;
        roleEpoch[role][account] = guardianEpoch;
        emit RoleProposed(role, account, eta);
    }

    /// Anyone may execute a proposal once its delay has passed: the guardian already decided, in public.
    function executeRole(bytes32 role, address account) external {
        uint64 eta = roleEta[role][account];
        if (eta == 0 || roleEpoch[role][account] != guardianEpoch) revert NoProposal();
        if (block.timestamp < eta) revert NotYet(eta);
        delete roleEta[role][account];
        _checkGrantable(role, account);
        hasRole[role][account] = true;
        emit RoleGranted(role, account);
    }

    function cancelRole(bytes32 role, address account) external onlyGuardian {
        if (roleEta[role][account] == 0) revert NoProposal();
        delete roleEta[role][account];
        emit RoleProposalCancelled(role, account);
    }

    /// Immediate: a stolen key is cut off in the block the guardian acts.
    function revokeRole(bytes32 role, address account) external onlyGuardian {
        delete roleEta[role][account];
        if (hasRole[role][account]) {
            hasRole[role][account] = false;
            emit RoleRevoked(role, account, msg.sender);
        }
    }

    function renounceRole(bytes32 role) external {
        if (hasRole[role][msg.sender]) {
            hasRole[role][msg.sender] = false;
            emit RoleRevoked(role, msg.sender, msg.sender);
        }
    }

    function proposeGuardian(address next) external onlyGuardian {
        if (
            next == address(0) || next == address(this) || hasRole[HALTER][next] || hasRole[BEATER][next]
                || roleEta[HALTER][next] != 0 || roleEta[BEATER][next] != 0
        ) revert BadAccount(next);
        pendingGuardian = next;
        pendingGuardianEta = uint64(block.timestamp) + GRANT_DELAY;
        emit GuardianProposed(next, pendingGuardianEta);
    }

    function cancelGuardian() external onlyGuardian {
        if (pendingGuardian == address(0)) revert NoProposal();
        (pendingGuardian, pendingGuardianEta) = (address(0), 0);
        emit GuardianProposed(address(0), 0);
    }

    function acceptGuardian() external {
        if (pendingGuardian == address(0) || msg.sender != pendingGuardian) revert NoProposal();
        if (block.timestamp < pendingGuardianEta) revert NotYet(pendingGuardianEta);
        if (hasRole[HALTER][msg.sender] || hasRole[BEATER][msg.sender]) revert BadAccount(msg.sender);
        emit GuardianChanged(guardian, msg.sender);
        (guardian, pendingGuardian, pendingGuardianEta) = (msg.sender, address(0), 0);
        ++guardianEpoch; // proposals of the previous guardian die here
    }

    // ================================================================ issuer reads
    /// True when the issuer reports a pause, or when the pause cannot be read: unreadable is never ok.
    function _paused(address token, uint8 issuer) private view returns (bool) {
        if (issuer == ISSUER_ROBINHOOD) {
            (bool ok1, bool p1) = _readBool(token, abi.encodeCall(IPausable.paused, ()));
            (bool ok2, bool p2) = _readBool(RH_BEACON, abi.encodeCall(IRHBeacon.paused, ()));
            return !ok1 || p1 || !ok2 || p2;
        }
        if (issuer == ISSUER_COINBASE) {
            (bool ok1, bool p1) = _readBool(token, abi.encodeCall(IB20Token.isPaused, (B20_TRANSFER)));
            (bool ok2, bool p2) = _readBool(token, abi.encodeCall(IB20Token.isPaused, (B20_MINT)));
            return !ok1 || p1 || !ok2 || p2;
        }
        if (issuer == ISSUER_DINARI) {
            (bool ok, bool p) = _readBool(token, abi.encodeCall(IPausable.paused, ()));
            return !ok || p;
        }
        return true;
    }

    function _codeChanged() private view returns (bool) {
        (bool ok, address impl) = _readAddress(RH_BEACON, abi.encodeCall(IRHBeacon.implementation, ()));
        return !ok || impl != acceptedImpl;
    }

    // ================================================================ low-level reads that never revert
    /// At most READ_GAS, and only a reply of exactly one word is read; nothing more is copied.
    function _readWord(address target, bytes memory data) private view returns (bool ok, uint256 word) {
        assembly ("memory-safe") {
            ok := staticcall(READ_GAS, target, add(data, 32), mload(data), 0, 0)
            if iszero(eq(returndatasize(), 32)) { ok := 0 }
            if ok {
                returndatacopy(0, 0, 32)
                word := mload(0)
            }
        }
    }

    function _readAddress(address target, bytes memory data) private view returns (bool ok, address a) {
        uint256 w;
        (ok, w) = _readWord(target, data);
        if (!ok || w > type(uint160).max) return (false, address(0));
        a = address(uint160(w));
    }

    function _readBool(address target, bytes memory data) private view returns (bool ok, bool b) {
        uint256 w;
        (ok, w) = _readWord(target, data);
        if (!ok || w > 1) return (false, false);
        b = w == 1;
    }
}

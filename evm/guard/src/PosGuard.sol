// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPosGuard} from "./IPosGuard.sol";
import {
    IRHFactory,
    IRHBeacon,
    IBeacon,
    IPausable,
    IB20Factory,
    IB20Token,
    IB20PolicyRegistry,
    IDShareFactory
} from "./IssuerInterfaces.sol";

/// @title PosGuard
/// @notice An immutable registry a contract reads before letting anyone acquire a tokenized stock.
///
/// IDENTITY. Read live from the issuer's own contract, pinned by address at deployment; there is no setter.
///   Robinhood Chain  RH_FACTORY.tokenAddress(id) == token, the id anchored once by anyone (checked on chain).
///   Base, Coinbase   B20_FACTORY.isB20Initialized(token) and B20_FACTORY.getB20Address(ASSET, CB_FACTORY, salt)
///                    == token, the salt anchored once by anyone (checked on chain). Only CB_FACTORY can create at its
///                    own derived addresses, and isB20Initialized is true only once createB20 ran there (isB20 alone
///                    is an address-prefix check), so this proves Coinbase's factory created the token. That it is
///                    Coinbase's stock is an ASSUMPTION about the factory: it holds while the factory creates only for
///                    Coinbase (read 18.12: deployToken requires TOKEN_DEPLOYER_ROLE, test/fork/BaseFork.t.sol), and
///                    the factory is upgradeable by Coinbase, which can change that.
///   Base, Dinari     DSHARE_FACTORY.isTokenDShare(token), live; anchored once by anyone (anchorDinari) for its time.
///   Anything else is NOT_LISTED. A copycat factory, a proxy on the issuer's beacon, an event with the same
///   signature: none of them is the pinned factory's answer.
///
/// NEW IDENTITIES WAIT. An identity is acquirable only IDENTITY_COOLDOWN after its stored anchor was written
///   (NEW_IDENTITY until then; a live dShare nobody anchored yet reads NEW_IDENTITY too), so a token created, remapped
///   or listed while it is anchored waits a day in which halters can halt it. An anchor is written only when no stored
///   proof holds and none is unreadable: nobody can restart a proven token's wait. An anchor whose proof definitely
///   stopped holding (the issuer's own read answered "no") is deleted by anyone with clearAnchor; a comeback after
///   that waits again. Known limit: until someone clears it, an anchor keeps its time while the token is hidden, so a
///   key that anchors a token and hides it at once can bring it back acquirable a day later (check() only reads and
///   cannot record the gap). The operators clear every anchor not holding; nothing on chain forces it.
///
/// WHAT "ACQUIRABLE" COVERS. Identity, the issuer's pause, our halts and the beat. Not market hours, not a split, not a
///   multiplier change: none of them is on chain here, and a consumer that needs them reads them elsewhere or relies on
///   a halt being written for them.
///
/// CODE WATCH. Robinhood's tokens and Dinari's dShares are beacon proxies. While either pinned beacon points at code
///   not yet accepted, that issuer's tokens read CODE_CHANGED; new code is accepted CODE_COOLDOWN after it was seen.
///   Dinari's factory names its dShare beacon (getDShareBeacon): it must name the pin at deployment, and while it names
///   another or cannot be read every dShare reads CODE_CHANGED (a beacon migration is a redeploy).
///
/// RESTRICT-ONLY KEYS. HALTER keys write leases that only extend, at most MAX_LEASE ahead, and only time lifts them.
///   The BEATER key moves one global lastBeat to block.timestamp. No call of ours makes a token ok except a beat
///   clearing STALE. The GUARDIAN (a cold Safe on mainnet) proposes roles; a proposal is executable after its delay
///   (GRANT_DELAY for HALTER, BEATER_GRANT_DELAY for BEATER) and lapses GRANT_GRACE after that; a new proposal for a
///   role supersedes every pending one for it. Revocation is immediate. The guardian writes nothing else.
///
/// PINS. Every non-zero pin is probed in the constructor with one read of each function the guard will call on it,
///   so a mistyped address or a chain without the B20 precompile cannot be deployed: it would read NOT_LISTED forever.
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
    /// Listed, but first anchored on the path that proves it less than IDENTITY_COOLDOWN ago, or not anchored at all.
    uint256 public constant NEW_IDENTITY = 128;

    uint32 public constant MAX_LEASE = 6 hours;
    uint32 public constant MAX_STALENESS = 30 minutes;
    uint64 public constant GRANT_DELAY = 48 hours;
    /// A beater can only clear STALE, so a lost or renounced one is replaced sooner (audit 18.12, item 7).
    uint64 public constant BEATER_GRANT_DELAY = 6 hours;
    /// A proposal not executed within this long after its delay lapses (audit 18.12, item 2).
    uint64 public constant GRANT_GRACE = 7 days;
    uint64 public constant CODE_COOLDOWN = 24 hours;
    /// How long a newly anchored identity waits before it can be acquirable (hard audit of 25.12, M-1).
    uint64 public constant IDENTITY_COOLDOWN = 24 hours;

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
    /// The beacon every dShare delegates through (an UpgradeableBeacon with one owner; hard audit of 25.12, M-2). A
    /// proxy's beacon slot cannot be read from another contract, so it is a pin, as RH_BEACON is.
    address public immutable DSHARE_BEACON;

    struct Pins {
        address rhFactory;
        address rhBeacon;
        address b20Factory;
        address b20PolicyRegistry;
        address cbFactory;
        address dshareFactory;
        address dshareBeacon;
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

    /// Anchors: which issuer path a token was proven on, when that anchor was written, and its key (Robinhood id or
    /// Coinbase salt; none for Dinari). Read through anchoredIssuer, anchoredAt and anchorKey.
    struct Anchor {
        uint8 issuer;
        uint64 at;
        bytes32 key;
    }

    mapping(address => Anchor) private _anchors;

    /// Code watch per beacon issuer (ISSUER_ROBINHOOD, ISSUER_DINARI): the accepted implementation, and a new one seen.
    struct CodeWatch {
        address accepted;
        address pending;
        uint64 pendingSince;
    }

    mapping(uint8 => CodeWatch) public codeWatch;

    /// Roles.
    address public guardian;
    address public pendingGuardian;
    uint64 public pendingGuardianEta;
    /// Bumped when a new guardian takes the seat: a role proposal made under an earlier guardian cannot be executed.
    uint64 public guardianEpoch;
    mapping(bytes32 => mapping(address => bool)) public hasRole;
    mapping(bytes32 => mapping(address => uint64)) public roleEta;
    mapping(bytes32 => mapping(address => uint64)) public roleEpoch;
    /// Each proposeRole(s) call opens a new round for its role; only the latest round's proposals can execute.
    mapping(bytes32 => uint64) public roleRound;
    mapping(bytes32 => mapping(address => uint64)) public roleRoundOf;
    /// The accounts of each role's latest round, so the proposals a new round or a new guardian ends can be reported.
    mapping(bytes32 => address[]) private _roundAccounts;

    // ---------------------------------------------------------------- construction
    constructor(Pins memory pins, address guardian_) {
        if (guardian_ == address(0)) revert BadAccount(guardian_);
        // Robinhood: factory and beacon together, both with code.
        if ((pins.rhFactory == address(0)) != (pins.rhBeacon == address(0))) revert BadPins();
        // Dinari: factory and beacon together, both with code.
        if ((pins.dshareFactory == address(0)) != (pins.dshareBeacon == address(0))) revert BadPins();
        // Coinbase: the B20 factory (a precompile: no EVM code) and Coinbase's factory together.
        if ((pins.b20Factory == address(0)) != (pins.cbFactory == address(0))) revert BadPins();
        // The registry comes with Coinbase and only with it: without it the receiver rule could never be read.
        if ((pins.b20PolicyRegistry == address(0)) != (pins.cbFactory == address(0))) revert BadPins();
        if (pins.rhFactory != address(0)) {
            if (pins.rhFactory.code.length == 0 || pins.rhBeacon.code.length == 0) revert BadPins();
        }
        if (pins.cbFactory != address(0) && pins.cbFactory.code.length == 0) revert BadPins();
        if (pins.dshareFactory != address(0)) {
            if (pins.dshareFactory.code.length == 0 || pins.dshareBeacon.code.length == 0) revert BadPins();
        }
        if (pins.rhFactory == address(0) && pins.cbFactory == address(0) && pins.dshareFactory == address(0)) {
            revert BadPins();
        }

        RH_FACTORY = pins.rhFactory;
        RH_BEACON = pins.rhBeacon;
        B20_FACTORY = pins.b20Factory;
        B20_POLICY_REGISTRY = pins.b20PolicyRegistry;
        CB_FACTORY = pins.cbFactory;
        DSHARE_FACTORY = pins.dshareFactory;
        DSHARE_BEACON = pins.dshareBeacon;
        guardian = guardian_;

        _probePins(pins);
        if (pins.rhBeacon != address(0)) _acceptAtBirth(ISSUER_ROBINHOOD, pins.rhBeacon);
        if (pins.dshareBeacon != address(0)) _acceptAtBirth(ISSUER_DINARI, pins.dshareBeacon);
        emit GuardianChanged(address(0), guardian_);
    }

    /// The code behind a pinned beacon at deployment is the accepted code; a beacon that does not name any is refused.
    function _acceptAtBirth(uint8 issuer, address beacon) private {
        (bool ok, address impl) = _readAddress(beacon, abi.encodeCall(IBeacon.implementation, ()));
        if (!ok || impl == address(0)) revert BadPins();
        codeWatch[issuer].accepted = impl;
        emit CodeAccepted(issuer, impl);
    }

    /// One read of every function the guard calls on each pin, each answering exactly one word of the right kind
    /// (audit 18.12, item 1). A STATICCALL to an empty account succeeds with no data, so a missing precompile fails here.
    function _probePins(Pins memory pins) private view {
        bool ok;
        address a;
        if (pins.rhFactory != address(0)) {
            (ok,) = _readAddress(pins.rhFactory, abi.encodeCall(IRHFactory.tokenAddress, (bytes32(0))));
            if (!ok) revert BadPins();
            (ok,) = _readBool(pins.rhBeacon, abi.encodeCall(IRHBeacon.paused, ()));
            if (!ok) revert BadPins();
            (ok,) = _readBool(pins.rhBeacon, abi.encodeCall(IRHBeacon.isBlocked, (address(this))));
            if (!ok) revert BadPins();
        }
        if (pins.b20Factory != address(0)) {
            (ok,) = _readBool(pins.b20Factory, abi.encodeCall(IB20Factory.isB20Initialized, (address(this))));
            if (!ok) revert BadPins();
            (ok, a) = _readAddress(
                pins.b20Factory, abi.encodeCall(IB20Factory.getB20Address, (uint8(0), address(this), bytes32(0)))
            );
            if (!ok || a == address(0)) revert BadPins();
            (ok,) = _readBool(pins.b20PolicyRegistry, abi.encodeCall(IB20PolicyRegistry.policyExists, (uint64(0))));
            if (!ok) revert BadPins();
            // recipientAllowed calls isAuthorized too: a registry that answers one and not the other reads every
            // non-zero receiver policy as unknown, forever (second review of #649, item 1).
            (ok,) = _readBool(
                pins.b20PolicyRegistry, abi.encodeCall(IB20PolicyRegistry.isAuthorized, (uint64(0), address(this)))
            );
            if (!ok) revert BadPins();
        }
        if (pins.dshareFactory != address(0)) {
            (ok,) = _readBool(pins.dshareFactory, abi.encodeCall(IDShareFactory.isTokenDShare, (address(this))));
            if (!ok) revert BadPins();
            // The pinned beacon is the one Dinari's factory names, not another beacon that answers implementation().
            (ok, a) = _readAddress(pins.dshareFactory, abi.encodeCall(IDShareFactory.getDShareBeacon, ()));
            if (!ok || a != pins.dshareBeacon) revert BadPins();
        }
    }

    // ================================================================ identity
    /// @notice Anchor a Robinhood stock token by its asset id. Anyone may call; the token is read from the factory.
    function anchorRobinhood(bytes32 id) external returns (address token) {
        if (RH_FACTORY == address(0)) revert NotOnThisChain();
        if (id == bytes32(0)) revert UnknownAnchor(id);
        bool ok;
        (ok, token) = _readAddress(RH_FACTORY, abi.encodeCall(IRHFactory.tokenAddress, (id)));
        if (!ok || token == address(0)) revert UnknownAnchor(id);
        _anchor(ISSUER_ROBINHOOD, token, id);
    }

    /// @notice Anchor a Coinbase B20 stock token by its creation salt. Anyone may call; both facts are read on chain.
    function anchorCoinbase(address token, bytes32 salt) external {
        if (CB_FACTORY == address(0)) revert NotOnThisChain();
        (bool proves,) = _coinbaseProves(token, salt);
        if (!proves) revert NotFromIssuerFactory(token);
        _anchor(ISSUER_COINBASE, token, salt);
    }

    /// @notice Record when a dShare was first seen. Anyone may call; Dinari's factory must say it is a dShare now. Its
    ///         identity stays Dinari's live answer on every read; the anchor only starts its IDENTITY_COOLDOWN.
    function anchorDinari(address token) external {
        if (DSHARE_FACTORY == address(0)) revert NotOnThisChain();
        (bool ok, bool yes) = _readBool(DSHARE_FACTORY, abi.encodeCall(IDShareFactory.isTokenDShare, (token)));
        if (!ok) revert IssuerUnreadable(token);
        if (!yes) revert NotFromIssuerFactory(token);
        _anchor(ISSUER_DINARI, token, bytes32(0));
    }

    /// @notice Delete a stored anchor whose proof definitely no longer holds: the issuer's own read answered, and
    ///         answered "no" (Robinhood's id maps elsewhere, Dinari does not list the dShare). Anyone may call. Never
    ///         on a failed read (an outage, too little gas): that reverts IssuerUnreadable. A token anchored again
    ///         after this waits IDENTITY_COOLDOWN from the new anchor.
    function clearAnchor(address token) external {
        uint8 issuer = _anchors[token].issuer;
        if (issuer == 0) revert NoAnchor(token);
        (bool holds, bool failed) = _anchorHolds(token);
        if (failed) revert IssuerUnreadable(token);
        if (holds) revert AnchorHolds(token);
        delete _anchors[token];
        emit AnchorCleared(issuer, token);
    }

    /// A first anchor, or one replacing a stored proof that definitely no longer holds: a valid anchor is never
    /// displaced, nor one whose read failed, so its time never moves. The caller has proven (issuer, token, key) just
    /// before.
    function _anchor(uint8 issuer, address token, bytes32 key) private {
        (bool holds, bool failed) = _anchorHolds(token);
        if (holds || failed) return;
        _anchors[token] = Anchor({issuer: issuer, at: uint64(block.timestamp), key: key});
        emit Anchored(issuer, token, key);
    }

    function anchoredIssuer(address token) external view returns (uint8) {
        return _anchors[token].issuer;
    }

    /// When the stored anchor was written (0: never). Its identity is NEW_IDENTITY until this plus IDENTITY_COOLDOWN.
    function anchoredAt(address token) external view returns (uint64) {
        return _anchors[token].at;
    }

    function anchorKey(address token) external view returns (bytes32) {
        return _anchors[token].key;
    }

    function isIssuerToken(address token) public view returns (bool listed, uint8 issuer) {
        (listed, issuer,,) = _identity(token);
    }

    /// `unreadable`: not listed, and a read that could have proven it failed (so it is unknown, not a definite no).
    /// `since`: when the anchor that proves it was written; 0 when the proof is not a stored anchor (a live dShare
    /// nobody anchored).
    function _identity(address token) private view returns (bool listed, uint8 issuer, bool unreadable, uint64 since) {
        if (token == address(0)) return (false, 0, false, 0);
        Anchor memory a = _anchors[token];
        if (a.issuer != 0) {
            (bool holds, bool failed) = _anchorHolds(token);
            if (holds) return (true, a.issuer, false, a.at);
            unreadable = failed;
            // A Dinari anchor is Dinari's live answer: it was just asked, and asking again answers the same.
            if (a.issuer == ISSUER_DINARI) return (false, 0, unreadable, 0);
        }
        // An anchor that no longer proves the token does not hide a live Dinari answer.
        if (DSHARE_FACTORY != address(0)) {
            (bool ok, bool yes) = _readBool(DSHARE_FACTORY, abi.encodeCall(IDShareFactory.isTokenDShare, (token)));
            if (ok && yes) return (true, ISSUER_DINARI, false, 0);
            if (!ok) unreadable = true;
        }
    }

    /// The stored anchor proves the token right now, by the same reads anchoring made. `failed`: a read failed.
    function _anchorHolds(address token) private view returns (bool holds, bool failed) {
        Anchor storage a = _anchors[token];
        uint8 issuer = a.issuer;
        if (issuer == ISSUER_ROBINHOOD) {
            (bool ok, address t) = _readAddress(RH_FACTORY, abi.encodeCall(IRHFactory.tokenAddress, (a.key)));
            return (ok && t == token, !ok);
        }
        if (issuer == ISSUER_COINBASE) return _coinbaseProves(token, a.key);
        if (issuer == ISSUER_DINARI) {
            (bool ok, bool yes) = _readBool(DSHARE_FACTORY, abi.encodeCall(IDShareFactory.isTokenDShare, (token)));
            return (ok && yes, !ok);
        }
    }

    /// A created B20 now, at the address Coinbase's factory derives for this salt. `failed`: a read failed.
    /// isB20Initialized, not isB20: the latter is true for any address in the B20 range, created or not.
    function _coinbaseProves(address token, bytes32 salt) private view returns (bool proves, bool failed) {
        if (B20_FACTORY == address(0)) return (false, false);
        (bool ok1, bool created) = _readBool(B20_FACTORY, abi.encodeCall(IB20Factory.isB20Initialized, (token)));
        if (!ok1) return (false, true);
        if (!created) return (false, false);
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
        (bool listed, uint8 issuer, bool unreadable, uint64 since) = _identity(token);
        if (!listed) return (false, NOT_LISTED | (unreadable ? IDENTITY_UNREADABLE : 0), 0, 0);

        if (since == 0 || block.timestamp < uint256(since) + IDENTITY_COOLDOWN) flags |= NEW_IDENTITY;
        if (_paused(token, issuer)) flags |= PAUSED;
        if ((issuer == ISSUER_ROBINHOOD || issuer == ISSUER_DINARI) && _codeChanged(issuer)) flags |= CODE_CHANGED;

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
            bool moved = _extend(l, reason, duration);
            emit TokenHalted(tokens[k], l.reason, l.until, msg.sender, moved);
        }
    }

    function haltIssuer(uint8 issuer, uint16 reason, uint32 duration) external {
        _onlyRole(HALTER);
        if (issuer < ISSUER_ROBINHOOD || issuer > ISSUER_DINARI) revert BadIssuer(issuer);
        Lease storage l = issuerLease[issuer];
        bool moved = _extend(l, reason, duration);
        emit IssuerHalted(issuer, l.reason, l.until, msg.sender, moved);
    }

    function haltAll(uint16 reason, uint32 duration) external {
        _onlyRole(HALTER);
        uint64 u = _leaseEnd(reason, duration);
        Global storage g = global;
        bool moved = u > g.allUntil;
        if (moved) (g.allUntil, g.allReason) = (u, reason);
        emit AllHalted(g.allReason, g.allUntil, msg.sender, moved);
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
    function _extend(Lease storage l, uint16 reason, uint32 duration) private returns (bool moved) {
        uint64 u = _leaseEnd(reason, duration);
        moved = u > l.until;
        if (moved) (l.until, l.reason) = (u, reason);
    }

    // ================================================================ code watch (Robinhood, Dinari)
    /// @notice Anyone may call. A new implementation behind the issuer's pinned beacon is seen, then accepted no sooner
    ///         than CODE_COOLDOWN later; until then every token of that issuer reads CODE_CHANGED.
    function noteImplementation(uint8 issuer) external {
        address beacon = _beaconOf(issuer);
        (bool ok, address live) = _readAddress(beacon, abi.encodeCall(IBeacon.implementation, ()));
        if (!ok || live == address(0)) return;
        CodeWatch storage w = codeWatch[issuer];
        if (live == w.accepted) {
            if (w.pending != address(0)) {
                emit CodeChangeCleared(issuer, w.pending);
                (w.pending, w.pendingSince) = (address(0), 0);
            }
            return;
        }
        if (live != w.pending) {
            (w.pending, w.pendingSince) = (live, uint64(block.timestamp));
            emit CodeChangeSeen(issuer, live, uint64(block.timestamp));
            return;
        }
        if (block.timestamp >= uint256(w.pendingSince) + CODE_COOLDOWN) {
            (w.accepted, w.pending, w.pendingSince) = (live, address(0), 0);
            emit CodeAccepted(issuer, live);
        }
    }

    /// The pinned beacon of a beacon issuer; reverts for any other issuer, or one not pinned on this chain.
    function _beaconOf(uint8 issuer) private view returns (address beacon) {
        if (issuer == ISSUER_ROBINHOOD) beacon = RH_BEACON;
        else if (issuer == ISSUER_DINARI) beacon = DSHARE_BEACON;
        else revert BadIssuer(issuer);
        if (beacon == address(0)) revert NotOnThisChain();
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
        if (
            account == address(0) || account == guardian || (account == pendingGuardian && _guardianPending())
                || account == address(this)
        ) {
            revert BadAccount(account);
        }
        // No hot key holds both roles, granted or live-proposed.
        bytes32 other = role == HALTER ? BEATER : HALTER;
        if (hasRole[other][account] || isPending(other, account)) revert RoleConflict(account);
    }

    /// A proposal that can still be executed (now or after its delay): of the current guardian, of the role's latest
    /// round, not lapsed. A dead proposal blocks nothing (audit 18.12, NIT 11).
    function isPending(bytes32 role, address account) public view returns (bool) {
        uint64 eta = roleEta[role][account];
        return eta != 0 && roleEpoch[role][account] == guardianEpoch && roleRoundOf[role][account] == roleRound[role]
            && block.timestamp <= uint256(eta) + GRANT_GRACE;
    }

    function proposeRole(bytes32 role, address account) external onlyGuardian {
        address[] memory one = new address[](1);
        one[0] = account;
        _propose(role, one);
    }

    /// One round: every account named here, and nothing pending from an earlier round of this role.
    function proposeRoles(bytes32 role, address[] calldata accounts) external onlyGuardian {
        _propose(role, accounts);
    }

    /// A new round ends every live proposal of the round before it, and says so for each (second review of #649,
    /// item 5): RoleProposalCancelled is emitted for exactly the proposals that were live and are not any more.
    function _propose(bytes32 role, address[] memory accounts) private {
        if (accounts.length == 0) revert BadAccount(address(0));
        _reportEnded(role);
        delete _roundAccounts[role];
        address[] storage previous = _roundAccounts[role];
        uint64 round = ++roleRound[role];
        uint64 eta = uint64(block.timestamp) + (role == BEATER ? BEATER_GRANT_DELAY : GRANT_DELAY);
        for (uint256 k; k < accounts.length; ++k) {
            address account = accounts[k];
            _checkGrantable(role, account);
            // Once per round: a duplicate would be reported twice when the round ends (review of #660, N2). The round
            // is new, so only an earlier entry of this very call carries it.
            if (roleRoundOf[role][account] == round) revert BadAccount(account);
            (roleEta[role][account], roleEpoch[role][account], roleRoundOf[role][account]) = (eta, guardianEpoch, round);
            previous.push(account);
            emit RoleProposed(role, account, eta);
        }
    }

    /// Anyone may execute a proposal once its delay has passed: the guardian already decided, in public.
    function executeRole(bytes32 role, address account) external {
        uint64 eta = roleEta[role][account];
        if (eta == 0 || roleEpoch[role][account] != guardianEpoch || roleRoundOf[role][account] != roleRound[role]) {
            revert NoProposal();
        }
        if (block.timestamp < eta) revert NotYet(eta);
        if (block.timestamp > uint256(eta) + GRANT_GRACE) revert ProposalExpired(eta);
        delete roleEta[role][account];
        _checkGrantable(role, account);
        hasRole[role][account] = true;
        emit RoleGranted(role, account);
    }

    /// Only a live proposal can be cancelled: a lapsed or superseded one, or one of a previous guardian, is dead already.
    function cancelRole(bytes32 role, address account) external onlyGuardian {
        if (!isPending(role, account)) revert NoProposal();
        delete roleEta[role][account];
        emit RoleProposalCancelled(role, account);
    }

    /// Immediate: a stolen key is cut off in the block the guardian acts.
    /// A dead proposal is cleared without an event: RoleProposalCancelled means a live one was cancelled.
    function revokeRole(bytes32 role, address account) external onlyGuardian {
        if (roleEta[role][account] != 0) {
            bool live = isPending(role, account);
            delete roleEta[role][account];
            if (live) emit RoleProposalCancelled(role, account);
        }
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
            next == address(0) || next == address(this) || next == guardian || hasRole[HALTER][next]
                || hasRole[BEATER][next] || isPending(HALTER, next) || isPending(BEATER, next)
        ) revert BadAccount(next);
        _endGuardianProposal(next); // displaced, not silently
        pendingGuardian = next;
        pendingGuardianEta = uint64(block.timestamp) + GRANT_DELAY;
        emit GuardianProposed(next, pendingGuardianEta);
    }

    /// Clears the seat. A live proposal is reported cancelled, a lapsed one cleared (GuardianProposalCleared).
    function cancelGuardian() external onlyGuardian {
        if (pendingGuardian == address(0)) revert NoProposal();
        _endGuardianProposal(address(0));
        (pendingGuardian, pendingGuardianEta) = (address(0), 0);
    }

    /// Reports the end of the seat's proposal: Cancelled for a live one, Cleared for a lapsed one, nothing when the
    /// seat is empty or `next` re-proposes the same successor (a new eta, not a displacement; review of #660, N1).
    function _endGuardianProposal(address next) private {
        address p = pendingGuardian;
        if (p == address(0) || p == next) return;
        if (_guardianPending()) emit GuardianProposalCancelled(p);
        else emit GuardianProposalCleared(p);
    }

    /// RoleProposalCancelled for every live proposal of the role's latest round, before something ends them all.
    function _reportEnded(bytes32 role) private {
        address[] storage accounts = _roundAccounts[role];
        for (uint256 k; k < accounts.length; ++k) {
            if (isPending(role, accounts[k])) emit RoleProposalCancelled(role, accounts[k]);
        }
    }

    /// A successor proposed and not yet lapsed (it may still be waiting for its delay).
    function _guardianPending() private view returns (bool) {
        return pendingGuardian != address(0) && block.timestamp <= uint256(pendingGuardianEta) + GRANT_GRACE;
    }

    function acceptGuardian() external {
        if (pendingGuardian == address(0) || msg.sender != pendingGuardian) revert NoProposal();
        if (block.timestamp < pendingGuardianEta) revert NotYet(pendingGuardianEta);
        // A successor unused for GRANT_GRACE past its eta lapses, as a role proposal does: a retired or leaked key
        // cannot take the guardian months later without a fresh proposal and a fresh delay.
        if (block.timestamp > uint256(pendingGuardianEta) + GRANT_GRACE) revert ProposalExpired(pendingGuardianEta);
        if (hasRole[HALTER][msg.sender] || hasRole[BEATER][msg.sender]) revert BadAccount(msg.sender);
        emit GuardianChanged(guardian, msg.sender);
        _reportEnded(HALTER);
        _reportEnded(BEATER);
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

    /// Only for an issuer whose beacon is pinned here: check() asks it for a token listed through that issuer.
    function _codeChanged(uint8 issuer) private view returns (bool) {
        address beacon = issuer == ISSUER_ROBINHOOD ? RH_BEACON : DSHARE_BEACON;
        if (issuer == ISSUER_DINARI) {
            // Dinari's factory still names the pinned beacon: fail closed when it names another or cannot be read.
            (bool fok, address named) = _readAddress(DSHARE_FACTORY, abi.encodeCall(IDShareFactory.getDShareBeacon, ()));
            if (!fok || named != DSHARE_BEACON) return true;
        }
        (bool ok, address impl) = _readAddress(beacon, abi.encodeCall(IBeacon.implementation, ()));
        return !ok || impl != codeWatch[issuer].accepted;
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

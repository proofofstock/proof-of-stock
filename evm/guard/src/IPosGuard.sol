// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// PosGuard: may a contract let someone ACQUIRE this tokenized stock right now?
///
/// Identity is read from the issuer's own contract on every call; no key of ours can write it. Our keys can only
/// restrict (halt leases that only time lifts) and keep the liveness beat. Consumers gate acquiring only: buys,
/// deposits, adding liquidity, borrowing the stock. Never sells, withdrawals, removing liquidity, repaying or
/// liquidating. See docs/guard-registry.md for the trust statement.
interface IPosGuard {
    // ------------------------------------------------------------------ flags returned by check()
    // NOT_LISTED   the issuer's own contract does not name this token (or it was never anchored)
    // STALE        no beat within min(maxAge, MAX_STALENESS); maxAge 0 means a beat in this very block
    // HALTED       a token, issuer or global halt lease is running
    // PAUSED       the issuer has paused it (or the pause could not be read)
    // CODE_CHANGED the issuer's beacon (Robinhood's, or Dinari's dShare beacon) points at code not yet accepted
    //              (CODE_COOLDOWN after the change was seen)
    // ZERO_ADDRESS check(address(0))
    // IDENTITY_UNREADABLE with NOT_LISTED: an issuer read that could prove it failed; unknown, not a definite no
    // NEW_IDENTITY listed, but anchored on the path that proves it less than IDENTITY_COOLDOWN ago, or never anchored
    //              (an anchor whose proof definitely stopped holding can be cleared by anyone: clearAnchor)
    //
    // "Acquirable" covers identity, the issuer's pause, our halts and the beat, and nothing else: not market hours, not
    // a split or a multiplier change. A consumer that needs those reads them elsewhere or relies on a halt for them.

    event Anchored(uint8 indexed issuer, address indexed token, bytes32 key);
    /// The stored anchor of `token` was deleted: the issuer's own read definitely no longer proved it.
    event AnchorCleared(uint8 indexed issuer, address indexed token);
    /// `reason`/`until` name the lease in force afterwards; `extended` says whether this call moved it.
    event TokenHalted(address indexed token, uint16 reason, uint64 until, address indexed by, bool extended);
    event IssuerHalted(uint8 indexed issuer, uint16 reason, uint64 until, address indexed by, bool extended);
    event AllHalted(uint16 reason, uint64 until, address indexed by, bool extended);
    event Beat(uint64 at, address indexed by);
    event RoleProposed(bytes32 indexed role, address indexed account, uint64 eta);
    event RoleProposalCancelled(bytes32 indexed role, address indexed account);
    event RoleGranted(bytes32 indexed role, address indexed account);
    event RoleRevoked(bytes32 indexed role, address indexed account, address indexed by);
    event GuardianProposed(address indexed next, uint64 eta);
    event GuardianProposalCancelled(address indexed next);
    /// A lapsed successor's seat was cleared (by cancelGuardian or a new proposal): it was not live any more.
    event GuardianProposalCleared(address indexed next);
    event GuardianChanged(address indexed previous, address indexed next);
    event CodeChangeSeen(uint8 indexed issuer, address indexed implementation, uint64 at);
    event CodeAccepted(uint8 indexed issuer, address indexed implementation);
    event CodeChangeCleared(uint8 indexed issuer, address indexed implementation);

    error NotOnThisChain();
    /// An issuer read that would decide failed (reverted, no code, a malformed reply, out of gas): unknown, not a no.
    error IssuerUnreadable(address token);
    error NoAnchor(address token);
    error AnchorHolds(address token);
    error UnknownAnchor(bytes32 key);
    error NotFromIssuerFactory(address token);
    error NotGuardian();
    error MissingRole(bytes32 role);
    error BadRole(bytes32 role);
    error BadAccount(address account);
    error RoleConflict(address account);
    error NotYet(uint64 eta);
    error NoProposal();
    error ProposalExpired(uint64 eta);
    error ZeroReason();
    error BadDuration(uint32 duration);
    error BadIssuer(uint8 issuer);
    error BadPins();
    error NotAcquirable(address token, uint256 flags, uint16 haltReason, uint64 haltedUntil);

    // ------------------------------------------------------------------ identity (no key of ours)
    function anchorRobinhood(bytes32 id) external returns (address token);
    function anchorCoinbase(address token, bytes32 salt) external;
    function anchorDinari(address token) external;
    function clearAnchor(address token) external;
    function isIssuerToken(address token) external view returns (bool listed, uint8 issuer);
    function anchoredAt(address token) external view returns (uint64);

    // ------------------------------------------------------------------ the read
    function check(address token, uint32 maxAge)
        external
        view
        returns (bool ok, uint256 flags, uint16 haltReason, uint64 haltedUntil);
    function isSafe(address token) external view returns (bool ok, uint256 flags);
    function requireAcquirable(address token) external view;
    function recipientAllowed(address token, address account) external view returns (bool known, bool allowed);

    // ------------------------------------------------------------------ restrict-only writes
    function halt(address[] calldata tokens, uint16 reason, uint32 duration) external;
    function haltIssuer(uint8 issuer, uint16 reason, uint32 duration) external;
    function haltAll(uint16 reason, uint32 duration) external;
    function beat() external;

    // ------------------------------------------------------------------ code watch (Robinhood, Dinari), permissionless
    function noteImplementation(uint8 issuer) external;

    // ------------------------------------------------------------------ roles (the guardian proposes, time grants)
    function proposeRole(bytes32 role, address account) external;
    function proposeRoles(bytes32 role, address[] calldata accounts) external;
    function executeRole(bytes32 role, address account) external;
    function cancelRole(bytes32 role, address account) external;
    function revokeRole(bytes32 role, address account) external;
    function renounceRole(bytes32 role) external;
    function proposeGuardian(address next) external;
    function cancelGuardian() external;
    function acceptGuardian() external;
    function isPending(bytes32 role, address account) external view returns (bool);
    function hasRole(bytes32 role, address account) external view returns (bool);
    function guardian() external view returns (address);

    // ------------------------------------------------------------------ constants and pins
    function HALTER() external view returns (bytes32);
    function BEATER() external view returns (bytes32);
    function MAX_LEASE() external view returns (uint32);
    function MAX_STALENESS() external view returns (uint32);
    function GRANT_DELAY() external view returns (uint64);
    function BEATER_GRANT_DELAY() external view returns (uint64);
    function GRANT_GRACE() external view returns (uint64);
    function CODE_COOLDOWN() external view returns (uint64);
    function IDENTITY_COOLDOWN() external view returns (uint64);
}

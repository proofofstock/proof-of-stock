// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title VerdictVerifier: check a Proof of Stock signed verdict on chain (docs/reference/signed-verdicts.md).
/// @notice EXAMPLE, NOT AUDITED, NOT DEPLOYED. It shows the exact digest and the checks a contract makes; it holds no
///         key list of its own. A signature proves Proof of Stock said it, not that it is true; it is never a
///         certification, an audit or advice.
/// @dev The digest is EIP-712: keccak256(0x1901 ‖ domainSeparator ‖ hashStruct(Verdict)), with the domain
///      EIP712Domain(string name,string version,uint256 chainId), name "Proof of Stock verdict", version "1", and chainId
///      the TOKEN's chain, so `block.chainid` binds a statement to the chain it is read on.
library VerdictVerifier {
    struct ListRead {
        bytes32 issuer;
        bytes32 listHash;
        uint64 readAt;
        bool stale;
    }

    struct Verdict {
        uint8 verdict;
        uint16 code;
        uint8 action;
        address token;
        uint64 blockNumber;
        bytes32 blockHash;
        ListRead[] lists;
        bool listStale;
        uint8 coverageVerdict;
        bytes32 policyHash;
        bytes32 engine;
        uint64 issuedAt;
        uint64 expiresAt;
        address keyId;
        bytes32 requestNonce;
        string notice;
    }

    string internal constant NOTICE =
        "Signed by Proof of Stock: what we answered, not a certification, audit or advice. Verify the token address.";

    bytes32 internal constant DOMAIN_TYPEHASH = keccak256("EIP712Domain(string name,string version,uint256 chainId)");
    bytes32 internal constant LIST_TYPEHASH = keccak256("ListRead(bytes32 issuer,bytes32 listHash,uint64 readAt,bool stale)");
    bytes32 internal constant VERDICT_TYPEHASH = keccak256(
        "Verdict(uint8 verdict,uint16 code,uint8 action,address token,uint64 blockNumber,bytes32 blockHash,ListRead[] lists,bool listStale,uint8 coverageVerdict,bytes32 policyHash,bytes32 engine,uint64 issuedAt,uint64 expiresAt,address keyId,bytes32 requestNonce,string notice)ListRead(bytes32 issuer,bytes32 listHash,uint64 readAt,bool stale)"
    );

    /// s at most n/2: a high-s twin of a valid signature is refused.
    uint256 internal constant HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    uint8 internal constant LISTED = 1;
    uint8 internal constant DEFINITE = 1;
    uint8 internal constant BUY_OK = 1;
    uint64 internal constant MAX_TTL_S = 300;
    uint64 internal constant MAX_SKEW_S = 30;

    function domainSeparator(uint256 chainId) internal pure returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("Proof of Stock verdict"), keccak256("1"), chainId));
    }

    function hashLists(ListRead[] memory lists) internal pure returns (bytes32) {
        bytes32[] memory h = new bytes32[](lists.length);
        for (uint256 i = 0; i < lists.length; i++) {
            h[i] = keccak256(abi.encode(LIST_TYPEHASH, lists[i].issuer, lists[i].listHash, lists[i].readAt, lists[i].stale));
        }
        return keccak256(abi.encodePacked(h));
    }

    function hashVerdict(Verdict memory v) internal pure returns (bytes32) {
        // Two encodes: one abi.encode of all seventeen words is past the stack the compiler allows.
        bytes memory head = abi.encode(
            VERDICT_TYPEHASH, v.verdict, v.code, v.action, v.token, v.blockNumber, v.blockHash, hashLists(v.lists), v.listStale
        );
        bytes memory tail = abi.encode(
            v.coverageVerdict, v.policyHash, v.engine, v.issuedAt, v.expiresAt, v.keyId, v.requestNonce, keccak256(bytes(v.notice))
        );
        return keccak256(bytes.concat(head, tail));
    }

    function digest(Verdict memory v, uint256 chainId) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1901", domainSeparator(chainId), hashVerdict(v)));
    }

    /// The signer of `sig` (65 bytes r ‖ s ‖ v, v 27 or 28, low s) over `d`, or address(0) for any other form.
    function recover(bytes32 d, bytes memory sig) internal pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
        if ((v != 27 && v != 28) || uint256(s) > HALF_N || uint256(s) == 0 || uint256(r) == 0) return address(0);
        return ecrecover(d, v, r, s);
    }

    /// The nonce a consumer asks the statement for (the `nonce` of the request): bound to the consumer contract, the
    /// buyer and the consumer's own request counter, so a statement made for one request of one consumer is refused by
    /// every other (audit 18.12, item 8). The domain has no verifyingContract on purpose: one signer serves every
    /// consumer on a chain, and this nonce is what binds a statement to one of them.
    function consumerNonce(address consumer, address buyer, uint256 counter) internal pure returns (bytes32) {
        return keccak256(abi.encode("Proof of Stock verdict request", consumer, buyer, counter));
    }

    /// Whether a statement lets `token` be bought now on this chain, signed by `key`, for the request `expectedNonce`:
    /// the signature over this chain's domain, the signer the key the caller trusts (never the zero address, which a
    /// failed ecrecover returns), keyId equal to it, requestNonce equal to the expected one and never zero, the notice,
    /// a listed verdict with definite coverage, buy_ok and at least one list read, none stale, the token expected, and
    /// the time window.
    /// REPLAY: within its window the same (statement, signature) stays valid. A consumer that acts once per statement
    /// marks digest(v, block.chainid) spent and refuses it the second time, and moves its request counter on.
    /// blockNumber and blockHash are what the signer read; they are not checked against this chain here (an old block
    /// is past blockhash's 256-block reach, and the time window already bounds the statement's age).
    /// A contract that uses this still makes its own live checks: a signed verdict is a record of an off-chain answer
    /// and never replaces the live read.
    function allowsBuy(Verdict memory v, bytes memory sig, address key, address token, bytes32 expectedNonce)
        internal
        view
        returns (bool)
    {
        if (key == address(0) || v.keyId != key || v.token != token) return false;
        if (expectedNonce == bytes32(0) || v.requestNonce != expectedNonce) return false;
        if (recover(digest(v, block.chainid), sig) != key) return false;
        if (keccak256(bytes(v.notice)) != keccak256(bytes(NOTICE))) return false;
        if (v.verdict != LISTED || v.action != BUY_OK || v.coverageVerdict != DEFINITE || v.listStale) return false;
        if (v.lists.length == 0) return false;
        for (uint256 i = 0; i < v.lists.length; i++) if (v.lists[i].stale) return false;
        if (v.expiresAt <= v.issuedAt || v.expiresAt - v.issuedAt > MAX_TTL_S) return false;
        if (v.issuedAt > block.timestamp + MAX_SKEW_S || block.timestamp > uint256(v.expiresAt) + MAX_SKEW_S) return false;
        return true;
    }
}

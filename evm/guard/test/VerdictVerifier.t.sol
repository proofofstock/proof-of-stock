// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./utils/Base.sol";
import {VerdictVerifier} from "../src/examples/VerdictVerifier.sol";

interface VmChain {
    function chainId(uint256) external;
}

/// A second implementation agrees with the JavaScript signer: the first golden vector of
/// evm/core/stocks/verdict-vectors.json (signed by the published TEST-ONLY key), rebuilt here field by field, gives the
/// same digest, and ecrecover gives the same signer. evm/core/stocks/signed-verdict.test.mjs checks this file still
/// carries that vector's digest, signature and signer.
contract VerdictVerifierTest is Base {
    VmChain internal constant vmc = VmChain(address(uint160(uint256(keccak256("hevm cheat code")))));

    address internal constant TEST_SIGNER = 0x83155A2dad2D712a7e8Bc31481b2ADb57ca0aEec;
    address internal constant TOKEN = 0xABaBaBaBABabABabAbAbABAbABabababaBaBABaB;
    bytes32 internal constant DIGEST = 0x1d06e88396329f774a1d3498c8bbd8a25b837faf50223f7093d541092bb61027;
    bytes internal constant SIG =
        hex"a13c3f8dfb6566feff29680f98567514b71e64c7c993ea8c30da1ff008b0b10229ccecce1c62c7def2ed1b09ac65b5257bdca2c1528fb92f74187195b8dcad5b1b";
    uint256 internal constant N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141;
    /// The published TEST-ONLY key: keccak256 of the seed in verdict-vectors.json. Anyone can sign with it, which is the
    /// point here: a statement that breaks one rule, signed by the trusted key, must still be refused.
    uint256 internal constant TEST_PK = uint256(keccak256("Proof of Stock verdict TEST-ONLY key, published, never for real use"));

    /// The first golden vector, base_listed: issuer_listed, whose action is check_before_buy (7) since 24.12. The
    /// issuer's list says whose contract it is, never that the trade is fine, so this statement allows no buy.
    function _vector() internal pure returns (VerdictVerifier.Verdict memory v) {
        v.verdict = 1;
        v.code = 1;
        v.action = 7;
        v.token = TOKEN;
        v.blockNumber = 40000000;
        v.blockHash = 0xab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12;
        v.lists = new VerdictVerifier.ListRead[](2);
        v.lists[0] = VerdictVerifier.ListRead(bytes32("coinbase"), bytes32(uint256(0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)), 1799999940, false);
        v.lists[1] = VerdictVerifier.ListRead(bytes32("dinari"), bytes32(uint256(0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb)), 1799999940, false);
        v.listStale = false;
        v.coverageVerdict = 1;
        v.policyHash = bytes32(0);
        v.engine = 0x0123456789abcdef0123456789abcdef01234567000000000000000000000000;
        v.issuedAt = 1800000000;
        v.expiresAt = 1800000300;
        v.keyId = TEST_SIGNER;
        v.requestNonce = bytes32(0);
        v.notice = VerdictVerifier.NOTICE;
    }

    /// The golden vector base_buy_allowed_policy of verdict-vectors.json: signed by the JavaScript signer WITH a request
    /// nonce (0x77..77) and a policy hash. It proves the nonce is inside the signed struct on both sides: change the
    /// nonce in the message and the JavaScript signature no longer verifies, whatever nonce the caller expects.
    bytes32 internal constant NONCE_JS = 0x7777777777777777777777777777777777777777777777777777777777777777;
    bytes32 internal constant DIGEST_JS_NONCE = 0x10d0746bb32e2ae9dacb101fcea9eca0e4fac25a71732901a62e823e62a13766;
    bytes32 internal constant HASH_JS_NONCE = 0x734253a2095adae41e9457fa3758ba58f8e5258727b753c49a851c2749f733d9;
    bytes internal constant SIG_JS_NONCE =
        hex"6895fcdb04a162640e5ca960c9ce443cb8aedd54d955604f6637efea0e6fee983a25b9dab030519dca5d835c2ded24e65b05215d573456bf520ae90f1679d88a1c";

    /// The same token as check_before_buy allows it: buy_allowed (7) with buy_ok (1), the only code that carries buy_ok.
    function _buyVector() internal pure returns (VerdictVerifier.Verdict memory v) {
        v = _vector();
        v.code = 7; // buy_allowed
        v.action = 1; // buy_ok
    }

    function _jsNonceVector() internal pure returns (VerdictVerifier.Verdict memory v) {
        v = _buyVector();
        v.policyHash = 0x56978d2f1a9e0ca0b4269c1faa0e693a16361c1a6d21308dce4c7a9843ed88ed;
        v.requestNonce = NONCE_JS;
    }

    function test_jsVectorWithANonce_digestAndSigner() public pure {
        assertEq(VerdictVerifier.hashVerdict(_jsNonceVector()), HASH_JS_NONCE, "hashStruct, nonce inside");
        assertEq(VerdictVerifier.digest(_jsNonceVector(), 8453), DIGEST_JS_NONCE, "digest");
        assertEq(VerdictVerifier.recover(DIGEST_JS_NONCE, SIG_JS_NONCE), TEST_SIGNER, "ecrecover");
    }

    /// Audit of #649, B2: a buyer who rewrites requestNonce to the consumer's expected nonce breaks the signature.
    function test_jsVectorWithANonce_rewritingTheNonceBreaksTheSignature() public {
        vmc.chainId(8453);
        vm.warp(1800000100);
        assertTrue(VerdictVerifier.allowsBuy(_jsNonceVector(), SIG_JS_NONCE, TEST_SIGNER, TOKEN, NONCE_JS), "as signed, for its own request");
        VerdictVerifier.Verdict memory v = _jsNonceVector();
        bytes32 other = keccak256("the consumer's own request");
        v.requestNonce = other;
        assertFalse(VerdictVerifier.allowsBuy(v, SIG_JS_NONCE, TEST_SIGNER, TOKEN, other), "nonce rewritten to the one expected: refused");
        assertFalse(VerdictVerifier.allowsBuy(_jsNonceVector(), SIG_JS_NONCE, TEST_SIGNER, TOKEN, other), "as signed, another request: refused");
    }

    /// The nonce a consumer derives for one request (audit 18.12, item 8): this test contract, a buyer, a counter.
    bytes32 internal constant NONCE = keccak256("consumer 0xC0, buyer 0xB0, request 1");

    /// The buy_allowed statement as it would be for one request: its own nonce, signed here by the test key.
    function _nv() internal pure returns (VerdictVerifier.Verdict memory v) {
        v = _buyVector();
        v.requestNonce = NONCE;
    }

    function test_digestMatchesTheJavaScriptSigner() public pure {
        assertEq(VerdictVerifier.digest(_vector(), 8453), DIGEST, "digest");
        assertEq(VerdictVerifier.domainSeparator(8453), 0xbfa486efd09b2cba6e25add3ea7bec576c7cc9f6d76d76b4d8a61c0456485604, "domain separator");
        assertEq(VerdictVerifier.hashVerdict(_vector()), 0x06f69de32cf5843166c9963bf0e072a0945cce182430db98b6f4115841f6b41b, "hashStruct");
    }

    function test_ecrecoverGivesTheSigner() public pure {
        assertEq(VerdictVerifier.recover(DIGEST, SIG), TEST_SIGNER, "ecrecover");
    }

    function test_highSTwinIsRefused() public pure {
        bytes memory sig = SIG;
        bytes32 s;
        assembly { s := mload(add(sig, 64)) }
        bytes32 twinS = bytes32(N - uint256(s));
        uint8 v = uint8(sig[64]) == 27 ? 28 : 27;
        bytes memory twin = bytes.concat(_slice(sig, 0, 32), twinS, bytes1(v));
        assertEq(ecrecover(DIGEST, v, bytes32(_slice(sig, 0, 32)), twinS), TEST_SIGNER, "raw ecrecover accepts the twin");
        assertEq(VerdictVerifier.recover(DIGEST, twin), address(0), "the verifier refuses it");
    }

    function test_otherFormsAreRefused() public pure {
        assertEq(VerdictVerifier.recover(DIGEST, _slice(SIG, 0, 64)), address(0), "64 bytes");
        bytes memory v0 = bytes.concat(_slice(SIG, 0, 64), bytes1(0));
        assertEq(VerdictVerifier.recover(DIGEST, v0), address(0), "v = 0");
    }

    function test_allowsBuyOnItsChainInItsWindow() public {
        vmc.chainId(8453);
        vm.warp(1800000100);
        assertTrue(VerdictVerifier.allowsBuy(_nv(), _sign(_nv()), TEST_SIGNER, TOKEN, NONCE), "valid on Base");
    }

    function test_crossChainReplayFails() public {
        vmc.chainId(4663);
        vm.warp(1800000100);
        assertFalse(VerdictVerifier.allowsBuy(_nv(), _sign(_nv()), TEST_SIGNER, TOKEN, NONCE), "a Base statement on Robinhood Chain");
    }

    function test_tamperExpiryAndExpectationsFail() public {
        vmc.chainId(8453);
        vm.warp(1800000100);
        VerdictVerifier.Verdict memory v = _nv();
        v.blockNumber += 1;
        assertFalse(VerdictVerifier.allowsBuy(v, _sign(_nv()), TEST_SIGNER, TOKEN, NONCE), "a field changed");
        assertFalse(VerdictVerifier.allowsBuy(_nv(), _sign(_nv()), address(0xBEEF), TOKEN, NONCE), "another trusted key");
        assertFalse(VerdictVerifier.allowsBuy(_nv(), _sign(_nv()), TEST_SIGNER, address(0xCAFE), NONCE), "another token");
        vm.warp(1800000300 + 31);
        assertFalse(VerdictVerifier.allowsBuy(_nv(), _sign(_nv()), TEST_SIGNER, TOKEN, NONCE), "expired");
        vm.warp(1800000300 + 30);
        assertTrue(VerdictVerifier.allowsBuy(_nv(), _sign(_nv()), TEST_SIGNER, TOKEN, NONCE), "at the skew boundary");
    }

    /// The statement signed by the test key over Base's domain, low s.
    function _sign(VerdictVerifier.Verdict memory v) internal pure returns (bytes memory) {
        (uint8 pv, bytes32 r, bytes32 s) = vm.sign(TEST_PK, VerdictVerifier.digest(v, 8453));
        if (uint256(s) > N / 2) {
            s = bytes32(N - uint256(s));
            pv = pv == 27 ? 28 : 27;
        }
        return abi.encodePacked(r, s, pv);
    }

    function _allows(VerdictVerifier.Verdict memory v) internal view returns (bool) {
        if (v.requestNonce == bytes32(0)) v.requestNonce = NONCE; // a statement for this request
        return VerdictVerifier.allowsBuy(v, _sign(v), TEST_SIGNER, TOKEN, NONCE);
    }

    function test_theTestKeyIsTheVectorsSigner() public pure {
        assertEq(vm.addr(TEST_PK), TEST_SIGNER, "seed");
    }

    function test_anUnsetKeyAllowsNothing() public {
        vmc.chainId(8453);
        vm.warp(1800000100);
        VerdictVerifier.Verdict memory v = _vector();
        v.keyId = address(0);
        // A signature ecrecover cannot use: recover gives address(0), which must never match an unset key.
        assertFalse(VerdictVerifier.allowsBuy(v, _slice(SIG, 0, 64), address(0), TOKEN, bytes32(0)), "zero key, 64-byte signature");
        assertFalse(VerdictVerifier.allowsBuy(v, new bytes(65), address(0), TOKEN, bytes32(0)), "zero key, zero signature");
    }

    /// Audit 18.12, item 8: a statement is bound to one request of one consumer through its nonce.
    function test_theNonceBindsTheStatementToOneRequest() public {
        vmc.chainId(8453);
        vm.warp(1800000100);
        VerdictVerifier.Verdict memory v = _nv();
        bytes memory sig = _sign(v);
        assertTrue(VerdictVerifier.allowsBuy(v, sig, TEST_SIGNER, TOKEN, NONCE), "its own request");
        assertFalse(VerdictVerifier.allowsBuy(v, sig, TEST_SIGNER, TOKEN, keccak256("another request")), "another consumer's or request's nonce");
        // A statement made without a nonce (requestNonce zero) binds to nothing, so it is never accepted.
        VerdictVerifier.Verdict memory open = _buyVector();
        assertFalse(VerdictVerifier.allowsBuy(open, _sign(open), TEST_SIGNER, TOKEN, bytes32(0)), "no nonce, no buy");
    }

    function test_nonceHelperBindsConsumerAndBuyer() public view {
        bytes32 a = VerdictVerifier.consumerNonce(address(this), address(0xB0), 1);
        assertTrue(a != VerdictVerifier.consumerNonce(address(0xC1), address(0xB0), 1), "another consumer");
        assertTrue(a != VerdictVerifier.consumerNonce(address(this), address(0xB1), 1), "another buyer");
        assertTrue(a != VerdictVerifier.consumerNonce(address(this), address(0xB0), 2), "another request");
    }

    function test_resignedBuyAllowedStillAllows() public {
        vmc.chainId(8453);
        vm.warp(1800000100);
        assertTrue(_allows(_buyVector()), "buy_allowed re-signed here");
    }

    /// The issuer's list alone never allows a buy: issuer_listed carries check_before_buy, not buy_ok.
    function test_issuerListedAloneAllowsNoBuy() public {
        vmc.chainId(8453);
        vm.warp(1800000100);
        assertFalse(_allows(_vector()), "issuer_listed, check_before_buy");
    }

    function test_everyRuleRefusesEvenWhenSigned() public {
        vmc.chainId(8453);
        vm.warp(1800000100);
        VerdictVerifier.Verdict memory v;
        v = _buyVector(); v.notice = string.concat(VerdictVerifier.NOTICE, " ");
        assertFalse(_allows(v), "notice");
        v = _buyVector(); v.listStale = true;
        assertFalse(_allows(v), "listStale");
        v = _buyVector(); v.lists[1].stale = true;
        assertFalse(_allows(v), "one list stale");
        v = _buyVector(); v.lists = new VerdictVerifier.ListRead[](0);
        assertFalse(_allows(v), "no list read");
        v = _buyVector(); v.verdict = 3;
        assertFalse(_allows(v), "impostor");
        v = _buyVector(); v.verdict = 4;
        assertFalse(_allows(v), "unknown");
        v = _buyVector(); v.action = 2;
        assertFalse(_allows(v), "do_not_buy");
        v = _buyVector(); v.coverageVerdict = 2;
        assertFalse(_allows(v), "coverage none");
        v = _buyVector(); v.expiresAt = v.issuedAt;
        assertFalse(_allows(v), "no life");
        v = _buyVector(); v.expiresAt = v.issuedAt + 301;
        assertFalse(_allows(v), "TTL 301");
        v = _buyVector(); v.expiresAt = v.issuedAt + 300;
        assertTrue(_allows(v), "TTL 300");
    }

    function test_issuedInTheFutureByMoreThanTheSkew() public {
        vmc.chainId(8453);
        VerdictVerifier.Verdict memory v = _buyVector();
        vm.warp(uint256(v.issuedAt) - 31);
        assertFalse(_allows(v), "issued 31 s ahead");
        vm.warp(uint256(v.issuedAt) - 30);
        assertTrue(_allows(v), "issued 30 s ahead");
    }

    function _slice(bytes memory b, uint256 from, uint256 len) internal pure returns (bytes memory out) {
        out = new bytes(len);
        for (uint256 i = 0; i < len; i++) out[i] = b[from + i];
    }
}

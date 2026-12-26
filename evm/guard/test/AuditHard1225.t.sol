// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// Hard audit of 25.12 (PosGuard, IPosGuard, IssuerInterfaces, the three examples). The review itself is in the owner's
// local report folder, not in git.
//
// Two kinds of test live here:
//   AuditHard1225Proofs   each test states the property the audit asks for. They failed on the code the audit read and
//                         pass on the fixed code (M-1, M-2, L-2). L-1 is a design the owner keeps (no admin, no durable
//                         denylist): its test states the current behaviour as a KNOWN LIMIT, and passes.
//   everything else       regression fuzz and invariant tests for the core properties.

import {Base} from "./utils/Base.sol";
import {Fixture} from "./utils/Fixture.sol";
import {PosGuard} from "../src/PosGuard.sol";
import {IPosGuard} from "../src/IPosGuard.sol";
import {GuardedVault} from "../src/examples/GuardedVault.sol";
import {PosGuardHook, PoolKey, SwapParams, ModifyLiquidityParams} from "../src/examples/PosGuardHook.sol";
import {VerdictVerifier} from "../src/examples/VerdictVerifier.sol";
import {MockB20Token, MockPausableToken, MockERC20} from "./mocks/Mocks.sol";

// ---------------------------------------------------------------------------------------------------------- mocks

/// A beacon with an upgrade switch, as Dinari's dShare beacon is (an OpenZeppelin UpgradeableBeacon with one owner).
contract DShareBeaconMock {
    address public implementation;

    constructor(address i) {
        implementation = i;
    }

    function upgradeTo(address i) external {
        implementation = i;
    }
}

/// A dShare as Dinari deploys it: a BeaconProxy that delegates every call to the beacon's implementation.
contract DShareProxyMock {
    DShareBeaconMock internal immutable BEACON;

    constructor(address b) {
        BEACON = DShareBeaconMock(b);
    }

    fallback() external payable {
        address i = BEACON.implementation();
        assembly {
            calldatacopy(0, 0, calldatasize())
            let r := delegatecall(gas(), i, 0, calldatasize(), 0, 0)
            returndatacopy(0, 0, returndatasize())
            switch r
            case 0 { revert(0, returndatasize()) }
            default { return(0, returndatasize()) }
        }
    }
}

contract DShareImplV1 {
    function paused() external pure returns (bool) {
        return false;
    }
}

/// New code behind the same beacon: still answers paused() = false, and lets anyone take any holder's balance.
contract DShareImplRogue {
    function paused() external pure returns (bool) {
        return false;
    }

    function take(address, uint256) external pure returns (bool) {
        return true;
    }
}

/// An ERC-20 whose transfers revert while the issuer has it paused (as a Robinhood token or a B20 with TRANSFER paused).
contract PausingERC20 {
    uint8 public constant decimals = 18;
    bool public paused;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function setPaused(bool p) external {
        paused = p;
    }

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
    }

    function approve(address s, uint256 v) external returns (bool) {
        allowance[msg.sender][s] = v;
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        require(!paused, "paused");
        balanceOf[msg.sender] -= v;
        balanceOf[to] += v;
        return true;
    }

    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        require(!paused, "paused");
        allowance[f][msg.sender] -= v;
        balanceOf[f] -= v;
        balanceOf[to] += v;
        return true;
    }
}

/// A contract that answers every issuer question the way a listed, unpaused token would: a malicious token whose view
/// functions all say "yes". It is not in any pinned factory's answer, so it must never be ok.
contract YesMan {
    function paused() external pure returns (bool) {
        return false;
    }

    function isPaused(uint8) external pure returns (bool) {
        return false;
    }

    function policyId(bytes32) external pure returns (uint64) {
        return 0;
    }

    function isB20Initialized(address) external pure returns (bool) {
        return true;
    }

    function isB20(address) external pure returns (bool) {
        return true;
    }

    function getB20Address(uint8, address, bytes32) external view returns (address) {
        return address(this);
    }

    function tokenAddress(bytes32) external view returns (address) {
        return address(this);
    }

    function isTokenDShare(address) external pure returns (bool) {
        return true;
    }

    function implementation() external view returns (address) {
        return address(this);
    }

    function decimals() external pure returns (uint8) {
        return 18;
    }
}

// ---------------------------------------------------------------------------------------------------------- proofs

/// Each test states what the audit asks for (L-1: what the code does, a known limit).
contract AuditHard1225Proofs is Fixture {
    address internal constant ALICE = address(0xA11CE);

    // ---------------------------------------------------------------- M-1: a new identity is acquirable at once
    /// A token the pinned Coinbase factory created in this very block is ok in this very block. A creation key of the
    /// factory (one account, per the 18.12 fork read) that is stolen makes a look-alike that every hooked pool and
    /// vault accepts before any halter can react. Robinhood's code gets a 24-hour cooldown; a new identity gets none.
    function test_M1_coinbaseTokenCreatedThisBlockIsNotYetAcquirable() public {
        bytes32 salt = bytes32(uint256(0xBAD));
        address t = b20.markCreated(0, cbFactory, salt);
        vm.etch(t, type(MockB20Token).runtimeCode);
        guard.anchorCoinbase(t, salt);
        assertFalse(_ok(t), "a token created this block is acquirable before any cooldown");
    }

    /// The Robinhood factory's map moved the anchored id to another token: the new token is ok at once.
    function test_M1_robinhoodRemappedIdIsNotYetAcquirable() public {
        MockPausableToken fresh = new MockPausableToken();
        rhFactory.set(RH_ID, address(fresh));
        guard.anchorRobinhood(RH_ID);
        assertFalse(_ok(address(rhToken)), "control: the old token is not listed any more");
        assertFalse(_ok(address(fresh)), "a token remapped this block is acquirable before any cooldown");
    }

    /// Dinari has no anchor at all: the factory's live answer lists a new token in the block it says so.
    function test_M1_dinariNewDShareIsNotYetAcquirable() public {
        MockPausableToken fresh = new MockPausableToken();
        dshares.set(address(fresh), true);
        assertFalse(_ok(address(fresh)), "a dShare listed this block is acquirable before any cooldown");
    }

    // ---------------------------------------------------------------- M-2: Dinari code changes are not watched
    /// dShares are BeaconProxies (Base mainnet, read 25.12), as Robinhood's tokens are. New code behind Robinhood's
    /// beacon reads CODE_CHANGED for CODE_COOLDOWN; new code behind Dinari's beacon reads nothing at all.
    /// The dShare runs on the beacon PosGuard pins as DSHARE_BEACON (the fixture's), as every real dShare runs on Dinari's.
    function test_M2_dinariBeaconUpgradeIsVisible() public {
        address ds = address(new DShareProxyMock(address(dsBeacon)));
        dshares.set(ds, true);
        guard.anchorDinari(ds);
        _mature();
        assertTrue(_ok(ds), "control: listed and ok");

        // Control: the same event on Robinhood's beacon is visible.
        rhBeacon.upgradeTo(address(0xBEEF));
        assertTrue(_flags(address(rhToken)) & guard.CODE_CHANGED() != 0, "control: Robinhood code change seen");

        dsBeacon.upgradeTo(address(new DShareImplRogue()));
        assertFalse(_ok(ds), "new code behind every dShare reads ok, with no cooldown");
    }

    // ---------------------------------------------------------------- L-1: no durable refusal (KNOWN LIMIT)
    /// KNOWN LIMIT, kept by the owner (no admin key, no denylist): a token the issuer's factory still vouches for (a
    /// retired Coinbase token can never be un-created; a look-alike made with a stolen creation key that outlived its
    /// IDENTITY_COOLDOWN) is refused only by halts renewed at least every MAX_LEASE. When the halter stops renewing and
    /// the beater keeps beating, it is acquirable again once the last lease ends. docs/guard-registry.md says so.
    function test_L1_aRefusalLastsOnlyAsLongAsItsLeases() public {
        uint32 lease = guard.MAX_LEASE();
        vm.prank(HALTER_A);
        guard.halt(_one(address(cbToken)), 7, lease);
        assertFalse(_ok(address(cbToken)), "halted");
        vm.warp(block.timestamp + lease - 1);
        _beat();
        assertFalse(_ok(address(cbToken)), "still halted in the lease's last second");
        vm.warp(block.timestamp + 1);
        _beat(); // the beater keeps running; the halter host is down
        assertTrue(_ok(address(cbToken)), "the refusal lapsed with the halter's last lease (known limit)");
    }

    // ---------------------------------------------------------------- L-2: ERC-4626 max* ignore a shut exit
    /// ERC-4626: maxWithdraw / maxRedeem MUST return 0 when withdrawals are disabled, even temporarily. While the issuer
    /// has the stock paused every exit reverts, yet both answer the full balance, so a router that trusts them reverts.
    function test_L2_maxWithdrawIsZeroWhileTheExitReverts() public {
        PausingERC20 s = new PausingERC20();
        bytes32 id = bytes32(uint256(0xC0DE));
        rhFactory.set(id, address(s));
        guard.anchorRobinhood(id);
        _mature();
        GuardedVault v = new GuardedVault(guard, address(s), "Guarded", "gSTK");
        s.mint(ALICE, 10e18);
        vm.startPrank(ALICE);
        s.approve(address(v), type(uint256).max);
        v.deposit(10e18, ALICE);
        vm.stopPrank();

        s.setPaused(true);
        assertTrue(_flags(address(s)) & guard.PAUSED() != 0, "control: the guard sees the pause");
        vm.prank(ALICE);
        vm.expectRevert(GuardedVault.TransferFailed.selector);
        v.withdraw(1e18, ALICE, ALICE);
        assertEq(v.maxWithdraw(ALICE), 0, "maxWithdraw while every withdrawal reverts");
        assertEq(v.maxRedeem(ALICE), 0, "maxRedeem while every redemption reverts");
    }
}

// ---------------------------------------------------------------------------------------------------------- regressions

/// Core properties, fuzzed. All pass on the code as it stands.
contract AuditHard1225Regressions is Fixture {
    YesMan internal yes;

    function setUp() public override {
        super.setUp();
        yes = new YesMan();
    }

    function _listedSet(address t) internal view returns (bool) {
        return t == address(rhToken) || t == address(cbToken) || t == address(dsToken);
    }

    /// A non-issuer address is never ok, and never listed.
    function testFuzz_nonIssuerAddressIsNeverOk(address t) public view {
        vm.assume(!_listedSet(t));
        (bool ok, uint256 flags,,) = guard.check(t, type(uint32).max);
        assertFalse(ok, "a non-issuer address is ok");
        assertTrue(flags & guard.NOT_LISTED() != 0, "not flagged NOT_LISTED");
        (bool listed,) = guard.isIssuerToken(t);
        assertFalse(listed, "a non-issuer address is listed");
    }

    /// A token whose every view function answers like a listed, unpaused one is still never ok, and cannot be anchored.
    function test_yesManTokenIsNeverListed() public {
        assertFalse(_ok(address(yes)), "yes-man ok");
        vm.expectRevert(abi.encodeWithSelector(IPosGuard.NotFromIssuerFactory.selector, address(yes)));
        guard.anchorCoinbase(address(yes), CB_SALT);
        (bool listed,) = guard.isIssuerToken(address(yes));
        assertFalse(listed, "yes-man listed");
    }

    /// Anchoring a random (token, salt) or a random id never lists anything the issuer did not create.
    function testFuzz_anchorWithAnyKeyListsOnlyTheIssuersToken(address t, bytes32 salt, bytes32 id) public {
        vm.assume(salt != CB_SALT && id != RH_ID);
        try guard.anchorCoinbase(t, salt) {
            fail("anchored a token the factory did not create");
        } catch {}
        try guard.anchorRobinhood(id) {
            fail("anchored an id the factory does not map");
        } catch {}
        assertEq(guard.anchorKey(address(cbToken)), CB_SALT, "the real anchor moved");
        assertEq(guard.anchorKey(address(rhToken)), RH_ID, "the real anchor moved");
        if (!_listedSet(t)) assertFalse(_ok(t), "listed by an anchor attempt");
    }

    /// Anchor front-running: an attacker who anchors first with the wrong salt or id cannot lock the real token out.
    function testFuzz_frontRunAnchorCannotLockOut(bytes32 wrongSalt) public {
        bytes32 salt = bytes32(uint256(0x777));
        vm.assume(wrongSalt != salt);
        address t = b20.markCreated(0, cbFactory, salt);
        vm.etch(t, type(MockB20Token).runtimeCode);
        try guard.anchorCoinbase(t, wrongSalt) {
            fail("a wrong salt anchored");
        } catch {}
        guard.anchorCoinbase(t, salt);
        _mature();
        assertTrue(_ok(t), "the real token is anchored after the attempt");
    }

    /// Starving the anchoring call of gas cannot make the stored proof's read fail and so displace a valid anchor: the
    /// read is capped at READ_GAS, so a frame too poor to finish it is too poor to write.
    function testFuzz_gasStarvationCannotDisplaceAValidAnchor(uint256 g) public {
        bytes32 id2 = bytes32(uint256(0xA2));
        rhFactory.set(id2, address(rhToken)); // a second id for the same token
        g = 21_000 + (g % 400_000);
        (bool success,) = address(guard).call{gas: g}(abi.encodeCall(guard.anchorRobinhood, (id2)));
        success; // either outcome; the anchor must not move
        assertEq(guard.anchorKey(address(rhToken)), RH_ID, "a valid anchor was displaced");
    }

    /// Any one issuer source that cannot be read keeps the tokens that depend on it out of "ok".
    function testFuzz_anUnreadableSourceIsNeverOk(uint8 which) public {
        which = which % 7;
        address t;
        if (which == 0) { rhFactory.setBroken(true); t = address(rhToken); }
        else if (which == 1) { rhBeacon.setBroken(true); t = address(rhToken); }
        else if (which == 2) { MockPausableToken(address(rhToken)).setBroken(true); t = address(rhToken); }
        else if (which == 3) { b20.setDerive(0, true); t = address(cbToken); }
        else if (which == 4) { cbToken.setBroken(true); t = address(cbToken); }
        else if (which == 5) { dshares.setBroken(true); t = address(dsToken); }
        else { dsToken.setBroken(true); t = address(dsToken); }
        (bool ok,,,) = guard.check(t, type(uint32).max);
        assertFalse(ok, "an unreadable source read as ok");
    }

    /// Calling check with too little gas never turns a not-ok token ok: every read that runs out fails closed.
    function testFuzz_limitedGasNeverOpensAClosedToken(uint256 g, uint8 kind) public {
        kind = kind % 4;
        address t;
        if (kind == 0) { rhToken.setPaused(true); t = address(rhToken); }
        else if (kind == 1) {
            vm.prank(HALTER_A);
            guard.halt(_one(address(cbToken)), 1, 1 hours);
            t = address(cbToken);
        } else if (kind == 2) {
            t = address(copycat);
        } else {
            rhBeacon.upgradeTo(address(0xC0DE));
            t = address(rhToken);
        }
        g = 2_000 + (g % 700_000);
        (bool success, bytes memory ret) = address(guard).staticcall{gas: g}(abi.encodeCall(guard.check, (t, 0)));
        if (success && ret.length >= 32) {
            bool ok = abi.decode(ret, (bool));
            assertFalse(ok, "too little gas opened a closed token");
        }
    }

    /// The roles' bookkeeping loops cannot outgrow a block: a round is written in one call, and writing an account
    /// costs far more than reading it back when the round ends. A large round still hands the guardian over.
    function test_largeRoundStillHandsTheGuardianOver() public {
        address[] memory many = new address[](300);
        for (uint256 i; i < many.length; ++i) many[i] = address(uint160(0x10000 + i));
        bytes32 halter = guard.HALTER();
        vm.prank(GUARDIAN);
        uint256 g0 = gasleft();
        guard.proposeRoles(halter, many);
        uint256 write = g0 - gasleft();
        vm.prank(GUARDIAN);
        guard.proposeGuardian(address(0x6B));
        vm.warp(block.timestamp + guard.GRANT_DELAY());
        vm.prank(address(0x6B));
        g0 = gasleft();
        guard.acceptGuardian();
        uint256 read = g0 - gasleft();
        assertEq(guard.guardian(), address(0x6B), "handed over");
        assertTrue(read * 4 < write, "ending a round costs a fraction of writing it");
    }
}

/// The hook refuses every swap that pays the stock out of a not-ok pool, and never a sale or a removal.
contract AuditHard1225Hook is Fixture {
    address internal constant POOL_MANAGER = address(0x9000);
    MockERC20 internal usdc;
    PosGuardHook internal hook;

    function setUp() public override {
        super.setUp();
        usdc = new MockERC20();
        bytes memory init = abi.encodePacked(
            type(PosGuardHook).creationCode, abi.encode(guard, POOL_MANAGER, address(usdc), address(0), false)
        );
        bytes32 codeHash = keccak256(init);
        uint160 mask = (1 << 14) - 1;
        uint160 flags = (1 << 13) | (1 << 11) | (1 << 7);
        for (uint256 s;; ++s) {
            address a = address(
                uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), bytes32(s), codeHash))))
            );
            if (uint160(a) & mask == flags) {
                hook = new PosGuardHook{salt: bytes32(s)}(guard, POOL_MANAGER, address(usdc), address(0), false);
                break;
            }
        }
    }

    function testFuzz_directionRule(bool zeroForOne, int256 amount, int256 delta, uint8 kind) public {
        vm.assume(amount != 0);
        kind = kind % 4;
        address stock = address(rhToken);
        if (kind == 0) {
            vm.prank(HALTER_A);
            guard.halt(_one(stock), 1, 1 hours);
        } else if (kind == 1) {
            vm.warp(block.timestamp + guard.MAX_STALENESS() + 1);
        } else if (kind == 2) {
            rhToken.setPaused(true);
        } else {
            stock = address(copycat);
        }
        (address c0, address c1) = stock < address(usdc) ? (stock, address(usdc)) : (address(usdc), stock);
        PoolKey memory k = PoolKey(c0, c1, 3000, 60, address(hook));
        address paidOut = zeroForOne ? c1 : c0;
        vm.startPrank(POOL_MANAGER);
        if (paidOut == stock) vm.expectPartialRevert(IPosGuard.NotAcquirable.selector);
        hook.beforeSwap(address(this), k, SwapParams(zeroForOne, amount, 0), "");
        ModifyLiquidityParams memory p;
        p.liquidityDelta = delta;
        if (delta > 0) vm.expectPartialRevert(IPosGuard.NotAcquirable.selector);
        hook.beforeAddLiquidity(address(this), k, p, "");
        vm.stopPrank();
    }
}

/// Signature forms the verifier must refuse, whatever the digest.
contract AuditHard1225Verdict is Base {
    uint256 internal constant N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141;
    uint256 internal constant HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    function testFuzz_malleableTwinAndBadVRefused(uint256 pk, bytes32 d, uint8 badV) public pure {
        pk = 1 + (pk % (N - 1));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, d);
        address signer = vm.addr(pk);
        assertEq(VerdictVerifier.recover(d, abi.encodePacked(r, s, v)), signer, "the canonical form recovers");
        bytes32 twinS = bytes32(N - uint256(s));
        uint8 twinV = v == 27 ? 28 : 27;
        assertTrue(uint256(twinS) > HALF_N, "twin is high-s");
        assertEq(VerdictVerifier.recover(d, abi.encodePacked(r, twinS, twinV)), address(0), "high-s twin accepted");
        vm.assume(badV != 27 && badV != 28);
        assertEq(VerdictVerifier.recover(d, abi.encodePacked(r, s, badV)), address(0), "bad v accepted");
        assertEq(VerdictVerifier.recover(d, abi.encodePacked(r, s)), address(0), "64-byte form accepted");
        assertEq(VerdictVerifier.recover(d, abi.encodePacked(bytes32(0), s, v)), address(0), "r = 0 accepted");
    }
}

// ---------------------------------------------------------------------------------------------------------- vault invariant

contract VaultHandler1225 is Base {
    GuardedVault internal immutable v;
    MockERC20 internal immutable s;
    address[] internal actors;

    uint256 public totalIn;
    uint256 public totalOut;
    uint256 public donated;
    uint256 public calls;

    constructor(GuardedVault v_, MockERC20 s_, address[] memory actors_) {
        (v, s) = (v_, s_);
        actors = actors_;
        for (uint256 i; i < actors_.length; ++i) {
            s_.mint(actors_[i], 1e30);
            vm.prank(actors_[i]);
            s_.approve(address(v_), type(uint256).max);
        }
    }

    function _who(uint256 a) internal view returns (address) {
        return actors[a % actors.length];
    }

    function _b(uint256 x, uint256 hi) internal pure returns (uint256) {
        return hi == 0 ? 0 : x % (hi + 1);
    }

    function deposit(uint256 a, uint256 amt) external {
        calls++;
        address who = _who(a);
        amt = _b(amt, 1e27);
        uint256 before = s.balanceOf(who);
        vm.prank(who);
        try v.deposit(amt, who) {
            totalIn += before - s.balanceOf(who);
        } catch {}
    }

    function mint(uint256 a, uint256 shares) external {
        calls++;
        address who = _who(a);
        shares = _b(shares, 1e45);
        uint256 before = s.balanceOf(who);
        vm.prank(who);
        try v.mint(shares, who) {
            totalIn += before - s.balanceOf(who);
        } catch {}
    }

    function withdraw(uint256 a, uint256 b, uint256 amt) external {
        calls++;
        address owner = _who(a);
        address to = _who(b);
        amt = _b(amt, v.maxWithdraw(owner));
        uint256 before = s.balanceOf(to);
        vm.prank(owner);
        try v.withdraw(amt, to, owner) {
            totalOut += s.balanceOf(to) - before;
        } catch {}
    }

    function redeem(uint256 a, uint256 b, uint256 shares) external {
        calls++;
        address owner = _who(a);
        address to = _who(b);
        shares = _b(shares, v.balanceOf(owner));
        uint256 before = s.balanceOf(to);
        vm.prank(owner);
        try v.redeem(shares, to, owner) {
            totalOut += s.balanceOf(to) - before;
        } catch {}
    }

    function moveShares(uint256 a, uint256 b, uint256 shares) external {
        calls++;
        address from = _who(a);
        shares = _b(shares, v.balanceOf(from));
        vm.prank(from);
        try v.transfer(_who(b), shares) {} catch {}
    }

    function donate(uint256 a, uint256 amt) external {
        calls++;
        address who = _who(a);
        amt = _b(amt, 1e24);
        vm.prank(who);
        s.transfer(address(v), amt);
        donated += amt;
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function actor(uint256 i) external view returns (address) {
        return actors[i];
    }
}

/// The vault never pays out more than came in (deposits plus donations), its balance is exactly what came in less what
/// went out, and the holders' claims never exceed what it holds.
contract AuditHard1225VaultInvariants is Fixture {
    GuardedVault internal vault;
    MockERC20 internal stock;
    VaultHandler1225 internal handler;

    function setUp() public override {
        super.setUp();
        stock = new MockERC20();
        dshares.set(address(stock), true);
        guard.anchorDinari(address(stock));
        _mature();
        vault = new GuardedVault(guard, address(stock), "Guarded", "gSTK");
        address[] memory actors = new address[](4);
        (actors[0], actors[1], actors[2], actors[3]) = (address(0xA11CE), address(0xB0B), address(0xCA7), address(0xD06));
        handler = new VaultHandler1225(vault, stock, actors);
    }

    function targetContracts() public view returns (address[] memory t) {
        t = new address[](1);
        t[0] = address(handler);
    }

    /// The handler really moves money (its calls swallow reverts, so check one path by hand).
    function test_handlerMovesMoney() public {
        handler.deposit(0, 1e18);
        handler.withdraw(0, 1, 5e17);
        handler.mint(1, 1e36);
        handler.redeem(1, 0, 1e35);
        assertTrue(handler.totalIn() > 1e18 && handler.totalOut() > 5e17, "no money moved");
    }

    function invariant_neverPaysOutMoreThanCameIn() public view {
        assertTrue(handler.totalOut() <= handler.totalIn() + handler.donated(), "paid out more than came in");
    }

    function invariant_balanceIsInLessOut() public view {
        assertEq(
            stock.balanceOf(address(vault)),
            handler.totalIn() + handler.donated() - handler.totalOut(),
            "vault balance differs from in - out"
        );
    }

    function invariant_claimsNeverExceedHoldings() public view {
        uint256 claims;
        for (uint256 i; i < handler.actorCount(); ++i) claims += vault.convertToAssets(vault.balanceOf(handler.actor(i)));
        assertTrue(claims <= vault.totalAssets(), "holders' claims exceed what the vault holds");
    }

    function invariant_sharesAddUp() public view {
        uint256 sum;
        for (uint256 i; i < handler.actorCount(); ++i) sum += vault.balanceOf(handler.actor(i));
        assertEq(sum, vault.totalSupply(), "balances do not add up to the supply");
    }
}

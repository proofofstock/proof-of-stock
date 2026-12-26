// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPosGuard} from "../IPosGuard.sol";

/// The two B20 reads the vault makes itself (PosGuard reads only the receiver scope).
interface IB20PolicyReads {
    function policyId(bytes32 scope) external view returns (uint64);
    function policyExists(uint64 policyId) external view returns (bool);
    function isAuthorized(uint64 policyId, address account) external view returns (bool);
}

/// The policy registry PosGuard is pinned to, so the vault asks the same one.
interface IPosGuardRegistry {
    function B20_POLICY_REGISTRY() external view returns (address);
}

interface IERC20Min {
    function decimals() external view returns (uint8);
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title GuardedVault (example)
/// @notice An ERC-4626 vault over one tokenized stock. Money in (deposit, mint) asks PosGuard first and is refused
///         when the stock is not acquirable, or when the issuer's own rule blocks the share receiver or cannot be read
///         (Robinhood's blocklist, a B20 receiver policy); maxDeposit and maxMint answer 0 then. Dinari publishes no
///         receiver rule PosGuard reads, so for a dShare the receiver is not checked here and the dShare's own transfer
///         rules apply when the stock leaves the vault. Previews quote regardless, as ERC-4626 asks.
///         Money out (withdraw, redeem) is never gated by PosGuard, so a halt or a stale beat never traps a holder.
///         LIMITS MATCH THE PATHS (ERC-4626, hard audit of 25.12, L-2): maxWithdraw and maxRedeem answer 0 while an exit
///         would revert for a reason the vault can read (the issuer pauses the stock or its pause or identity cannot be
///         read, or the issuer's rule stops the vault sending it), and maxDeposit and maxMint answer 0 while an entry would (the
///         guard refuses, the issuer's rule blocks the share receiver or the vault as the stock's receiver, or the
///         vault could not exit). They read; they never gate the exit itself.
///         EXITS STILL NEED THE ISSUER: the vault is the sender and the caller of every transfer out, so an issuer
///         rule that stops the vault itself (a B20 sender or executor policy, Robinhood's blocklist, a dShare
///         restriction) stops withdrawals too. The constructor refuses a stock whose issuer rule does not let this
///         vault receive it (the receiver rule, the one PosGuard reads). For a B20 stock the vault also reads the
///         issuer's sender and executor policies for itself, at deploy and before every deposit: a vault the issuer
///         does not let send is not built, and takes no deposit while that holds or cannot be read (second review of
///         #649, item 4). That keeps new money out of a vault whose exit is shut; it cannot reopen the exit for money
///         already in, and nothing can stop the issuer changing its rules later. Robinhood's blocklist is one list
///         for sender and receiver, so the receiver check covers it. For a dShare the vault's exit is NOT checked:
///         Dinari publishes no rule PosGuard or the vault reads.
///         UNITS: assets are the token's raw units, as balanceOf and transfer count them. A B20 asset's multiplier (a
///         split) changes only its UI view (balanceOfUI, toUIAmount); raw balances and transfer amounts stay as they
///         are (Base's B20 specification, "Multipliers"), so the exact-credit check holds through a split. Shares are
///         not split-adjusted: show them through the token's toUIAmount, not as share counts.
///         Scope: the guard covers entering the vault. Shares are an ERC-20 of their own and move freely between
///         holders: a vault that must carry the issuer's recipient rule onto its shares gates share transfers itself.
/// @dev Example code: virtual shares (10^18) and one virtual asset against the first-depositor donation, a deposit
///      that would mint zero shares refused, the asset's credit checked to be exact, one lock over every entry and
///      exit. No fees.
contract GuardedVault {
    IPosGuard public immutable GUARD;
    address public immutable asset;

    string public name;
    string public symbol;
    /// FIRST-DEPOSITOR DONATION (audit of #649). Shares are priced as (totalSupply + 10^18) / (totalAssets + 1): an
    /// attacker who deposits first and donates D to the vault takes a victim's deposit a down to zero shares only once
    /// D exceeds about a * 10^18, and loses the donation doing it. Residual griefing: a donation of D strands up to
    /// D / 10^18 of a later deposit per share of rounding, which for any real stock is dust. With an offset of 1 (the
    /// earlier code) a donation equal to the victim's deposit stranded half of it.
    uint256 internal constant VIRTUAL_SHARES = 1e18;
    uint8 internal constant DECIMALS_OFFSET = 18;

    /// The asset's own decimals plus the offset: one raw unit of the asset is 10^18 raw units of shares at the start.
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares);
    event Withdraw(
        address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares
    );

    error TransferFailed();
    error ZeroShares();
    error ReceiverBlocked(address receiver);
    error ReceiverUnknown(address receiver);
    error VaultNotAuthorized(address vault);
    error NotAListedStock(address stock);
    /// The issuer's B20 sender or executor policy does not let this vault send the stock, or cannot be read.
    error VaultCannotExit(address vault);
    error Reentered();

    uint256 private _lock = 1;

    modifier nonReentrant() {
        if (_lock != 1) revert Reentered();
        _lock = 2;
        _;
        _lock = 1;
    }
    error ExceedsAllowance();
    error ExceedsBalance();

    constructor(IPosGuard guard, address stock, string memory name_, string memory symbol_) {
        GUARD = guard;
        asset = stock;
        name = name_;
        symbol = symbol_;
        decimals = IERC20Min(stock).decimals() + DECIMALS_OFFSET;
        // Where the issuer has a receiver rule, it must let this vault hold the stock (audit 18.12, item 5).
        // Only over a stock an issuer's factory vouches for: a "GuardedVault" over an impostor would carry a label
        // it has not earned, even though every deposit into it would revert (audit of #649, N4).
        (bool listed, uint8 issuer) = guard.isIssuerToken(stock);
        if (!listed) revert NotAListedStock(stock);
        if (issuer != DINARI) {
            (bool known, bool allowed) = guard.recipientAllowed(stock, address(this));
            if (!known || !allowed) revert VaultNotAuthorized(address(this));
        }
        if (issuer == COINBASE && !_canSend(guard, stock)) revert VaultCannotExit(address(this));
    }

    uint8 internal constant ROBINHOOD = 1;
    uint8 internal constant COINBASE = 2;
    uint8 internal constant DINARI = 3;
    /// PosGuard's PAUSED flag: the issuer paused the stock, or its pause could not be read.
    uint256 internal constant PAUSED = 8;
    /// PosGuard's IDENTITY_UNREADABLE flag: with NOT_LISTED, an issuer read that could have proven the stock failed.
    uint256 internal constant IDENTITY_UNREADABLE = 64;
    /// keccak256("TRANSFER_SENDER_POLICY"), against a transfer's `from`; keccak256("TRANSFER_EXECUTOR_POLICY"),
    /// against its msg.sender (docs.base.org, B20). Every exit is a transfer from the vault, made by the vault.
    bytes32 internal constant B20_SENDER_SCOPE = 0xb81736c875ab819dd97f59f2a6542cfb731ad52b4ae15a6f24df2fb02b0327f5;
    bytes32 internal constant B20_EXECUTOR_SCOPE = 0x10be5173aff2a44e748bd9acd8b19fe34689581398a9db7ba2fb671e786ff7d8;
    uint256 internal constant READ_GAS = 100_000;

    /// True only if both B20 policies are read and let this vault send. Policy 0 is the built-in "always allow".
    function _canSend(IPosGuard guard, address stock) internal view returns (bool) {
        address reg = IPosGuardRegistry(address(guard)).B20_POLICY_REGISTRY();
        return _scopeAllows(reg, stock, B20_SENDER_SCOPE) && _scopeAllows(reg, stock, B20_EXECUTOR_SCOPE);
    }

    function _scopeAllows(address reg, address stock, bytes32 scope) internal view returns (bool) {
        (bool ok, uint256 pid) = _word(stock, abi.encodeCall(IB20PolicyReads.policyId, (scope)));
        if (!ok || pid > type(uint64).max) return false;
        if (pid == 0) return true;
        uint256 yes;
        (ok, yes) = _word(reg, abi.encodeCall(IB20PolicyReads.policyExists, (uint64(pid))));
        if (!ok || yes != 1) return false;
        (ok, yes) = _word(reg, abi.encodeCall(IB20PolicyReads.isAuthorized, (uint64(pid), address(this))));
        return ok && yes == 1;
    }

    /// One capped static read answering exactly one word; anything else is a failed read.
    function _word(address target, bytes memory data) internal view returns (bool ok, uint256 w) {
        if (target == address(0)) return (false, 0);
        bytes memory ret;
        (ok, ret) = target.staticcall{gas: READ_GAS}(data);
        if (!ok || ret.length != 32) return (false, 0);
        w = abi.decode(ret, (uint256));
    }

    /// The exit gate for deposits: only a B20 stock has rules the vault can read about itself sending.
    function _exitOpen() internal view returns (bool) {
        (, uint8 issuer) = GUARD.isIssuerToken(asset);
        return issuer != COINBASE || _canSend(GUARD, asset);
    }

    // ---------------------------------------------------------------- accounting
    function totalAssets() public view returns (uint256) {
        return IERC20Min(asset).balanceOf(address(this));
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return _mulDiv(assets, totalSupply + VIRTUAL_SHARES, totalAssets() + 1, false);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return _mulDiv(shares, totalAssets() + 1, totalSupply + VIRTUAL_SHARES, false);
    }

    /// The issuer's rule for a receiver: 0 allowed, 1 blocked, 2 unknown. Unknown is refused (audit 18.12, item 3)
    /// except for a dShare, whose issuer has no receiver rule PosGuard reads.
    function _receiver(address receiver) internal view returns (uint8) {
        (bool known, bool allowed) = GUARD.recipientAllowed(asset, receiver);
        if (known) return allowed ? 0 : 1;
        (, uint8 issuer) = GUARD.isIssuerToken(asset);
        return issuer == DINARI ? 0 : 2;
    }

    /// An entry would pass _gate, and the stock's move into the vault would not be stopped by the issuer's receiver
    /// rule on the vault (read again here: the issuer can change it after the constructor checked it).
    function _open(address receiver) internal view returns (bool ok) {
        (ok,) = GUARD.isSafe(asset);
        ok = ok && _receiver(receiver) == 0 && _receiver(address(this)) == 0 && _exitOpen();
    }

    /// Reverts NotAcquirable, VaultCannotExit, VaultNotAuthorized, ReceiverBlocked or ReceiverUnknown.
    function _gate(address receiver) internal view {
        GUARD.requireAcquirable(asset);
        if (!_exitOpen()) revert VaultCannotExit(address(this));
        if (_receiver(address(this)) != 0) revert VaultNotAuthorized(address(this));
        uint8 r = _receiver(receiver);
        if (r == 1) revert ReceiverBlocked(receiver);
        if (r == 2) revert ReceiverUnknown(receiver);
    }

    /// An exit would revert for a reason the vault can read: the issuer has the stock paused (or its pause cannot be
    /// read), a B20's sender or executor policy stops the vault, or Robinhood's blocklist names the vault (or cannot
    /// be read). A dShare's own transfer rules are not read (Dinari publishes none PosGuard reads). A stock no issuer
    /// vouches for any more (a definite NOT_LISTED) is not judged here: its exit may still work, so the limits stay the
    /// balance. An identity that cannot be read is: its pause cannot be read either, so the limits are 0.
    /// PAUSED includes a B20 paused for MINT only, which does not stop a transfer out: 0 there underestimates, on purpose.
    function _exitShut() internal view returns (bool) {
        (, uint256 flags) = GUARD.isSafe(asset);
        if (flags & IDENTITY_UNREADABLE != 0) return true;
        (, uint8 issuer) = GUARD.isIssuerToken(asset);
        if (issuer == 0) return false;
        if (flags & PAUSED != 0) return true;
        if (issuer == COINBASE) return !_canSend(GUARD, asset);
        if (issuer == ROBINHOOD) return _receiver(address(this)) != 0;
        return false;
    }

    // ---------------------------------------------------------------- money in: gated
    function maxDeposit(address receiver) external view returns (uint256) {
        return _open(receiver) ? type(uint256).max : 0;
    }

    function maxMint(address receiver) external view returns (uint256) {
        return _open(receiver) ? type(uint256).max : 0;
    }

    function previewDeposit(uint256 assets) public view returns (uint256) {
        return convertToShares(assets);
    }

    function previewMint(uint256 shares) public view returns (uint256) {
        return _mulDiv(shares, totalAssets() + 1, totalSupply + VIRTUAL_SHARES, true);
    }

    function deposit(uint256 assets, address receiver) external nonReentrant returns (uint256 shares) {
        _gate(receiver);
        shares = previewDeposit(assets);
        if (shares == 0) revert ZeroShares();
        _pull(assets);
        _mint(receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
    }

    function mint(uint256 shares, address receiver) external nonReentrant returns (uint256 assets) {
        _gate(receiver);
        if (shares == 0) revert ZeroShares();
        assets = previewMint(shares);
        _pull(assets);
        _mint(receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
    }

    // ---------------------------------------------------------------- money out: never gated
    /// 0 while an exit would revert (_exitShut); a limit only, the exit itself is never gated.
    function maxWithdraw(address owner) external view returns (uint256) {
        return _exitShut() ? 0 : convertToAssets(balanceOf[owner]);
    }

    function maxRedeem(address owner) external view returns (uint256) {
        return _exitShut() ? 0 : balanceOf[owner];
    }

    function previewWithdraw(uint256 assets) public view returns (uint256) {
        return _mulDiv(assets, totalSupply + VIRTUAL_SHARES, totalAssets() + 1, true);
    }

    function previewRedeem(uint256 shares) public view returns (uint256) {
        return convertToAssets(shares);
    }

    function withdraw(uint256 assets, address receiver, address owner) external nonReentrant returns (uint256 shares) {
        shares = previewWithdraw(assets);
        _spend(owner, shares);
        _burn(owner, shares);
        _push(receiver, assets);
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
    }

    function redeem(uint256 shares, address receiver, address owner) external nonReentrant returns (uint256 assets) {
        assets = previewRedeem(shares);
        _spend(owner, shares);
        _burn(owner, shares);
        _push(receiver, assets);
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
    }

    // ---------------------------------------------------------------- shares (ERC-20)
    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        _spend(from, value);
        _move(from, to, value);
        return true;
    }

    function _spend(address owner, uint256 value) internal {
        if (msg.sender == owner) return;
        uint256 a = allowance[owner][msg.sender];
        if (a != type(uint256).max) {
            if (a < value) revert ExceedsAllowance();
            allowance[owner][msg.sender] = a - value;
        }
    }

    function _move(address from, address to, uint256 value) internal {
        if (balanceOf[from] < value) revert ExceedsBalance();
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }

    function _mint(address to, uint256 value) internal {
        totalSupply += value;
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }

    function _burn(address from, uint256 value) internal {
        if (balanceOf[from] < value) revert ExceedsBalance();
        balanceOf[from] -= value;
        totalSupply -= value;
        emit Transfer(from, address(0), value);
    }

    /// The vault must receive exactly what it prices: a token that credits less is refused.
    function _pull(uint256 assets) internal {
        uint256 before = totalAssets();
        (bool ok, bytes memory ret) =
            asset.call(abi.encodeCall(IERC20Min.transferFrom, (msg.sender, address(this), assets)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
        if (totalAssets() != before + assets) revert TransferFailed();
    }

    function _push(address to, uint256 assets) internal {
        (bool ok, bytes memory ret) = asset.call(abi.encodeCall(IERC20Min.transfer, (to, assets)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    /// floor or ceil of x * y / d with a 512-bit intermediate product (Remco Bloemen's method, as in OpenZeppelin's
    /// Math.mulDiv); reverts only when the result does not fit in 256 bits or d is 0.
    function _mulDiv(uint256 x, uint256 y, uint256 d, bool up) internal pure returns (uint256 r) {
        r = _mulDivDown(x, y, d);
        if (up && mulmod(x, y, d) != 0) r += 1;
    }

    function _mulDivDown(uint256 x, uint256 y, uint256 d) private pure returns (uint256 result) {
        unchecked {
            uint256 prod0 = x * y;
            uint256 prod1;
            assembly {
                let mm := mulmod(x, y, not(0))
                prod1 := sub(sub(mm, prod0), lt(mm, prod0))
            }
            if (prod1 == 0) return prod0 / d;
            require(d > prod1, "mulDiv overflow");
            uint256 remainder;
            assembly {
                remainder := mulmod(x, y, d)
                prod1 := sub(prod1, gt(remainder, prod0))
                prod0 := sub(prod0, remainder)
            }
            uint256 twos = d & (0 - d);
            assembly {
                d := div(d, twos)
                prod0 := div(prod0, twos)
                twos := add(div(sub(0, twos), twos), 1)
            }
            prod0 |= prod1 * twos;
            uint256 inverse = (3 * d) ^ 2;
            inverse *= 2 - d * inverse;
            inverse *= 2 - d * inverse;
            inverse *= 2 - d * inverse;
            inverse *= 2 - d * inverse;
            inverse *= 2 - d * inverse;
            inverse *= 2 - d * inverse;
            result = prod0 * inverse;
        }
    }
}

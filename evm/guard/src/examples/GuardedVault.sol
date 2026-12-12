// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPosGuard} from "../IPosGuard.sol";

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title GuardedVault (example)
/// @notice An ERC-4626 vault over one tokenized stock. Money in (deposit, mint) asks PosGuard first and is refused
///         when the stock is not acquirable, or when the issuer's own rule blocks the share receiver; maxDeposit and
///         maxMint answer 0 then. Previews quote regardless, as ERC-4626 asks. Money out (withdraw, redeem) is never
///         gated, so a halt or a blocklist never traps a holder.
///         Scope: the guard covers entering the vault. Shares are an ERC-20 of their own and move freely between
///         holders: a vault that must carry the issuer's recipient rule onto its shares gates share transfers itself.
/// @dev Example code: virtual shares and assets (offset 1) against the first-depositor inflation attack, a deposit
///      that would mint zero shares refused, the asset's credit checked to be exact, one lock over every entry and
///      exit. No fees.
contract GuardedVault {
    IPosGuard public immutable GUARD;
    address public immutable asset;

    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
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
    }

    // ---------------------------------------------------------------- accounting
    function totalAssets() public view returns (uint256) {
        return IERC20Min(asset).balanceOf(address(this));
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return _mulDiv(assets, totalSupply + 1, totalAssets() + 1, false);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return _mulDiv(shares, totalAssets() + 1, totalSupply + 1, false);
    }

    /// The issuer's rule for a receiver: refused only when it is known and says no (unknown is not a refusal: the
    /// issuer's own transfer still applies its rules on the way out).
    function _receiverBlocked(address receiver) internal view returns (bool) {
        (bool known, bool allowed) = GUARD.recipientAllowed(asset, receiver);
        return known && !allowed;
    }

    function _open(address receiver) internal view returns (bool ok) {
        (ok,) = GUARD.isSafe(asset);
        ok = ok && !_receiverBlocked(receiver);
    }

    /// Reverts NotAcquirable or ReceiverBlocked.
    function _gate(address receiver) internal view {
        GUARD.requireAcquirable(asset);
        if (_receiverBlocked(receiver)) revert ReceiverBlocked(receiver);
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
        return _mulDiv(shares, totalAssets() + 1, totalSupply + 1, true);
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
    function maxWithdraw(address owner) external view returns (uint256) {
        return convertToAssets(balanceOf[owner]);
    }

    function maxRedeem(address owner) external view returns (uint256) {
        return balanceOf[owner];
    }

    function previewWithdraw(uint256 assets) public view returns (uint256) {
        return _mulDiv(assets, totalSupply + 1, totalAssets() + 1, true);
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

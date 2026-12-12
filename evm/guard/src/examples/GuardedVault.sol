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
///         when the stock is not acquirable; maxDeposit and maxMint answer 0 and previewDeposit and previewMint revert
///         then, as ERC-4626 asks. Money out (withdraw, redeem) is never gated.
/// @dev Example code: virtual shares and assets (offset 1) against the first-depositor inflation attack; no fees.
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

    function _acquirable() internal view returns (bool ok) {
        (ok,) = GUARD.isSafe(asset);
    }

    // ---------------------------------------------------------------- money in: gated
    function maxDeposit(address) external view returns (uint256) {
        return _acquirable() ? type(uint256).max : 0;
    }

    function maxMint(address) external view returns (uint256) {
        return _acquirable() ? type(uint256).max : 0;
    }

    function previewDeposit(uint256 assets) public view returns (uint256) {
        GUARD.requireAcquirable(asset);
        return convertToShares(assets);
    }

    function previewMint(uint256 shares) public view returns (uint256) {
        GUARD.requireAcquirable(asset);
        return _mulDiv(shares, totalAssets() + 1, totalSupply + 1, true);
    }

    function deposit(uint256 assets, address receiver) external returns (uint256 shares) {
        shares = previewDeposit(assets); // reverts NotAcquirable
        _pull(assets);
        _mint(receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
    }

    function mint(uint256 shares, address receiver) external returns (uint256 assets) {
        assets = previewMint(shares); // reverts NotAcquirable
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

    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256 shares) {
        shares = previewWithdraw(assets);
        _spend(owner, shares);
        _burn(owner, shares);
        _push(receiver, assets);
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
    }

    function redeem(uint256 shares, address receiver, address owner) external returns (uint256 assets) {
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

    function _pull(uint256 assets) internal {
        (bool ok, bytes memory ret) =
            asset.call(abi.encodeCall(IERC20Min.transferFrom, (msg.sender, address(this), assets)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _push(address to, uint256 assets) internal {
        (bool ok, bytes memory ret) = asset.call(abi.encodeCall(IERC20Min.transfer, (to, assets)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _mulDiv(uint256 x, uint256 y, uint256 d, bool up) internal pure returns (uint256 r) {
        r = x * y / d;
        if (up && mulmod(x, y, d) != 0) r += 1;
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IPosGuard} from "../src/IPosGuard.sol";
import {GuardedVault} from "../src/examples/GuardedVault.sol";
import {PosGuardHook} from "../src/examples/PosGuardHook.sol";

/// The cheatcodes this script uses (Foundry's Vm at its fixed address), with no library dependency.
interface ExamplesVm {
    function envAddress(string calldata) external view returns (address);
    function startBroadcast(address) external;
    function stopBroadcast() external;
}

/// The two example consumers of the testnet PosGuard on Base Sepolia, TESTNET ONLY: GuardedVault over the test dShare,
/// and PosGuardHook (a Uniswap v4 hook) at a CREATE2 address that carries its permission flags. Deployment only: no pool
/// is created and no liquidity is added. Run through `scripts/deploy-testnet.mjs examples`, which reads the guard and
/// the test dShare from deployments/base-sepolia.json, passes the deployer's keystore to forge (this script never sees
/// a key) and adds an "examples" block to the record from forge's broadcast record.
///
/// Inputs (addresses only, never keys):
///   POS_DEPLOYER   sends the two transactions. Holds no role in either contract (neither has one).
///   POS_GUARD      the testnet PosGuard (deployments/base-sepolia.json, contracts.PosGuard).
///   POS_TESTDS     the test dShare (test_tokens.dinari_standin). The vault is over TESTDS, not TESTB20: a local fork
///                  cannot run the B20 precompile, so a vault over TESTB20 could not be simulated before sending.
///
/// Pins on Base Sepolia (each checked to have code before anything is sent):
///   POOL_MANAGER      Uniswap v4 PoolManager, from Uniswap's deployments page (developers.uniswap.org/contracts/v4/deployments).
///   WETH              the OP Stack predeploy WETH9.
///   USDC              Circle's Base Sepolia USDC (developers.circle.com/stablecoins/usdc-contract-addresses).
///   CREATE2_DEPLOYER  the canonical deterministic deployment proxy; it deploys `initCode` at
///                     keccak256(0xff ++ CREATE2_DEPLOYER ++ salt ++ keccak256(initCode))[12:].
contract DeployExamples {
    ExamplesVm internal constant VM = ExamplesVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 public constant BASE_SEPOLIA = 84532;
    address public constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    address public constant POOL_MANAGER = 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408;
    // The hook's quote assets: a pool is one stock against exactly one of these. WETH and USDC are the two quote assets
    // a tokenized stock is paired with on Base; both exist on Base Sepolia, so a test pool can be made against either.
    // Native ETH is never a quote side in the hook (it wants WETH), hence WETH and not address(0).
    address public constant WETH = 0x4200000000000000000000000000000000000006;
    address public constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    // Exits stay open: a halt never freezes a sale (the hook's default).
    bool public constant GATE_EXITS = false;

    /// BEFORE_INITIALIZE (1 << 13) | BEFORE_ADD_LIQUIDITY (1 << 11) | BEFORE_SWAP (1 << 7): the callbacks the hook
    /// implements, and the value its constructor requires of its address's low 14 bits.
    uint160 public constant HOOK_FLAGS = (1 << 13) | (1 << 11) | (1 << 7);
    uint160 public constant ALL_HOOK_MASK = (1 << 14) - 1;
    /// One address in 2^14 has exactly these bits, so a salt turns up in about 16k tries; 400k tries miss with
    /// probability below e^-24.
    uint256 public constant MAX_SALT_TRIES = 400_000;

    string public constant VAULT_NAME = "PosGuard testnet vault (TESTNET ONLY)";
    string public constant VAULT_SYMBOL = "tvTESTDS";
    uint8 internal constant DINARI = 3; // PosGuard's issuer id for a dShare

    struct Inputs {
        address deployer;
        address guard;
        address stock;
    }

    struct Deployed {
        GuardedVault vault;
        PosGuardHook hook;
        bytes32 salt;
    }

    error WrongChain(uint256 chainId);
    error ZeroInput(uint256 index);
    error NoCode(string what);
    error NotAListedDShare(address stock);
    error NoSalt();
    error Create2Failed();
    error PinMismatch(string what);

    function run() external returns (Deployed memory d) {
        d = deploy(
            Inputs({
                deployer: VM.envAddress("POS_DEPLOYER"),
                guard: VM.envAddress("POS_GUARD"),
                stock: VM.envAddress("POS_TESTDS")
            })
        );
    }

    function deploy(Inputs memory i) public returns (Deployed memory d) {
        if (block.chainid != BASE_SEPOLIA) revert WrongChain(block.chainid);
        checkInputs(i);

        bytes memory initCode = hookInitCode(i.guard);
        address predicted;
        (d.salt, predicted) = mineSalt(keccak256(initCode));

        VM.startBroadcast(i.deployer);
        d.vault = new GuardedVault(IPosGuard(i.guard), i.stock, VAULT_NAME, VAULT_SYMBOL);
        (bool ok, bytes memory ret) = CREATE2_DEPLOYER.call(abi.encodePacked(d.salt, initCode));
        VM.stopBroadcast();

        if (!ok || ret.length != 20 || address(bytes20(ret)) != predicted) revert Create2Failed();
        d.hook = PosGuardHook(predicted);
        verify(d, i);
    }

    /// Every address is given, and everything this deploy points at is a contract on this chain.
    function checkInputs(Inputs memory i) public view {
        if (i.deployer == address(0)) revert ZeroInput(0);
        if (i.guard == address(0)) revert ZeroInput(1);
        if (i.stock == address(0)) revert ZeroInput(2);
        if (i.guard.code.length == 0) revert NoCode("guard");
        if (i.stock.code.length == 0) revert NoCode("test dShare");
        if (POOL_MANAGER.code.length == 0) revert NoCode("pool manager");
        if (WETH.code.length == 0) revert NoCode("weth");
        if (USDC.code.length == 0) revert NoCode("usdc");
        if (CREATE2_DEPLOYER.code.length == 0) revert NoCode("create2 deployer");
        (bool listed, uint8 issuer) = IPosGuard(i.guard).isIssuerToken(i.stock);
        if (!listed || issuer != DINARI) revert NotAListedDShare(i.stock);
    }

    /// The hook's creation code with its constructor arguments: what the CREATE2 deployer runs.
    function hookInitCode(address guard) public pure returns (bytes memory) {
        return abi.encodePacked(
            type(PosGuardHook).creationCode, abi.encode(IPosGuard(guard), POOL_MANAGER, WETH, USDC, GATE_EXITS)
        );
    }

    function hookAddress(bytes32 salt, bytes32 initCodeHash) public pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), CREATE2_DEPLOYER, salt, initCodeHash)))));
    }

    /// The first salt from 0 up whose CREATE2 address has exactly HOOK_FLAGS in its low 14 bits and no code yet (so a
    /// rerun after an earlier deploy finds the next one instead of failing). One fixed 85-byte buffer: no memory growth.
    function mineSalt(bytes32 initCodeHash) public view returns (bytes32 salt, address hook) {
        bytes memory buf = abi.encodePacked(bytes1(0xff), CREATE2_DEPLOYER, bytes32(0), initCodeHash);
        for (uint256 s; s < MAX_SALT_TRIES; ++s) {
            bytes32 h;
            assembly ("memory-safe") {
                mstore(add(buf, 53), s) // bytes 21..52 of the buffer: the salt
                h := keccak256(add(buf, 32), 85)
            }
            address a = address(uint160(uint256(h)));
            if (uint160(a) & ALL_HOOK_MASK == HOOK_FLAGS && a.code.length == 0) return (bytes32(s), a);
        }
        revert NoSalt();
    }

    /// What was deployed is what was meant: every immutable read back from the contracts themselves.
    function verify(Deployed memory d, Inputs memory i) public view {
        GuardedVault v = d.vault;
        if (address(v.GUARD()) != i.guard) revert PinMismatch("vault guard");
        if (v.asset() != i.stock) revert PinMismatch("vault asset");
        if (keccak256(bytes(v.name())) != keccak256(bytes(VAULT_NAME))) revert PinMismatch("vault name");
        if (keccak256(bytes(v.symbol())) != keccak256(bytes(VAULT_SYMBOL))) revert PinMismatch("vault symbol");
        if (v.totalSupply() != 0) revert PinMismatch("vault supply");

        PosGuardHook h = d.hook;
        if (address(h).code.length == 0) revert PinMismatch("hook code");
        if (uint160(address(h)) & ALL_HOOK_MASK != HOOK_FLAGS || h.FLAGS() != HOOK_FLAGS) revert PinMismatch("hook flags");
        if (address(h.GUARD()) != i.guard) revert PinMismatch("hook guard");
        if (h.POOL_MANAGER() != POOL_MANAGER) revert PinMismatch("hook pool manager");
        if (h.QUOTE_A() != WETH) revert PinMismatch("hook quote a");
        if (h.QUOTE_B() != USDC) revert PinMismatch("hook quote b");
        if (h.GATE_EXITS() != GATE_EXITS) revert PinMismatch("hook gate exits");
    }
}

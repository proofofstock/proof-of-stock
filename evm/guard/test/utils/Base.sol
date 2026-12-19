// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

struct VmLog {
    bytes32[] topics;
    bytes data;
    address emitter;
}

/// The cheatcodes these suites use (Foundry's Vm at its fixed address), with no library dependency.
interface Vm {
    function warp(uint256) external;
    function roll(uint256) external;
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function expectRevert() external;
    function expectRevert(bytes4) external;
    function expectRevert(bytes calldata) external;
    function expectPartialRevert(bytes4) external;
    function etch(address, bytes calldata) external;
    function assume(bool) external pure;
    function addr(uint256) external pure returns (address);
    function sign(uint256, bytes32) external pure returns (uint8, bytes32, bytes32);
    function label(address, string calldata) external;
    function envOr(string calldata, bool) external view returns (bool);
    function envOr(string calldata, string calldata) external view returns (string memory);
    function createSelectFork(string calldata) external returns (uint256);
    function createSelectFork(string calldata, uint256) external returns (uint256);
    function skip(bool) external;
    function cool(address) external;
    function load(address, bytes32) external view returns (bytes32);
    function recordLogs() external;
    function chainId(uint256) external;
    function readFile(string calldata) external view returns (string memory);
    function parseJsonAddress(string calldata, string calldata) external pure returns (address);
    function keyExistsJson(string calldata, string calldata) external view returns (bool);
    function parseJsonBool(string calldata, string calldata) external pure returns (bool);
    function envOr(string calldata, address) external view returns (address);
    function getRecordedLogs() external returns (VmLog[] memory);
}

/// Assertions that revert with a message, and the log events forge prints with -vv.
abstract contract Base {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    event log(string);
    event log_named_uint(string key, uint256 val);
    event log_named_address(string key, address val);

    function fail(string memory why) internal pure {
        revert(string.concat("assertion failed: ", why));
    }

    function assertTrue(bool c, string memory why) internal pure {
        if (!c) fail(why);
    }

    function assertFalse(bool c, string memory why) internal pure {
        if (c) fail(why);
    }

    function assertEq(uint256 a, uint256 b, string memory why) internal pure {
        if (a != b) fail(string.concat(why, " (", _u(a), " != ", _u(b), ")"));
    }

    function assertEq(address a, address b, string memory why) internal pure {
        if (a != b) fail(why);
    }

    function assertEq(bytes32 a, bytes32 b, string memory why) internal pure {
        if (a != b) fail(why);
    }

    function _u(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        bytes memory b;
        while (v != 0) {
            b = abi.encodePacked(bytes1(uint8(48 + v % 10)), b);
            v /= 10;
        }
        return string(b);
    }
}

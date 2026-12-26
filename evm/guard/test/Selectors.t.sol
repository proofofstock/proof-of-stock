// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./utils/Base.sol";
import {
    IRHFactory,
    IRHBeacon,
    IBeacon,
    IPausable,
    IB20Factory,
    IB20Token,
    IB20PolicyRegistry,
    IDShareFactory
} from "../src/IssuerInterfaces.sol";

/// The selectors PosGuard calls are the ones the issuers' contracts answered on mainnet (read-only eth_call, 11-12.12).
/// A renamed function in src/IssuerInterfaces.sol would silently call nothing: these pins stop that.
contract SelectorPins is Base {
    function test_robinhood() public pure {
        assertEq(uint32(IRHFactory.tokenAddress.selector), 0x97bb3ce9, "factory map");
        assertEq(uint32(IRHBeacon.implementation.selector), 0x5c60da1b, "beacon implementation");
        assertEq(uint32(IRHBeacon.paused.selector), 0x5c975abb, "paused");
        assertEq(uint32(IRHBeacon.isBlocked.selector), 0xfbac3951, "isBlocked");
        assertEq(uint32(IPausable.paused.selector), 0x5c975abb, "token paused");
    }

    function test_base() public pure {
        assertEq(uint32(IB20Factory.isB20.selector), 0xfa19b927, "isB20");
        // On the identity path since 18.12 (isB20 alone is an address-range check); pinned since the audit of 25.12.
        assertEq(uint32(IB20Factory.isB20Initialized.selector), 0x6a45ba98, "isB20Initialized");
        assertEq(uint32(IB20Factory.getB20Address.selector), 0x8c30260f, "getB20Address");
        assertEq(uint32(IB20Token.isPaused.selector), 0xbc61e733, "isPaused");
        assertEq(uint32(IB20Token.policyId.selector), 0xdb3de624, "policyId");
        assertEq(uint32(IB20PolicyRegistry.policyExists.selector), 0x330f5637, "policyExists");
        assertEq(uint32(IB20PolicyRegistry.isAuthorized.selector), 0x55a1179e, "isAuthorized");
        assertEq(uint32(IDShareFactory.isTokenDShare.selector), 0x25f28f16, "isTokenDShare");
        assertEq(uint32(IDShareFactory.getDShareBeacon.selector), 0x5389be4b, "getDShareBeacon (not getWrappedDShareBeacon)");
        assertEq(uint32(IBeacon.implementation.selector), 0x5c60da1b, "dShare beacon implementation");
    }
}

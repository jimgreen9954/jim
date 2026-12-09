// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "forge-std/Test.sol";
import "../contracts/RedPerpTai.sol";

contract TaiPerpHashTest is Test {
    function testHash() public {
        RedPerpTai perp = new RedPerpTai(0xE51C19aE6E4261Ed329CC54F1120Cf0Ae09364Bd);
        emit log_named_bytes32("perp", keccak256(address(perp).code));
    }
}

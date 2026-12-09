// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "forge-std/Test.sol";
import "../contracts/RedNextTai.sol";

contract TaiSpotHashTest is Test {
    function testHash() public {
        RedNextTai spot = new RedNextTai(
            0x1b81D678ffb9C0263b24A97847620C99d213eB14,
            0x55d398326f99059fF775485246999027B3197955,
            0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c,
            address(0),
            address(0),
            address(0),
            address(0),
            10 ** 12,
            0
        );
        emit log_named_bytes32("spot", keccak256(address(spot).code));
    }
}

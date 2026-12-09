// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "forge-std/Test.sol";
import "../contracts/TaiSyncShip.sol";

interface ICash {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}

contract TaiSyncTest is Test {
    address constant SAFE = 0xE51C19aE6E4261Ed329CC54F1120Cf0Ae09364Bd;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;

    function testStrangerCannotDeploy() public {
        vm.createSelectFork("https://bsc.publicnode.com");
        vm.expectRevert(TaiSyncShip.Denied.selector);
        new TaiSyncShip();
    }

    function testSafeShipDoesNotSpendAStranger() public {
        vm.createSelectFork("https://bsc.publicnode.com");
        vm.prank(0x9b35Af71d77eaf8d7e40252370304687390A1A52);
        TaiSyncShip viaHelper = new TaiSyncShip();
        assertEq(viaHelper.book().FEE_TO(), SAFE);

        vm.prank(SAFE);
        TaiSyncShip ship = new TaiSyncShip();
        address book = address(ship.book());
        assertTrue(book.code.length > 0);
        assertEq(ship.book().FEE_TO(), SAFE);
        assertEq(ship.book().openCap(), 0);
        assertEq(address(ship.mark().taiPool()), ship.TAI_POOL());

        address victim = address(0xB0B);
        address attacker = address(0xA11CE);
        uint256 beforeBal = ICash(USDT).balanceOf(victim);
        uint256 bookBefore = ICash(USDT).balanceOf(book);
        vm.prank(victim);
        ICash(USDT).approve(book, type(uint256).max);
        uint256 px = ship.mark().mark();
        vm.prank(attacker);
        try ship.book().open(true, 3 ether, 8, px) {
            assertEq(ICash(USDT).balanceOf(victim), beforeBal, "victim");
            assertEq(ICash(USDT).balanceOf(book), bookBefore, "book moved");
            assertTrue(false, "open should revert");
        } catch {
            assertEq(ICash(USDT).balanceOf(victim), beforeBal, "victim");
            assertEq(ICash(USDT).balanceOf(book), bookBefore, "book");
        }
    }
}

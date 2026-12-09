// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "./TaiSyncMark.sol";
import "./SyncTierTapeRisk.sol";

/// The page only sends this from the BSC multisig.
/// That wallet cannot create a contract with an empty `to`, so it calls CREATE_CALL.
/// The book pulls USDT with transferFrom(msg.sender). A stranger cannot spend
/// someone else's allowance. Insurance starts at zero and cannot be withdrawn.
contract TaiSyncShip {
    address public constant TAI_POOL = 0x0B68BF3a5af7538F0013F79a3fe0427D3e231B08;
    address public constant BEM_POOL = 0x3098D7A051045000d68eC0360753A40C8cABEa31;
    address public constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address public constant SAFE = 0xE51C19aE6E4261Ed329CC54F1120Cf0Ae09364Bd;
    /// Safe wallets deploy by calling this helper. A bare create has no `to`, and the multisig wallet rejects it.
    address public constant CREATE_CALL = 0x9b35Af71d77eaf8d7e40252370304687390A1A52;
    uint256 public constant CAP = 3_000 ether;

    TaiSyncMark public mark;
    SyncTierTapeRisk public book;

    error Denied();

    event TaiShipped(address indexed mark, address indexed book);

    constructor() {
        if (msg.sender != SAFE && msg.sender != CREATE_CALL) revert Denied();
        TaiSyncMark nextMark = new TaiSyncMark(TAI_POOL, BEM_POOL);
        SyncTierTapeRisk nextBook = new SyncTierTapeRisk(USDT, address(nextMark), 1 ether, SAFE, CAP);
        nextMark.bind(address(nextBook));
        mark = nextMark;
        book = nextBook;
        emit TaiShipped(address(nextMark), address(nextBook));
    }
}

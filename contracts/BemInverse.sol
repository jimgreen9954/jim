// SPDX-License-Identifier: MIT
pragma solidity 0.8.25;

/// BEM inverse perpetual. Already deployed. Do not deploy another copy from this file.
/// The creation code is BemInverse.creation.hex: 7075 bytes, solc 0.8.25, optimizer 200.
/// Constructor arguments are (bem token, feeTo multisig, uint8 decimals = 8).
///
/// BSC      0x9B3398EFE2Ed7EaFE584f2cca54Eb338028FA6BB
///          bem  0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a
///          fee  0xE51C19aE6E4261Ed329CC54F1120Cf0Ae09364Bd
/// X Layer  0xF79b3DF60542C7e61bdfF5fEEE6B061075DeAcc9
///          bem  0x60e62Efa9405d6873C5deaBD4E6CC91c25363952
///          fee  0xb4D6039394c8B97C3AC3234aa07011B564Fcb88c
///
/// Interface read off the live bytecode:
///   coinBook() bem() feeTo() dec() mark() markedAt()
///   minMargin() maxMargin() insurance() nextQuote() nextDeal()
///   liveQuote(address) liveDeal(address)
///   quotes(uint256) -> (address, bool, uint96, uint16, uint128, bool)
///   deals(uint256)  -> (address, address, uint96, uint96, uint16, uint16, uint128, bool)
///   pnlOf(uint256)  -> (int256, int256, uint256, bool, bool)
///   push(uint256)
///   open(bool, uint256, uint16, uint256)
///   take(uint256, uint256, uint16)
///   cancel(uint256) close(uint256) liquidate(uint256)
///
/// Errors: Denied, Price, Full, Closed.
/// The first push is only feeTo. Later pushes move at most 0.50% and wait 30 seconds.
/// Opens and takes need a mark younger than 30 minutes and a price within 1%.
/// Leverage is 1 to 20. Margin is 1 to 5000 BEM. One live quote and one live deal per address.
/// The fee is 0.20% of posted margin and goes to feeTo.
/// Pulls use transferFrom(msg.sender) only. There is no sweep and no insurance withdraw.
/// A liquidation requires a loss of at least half that side's margin, and a fresh mark.
/// Half of the leftover goes to the caller. Half stays in the contract.
interface BemInverseBook {
    function coinBook() external view returns (bool);
    function push(uint256 px) external;
    function open(bool long, uint256 margin, uint16 lev, uint256 price) external;
    function take(uint256 id, uint256 margin, uint16 lev) external;
    function cancel(uint256 id) external;
    function close(uint256 id) external;
    function liquidate(uint256 id) external;
}

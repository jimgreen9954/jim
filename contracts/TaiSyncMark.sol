// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "./SyncLeg.sol";

interface ITaiSell {
    function quoteSell(uint256 amountIn) external view returns (uint256 wad, uint256 rest, uint256 gross, uint256 fee, uint256 net);
    function implementation() external view returns (address);
}

interface ITaiBemTwap {
    function observe(uint32[] calldata secondsAgos) external view returns (int56[] memory, uint160[] memory);
    function slot0() external view returns (uint160 sqrtPriceX96);
}

/// TAI mark. Trades call note(). The official pool's implementation is pinned.
/// A new implementation stops new opens and liquidations. Closes still read mark().
contract TaiSyncMark is SyncLeg {
    address public immutable taiPool;
    address public immutable bemPool;
    address public immutable pinnedImpl;
    uint256 public constant ONE_TAI = 1e18;

    constructor(address taiPool_, address bemPool_) {
        if (taiPool_ == address(0) || bemPool_ == address(0)) revert Price();
        taiPool = taiPool_;
        bemPool = bemPool_;
        pinnedImpl = ITaiSell(taiPool_).implementation();
        if (pinnedImpl == address(0)) revert Price();
        _seed();
    }

    function _pinned() internal view override returns (bool) {
        try ITaiSell(taiPool).implementation() returns (address impl) {
            return impl == pinnedImpl;
        } catch {
            return false;
        }
    }

    function _leg() internal view override returns (int24) {
        (,,,, uint256 net) = ITaiSell(taiPool).quoteSell(ONE_TAI);
        if (net == 0) revert Price();
        return _logTick(net * 1e10);
    }

    function _other(bool spot) internal view override returns (int24) {
        return _logTick(_bemHuman(spot));
    }

    /// USDT per 1 BEM. USDT is token0 on the BEM pool.
    function _bemHuman(bool spot) internal view returns (uint256) {
        uint160 sqrtP;
        if (spot) {
            sqrtP = ITaiBemTwap(bemPool).slot0();
        } else {
            uint32[] memory ago = new uint32[](2);
            ago[0] = WINDOW;
            ago[1] = 0;
            (int56[] memory cum,) = ITaiBemTwap(bemPool).observe(ago);
            int56 delta = cum[1] - cum[0];
            int24 tick = int24(delta / int56(uint56(WINDOW)));
            if (delta < 0 && delta % int56(uint56(WINDOW)) != 0) tick--;
            sqrtP = TickMath.getSqrtRatioAtTick(tick);
        }
        uint256 sq = uint256(sqrtP) * uint256(sqrtP);
        uint256 raw = ((uint256(1) << 192) * 1e18) / sq;
        return raw / 1e10;
    }
}

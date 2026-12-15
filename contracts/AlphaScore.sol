// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function allowance(address, address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

interface IOpenPool {
    function swap(uint8 quote, bool tapeIn, uint256 amountIn, uint256 minOut) external payable;
    function bemPool() external view returns (uint256 tape, uint256 quote, uint256 shares);
    function okbPool() external view returns (uint256 tape, uint256 quote, uint256 shares);
}

interface IV2 {
    function getAmountsOut(uint256 amountIn, address[] calldata path) external view returns (uint256[] memory);
}

interface IV3Pool {
    function slot0() external view returns (uint160 sqrtPriceX96, int24, uint16, uint16, uint16, uint8, bool);
    function token0() external view returns (address);
}

interface IPancake {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256);
}

/// Points are computed here. There is no function that sets a score.
/// A buy is credited only after this contract has taken the tokens and the pool has paid them out.
contract AlphaScore {
    address public immutable tape;
    address public immutable bem;
    address public immutable usdt;
    address public immutable wokb;
    address public immutable pool;
    address public immutable router;
    address public immutable bemV3;
    uint8 public immutable usdtDec;

    uint256 private locked;
    mapping(address => uint256) public spotUsd;
    mapping(address => uint256) public spotAt;
    mapping(address => bool) private approved;

    struct Day {
        uint256 pairBuy;
        uint256 bemBuy;
        uint256 tapeSell;
        uint256 bemSell;
        uint16 trades;
    }
    mapping(uint32 => mapping(address => Day)) public book;

    constructor(
        address tape_,
        address bem_,
        address usdt_,
        address wokb_,
        address pool_,
        address router_,
        address bemV3_,
        uint8 usdtDec_
    ) {
        require(bem_ != address(0) && usdt_ != address(0) && (usdtDec_ == 6 || usdtDec_ == 18), "bad");
        tape = tape_;
        bem = bem_;
        usdt = usdt_;
        wokb = wokb_;
        pool = pool_;
        router = router_;
        bemV3 = bemV3_;
        usdtDec = usdtDec_;
    }

    receive() external payable {}

    function kind() external pure returns (uint8) {
        return 1;
    }

    /// Snapshot the hold. A later higher balance does not raise it. A lower balance starts the wait again.
    function touch() external {
        uint256 usd = holdUsd(msg.sender);
        uint256 prev = spotUsd[msg.sender];
        if (spotAt[msg.sender] == 0 || usd < prev) {
            spotUsd[msg.sender] = usd;
            spotAt[msg.sender] = block.timestamp;
        }
    }

    /// Tenths of a point. Zero until the snapshot is two hours old and the balance is still there.
    function pointsOf(address user) external view returns (uint256) {
        if (spotAt[user] == 0 || block.timestamp < spotAt[user] + 2 hours) return 0;
        if (holdUsd(user) < spotUsd[user]) return 0;
        uint256 basis = spotUsd[user];
        uint256 hold = holdTier(basis);
        uint32 today = uint32(block.timestamp / 1 days);
        uint256 total = 0;
        for (uint32 i = 0; i < 14; i++) {
            uint256 vol = hold == 0 ? 0 : volTenths(book[today - i][user]);
            total += hold + vol;
        }
        return total;
    }

    function trade(uint8 quote, bool tapeIn, uint256 amountIn, uint256 minOut) external payable {
        require(pool != address(0) && tape != address(0) && locked == 0, "bad");
        require(quote <= 1 && amountIn > 0, "bad");
        locked = 1;
        if (tapeIn) {
            pull(tape, msg.sender, amountIn);
            allow(tape, pool, amountIn);
        } else if (quote == 0) {
            pull(bem, msg.sender, amountIn);
            allow(bem, pool, amountIn);
        } else {
            require(msg.value == amountIn, "value");
        }
        uint256 tapeBefore = IERC20(tape).balanceOf(address(this));
        uint256 bemBefore = IERC20(bem).balanceOf(address(this));
        uint256 userTape = IERC20(tape).balanceOf(msg.sender);
        uint256 userBem = IERC20(bem).balanceOf(msg.sender);
        uint256 value = quote == 1 && !tapeIn ? amountIn : 0;
        IOpenPool(pool).swap{value: value}(quote, tapeIn, amountIn, minOut);
        uint256 tapeNow = IERC20(tape).balanceOf(address(this));
        uint256 bemNow = IERC20(bem).balanceOf(address(this));
        uint256 tapeGot = tapeNow > tapeBefore ? tapeNow - tapeBefore : 0;
        uint256 bemGot = bemNow > bemBefore ? bemNow - bemBefore : 0;
        uint256 userTapeNow = IERC20(tape).balanceOf(msg.sender);
        uint256 userBemNow = IERC20(bem).balanceOf(msg.sender);
        uint256 userTapeGot = userTapeNow > userTape ? userTapeNow - userTape : 0;
        uint256 userBemGot = userBemNow > userBem ? userBemNow - userBem : 0;
        if (tapeGot > 0) push(tape, msg.sender, tapeGot);
        if (bemGot > 0) push(bem, msg.sender, bemGot);
        if (address(this).balance > 0) {
            (bool ok, ) = msg.sender.call{value: address(this).balance}("");
            require(ok, "okb");
        }
        _credit(
            msg.sender,
            !tapeIn ? usdTape(tapeGot + userTapeGot) : 0,
            tapeIn ? usdBem(bemGot + userBemGot) : 0,
            tapeIn ? usdTape(amountIn) : 0,
            !tapeIn && quote == 0 ? usdBem(amountIn) : 0
        );
        locked = 0;
    }

    function buyBem(uint256 usdtIn, uint256 minOut) external {
        require(bemV3 != address(0) && router != address(0) && locked == 0, "bad");
        require(usdtIn > 0, "bad");
        locked = 1;
        pull(usdt, msg.sender, usdtIn);
        allow(usdt, router, usdtIn);
        uint256 beforeBal = IERC20(bem).balanceOf(address(this));
        IPancake(router).exactInputSingle(
            IPancake.ExactInputSingleParams({
                tokenIn: usdt,
                tokenOut: bem,
                fee: 10000,
                recipient: address(this),
                deadline: block.timestamp,
                amountIn: usdtIn,
                amountOutMinimum: minOut,
                sqrtPriceLimitX96: 0
            })
        );
        uint256 got = IERC20(bem).balanceOf(address(this)) - beforeBal;
        if (got > 0) push(bem, msg.sender, got);
        _credit(msg.sender, 0, usdBem(got), 0, 0);
        locked = 0;
    }

    function holdUsd(address user) public view returns (uint256) {
        uint256 usd = 0;
        if (tape != address(0)) usd += usdTape(IERC20(tape).balanceOf(user));
        if (bem != address(0)) usd += usdBem(IERC20(bem).balanceOf(user));
        return usd;
    }

    function usdTape(uint256 amount) public view returns (uint256) {
        if (amount == 0 || pool == address(0) || wokb == address(0)) return 0;
        (uint256 tapeR, uint256 okbR, ) = IOpenPool(pool).okbPool();
        if (tapeR == 0 || okbR == 0) return 0;
        return amount * okbR / tapeR * okbPrice6() / 1e18;
    }

    function usdBem(uint256 amount) public view returns (uint256) {
        if (amount == 0) return 0;
        if (bemV3 != address(0)) return amount * bemV3Price6() / 1e8;
        if (pool == address(0)) return 0;
        (uint256 tapeR, uint256 bemR, ) = IOpenPool(pool).bemPool();
        if (tapeR == 0 || bemR == 0) return 0;
        return amount * usdTape(tapeR) / bemR;
    }

    function _credit(address user, uint256 pairBuy, uint256 bemBuy, uint256 tapeSell, uint256 bemSell) internal {
        if (pairBuy == 0 && bemBuy == 0 && tapeSell == 0 && bemSell == 0) return;
        uint32 day = uint32(block.timestamp / 1 days);
        Day storage row = book[day][user];
        row.pairBuy += pairBuy;
        row.bemBuy += bemBuy;
        row.tapeSell += tapeSell;
        row.bemSell += bemSell;
        if (pairBuy > 0 || bemBuy > 0) row.trades += 1;
    }

    function volTenths(Day memory row) internal pure returns (uint256) {
        uint256 pairBase = base(counted(row.pairBuy, row.tapeSell));
        uint256 bemBase = base(counted(row.bemBuy, row.bemSell));
        uint256 tenths = pairBase * 18 + bemBase * 10;
        if (row.trades > 80) tenths /= 2;
        if (tenths > 200) tenths = 200;
        return tenths;
    }

    function counted(uint256 buy, uint256 sell) internal pure returns (uint256) {
        if (buy == 0) return 0;
        uint256 keep = sell > buy / 2 ? sell - buy / 2 : 0;
        return buy > keep ? buy - keep : 0;
    }

    function base(uint256 usd) internal pure returns (uint256) {
        if (usd < 500000) return 0;
        uint256 x = usd / 500000;
        uint256 n = 0;
        while (x > 1) {
            x >>= 1;
            n++;
        }
        return n + 1;
    }

    function holdTier(uint256 usd) internal pure returns (uint256) {
        if (usd < 5_000000) return 0;
        if (usd < 20_000000) return 10;
        if (usd < 100_000000) return 20;
        if (usd < 500_000000) return 30;
        return 40;
    }

    function okbPrice6() public view returns (uint256) {
        address[] memory path = new address[](2);
        path[0] = wokb;
        path[1] = usdt;
        uint256[] memory out = IV2(router).getAmountsOut(1e18, path);
        return to6(out[1]);
    }

    function bemV3Price6() public view returns (uint256) {
        (uint160 sqrtPriceX96, , , , , , ) = IV3Pool(bemV3).slot0();
        require(IV3Pool(bemV3).token0() == usdt, "token0");
        uint256 sqrt = uint256(sqrtPriceX96);
        uint256 usdt18 = 1e8 * (uint256(1) << 192) / (sqrt * sqrt);
        return usdt18 / 1e12;
    }

    function to6(uint256 amount) internal view returns (uint256) {
        if (usdtDec == 6) return amount;
        return amount / 1e12;
    }

    function pull(address token, address from, uint256 amount) internal {
        (bool ok, bytes memory back) = token.call(abi.encodeWithSelector(IERC20.transferFrom.selector, from, address(this), amount));
        require(ok && (back.length == 0 || abi.decode(back, (bool))), "pull");
    }

    function push(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory back) = token.call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        require(ok && (back.length == 0 || abi.decode(back, (bool))), "push");
    }

    function allow(address token, address spender, uint256 amount) internal {
        if (approved[token]) return;
        (bool ok, bytes memory back) = token.call(abi.encodeWithSelector(IERC20.approve.selector, spender, type(uint256).max));
        require(ok && (back.length == 0 || abi.decode(back, (bool))), "allow");
        approved[token] = true;
        amount;
    }
}

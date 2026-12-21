// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// Inverse BEM book. Margin, profit and loss are all BEM.
/// There is no owner and no sweep. The only pull is transferFrom(msg.sender).
/// The mark is the pool's own 10-minute average. A trade writes it in the same transaction.
/// Insurance left by a liquidation cannot be withdrawn.
contract BemInverse {
    uint256 internal constant FEE_BPS = 20;
    uint256 internal constant MAX_LEV = 20;
    uint256 internal constant FRESH = 30 minutes;
    uint256 internal constant MAX_PX = 1e24;
    uint32 internal constant WINDOW = 600;

    address public immutable bem;
    address public immutable feeTo;
    address public immutable bemPool;
    address public immutable okbPool;
    uint8 public immutable dec;
    uint256 public immutable minMargin;
    uint256 public immutable maxMargin;

    uint256 public mark;
    uint256 public markedAt;
    uint256 public nextQuote = 1;
    uint256 public nextDeal = 1;
    uint256 public insurance;
    uint256 private locked = 1;

    struct Quote {
        address user;
        bool long;
        uint96 margin;
        uint16 lev;
        uint128 price;
        bool open;
    }

    struct Deal {
        address long;
        address short;
        uint96 marginL;
        uint96 marginS;
        uint16 levL;
        uint16 levS;
        uint128 entry;
        bool open;
    }

    mapping(uint256 => Quote) public quotes;
    mapping(uint256 => Deal) public deals;
    mapping(address => uint256) public liveQuote;
    mapping(address => uint256) public liveDeal;

    error Denied();
    error Amount();
    error Price();
    error Full();
    error Closed();
    error Stale();

    modifier lock() {
        if (locked != 1) revert Denied();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(address token, address fee, uint8 decimals_, address pool, address bridge) {
        if (token == address(0) || fee == address(0) || pool == address(0) || decimals_ == 0 || decimals_ > 18) revert Denied();
        bem = token;
        feeTo = fee;
        bemPool = pool;
        okbPool = bridge;
        dec = decimals_;
        minMargin = 10 ** uint256(decimals_);
        maxMargin = 5000 * minMargin;
    }

    function coinBook() external pure returns (bool) {
        return true;
    }

    function edition() external pure returns (uint8) {
        return 3;
    }

    /// Kept so an old page can still call it. The number is ignored. The pool sets the price.
    function push(uint256) external {
        _sync();
    }

    function open(bool long, uint256 margin, uint16 lev, uint256 price) external lock returns (uint256 id) {
        if (lev == 0 || lev > MAX_LEV) revert Amount();
        if (margin < minMargin || margin > maxMargin || margin > type(uint96).max) revert Amount();
        if (liveQuote[msg.sender] != 0 || liveDeal[msg.sender] != 0) revert Full();
        _sync();
        _near(price);
        uint256 fee = (margin * FEE_BPS) / 10_000;
        uint256 keep = margin - fee;
        _pull(margin);
        _push(feeTo, fee);
        id = nextQuote++;
        quotes[id] = Quote(msg.sender, long, uint96(keep), lev, uint128(price), true);
        liveQuote[msg.sender] = id;
    }

    function cancel(uint256 id) external lock {
        Quote storage q = quotes[id];
        if (!q.open || q.user != msg.sender) revert Denied();
        uint256 back = q.margin;
        q.open = false;
        q.margin = 0;
        liveQuote[msg.sender] = 0;
        _push(msg.sender, back);
    }

    function take(uint256 id, uint256 margin, uint16 lev) external lock {
        Quote storage q = quotes[id];
        if (!q.open || q.user == msg.sender) revert Denied();
        if (lev == 0 || lev > MAX_LEV) revert Amount();
        if (margin < minMargin || margin > maxMargin || margin > type(uint96).max) revert Amount();
        if (liveQuote[msg.sender] != 0 || liveDeal[msg.sender] != 0) revert Full();
        _sync();
        _near(q.price);
        uint256 fee = (margin * FEE_BPS) / 10_000;
        uint256 keep = margin - fee;
        _pull(margin);
        _push(feeTo, fee);
        q.open = false;
        liveQuote[q.user] = 0;
        uint256 dealId = nextDeal++;
        Deal memory row;
        if (q.long) row = Deal(q.user, msg.sender, q.margin, uint96(keep), q.lev, lev, q.price, true);
        else row = Deal(msg.sender, q.user, uint96(keep), q.margin, lev, q.lev, q.price, true);
        deals[dealId] = row;
        liveDeal[row.long] = dealId;
        liveDeal[row.short] = dealId;
    }

    function close(uint256 id) external lock {
        Deal storage d = deals[id];
        if (!d.open) revert Closed();
        if (msg.sender != d.long && msg.sender != d.short) revert Denied();
        _sync();
        _settle(d, false);
    }

    function liquidate(uint256 id) external lock {
        Deal storage d = deals[id];
        if (!d.open) revert Closed();
        _sync();
        (, , , bool longBad, bool shortBad) = _score(d);
        if (!longBad && !shortBad) revert Denied();
        _settle(d, true);
    }

    function pnlOf(uint256 id) external view returns (int256 pnl, uint256 longOut, uint256 shortOut, bool longBad, bool shortBad) {
        Deal storage d = deals[id];
        (pnl, longOut, shortOut, longBad, shortBad) = _score(d);
    }

    function _sync() internal {
        uint256 px = _pool();
        mark = px;
        markedAt = uint256(block.timestamp);
    }

    function _pool() internal view returns (uint256 px) {
        uint256 a = uint256(_sqrt(bemPool));
        if (okbPool == address(0)) px = (uint256(1e8) << 192) / (a * a);
        else {
            uint256 b = uint256(_sqrt(okbPool));
            // Multiply after the first division. a * a * 1e20 does not fit in one word.
            px = (a * a / b) * 1e20 / b;
        }
        if (px == 0 || px > MAX_PX) revert Price();
    }

    function _sqrt(address pool) internal view returns (uint160) {
        uint32[] memory span = new uint32[](2);
        span[0] = WINDOW;
        span[1] = 0;
        (int56[] memory acc,) = IPool(pool).observe(span);
        int56 delta = acc[1] - acc[0];
        int24 tick = int24(delta / int56(uint56(WINDOW)));
        if (delta < 0 && delta % int56(uint56(WINDOW)) != 0) tick--;
        return _sqrtAt(tick);
    }

    function _near(uint256 price) internal view {
        uint256 px = mark;
        if (px == 0 || markedAt + FRESH < block.timestamp) revert Stale();
        if (price == 0 || price > MAX_PX) revert Price();
        uint256 lo = px - px / 100;
        uint256 hi = px + px / 100;
        if (price < lo || price > hi) revert Price();
    }

    function _score(Deal storage d)
        internal
        view
        returns (int256 pnl, uint256 longOut, uint256 shortOut, bool longBad, bool shortBad)
    {
        uint256 px = mark;
        uint256 entry = d.entry;
        if (!d.open || px == 0 || entry == 0) return (0, d.marginL, d.marginS, false, false);
        uint256 unitL = uint256(d.marginL) * d.levL;
        uint256 unitS = uint256(d.marginS) * d.levS;
        uint256 unit = unitL < unitS ? unitL : unitS;
        int256 raw = (int256(unit) * (int256(px) - int256(entry))) / int256(px);
        if (raw > 0) {
            if (raw > int256(uint256(d.marginS))) raw = int256(uint256(d.marginS));
            if (raw > int256(uint256(d.marginL))) raw = int256(uint256(d.marginL));
            pnl = raw;
        } else if (raw < 0) {
            uint256 loss = uint256(-raw);
            if (loss > d.marginL) loss = d.marginL;
            if (loss > d.marginS) loss = d.marginS;
            pnl = -int256(loss);
        }
        longOut = pnl >= 0 ? uint256(d.marginL) + uint256(pnl) : uint256(d.marginL) - uint256(-pnl);
        shortOut = pnl >= 0 ? uint256(d.marginS) - uint256(pnl) : uint256(d.marginS) + uint256(-pnl);
        longBad = pnl < 0 && uint256(-pnl) * 2 >= d.marginL;
        shortBad = pnl > 0 && uint256(pnl) * 2 >= d.marginS;
    }

    function _settle(Deal storage d, bool liq) internal {
        ( , uint256 longOut, uint256 shortOut, bool longBad, bool shortBad) = _score(d);
        address long = d.long;
        address short = d.short;
        d.open = false;
        d.marginL = 0;
        d.marginS = 0;
        liveDeal[long] = 0;
        liveDeal[short] = 0;
        if (liq && longBad) {
            uint256 bounty = longOut / 2;
            insurance += longOut - bounty;
            longOut = 0;
            _push(msg.sender, bounty);
        }
        if (liq && shortBad) {
            uint256 bounty = shortOut / 2;
            insurance += shortOut - bounty;
            shortOut = 0;
            _push(msg.sender, bounty);
        }
        _push(long, longOut);
        _push(short, shortOut);
    }

    function _pull(uint256 amount) internal {
        _token(abi.encodeWithSelector(0x23b872dd, msg.sender, address(this), amount));
    }

    function _push(address to, uint256 amount) internal {
        if (amount == 0 || to == address(0)) return;
        _token(abi.encodeWithSelector(0xa9059cbb, to, amount));
    }

    function _token(bytes memory data) internal {
        (bool ok, bytes memory ret) = bem.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert Denied();
    }

    function _sqrtAt(int24 tick) internal pure returns (uint160 sqrtPriceX96) {
        uint256 absTick = tick < 0 ? uint256(-int256(tick)) : uint256(int256(tick));
        if (absTick > 887272) revert Price();
        uint256 ratio = absTick & 0x1 != 0 ? 0xfffcb933bd6fad37aa2d162d1a594001 : 0x100000000000000000000000000000000;
        if (absTick & 0x2 != 0) ratio = (ratio * 0xfff97272373d413259a46990580e213a) >> 128;
        if (absTick & 0x4 != 0) ratio = (ratio * 0xfff2e50f5f656932ef12357cf3c7fdcc) >> 128;
        if (absTick & 0x8 != 0) ratio = (ratio * 0xffe5caca7e10e4e61c3624eaa0941cd0) >> 128;
        if (absTick & 0x10 != 0) ratio = (ratio * 0xffcb9843d60f6159c9db58835c926644) >> 128;
        if (absTick & 0x20 != 0) ratio = (ratio * 0xff973b41fa98c081472e6896dfb254c0) >> 128;
        if (absTick & 0x40 != 0) ratio = (ratio * 0xff2ea16466c96a3843ec78b326b52861) >> 128;
        if (absTick & 0x80 != 0) ratio = (ratio * 0xfe5dee046a99a2a811c461f1969c3053) >> 128;
        if (absTick & 0x100 != 0) ratio = (ratio * 0xfcbe86c7900a88aedcffc83b479aa3a4) >> 128;
        if (absTick & 0x200 != 0) ratio = (ratio * 0xf987a7253ac413176f2b074cf7815e54) >> 128;
        if (absTick & 0x400 != 0) ratio = (ratio * 0xf3392b0822b70005940c7a398e4b70f3) >> 128;
        if (absTick & 0x800 != 0) ratio = (ratio * 0xe7159475a2c29b7443b29c7fa6e889d9) >> 128;
        if (absTick & 0x1000 != 0) ratio = (ratio * 0xd097f3bdfd2022b8845ad8f792aa5825) >> 128;
        if (absTick & 0x2000 != 0) ratio = (ratio * 0xa9f746462d870fdf8a65dc1f90e061e5) >> 128;
        if (absTick & 0x4000 != 0) ratio = (ratio * 0x70d869a156d2a1b890bb3df62baf32f7) >> 128;
        if (absTick & 0x8000 != 0) ratio = (ratio * 0x31be135f97d08fd981231505542fcfa6) >> 128;
        if (absTick & 0x10000 != 0) ratio = (ratio * 0x9aa508b5b7a84e1c677de54f3e99bc9) >> 128;
        if (absTick & 0x20000 != 0) ratio = (ratio * 0x5d6af8dedb81196699c329225ee604) >> 128;
        if (absTick & 0x40000 != 0) ratio = (ratio * 0x2216e584f5fa1ea926041bedfe98) >> 128;
        if (absTick & 0x80000 != 0) ratio = (ratio * 0x48a170391f7dc42444e8fa2) >> 128;
        if (tick > 0) ratio = type(uint256).max / ratio;
        sqrtPriceX96 = uint160((ratio >> 32) + (ratio % (1 << 32) == 0 ? 0 : 1));
    }
}

interface IPool {
    function observe(uint32[] calldata secondsAgos)
        external
        view
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityCumulativeX128s);
}

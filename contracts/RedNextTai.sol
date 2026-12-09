// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

interface IWETH {
    function deposit() external payable;
    function withdraw(uint256) external;
}

interface ISwapV3 {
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

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

/// X Layer SwapRouter02. The hop has no deadline; the other router on BSC does.
interface IXLayerV3 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

interface ISwapV2 {
    function swapExactETHForTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        payable
        returns (uint256[] memory amounts);

    function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external
        returns (uint256[] memory amounts);
}

interface IUp {
    function buyWithUSDT(uint256 amountIn, uint256 minOut, uint256 minBem) external;
    function assetOf(address account) external view returns (uint256);
    function redeem(uint256 amount) external;
    function deposit(uint256 amount) external;
    function sell(uint256 amountIn, uint256 minOut) external;
}

interface ITape {
    function swap(uint8 quote, bool tapeIn, uint256 amountIn, uint256 minOut) external payable;
}

interface ITai {
    function buyWithUSDT(uint256 amountIn, uint256 minBem, uint256 minOut) external;
    function assetOf(address account) external view returns (uint256);
    function redeem(uint256 amount) external;
    function deposit(uint256 amount) external;
    function sell(uint256 amountIn, uint256 minOut) external;
}

/// One spawned spot packet. Same desk as RedNext, plus the TAI inner pool.
/// Only TAI tasks use this bytecode. BEM and UP packets stay on the older one.
contract RedNextTai {
    uint256 public constant PACE = 180;
    address public constant BOOTH = 0x284Fa8819980A229622B711A52BF66bD9cDCbC2d;
    uint24 internal constant HOP = 100;
    address internal constant UP_TOKEN = 0xEd99445d72787Adb627cD8588586984DF548CD2F;
    address internal constant UP_POOL = 0xDf40529fa3E797c992272e27B811E59E5f1827Ae;
    address internal constant UP_BEM = 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    address internal constant TAI_TOKEN = 0x60A764cc6d9242f272C5605BCF036Fc6A3F2EFbe;
    address internal constant TAI_POOL = 0x0B68BF3a5af7538F0013F79a3fe0427D3e231B08;
    address internal constant TAI_BEM = 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    /// X Layer BEM/OKB. The V2 router stored in `router` has no WOKB/BEM pair.
    address internal constant X_V3 = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;
    uint24 internal constant BEM_FEE = 10000;

    address public immutable router;
    address public immutable quote;
    address public immutable wrapped;
    address public immutable tapePool;
    address public immutable tapeQuote;
    address public immutable tapeToken;
    address public immutable tapeBem;
    uint256 public immutable quoteScale;
    uint8 public immutable kind;

    address public creator;
    address public token;
    uint8 public mode;
    uint8 public gate;
    uint24 public swapFee;
    uint256 public fixedAmt;
    uint256 public lo;
    uint256 public hi;
    uint256 public packetsLeft;
    uint256 public dayCap;
    uint256 public spotNeed;
    uint256 public perpNeed;
    uint256 public endsAt;
    uint256 public lastClaimAt;
    uint256 public claimDay;
    uint256 public claimedToday;
    /// Trades that already earned this round. setRule cannot rewrite them.
    uint256 public tasksDone;
    /// Prize locked at the moment the task was done. A later rule edit cannot shrink it.
    mapping(address => uint256) public prizeOf;
    /// Round deadline frozen with the prize. A later round does not gate this claim.
    mapping(address => uint256) public prizeUntil;
    uint256 public reserved;
    bool public ready;
    uint256 private locked;

    mapping(address => uint256) public lastDay;
    mapping(address => uint256) public tradedDay;

    event Claimed(address indexed who, uint256 indexed day, uint256 amount);
    event Funded(address indexed from, uint256 amount);
    event Traded(address indexed who, uint256 indexed day, uint8 side);
    event RuleSet(
        address token,
        uint8 mode,
        uint256 fixedAmt,
        uint256 lo,
        uint256 hi,
        uint256 packets,
        uint256 dayCap,
        uint256 spotNeed,
        uint256 perpNeed,
        uint8 gate,
        uint256 life
    );

    constructor(
        address router_,
        address quote_,
        address wrapped_,
        address tapePool_,
        address tapeQuote_,
        address tapeToken_,
        address tapeBem_,
        uint256 quoteScale_,
        uint8 kind_
    ) {
        router = router_;
        quote = quote_;
        wrapped = wrapped_;
        tapePool = tapePool_;
        tapeQuote = tapeQuote_;
        tapeToken = tapeToken_;
        tapeBem = tapeBem_;
        quoteScale = quoteScale_;
        kind = kind_;
    }

    receive() external payable {}

    function sgDay(uint256 ts) public pure returns (uint256) {
        return (ts + 8 hours) / 1 days;
    }

    function edition() external pure returns (uint8) {
        return 2;
    }

    function claimsToday(uint256 ts) external view returns (uint256) {
        return sgDay(ts) == claimDay ? claimedToday : 0;
    }

    function credit(address who) external view returns (uint256) {
        if (who != creator) return 0;
        return token == address(0) ? address(this).balance : IERC20(token).balanceOf(address(this));
    }

    function cursor() external view returns (uint256) {
        return lo;
    }

    function begin(
        address token_,
        uint256 fixedAmt_,
        uint256 hi_,
        uint256 spotNeed_,
        uint8 gate_,
        uint256 life_,
        uint24 fee_,
        uint256 fundAmt_
    ) external payable {
        require(msg.sender == BOOTH, "creator");
        require(!ready, "rule");
        _arm(token_, fixedAmt_, hi_, spotNeed_, gate_, life_, fee_, fundAmt_);
        creator = tx.origin;
        _take(token_, fundAmt_);
    }

    function deposit(uint256 amount) external {
        require(ready && token != address(0), "native");
        require(amount > 0 && fixedAmt > 0, "amount");
        _pull(token, msg.sender, amount);
        packetsLeft += amount / fixedAmt;
        emit Funded(msg.sender, amount);
    }

    function depositNative() external payable {
        require(ready && token == address(0), "token");
        require(msg.value > 0 && fixedAmt > 0, "amount");
        packetsLeft += msg.value / fixedAmt;
        emit Funded(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external {
        require(msg.sender == creator, "creator");
        require(block.timestamp > endsAt, "early");
        require(amount > 0, "amount");
        uint256 bal = token == address(0) ? address(this).balance : IERC20(token).balanceOf(address(this));
        require(bal >= amount + reserved, "earned");
        if (token == address(0)) {
            (bool ok,) = msg.sender.call{value: amount}("");
            require(ok, "prize");
        } else {
            _push(token, msg.sender, amount);
        }
        uint256 left = token == address(0) ? address(this).balance : IERC20(token).balanceOf(address(this));
        packetsLeft = fixedAmt == 0 ? 0 : left / fixedAmt;
    }

    function setRule(
        address token_,
        uint8 mode_,
        uint256 fixedAmt_,
        uint256 lo_,
        uint256 hi_,
        uint256 packets_,
        uint256 dayCap_,
        uint256 spotNeed_,
        uint256 perpNeed_,
        uint8 gate_,
        uint256 life_,
        uint24 fee_
    ) external {
        require(msg.sender == creator, "creator");
        require(tasksDone == 0 || block.timestamp > endsAt, "frozen");
        if (block.timestamp > endsAt) tasksDone = 0;
        require(gate_ <= 1, "mode");
        require(life_ == 1 days || life_ == 7 days || life_ == 30 days, "life");
        if (token_ != token) {
            uint256 oldBal = token == address(0) ? address(this).balance : IERC20(token).balanceOf(address(this));
            uint256 newBal = token_ == address(0) ? address(this).balance : IERC20(token_).balanceOf(address(this));
            require(oldBal == 0 && newBal == 0, "token");
        }
        token = token_;
        mode = mode_;
        fixedAmt = fixedAmt_;
        lo = lo_;
        hi = hi_;
        packetsLeft = packets_;
        dayCap = dayCap_;
        spotNeed = spotNeed_;
        perpNeed = perpNeed_;
        gate = gate_;
        swapFee = fee_;
        endsAt = block.timestamp + life_;
        ready = true;
        emit RuleSet(token_, mode_, fixedAmt_, lo_, hi_, packets_, dayCap_, spotNeed_, perpNeed_, gate_, life_);
    }

    function trade(uint256 amountIn, uint256 minOut) external payable {
        require(locked == 0, "bot");
        locked = 1;
        require(tx.origin == msg.sender, "bot");
        require(ready, "rule");
        require(block.timestamp <= endsAt, "late");
        uint256 day = sgDay(block.timestamp);
        require(tradedDay[msg.sender] != day, "day");
        _room(day);
        address task = address(uint160(hi));
        require(task != address(0), "task");
        if (gate == 0) {
            require(msg.value == spotNeed && spotNeed > 0, "amount");
            _buy(task, msg.value, minOut);
        } else {
            require(amountIn > 0 && minOut > 0, "amount");
            _sell(task, amountIn, minOut);
        }
        _owe(day);
        emit Traded(msg.sender, day, gate);
        locked = 0;
    }

    function claim() external {
        require(tx.origin == msg.sender, "bot");
        require(ready, "rule");
        uint256 pay = prizeOf[msg.sender];
        require(pay > 0, "task");
        require(block.timestamp >= lastClaimAt + PACE, "pace");
        lastDay[msg.sender] = sgDay(block.timestamp);
        prizeOf[msg.sender] = 0;
        prizeUntil[msg.sender] = 0;
        reserved -= pay;
        lastClaimAt = block.timestamp;
        if (token == address(0)) {
            (bool ok,) = msg.sender.call{value: pay}("");
            require(ok, "prize");
        } else {
            _push(token, msg.sender, pay);
        }
        emit Claimed(msg.sender, sgDay(block.timestamp), pay);
    }

    function _cash() internal view returns (uint256 bal) {
        bal = token == address(0) ? address(this).balance : IERC20(token).balanceOf(address(this));
        if (token == address(0) && bal >= msg.value) bal -= msg.value;
    }

    /// One completion takes one unpaid prize. A second person cannot finish the task once that prize is gone.
    function _room(uint256 day) internal view {
        require(fixedAmt > 0, "empty");
        require(prizeOf[msg.sender] == 0, "owed");
        require(packetsLeft > 0, "empty");
        uint256 taken = claimDay == day ? claimedToday : 0;
        require(dayCap > 0 && taken < dayCap, "cap");
        require(_cash() >= reserved + fixedAmt, "empty");
    }

    function _owe(uint256 day) internal {
        if (claimDay != day) {
            claimDay = day;
            claimedToday = 0;
        }
        claimedToday += 1;
        packetsLeft -= 1;
        prizeOf[msg.sender] = fixedAmt;
        prizeUntil[msg.sender] = endsAt;
        reserved += fixedAmt;
        tradedDay[msg.sender] = day;
        tasksDone += 1;
    }

    function _arm(
        address token_,
        uint256 fixedAmt_,
        uint256 hi_,
        uint256 spotNeed_,
        uint8 gate_,
        uint256 life_,
        uint24 fee_,
        uint256 fundAmt_
    ) internal {
        require(fixedAmt_ > 0 && fundAmt_ >= fixedAmt_, "amount");
        require(gate_ <= 1, "mode");
        require(life_ == 1 days || life_ == 7 days || life_ == 30 days, "life");
        require(spotNeed_ > 0 && hi_ > 1, "amount");
        token = token_;
        mode = 0;
        fixedAmt = fixedAmt_;
        lo = 0;
        hi = hi_;
        spotNeed = spotNeed_;
        perpNeed = 0;
        gate = gate_;
        swapFee = fee_;
        endsAt = block.timestamp + life_;
        uint256 n = fundAmt_ / fixedAmt_;
        require(n > 0, "packets");
        packetsLeft = n;
        dayCap = n;
        ready = true;
        emit RuleSet(token_, 0, fixedAmt_, 0, hi_, n, n, spotNeed_, 0, gate_, life_);
    }

    function _take(address token_, uint256 fundAmt_) internal {
        if (token_ == address(0)) {
            require(msg.value == fundAmt_, "native");
            return;
        }
        require(msg.value == 0, "native");
        _pull(token_, tx.origin, fundAmt_);
        emit Funded(tx.origin, fundAmt_);
    }

    function _buy(address task, uint256 amountIn, uint256 minOut) internal {
        if (kind == 1 && task == tapeToken && tapePool != address(0)) {
            uint256 beforeBal = IERC20(task).balanceOf(address(this));
            ITape(tapePool).swap{value: amountIn}(1, false, amountIn, minOut);
            uint256 got = IERC20(task).balanceOf(address(this)) - beforeBal;
            require(got >= minOut && got > 0, "buy");
            _push(task, msg.sender, got);
            return;
        }
        if (kind == 1 && task == tapeBem) {
            _buyBem(amountIn, minOut);
            return;
        }
        if (kind == 1) {
            address[] memory path = new address[](2);
            path[0] = wrapped;
            path[1] = task;
            ISwapV2(router).swapExactETHForTokens{value: amountIn}(minOut, path, msg.sender, block.timestamp + 20 minutes);
            return;
        }
        if (task == UP_TOKEN) {
            _buyOfficial(amountIn, minOut);
            return;
        }
        if (task == TAI_TOKEN) {
            _buyTai(amountIn, minOut);
            return;
        }
        IWETH(wrapped).deposit{value: amountIn}();
        uint256 got = _v3(wrapped, task, swapFee == 0 ? HOP : swapFee, amountIn, msg.sender, minOut);
        require(got >= minOut, "buy");
    }

    function _sell(address task, uint256 amountIn, uint256 minOut) internal {
        _pull(task, msg.sender, amountIn);
        if (kind == 1 && task == tapeToken && tapePool != address(0)) {
            _approve(task, tapePool, amountIn);
            uint256 beforeBal = address(this).balance;
            ITape(tapePool).swap(1, true, amountIn, minOut);
            uint256 got = address(this).balance - beforeBal;
            require(got >= minOut && got >= spotNeed, "buy");
            (bool ok,) = msg.sender.call{value: got}("");
            require(ok, "prize");
            return;
        }
        if (kind == 1 && task == tapeBem) {
            _sellBem(amountIn, minOut);
            return;
        }
        if (kind == 1) {
            _approve(task, router, amountIn);
            address[] memory path = new address[](2);
            path[0] = task;
            path[1] = wrapped;
            uint256 beforeBal = address(this).balance;
            ISwapV2(router).swapExactTokensForETH(amountIn, minOut, path, address(this), block.timestamp + 20 minutes);
            uint256 got = address(this).balance - beforeBal;
            require(got >= minOut && got >= spotNeed, "buy");
            (bool ok,) = msg.sender.call{value: got}("");
            require(ok, "prize");
            return;
        }
        if (task == UP_TOKEN) {
            _sellOfficial(amountIn, minOut);
            return;
        }
        if (task == TAI_TOKEN) {
            _sellTai(amountIn, minOut);
            return;
        }
        uint24 fee = swapFee == 0 ? HOP : swapFee;
        uint256 out = _v3(task, wrapped, fee, amountIn, address(this), minOut);
        require(out >= minOut && out >= spotNeed, "buy");
        IWETH(wrapped).withdraw(out);
        (bool ok,) = msg.sender.call{value: out}("");
        require(ok, "prize");
    }

    /// Native OKB goes straight to the V3 router, which wraps it. Same call the spot desk uses.
    function _buyBem(uint256 amountIn, uint256 minOut) internal {
        uint256 beforeBal = IERC20(tapeBem).balanceOf(msg.sender);
        try IXLayerV3(X_V3).exactInputSingle{value: amountIn}(
            IXLayerV3.ExactInputSingleParams({
                tokenIn: wrapped,
                tokenOut: tapeBem,
                fee: BEM_FEE,
                recipient: msg.sender,
                amountIn: amountIn,
                amountOutMinimum: minOut,
                sqrtPriceLimitX96: 0
            })
        ) {} catch {
            revert("buy");
        }
        uint256 got = IERC20(tapeBem).balanceOf(msg.sender) - beforeBal;
        require(got >= minOut && got > 0, "buy");
    }

    /// BEM comes back as WOKB to this packet, then as OKB to the trader. Do not sweep the router.
    function _sellBem(uint256 amountIn, uint256 minOut) internal {
        _approve(tapeBem, X_V3, amountIn);
        uint256 beforeW = IERC20(wrapped).balanceOf(address(this));
        try IXLayerV3(X_V3).exactInputSingle(
            IXLayerV3.ExactInputSingleParams({
                tokenIn: tapeBem,
                tokenOut: wrapped,
                fee: BEM_FEE,
                recipient: address(this),
                amountIn: amountIn,
                amountOutMinimum: minOut,
                sqrtPriceLimitX96: 0
            })
        ) {} catch {
            revert("buy");
        }
        uint256 got = IERC20(wrapped).balanceOf(address(this)) - beforeW;
        require(got >= minOut && got >= spotNeed, "buy");
        IWETH(wrapped).withdraw(got);
        (bool ok,) = msg.sender.call{value: got}("");
        require(ok, "prize");
    }

    function _buyOfficial(uint256 amountIn, uint256 minOut) internal {
        IWETH(wrapped).deposit{value: amountIn}();
        uint256 usdt = _exact(wrapped, quote, HOP, amountIn, address(this), 1);
        require(usdt > 0, "buy");
        _approve(quote, UP_POOL, usdt);
        IUp(UP_POOL).buyWithUSDT(usdt, 0, 1);
        uint256 out = IUp(UP_POOL).assetOf(address(this));
        require(out >= minOut && out > 0, "buy");
        uint256 beforeUp = IERC20(UP_TOKEN).balanceOf(address(this));
        IUp(UP_POOL).redeem(out);
        uint256 got = IERC20(UP_TOKEN).balanceOf(address(this)) - beforeUp;
        require(got >= minOut, "buy");
        _push(UP_TOKEN, msg.sender, got);
    }

    function _sellOfficial(uint256 amountIn, uint256 minOut) internal {
        _approve(UP_TOKEN, UP_POOL, amountIn);
        IUp(UP_POOL).deposit(amountIn);
        uint256 beforeBem = IERC20(UP_BEM).balanceOf(address(this));
        IUp(UP_POOL).sell(amountIn, 1);
        uint256 bem = IERC20(UP_BEM).balanceOf(address(this)) - beforeBem;
        require(bem > 0, "buy");
        uint256 wbnb = _exact(UP_BEM, wrapped, 10000, bem, address(this), minOut);
        require(wbnb >= minOut && wbnb >= spotNeed, "buy");
        IWETH(wrapped).withdraw(wbnb);
        (bool ok,) = msg.sender.call{value: wbnb}("");
        require(ok, "prize");
    }

    /// Instant TAI is redeemed to the trader. The 14-day vest stays on this packet, same as a pool buy.
    function _buyTai(uint256 amountIn, uint256 minOut) internal {
        IWETH(wrapped).deposit{value: amountIn}();
        uint256 usdt = _exact(wrapped, quote, HOP, amountIn, address(this), 1);
        require(usdt > 0, "buy");
        _approve(quote, TAI_POOL, usdt);
        ITai(TAI_POOL).buyWithUSDT(usdt, 1, 0);
        uint256 held = ITai(TAI_POOL).assetOf(address(this));
        if (held > 0) ITai(TAI_POOL).redeem(held);
        uint256 got = IERC20(TAI_TOKEN).balanceOf(address(this));
        require(got >= minOut && got > 0, "buy");
        _push(TAI_TOKEN, msg.sender, got);
    }

    function _sellTai(uint256 amountIn, uint256 minOut) internal {
        _approve(TAI_TOKEN, TAI_POOL, amountIn);
        ITai(TAI_POOL).deposit(amountIn);
        uint256 beforeBem = IERC20(TAI_BEM).balanceOf(address(this));
        ITai(TAI_POOL).sell(amountIn, 1);
        uint256 bem = IERC20(TAI_BEM).balanceOf(address(this)) - beforeBem;
        require(bem > 0, "buy");
        uint256 wbnb = _exact(TAI_BEM, wrapped, 10000, bem, address(this), minOut);
        require(wbnb >= minOut && wbnb >= spotNeed, "buy");
        IWETH(wrapped).withdraw(wbnb);
        (bool ok,) = msg.sender.call{value: wbnb}("");
        require(ok, "prize");
    }

    function _v3(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, address recipient, uint256 minOut)
        internal
        returns (uint256)
    {
        _approve(tokenIn, router, amountIn);
        try ISwapV3(router).exactInputSingle(
            ISwapV3.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: fee,
                recipient: recipient,
                deadline: block.timestamp + 20 minutes,
                amountIn: amountIn,
                amountOutMinimum: minOut,
                sqrtPriceLimitX96: 0
            })
        ) returns (uint256 out) {
            return out;
        } catch {
            if (tokenIn == quote || tokenOut == quote) revert("buy");
            uint24 inFee = tokenIn == wrapped ? HOP : fee;
            uint24 outFee = tokenOut == wrapped ? HOP : fee;
            uint256 mid = _exact(tokenIn, quote, inFee, amountIn, address(this), 1);
            return _exact(quote, tokenOut, outFee, mid, recipient, minOut);
        }
    }

    function _exact(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, address recipient, uint256 minOut)
        internal
        returns (uint256)
    {
        _approve(tokenIn, router, amountIn);
        try ISwapV3(router).exactInputSingle(
            ISwapV3.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: fee,
                recipient: recipient,
                deadline: block.timestamp + 20 minutes,
                amountIn: amountIn,
                amountOutMinimum: minOut,
                sqrtPriceLimitX96: 0
            })
        ) returns (uint256 out) {
            return out;
        } catch {
            revert("buy");
        }
    }

    function _approve(address token_, address spender, uint256 amount) internal {
        _call(token_, abi.encodeWithSelector(IERC20.approve.selector, spender, 0));
        _call(token_, abi.encodeWithSelector(IERC20.approve.selector, spender, amount));
    }

    function _pull(address token_, address from, uint256 amount) internal {
        _call(token_, abi.encodeWithSelector(IERC20.transferFrom.selector, from, address(this), amount));
    }

    function _push(address token_, address to, uint256 amount) internal {
        _call(token_, abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
    }

    function _call(address token_, bytes memory data) internal {
        (bool ok, bytes memory ret) = token_.call(data);
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "pull");
    }
}

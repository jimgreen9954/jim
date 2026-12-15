// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface IAlphaScore {
    function pointsOf(address user) external view returns (uint256);
}

/// Prize pool. Only the deployer can add or take back tokens.
/// A claim pays `each` to the caller, once, and only if AlphaScore says the points are real.
contract AlphaDrop {
    address public immutable safe;
    address public immutable score;
    address public token;
    uint256 public each;
    uint256 public slots;
    uint256 public filled;
    uint256 public minPoints;
    uint256 public cost;
    uint256 public remaining;
    bool public live;
    mapping(address => uint256) public spent;
    mapping(address => bool) public took;

    constructor(address token_, uint256 each_, uint256 slots_, uint256 minPoints_, uint256 cost_, address score_) {
        require(token_ != address(0) && score_ != address(0) && each_ > 0 && slots_ > 0 && cost_ > 0 && minPoints_ >= cost_, "bad");
        safe = msg.sender;
        score = score_;
        token = token_;
        each = each_;
        slots = slots_;
        minPoints = minPoints_;
        cost = cost_;
        live = true;
    }

    function kind() external pure returns (uint8) {
        return 2;
    }

    function fund(uint256 amount) external {
        require(msg.sender == safe, "safe");
        require(live && amount > 0, "bad");
        move(token, msg.sender, address(this), amount);
        remaining += amount;
    }

    function claim() external {
        require(live, "closed");
        require(!took[msg.sender], "taken");
        require(filled < slots, "full");
        uint256 points = IAlphaScore(score).pointsOf(msg.sender);
        require(points >= minPoints && points >= cost, "points");
        require(remaining >= each, "empty");
        took[msg.sender] = true;
        filled += 1;
        remaining -= each;
        spent[msg.sender] += cost;
        move(token, address(this), msg.sender, each);
    }

    function withdraw() external {
        require(msg.sender == safe, "safe");
        uint256 amount = remaining;
        require(amount > 0, "empty");
        remaining = 0;
        live = false;
        move(token, address(this), msg.sender, amount);
    }

    function move(address coin, address from, address to, uint256 amount) internal {
        bytes memory data = from == address(this)
            ? abi.encodeWithSelector(IERC20.transfer.selector, to, amount)
            : abi.encodeWithSelector(IERC20.transferFrom.selector, from, to, amount);
        (bool ok, bytes memory back) = coin.call(data);
        require(ok && (back.length == 0 || abi.decode(back, (bool))), "move");
    }
}

# The 240-clock exchange

**[Start with the flagship exchange](scale)** to compare two 64-bot
RTL runs, step through an uncrossed book or inspect the 65,536-bot
software replay. This smaller experiment adds exhaustive 64-round
outcome bounds and deliberate hardware-interface failures.

**Eight bots trade one asset on 24 EasyVerify chips.** A reference feed
moves, the bots place limit orders, two trees select the best prices,
and an exchange sends private fills back through the trees. A bot changes
its holding when it receives a fill. Two bots watch other bots. Three
watch the last trade. Nobody has to ask a host whether to buy or sell.

[Save the offline trading desk](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/market/index.html)
and open it in a browser. Everything needed to replay the session is inside
the HTML. Select **Maker** and its worst P&L, then look at the 26 fills.
Each earns one tick against the current reference. Holding inventory
across price moves costs 95 ticks, leaving a loss of 69. The exact
optimizer found the path. The connected chips reproduced it.

[![The replay desk showing the clearing price and two sides of the book](../../demo/market/preview.png)](../../demo/market/index.html)

## What is running?

Every node is an instance of the [same Tiny Tapeout wrapper](../../src/tt_um_easyverify.v)
in Icarus Verilog, with a 64-word instruction store per lane. This design
uses one lane per node. A single launch per node executes a 64-row burst.
The public host supplies the firmware, market observations and tie schedule
before launch, then reads receipts after completion. Between those events
the chips communicate through their four data pads. The bench wires them,
models delay and observes execution. It has no matching engine.

| Nodes | Firmware per node | Purpose |
| --- | ---: | --- |
| 8 individual [traders](index.js) | 61 words | Read the previous holding, a peer signal and a market bit. Choose a side and price, then process the fill. |
| 7 bid and 7 ask [routers](book.js) | 53 words | Compare two orders in a time slot and remember the winner until permission returns. |
| 1 [exchange](book.js) | 30 words | Decide whether the prices cross, publish the clearing code and start both grant paths. |
| 1 history register | 2 words | Hold the public direction for the next decision. |

The synthetic reference starts at 100. Each next price is an integer from
96 to 104 different from the last. The same byte goes to all bots. Bit 0
reports whether the reference rose. Bit 7 reports whether it is at least
100. The chip decides the order and the price **relative** to that
reference. The reference itself, absolute price arithmetic, cash and
marked profit live in the external accounting model. No cash value or
future price feeds a decision.

Four bots start with one share each. The other four are flat. Every bot
starts with 1,000 cash. Each can stay out, bid to buy one share if flat,
or offer its share if long. A passive order is one tick away from the
reference. An aggressive order crosses the reference by one tick.
Orders expire at the end of each auction. The best bid and lowest ask
trade one unit at the average of their limits if they cross or touch.
Price takes priority, then the smallest `bot ID XOR (round mod 8)` wins.
There is no order queue between rounds, no borrowing, shorting or fee.

| Bot | Signal and response | Buys / sells in the reference run | Closing P&L |
| --- | --- | ---: | ---: |
| Trend | Follow direction and cross on confirmation | 5 / 5 | −18 |
| Value | Buy below 100, sell at or above 100, use prior direction to set urgency | 8 / 8 | +33 |
| Pivot | Take a new direction only on a reversal | 9 / 8 | −17 |
| Maker | Always provide passive liquidity | 8 / 9 | +17 |
| Echo | Copy Trend’s last position, using current direction to price it | 4 / 5 | −27 |
| Fade | Take the opposite position to Echo when possible | 3 / 2 | +5 |
| Flow | Follow a rising market with prior aggressive buying, or exit as pressure fades | 5 / 4 | −12 |
| Anchor | Use the last off-centre trade to switch between passive quotes and value trading | 8 / 9 | +19 |

The [reference tape](policy.js) closes at 100. The [recorded session](results.json)
has 50 trades, 14 no-trade rounds and zero aggregate P&L. At other
closing references the total marked change is four times the change
in reference price. Each individual outcome includes opening inventory
at its starting mark. The model gives no probability to any path.

## What can we prove?

| Question | Result and scope |
| --- | --- |
| Can a bot place the wrong order or update the wrong position? | The [packed instruction checker](proof.js) compares each image against a separate strategy truth table. It examines 1,024 paths over both holdings, every market byte in the contract, either observation and all eight last-hop sample triples. |
| Can one side settle alone? | Under the communication contract, [SAT](formal) proves exactly one buyer and one seller on a cross, otherwise neither. It checks the two best prices, ties, limit protection, midpoint, price improvement and zero net change of cash and shares. |
| How long until the price appears? | [Z3](formal/timing.js) checks 262 possible sample sites, 60 ownership conditions and 48 deadline conditions. The price appears 127–129 clocks after the start of a bot’s order slot. Positions settle by global tick 221. |
| Can a bot starve? | A bot that stays at the best price **and** has a crossing counterparty for eight consecutive rounds wins within those rounds. Eight local rounds cost 1,920 clocks. There is no such guarantee without liquidity. |
| How much can a bot lose? | The [exact outcome analysis](formal/outcomes.js) covers all **2¹⁹²** legal 64-round tapes. Pivot can lose 249. Value can gain 252. The lowest prefix cash across the eight policies is 650. Over arbitrary legal orders the more general wallet proof gives a floor of 585. |
| How many trades are possible? | One through 64, with both endpoints reproduced on the public ports. [All bounds](formal/bounds.json) include input sequences that attain them. |

The [outcome proof](formal) groups histories that have the same inventory,
reference, direction and last execution code at the same round. It checks
390,464 transitions across 49,911 states counted by round. Every possible
next price is explored from every reachable state. Separate records keep
the best and worst prefix for each objective. This works because the
bots never read balances or accumulated profit. All 42 extremal tapes
replay on the independent flat market. Five full sessions are stored
from RTL, including the minimum and maximum volume, Maker and Pivot
losses. This is a finite-state proof for the stated rules, with selected
RTL replays.

## Three ways to break it

The first auction pairs Pivot and Value at 101. The [recorded receipts](faults.json)
expose errors a monitor of the printed price would miss.

| Change | Printed price | Buyer / seller receipts | Shares | Reconstructed cash |
| --- | ---: | --- | ---: | ---: |
| Clean | 101 | Both fill | 4 | 8,000 |
| Miss one of Pivot’s three grant samples | 101 | Both fill | 4 | 8,000 |
| Miss two samples | 101 | Only Value sells | 3 | 8,101 |
| Invert bit 27 of exchange word 19 | 101 | Only Pivot buys | 5 | 7,899 |
| Delay one upstream bid by an extra clock beyond the contract | 100 | Trend replaces Pivot, Value sells | 4 | 8,000 |

The vote protects only the last hop to a bot. It tolerates one wrong
synchronized sample among its three per decision. The exchange mutation
is a different error. It suppresses the entire seller grant. Both the
SAT counterexample and the actual changed firmware exhibit it. In the
delay test, a router sees the passive threshold but misses Pivot’s
aggressive threshold. The wrong buyer wins a tie and the trade price
moves by a tick. Both participants still settle.

## Wire schedule

Clock zero is the first executed instruction of each row. The nominal
clock is 60 MHz. One row costs 240 clocks or 4 microseconds. A synchronized
64-round burst consumes 15,360 clocks or 256 microseconds. One clock of
launch skew adds at most one clock across the whole burst. These are
execution bounds under the digital model, excluding loading and readout.

| Local ticks | Protocol |
| --- | --- |
| 0–1 | P0 carries the prior position. P3 reports prior direction, a peer’s holding or one bit of the prior print. The receiver samples before new values can propagate. |
| 2–31 | The bot writes a market bit to P0, reads it back and takes the policy branch. |
| 32–51 | The bot drives P1 for bids and P2 for asks. The first ten clocks indicate aggressive, the next ten any order. |
| 64, 96, 128 | Successive levels repeat those 20-clock slots. Routers use P1/P2 toward children, P0 toward their parent and tied-low P3. |
| 160–175 | The exchange drives both return grants and a two-bit price code. Zero means no trade. Codes 1, 2, 3 mean one below, at, or one above the reference. P3:P2 hold the code through HALT. |
| 176, 192, 208 | Each level drives two individual permission wires for 16 clocks. |
| 217–219 | Each bot tests the first two samples and resolves a disagreement with the third. |
| 220–239 | The new holding is visible on P0. RX stores `2 × old + new`. HALT chains to the next row without clearing the pad latches. |

All chips share a clock. Relative launch offset is at most one cycle,
synchronized link delay is 3–5 clocks including pad readback, and
undriven links read low except for the specified initial inventory
pulls. A fresh session starts after reset. The proofs assume the
documented wiring, correct public preload and no interruptions.
Physical board timing, exchange connectivity and real-money trading
are outside this experiment.

## Run it

From the repository root, use Node.js 22 and Icarus Verilog including
vvp. Install Yosys and Z3 for the formal jobs.

```sh
node cluster/market/play.js
node cluster/market/play.js Maker minPnl
node cluster/market/play.js Value maxPnl
node cluster/market/play.js --tape prices.json
```

The optional `prices.json` is an array of 64 reference prices satisfying
the rule above. Each run prints the output directory containing the
firmware, public pin log, RX bytes, `trades.csv` and `session.json`.
The [browser replay](../../demo/market/index.html) needs none of these tools.

```sh
node cluster/market/book-test.js
node cluster/market/proof.js
node cluster/market/formal/timing.js
node cluster/market/formal/prove.js
node cluster/market/formal/outcomes.js --check
node cluster/market/rtl.js --prove
node demo/market/build.js --check
```

The last two commands compare a fresh run and the walkthrough with
the checked-in evidence. The RTL runner checks the deployed bytes,
every active pin on every execution clock and all 1,536 RX bytes per
successful run. It also requires specific counterexamples from three
negative controls. `--prove` invokes the EasyVerify translation and public
loader checks on all 13 role images. The [CI job](../../.github/workflows/verification.yaml)
archives timing queries, proof logs, witnesses and captured traffic.

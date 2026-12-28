# One tick changes who trades

In auction 34, lower the reference from 102 to 101. **The trade still
prints at 101.** Buyer 35 and seller 39 give way to buyer 33 and seller
42. Even after the feed returns to its original path, 12 later auctions
change counterparties. Six also change price, including the last.

Open the [offline walkthrough](../../../demo/exchange/index.html) locally
or inspect the three [64-bot RTL sessions](results.json). Participant
IDs and round indices start at zero in the files. Auction 34 is row 33.

The third feed repeats 96, 100, 97. **Fourteen auctions end without
a trade.** The first is auction 25. Trader 25 bids 95, trader 19 asks
97 and nobody changes position. This tests the case where both sides
have orders and neither receives a grant.

## One book at two scales

| Standard 64-round feed | Connected RTL | Software replay of checked programs |
| --- | ---: | ---: |
| Traders | 64 | 65,536 |
| EasyVerify wrappers | 192 | 196,608 logical |
| Distinct firmware images | 16 | 26 |
| Orders submitted | 1,914 | 2,585,836 |
| Traders submitting at least once | 63 | 56,902 |
| Trades | 64 | 64 |
| Distinct traders filled | 52 | 128 |

Every [desk](index.js) runs [eight strategies](../README.md). Echo
watches Trend on the preceding desk. Fade watches Echo on the next.
Other inputs include the previous move and bits of the last clearing
code. All desks compete in **one auction for one unit** per round.

Before RUN, the host loads direction bits, desk-specific threshold
comparisons and tie priorities for 64 auctions. Traders can abstain,
bid when flat or offer when long. Limits lie one tick above or below
the reference and expire each round. Crossing bids and asks trade at
the average of the two best limits. Ties go to
the smallest `participant ID XOR phase`. The 64-bot run advances the
phase by one. The large replay advances it by 1,025 modulo 65,536 to
spread first priority across desks within 64 rounds.

## Where the clocks go

For `N = 2^D` traders, two binary trees of `N−1` routers each, one
exchange and one direction register give `3N` copies of the
[unchanged chip](../../../src/tt_um_easyverify.v). Each order wire
reports aggression for ten clocks, then participation for ten.
Routers remember the preferred child and forward the best level.
The exchange broadcasts a two-bit price code and returns grants
through the trees. Traders vote on three samples of the final grant
and record old and new holdings in RX.

| Event, in local clocks from tick zero | Formula | 64 bots | 65,536 bots |
| --- | --- | ---: | ---: |
| Order starts | 32 | 32 | 32 |
| Exchange publishes price and grants | 64 + 32D | 256 | 576 |
| Grant reaches the trader wire | 64 + 48D | 352 | 832 |
| Updated holding appears | 76 + 48D | 364 | 844 |
| Next round starts | 96 + 48D | 384 | 864 |

At a nominal 60 MHz the bursts budget 409.6 and 921.6 microseconds
for execution, excluding load and readout. The RTL bench uses a common
clock and ideal digital wiring. Neither run measures board timing.

## What was verified

* [Packed program checks](proof.js) cover 19,278 local paths across
  [14 sizes](profiles.json), including one bad final grant sample.
  Earlier routing errors and two bad samples can still change outcomes.
* [Structural and temporal proofs](formal/README.md) cover best-price
  selection, tie priority, paired settlement and conservation for
  arbitrary legal books. With phase advancing by one, a trader staying
  at the best price with a crossing counterparty for N rounds must fill.
  This bound assumes continuity across bursts. The 1,025-step replay
  uses a different rotation.
* The [RTL bench](tb.sv) checks launch, ownership and contention.
  The [scorer](score.js) checks every public pad clock and all 12,288
  RX bytes per session against independent scans of the orders.
* The [large replay](large.js) first matches all three RTL sessions.
  It then evaluates 12,582,912 individual role executions at depth 16,
  checking every grant path, position and account against a separately
  sorted book. The [summary](large.json) includes all 64 trade pairs.
* [Price sensitivity](formal/shocks.json) covers all 77,170 legal feeds
  within two edited entries of the 64-bot baseline. Every auction in
  that neighborhood clears. Absolute prices, cash and marked profit
  are external accounting on synthetic data.

## Reproduce from the repository root

Use Node.js 22, Yosys, Z3 and Icarus Verilog with vvp.

```sh
node cluster/market/scale/proof.js
node cluster/market/scale/formal/prove.js
node cluster/market/scale/formal/shocks.js --check
node cluster/market/scale/rtl.js
node cluster/market/scale/large.js --check
node demo/exchange/build.js --check
```

The RTL command validates the images and loader, runs all three feeds
and [tests five corruptions](negative.js) in copies of the baseline
capture. To repeat the scoring and corruption checks without simulation,
substitute its output folder under `out/market64` for `RUN_FOLDER`.

```sh
node cluster/market/scale/rtl.js --replay RUN_FOLDER
```

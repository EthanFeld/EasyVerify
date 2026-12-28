# What can the market guarantee?

**Can a bot lose money even if every fill earns a tick against the
reference price?** Yes. Maker posts only passive orders. Every purchase
is one tick below the contemporaneous midpoint and every sale is one
tick above it. A position carried into a price change can lose more.
The minimum terminal marked profit for Maker is **−69** in this model.
[Replay the price tape](bounds.json) under `bots[3].minPnl.tape`.

## Reproduce from the repository root

```sh
node cluster/market/formal/prove.js
node cluster/market/formal/outcomes.js --check
```

The first command uses Yosys and Node.js. The second uses only Node.js.
The SAT models, scripts, solver logs and witness VCDs go in a fresh
`out/market-proof/run-*` directory. An expected counterexample uses
Yosys `-falsify`, so failure to find one fails the run. The exact outcome
checker rebuilds its results before comparing with the checked-in report.
Run `node cluster/market/formal/outcomes.js --write` to regenerate it.

## Which questions use which inputs?

| Question | Inputs | Method |
| --- | --- | --- |
| Does every crossing trade at the right price? | Arbitrary orders, starting positions, priority phases and references | Combinational SAT on the two trees and exchange |
| Can a best-priced order starve? | Arbitrary successive orders, actual inventory updates, rotating ties | Temporal induction plus witnesses |
| Is there enough cash to settle? | Any allowed sequence of fills and prices through round 64 | Temporal induction plus a tight two-account example |
| How much can each specific strategy make or lose? | Fixed eight strategies, initial state and all legal 64-round reference tapes | Exhaustive dynamic programming, with a concrete tape per optimum |

### From firmware to the market model

[Extract the role tables](tables.js) from packed firmware by running the
EasyVerify interpreter on the 108 merger and nine exchange input classes.
The [local checker](../book-test.js) validates all 240 clocks, including
the stable input windows. Extraction checks that higher and lower mergers
have the same logical table and that the returning grant cannot alter
the order already sent. With no grant, neither child may receive one.
The [SAT model](market.sv) uses the extracted tables at every node, plus
the measured two-bit price, with a separate flat price comparison as
the specification. One SAT step represents a complete auction row.
This composition assumes the local timing and wiring contracts hold.

A successful proof requires an indivisible purchase and sale between
two distinct accounts exactly when the best limits cross. The price
must average those limits. Equal limits select the smallest
`bot index XOR phase`. No buyer exceeds its limit, no seller receives
less than its limit, and the quantity and balance changes sum to zero.
Both aggressive participants improve on their limits by one tick.
There are witnesses for all three trade prices and for no trade.

**A bad trade with a plausible price.** Flip bit 27 of the midpoint
grant instruction in the actual exchange image. With orders from bots
0 and 1 only, both aggressive, a price of 100 still appears. Buyer 0
acquires a share and owes 100. Seller 1 gets no fill. Holdings change
from four to five and total cash falls by 100. The local checker rejects
the image, and Yosys independently exhibits the conservation failure in
`one-sided/missing-sale.vcd`. The same bug is reachable on the actual
opening orders. In `one-sided/opening.vcd` Pivot pays 101 while Value
keeps its share. The clean and corrupted cases print the same price.

### Waiting and solvency

The priority low bits cycle through 0 to 7. An active order tied at
the best price with a crossing counterparty is *eligible*. Every
eligible order wins by its eighth consecutive eligible round. A better
order on its side, a pause, or no crossing counterparty breaks the
streak. The induction invariant bounds consecutive misses by
`(phase − bot index − 1) mod 8`. The eighth round is reachable. A
frozen phase allows eight misses. Eight complete rows consume 1,920
execution clocks, or 32 microseconds at 60 MHz, excluding startup,
loading, refill and readout. There is no bound on time without liquidity.

The [wallet proof](wallet.sv) starts each account with 1,000 units
of cash and either zero or one share. It marks holdings at a **fixed**
100 only for the invariant. A fill at any price from 95 to 105 changes
this marked wealth by at most five. Through row `t`, the distance from
initial wealth is at most `5 × t`. Subtract five from this bound when
the change of inventory has different parity from `t`, since then at
least one row was idle. That gives a sharp **585–1,415** interval for
cash at every prefix through 64 rows.

For tightness, participant 0 crosses and participant 1 posts passively.
They alternate a purchase by 0 at 105 and a sale by 0 at 95. After 31
pairs, one more purchase and an idle round, their balances are 585
and 1,415. The solver checks both row types and the idle row against
the market tables, then checks both balances through the wallet model.
These witnesses permit arbitrary orders. The eight actual policies
obey a stronger cash floor.

## Exact outcomes for the eight strategies

The initial reference is 100, the prior direction and print code are
zero and [the policy](../policy.js) fixes initial holdings. Each new
reference is an integer from 96 to 104 different from the previous one.
There are exactly **8⁶⁴ = 2¹⁹²** tapes. Profit here is ending cash plus
ending position times the last reference, less starting cash and
starting position times 100. This is a synthetic market with no fees.
These extrema are conditional on its rules and say nothing about
future prices or the likelihood of any tape.

| Bot | Terminal profit | Minimum cash at any prefix | Fills |
| --- | ---: | ---: | ---: |
| Trend | −165 to 19 | 737 | 0 to 40 |
| Value | −10 to 252 | 994 | 0 to 63 |
| Pivot | −249 to 62 | 650 | 1 to 63 |
| Maker | −69 to 188 | 934 | 0 to 63 |
| Echo | −106 to 103 | 896 | 0 to 28 |
| Fade | −42 to 78 | 862 | 0 to 24 |
| Flow | −147 to 39 | 756 | 0 to 32 |
| Anchor | −50 to 204 | 952 | 0 to 61 |

Total trades range from **1 to 64**. Each extremum has its own witness.
Adding individual best cases would mix different histories.

[The optimizer](outcomes.js) checks packed bot orders, position changes
and fill records before exploring the combined market. At round `t`,
the eight position bits, latest reference, last direction and print code
determine every future response to a given price suffix. Phase comes
from `t`. Cash and fill counts never affect a bid or ask. Consequently
each objective needs only its best prefix to a given state. Replacing
a worse prefix preserves the suffix trades and improves or preserves
that objective. This argument would have to change if a bot consulted
cash, costs, average prices or additional history.

The checker visits 49,911 states counted across layers and 390,464
outgoing transitions. It tracks the exact number of paths per state
and checks their sum against `8^t` at every layer. Separate predecessor
links recover 42 witnesses. The independent flat policy replays each one.
As a second check, explicit enumeration of all 4,096 four-round tapes
must agree with all 42 short-horizon extrema. The large exhaustive
result is a finite-state calculation using role summaries. Public-pin
RTL replay is a separate test on selected tapes.

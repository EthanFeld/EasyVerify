# How far does one tick travel?

At auction 34 change the public reference from 102 to 101. The execution
price stays at 101, while buyer 35 and seller 39 give way to buyer 33
and seller 42. Restore the unchanged feed for the remaining 30 auctions.
**Twelve later auctions still change counterparties**, including the
last. Six of those trades change price too. Every auction still clears.

## Run from the repository root

```sh
node cluster/market/scale/proof.js
node cluster/market/scale/formal/prove.js
node cluster/market/scale/formal/shocks.js --check
```

The SAT proof requires Yosys. The other checks use Node.js. Scripts,
solver logs, truth tables and reachability witnesses are written to a
fresh directory under `out/market-scale-proof`. Use `--write` in place of
`--check` to regenerate [the small price-shock report](shocks.json).
Its time and participant indices are zero-based.

## Every legal book, 8 to 65,536 participants

For depths 3 through 16, the [local checker](../proof.js) establishes
the timing and behavior of the packed roles. The [solver driver](prove.js)
replays 5,040 nominal traces across all 133 depth/height combinations
and 14 exchange schedules, comparing them with the [extracted packed
tables](../../formal/tables.js) used in the SAT model. Those tables
record each winner, return direction and price decision.

The [structural induction](book.sv) applies to **arbitrary orders**,
including books that the eight demo strategies may never submit.

1. A leaf contributes either one buy level, one sell level, or no order.
   The side follows from its one-bit inventory. An inactive leaf cannot fill.
2. A nonempty subtree reports the best level among its leaves. Among
   equals its champion minimizes the full participant ID XOR phase.
   The solver considers every split bit from 0 to 15, any common upper
   prefix and arbitrary lower suffixes. It checks the winning level
   and ID by an independent full-rank comparison. A champion dominating
   an arbitrary descendant in either child still implies that the
   merged champion dominates that descendant. The ID is a proof label.
   The firmware only forwards the level.
3. On the return path a granted, nonempty subtree enables exactly the
   child containing that champion. A denied or empty subtree enables
   neither. By induction only the winning leaf can fill.
4. A crossed book grants both sides at the average of their limits.
   A noncrossing book grants neither. Disjoint buy and sell leaf sets
   make the two winning IDs distinct. Equal and opposite cash and
   inventory changes follow. Solver witnesses cover all three price
   choices, no trade, and a tie won by ID 65,535.

Changing a single drive bit in the packed exchange's midpoint path
preserves the published price of 100 and the grant to buyer 0. It drops
the grant to seller 65,535. The resulting conservation failure produces
`damaged/missing-seller.vcd`. This control uses the corrupted *base*
exchange table in the wide tree. It does not assume identical PC numbers
across scheduled images.

## What does a deadline mean here?

The [temporal proof](service.sv) follows a symbolic participant through
up to 16 real routing decisions and the exchange table. All sibling
summaries and the opposite quote can change on every row. A participant
is eligible when its order is tied for best or better on its side and has
a crossing counterparty. For a rotating phase and N participants, **N
consecutive eligible rounds guarantee a fill**. There is no such guarantee
for an order that loses eligibility.

The invariant bounds consecutive misses by
`(phase − watched ID − 1) mod N`. When that distance wraps, the watched
ID has rank zero. SAT proves the bound by induction for every supported
depth, starting phase and watched ID. Holding the phase constant gives
a counterexample. For every size, a sparse two-bid, one-ask construction
with actual position changes attains the last allowed round. The last
ID waits as each earlier phase gives first priority to a different
eligible buyer. The next buyer supplies the share on the previous round.

For 64 participants, one full rotation fits a 64-row burst of 384 clocks
per row. That gives 24,576 execution clocks or 409.6 microseconds at
60 MHz, excluding setup, launch skew and readout. For larger markets
the theorem assumes positions and phase continue correctly across
bursts. It does not supply a hardware restart procedure or a bound on
the wall-clock duration of a refill.

## Every nearby tape, 64 participants

[The shock search](shocks.js) explores the standard 64-round feed plus
every legal replacement of one or two entries with another integer
from 96 to 104. The starting reference is 100 and consecutive equal
prices are forbidden. Adjacent replacements can be legal jointly even
when one alone would create a repeat. A separate path-count recurrence
over the last reference and number of edits verifies the search size.

| Edited positions | Legal tapes |
| --- | ---: |
| None | 1 |
| One | 394 |
| Two | 76,775 |

Across **77,170** tapes, every auction trades one unit. Terminal marked
profit over all participants ranges from **−22 to +27**. The largest
absolute change for one participant relative to its baseline is 22.
Participant 48 goes from zero to −22 when observations 49 and 50
change to 102 and 104. Separate tapes witness the extrema.

Of 54 legal single-entry substitutions by exactly one tick, ten change
a later trade. The opening example changes the most later trades.
The changed row itself is excluded from the count. A change of both
parties and price in one auction counts once. Earlier decisions are
unchanged. The inherited inventory, direction and last price code carry
information forward even after the reference returns to its original
path.

The search uses checked bot, lag and exchange tables and the proved
flat ranking. Every strategy reads the same pre-trade snapshot. The
[separate reference implementation](../index.js) replays the baseline,
all single-tick edits and every reported extremal witness. The replay
checks prior rows for future-price leakage, then compares participants,
prices, holdings, cash and marked profit throughout. These are exact
bounds within this finite neighborhood of one feed. The larger book
theorem concerns market behavior and makes no profit guarantee.

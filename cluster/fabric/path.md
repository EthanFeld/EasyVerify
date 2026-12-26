# Row and data agreement on a synchronous link

[ev_path](path.sv) carries one bit in one direction within an island. The sender supplies a drive flag and a seven-bit row tag alongside the data. The local wrapper passes its input through two registers before the core makes a decision. The path delays the tag and drive flag to match that decision edge. The schedule monitor uses `sampled` to decide whether a required read had a valid driver for the current row.

For `D = EXTRA + 3` and a decision visible at tick `t`, the [independent history check](path_formal.sv) proves all of the following.

- `sampled` is high exactly when `active` stayed high from `t-D` through `t`, the sender drove at `t-D`, and the source row at `t-D` equals the current row.
- When sampled, the receiver's value at the decision edge equals `bit_in` at `t-D`. The checker reconstructs the two wrapper input stages and the decision edge from the public `bit_out` signal. Its data history keeps shifting even through inactivity.
- If each successive row holds or increments by one modulo 128, any intervening increment excludes a valid sample, including a wrap from 127 to 0. A real batch has at most 64 rows. An inactive edge between batches flushes old tags even if the next batch reuses the same row number.

The induction starts with one inactive edge to flush the path. All later inputs are arbitrary. The solver checks the ordered-row implication while allowing any tag history. A producer that jumps to another row and back to the same tag within the delay window can satisfy the endpoint comparison. In the island, [ev_launch](launch.md) advances sequentially and deasserts active between batches.

Run `node cluster/fabric/path.js` at the repository root with Yosys and Node.js on PATH. The proof covers unbounded time separately for `EXTRA=0,2,4` (3, 5 and 7 clocks). Each configuration adds four SAT reachability checks. They require traces of a delivered one, a rejected 62-to-63 transition, a rejected 127-to-0 wrap and a rejected transfer interrupted by inactivity. These queries deliberately falsify unreachability and save VCD traces under `out/path/`.

These checks establish the local digital contract for the stated register counts. They do not establish physical timing closure, a clock-domain crossing, or the correctness of the surrounding program.

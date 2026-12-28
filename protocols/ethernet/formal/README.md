# Ethernet bit timing and CRC proofs

Run `node protocols/ethernet/formal/prove.js` at the repository root with Node and Yosys on PATH. It assembles the current images, checks the binary and hex exports, and initializes program RAM in a scratch copy of [ev_core.v](../../../src/ev_core.v). The copy exposes the existing elapsed counter. Execution logic stays unchanged. Each run starts with reset and start, with writes and chaining disabled.

## Three temporal inductions

* [TX](tx_formal.sv) checks every input stream against a six-clock cell. The core reads valid on P3, reads P2 one cycle later and starts the first half one cycle after that. A one drives negative then positive, a zero positive then negative, three clocks per half. For a continuing stream it reads valid at cell offset 4 and data at offset 5. After the last bit the positive tail lasts 15 clocks including any final positive half. The proof also checks quiet, rearm and the halt path if valid reappears at the rearm check.
* [RX](rx_formal.sv) allows arbitrary pins on every tick. It checks first-half sampling one tick after carrier acquisition, a three-sample search for the opposite sign, and a one-clock data strobe after the detected midpoint. The receiver checks carrier three clocks after each midpoint and samples the next first half at offset 4. A missed window drives P2 without P3 and suppresses further strobes while carrier stays high. The proof checks the two-clock carrier polling loop, release and rearm, including halt on premature carrier return.
* [Clock recovery](cdr_formal.sv) drives a continuous Manchester stream independently of receiver state. The payload is arbitrary. Each sampled half lasts 2–4 receiver clocks and adjacent midpoints are 5–7 clocks apart. Within those bounds every choice may change every cell, including opposite excursions on successive bits. Induction checks exactly one recovered strobe per bit with the source data, output enables and no extra pulses for streams of unbounded length. An edge sampled at tick `m` drives the strobe immediately after tick `m+1`, visible before tick `m+2` in the SAT trace.

These are synchronized digital samples. For an ideal constant period of 5-7 receiver clocks per bit, rounding transitions to the next sample gives half widths of 2-4 and midpoint distances of 5-7 regardless of initial phase. Six clocks per bit corresponds to 10 Mb/s at 60 MHz. Loader transactions, analog behavior, metastability and errors outside the timing window are outside the clock recovery guarantee.

The runner prints its scratch directory under `out/ethernet-formal/`. Each good image must pass induction. Six additional bounded queries require reachable traces, including a 5-clock gap followed by a 7-clock gap and a missing-edge recovery. Three deliberately corrupted images must each produce a counterexample.

## MAC CRC and frame check sequence

Run `node protocols/ethernet/formal/crc.js` separately. It adds read-only observation ports to a scratch copy of [the MAC](../ev_eth_mac.sv) under `out/ethernet-crc/`. The [CRC harness](crc_formal.sv) checks one clock transition from **every** possible initial register state. It compares both reflected CRC registers against a left-shifting, normal-order `0x04C11DB7` reference, including initialization, holds, final inversion, serial bit order and the receiver's frame verdict.

For the paired proof, start with an aligned receiver and equal CRCs. Transfer one bit at the end of each six-clock cell. The body preserves equality for any sequence of data and pad bits. At FCS entry the register values can be any common 32-bit prefix CRC. After `i` FCS bits, the transmitter's upper `i` bits are zero and the XOR of the two registers equals the reference CRC started at zero and advanced over `i` ones. The poisoned case changes the first one to zero. The solver checks entry, preservation on every edge and the final step. After 32 bits the receiver holds `0xDEBB20E3` for a clean FCS and a different residue for the deliberately poisoned FCS.

This induction is independent of prefix length. Frame admission, delimiter acquisition, clock recovery and full-packet reachability are separate checks. Three transition witnesses exercise FCS entry and both exits. Three mutations change a TX tap, the expected residue and the emitted FCS polarity.

Both runners use Yosys `-falsify` for witnesses and deliberate mutations. A model reported as `FAIL!` for those queries is expected. Inspect the VCDs alongside the generated Yosys scripts.

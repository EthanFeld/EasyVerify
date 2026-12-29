# Blind programming brief · HDQ8 register read

Implement one complete single-byte HDQ read with **one** unmodified
EasyVerify chip. Submit **one** static EasyVerify assembly file named
`read.ev`, at most 64 words after `compact`. Use normal single-lane
mode. Never reload, reset, change operating modes, inspect host signals
or rely on an external helper between RUN and completion. A new RUN
may follow either success or failure, using the same image.

## Digital contract

Use a 1 MHz chip clock. All counts below are integer microseconds.
Tick 0 is the first executing tick after launch. A drive at tick t
sets the pads after that rising edge. The resolved P0 level in this
interval reaches the instruction input at tick t + 3. The bus is
initially high. Use only P0, open drain with a pull-up. All outgoing
value latches must stay zero and P1–P3 must always be released. Inputs
other than P0 are arbitrary. The peer never drives during the command.

* TX at RUN is the bit reversal of the eight-bit command, with command
  bit 7 equal to zero for a read and bits 6–0 the runtime address
  (0–127). The address is a wire field, independent of any register map.
* Issue a break low for 210 ticks, then release for 50 ticks. Send
  eight command bits, least significant bit first, with falling edges
  at 260 + 200i for i = 0…7. Pull low for 40 ticks for a one and 120
  for a zero. Release between pulses and remain released after the last.
* The peer's first falling edge F0 is 190…320 ticks after the **falling**
  edge of the last command bit (tick 1660). The next seven falls have
  independent spacings of 190…250 ticks. The peer sends the data byte
  least significant bit first. Each low pulse lasts independently
  32…50 ticks for one or 80…145 for zero. Otherwise the peer releases.
  A fall at F is visible to the core at S = F + 3.
* After all eight bits, HALT on tick S7 + 250. RX is the bit reversal
  of the peer byte. No other success is allowed in the tested domain.
* A missing or late first fall must fault at tick 1660 + 320 + 3.
  A missing or late subsequent fall must fault at tick S(previous) + 250.
  A fall **on** either deadline must work. On fault retain exactly
  the already received prefix, shifted into the low bits of RX.
* Also handle a zero pulse that stays low for 146 ticks or indefinitely.
  If the synchronized line is still low on S + 145, fault on that tick
  with this zero included in the prefix. A 145-tick zero must work.
  Fault means hardware timeout, done asserted and all pads released.
  Only the first failing event is scored. Before another RUN the peer
  returns to idle. Earlier-than-legal falls, noise and malformed short
  pulses are outside the contract.

## Examples and provenance

For address 0x25 the host sends TX 0xA4. A reply of 0x96 yields RX
0x69. If the peer first falls at 1860 and uses 200-tick periods, HALT
is at tick 3513. With no reply, fault at 1983 with RX zero.

This is a scoped digital timing profile of TI's [HDQ Communication
Basics](https://www.ti.com/lit/an/slua408a/slua408a.pdf), figures 1–4
and table 1, using the bq270x0 timing ranges. See the [bq27000 data
sheet](https://www.ti.com/lit/ds/symlink/bq27000.pdf) for command
polarity. The exact chosen host pulses, nominal clock, +3 observation
model, halt, error deadlines and prefix reporting are trial conventions.
No claim of electrical compliance or 16-bit coherent reads is requested.

The first delivered file is scored as-is on the withheld cases.
Local self-tests are allowed. No changing the contract or scoring code.

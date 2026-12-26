# One bit apart

Open [index.html](index.html) locally. Everything the viewer needs is
inside that file. The traces come from a [Tang Nano 20K recording](../../fpga/tang20k/blind/EVB-20261226204909898.json).
The FPGA ran all tasks at a common internal 60 MHz with programmed peers.
The nominal frequencies in the contracts describe the intended protocols.
No external peripherals were connected.

## What to look for

- **NEC** starts at tick 899. The original program drives P0 high for
  one more tick. Select **Fit all** for the full frame and **First change**
  to return to the close-up.
- **TM1637** diverges at tick 5. A drives P0 low while B releases it.
  The dashed middle line represents high impedance. The recording does
  not report the voltage of a released pin.
- **HC165** has identical drives. The original receives 0xA6 and the
  mutation finishes with 0x00. Both report a clear engine fault flag.
  Only the final receive register was recorded. The S lines show the
  programmed peer inputs from the vector bundle.

Tap the plot or move the slider with arrow keys to inspect a tick.
The axis labels are time boundaries. Each tick begins at its left
boundary and ends at the next one. The right boundary is exclusive.
Word, bit, case and tick numbers start at zero.

## Rebuild and verify

Run from the repository root with Node 22.

```sh
node demo/blind/build.js
node demo/blind/build.js --check
```

The builder checks the recording digest and every raw frame, including
the ping. It compares all response bytes with the RTL predictions in
[vectors-browser.js](../../fpga/tang20k/blind/vectors-browser.js).
For task index `i`, it pairs nominal case `4*i` with mutation `120+i`
and verifies the one-bit firmware difference. It decodes the enable mask
and drive value from each recorded transition. A mock document runs the
embedded viewer and checks every displayed output tick and cursor actions.
The check mode also requires byte-for-byte agreement with the saved page.

The 22 transmit examples have a first divergent drive tick. All eight
receive examples have different final RX bytes and identical drive
traces. The other 90 nominal cases and four timeout probes are validated
during the build and omitted from the comparison view.

# Full-duplex UART through the paired loader

One RUN sends one byte on P0 and listens for a different byte on P3. The two programs share the start command. The incoming start bit can arrive before, during or after the outgoing start bit. Both directions use 8N1, LSB first. Each bit lasts 521 clocks, about 115,163 baud at a nominal 60 MHz.

## Run the demonstration

From the repository root with Node.js, Icarus Verilog and VVP on PATH, run the following.

```sh
node protocols/duplex/test.js
node protocols/duplex/test.js --save
```

The second command also updates [results.json](results.json). Both commands compact [UART TX](../serial/uart-tx-115200.ev) and [UART RX](../serial/uart-rx-115200.ev), then compile and run the [Verilog testbench](tb_duplex.v) against the wrapper and cores. The host pushes the actual words through the public pins. The bench has no access to internal registers or program memory.

## Reproduce the transfer on the host

1. Send CLEAR with payload `0x00`. PUSH the nine compacted TX words to A, least significant byte first per word. Check ready.
2. Send CLEAR with the special payload `0xa5` to retain A and select B. Check that ready has dropped, then PUSH the ten compacted RX words. Check ready and no loader error.
3. Hold the incoming line at mark before RUN. Supply the outbound byte with RUN. A uses local P0 on physical P0, while B samples local P1 on physical P3. The independent peer can now start its frame.
4. Select status with UIO4 high. Busy stays high while either program runs. Done requires both programs to finish. A receiver fault can appear while TX is still running. Wait for completion, then discard incoming data on fault.
5. With the request low, set UIO4 low and UIO5 high to read raw B RX. Apply `decodeRx` from [the serial builders](../serial/index.js) to reverse bit order. Selecting UIO5 low reads A, which samples nothing in this application.
6. RUN again to reuse both images. ABORT releases the pins and keeps the images loaded. Ordinary CLEAR resets the loader to single mode.

The aligned test sends `0xa3` as the peer sends `0x96`. Both start bits begin at execution clock 521. Raw B RX is `0x69`, and host decoding recovers `0x96`.

## Verification boundaries

The bench checks P0 on every execution clock, including the initial mark, the start bit, eight data bits, the stop bit and any additional idle time. It checks all output enables and the aggregate status as well. P1 and P2 are held low to expose incorrect input routing. Five clean frames exercise both completion orders and a simultaneous finish. A low stop bit and an absent start exercise receiver faults. A separate mid-frame ABORT verifies image reuse. No receive data is trusted after a fault.

Timing uses the wrapper's two-stage input synchronizer in RTL. Cycle counts include the terminating edge and exclude host handshakes, upload and the separate abort test. The demonstration assumes a synchronous digital peer at the programmed bit period. Board timing, asynchronous sampling margins and continuous streams are outside its scope. TX requires idle bias while released, and RX must be rearmed for each new frame.

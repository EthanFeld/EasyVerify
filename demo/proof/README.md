# Firmware lab

Download [index.html](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/proof/index.html)
and open the saved file in a browser. Everything runs offline. The traces
are recorded simulations. The symbolic comparison runs in the browser.

[![Vela reference and changed output disagree on the held-out input](preview.png)](index.html)

## Two things to try

1. Choose **Flip bit 29**. Select any of the four public examples. They
   match even though the modified program waits for P0 instead of P2.
   Switch to the held-out input and select **First error**. Compare
   the outputs at clock 29. Try **Flip bit 17** to isolate a sampling error.
2. Choose **Fit a program**. Compare the cost of the earlier search with
   the compacted image and step through the recorded run. The earlier
   search needs 97 slots. The smaller image uses eight instructions in a
   loop and a HALT, leaving 55 slots free.

## Rebuild and verify

From the repository root, use Node 22 with Icarus Verilog and VVP on PATH.

```sh
node demo/proof/build.js --check
```

[The build](build.js) runs the [core fixture](tb_proof.v), compares its
results with the interpreter, bundles the actual compiler and validator,
and exercises [the interactive controls](smoke.js) before checking the
saved page. Omit `--check` to regenerate it. The fixture exercises one
engine with synchronized inputs. The [USB](../../protocols/usb) and
[bridge](../../protocols/bridge) tests separately load the complete chip
through its external pins. See the [verification limits](../../docs/verification.md).

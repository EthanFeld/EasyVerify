# Who gets the wire?

Download [index.html](index.html) and open the saved file in a browser.
The page runs offline and needs no board or server. It includes all 256
requests from the [Tang Nano 20K run](../../fpga/tang20k/grant).

1. Start with **Three false grants**. The raw mask is 0111. The driver
   mask is 1000 and only sensor 3 sends the byte 3B.
2. Move the fault to tick 30. The raw reading becomes accurate. The
   selected sensor stays the same. Changing the input also changes the
   data byte because the board loads the input XOR a sensor constant.
3. Choose **Idle wire**. The raw bits all say yes, yet the line stays
   idle. Choose **Priority idle** to see a requester reclaim a slot.

The packet bytes, diagnostic mask, observed drivers, received byte, clock
count and host timing come from the [recording](../../fpga/tang20k/grant/EVG-20261226192558127.json).
The timing illustration derives its three bit patterns from the request
and the digital injection rule. They represent the values available to
the transmitter. The recording contains only the final raw sample and
the observed outcome. The [firmware explanation](../../cluster/route/bus/noise.md)
describes the cases where the third branch can be skipped.

Use Node 22 from the repository root to regenerate or check the standalone file.

```sh
node demo/grants/build.js
node demo/grants/build.js --check
```

The builder verifies the capture digest and calls the independent
[packet checker](../../fpga/tang20k/grant/check.js). It runs the generated
script in a mock document, exercises all settings through button clicks
and compares the displayed packets and the illustrated votes to the capture.
The check also requires an exact match with the committed HTML.

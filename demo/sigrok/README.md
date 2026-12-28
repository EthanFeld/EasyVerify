# Protocol explorer

[Download index.html](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/sigrok/index.html) and open the saved file in a browser. It contains the measured digital RTL waveforms, decoder annotations and executable firmware listings for 101 examples. The page works offline.

![SPI flash read shown with clock, both data directions, select and the matched address](preview.png)

1. Select **spiflash**. The command reads two bytes at address 012345 hex. Click the final data annotation and **Fit selection** to inspect MISO.
2. Select **Change one byte**. The flash now replies AB CC in place of AB CD. Check the match rules, then select **Restore original**. Forty cases have alternate captures, including checksum failures in **modbus** and **lin**.
3. Select **usb_request** and open **Row bytes**. Two copies of a three-word program use different byte streams to replay both USB rails. The status exchange completes a SET_ADDRESS request.

Drag the waveform to pan. Scroll over it to zoom. The keyboard controls are plus, minus, the arrow keys and Home. A URL fragment such as `#ds243x` opens a specific case.

See [reproduction instructions and scope](../../challenge/sigrok). The two captures for a comparison come from separate RTL runs. The browser draws the measured signals and displays the upstream annotations. It has no simulator or decoder dependency.

```sh
node demo/sigrok/build.js --from RUN_DIRECTORY
node demo/sigrok/smoke.js --from RUN_DIRECTORY
```

The smoke test compares the bundle against the run and exercises navigation, the alternate captures, the waveform controls and the firmware views. Omit `--from RUN_DIRECTORY` to test the saved page alone.

## How it works

EasyVerify replays firmware on a 60 MHz target clock. Four programmable pins can connect to one protocol or split into two independent two-pin groups. Two engines each have 64 writable 32-bit instructions. Their four operations drive and hold pins, wait with a deadline, branch on a sampled level and halt. A drive can sample once, rotate a transmit byte and repeat up to eight instructions without loop overhead.

Firmware defines the protocol. The same hardware can control four-mode SPI, act as a mode 0 SPI target, exchange UART frames, read an I2C register, shift JTAG data or send a color word to an addressable LED. The host compacts firmware and compares symbolic pin expressions and sampling times before loading it. The optimizer runs on the host. The ASIC executes the resulting words.

In burst mode each engine gets its own 64-byte transmit store and 64-byte receive store. One launch can send a continuous 512-bit RGBW frame on P0 while exchanging 64 UART bytes on P2 and P3. Each engine advances at its own HALT. During that clock it holds the pins, captures RX and prepares the next TX byte. A firmware timeout ends only the affected lane. The good prefix of its receive buffer remains available.

A UART bridge uses equal-duration branches to echo or modify each arriving bit on both lanes. Two low-speed USB examples recognize fixed exchanges. Separate streaming firmware performs line coding and bit stuffing on changing packet data. In that digital test the serializer and receiver share a clock and the host supplies the CRC. The digital pins require an appropriate physical interface for a real peripheral.

The eight dedicated inputs carry one payload byte. UIO0 through UIO3 are protocol pins P0 through P3. UIO4 high selects status on the eight dedicated outputs. UIO6 and UIO5 select a command. UIO7 is the request. With UIO4 low, the outputs return the receive byte for A when UIO5 is low or B when UIO5 is high in paired mode.

Status bits from high to low are busy, done, timeout, image ready, loader error, request echo, phase 1 and phase 0. Busy means either engine is running. Done requires every active engine to finish. A timed-out lane releases its own pins and the other can continue. Samples pass through two input registers. Allow external signals to settle before the intended sampling edge.

## How to test

1. Select the project, supply the clock and hold reset low for at least two rising edges with request low. Bring reset high. Reload after reset or deselection.
2. For each command keep UIO4 high. Drive command and payload with request low for at least a clock. Raise request until status bit 2 goes high. Lower request until bit 2 returns low. Keep the command and byte stable throughout.
3. Send command 0 with payload 0 to clear. Send command 1 once per byte, in hex order `03 00 40 04 00 00 00 C0`. These two words drive P0 high for four clocks and then hold it high at HALT. Expect idle status `10` hex.
4. Send command 2 with payload 0 to start. Expect status `50` hex after completion. P0 should remain high. Command 3 aborts and releases the pins, retaining the image. Keep P0 free of competing drivers.
5. For full duplex, load the supplied UART TX image first. Once ready, issue command 0 with payload `A5` hex to keep A and prepare B. Load the UART RX image, then launch both with command 2. Observe TX on P0 and feed an independent 8N1 frame on P3. Read B after done, reversing the eight bits on the host. Command 0 with zero restores ordinary loading.

6. To repeat a loaded program autonomously, send command 0 with payload `B0` hex while idle. Send command 1 for each TX byte, alternating A then B if paired. Load 1 to 64 complete rows. Ready is low between the two bytes of a pair. Launch the whole batch with command 2 and payload zero. Wait for done even if timeout is high.
7. For burst results, hold request and UIO4 low. Select the lane with UIO5. Set the dedicated inputs to `80` hex for that lane's timeout flag in bit 7 and successful count in bits 6 through 0. Addresses 0 through 63 select individual raw RX bytes. Wait at least three rising clocks after each selection. Restore UIO4 high before the next command. Repeat RUN to reuse the payload or send command 0 with payload `B1` hex to return to ordinary mode.

Ordinary mode shares the launch byte. Burst mode supplies independent data. Each paired program addresses local pins 0 and 1, corresponding to P0 and P1 on A and P2 and P3 on B. SPI and JTAG use four-pin mode. Program and payload stores are volatile. The repository includes a host driver and example firmware.

## External hardware

Use the demo board or a compatible digital controller with access to the host pins and a clock source. A logic analyzer is sufficient for the initial pulse test. I2C requires pull-ups on SDA and SCL. Provide idle bias for UART and chip-select lines while outputs are released. Use a dedicated link for the SPI target. A stalled clock can delay MISO release until the firmware timeout. Use a common ground, compatible logic levels, and a suitable external buffer, transceiver or level shifter when required by the peripheral. Check each peripheral's timing and pinout. Simulation rates are design targets.

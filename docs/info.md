## How it works

EasyVerify replays firmware on a 60 MHz target clock. Four programmable pins can connect to one protocol or split into two independent two-pin groups. Two engines each have 64 writable 32-bit instructions. Their four operations drive and hold pins, wait with a deadline, branch on a sampled level and halt. A drive can sample once, rotate a transmit byte and repeat up to eight instructions without loop overhead.

Firmware defines the protocol. The same hardware can control four-mode SPI, act as a mode 0 SPI target, exchange UART frames, read an I2C register, shift JTAG data or send a color word to an addressable LED. The host compacts firmware and compares symbolic pin expressions and sampling times before loading it. The optimizer runs on the host. The ASIC executes the resulting words.

The eight dedicated inputs carry one payload byte. UIO0 through UIO3 are protocol pins P0 through P3. UIO4 high selects status on the eight dedicated outputs. UIO6 and UIO5 select a command. UIO7 is the request. With UIO4 low, the outputs return the receive byte for A when UIO5 is low or B when UIO5 is high in paired mode.

Status bits from high to low are busy, done, timeout, image ready, loader error, request echo, phase 1 and phase 0. Busy means either engine is running. Done requires every active engine to finish. A timed-out lane releases its own pins and the other can continue. Samples pass through two input registers. Allow external signals to settle before the intended sampling edge.

## How to test

1. Select the project, supply the clock and hold reset low for at least two rising edges with request low. Bring reset high. Reload after reset or deselection.
2. For each command keep UIO4 high. Drive command and payload with request low for at least a clock. Raise request until status bit 2 goes high. Lower request until bit 2 returns low. Keep the command and byte stable throughout.
3. Send command 0 with payload 0 to clear. Send command 1 once per byte, in hex order `03 00 40 04 00 00 00 C0`. These two words drive P0 high for four clocks and then hold it high at HALT. Expect idle status `10` hex.
4. Send command 2 with payload 0 to start. Expect status `50` hex after completion. P0 should remain high. Command 3 aborts and releases the pins, retaining the image. Keep P0 free of competing drivers.
5. For full duplex, load the supplied UART TX image first. Once ready, issue command 0 with payload `A5` hex to keep A and prepare B. Load the UART RX image, then launch both with command 2. Observe TX on P0 and feed an independent 8N1 frame on P3. Read B after done, reversing the eight bits on the host. Command 0 with zero restores ordinary loading.

Both lanes see the same launch byte and can run different programs. Each paired program addresses only local pins 0 and 1. They correspond to P0 and P1 on A and P2 and P3 on B. SPI and JTAG use the four-pin mode. The program store is volatile. The supplied host driver and loader images are in the repository.

## External hardware

Use the demo board or a compatible digital controller with access to the host pins and a clock source. A logic analyzer is sufficient for the initial pulse test. I2C requires pull-ups on SDA and SCL. Provide idle bias for UART and chip-select lines while outputs are released. Use a dedicated link for the SPI target. A stalled clock can delay MISO release until the firmware timeout. Use a common ground, compatible logic levels, and a suitable external buffer, transceiver or level shifter when required by the peripheral. Check each peripheral's timing and pinout. Simulation rates are design targets.

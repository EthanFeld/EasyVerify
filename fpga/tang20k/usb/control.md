# Endpoint zero on the FPGA bench

The [companion](control.sv) accepts decoded USB packets from the
[link](link.sv) and returns a PID, payload and CRC for the transmitting
[EasyVerify program](../../../protocols/usb/live). Endpoint state,
descriptors, address filtering, PID checks, CRC5 and CRC16 live in this
separate FPGA logic. The frozen chip executes the timed wire programs.

The device advertises USB 1.1 with an eight-byte control endpoint, a
self-powered configuration and one vendor-specific interface with no
additional endpoints. Product string 1 is `EasyVerify`, language 0409.
**1209:0001 is a shared [in-house test ID](https://pid.codes/1209/0001/).**
Use it only on an isolated development bench. Never distribute, manufacture
or sell a device with that pair. A matching VID/PID alone cannot identify
the FPGA. No keyboard, mouse, storage or other class function is exposed.

## What a host can request

| Control transfer | Behavior |
|---|---|
| GET_DESCRIPTOR | Device, configuration with interface, language list and product. Caps replies at the requested length. |
| SET_ADDRESS, SET_CONFIGURATION | Applies the selected address or configuration only after the host acknowledges the status packet. |
| GET_CONFIGURATION, GET_STATUS | Configuration 0 or 1, self-powered device, interface 0, endpoint 0 in either direction. |
| GET_INTERFACE, SET_INTERFACE | Alternate setting 0 when configured. |
| Vendor IN, request 42 hex | With configuration 1, index 0 and length 4, returns the 16-bit value and its bitwise complement, both little-endian. |

For example, send the eight setup bytes `c0 42 34 12 00 00 04 00`.
The data stage should carry `34 12 cb ed`. Choosing a new value checks a
live exchange. This read-only operation makes no persistent changes.
Host access to vendor requests depends on the OS and driver. A host
can retrieve descriptors and assign an address yet leave the device
unconfigured.

The device acknowledges well-formed SETUP data even for an unsupported
request, then returns STALL in the following transaction. A fresh SETUP
starts a new transfer. The companion ignores bad PIDs, CRC failures and
tokens for other endpoints or addresses. Retried INs before ACK repeat
the same PID and payload. A status OUT can end a descriptor read early.

## Repeat the packet test

From this directory with Icarus Verilog installed, run

```sh
iverilog -g2012 -s tb_control -o ep0.vvp control.sv tb_control.sv
vvp ep0.vvp
```

The [test host](tb_control.sv) computes CRCs with left shifts and
unreflected polynomials. It tests enumeration, a host reset mid-transfer,
all 24 single-bit corruptions of one IN token, malformed setup and status
data, retries, data toggles, unsupported requests and 256 nonce values.
The run checked 1,695 host packets and 831 device replies. The longest
observed delay from `rx_valid` to `tx_start` was 11 clocks. This excludes
both wire codecs, turnaround delay and packet transmission.

Each event is a one-clock strobe. The low byte of the packet is the PID,
the count includes CRC bytes and excludes SYNC, and bytes above that
count are unspecified. Reset is synchronous and cancels pending transfers.
The caller must provide complete packets with USB interpacket spacing and
suppress local transmit echo. There is no packet queue or transaction
timeout here. This exercise covers a subset of chapters 8 and 9 of the
[USB specification](https://www.usb.org/document-library/usb-20-specification).
Packet simulation cannot establish external enumeration, electrical
conformance or behavior under all host errors.

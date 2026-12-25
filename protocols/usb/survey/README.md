# How often do the USB programs fit?

For every assigned address 1–127 and every nonzero endpoint number 1–15,
the survey builds a fixed IN request with **two alternative responses**.
One returns NAK. The other returns DATA0 carrying the single byte FF and
requires a host ACK. Each of the 1,905 address/endpoint combinations
describes a separate exchange. One image recognizes only its chosen token.

| Reply | Host fits | Host words | Device fits | Device words | Both fit |
|---|---:|---:|---:|---:|---:|
| NAK | 1,905 | 40–48 | 1,655 | 47–71 | 1,655 (86.9%) |
| DATA0 FF with host ACK | 155 | 62–70 | 687 | 53–77 | 110 (5.8%) |

## Interpreting the result

The host and device run on separate copies of EasyVerify. A pair fits when
**both** programs independently fit 64 words. The [CSV](results.csv) records
the word counts for every combination, including rejected sizes. Of the
687 DATA0 FF cases with a device program that fits, 577 exceed the host
program's budget. At endpoint 1, just three complete pairs fit.

The [wire demonstration](../README.md) uses IN 109.1 for DATA0 because the
host needs exactly 64 words and the device needs 59. At address 1, endpoint
1, the same exchange requires 68 host words and 65 device words. Both
exceed capacity. Substituting NAK there reduces the requirements to 46
and 59, respectively. A change in token fields changes the CRC, encoded
transitions and sometimes stuffing, all of which affect packing.

This measures compiler capacity. It does not test every transaction on RTL
or establish USB compliance. A result over 64 words means this compiler
could not fit this particular source. A different encoding or algorithm
might fit. The [USB specification](https://www.usb.org/document-library/usb-20-specification)
§8.3.2 describes the address and endpoint fields and the separate limit
on how many pipes a low-speed device can offer together.

## Reproduce

```sh
node protocols/usb/survey/run.js
node protocols/usb/survey/run.js --quick
```

The first command rebuilds all 7,620 candidates and checks every size
against the CSV. The second takes the 127 endpoint-1 cases, 508 candidates.
Use `--write` only to regenerate the full CSV after a deliberate change.

[The script](run.js) uses the same assembler and rescheduling pass as
`compact`. The pass checks symbolic equivalence against the expanded source.
The script then runs the numeric equivalence checker on every candidate,
including those that exceed 64 words. This retains the measured size when
the ordinary command would refuse to export a firmware image.

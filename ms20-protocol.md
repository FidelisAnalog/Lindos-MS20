# MS20 serial protocol reference

Written 2026-12-10. This is the working reference for controlling a Lindos MiniSonic MS20 over RS232. It replaces the "What is established" and "Open questions" sections of `ms20-status.md`.

## Where each fact comes from

Every statement below carries one of these tags. Nothing here is filled in from general knowledge.

| Tag | Source |
|---|---|
| [run1] | First run of the test page against the real unit, nothing connected to the audio sockets. Log: `logs/ms20-test-log-20261210-130946.txt` |
| [run2] | Second run, output lead looped to the input. Log: `logs/ms20-test-log-20261210-150834.txt` |
| [cap] | Bytes captured from Lin4WinXP on a Windows VM, talking to a stand-in |
| [doc] | Lindos documents in `lindos-docs/`. Not confirmed on the unit unless another tag is also given. |
| [la100] | The LA100 manual, an older unit. Read through a page-reading tool, not directly. Treat as a hint only. |

"It looks like" marks an inference. The unit tested is serial 0152, identity `0152 MS20 V1.4`, through an FTDI USB adapter (USB ID 0403:6001), from Chrome on a Mac.

## 1. Connection

| Setting | Value | Tag |
|---|---|---|
| Baud | 9600 | [run1] [run2] |
| Format | 8 data bits, no parity, 1 stop bit | [run1] [run2] |
| Flow control | None | [run1] [run2] |
| DTR and RTS | Both on. The unit also answered with either or both off. | [run1] |
| BREAK | Not needed | [run1] |
| Lines read from the unit | CTS, DSR and DCD all read on | [run1] [run2] |

Lindos's install notes say the USB adapter should use an FTDI chipset. No reason is given. [doc]

## 2. Command framing

- A command is two ASCII letters, an optional argument, then CR (0x0D). No LF. [cap] [run1] [run2]
- Arguments come in two kinds. Some commands take one raw byte. Others take ASCII digits. Section 4 says which. [cap] [run1] [run2]
- No prefix is needed. `ID?`, `2ID?` and `1ID?` all got the same reply. [run1]
- Bytes do not need pacing. A command sent in one write was accepted. [run2] The test pages paced bytes 30 ms apart because Lin4WinXP was seen sending about one byte every 32 ms. [cap]
- A raw-byte argument of 13 is the same byte as the CR terminator. How the unit treats it is not known. Avoid sending it.
- A CR on its own did nothing in [run2]. In [run1] the identity came back twice in two of the three line-state checks, the first time right after the probe's leading CR. That is unexplained.

## 3. Identity and start-up

`ID?` returns ASCII text ending in CR: `0152 MS20 V1.4`. That is serial number, model, firmware version. [run1] [run2]

What Lin4WinXP does on connect [cap]:

| Step | Bytes | Meaning |
|---|---|---|
| Probe, repeated until answered | `0D 32 49 44 3F 0D` | CR, `2ID?`, CR |
| After an identity reply | `46 43 01 0D` | `FC`, raw byte 1, CR |
| After an identity reply | `52 54 0D` | `RT`, CR |
| After an identity reply | `44 38 0D` | `D8`, CR: start the stream |
| After an identity reply | `46 4E 31 31 0D` | `FN11`, CR |
| Every 10 seconds | `52 54 0D` | `RT`, CR |

Lin4WinXP accepted the reply `0001 M3.0` + CR and showed "MiniSonic 0001 M3.0". With no frames coming back it dropped the connection after about two seconds and probed again. [cap]

## 4. Commands

Encoding column: "raw" means one binary byte, "digit" means ASCII digit characters, "none" means no argument.

### General

| Command | Encoding | Effect | Tag |
|---|---|---|---|
| `ID?` | none | Identity, see section 3 | [run1] [run2] |
| `RT` | none | Resets the power-down countdown to 28, see section 9 | [cap] [run1] [run2] |
| `D8` | digit | Starts the continuous stream | [cap] [run1] [run2] |
| `D0` to `D3` | digit | Returns one frame of that type and stops the stream | [run1] [run2] |
| `TR` | none | Total reset | [doc] Never sent |
| `RS` | none | Partial reset, leaves sequence data stored | [doc] Never sent |

### Generator

| Command | Encoding | Effect | Tag |
|---|---|---|---|
| `FCn` | raw | Output frequency code, section 6. Code 0 mutes. Code 1 gave code 100 in the frames; it looks like "restore the saved frequency". | [cap] [run1] [run2] |
| `LCn` | raw | Output level code, both channels, section 6. Code 0 mutes and the frame shows frequency and both levels as 0. A later `LCn` restores the tone. | [run1] [run2] |
| `LLn` | raw | Left output level only | [run1] [run2] |
| `LRn` | raw | Right output level only | [run1] [run2] |
| `TBn` | raw | Tone burst. Afterwards the frequency byte in the frames is 0 (muted) until `FCn` is sent. The stream paused for about 64, 113 and 208 ms for arguments 50, 100 and 200, so it looks like n is milliseconds. | [run1] [run2] |
| `FRn` | raw (not confirmed) | Sets the saved frequency used when restoring after mute | [doc] Sent once in [run1], no visible effect |

### Measurement

| Command | Encoding | Effect | Tag |
|---|---|---|---|
| `FNn` or `FNnm` | digits | Function n, option m. Section 8. With no option digit the function's last option is recalled. | [cap] [run1] [run2] |
| `AR` | none | Autorange on | [run1] [run2] |
| `RNn` | raw | Fixed range code n, autorange off. The first `RNn` after autorange did not give the range asked for: asked for 100, the unit went to 90 in both runs (from 70 in [run1], and it was already at 90 in [run2]). A second `RN` 100 gave 100. `RN` 120 was ignored; 110 was the highest accepted. | [run1] [run2] |
| `ICn` | digit | Input channel: 1 left, 2 right, 0 both. A raw byte was ignored. `IC` with no argument means both. | [run1] [run2] |
| `NL` | none | Normalise: stores the present level as the reference and turns relative reading on | [run1] [run2] |
| `RL` | none | Relative reading on | [run2] |
| `RL0` | digit | Back to absolute reading | [run1] [run2] |
| `LF` | none | Flags one slow frequency measurement. At 20 Hz the frequency field only updated after `LF`. | [run2] |

### Sequences

See section 11. None of these has been sent to the unit.

| Command | Encoding | Effect | Tag |
|---|---|---|---|
| `SGx` | ASCII segment character | Adds segment x. `SG0` clears all segments. | [doc] |
| `SQn` | not stated | Runs a sequence. `SQ0` runs the one just set up with `SG`. | [doc] |
| `SR?` | none | Reads the sequence results text | [doc] |
| `S?n` | not stated | Reads sweep graph n: 1 left, 2 right | [doc] |

### Queries

**Any query stops the stream.** After `L?` the frames ended and did not resume until `D8` was sent again. [run2] Setting commands and `RT` do not stop it. [run1] [run2]

| Query | Reply | Tag |
|---|---|---|
| `L?` | ASCII, sign, two digits, point, two digits, CR. Example `-06.06`. Same value as the left reading in the frames. | [run1] [run2] |
| `F?` | ASCII, five digits, point, one digit, CR. Example `01001.0`. The documents say BCD; it is not. | [run1] [run2] |
| `R?` | One raw byte (range code) then CR | [run1] [run2] |
| `O?` | Two raw bytes (reference level, as in the type 2 frame) then CR | [run1] [run2] |
| `P?` | No reply, in any function, with or without signal | [run1] [run2] |
| `E?` | No reply | [run1] |

## 5. The stream

`D8` starts it. Frames are 8 bytes. Four types follow each other in fixed order 0, 1, 2, 3, then repeat. [run1] [run2]

| Byte | Content |
|---|---|
| 1 | Sync: 0xFC + type, so FC, FD, FE, FF |
| 2, 3 | Left reading |
| 4, 5 | Right reading |
| 6, 7, 8 | Depends on the type |

**Find frames by position, not by value.** The right reading's high byte reached 0xFF in Crosstalk in [run1]. A decoder must lock to the 8-byte spacing and the type order.

**Reading:** dB = byte + next byte / 256 − 100. [run1] [run2] With relative reading on, the readings are relative to the reference. [run2]

| Type | Byte 6 | Byte 7 | Byte 8 |
|---|---|---|---|
| 0 | Measured frequency in Hz, high byte | Low byte | Mode byte, section 8 |
| 1 | Output frequency code | Left output level code | Right output level code |
| 2 | Reference level, whole dB + 100 | Reference level, fraction / 256 | Input range code |
| 3 | Input channel: 0 left, 1 right, 2 both. 8 is added while normalising. | Phase, 100 when the channels are in phase | Power-down countdown, section 9 |

Notes:

- **Measured frequency** is plain Hz, 16-bit, unsigned. 40 kHz read 40324. With no signal it reads noise. [run2]
- **Phase** scale is not confirmed, because loopback only gives zero. The manual says phase has 2 degree resolution from −180 to +180, so it looks like 2 degrees per count either side of 100. [doc] At 20 and 31.5 Hz the byte read 216. [run2]
- **Right reading is not valid** in Noise, Crosstalk and Distortion, which measure one channel. [run2] [doc]
- **Readings jump while the range is changing.** For a few frames after the range byte changes, the readings are wrong. [run2]
- **Overload is not flagged.** With 0 dBu in on the −20 range the reading clipped at about −10. [run2]
- **Low signal is not flagged.** Below about −40 dB the frequency and phase fields are noise. [run2]

Frame rate [run1] [run2]:

| Condition | Frames per second |
|---|---|
| Level, 1 kHz | about 92 |
| Level, 20 to 100 Hz | 60 to 74 |
| Level, 40 kHz | about 100 |
| Noise, Crosstalk, Distortion, PPM | about 109 |
| Fixed range or relative reading, no signal | about 64 |

Sample frames from [run2], one of each type:

| Condition | Type 0 | Type 1 | Type 2 | Type 3 |
|---|---|---|---|---|
| 1 kHz, level code 200, Level | `FC 5D F0 5D F7 03 E9 01` | `FD 5D F3 5D F9 64 C8 C8` | `FE 5D F3 5D FA 64 00 5A` | `FF 5D EF 5D F4 02 64 1C` |
| Left output to code 180 | `FC 54 0F 5D F7 03 E9 01` | `FD 54 0D 5D F6 64 B4 C8` | `FE 54 0C 5D F6 64 00 5A` | `FF 54 0F 5D F7 02 65 1B` |
| 10 kHz | `FC 5D EF 5D F7 27 61 01` | `FD 5D F0 5D FB 8C C8 C8` | `FE 5D EF 5D F8 64 00 5A` | `FF 5D EF 5D F9 02 66 19` |
| Normalised at level code 200 | `FC 63 FE 64 00 0C 4E 81` | `FD 64 00 63 FE 78 C8 C8` | `FE 64 00 64 00 5D F5 64` | `FF 63 FF 64 00 02 64 1A` |

## 6. Generator codes

### Level

dBu = (code − 200) / 2. [doc] [run2]

| Code | Meaning | Tag |
|---|---|---|
| 0 | Mute | [doc] [run1] |
| 20 | −90 dBu, the lowest level generated | [doc] |
| 200 | 0 dBu | [doc] [run2] |
| 224 | +12 dBu, maximum single-ended | [doc] |
| 236 | +18 dBu, maximum balanced | [doc] |
| 251 to 255 | Avoided | [doc] |

Measured through the loopback lead at 1 kHz [run2]:

| Level code | Set level | Left reading | Right reading |
|---|---|---|---|
| 220 | +10 dBu | 3.98 | 3.97 |
| 210 | +5 dBu | −0.98 | −1.00 |
| 201 | +0.5 dBu | −5.50 | −5.51 |
| 200 | 0 dBu | −6.07 | −6.04 |
| 190 | −5 dBu | −10.99 | −11.01 |
| 180 | −10 dBu | −15.95 | −15.96 |
| 160 | −20 dBu | −26.09 | −26.00 |
| 140 | −30 dBu | −35.95 | −35.90 |
| 120 | −40 dBu | −45.45 | −45.58 |

The readings sit about 6 dB below the set level throughout. It looks like that is the lead's wiring, not the decode.

### Frequency

Code 100 is 1 kHz. Four codes make a third of an octave. [doc] [run2]

The table below is transcribed from `lindos-docs/Frequency_codes.pdf`, which is an older MiniSonic sheet. Each row gives the frequency for the code shown and the next three codes. The last column is what this MS20 measured for the row's first code in [run2], where it was tested.

| Code | Code + 0 | Code + 1 | Code + 2 | Code + 3 | MS20 measured |
|---|---|---|---|---|---|
| 4 | 4.0 | 4.0 | 4.0 | 4.0 | not tested |
| 8 | 5.0 | 5.0 | 5.0 | 5.0 | not tested |
| 12 | 6.3 | 6.3 | 6.3 | 6.3 | not tested |
| 16 | 8.0 | 8.0 | 8.0 | 8.0 | not tested |
| 24 | 12.5 | 12.5 | 12.5 | 12.5 | not tested |
| 28 | 16.0 | 16.0 | 16.0 | 16.0 | not tested |
| 32 | 20.0 | 21.4 | 22.3 | 23.7 | 19 |
| 36 | 25.1 | 27.2 | 28.8 | 30.6 | not tested |
| 40 | 31.6 | 33.8 | 36.0 | 38.0 | 31 |
| 44 | 40.2 | 42.8 | 44.6 | 47.2 | not tested |
| 48 | 50.0 | 52.8 | 55.8 | 59.2 | not tested |
| 52 | 63.0 | 66.4 | 70.3 | 74.6 | not tested |
| 56 | 79.4 | 83.5 | 89.6 | 94.8 | not tested |
| 60 | 100.6 | 107.3 | 112.2 | 117.6 | 100 |
| 64 | 123.6 | 133.8 | 141.4 | 150.3 | not tested |
| 68 | 160.0 | 171 | 184 | 191 | not tested |
| 72 | 199.2 | 207 | 227 | 238 | not tested |
| 76 | 250 | 264 | 283 | 300 | 250 |
| 80 | 315 | 337 | 355 | 376 | not tested |
| 84 | 399 | 425 | 444 | 488 | not tested |
| 88 | 508 | 528 | 558 | 591 | 500 |
| 92 | 630 | 673 | 710 | 751 | not tested |
| 96 | 798 | 831 | 868 | 953 | not tested |
| 100 | 1001 | 1055 | 1116 | 1184 | 1001 |
| 104 | 1247 | 1332 | 1429 | 1502 | not tested |
| 108 | 1627 | 1723 | 1830 | 1890 | not tested |
| 112 | 2003 | 2111 | 2297 | 2441 | 2003 |
| 116 | 2503 | 2639 | 2790 | 3005 | not tested |
| 120 | 3150 | 3348 | 3551 | 3780 | 3150 |
| 124 | 4021 | 4272 | 4464 | 4735 | not tested |
| 128 | 5022 | 5326 | 5670 | 5918 | 5022 |
| 132 | 6300 | 6510 | 6930 | 7560 | not tested |
| 136 | 8041 | 8544 | 8820 | 9450 | not tested |
| 140 | 10080 | 10710 | 11340 | 11970 | 10081 |
| 144 | 12600 | 13230 | 13860 | 15120 | not tested |
| 148 | 15750 | 16380 | 17640 | 18900 | not tested |
| 152 | 20160 | 21420 | 22680 | 23940 | 20162 |
| 156 | 25200 | 26460 | 28350 | 30240 | not tested |
| 160 | 31500 | 34020 | 36540 | 38430 | 31504 |

Code 164 is 40320 on the sheet and measured 40324. Codes 101, 102 and 103 measured 1055, 1116 and 1183. The sheet has no row for code 20.

**The sheet and this MS20 disagree at code 88:** the sheet says 508 Hz, the unit measured 500. So the sheet cannot be assumed exact for an MS20 at codes that were not tested.

### Special waveforms [doc]

| Codes | Waveform | Tag |
|---|---|---|
| 168, 172, 176, 180 | "RingTest" sine bursts | [doc] 168 was accepted in [run1] |
| 190 to 210 | Square waves, 100 Hz to 10 kHz in third-octave steps. 200 is 1 kHz. | [doc] 190 and 200 were accepted in [run1] |

## 7. Input range

dB = code − 100. [doc] [run1] [run2]

- Codes seen from the unit: 40, 50, 60, 70, 80, 90, 100, 110. Autorange moves in steps of 10. [run1] [run2]
- With nothing fixed, autorange chose 90 for a −6 dB signal, 70 for low levels, and 40 to 60 in Noise and Distortion. [run2]
- With a fixed range and no signal, the reading floor was 40.3 dB below the range. [run1]
- The range sheet says all ranges in 1 dB steps are available under remote control. [doc] Only multiples of 10 were tried.

## 8. Mode byte and functions

Mode byte, in the type 0 frame:

| Bits | Meaning | Tag |
|---|---|---|
| 0 to 2 | Function number | [run1] [run2] |
| 3 to 5 | Option number, when the option is 2 or more. Options 0 and 1 show as 0. | [run2] |
| 7 | Relative reading on | [run1] [run2] |

| Sent | Mode byte | Function | What the unit did | Tag |
|---|---|---|---|---|
| `FN1`, `FN10`, `FN11` | 01 | Level | Both channels measured together | [run1] [run2] |
| `FN12` | 11 | Level, fast | Read −5.93 where Level read −6.07 | [run2] |
| `FN13`, `FN14` | 01 | Level | Unknown options fall back to Level | [run2] |
| `FN2`, `FN20`, `FN21` | 02 | Noise | Generator muted. Range dropped to 40. Left reading is the noise. | [run1] [run2] |
| `FN22`, `FN23`, `FN24`, `FN3`, `FN31`, `FN32` | 03 | Crosstalk | Left output muted, right left on. An `LC` did not bring the left output back. | [run1] [run2] |
| `FN4`, `FN40` to `FN43` | 84 | Distortion | Normalises itself, so the relative bit is set and the reference becomes the fundamental's level. Left reading is the residue relative to it. | [run1] [run2] |
| `FN5`, `FN50`, `FN51` | 05 | PPM | Both channels | [run1] [run2] |
| `FN52` | 15 | PPM option 2 | Left read −5.93 where PPM read −6.02 | [run2] |
| `FN53` | 1D | PPM option 3 | Left read −6.00 | [run2] |
| `FN54` | 25 | PPM option 4 | Generator switched to code 120 (3150 Hz), input channel went to left | [run2] |
| `FN7`, `FN71`, `FN0`, `FN01` | unchanged | None selected | No effect, sent from Level and from PPM | [run1] [run2] |
| `FN6` | not seen | Sequence | Never sent | [doc] |

The MS20 manual says Level option 1 includes frequency and phase, option 2 is ultra-fast, Noise option 2 is Crosstalk, and PPM option 3 is dual-speed. [doc]

Readings taken with `L?` in each function at 1 kHz, level code 200, through the loopback lead [run2]:

| Function | `L?` reply | Left reading in the frame |
|---|---|---|
| Level | −06.07 | −6.05 |
| Level, fast | −05.94 | −5.93 |
| Crosstalk | −76.52 | −76.4 |
| Distortion | −68.54 | −68.2 |
| PPM | −06.01 | −6.01 |

Noise with the generator muted read −76.90 in the frames. With the tone put back by `LC` while still in Noise it read −6.05. [run2]

The manual says distortion is shown in dB relative to the fundamental and also as a percentage. [doc] Percent = 100 × 10^(dB / 20) is the standard conversion.

## 9. Power-down countdown

The last byte of the type 3 frame counts down by one about every 2.76 seconds. [run1]

| Command | Sets it to | Tag |
|---|---|---|
| `RT` | 28 | [run1] [run2] |
| `RN` | 28 | [run1] |
| `FN` | 128 | [run1] [run2] |

What happens at zero was not observed. Lin4WinXP sends `RT` every 10 seconds. [cap]

## 10. Normalise and relative reading [run2]

- `NL` stores the present level as the reference. The reference bytes then held 5D F5 (−6.04 dB) and both readings showed 0.00.
- Dropping the output by 10 dB showed −9.99 and −9.93.
- `RL0` returned to absolute (−15.98). `RL` returned to relative with the same reference.
- While normalising, the input-channel byte in the type 3 frame carries 8 added.

## 11. Sequences

**Not decided:** whether the prototype includes sequences is open. This section records what is documented so the design can allow for them.

**Nothing here has been tested on the unit.** Neither test run sent a sequence command.

What a sequence is [doc]: the unit generates a series of test segments, measures them itself (triggered by an FSK header on the left channel), and stores a results sheet. With the output looped to the input it measures its own sequence.

Commands [doc]:

1. `SG0` clears the segment list.
2. `SGx` once per segment, where x is the ASCII segment letter.
3. `SQ0` runs the sequence just set up. `SQn` runs a stored sequence; how n is encoded is not stated.
4. `SR?` reads the results as text, "Lindos format".
5. `S?n` reads sweep graph n, 1 for left and 2 for right. The MiniSonic sheet says only two graphs are supported.

Function 6 is "Seq" in the function list. [doc]

Limits [doc]: up to 8 segments, one master segment (n or m), one sweep segment (u, s, v or w), z only with a sweep, q runs r automatically. The older command sheet says up to four or five segments.

Segments and standard sequences are listed in the MS20 manual, sections 3.16 and 3.17. In Lin4WinXP a sequence is typed as a string of segment letters, for example `nurqlz`. `/n` repeats a section and `<n` repeats the whole string; those two are handled by Lin4WinXP, not the unit. [doc]

Results text [doc]: MS20 manual Appendix C, sections 15.3 to 15.5. Header lines up to the first blank line, then one section per segment with a title line carrying the segment letter in square brackets. Result lines are an 8-character title, 7 characters for the left result, 2 spaces, 7 characters for the right result. A title line ends with `^` and a graph handle for each graph that belongs to it.

Sweep data [doc]: two bytes per sample, whole number then fraction, two's complement. The MS20 manual defers the rest to the LA100 manual. [la100] says the reply is three CR-terminated ASCII numbers (start frequency, finish frequency, number of samples, at most 256) followed by the samples. The MS20 manual says samples on a logarithmic axis "were made using a pseudo log scale" and does not define it.

Not known:

- How the unit signals that a sequence has finished. The manual says Lin4WinXP "waits until" it finishes and that no progress is shown.
- What the stream does while a sequence runs.
- The real layout of the `SR?` and `S?` replies from an MS20.
- Whether `SG` and `SQ` arguments are as documented.
- How sweep samples map to frequency on an MS20.

A run of the test page with a sequence phase, with the loopback lead fitted, would capture all five.

## 12. Unexplained

- `P?` and `E?` never reply.
- The doubled identity in [run1], section 2.
- In [run1], with DTR off and RTS on, the unit sent eight zero bytes and a short burst of frames before answering the probe.
- In [run2], one extra `00100.0` reply arrived when the stream was restarted after an `LF` and a `P?`.
- The first `RN` after autorange giving 90 when 100 was asked for, section 4.
- `FN7` and `FN0` doing nothing although the documents list them as Frequency and Phase.

## 13. Never tested

`TR`, `RS`, `SG`, `SQ`, `SR?`, `S?`, `FN6`, the provisional `OSn,m`, range codes that are not multiples of 10, level codes above 220, frequency codes marked "not tested" in section 6, and Firefox.

## 14. Reading the logs

Line formats:

- `# text` header lines.
- `seconds TX hex | text   ; note` bytes sent.
- `seconds RX hex | text` bytes received, one line per chunk the browser delivered. A frame can be split across lines.
- `seconds -- text` markers: `PHASE`, `STEP n:`, `RESULT`, `INITIAL`, `LOOPBACK CHECK`, `QUERY`, `SET`, `FUNCTION`.

| Log | Frames | Useful for |
|---|---|---|
| [run1] | 7,094 | No-signal behaviour, range floor, countdown, line states, Crosstalk values with a high byte up to FF |
| [run2] | 16,922 | Known levels and frequencies, every function and option, relative reading, tone bursts, range, input channel |

In [run2] the `STEP n:` markers run from 1 to 100. Steps 1 to 15 are levels, 16 to 33 frequencies, 34 to 73 functions, 74 to 79 relative reading, 80 to 86 tone bursts, 87 to 94 range, 95 to 100 input channel. From step 63 to step 84 the generator was at code 120 (3150 Hz), because `FN54` moved it there.

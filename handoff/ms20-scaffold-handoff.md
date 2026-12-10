# Handoff: scaffold the MS20 control app

For Claude Code. Written 2026-12-10.

## The job

Build a working prototype of a browser app that controls and monitors a Lindos MiniSonic MS20 audio analyser over its serial port, using the Web Serial API. It stands in for the control panel of Lindos's Windows-only program, Lin4WinXP.

JP is scaffolding this for a friend who owns the unit. The friend will refine it afterwards with Claude. So the prototype does not need polish. It needs to work, and it needs the right structure underneath so the screen can be reshaped later without touching the layers below it.

JP does not have the hardware. Everything known about the unit came from two test runs his friend made and from Lindos's documents.

## Read these first

| File | What it is |
|---|---|
| `ms20-protocol.md` | The protocol reference. Authoritative. Every fact is tagged with its source. |
| `logs/ms20-test-log-20261210-130946.txt` | First run against the real unit, no signal on the inputs |
| `logs/ms20-test-log-20261210-150834.txt` | Second run, output looped to input. Use these two as test data. |
| `ms20-test.html` | The test page that produced the logs. A working example of Web Serial against this unit: opening the port, the read loop, writing, recovering from read errors. |
| `lindos-docs/MS20-Manual-Second-Edition-Web.pdf` | The unit's manual. Section 9 describes the Lin4WinXP control panel and has a screenshot of it. Appendix C has the results file format. |
| `lindos-docs/` (the rest) | Lindos's command and code sheets and the older Lin4WinXP manual |
| `ms20-status.md` | Project history and the test rig on JP's Windows VM |

Protocol facts come from `ms20-protocol.md` and the logs. Do not fill gaps from general knowledge of serial devices. Where the reference says something is unknown or untested, treat it as unknown.

## Scope

### In

- Connect, identify the unit, disconnect.
- Generator: frequency, level, each channel on or off, mute.
- Measurement: function and option, range up, down and auto, input channel, normalise, relative on and off.
- Live display from the stream: left and right level as bars and numbers, measured frequency, phase, current function, range, and the generator's actual settings.
- Distortion shown in dB and as a percentage.
- A raw command box that sends typed text or hex and shows what comes back.
- A simulated unit that can be chosen in place of the real port.

### Not decided: sequences

Whether the prototype includes sequences has not been decided. Do not build them unless JP says so.

Do allow for them. Section 11 of the protocol reference records what Lindos documents about sequences. None of it has been tested on the unit, and how the unit signals that a sequence has finished is not known. Keep the device layer's command queue and stream handling general enough that a long-running operation with its own replies can be added later as a separate module, without reworking what is there.

### Out

JP ruled out two things: results and firmware.

- Results means the results side of Lin4WinXP: results sheets, results files, tolerance testing and the Lindos results database.
- Firmware updates stay with Lindos's software. Never send anything firmware-related.

Procedure testing and recording have not been discussed for the prototype. Do not build them.

## Architecture

This is a requirement, not a suggestion. Four layers, with dependencies pointing one way only: UI depends on Device, Device depends on Codec and Transport. Nothing points back up.

| Layer | Owns | Must know nothing about |
|---|---|---|
| Transport | The byte pipe: open, close, bytes in, bytes out, line signals | The MS20 |
| Codec | Turning commands into bytes, and bytes into frames and replies. The code tables. | Ports, timing, the page |
| Device | The MS20 as an object: connect, identify, keep-alive, command queue, stream, current state | The page |
| UI | What is on screen | Bytes and ports |

Rules:

- **Transport is swappable.** The Web Serial port and the simulated unit present the same interface. Everything above runs unchanged against either.
- **Codec is pure.** No I/O and no timers. It can be tested in Node directly against the log files.
- **Device exposes intent, not commands.** The UI calls things like "set frequency", "mute left", "set range", and subscribes to state changes. It never builds a command string and never sees a frame.
- **Device holds every quirk** listed in the next section. The UI must not need to know any of them.
- **The lower three layers have no reference to the DOM.**
- **UI is replaceable.** Someone should be able to delete the UI folder and write a different screen against the Device layer.

Plain JavaScript. No framework, no dependencies, no network requests. Chrome or Edge. Firefox has not been tested.

## Build and outputs

Where the friend will host this is not known. JP will host a copy on his own Jekyll "Just the Docs" site. So it has to work as a file on its own and inside a page on a site like that.

How it is put together:

- The sources are separate files. A build script joins them into one script inside one function scope. The build script's language is your choice.
- The built script defines one global with a mount function that takes an element. Everything on the page is created inside that element.
- Ids and class names carry a prefix and every style is scoped to the mount, so a host site's styles and names cannot collide with it.

Outputs, all carrying the same script:

| Output | What it is |
|---|---|
| Standalone HTML | One file with the script and styles inline: a `<div>`, then the mount call |
| Embed `.js` and `.css` | The same app as two files for a page on another site: add a `<div>`, load both, call mount |
| Embed `.md` | A page for a Just the Docs site that loads the two files and mounts. Its form is below. |
| Embed test page | A host page that stands in for a Just the Docs site, for checking the embed. It has element-level style rules for headings, tables, lists, buttons and inputs, an 800 px content column, and elements of its own that use ids and class names the app might clash with. |

The embed `.md` page, with the app's names in place of the placeholders:

```
---
title: <page title>
---

<link rel="stylesheet" href="{{ '/assets/tools/<name>.css' | relative_url }}">

<div id="<id>"></div>

<script src="{{ '/assets/tools/<name>.js' | relative_url }}"></script>
<script><GLOBAL>.mount(document.getElementById('<id>'));</script>
```

JP adds the layout and navigation front matter on his own site. Do not build a layout.

Requirements:

- **The four layers stay as separate source files.** The build joins files. It does not merge layers.
- **The Node tests load the same source files the build uses,** not a copy.
- **The embed looks and works the same inside the test host page as in the standalone file.**
- **Both outputs include the simulated unit and the log player.** The log player reads a log file the user picks. Nothing is fetched.
- **Web Serial needs a secure context.** HTTPS and localhost qualify. Whether Chrome allows it for the standalone file opened straight from disk has not been checked. Check it and say in the README what was found.

## What the Device layer has to handle

Each item is from `ms20-protocol.md`. Section numbers refer to it.

1. **Line settings:** 9600 baud, 8N1, no flow control, DTR and RTS on. (Section 1)
2. **Identify with `ID?`.** A reply containing `MS20` is the unit. If bytes are already arriving when the port opens, the unit is streaming: send `D0` first. (Sections 3, 5)
3. **Read the unit's current settings before changing anything,** using single frames `D0` to `D3`. Do not force a function, level or frequency on connect. (Section 5)
4. **Never poll.** Any query stops the stream. Level, frequency, phase and all settings are in the frames. If a query ever is sent, send `D8` again after its reply. (Section 4, Queries)
5. **One command in flight at a time,** through a queue.
6. **Keep-alive:** `RT` every 10 seconds while connected. (Section 9)
7. **Frame decoding by position.** Lock to the 8-byte spacing and the type order 0, 1, 2, 3. Data bytes can equal the sync values. Frames arrive split across read chunks. (Section 5)
8. **Stream watchdog.** If the stream should be running and no frame has arrived for about a second with no command pending, restart it and report it in state. The stream also pauses by itself during a tone burst.
9. **Fixed range after autorange needs `RN` sent twice.** Confirm with the range byte in the frames. 110 is the highest range accepted. Only multiples of 10 have been tried. (Section 4, Section 7)
10. **Readings are wrong for a few frames after the range byte changes.** Mark them as settling so the UI can hold the display. (Section 5)
11. **Always send the option digit with `FN`.** With no digit the unit recalls that function's last option. (Section 8)
12. **Functions change the generator on their own.** Noise mutes it. Crosstalk mutes the left output. PPM option 4 moves the frequency to 3150 Hz. A tone burst leaves the frequency muted until `FC` is sent. The frames report the generator's real state, so take it from there. (Section 8)
13. **Remember the user's intended levels.** When muted, the frames show frequency and both levels as 0. (Section 4)
14. **Validity.** The right reading is not valid in Noise, Crosstalk and Distortion. Frequency and phase are noise when the level is below about −40 dB, and nothing in the frame flags it. Overload is not flagged either. (Section 5)
15. **Never send a raw argument byte of 13.** It is the same byte as the terminator. (Section 2)
16. **On disconnect** send `D0` and close. Leave the unit's settings as they are.

Per-channel on and off has one gap: muting a single output with `LL` or `LR` and code 0 has not been tried on the unit. Build it, mark it unverified in the guide, and make it easy to change.

Phase: show it as (byte − 100) × 2 degrees and label it unconfirmed. Only zero has been observed. (Section 5)

## Simulated unit

It implements the Transport interface, so the app runs against it with no hardware.

- Model the unit's state and answer commands as the protocol reference describes, including the quirks: a query stops the stream, the first `RN` after autorange gives 90, functions mute the generator, the countdown runs.
- Produce frames at about 90 a second in the fixed type order.
- Offer a loopback mode, where the readings follow the generator's level about 6 dB down and the frequency field shows the generator's frequency, and a no-signal mode, where the readings sit near −53 dB and the frequency and phase fields are noise.
- Also provide a log player that feeds the received bytes from one of the log files through the Codec at their recorded times. It is the quickest way to see real data on screen.

## Tests

Run in Node with its built-in test runner. No browser and no dependencies.

Frame decoding against the logs:

| Log | Expected |
|---|---|
| Second run | About 16,900 frames. My decoder found 16,922. Type order always 0, 1, 2, 3. |
| First run | About 7,100 frames. My decoder found 7,094. It contains right-reading high bytes of F5 and above, which a value-based sync would trip on. |

Decoded values at marked steps in the second-run log. Take the frames in the last third of each step, after settling.

| Step | Left reading | Right reading | Measured Hz | Generator bytes | Range | Mode byte |
|---|---|---|---|---|---|---|
| 1 | −6.07 | −6.04 | 1001 | 64 C8 C8 | 90 | 01 |
| 3 | −15.95 | −15.96 | 1001 | 64 B4 B4 | 90 | 01 |
| 13 | −15.95 | −6.04 | 1001 | 64 B4 C8 | 90 | 01 |
| 29 | −6.07 | −6.04 | 10081 | 8C C8 C8 | 90 | 01 |
| 37 | −5.93 | −5.96 | 1001 | 64 C8 C8 | 100 | 11 |
| 40 | −76.90 | not valid | 1001 | 00 00 00 | 40 | 02 |
| 61 | −5.93 | −5.96 | 1001 | 64 C8 C8 | 100 | 15 |
| 75 | −9.99 | −9.93 | 3150 | 78 B4 B4 | 90 | 81 |

Readings are medians and move by a few hundredths. Allow ±0.1 dB. In step 40 the measured Hz field is stale, because the generator is muted.

Command encoding:

| Call | Bytes |
|---|---|
| Frequency code 100 | `46 43 64 0D` |
| Level code 200, both | `4C 43 C8 0D` |
| Left level code 180 | `4C 4C B4 0D` |
| Function 1, option 1 | `46 4E 31 31 0D` |
| Range code 100 | `52 4E 64 0D` |
| Input channel left | `49 43 31 0D` |
| Start stream | `44 38 0D` |

Reply parsing:

| Bytes | Meaning |
|---|---|
| `2D 30 36 2E 30 36 0D` | Level −6.06 dB |
| `30 31 30 30 31 2E 30 0D` | Frequency 1001.0 Hz |
| `5A 0D` | Range code 90 |
| `64 00 0D` | Reference level 0.00 dB |
| `30 31 35 32 20 4D 53 32 30 20 56 31 2E 34 0D` | Identity `0152 MS20 V1.4` |

Add Device-layer tests against the simulated unit for the quirks: stream restart after a query, range sent twice, generator state after Noise and after a tone burst.

## The screen

One generic control panel. The Lin4WinXP panel in the MS20 manual, section 9.1, is a guide to what belongs on it, not a layout to copy. That screenshot shows the panel with an LA100 connected. Leave out the LA100-only items: output impedance, input impedance, monitor volume and the W&F function.

What section 9 says the Lindos panel does, for reference:

- Frequency steps in thirds of an octave and in twelfths. A typed value goes to the nearest frequency the unit can generate.
- Level steps of 1 dB and 0.5 dB.
- Ten frequency presets and ten level presets.
- Left, Right and Mute buttons.
- Function buttons with an option choice.
- Range down, range up, autorange.
- Norm and Rel buttons.
- Two bar graphs with numeric level, plus frequency and phase readouts.

Presets, keyboard shortcuts and saved panel setups are not required for the prototype.

Show the connection state, whether the stream is running, and the unit's identity. Mark readings that are not valid or still settling instead of showing them as good.

## Deliverables

1. The scaffold, built into the standalone file and the embed files, working end to end against the simulated unit in both, with the tests passing.
2. A `README.md` for a person: what it is, how to build it, how to open it, how to put the embed on a site, how to run the tests, how to switch between the real port and the simulated unit.
3. A `CLAUDE.md` for the friend's Claude: the four layers and the rules between them, where each quirk lives, what is confirmed and what is not, and the standing rule that protocol facts come from `ms20-protocol.md` and that file gets updated when something new is confirmed on the unit.
4. A short list of anything in `ms20-protocol.md` that turned out ambiguous or wrong while building.

## Ask JP

- Whether sequences are in.

Do not ask where it will be hosted. That is not known. The two outputs cover it.

## Do not

- Send `TR` or `RS` from the UI without an explicit confirmation step.
- Touch firmware.
- Add a dependency.
- Build a page layout for the Jekyll site.
- State a protocol fact that is not in the reference or the logs.

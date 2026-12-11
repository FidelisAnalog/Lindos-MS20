# Lindos MS20 control panel

A browser app that controls and monitors a Lindos MiniSonic MS20 audio analyser over its serial port, using the Web Serial API. It stands in for the control panel of Lindos's Windows-only program, Lin4WinXP.

It is a prototype. It has been run against a simulated unit and against two logs recorded from a real MS20. **It has not been run against a real unit.** The structure underneath is meant to stay; the screen is meant to be reshaped.

## What it does

- Connects, identifies the unit, disconnects.
- Generator: frequency, level, each output on or off, mute, tone burst.
- Measurement: function and option, range up, down and auto, input channel, normalise, relative.
- Live display: left and right level as bars and numbers, measured frequency, phase, function, range, and the generator's actual settings. Distortion in dB and as a percentage.
- Plots: readings over time, and sweeps the app runs itself by stepping the generator and reading the unit at each step (frequency response, crosstalk against frequency, distortion against level, level against generator level). Sweeps can be kept for comparison, saved as a picture and saved as CSV.
- Sequences: send segments, run them, read the results text and plot the sweep graphs. Untested on a unit; see below.
- A raw command box that sends typed text or hex and shows what comes back.
- A simulated unit and a log player that can be chosen in place of the real port.

It does not do results sheets, results files, tolerance testing or firmware updates. Use Lindos's software for firmware.

## Open it

Open `dist/standalone/ms20.html` in Chrome or Edge. It is one file with everything inline, including the charting library, and makes no network requests.

Choose a source at the top left, then click **Connect**:

| Source | What it is |
|---|---|
| Serial port | The real unit. The browser shows its port chooser; pick the USB serial adapter. |
| Simulated unit: loopback | No hardware. Readings follow the generator about 6 dB down. |
| Simulated unit: no signal | No hardware. Readings sit near -53 dB; frequency and phase are noise. |
| Recorded log file | Plays back a log file you pick, at its recorded times. Try the two in `logs/`. Controls are off. |

Adding `#sim` to the address connects to the simulated unit straight away.

Web Serial needs Chrome or Edge on a desktop, and a secure context. Checked in headless Chrome 131: the standalone file opened straight from disk (`file://`) is a secure context and has `navigator.serial`. Opening a real port from a `file://` page has not been tried, because there was no unit to try it on. HTTPS and `localhost` are known to work: the earlier test page ran from an HTTPS site. Firefox has not been tested.

## Put it on a site

`dist/embed/` holds the same app as two files:

```html
<link rel="stylesheet" href="ms20.css">
<div id="ms20-app"></div>
<script src="ms20.js"></script>
<script>MS20.mount(document.getElementById('ms20-app'));</script>
```

Everything is created inside the element given to `MS20.mount`. Every class name starts with `ms20-` and every style rule is scoped to the mount, so the host site's styles and names do not collide with it.

For a Jekyll "Just the Docs" site, copy `ms20.js` and `ms20.css` to `assets/tools/` and `ms20.md` to wherever the page should live. Add your own layout and navigation front matter.

`dist/embed/embed-test.html` is a host page with deliberately hostile styles and clashing names, for checking the embed. Open it from `dist/embed/`.

### How this repo publishes to myhi.fi

Nothing is copied by hand. Every push to `main` runs `.github/workflows/publish.yml`: the tests, then the build, then a pull request in the site's repository (`FidelisAnalog/Documentation`) containing `ms20.js` and `ms20.css`, if they differ from what the site has. Merging that pull request puts the build live at `https://myhi.fi/tools/ms20`. A failing test stops the publish.

The page that mounts the panel belongs to the site's repository, not to this one.

## Build

```bash
node build.js
```

Nothing to install. It joins the files listed in `src/files.json` into one script and writes everything in `dist/`. The one third-party library, Plotly (basic build 4.3.1, MIT licence), is a file in `vendor/` that the build joins in; it is used only by `src/ui/plots.js` and is kept off the page's global names, so a host page's own Plotly is untouched. It makes up about 1.2 MB of the 1.4 MB output. The same inputs give the same bytes. `dist/` is committed, so the app can be used without building.

## Test

```bash
node --test test/*.test.js
```

Node 20 or later, nothing to install, about 30 seconds. The charts are not covered: they were checked by hand in a browser. The tests load the same source files the build joins.

| File | What it checks |
|---|---|
| `test/codec.test.js` | Command bytes, reply parsing, frame decoding, the code tables, and that the layers keep to their rules |
| `test/logs.test.js` | The decoder against the two logs from the real unit: frame counts and the values at marked steps |
| `test/device.test.js` | The Device layer against the simulated unit: every quirk listed in `CLAUDE.md`, and sequences |
| `test/sweeps.test.js` | The app-driven sweeps against the simulated unit: the points planned, the commands sent, the readings taken, and that the unit is put back afterwards |

## How it is built

Four layers. Dependencies point one way: UI on Device, Device on Codec and Transport.

| Layer | Folder | Owns |
|---|---|---|
| Transport | `src/transport/` | The byte pipe. Knows nothing about the MS20. |
| Codec | `src/codec/` | Commands into bytes, bytes into frames and replies, the code tables. Pure: no I/O, no timers. |
| Device | `src/device/` | The MS20 as an object: connect, keep-alive, command queue, stream, state. Holds every quirk. |
| UI | `src/ui/` | The screen. Can be deleted and rewritten against the Device layer. |

`src/sim/` holds the simulated unit and the log player. Both present the Transport interface, so everything above runs unchanged against them.

`CLAUDE.md` has the rules in full and says where each quirk of the unit is handled.

## What is and is not verified

| | State |
|---|---|
| Frame decoding, command bytes, reply parsing | Checked against the real unit's logs |
| Everything the Device layer does | Checked against the simulated unit only |
| Switching one output off (`LL` or `LR` with code 0) | Never tried on a unit |
| Phase scale | Unconfirmed; shown as (byte - 100) x 2 degrees |
| Special waveforms (square, RingTest) | From Lindos's sheet; three codes were seen to be accepted, none was measured |
| App-driven sweeps (Plots panel) | Each command is one seen working on the unit. The wait at each step is a guess, and sweeping in Crosstalk and stepping in and out of Distortion have not been tried on a unit. |
| Sequence sweep graphs | Plotted against frequency by assuming the samples are spread evenly on a log scale. The manual does not say how they are spread. |
| Sequences | Nothing has been tried on a unit. See the note in the Sequences panel and `ms20-protocol.md` section 11. |
| Reset (`TR`, `RS`) | Never sent to a unit. The app asks for confirmation every time. |

For sequences, tick **Record the run**, run one with the loopback lead fitted, and save the recording. It is in the same format as the files in `logs/`, so it can be played back in the app and read by the tests. That recording is what will show how the unit really behaves.

## Files

| Path | What it is |
|---|---|
| `ms20-protocol.md` | The protocol reference. Every fact is tagged with where it came from. Authoritative. |
| `BUILD-NOTES.md` | What turned out ambiguous or different in the protocol reference while building this |
| `logs/` | Two logs from the real unit: no signal, and output looped to input |
| `vendor/` | Plotly basic 4.3.1 as downloaded from cdn.plot.ly, unmodified (MIT licence; the notice is at the top of the file) |
| `handoff/` | The brief this was built from, the project history, and the test page that produced the logs |
| `lindos-docs/` | Not in the repository. Put Lindos's manuals and code sheets here; the folder is git-ignored. They are at https://lindos.co.uk/downloads. |

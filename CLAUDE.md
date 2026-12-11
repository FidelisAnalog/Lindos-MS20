# Working on the MS20 control panel

A browser app (Web Serial, plain JavaScript, one built-in charting library) that controls a Lindos MiniSonic MS20 audio analyser. Read `README.md` for what it does and how to build, open and test it.

## Standing rules

1. **Protocol facts come from `ms20-protocol.md` and the logs in `logs/`.** Do not fill gaps from general knowledge of serial devices or of other Lindos units. Where the reference says something is unknown or untested, treat it as unknown, and say so on screen.
2. **When something new is confirmed on the unit, update `ms20-protocol.md` first,** with a source tag, then the code. Remove the matching "unverified" wording from the code and the screen in the same change.
3. **Never send anything firmware-related.** Firmware stays with Lindos's software.
4. **`TR` and `RS` are never sent without an explicit confirmation step.** The Device layer refuses them without `confirmed: true`.
5. **No framework. No network requests. One dependency: Plotly,** as the file `vendor/plotly-basic.min.js`, joined in by the build. The owner asked for it. Only `src/ui/plots.js` uses it. Do not add another dependency, or load anything from a CDN, without being asked.
6. **Never send a raw argument byte of 13.** It is the terminator. The Codec refuses it.

## The four layers

Dependencies point one way only: UI on Device, Device on Codec and Transport. Nothing points back up.

| Layer | Files | Owns | Must know nothing about |
|---|---|---|---|
| Transport | `src/transport/webserial.js` | The byte pipe: open, close, bytes in, bytes out, line signals | The MS20 |
| Codec | `src/codec/tables.js`, `src/codec/codec.js` | Commands into bytes, bytes into frames and replies, the code tables | Ports, timing, the page |
| Device | `src/device/device.js`, `src/device/sequences.js`, `src/device/sweeps.js` | The MS20 as an object: connect, identify, keep-alive, command queue, stream, state | The page |
| UI | `src/ui/ui.js`, `src/ui/plots.js`, `src/ui/ms20.css` | What is on screen | Bytes and ports |

Rules that the tests enforce or that must be kept by hand:

- **Transport is swappable.** The interface is written at the top of `src/transport/webserial.js`. The simulated unit (`src/sim/sim-unit.js`) and the log player (`src/sim/log-player.js`) present the same one.
- **Codec is pure.** No I/O, no timers, no promises. `test/codec.test.js` checks this and loads the Codec with no other layer.
- **Device exposes intent, not commands.** The UI calls `setFrequencyHz`, `setMuted`, `stepRange` and so on, and subscribes with `device.on('state', fn)`. It never builds a command string and never sees a frame.
- **The lower three layers never mention the DOM.** `test/codec.test.js` checks this.
- **The UI reaches the Device only.** Choices for the screen (functions, options, standard sequences) come from `MS20Device.catalog`, and connections from `MS20Device.sources`, so `ui.js` does not use the Codec's tables.
- **The simulated unit does not use the Codec.** It builds its own frames from the protocol reference, so a Codec mistake is not copied into it.

## How the files are joined

Each source file is plain script that declares one global (`MS20Tables`, `MS20Codec`, `MS20WebSerial`, `MS20Sim`, `MS20LogPlayer`, `MS20Device`, `MS20Sequences`, `MS20UI`). `src/files.json` lists them in order. `build.js` joins them inside one function scope and exposes one global, `MS20`, with `MS20.mount(element)`. `test/load.js` reads the same list and runs the same files in Node. Add a new file to `src/files.json` and both pick it up.

After changing anything in `src/`, run `node build.js` and commit `dist/` with it.

## Where each quirk of the unit lives

All in `src/device/device.js`, each marked `QUIRK` with its section in `ms20-protocol.md`. The UI must not need to know any of them.

| Quirk | Where |
|---|---|
| Line settings: 9600 8N1, no flow control, DTR and RTS on | `LINE` |
| Identify with `ID?`; if the unit is already streaming, `D0` first | `connect` |
| Read the settings with `D0` to `D3` before changing anything; force nothing on connect | `connect` |
| Never poll: everything comes from the frames | `_onFrame` |
| A query stops the stream: send `D8` again after its reply | `_finish` |
| One command in flight at a time | `_send`, `_pump` |
| Keep-alive: `RT` every 10 s | `_keepAlive`, `TIMING.keepAliveMs` |
| Frames found by position, not value; frames split across chunks | `MS20Codec.Receiver` (Codec), driven from `_onData` |
| Stream watchdog: restart after 1 s of silence, and report it | `_tick` |
| Fixed range after autorange needs `RN` twice; the range byte confirms | `setRangeCode` |
| Readings are wrong for a few frames after the range changes | `_onFrame` sets `readings.settling` |
| Always send the option digit with `FN` | `setFunction`; the Codec refuses `FN` without it |
| Functions change the generator; take its state from the frames | `_onFrame`, `_derive` (`generator.matchesIntent`, `generator.reason`) |
| Remember the intended levels while muted | `generator.intent`, `_applyIntent` |
| Right reading not valid in Noise, Crosstalk, Distortion | `_derive` sets `readings.rightValid` |
| Frequency and phase are noise below about -40 dB; overload is not flagged | `_derive` sets `readings.signalValid`, `readings.overloadSuspected` |
| Options 0 and 1 look the same in the mode byte | `_onFrame`, `_sentOption` |
| On disconnect send `D0` and close; leave the settings alone | `disconnect` |

Things to change in one place if the unit proves them wrong:

- Switching one output off: `SINGLE_CHANNEL_OFF` in `device.js`. It sends `LL` or `LR` with code 0, which has never been tried.
- Phase scale: `decodeFrame` in `codec.js`.
- Timing: `TIMING` in `device.js`.
- How numbers are sent in `SQn` and `S?n`: `SETTINGS.numberEncoding` in `sequences.js`, also a choice on screen.
- How long a sweep waits at each step, and how many frames it averages: `SETTINGS` in `sweeps.js`. All guesses.
- How sequence sweep samples are placed on the frequency axis: `drawGraphs` in `ui.js`. Even log spacing is assumed.

## What is confirmed and what is not

Confirmed on the unit (through the logs): line settings, command framing, identity, the stream and its four frame types, level, frequency and range codes that were tested, the mode byte, normalise and relative, tone burst, the countdown, the range quirk. See the tags in `ms20-protocol.md`.

Not confirmed:

- **Anything the Device layer does as a whole.** It has only met the simulated unit, which was written from the same reference. The first session with a real unit is the real test.
- `LL` or `LR` with code 0 to mute one output.
- The phase scale. The byte read 216 at 20 Hz, which is +232 degrees by the formula used.
- The overload hint. It rests on one observation.
- Frequency codes marked "not tested" in the reference, level codes above 220, range codes that are not multiples of 10.
- Special waveform codes.
- `TR` and `RS`.
- **The app-driven sweeps as sweeps.** `src/device/sweeps.js` says at the top which parts are not from a unit: the settle times, sweeping frequency in Crosstalk, and going from Level to Distortion at each level. Distortion is only swept against level because the manual says the unit measures it at 1 kHz.
- **Everything about sequences.** `src/device/sequences.js` says at the top what is not known and how it copes. The simulated unit's sequence behaviour is invented to follow the documents; do not treat it as evidence.

`BUILD-NOTES.md` lists what turned out ambiguous in the reference.

## Finding out how sequences really behave

Fit the loopback lead, open the Sequences panel, tick **Record the run**, run a short sequence such as `u`, and save the recording. The recording has every byte each way with times, in the format of `ms20-protocol.md` section 14. From it, work out:

1. how the unit signals that a sequence has finished,
2. what the stream does while a sequence runs,
3. the real layout of the `SR?` and `S?` replies,
4. whether `SG0`, `SGx`, `SQ0` and `S?n` are sent the way the app sends them.

Then update section 11 of `ms20-protocol.md`, replace the timed wait in `Sequencer.run` with real completion detection, and add the recording to `logs/` with a test.

## Publishing

A push to `main` publishes: `.github/workflows/publish.yml` runs the tests and the build, then opens or updates one pull request in `FidelisAnalog/Documentation` with `dist/embed/ms20.js` and `ms20.css`. The owner merges it. So do not push to `main` without the owner's go, and do not copy build output into the site by hand. The site's page for the panel (`tools/ms20.md` there) is edited in that repository.

## Testing

`node --test test/*.test.js`, about 30 seconds. Match the check to the change: for a Codec change run `test/codec.test.js` and `test/logs.test.js`, which take under a second.

A new behaviour of the unit should get three things: a line in `ms20-protocol.md`, the matching behaviour in `src/sim/sim-unit.js`, and a test in `test/device.test.js`.

# Notes from building the scaffold

Written 2026-12-10. What turned out ambiguous, incomplete or different in `ms20-protocol.md` while the prototype was built, and what the code does about each. Step numbers are the `STEP n:` markers in the second log.

## Ambiguous or incomplete

1. **Phase scale.** The reference says to read phase as (byte - 100) x 2 degrees and that the byte read 216 at 20 and 31.5 Hz. By that formula 216 is +232 degrees, outside the manual's range of -180 to +180. The same log shows 95 at 40 kHz (step 32), which would be -10 degrees through a loopback lead. The app shows the formula's result, labels the scale unconfirmed, and shows the raw byte beside it.

2. **Frame counts.** The handoff's decoder found 16,922 and 7,094 frames. This one finds 16,928 and 7,108. The difference is in what is counted at the edges: single frames returned by `D0` to `D3`, and the short burst in the first log. The reference does not define it. The tests allow 20 either way.

3. **"Type order is always 0, 1, 2, 3"** holds inside a run of stream. A single frame asked for with `D0` to `D3` arrives whatever the stream's last type was: in the first log, a type 0 frame follows a type 1 at 12.86 s. The decoder treats each regained lock as a new run, and the test checks order within runs.

4. **Does the stream stop on a frame boundary?** The reference does not say. In both logs every run ended on a whole frame. The Device does not rely on it: a part-frame left over is dropped after 300 ms of silence.

5. **Does `ID?` stop the stream?** "Any query stops the stream" was shown with `L?`. The app only sends `ID?` with the stream off, and marks it as stream-stopping to be safe.

6. **What `L?` looks like for a positive level.** Only negative replies were captured. The parser accepts a `+`, a `-` or no sign.

7. **Leaving a function.** The reference lists what each function does to the generator, but not what happens on leaving. The log shows the unit putting things back when the function changes: Noise to `FN22` gave `64 00 C8` (step 44), and Crosstalk to `FN4` gave `64 C8 C8` (step 52). PPM option 4's move to 3150 Hz was not undone by `FN11` (step 64). The Device does not depend on any of this, because it takes the generator's state from the frames. The simulated unit models it.

8. **Noise has no options.** `FN22` to `FN24` gave Crosstalk (mode byte 03). The app offers one option for Noise.

9. **Autorange picks differently by function.** Level fast (`FN12`) and PPM sat on range 100 where Level sat on 90 for the same signal (steps 37, 58 to 62), and normalising moved the range to 100 (step 74). This is not in the reference's "Unexplained" list. Nothing in the app depends on it.

10. **Two channel numberings.** `IC` takes 1 left, 2 right, 0 both. The type 3 frame reports 0 left, 1 right, 2 both. Both are in the reference and both are right; they are easy to mix up. Both live in `src/codec/codec.js` and nowhere else.

11. **The lowest level.** The reference gives code 20 (-90 dBu) as the lowest level generated. Lindos's command sheet says -95 to +18 dB. The app clamps to codes 20 to 236.

12. **Frequency codes below 32.** The sheet gives one frequency for each group of four codes, and has no row for code 20. The app offers the first code of each group, skips 20 to 23, and so never needs code 13.

## Sequences (all from documents, none tested)

13. **`SG0`.** The command sheet says "ASCII 0 resets all segments". That could be the character `0` or a zero byte. The app sends the character, as the sheet's own example is written.

14. **The number in `SQn` and `S?n`.** Not stated. The sheet's remark about "the high nibble of n" suggests a raw byte; its examples are written as digits. The Sequences panel has a choice between the two. The default is digits.

15. **How many segments.** The MS20 manual says up to 8. The older command sheet says four or five. The app allows 8.

16. **How to tell a sequence has finished, and how to stop one.** Unknown. The app waits for a time and then reads. It sends nothing to stop a sequence.

17. **The keep-alive during a sequence.** Whether `RT` disturbs a running sequence is unknown. It is left running, as Lin4WinXP's 10-second timer appeared to be unconditional.

## Decisions the handoff left open

- **Tone burst** is on the screen, because the handoff's quirk list and tests cover it. The tone is left off afterwards, as the unit leaves it; "Put the generator back" restores it.
- **Special waveforms** (square, RingTest) are offered in a list marked unverified.
- **Reset** (`TR`, `RS`) is in the Raw panel behind a confirmation step.
- **An overload hint** is shown when a reading sits about 10 dB above the range. It comes from one observation (0 dBu on the -20 range clipped at about -10) and may be wrong elsewhere.
- **A capture** of every byte each way can be recorded and saved from the Raw panel and from the Sequences panel, in the log format of section 14, so that new behaviour can be brought back and studied.

## Added after the scaffold

- **Plots, with Plotly built in.** The owner asked for this, which sets aside the handoff's "no dependencies" rule for this one library. "No network requests" still holds: Plotly is a file in `vendor/`.
- **App-driven sweeps** (`src/device/sweeps.js`). The app steps the generator and reads the unit at each step. Chosen over the unit's own sequences for the main plots because every command it uses was seen working in the test runs, and because the frequency of every point is known.
- **No distortion against frequency.** The manual says distortion mode sets 1 kHz itself (section 2.14) and that the unit "only normally measures distortion at 1kHz". Distortion is swept against level.
- **No spectrum.** The unit returns levels and a distortion residue, not a spectrum, so there is nothing to draw one from.
- **After a long operation `D8` is sent only if the stream has stopped.** A sweep never stops it; a sequence's queries do. Before, `D8` was always sent, and what a `D8` does to a stream that is already running has not been seen.
- **Found and fixed while adding plots:** sequence sweep graphs never appeared on screen in the first version, because the screen watched for a new list of graphs and missed graphs added to the list.

## Nothing found to be wrong

Every value the handoff listed for the tests came out as stated: the eight marked steps, the seven command encodings and the five reply parsings.

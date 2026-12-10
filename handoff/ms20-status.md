# MS20 serial control app: status

Written 2026-12-09, updated 2026-12-10. For whoever picks this up next (JP, a new Claude chat, or Claude Code). Everything here comes from the Lindos documents, from captures made on JP's Windows VM, from the two runs against the real unit, or from JP's own decisions. Inferences are marked "it looks like".

## What this project is

A browser app (single page, Web Serial) to control and monitor a Lindos MiniSonic MS20 audio analyser over its RS232 port through a USB-to-serial adapter. It replaces Lin4WinXP, Lindos's Windows-only program, for a friend of JP's who owns the unit and uses it for work. JP does not have the hardware.

## Decisions JP has made

- Scope is control and live monitoring: set frequency, level, channel, waveform, function and range, and show live readings.
- Out of scope: results sheets, results files, tolerance testing, the Lindos results database, firmware updates. The friend keeps using Lindos's software for firmware.
- The UI will be tailored to the friend's use cases, not a copy of Lin4WinXP. Those use cases are not known yet.
- Sequences: not decided whether the prototype includes them (2026-12-10). The handoff documents cover them either way.
- Procedure testing and recording have not been discussed for the prototype.
- The friend's use cases are not needed for the prototype.
- The prototype is a scaffold for the friend, who will refine it with Claude. It does not need to be perfect. The structure has to be right: connection and protocol kept separate from the UI.
- Build (2026-12-10): done the way JP's SL-P50 virtual player is, as a standalone HTML and an embed target. Where the friend will host it is not known. It has to be able to go on a Just the Docs site, because JP will host a copy there. JP sets the no-nav page layout himself.
- Commands Lin4WinXP uses that the documents don't list do not matter.
- Risk to the unit during testing is not a concern. Nothing is connected to its audio sockets during tests.
- Repeat test runs with the friend are fine.
- 9600 baud 8N1 was the working assumption. The first run confirmed it.
- The test page was written in the Claude chat. The app itself goes to Claude Code once the data frames are decoded.

## Where things stand

1. The friend has run the test page twice against the real unit. Both runs finished.
   - First run, 2026-12-10, page version 1, nothing connected to the audio sockets.
   - Second run, 2026-12-10, page version 2, output lead looped to the input.
2. Both logs are decoded. The results are in `ms20-protocol.md`.
3. The handoff for building the prototype is written: `ms20-scaffold-handoff.md`.
4. **Next:** Claude Code builds the scaffold from this folder.

## Plan

1. Claude Code builds the scaffold from `ms20-scaffold-handoff.md`.
2. JP tries it against the simulated unit, then the friend runs it on the real MS20.
3. The friend refines it with Claude.

The earlier plan had a step to replay real frames into Lin4WinXP on the VM. It was dropped. The loopback run captured what that step was for.

Nothing about sequences has been captured from the unit. A third run of the test page with a sequence phase would capture it.

## Protocol

Everything known about the unit's serial protocol is in `ms20-protocol.md`, with each fact tagged by source. That file replaces the "What is established" and "Open questions" sections this file used to have.

## Files in this folder

| File | What it is |
|---|---|
| `ms20-protocol.md` | The protocol reference |
| `ms20-scaffold-handoff.md` | The brief for Claude Code to build the prototype |
| `ms20-status.md` | This file |
| `ms20-test.html` | The test page, page version 2. Live at https://docs.myhi.fi/ms20-test.html. |
| `ms20-test-handoff.md` | Publishing instructions for the test page. Done. |
| `logs/` | The two logs from the real unit |
| `lindos-docs/` | The MS20 manual, Lindos's command and code sheets, and the Lin4WinXP manual |

Lindos's downloads page is https://lindos.co.uk/downloads. The LA100 manual, which is not in the folder, is at https://lindos.co.uk/wp-content/uploads/2023/09/LA100-Manual-6th-Edition-Web.pdf.

## What the test page does (version 2)

1. Contacts the unit at 9600 baud with DTR and RTS on. If there is no answer it falls back to a sweep of baud rates and line states.
2. Records the unit's settings so they can be put back.
3. Loopback check: sets 1 kHz at 0 dBu and reads both inputs. With the loopback box ticked, which is the default, it stops if neither input has signal.
4. Sends a CR on its own after two commands, and one command with no gap between bytes.
5. Runs 100 marked steps with the stream on: levels, frequencies, functions and option digits, normalise and relative, tone bursts, range, input channel.
6. Sends the queries with the stream running and again with it off.
7. Reads level, frequency and phase in each of six functions with the stream off.
8. Restores the settings it found.

It sends RT about every ten seconds. It never sends TR, RS, SG or SQ. The log format is described in `ms20-protocol.md`, section 14.

## Test rig on the Windows VM

- The VM runs on ESXi. It has two serial ports joined by a named pipe, set up in the Host Client: both use the same pipe name, one with Near End Server, one with Near End Client, both with Far End Process. Windows sees them as COM1 and COM2.
- With Lin4WinXP on COM1, a script on COM2 saw CTS, DSR and CD all on, and received the probe bytes intact.
- Lin4WinXP is installed there. Its installer is a Visual Basic 6 package: the zip must be extracted first and setup.exe run from the extracted folder. The port is chosen under Options / Communication Options.
- The first run of the live page on the VM failed with "Failed to open serial port". A later run worked. The cause was not established.

Stand-in unit for COM2 (PowerShell). JP ran version 1 of the live page against this and it finished. The frames and reply values are made up. They are not the real protocol.

```powershell
if ($p -and $p.IsOpen) { $p.Close() }
$p = New-Object System.IO.Ports.SerialPort COM2,9600
$p.DtrEnable = $true
$p.RtsEnable = $true
$p.WriteTimeout = 500
$p.Open()
$st = @{ fc = 100; ll = 200; lr = 200; fn = 49; rn = 100; n = 0 }
$stream = $false
$line = New-Object 'System.Collections.Generic.List[byte]'
function Send-Bytes([byte[]]$b) { try { $p.Write($b, 0, $b.Length) } catch { } }
function Send-Text([string]$s) { Send-Bytes ([System.Text.Encoding]::ASCII.GetBytes($s)) }
function Get-Frame([int]$type) {
  $st.n = ($st.n + 1) -band 127
  return ,([byte[]](255, $type, $st.fc, $st.ll, $st.lr, $st.fn, $st.rn, 100, 100, $st.n))
}
"Stand-in unit running on COM2. Ctrl+C stops it."
try {
  while ($true) {
    while ($p.BytesToRead -gt 0) {
      $b = [byte]$p.ReadByte()
      if ($b -ne 13) { $line.Add($b); continue }
      if ($line.Count -eq 0) { continue }
      $L = $line.ToArray(); $line.Clear()
      $t = -join ($L | ForEach-Object { [char]$_ })
      "{0:HH:mm:ss.fff}  {1}" -f (Get-Date), (($L | ForEach-Object { $_.ToString('X2') }) -join ' ')
      $two = if ($t.Length -ge 2) { $t.Substring(0, 2) } else { $t }
      $val = if ($L.Length -gt 2) { $L[2] } else { $null }
      if ($t -cmatch '^[12]?ID\?$') { Send-Text "0001 M1.0`r" }
      elseif ($t -ceq 'D8') { $stream = $true }
      elseif ($t -cmatch '^D[0-3]$') { $stream = $false; Send-Bytes (Get-Frame ($L[1] - 48)) }
      elseif ($t -ceq 'L?') { Send-Text "-12.34`r" }
      elseif ($t -ceq 'P?') { Send-Text "+0`r" }
      elseif ($t -ceq 'E?') { Send-Text "0`r" }
      elseif ($t -ceq 'F?') { Send-Bytes ([byte[]](0, 16, 0)) }
      elseif ($t -ceq 'R?') { Send-Bytes ([byte[]]@($st.rn)) }
      elseif ($t -ceq 'O?') { Send-Bytes ([byte[]](100, 0)) }
      elseif ($null -ne $val) {
        switch -CaseSensitive ($two) {
          'FC' { $st.fc = $val }
          'LC' { $st.ll = $val; $st.lr = $val }
          'LL' { $st.ll = $val }
          'LR' { $st.lr = $val }
          'RN' { $st.rn = $val }
          'FN' { $st.fn = $val }
        }
      }
    }
    if ($stream) { Send-Bytes (Get-Frame 8) }
    Start-Sleep -Milliseconds 9
  }
} finally { $p.Close(); "Port closed." }
```

This script predates the decode. Its made-up frames do not follow the real frame layout in `ms20-protocol.md`.

## Working with Claude across the two machines

- A Claude chat's file and screen tools act on one computer. The chat that produced this file is tied to JP's Mac. Opening it from the Windows VM did not move the tools there.
- Work that needs Claude to operate Lin4WinXP on screen has to be a chat started from the Claude desktop app on the Windows VM, with a folder both machines can reach for passing files.
- Claude does not run downloaded installers or approve Windows admin prompts. JP does those.

## What has and has not been tested

| Test | Result |
|---|---|
| Page in Chrome against a simulated port (found, no contact, stopped) | Passed |
| Live page in Chrome on the Windows VM, through the ESXi virtual ports, against the stand-in script | Ran to Finished |
| Page version 1 against the real MS20 through an FTDI adapter, Chrome on a Mac | Finished |
| Page version 2, same set-up, loopback lead fitted | Finished |
| Page version 2 in Chrome against a simulated port (lead fitted, no lead, no lead and unticked, other baud rate) | Passed |
| Page in Firefox | Not tested |

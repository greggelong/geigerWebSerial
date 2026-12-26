# J305 Webcam Particle Upset (Web Serial Bridge)

A browser-based installation and prototyping setup that pairs a **J305 Geiger-Muller counter** (with an **SSD1306 OLED** and **5V-to-400V HV boost stage**) with a **Web Serial + Three.js** visualization. Individual radiation pulses upset a live webcam-colored particle field and trigger synthesized Web Audio clicks, while rolling CPM drives ambient drift.

## Hardware & Wiring

### Wiring (`接线方式.txt`)

- Module `5V` -> Arduino `5V`
- Module `GND` -> Arduino `GND`
- Module `SCL` -> Arduino `A5`
- Module `SDA` -> Arduino `A4`
- Module `Pluse` -> Arduino `D2` (interrupt input)[cite: 2]

### 5V -> 400V Boost Schematic Notes (`5V升压400V原理图.png`)

- **Oscillator & driver:** NE555 astable/PWM stage driving high-voltage NPN transistor `Q2` (`MPSA42`) through `R10` (`100K`), with `Q1` (`2N3904`), `R11` (`100K`), and `R12` (`1K` trimmer) on the low/feedback side[cite: 1].
- **Inductors & input decoupling:** `L1` (`10uH`) and `L2` (`10mH`) with `100uF` caps (`C8`, `C6`, `C7`) and timing/divider parts `R7` (`33K`), `R8` (`33K`), `C5` (`100pF`)[cite: 1].
- **Voltage multiplier & output:** Cockcroft-Walton-style diode/capacitor ladder using `D1`–`D3` (`1N49317`), `C9`/`C10`/`C11` (`100pF`), and output resistor `R13` (`100K`) feeding `HV`[cite: 1].

> Safety note: The boost stage generates ~400V on `HV`. Keep high-voltage nodes insulated, avoid touching exposed traces while powered, and treat any bundled check source as sealed containment only.

## Project Layout

- `j305_oled_bridge.ino` — Arduino sketch (no `DFRobot_Geiger` required); attaches a `FALLING` interrupt on `D2`, updates the OLED once per second, and streams `pulse,cpm` at `115200` baud.
- `serialBridge.js` — Web Serial wrapper handling line buffering, variable mapping, smoothing, pulse tick queuing, and simulated values.
- `index.html` — Auto-hiding toolbar, board/baud selectors, JSON config import/export, and Three.js import map.
- `app.js` — Vanilla Three.js webcam particle field (`uImpulse` shockwave decay + `uCpm` ambient shimmer) and Web Audio Geiger click generator.

## Serial Protocol

- **Baud rate:** `115200`
- **Format:** `pulse,cpm` (newline-delimited CSV, e.g. `1,19`)
  - `pulse`: count of pulses accumulated since the last serial report (drives shockwaves, streaks, and clicks).
  - `cpm`: rolling estimate (drives baseline turbulence/shimmer and OLED readout).

## Running Locally

1. Flash `j305_oled_bridge.ino` to the Arduino Uno (with `Adafruit_GFX` and `Adafruit_SSD1306` installed).
2. Serve the web directory over HTTP/HTTPS (for example `python3 -m http.server 8000`) so `getUserMedia` and ES modules work properly.
3. Open in a Web Serial-capable browser (Chrome, Edge, or Brave).
4. Click **Start Camera**, optionally enable **Clicks: ON**, then **Connect Serial** and pick the Arduino port.
5. Use **Demo Sim: ON** when offline, or press `Space` to queue a manual test burst.

## Calibration Notes

- Ambient background on a J305 commonly sits around ~19 CPM (cosmic rays + local background).
- Any `uSv/h` value shown on the OLED is an approximate J305 conversion (`cpm / 153.8`), not a lab-calibrated dosimeter reading.

# TurtleChrono

Karting telemetry log viewer for the [TurtleChrono](https://github.com/nicholasgasior/turtlechrono) wearable GPS/IMU device. Web-first single-page dashboard built with React, TypeScript, and Vite.

Before changing the dashboard, follow the [UI design language](docs/design-language.md) for layout, spacing, colors, typography, controls, and visual acceptance criteria.

## Features

- **Binary log parser** — reads `.bin` files from the device SD card (TLV format with LogHeader, GPS, IMU, and GPS Quality records)
- **Satellite map** — Gaode (AMap) satellite tiles with track overlay and animated position marker
- **Start/finish gate editor** — click two points on the map to define the gate; laps are auto-detected from gate crossings
- **Lap comparison** — select a reference lap to see time delta at every point on track
- **G-force ball** — real-time lateral and longitudinal G visualization with fading trail
- **Speed and delta charts** — uPlot charts with synchronized playback cursors; drag either chart to seek
- **Animated playback** — play/pause, scrub, and speed control (1x / 2x / 4x)

## Quick Start

```bash
# Install dependencies
npm install

# Set up AMap API key (required for map)
cp packages/web/.env.example packages/web/.env
# Edit .env with your key from https://lbs.amap.com

# Start dev server
npm run dev
```

Open `http://localhost:5173` in your browser. Load a `.bin` log and choose **Set S/F Gate**, then click two points on opposite sides of the track. Each pair of consecutive crossings defines a lap. Choose **Redraw S/F Gate** to try another line. Cancelling or missing the track keeps the previous split. Without a map key, choose **Treat as Single Lap** instead.

Choose a lap to play it and **Ref** on a different lap to compare speeds and elapsed times at the same distance. The finish delta is the difference between the two lap times. Pressing play at the end restarts the lap. If a replacement log is unreadable or has too few valid GPS samples, the current analysis stays open.

### Steering-wheel IMU

Strap the logger firmly to the wheel, as close to the steering axis as possible. No fixed mounting angle, straight-wheel start or stationary calibration is required. The G-force ball shows **vehicle acceleration**, not the direction the driver is pushed: right turns move right, acceleration moves up and braking moves down.

The green dots show the full recording, including samples outside timed laps. The faint outline smooths the strongest readings in 10° sectors, so individual points can extend beyond it. The outer ring represents **Peak**, the largest measured combined acceleration, and the inner ring is half that value. Switching laps changes the red ball and trail, not the scale or envelope.

- **IMU + GPS** — the gyro tracks sensor rotation. Changes in GPS velocity provide a horizontal reference and correct drift. The reading combines sustained GPS acceleration with short-term, gravity-compensated IMU changes.
- **GPS only** — the IMU is absent, interrupted or the motion does not provide enough information to resolve orientation. The reading uses changes in GPS velocity alone.
- **Stopped** — below 0.5 m/s the ball is held at the center because GPS heading is unreliable.

Forward follows the GPS direction of travel. Sideslip, reverse driving and motion of a sensor far from the steering axis can affect the estimate. Raw accelerometer and gyro samples remain in sensor coordinates.

### POV playback

After selecting a gate or **Treat as Single Lap**, choose **Load POV video** (MP4/MOV/M4V). Playback follows the selected lap, scrubber and speed. For HEVC use a browser with HEVC support, such as Safari.

The player aligns the movie creation time with GPS UTC. Missing timestamps fall back to the first session point. Use the bottom playback bar to find an event in the log, then drag the **POV slider** to match the video. This pauses playback and keeps the log fixed. Use **−1 frame** and **+1 frame** for fine adjustments when the file contains frame timing. Resume to play both together. Switching laps preserves the correction; **Reset to UTC** restores automatic alignment.

Choose **Lock alignment** to hide the alignment controls without interrupting playback. Click the lock in the top-right corner of the video to adjust again. The lock and correction stay in place when switching laps and clear when you replace the recording.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start Vite dev server |
| `npm run build` | Build core library and web app for production |
| `npm test` | Run core library tests (Vitest) |
| `npm run test:web` | Run web tests (Vitest) |

## Project Structure

```
TurtleChrono/
├── packages/
│   ├── core/                   # @turtlechrono/core — shared logic, no DOM
│   │   ├── src/
│   │   │   ├── types.ts        # Shared TypeScript interfaces
│   │   │   ├── parser.ts       # Binary TLV log parser
│   │   │   ├── processor.ts    # GPS filtering, IMU interpolation, lap detection, delta
│   │   │   ├── time-utils.ts   # UTC reconstruction from device ticks
│   │   │   └── index.ts        # Barrel export
│   │   └── tests/
│   │       ├── helpers.ts      # LogBuilder for synthetic test fixtures
│   │       ├── parser.test.ts
│   │       ├── processor.test.ts
│   │       └── fixtures/
│   │           └── test_log_0.bin # Real device log for integration testing
│   └── web/                    # @turtlechrono/web — React SPA
│       └── src/
│           ├── store/          # Zustand session store
│           ├── hooks/          # Playback clock
│           └── components/     # MapPanel, TelemetryChart, GForcePanel, etc.
├── docs/
│   └── log_format.md           # Binary log format reference
└── packages/web/.env.example   # Vite env template (copy to .env)
```

## Tech Stack

| Category | Choice | Why |
|----------|--------|-----|
| Framework | React 18 | Shared with future React Native iOS app |
| Bundler | Vite | Fast dev server, native TS |
| Language | TypeScript | Type safety for binary parsing |
| State | Zustand | Lightweight, works in React Native |
| Map | AMap JS API 2.0 | Best satellite imagery for China |
| Charts | uPlot | Fast time-series rendering |
| G-force | HTML Canvas | No extra dependency needed |
| Styling | CSS Modules | Scoped per component |
| Testing | Vitest | Native Vite integration |

## Configuration

Create a `packages/web/.env` file with your Gaode Maps API credentials:

```
VITE_AMAP_KEY=your_amap_key_here
VITE_AMAP_SECRET=your_amap_secret_here
```

Apply for a browser JS API key at [lbs.amap.com](https://lbs.amap.com). Without a key, satellite imagery and gate selection are unavailable. Vite embeds `VITE_` values in the client bundle. Use domain restrictions and do not put server credentials here.

## Data Pipeline

1. **Parse** — binary `.bin` file into typed record arrays via `DataView`
2. **Filter** — remove GPS samples with poor fix quality (fixType < 3, HDOP > 5.0)
3. **Align** — retain interpolated sensor readings and estimate vehicle acceleration from full-rate IMU and GPS before splitting laps
4. **Split** — user-defined start/finish gate on map; gate crossings detected via segment intersection
5. **Compare** — delta computed by mapping cumulative distance between current and reference laps

## License

Private

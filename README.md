# WebGL 2D Parking Garage Simulation

## Overview

A browser-based 2D parking garage entry and exit simulation built with vanilla HTML, CSS, JavaScript, and raw WebGL 1.0. Vehicles spawn on a two-lane main street, pass through pivoted entry and exit barrier gates controlled by traffic signals, navigate a central driving aisle, and park in or reverse out of an eight-bay garage (`P1`–`P8`).

## Features

- Eight parking bays (`P1`–`P4` top row, `P5`–`P8` bottom row) with bay LEDs (`free` green, `occupied` red, `reserved` amber) and initial occupancy in `P1`, `P4`, and `P7`.
- FIFO request queue processing one active transiting vehicle at a time to prevent intersecting paths in the central aisle.
- Automatic and manual barrier gate control (`Open Entry`, `Close Entry`, `Open Exit`, `Close Exit`) with three-state signal lights (red, amber, green) and lane-clearance safety checks before manual closure.
- Vehicle lighting states: headlights, brake lights when waiting at closed gates, and white reverse lights when backing out of parking bays.
- `Auto Sim` mode for continuous randomized entry/exit cycling, `1x`/`2x` speed toggle, `Reset`, and live status counters (`Total`, `Occupied`, `Free`, `Queue`).

## Computer Graphics Concepts Demonstrated

| Concept | Implementation in `script.js` |
| --- | --- |
| Single unit quad VBO reuse | One `[-0.5, 0.5]` unit square (`6` vertices, `gl.TRIANGLES`) in `quadBuffer` is transformed and colored per draw call via `uMatrix` and `uColor`. |
| Programmable pipeline | Minimal GLSL vertex (`aPosition`, `mat3 uMatrix`) and fragment (`vec4 uColor`) shaders compiled via `compileShader` and linked in `createProgram`. |
| Column-major 3x3 homogeneous math | `Mat3` helpers (`identity`, `translation`, `rotation`, `scaling`, `reflectionX`, `reflectionY`, `multiply`) arranged in column-major order for `gl.uniformMatrix3fv`. |
| Pixel-to-NDC projection | `Mat3.createProjection` maps `0..880` by `0..540` pixel coordinates (origin bottom-left, `+y` up) to WebGL clip space `[-1, 1]`. |
| `T * R * S` composition | `Mat3.composeTRS` scales local unit geometry before rotation and translation so non-uniform scaling does not shear or displace rotated parts. |
| Fixed-point gate pivot rotation | `Mat3.composeJoint` places the hinge at `(0, 0)` on the edge of each lane (`0` to `+PI/2` entry, `0` to `-PI/2` exit) while arm segments extend outward from the post. |
| Reflection symmetry | `Mat3.reflectionX` mirrors the exit barrier arm across the exit lane; `Mat3.reflectionY` mirrors symmetric left/right car tires, mirrors, and lights. |
| Hierarchical parent-child frame | `drawCar` constructs one scale-free `carFrame` (`Mat3.composeJoint`) per vehicle so shadows, tires, chassis, cabin, and lights transform rigidly together. |
| Alpha blending | `gl.BLEND` (`SRC_ALPHA`, `ONE_MINUS_SRC_ALPHA`) renders translucent contact shadows beneath vehicles and the guard booth, as well as brake/reverse light halos. |

## Project Structure

```text
.
├── index.html
├── style.css
├── script.js
├── README.md
└── .gitignore
```

## Controls

- **Garage Actions:**
  - `Enter Car`: Queues a new vehicle to enter the first available `free` slot.
  - `Exit Car`: Queues an `occupied` vehicle to reverse out and exit onto the main street.
  - `Auto Sim` / `Stop Sim`: Toggles automatic random entry and exit scheduling.
  - `Reset`: Restores initial occupancy (`P1`, `P4`, `P7`), closes both gates, and clears the queue.
- **Barrier Gates (Pivot Control):**
  - `Open Entry` / `Open Exit`: Holds the corresponding gate open until manually closed.
  - `Close Entry` / `Close Exit`: Releases manual hold and closes the gate (waiting until the lane clears if a vehicle is crossing).
- **Simulation Speed:** `1x` and `2x` toggle buttons scale frame delta time.
- **Parking Slots (`P1`–`P8`):** Clicking a `free` slot button queues an entry specifically for that bay; clicking an `occupied` slot button queues that specific vehicle to exit.

## Running Locally

Serve the directory over HTTP (or open `index.html` with VS Code Live Server):

```sh
python -m http.server 8000
```

Or with Node.js:

```sh
npx serve .
```

Then open `http://localhost:8000` (or the port printed by `serve`). If WebGL fails to initialize, enable hardware/graphics acceleration in Chrome or Edge browser settings.

## Preview Note

<!-- Add assets/preview.png and uncomment: ![Parking Garage Preview](assets/preview.png) -->
No screenshot image is bundled in the repository yet. To add one, place a capture at `assets/preview.png` and uncomment the image tag above.

## Technical Notes / Limitations

- Only one vehicle transits the garage at a time (`activeCarId`) while additional requests wait in a FIFO queue; concurrent multi-car aisle avoidance is not implemented.
- The WebGL viewport uses a fixed `880 x 540` logical coordinate space scaled responsively via CSS `aspect-ratio`.
- Bay labels (`P1`–`P8`), `ENTRY`, `EXIT`, and `GUARD` are rendered in a lightweight `pointer-events: none` HTML overlay aligned to the WebGL coordinate system rather than bitmap textures.

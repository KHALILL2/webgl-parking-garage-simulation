/*
 * 2D Parking Garage Simulation (WebGL 1.0)
 * Renders the scene by instancing a single [-0.5, 0.5] unit quad VBO with per-object
 * 3x3 homogeneous transforms (uMatrix) and RGBA colors (uColor).
 * Logical pixel space spans 0..880 (x) by 0..540 (y) with the origin at bottom-left (+y up).
 */
(function () {
    "use strict";

    const canvas = document.getElementById("gl-canvas");
    const gl = canvas.getContext("webgl");

    if (!gl) {
        document.getElementById("status-message").textContent = "WebGL 1.0 not supported in this browser";
        return;
    }

    const VERTEX_SHADER_SRC = `
        attribute vec2 aPosition;
        uniform mat3 uMatrix;

        void main() {
            vec3 transformed = uMatrix * vec3(aPosition, 1.0);
            gl_Position = vec4(transformed.xy, 0.0, 1.0);
        }
    `;

    const FRAGMENT_SHADER_SRC = `
        precision mediump float;
        uniform vec4 uColor;

        void main() {
            gl_FragColor = uColor;
        }
    `;

    /**
     * Compiles a GLSL shader from source and throws on compilation failure.
     * @param {number} type WebGL shader type (gl.VERTEX_SHADER or gl.FRAGMENT_SHADER).
     * @param {string} source GLSL source code.
     * @returns {WebGLShader}
     */
    function compileShader(type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            const info = gl.getShaderInfoLog(shader);
            gl.deleteShader(shader);
            throw new Error("Shader compile error: " + info);
        }
        return shader;
    }

    /**
     * Links vertex and fragment shaders into a WebGL program.
     * @param {string} vertexSrc Vertex shader GLSL source.
     * @param {string} fragmentSrc Fragment shader GLSL source.
     * @returns {WebGLProgram}
     */
    function createProgram(vertexSrc, fragmentSrc) {
        const vs = compileShader(gl.VERTEX_SHADER, vertexSrc);
        const fs = compileShader(gl.FRAGMENT_SHADER, fragmentSrc);
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const info = gl.getProgramInfoLog(program);
            gl.deleteProgram(program);
            throw new Error("Program link error: " + info);
        }
        return program;
    }

    const program = createProgram(VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
    gl.useProgram(program);

    const aPositionLoc = gl.getAttribLocation(program, "aPosition");
    const uMatrixLoc = gl.getUniformLocation(program, "uMatrix");
    const uColorLoc = gl.getUniformLocation(program, "uColor");

    const quadBuffer = gl.createBuffer();
    const unitQuadVertices = new Float32Array([
        -0.5, -0.5,
         0.5, -0.5,
         0.5,  0.5,
        -0.5, -0.5,
         0.5,  0.5,
        -0.5,  0.5
    ]);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, unitQuadVertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(aPositionLoc);
    gl.vertexAttribPointer(aPositionLoc, 2, gl.FLOAT, false, 0, 0);

    // Column-major 3x3 matrices match WebGL's uniformMatrix3fv layout (transpose = false).
    const Mat3 = {
        identity: function () {
            return new Float32Array([
                1, 0, 0,
                0, 1, 0,
                0, 0, 1
            ]);
        },

        translation: function (tx, ty) {
            return new Float32Array([
                1, 0, 0,
                0, 1, 0,
                tx, ty, 1
            ]);
        },

        rotation: function (angleRad) {
            const c = Math.cos(angleRad);
            const s = Math.sin(angleRad);
            return new Float32Array([
                c, s, 0,
                -s, c, 0,
                0, 0, 1
            ]);
        },

        scaling: function (sx, sy) {
            return new Float32Array([
                sx, 0, 0,
                0, sy, 0,
                0, 0, 1
            ]);
        },

        reflectionX: function () {
            return new Float32Array([
                -1, 0, 0,
                0, 1, 0,
                0, 0, 1
            ]);
        },

        reflectionY: function () {
            return new Float32Array([
                1, 0, 0,
                0, -1, 0,
                0, 0, 1
            ]);
        },

        /**
         * Multiplies two column-major 3x3 matrices (a * b).
         * @param {Float32Array} a Left operand (column-major).
         * @param {Float32Array} b Right operand (column-major).
         * @returns {Float32Array}
         */
        multiply: function (a, b) {
            const out = new Float32Array(9);
            for (let col = 0; col < 3; col++) {
                const b0 = b[col * 3];
                const b1 = b[col * 3 + 1];
                const b2 = b[col * 3 + 2];
                for (let row = 0; row < 3; row++) {
                    out[col * 3 + row] =
                        a[row] * b0 +
                        a[3 + row] * b1 +
                        a[6 + row] * b2;
                }
            }
            return out;
        },

        /**
         * Builds an orthographic projection from pixel coordinates (origin bottom-left) to NDC.
         * @param {number} width Canvas width in pixels.
         * @param {number} height Canvas height in pixels.
         * @returns {Float32Array}
         */
        createProjection: function (width, height) {
            return new Float32Array([
                2 / width, 0, 0,
                0, 2 / height, 0,
                -1, -1, 1
            ]);
        },

        /**
         * Composes T * R * S so non-uniform scaling acts along local axes before rotation and translation.
         * @param {number} tx X translation in pixels.
         * @param {number} ty Y translation in pixels.
         * @param {number} angleRad Rotation angle in radians.
         * @param {number} sx X scale factor in pixels.
         * @param {number} sy Y scale factor in pixels.
         * @returns {Float32Array}
         */
        composeTRS: function (tx, ty, angleRad, sx, sy) {
            return Mat3.multiply(
                Mat3.translation(tx, ty),
                Mat3.multiply(Mat3.rotation(angleRad), Mat3.scaling(sx, sy))
            );
        },

        /**
         * Composes T * R without scale so hierarchical child parts avoid inherited shear or distortion.
         * @param {number} tx Pivot X in pixels.
         * @param {number} ty Pivot Y in pixels.
         * @param {number} angleRad Orientation angle in radians.
         * @returns {Float32Array}
         */
        composeJoint: function (tx, ty, angleRad) {
            return Mat3.multiply(Mat3.translation(tx, ty), Mat3.rotation(angleRad));
        }
    };

    const CANVAS_WIDTH = 880;
    const CANVAS_HEIGHT = 540;
    const projectionMatrix = Mat3.createProjection(CANVAS_WIDTH, CANVAS_HEIGHT);

    const LAYOUT = {
        mainStreetY: 38,
        mainStreetWestY: 82,
        curbHeight: 12,
        roadCenterY: 59,
        roadHeight: 94,
        roadTop: 106,
        sidewalkY: 124,
        sidewalkHeight: 36,
        laneWidth: 90,
        entryX: 145,
        exitX: 735,
        aisleY: 322,
        aisleHeight: 92,
        garageCenterX: 440,
        garageCenterY: 328,
        garageFloorW: 796,
        garageFloorH: 360,
        wallCenterBottomY: 150,
        wallCenterTopY: 506,
        wallLeftX: 42,
        wallRightX: 838,
        wallThickness: 16,
        wallVerticalHeight: 372,
        wallTopWidth: 812,
        wallSideBottomWidth: 66,
        wallCenterBottomWidth: 500,
        boothX: 75,
        boothY: 192,
        entryGatePivotX: 104,
        entryGatePivotY: 150,
        exitGatePivotX: 776,
        exitGatePivotY: 150,
        gateArmLength: 82,
        gateArmThickness: 8,
        gateClearanceHalfW: 35,
        gateClearanceMinY: 106,
        gateClearanceMaxY: 194,
        entrySignalPos: { x: 204, y: 150 },
        exitSignalPos: { x: 676, y: 150 },
        entryStopY: 104,
        exitStopY: 196,
        entryClearY: 204,
        exitClearY: 98,
        spawnX: -50,
        despawnX: 940,
        slotXs: [308, 396, 484, 572],
        topSlotY: 418,
        bottomSlotY: 226,
        bayWidth: 88,
        topBayMinY: 368,
        topBayMaxY: 468,
        bottomBayMinY: 176,
        bottomBayMaxY: 276,
        wheelStopTopY: 460,
        wheelStopBottomY: 184,
        ledTopY: 477,
        ledBottomY: 167
    };

    const SPEEDS = {
        drive: 145,       // px/s
        reverse: 95,      // px/s
        turn: 3.8,        // rad/s
        gate: 2.6,        // rad/s
        autoSimInterval: 1.2 // s
    };

    const GATE_ANGLE_EPSILON = 0.02; // rad

    const COLORS = {
        exteriorBg: [0.075, 0.106, 0.180, 1.0],
        asphalt: [0.165, 0.195, 0.255, 1.0],
        garageFloor: [0.195, 0.228, 0.295, 1.0],
        aisleFloor: [0.218, 0.252, 0.322, 1.0],
        sidewalk: [0.470, 0.510, 0.575, 1.0],
        sidewalkSeam: [0.365, 0.400, 0.460, 1.0],
        wallOuter: [0.640, 0.680, 0.740, 1.0],
        wallInnerTrim: [0.480, 0.525, 0.590, 1.0],
        curbIsland: [0.265, 0.305, 0.375, 1.0],
        curbBorder: [0.410, 0.450, 0.520, 1.0],
        yellowLine: [0.945, 0.765, 0.195, 1.0],
        whiteLine: [0.870, 0.900, 0.945, 1.0],
        subtleLine: [0.600, 0.650, 0.730, 0.55],
        arrowPaint: [0.760, 0.810, 0.880, 0.72],
        wheelStop: [0.790, 0.825, 0.870, 1.0],
        boothShadow: [0.030, 0.045, 0.080, 0.38],
        boothBody: [0.835, 0.865, 0.905, 1.0],
        boothRoof: [0.240, 0.325, 0.460, 1.0],
        boothWindow: [0.160, 0.260, 0.400, 1.0],
        gatePost: [0.240, 0.275, 0.340, 1.0],
        gateCap: [0.920, 0.720, 0.180, 1.0],
        gateRed: [0.860, 0.210, 0.210, 1.0],
        gateWhite: [0.945, 0.955, 0.975, 1.0],
        signalBox: [0.100, 0.120, 0.165, 1.0],
        signalFrame: [0.310, 0.360, 0.440, 1.0],
        ledBezel: [0.095, 0.115, 0.160, 1.0],
        ledGreen: [0.155, 0.820, 0.385, 1.0],
        ledRed: [0.935, 0.235, 0.235, 1.0],
        ledAmber: [0.960, 0.655, 0.145, 1.0],
        ledDimRed: [0.310, 0.120, 0.120, 1.0],
        ledDimAmber: [0.330, 0.235, 0.100, 1.0],
        ledDimGreen: [0.105, 0.285, 0.165, 1.0],
        carShadow: [0.020, 0.030, 0.060, 0.36],
        tire: [0.075, 0.085, 0.110, 1.0],
        bumper: [0.130, 0.150, 0.190, 1.0],
        glass: [0.115, 0.180, 0.285, 1.0],
        headlight: [1.000, 0.955, 0.720, 1.0],
        taillightDim: [0.540, 0.110, 0.125, 1.0],
        brakeLight: [1.000, 0.175, 0.175, 1.0],
        brakeGlow: [1.000, 0.200, 0.200, 0.28],
        reverseLight: [0.975, 0.985, 1.000, 1.0],
        reverseGlow: [1.000, 1.000, 1.000, 0.24],
        reverseLightOff: [0.270, 0.215, 0.230, 1.0]
    };

    const CAR_PALETTE = [
        { body: [0.230, 0.455, 0.760, 1.0], roof: [0.310, 0.540, 0.840, 1.0] },
        { body: [0.765, 0.235, 0.245, 1.0], roof: [0.855, 0.320, 0.330, 1.0] },
        { body: [0.805, 0.835, 0.880, 1.0], roof: [0.900, 0.925, 0.955, 1.0] },
        { body: [0.175, 0.560, 0.495, 1.0], roof: [0.245, 0.650, 0.580, 1.0] },
        { body: [0.805, 0.555, 0.165, 1.0], roof: [0.890, 0.650, 0.245, 1.0] },
        { body: [0.415, 0.465, 0.545, 1.0], roof: [0.515, 0.565, 0.645, 1.0] }
    ];

    // Alpha blending supports translucent shadows beneath vehicles and the guard booth.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(
        COLORS.exteriorBg[0],
        COLORS.exteriorBg[1],
        COLORS.exteriorBg[2],
        COLORS.exteriorBg[3]
    );

    const INITIAL_OCCUPIED_IDS = ["P1", "P4", "P7"];

    let slots = [];
    let cars = [];
    let actionQueue = [];
    let activeCarId = null;
    let nextCarId = 1;
    let colorIndex = 0;

    const gates = {
        entry: createGate(0, Math.PI / 2),
        exit: createGate(0, -Math.PI / 2)
    };

    let speedMultiplier = 1;
    let autoSimEnabled = false;
    let autoSimTimer = 0;
    let statusMessage = "Ready";
    let uiDirty = true;

    function createGate(initialAngle, openAngle) {
        return {
            angle: initialAngle,
            targetAngle: initialAngle,
            openAngle: openAngle,
            manualHold: false
        };
    }

    function createInitialSlots() {
        const result = [];
        for (let i = 0; i < 4; i++) {
            result.push({
                id: "P" + (i + 1),
                row: "top",
                x: LAYOUT.slotXs[i],
                y: LAYOUT.topSlotY,
                parkAngle: Math.PI / 2,
                state: "free",
                carId: null,
                pendingExit: false
            });
        }
        for (let i = 0; i < 4; i++) {
            result.push({
                id: "P" + (i + 5),
                row: "bottom",
                x: LAYOUT.slotXs[i],
                y: LAYOUT.bottomSlotY,
                parkAngle: -Math.PI / 2,
                state: "free",
                carId: null,
                pendingExit: false
            });
        }
        return result;
    }

    function nextCarColors() {
        const palette = CAR_PALETTE[colorIndex % CAR_PALETTE.length];
        colorIndex++;
        return palette;
    }

    function createCar(x, y, angle, state, waypoints) {
        const colors = nextCarColors();
        return {
            id: nextCarId++,
            x: x,
            y: y,
            angle: angle,
            state: state,
            bodyColor: colors.body,
            roofColor: colors.roof,
            braking: false,
            reversing: false,
            waypoints: waypoints || []
        };
    }

    function resetSimulation() {
        slots = createInitialSlots();
        cars = [];
        actionQueue = [];
        activeCarId = null;
        nextCarId = 1;
        colorIndex = 0;
        gates.entry = createGate(0, Math.PI / 2);
        gates.exit = createGate(0, -Math.PI / 2);
        autoSimEnabled = false;
        autoSimTimer = 0;

        for (let i = 0; i < INITIAL_OCCUPIED_IDS.length; i++) {
            const slot = getSlotById(INITIAL_OCCUPIED_IDS[i]);
            const car = createCar(slot.x, slot.y, slot.parkAngle, "parked", []);
            cars.push(car);
            slot.state = "occupied";
            slot.carId = car.id;
        }

        statusMessage = "Ready";
        uiDirty = true;
    }

    function getSlotById(slotId) {
        for (let i = 0; i < slots.length; i++) {
            if (slots[i].id === slotId) {
                return slots[i];
            }
        }
        return null;
    }

    function getCarById(carId) {
        for (let i = 0; i < cars.length; i++) {
            if (cars[i].id === carId) {
                return cars[i];
            }
        }
        return null;
    }

    /**
     * Generates the entry waypoint sequence from street spawn to the target parking bay.
     * @param {Object} slot Target bay descriptor with coordinates (px) and parkAngle (rad).
     * @returns {Array<Object>}
     */
    function buildEntryPath(slot) {
        return [
            { type: "move", x: LAYOUT.entryX, y: LAYOUT.mainStreetY, reverse: false },
            { type: "rotate", angle: Math.PI / 2 },
            { type: "move", x: LAYOUT.entryX, y: LAYOUT.entryStopY, reverse: false },
            { type: "waitGate", gate: "entry" },
            {
                type: "move",
                x: LAYOUT.entryX,
                y: LAYOUT.aisleY,
                reverse: false,
                triggerCloseGate: "entry",
                triggerY: LAYOUT.entryClearY,
                triggered: false
            },
            { type: "rotate", angle: 0 },
            { type: "move", x: slot.x, y: LAYOUT.aisleY, reverse: false },
            { type: "rotate", angle: slot.parkAngle },
            { type: "move", x: slot.x, y: slot.y, reverse: false },
            { type: "park", slotId: slot.id }
        ];
    }

    /**
     * Generates the exit waypoint sequence from a parking bay out onto the main street.
     * @param {Object} slot Source bay descriptor with coordinates (px).
     * @returns {Array<Object>}
     */
    function buildExitPath(slot) {
        return [
            { type: "move", x: slot.x, y: LAYOUT.aisleY, reverse: true },
            { type: "rotate", angle: 0 },
            { type: "move", x: LAYOUT.exitX, y: LAYOUT.aisleY, reverse: false },
            { type: "rotate", angle: -Math.PI / 2 },
            { type: "move", x: LAYOUT.exitX, y: LAYOUT.exitStopY, reverse: false },
            { type: "waitGate", gate: "exit" },
            {
                type: "move",
                x: LAYOUT.exitX,
                y: LAYOUT.mainStreetY,
                reverse: false,
                triggerCloseGate: "exit",
                triggerY: LAYOUT.exitClearY,
                triggered: false
            },
            { type: "rotate", angle: 0 },
            { type: "move", x: LAYOUT.despawnX, y: LAYOUT.mainStreetY, reverse: false },
            { type: "leave", slotId: slot.id }
        ];
    }

    function enqueueEnter(preferredSlotId) {
        let targetSlot = null;
        if (preferredSlotId) {
            const candidate = getSlotById(preferredSlotId);
            if (candidate && candidate.state === "free") {
                targetSlot = candidate;
            }
        } else {
            for (let i = 0; i < slots.length; i++) {
                if (slots[i].state === "free") {
                    targetSlot = slots[i];
                    break;
                }
            }
        }

        if (!targetSlot) {
            statusMessage = "Garage full";
            uiDirty = true;
            return false;
        }

        targetSlot.state = "reserved";
        actionQueue.push({ type: "enter", slotId: targetSlot.id });
        if (activeCarId !== null) {
            statusMessage = "Queued entry for " + targetSlot.id;
        }
        processQueue();
        uiDirty = true;
        return true;
    }

    function enqueueExit(preferredSlotId) {
        let targetSlot = null;
        if (preferredSlotId) {
            const candidate = getSlotById(preferredSlotId);
            if (candidate && candidate.state === "occupied" && !candidate.pendingExit) {
                targetSlot = candidate;
            }
        } else {
            for (let i = 0; i < slots.length; i++) {
                if (slots[i].state === "occupied" && !slots[i].pendingExit) {
                    targetSlot = slots[i];
                    break;
                }
            }
        }

        if (!targetSlot) {
            statusMessage = "No available occupied car to exit";
            uiDirty = true;
            return false;
        }

        targetSlot.pendingExit = true;
        actionQueue.push({ type: "exit", slotId: targetSlot.id });
        if (activeCarId !== null) {
            statusMessage = "Queued exit from " + targetSlot.id;
        }
        processQueue();
        uiDirty = true;
        return true;
    }

    function processQueue() {
        // One vehicle transits the central aisle at a time to prevent intersecting paths.
        if (activeCarId !== null) {
            return;
        }
        if (actionQueue.length === 0) {
            statusMessage = "Ready";
            uiDirty = true;
            return;
        }

        const nextAction = actionQueue.shift();
        const slot = getSlotById(nextAction.slotId);
        if (!slot) {
            processQueue();
            return;
        }

        if (nextAction.type === "enter") {
            const car = createCar(
                LAYOUT.spawnX,
                LAYOUT.mainStreetY,
                0,
                "entering",
                buildEntryPath(slot)
            );
            cars.push(car);
            slot.state = "reserved";
            slot.carId = car.id;
            activeCarId = car.id;
            statusMessage = "Car entering " + slot.id;
        } else if (nextAction.type === "exit") {
            const car = getCarById(slot.carId);
            if (!car) {
                slot.state = "free";
                slot.carId = null;
                slot.pendingExit = false;
                processQueue();
                return;
            }
            car.state = "exiting";
            car.waypoints = buildExitPath(slot);
            slot.state = "reserved";
            slot.pendingExit = false;
            activeCarId = car.id;
            statusMessage = "Car exiting " + slot.id;
        }

        uiDirty = true;
    }

    /**
     * Computes the signed shortest angular displacement from fromRad to toRad in [-PI, PI].
     * @param {number} fromRad Starting angle in radians.
     * @param {number} toRad Target angle in radians.
     * @returns {number}
     */
    function shortestAngleDiff(fromRad, toRad) {
        let diff = toRad - fromRad;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        return diff;
    }

    function isGateOpen(gate) {
        return Math.abs(gate.angle - gate.openAngle) < GATE_ANGLE_EPSILON;
    }

    function isGateClosed(gate) {
        return Math.abs(gate.angle) < GATE_ANGLE_EPSILON;
    }

    function getGateSignalState(gate) {
        if (isGateClosed(gate) && Math.abs(gate.targetAngle) < GATE_ANGLE_EPSILON) {
            return "red";
        }
        if (isGateOpen(gate) && Math.abs(gate.targetAngle - gate.openAngle) < GATE_ANGLE_EPSILON) {
            return "green";
        }
        return "amber";
    }

    function isCarInGateZone(gateName) {
        const laneX = gateName === "entry" ? LAYOUT.entryX : LAYOUT.exitX;
        for (let i = 0; i < cars.length; i++) {
            const c = cars[i];
            if (
                Math.abs(c.x - laneX) < LAYOUT.gateClearanceHalfW &&
                c.y > LAYOUT.gateClearanceMinY &&
                c.y < LAYOUT.gateClearanceMaxY
            ) {
                return true;
            }
        }
        return false;
    }

    function setManualGate(gateName, shouldOpen) {
        const gate = gates[gateName];
        const label = gateName === "entry" ? "Entry" : "Exit";

        if (shouldOpen) {
            gate.manualHold = true;
            gate.targetAngle = gate.openAngle;
            statusMessage = label + " gate opened (manual hold)";
        } else {
            gate.manualHold = false;
            if (isCarInGateZone(gateName)) {
                statusMessage = label + " gate will close when lane clears";
            } else {
                gate.targetAngle = 0;
                statusMessage = label + " gate closed";
            }
        }
        uiDirty = true;
    }

    function updateGate(gate, dt) {
        const diff = gate.targetAngle - gate.angle;
        const maxStep = SPEEDS.gate * dt;
        if (Math.abs(diff) <= maxStep) {
            gate.angle = gate.targetAngle;
        } else {
            gate.angle += Math.sign(diff) * maxStep;
        }
    }

    /**
     * Advances a transiting vehicle along its active waypoint primitive.
     * @param {Object} car Active vehicle state object.
     * @param {number} dt Scaled frame delta time in seconds.
     */
    function updateCar(car, dt) {
        if (car.waypoints.length === 0) {
            activeCarId = null;
            processQueue();
            return;
        }

        car.braking = false;
        car.reversing = false;

        const step = car.waypoints[0];

        if (step.type === "move") {
            if (step.reverse) {
                car.reversing = true;
            }
            const dx = step.x - car.x;
            const dy = step.y - car.y;
            const dist = Math.hypot(dx, dy);
            const speed = step.reverse ? SPEEDS.reverse : SPEEDS.drive;
            const maxStep = speed * dt;

            if (dist <= maxStep) {
                car.x = step.x;
                car.y = step.y;
                car.waypoints.shift();
            } else {
                car.x += (dx / dist) * maxStep;
                car.y += (dy / dist) * maxStep;
            }

            if (step.triggerCloseGate && !step.triggered) {
                const cleared = step.triggerCloseGate === "entry"
                    ? car.y >= step.triggerY
                    : car.y <= step.triggerY;
                if (cleared) {
                    step.triggered = true;
                    const gate = gates[step.triggerCloseGate];
                    if (!gate.manualHold) {
                        gate.targetAngle = 0;
                    }
                }
            }
        } else if (step.type === "rotate") {
            const diff = shortestAngleDiff(car.angle, step.angle);
            const maxTurn = SPEEDS.turn * dt;
            if (Math.abs(diff) <= maxTurn) {
                car.angle = step.angle;
                car.waypoints.shift();
            } else {
                car.angle += Math.sign(diff) * maxTurn;
            }
        } else if (step.type === "waitGate") {
            const gate = gates[step.gate];
            if (isGateOpen(gate)) {
                car.waypoints.shift();
            } else {
                car.braking = true;
                gate.targetAngle = gate.openAngle;
            }
        } else if (step.type === "park") {
            const slot = getSlotById(step.slotId);
            car.x = slot.x;
            car.y = slot.y;
            car.angle = slot.parkAngle;
            car.state = "parked";
            car.braking = false;
            car.reversing = false;
            car.waypoints.shift();
            slot.state = "occupied";
            slot.carId = car.id;
            activeCarId = null;
            processQueue();
            uiDirty = true;
        } else if (step.type === "leave") {
            const slot = getSlotById(step.slotId);
            cars = cars.filter(function (c) {
                return c.id !== car.id;
            });
            slot.state = "free";
            slot.carId = null;
            slot.pendingExit = false;
            activeCarId = null;
            processQueue();
            uiDirty = true;
        }
    }

    function updateAutoSim(dt) {
        if (!autoSimEnabled) {
            return;
        }
        if (activeCarId !== null || actionQueue.length > 0) {
            autoSimTimer = 0;
            return;
        }

        autoSimTimer += dt;
        if (autoSimTimer < SPEEDS.autoSimInterval) {
            return;
        }
        autoSimTimer = 0;

        const freeSlots = slots.filter(function (s) { return s.state === "free"; });
        const occupiedSlots = slots.filter(function (s) { return s.state === "occupied" && !s.pendingExit; });

        if (freeSlots.length === 0 && occupiedSlots.length === 0) {
            return;
        }

        let chooseEnter = false;
        if (occupiedSlots.length === 0) {
            chooseEnter = true;
        } else if (freeSlots.length === 0) {
            chooseEnter = false;
        } else {
            const enterProbability = occupiedSlots.length < 4 ? 0.65 : 0.35;
            chooseEnter = Math.random() < enterProbability;
        }

        if (chooseEnter) {
            const pick = freeSlots[Math.floor(Math.random() * freeSlots.length)];
            enqueueEnter(pick.id);
        } else {
            const pick = occupiedSlots[Math.floor(Math.random() * occupiedSlots.length)];
            enqueueExit(pick.id);
        }
    }

    let lastTimestamp = null;
    function tick(timestamp) {
        if (lastTimestamp === null) {
            lastTimestamp = timestamp;
        }
        const rawDt = Math.max(0, (timestamp - lastTimestamp) / 1000);
        lastTimestamp = timestamp;
        // Clamp dt to 0.05s to prevent large motion jumps after tab switches or frame stalls.
        const dt = Math.min(rawDt, 0.05) * speedMultiplier;

        updateGate(gates.entry, dt);
        updateGate(gates.exit, dt);

        if (activeCarId !== null) {
            const activeCar = getCarById(activeCarId);
            if (activeCar) {
                updateCar(activeCar, dt);
            } else {
                activeCarId = null;
                processQueue();
            }
        }

        updateAutoSim(dt);
        render();

        if (uiDirty) {
            updateUI();
            uiDirty = false;
        }

        requestAnimationFrame(tick);
    }

    const WORLD_FRAME = Mat3.identity();

    function drawWithMatrix(modelMatrix, color) {
        const finalMatrix = Mat3.multiply(projectionMatrix, modelMatrix);
        gl.uniformMatrix3fv(uMatrixLoc, false, finalMatrix);
        gl.uniform4fv(uColorLoc, color);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    function drawRect(parentMatrix, tx, ty, angleRad, sx, sy, color) {
        const local = Mat3.composeTRS(tx, ty, angleRad, sx, sy);
        drawWithMatrix(Mat3.multiply(parentMatrix, local), color);
    }

    function drawArrow(x, y, angleRad, color) {
        const frame = Mat3.composeJoint(x, y, angleRad);
        drawRect(frame, -4, 0, 0, 18, 3.5, color);
        const tipFrame = Mat3.multiply(frame, Mat3.translation(6, 0));
        drawRect(tipFrame, -4.5, 3.4, -0.62, 11, 3.2, color);
        drawRect(tipFrame, -4.5, -3.4, 0.62, 11, 3.2, color);
    }

    function drawDashedHorizontalLine(startX, endX, y, dashLen, gapLen, thickness, color) {
        const step = dashLen + gapLen;
        for (let x = startX; x + dashLen <= endX; x += step) {
            drawRect(WORLD_FRAME, x + dashLen * 0.5, y, 0, dashLen, thickness, color);
        }
    }

    function drawEnvironment() {
        const halfCanvasW = CANVAS_WIDTH * 0.5;

        drawRect(WORLD_FRAME, halfCanvasW, LAYOUT.curbHeight * 0.5, 0, CANVAS_WIDTH, LAYOUT.curbHeight, COLORS.sidewalk);
        drawRect(WORLD_FRAME, halfCanvasW, LAYOUT.roadCenterY, 0, CANVAS_WIDTH, LAYOUT.roadHeight, COLORS.asphalt);

        drawDashedHorizontalLine(12, CANVAS_WIDTH - 12, LAYOUT.roadCenterY, 26, 18, 3, COLORS.yellowLine);
        drawRect(WORLD_FRAME, halfCanvasW, LAYOUT.roadTop, 0, CANVAS_WIDTH, 2, COLORS.whiteLine);

        drawArrow(72, LAYOUT.mainStreetY, 0, COLORS.arrowPaint);
        drawArrow(440, LAYOUT.mainStreetY, 0, COLORS.arrowPaint);
        drawArrow(820, LAYOUT.mainStreetY, 0, COLORS.arrowPaint);
        drawArrow(640, LAYOUT.mainStreetWestY, Math.PI, COLORS.arrowPaint);
        drawArrow(260, LAYOUT.mainStreetWestY, Math.PI, COLORS.arrowPaint);

        drawRect(WORLD_FRAME, halfCanvasW, LAYOUT.sidewalkY, 0, CANVAS_WIDTH, LAYOUT.sidewalkHeight, COLORS.sidewalk);
        for (let sx = 40; sx < CANVAS_WIDTH; sx += 64) {
            drawRect(WORLD_FRAME, sx, LAYOUT.sidewalkY, 0, 1.5, LAYOUT.sidewalkHeight, COLORS.sidewalkSeam);
        }

        drawRect(WORLD_FRAME, LAYOUT.entryX, LAYOUT.sidewalkY, 0, LAYOUT.laneWidth, 38, COLORS.asphalt);
        drawRect(WORLD_FRAME, LAYOUT.exitX, LAYOUT.sidewalkY, 0, LAYOUT.laneWidth, 38, COLORS.asphalt);

        drawRect(
            WORLD_FRAME,
            LAYOUT.garageCenterX,
            LAYOUT.garageCenterY,
            0,
            LAYOUT.garageFloorW,
            LAYOUT.garageFloorH,
            COLORS.garageFloor
        );

        drawRect(WORLD_FRAME, LAYOUT.entryX, 252, 0, LAYOUT.laneWidth, 218, COLORS.aisleFloor);
        drawRect(WORLD_FRAME, LAYOUT.exitX, 252, 0, LAYOUT.laneWidth, 218, COLORS.aisleFloor);
        drawRect(WORLD_FRAME, LAYOUT.garageCenterX, LAYOUT.aisleY, 0, 740, LAYOUT.aisleHeight, COLORS.aisleFloor);

        drawDashedHorizontalLine(180, 700, LAYOUT.aisleY, 18, 14, 2, COLORS.subtleLine);

        drawArrow(LAYOUT.entryX, LAYOUT.sidewalkY, Math.PI / 2, COLORS.arrowPaint);
        drawArrow(LAYOUT.entryX, 232, Math.PI / 2, COLORS.arrowPaint);
        drawArrow(235, LAYOUT.aisleY, 0, COLORS.arrowPaint);
        drawArrow(LAYOUT.garageCenterX, LAYOUT.aisleY, 0, COLORS.arrowPaint);
        drawArrow(645, LAYOUT.aisleY, 0, COLORS.arrowPaint);
        drawArrow(LAYOUT.exitX, 252, -Math.PI / 2, COLORS.arrowPaint);
        drawArrow(LAYOUT.exitX, LAYOUT.sidewalkY, -Math.PI / 2, COLORS.arrowPaint);

        drawRect(WORLD_FRAME, LAYOUT.entryX, 139, 0, 72, 3, COLORS.whiteLine);
        drawRect(WORLD_FRAME, LAYOUT.exitX, 161, 0, 72, 3, COLORS.whiteLine);

        drawCornerIsland(LAYOUT.entryX, 434, 182, 114);
        drawCornerIsland(LAYOUT.exitX, 434, 182, 114);
        drawCornerIsland(224, 218, 52, 102);
        drawCornerIsland(656, 218, 52, 102);
    }

    function drawCornerIsland(x, y, w, h) {
        drawRect(WORLD_FRAME, x, y, 0, w, h, COLORS.curbBorder);
        drawRect(WORLD_FRAME, x, y, 0, w - 4, h - 4, COLORS.curbIsland);
    }

    function drawParkingBays() {
        const halfW = LAYOUT.bayWidth * 0.5;
        for (let i = 0; i < slots.length; i++) {
            const slot = slots[i];
            const isTop = slot.row === "top";
            const minY = isTop ? LAYOUT.topBayMinY : LAYOUT.bottomBayMinY;
            const maxY = isTop ? LAYOUT.topBayMaxY : LAYOUT.bottomBayMaxY;
            const centerY = (minY + maxY) * 0.5;
            const bayHeight = maxY - minY;
            const thresholdY = isTop ? minY : maxY;
            const wheelStopY = isTop ? LAYOUT.wheelStopTopY : LAYOUT.wheelStopBottomY;
            const ledY = isTop ? LAYOUT.ledTopY : LAYOUT.ledBottomY;

            drawRect(WORLD_FRAME, slot.x - halfW, centerY, 0, 3, bayHeight, COLORS.whiteLine);
            drawRect(WORLD_FRAME, slot.x + halfW, centerY, 0, 3, bayHeight, COLORS.whiteLine);

            drawRect(WORLD_FRAME, slot.x, thresholdY, 0, 74, 2, COLORS.subtleLine);
            drawRect(WORLD_FRAME, slot.x, wheelStopY, 0, 44, 5, COLORS.wheelStop);

            let ledColor = COLORS.ledGreen;
            if (slot.state === "occupied") {
                ledColor = COLORS.ledRed;
            } else if (slot.state === "reserved") {
                ledColor = COLORS.ledAmber;
            }
            drawRect(WORLD_FRAME, slot.x, ledY, 0, 16, 9, COLORS.ledBezel);
            drawRect(WORLD_FRAME, slot.x, ledY, 0, 12, 5, ledColor);
        }
    }

    function drawWallsAndGuardBooth() {
        drawWallSegment(LAYOUT.wallLeftX, LAYOUT.garageCenterY, LAYOUT.wallThickness, LAYOUT.wallVerticalHeight);
        drawWallSegment(LAYOUT.wallRightX, LAYOUT.garageCenterY, LAYOUT.wallThickness, LAYOUT.wallVerticalHeight);
        drawWallSegment(LAYOUT.garageCenterX, LAYOUT.wallCenterTopY, LAYOUT.wallTopWidth, LAYOUT.wallThickness);

        drawWallSegment(67, LAYOUT.wallCenterBottomY, LAYOUT.wallSideBottomWidth, LAYOUT.wallThickness);
        drawWallSegment(
            LAYOUT.garageCenterX,
            LAYOUT.wallCenterBottomY,
            LAYOUT.wallCenterBottomWidth,
            LAYOUT.wallThickness
        );
        drawWallSegment(813, LAYOUT.wallCenterBottomY, LAYOUT.wallSideBottomWidth, LAYOUT.wallThickness);

        drawRect(WORLD_FRAME, LAYOUT.boothX + 3, LAYOUT.boothY - 3, 0, 42, 52, COLORS.boothShadow);
        drawRect(WORLD_FRAME, LAYOUT.boothX, LAYOUT.boothY, 0, 38, 48, COLORS.boothBody);
        drawRect(WORLD_FRAME, LAYOUT.boothX, LAYOUT.boothY, 0, 30, 40, COLORS.boothRoof);
        drawRect(WORLD_FRAME, LAYOUT.boothX + 17, LAYOUT.boothY, 0, 6, 26, COLORS.boothWindow);
    }

    function drawWallSegment(x, y, w, h) {
        drawRect(WORLD_FRAME, x, y, 0, w, h, COLORS.wallOuter);
        drawRect(WORLD_FRAME, x, y, 0, Math.max(2, w - 6), Math.max(2, h - 6), COLORS.wallInnerTrim);
    }

    function drawBarrierGate(pivotX, pivotY, angleRad, mirrorX) {
        drawRect(WORLD_FRAME, pivotX, pivotY, 0, 14, 14, COLORS.gatePost);

        // Fixed-point rotation: hinge sits at pivotFrame (0, 0) while arm segments extend along +x.
        // Exit gate mirrors +x into -x via reflectionX so clockwise rotation (-PI/2) raises the arm.
        const pivotFrame = Mat3.composeJoint(pivotX, pivotY, angleRad);
        const armBase = mirrorX ? Mat3.multiply(pivotFrame, Mat3.reflectionX()) : pivotFrame;

        const segmentCount = 5;
        const segLen = LAYOUT.gateArmLength / segmentCount;
        for (let i = 0; i < segmentCount; i++) {
            const segColor = i % 2 === 0 ? COLORS.gateRed : COLORS.gateWhite;
            const localX = i * segLen + segLen * 0.5;
            const segModel = Mat3.multiply(
                armBase,
                Mat3.composeTRS(localX, 0, 0, segLen, LAYOUT.gateArmThickness)
            );
            drawWithMatrix(segModel, segColor);
        }

        drawRect(pivotFrame, 0, 0, 0, 8, 8, COLORS.gateCap);
    }

    function drawSignalLight(x, y, gate) {
        const state = getGateSignalState(gate);
        drawRect(WORLD_FRAME, x, y, 0, 16, 36, COLORS.signalFrame);
        drawRect(WORLD_FRAME, x, y, 0, 13, 33, COLORS.signalBox);

        drawRect(WORLD_FRAME, x, y + 9, 0, 7, 7, state === "red" ? COLORS.ledRed : COLORS.ledDimRed);
        drawRect(WORLD_FRAME, x, y, 0, 7, 7, state === "amber" ? COLORS.ledAmber : COLORS.ledDimAmber);
        drawRect(WORLD_FRAME, x, y - 9, 0, 7, 7, state === "green" ? COLORS.ledGreen : COLORS.ledDimGreen);
    }

    // Draws a left/right symmetric car part pair by reflecting local Y across the vehicle centerline.
    function drawMirroredPart(parentFrame, tx, ty, sx, sy, color) {
        drawRect(parentFrame, tx, ty, 0, sx, sy, color);
        const reflected = Mat3.multiply(parentFrame, Mat3.reflectionY());
        drawRect(reflected, tx, ty, 0, sx, sy, color);
    }

    function drawCar(car) {
        const carFrame = Mat3.composeJoint(car.x, car.y, car.angle);

        drawRect(carFrame, -1.5, -2.5, 0, 70, 38, COLORS.carShadow);

        drawMirroredPart(carFrame, 18, 16.5, 13, 4.5, COLORS.tire);
        drawMirroredPart(carFrame, -18, 16.5, 13, 4.5, COLORS.tire);
        drawMirroredPart(carFrame, 8, 18.2, 5, 3.8, COLORS.bumper);

        drawRect(carFrame, 0, 0, 0, 66, 32, car.bodyColor);
        drawRect(carFrame, 32, 0, 0, 2.5, 28, COLORS.bumper);
        drawRect(carFrame, -32, 0, 0, 2.5, 28, COLORS.bumper);

        drawRect(carFrame, -3, 0, 0, 26, 25, COLORS.glass);
        drawRect(carFrame, 10, 0, 0, 11, 24, COLORS.glass);
        drawRect(carFrame, -17, 0, 0, 8, 22, COLORS.glass);
        drawRect(carFrame, -3.5, 0, 0, 21, 20, car.roofColor);

        drawMirroredPart(carFrame, 31.2, 10.5, 3, 6, COLORS.headlight);

        const tailColor = car.braking ? COLORS.brakeLight : COLORS.taillightDim;
        drawMirroredPart(carFrame, -31.2, 10.5, 3, 6, tailColor);
        if (car.braking) {
            drawMirroredPart(carFrame, -34.0, 10.5, 6, 9, COLORS.brakeGlow);
        }

        const revColor = car.reversing ? COLORS.reverseLight : COLORS.reverseLightOff;
        drawMirroredPart(carFrame, -31.2, 4.2, 2.6, 4, revColor);
        if (car.reversing) {
            drawMirroredPart(carFrame, -34.2, 4.2, 6.5, 7.5, COLORS.reverseGlow);
        }
    }

    function render() {
        gl.clear(gl.COLOR_BUFFER_BIT);

        drawEnvironment();
        drawParkingBays();
        drawWallsAndGuardBooth();

        for (let i = 0; i < cars.length; i++) {
            if (cars[i].id !== activeCarId) {
                drawCar(cars[i]);
            }
        }
        if (activeCarId !== null) {
            const active = getCarById(activeCarId);
            if (active) {
                drawCar(active);
            }
        }

        drawBarrierGate(LAYOUT.entryGatePivotX, LAYOUT.entryGatePivotY, gates.entry.angle, false);
        drawBarrierGate(LAYOUT.exitGatePivotX, LAYOUT.exitGatePivotY, gates.exit.angle, true);

        drawSignalLight(LAYOUT.entrySignalPos.x, LAYOUT.entrySignalPos.y, gates.entry);
        drawSignalLight(LAYOUT.exitSignalPos.x, LAYOUT.exitSignalPos.y, gates.exit);
    }

    const statTotalEl = document.getElementById("stat-total");
    const statOccupiedEl = document.getElementById("stat-occupied");
    const statFreeEl = document.getElementById("stat-free");
    const statQueueEl = document.getElementById("stat-queue");
    const statusMessageEl = document.getElementById("status-message");
    const slotsGridEl = document.getElementById("slots-grid");
    const overlayEl = document.getElementById("canvas-overlay");

    const btnEnter = document.getElementById("btn-enter");
    const btnExit = document.getElementById("btn-exit");
    const btnAutoSim = document.getElementById("btn-auto-sim");
    const btnReset = document.getElementById("btn-reset");
    const btnOpenEntry = document.getElementById("btn-open-entry");
    const btnCloseEntry = document.getElementById("btn-close-entry");
    const btnOpenExit = document.getElementById("btn-open-exit");
    const btnCloseExit = document.getElementById("btn-close-exit");
    const btnSpeed1x = document.getElementById("btn-speed-1x");
    const btnSpeed2x = document.getElementById("btn-speed-2x");

    function buildCanvasLabels() {
        overlayEl.innerHTML = "";

        function addLabel(text, x, y, className) {
            const el = document.createElement("span");
            el.className = "canvas-label" + (className ? " " + className : "");
            el.textContent = text;
            el.style.left = ((x / CANVAS_WIDTH) * 100).toFixed(3) + "%";
            el.style.top = (((CANVAS_HEIGHT - y) / CANVAS_HEIGHT) * 100).toFixed(3) + "%";
            overlayEl.appendChild(el);
        }

        for (let i = 0; i < slots.length; i++) {
            const s = slots[i];
            const labelY = s.row === "top" ? 490 : 266;
            addLabel(s.id, s.x, labelY, "");
        }

        addLabel("ENTRY", LAYOUT.entryX, 178, "lane-label");
        addLabel("EXIT", LAYOUT.exitX, 178, "lane-label");
        addLabel("GUARD", LAYOUT.boothX, 226, "booth-label");
    }

    function buildSlotButtons() {
        slotsGridEl.innerHTML = "";
        for (let i = 0; i < slots.length; i++) {
            const slot = slots[i];
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "slot-btn state-" + slot.state;
            btn.dataset.slotId = slot.id;

            const idSpan = document.createElement("span");
            idSpan.className = "slot-id";
            idSpan.textContent = slot.id;

            const stateSpan = document.createElement("span");
            stateSpan.className = "slot-state";
            stateSpan.textContent = slot.state;

            btn.appendChild(idSpan);
            btn.appendChild(stateSpan);

            btn.addEventListener("click", function () {
                const target = getSlotById(slot.id);
                if (!target) return;
                if (target.state === "free") {
                    enqueueEnter(target.id);
                } else if (target.state === "occupied" && !target.pendingExit) {
                    enqueueExit(target.id);
                }
            });

            slotsGridEl.appendChild(btn);
        }
    }

    function updateUI() {
        let occupiedCount = 0;
        let reservedCount = 0;
        let freeCount = 0;

        for (let i = 0; i < slots.length; i++) {
            if (slots[i].state === "occupied") {
                occupiedCount++;
            } else if (slots[i].state === "reserved") {
                reservedCount++;
            } else {
                freeCount++;
            }
        }

        statTotalEl.textContent = String(slots.length);
        statOccupiedEl.textContent = reservedCount > 0
            ? occupiedCount + " (+" + reservedCount + " reserved)"
            : String(occupiedCount);
        statFreeEl.textContent = String(freeCount);
        statQueueEl.textContent = String(actionQueue.length);
        statusMessageEl.textContent = statusMessage;

        const slotButtons = slotsGridEl.querySelectorAll(".slot-btn");
        for (let i = 0; i < slotButtons.length; i++) {
            const btn = slotButtons[i];
            const slot = getSlotById(btn.dataset.slotId);
            if (!slot) continue;
            btn.className = "slot-btn state-" + slot.state;
            btn.querySelector(".slot-state").textContent = slot.state;
            btn.disabled = slot.state === "reserved" || slot.pendingExit;
        }

        btnAutoSim.textContent = autoSimEnabled ? "Stop Sim" : "Auto Sim";
        btnAutoSim.classList.toggle("active", autoSimEnabled);

        btnOpenEntry.classList.toggle("active", gates.entry.manualHold);
        btnOpenExit.classList.toggle("active", gates.exit.manualHold);

        btnSpeed1x.classList.toggle("active", speedMultiplier === 1);
        btnSpeed2x.classList.toggle("active", speedMultiplier === 2);
    }

    btnEnter.addEventListener("click", function () {
        enqueueEnter(null);
    });

    btnExit.addEventListener("click", function () {
        enqueueExit(null);
    });

    btnAutoSim.addEventListener("click", function () {
        autoSimEnabled = !autoSimEnabled;
        autoSimTimer = SPEEDS.autoSimInterval * 0.6;
        statusMessage = autoSimEnabled ? "Auto simulation running" : "Auto simulation stopped";
        uiDirty = true;
    });

    btnReset.addEventListener("click", function () {
        resetSimulation();
        updateUI();
    });

    btnOpenEntry.addEventListener("click", function () {
        setManualGate("entry", true);
    });

    btnCloseEntry.addEventListener("click", function () {
        setManualGate("entry", false);
    });

    btnOpenExit.addEventListener("click", function () {
        setManualGate("exit", true);
    });

    btnCloseExit.addEventListener("click", function () {
        setManualGate("exit", false);
    });

    btnSpeed1x.addEventListener("click", function () {
        speedMultiplier = 1;
        uiDirty = true;
    });

    btnSpeed2x.addEventListener("click", function () {
        speedMultiplier = 2;
        uiDirty = true;
    });

    resetSimulation();
    buildCanvasLabels();
    buildSlotButtons();
    updateUI();
    requestAnimationFrame(tick);
})();

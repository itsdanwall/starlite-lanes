/*
 * sim.js — one bowling lane as a running physical system.
 *
 * Owns the rigid-body world (lane, gutters, pin deck, kickbacks, pit), the
 * ten pins, the ball in play and the oil on the lane, and steps them all at
 * a fixed rate. Everything a ball does on its way down the lane comes from
 * that stepping: friction is looked up under the ball each step from the oil
 * that is actually there (oil.js), the core is the ball's real inertia tensor
 * (balls.js), and pinfall is plain collision (rigid.js). No trajectory, hook
 * or pin result is scripted.
 *
 * Interface
 *   const sim = BowlingSim.create({ pattern, transition, seed });
 *                                 seed: racks are set the way a pinsetter sets them, each pin a little off its
 *                                 spot and of its own legal weight; the scatter comes from a generator seeded
 *                                 here (default 1), so a run is repeatable
 *   sim.oilLane(patternId)        strip and re-oil the lane
 *   sim.setTransition(k)          how fast balls move the oil: 0 never, 1 one bowler, 4 a league night
 *   sim.setBall(ball)             ball from Balls.build(); applies to the next launch
 *   sim.rack(spotted?, exact?)    set fresh pins and clear any ball. spotted: boolean[10] by pin number - 1,
 *                                 to set only those pins (a spare to practise); all ten if omitted.
 *                                 exact: every pin dead on its spot at regulation weight (no scatter)
 *   sim.launch({ x,y,z, vx,vy,vz, wx,wy,wz, q?, preservePose? })
 *                                 put the ball (geometric centre) in motion; begins a shot. q [x,y,z,w]:
 *                                 how the ball was turned in the hand, which it stays as near as its
 *                                 spin allows (see Balls.orientation); omitted, it starts unturned. preservePose retains the supplied unit quaternion exactly.
 *   sim.step(seconds)             advance simulated time (internally fixed 1/720 s steps)
 *   sim.onStep(sim, stepCount)    optional observer after each fixed step
 *   sim.phase                     "idle" | "rolling" | "pinfall" | "settled"
 *                                 rolling: ball on its way; pinfall: ball has reached the pins;
 *                                 settled: ball gone and the pins on the deck at rest, at least 2 s after the
 *                                 ball reached them (or 4 s, when the machine's patience runs out); pins
 *                                 rolling about in the pit or the gutters do not hold the sweep up
 *   sim.standing()                -> boolean[10], by regulation pin number - 1
 *   sim.clearDeadwood()           remove fallen pins; stand the survivors up where they are
 *   sim.ball                      rigid body of the ball, or null when none is in play
 *   sim.ballCenter(out)           geometric centre of the ball -> out[0..2]
 *   sim.ballCenterVelocity(out)   velocity of that same point, in m/s
 *   sim.pins                      rigid bodies of the ten pins (enabled === false once removed)
 *   sim.pinBase(i, out)           world position of the centre of pin i's base
 *   sim.lane                      the Oil lane (for drawing the oil)
 *   sim.shot                      telemetry of the current/last shot, see newShot()
 *   sim.drainEvents()             -> [{ kind, speed, x, y, z }] collisions since the last call;
 *                                 kind: "ballpin" | "pinpin" | "pinfloor" | "pinwall" | "balllane" |
 *                                       "ballgutter" | "pit"
 *   BowlingSim.PIN                { comHeight, spheres, inertia } pin geometry, for drawing/tests
 */
const BowlingSim = (function () {
  "use strict";

  const node = typeof module !== "undefined" && module.exports;
  const Spec = node ? require("./lanespec.js") : LaneSpec;
  const RigidLib = node ? require("./rigid.js") : Rigid;
  const OilLib = node ? require("./oil.js") : Oil;
  const BallsLib = node ? require("./balls.js") : Balls;

  const DT = 1 / 720;
  const SAMPLE_EVERY = 6;                 // path sample every 6 steps = 120 Hz
  const PINFALL_PATIENCE = 4;             // s after the ball reaches the pins before the sweep comes anyway
  const PINFALL_MIN = 2;                  // s the machine always waits, as a real one does before the sweep: pins still rock and bounce back
  const ROLLING_PATIENCE = 30;            // s before a ball that never arrives is declared dead
  const STANDING_COS = Math.cos(20 * Math.PI / 180);
  const R = Spec.BALL_RADIUS;
  const AIR_DRAG = 0.5 * 1.2 * 0.47 * Math.PI * R * R;   // kg/m: half rho Cd A for a smooth sphere
  // A pinsetter sets each pin within the spot tolerance of its spot (normal scatter, this
  // standard deviation per axis, cut off at twice it), at any turn about its axis, and a set
  // of pins spans the legal weights. Pin action is chaotic enough that this is what makes two
  // identical deliveries leave different pins, as they do on a real lane.
  const SPOT_SCATTER = Spec.PIN_SPOT_TOLERANCE;

  // ---- pin geometry and mass properties, derived once from the profile ----

  function profileRadius(hIn) {
    const p = Spec.PIN_PROFILE_IN;
    for (let i = 1; i < p.length; i++) {
      if (hIn <= p[i][0]) {
        const t = (hIn - p[i - 1][0]) / (p[i][0] - p[i - 1][0]);
        return 0.5 * (p[i - 1][1] + t * (p[i][1] - p[i - 1][1]));
      }
    }
    return 0;
  }

  const PIN = (function () {
    // Solid of revolution, sliced thin. The shape gives the centre of gravity and, taken as
    // uniform density, the spin moment about the axis. A real pin is a maple core with voids
    // in a dense plastic coat, and uniform density puts its tumbling moment (13.05 in^2 times
    // the mass) below the legal range: that one is taken from the specification instead.
    const N = 1500, H = 15, dh = H / N;
    let vol = 0, moment = 0, spin = 0;
    for (let i = 0; i < N; i++) {
      const h = (i + 0.5) * dh, r = profileRadius(h);
      vol += r * r * dh; moment += r * r * dh * h; spin += 0.5 * r * r * r * r * dh;
    }
    const com = moment / vol, axial = spin / vol * Spec.PIN_MASS;
    const in2 = Spec.INCH * Spec.INCH;
    // Collision spheres along the axis, each as wide as the pin is there but never bulging more
    // than 0.06 in outside the profile above or below its centre. Twenty-three of them follow the
    // profile to within 0.05 in from 1 in up to the crown: the neck's waist and the swell of the
    // head are what a falling pin catches on, and eleven left 0.2 in hollows there that turned
    // head-on-neck blows by up to 8 degrees. None reaches below 0.05 in above the base, so that a
    // standing pin rests on its base rim alone; the base's edge is the rim (rigid.js).
    const heights = [0.9, 1.5, 2.2, 2.9, 3.7, 4.5, 5.25, 6.0, 6.7, 7.4, 8.05, 8.7, 9.3, 9.9, 10.45, 11.0,
      11.5, 12.0, 12.45, 12.9, 13.35, 13.8, 14.2];
    const spheres = heights.map(function (h) {
      let r = profileRadius(h);
      for (let k = 0; k < 60 && bulges(h, r); k++) r *= 0.98;
      r = Math.min(r, h - 0.05);                  // no sphere reaches below the base: the pin stands on its rim
      return { x: 0, y: (h - com) * Spec.INCH, z: 0, r: r * Spec.INCH };
    });
    function bulges(h, r) {
      for (let y = Math.max(0.05, h - r); y <= Math.min(15, h + r); y += 0.02) {
        if (Math.sqrt(Math.max(0, r * r - (y - h) * (y - h))) > profileRadius(y) + 0.06) return true;
      }
      return false;
    }
    return {
      comHeight: com * Spec.INCH,
      inertia: [Spec.PIN_MASS * Spec.PIN_RG2, axial * in2, Spec.PIN_MASS * Spec.PIN_RG2],
      spheres: spheres,
      profileRadius: function (heightM) { return profileRadius(heightM / Spec.INCH) * Spec.INCH; },
    };
  })();

  // What bodies do to one another where they touch: Coulomb friction `mu` and Newton restitution
  // `rest`. Ball-on-pin restitution is the one USBC publishes a test for (README); nobody has
  // published the others, so those that decide pin action were fitted together, to the USBC
  // Bowlscore carry tables (test/bowlscore.js) and to how pins travel in slow-motion footage.
  const PAIRS = {
    "*": { mu: 0.3, rest: 0.3 },
    "ball|lane": { mu: 0.2, rest: 0.12 },       // mu replaced by the oil model while on the lane
    "ball|gutter": { mu: 0.16, rest: 0.1 },
    // Restitution: USBC's pin test (a ball at 6 mph into one pin) reads this value here for a beam
    // at ball height, 0.83 for one 3 in up and 0.62 at 5 in; a legal pin reads 0.605-0.735, and
    // the beam height is not published. Friction: the front of a rolling ball moves downward, so
    // a struck pin is pressed into the deck as it is driven back.
    // Keep the test-speed value up to 2.7 m/s. The high-speed falloff is
    // an empirical fit to carry data, applied only to ball-on-pin impacts.
    "ball|pin": { mu: 0.15, rest: 0.70, fadeAbove: 2.7 },
    "ball|kickback": { mu: 0.2, rest: 0.3 },
    "ball|pit": { mu: 0.7, rest: 0.05 },
    // Plastic-coated maple on itself. The friction decides how much a pin that clips another
    // drags it along: more than this and hits high on the head pin carry far more often than
    // the USBC robot found. Pin-on-pin restitution remains constant across speeds.
    "pin|pin": { mu: 0.18, rest: 0.82 },
    // A pin meets the deck with two materials. The nylon ring it stands on is slick, so a struck
    // pin's base skids out and the pin turns over in the air, as struck pins are seen to. Its
    // plastic coat grips: a tumbling pin that comes down head first sticks there and vaults.
    "base|lane": { mu: 0.24, rest: 0.55 },
    // Fitted to recover high pins on faster shots. Only the coating uses
    // this contact pair. A standing pin still rests on the nylon rim.
    "pin|lane": { mu: 0.70, rest: 0.65 },
    "base|gutter": { mu: 0.3, rest: 0.3 },
    "pin|gutter": { mu: 0.3, rest: 0.3 },
    "pin|kickback": { mu: 0.45, rest: 0.70 },   // hard side boards: pins come back off them lively
    "base|pit": { mu: 0.6, rest: 0.1 },
    "pin|pit": { mu: 0.6, rest: 0.1 },
  };

  function buildWorld(onGutter) {
    const world = RigidLib.createWorld({ materials: ["ball", "pin", "base", "lane", "gutter", "kickback", "pit"], pairs: PAIRS });
    const hw = Spec.HALF_WIDTH, kx = Spec.KICKBACK_X, pitBack = Spec.DECK_END_Z - Spec.PIT_LENGTH;
    const lane = world.addBox({ min: [-hw, -0.5, Spec.DECK_END_Z], max: [hw, 0, 0], material: "lane" });
    world.addBox({ min: [-4, -0.5, 0], max: [4, 0, 8], material: "lane" });                       // approach
    for (const s of [-1, 1]) {
      const inner = s * hw, outer = s * kx, far = s * (kx + 0.4);
      const x0 = Math.min(inner, outer), x1 = Math.max(inner, outer);
      world.addBox({ min: [x0, -0.5, Spec.DECK_START_Z], max: [x1, -Spec.GUTTER_DEPTH, 0], material: "gutter", onTouch: onGutter });
      world.addBox({ min: [x0, -0.5, Spec.DECK_END_Z], max: [x1, -Spec.FLAT_GUTTER_DEPTH, Spec.DECK_START_Z], material: "gutter", onTouch: onGutter });
      const c0 = Math.min(outer, far), c1 = Math.max(outer, far);
      world.addBox({ min: [c0, -0.5, Spec.DECK_START_Z + 0.25], max: [c1, 0.02, 0], material: "gutter" });   // capping
      world.addBox({ min: [c0, -0.5, pitBack], max: [c1, 1.2, Spec.DECK_START_Z + 0.25], material: "kickback", onTouch: onGutter });
    }
    world.addBox({ min: [-kx, -0.6, pitBack], max: [kx, -Spec.PIT_DEPTH, Spec.DECK_END_Z], material: "pit" });
    world.addBox({ min: [-kx - 0.4, -0.6, pitBack - 0.5], max: [kx + 0.4, 1.2, pitBack], material: "pit" }); // cushion
    world.addBox({ min: [-kx - 0.4, 0.95, pitBack], max: [kx + 0.4, 1.2, Spec.DECK_START_Z + 0.25], material: "kickback" }); // machine
    return { world: world, lane: lane };
  }

  function newShot() {
    return {
      // Release, measured at launch:
      speed: 0,            // m/s
      revs: 0,             // rpm
      axisRotation: 0,     // degrees between the roll axis and pure forward roll; + hooks left
      axisTilt: 0,         // degrees the axis is tipped out of horizontal (0 = roller, 90 = spinner)
      launchAngle: 0,      // degrees off straight down-lane; + toward the right
      // Filled in as the ball travels (null until/unless it happens):
      laydown: null,       // { board, feet } first touch on the lane
      arrows: null,        // board crossed at the arrows (15 ft)
      breakpoint: null,    // { board, feet } where the ball stops moving outward and turns back
      entry: null,         // { board, angle (deg), speed (m/s) } arriving at the pins
      flare: 0,            // inches of track flare: spread of the axis across the ball's surface, release to pins
      gutter: false,
      firstPin: -1,        // index of the first pin the ball touched
      path: [],            // [{ x, z, slip (m/s), mu }] at 120 Hz while on the lane
      time: 0,             // s since launch
      pinsDown: 0,         // set when settled: pins knocked down by this ball
    };
  }

  function create(opts) {
    opts = opts || {};
    const built = buildWorld(onGutter), world = built.world;
    const pins = Spec.PIN_SPOTS.map(function () {
      return world.addBody({
        mass: Spec.PIN_MASS, inertia: PIN.inertia, spheres: PIN.spheres,
        rim: { y: -PIN.comHeight, r: Spec.PIN_BASE_RADIUS, material: "base" }, material: "pin", canSleep: true, rollDamp: 0.9,
      });
    });

    const sim = {
      phase: "idle", ball: null, pins: pins, lane: null, shot: newShot(),
      world: world,
    };
    let ballSpec = BallsLib.build(BallsLib.DEFAULT);
    let ballBody = null;                // reused between shots while the spec is unchanged
    let film = OilLib.createFilm();
    let transition = opts.transition === undefined ? 1 : opts.transition;
    let ballMu = 0.2, ballOnLane = false, wasOnLane = false;
    const lastTouch = [0, -1, 0];       // the ball's contact point at the previous step, ball frame
    let accumulator = 0, stepCount = 0, pinfallClock = 0, stillClock = 0, pitClock = 0, restClock = 0;
    let standingAtLaunch = 10;
    let events = [];
    let prevVx = 0;
    let releaseAxis = null;             // spin axis at release, ball frame (for track flare)
    const center = [0, 0, 0];

    built.lane.muFor = function (body) { return body === sim.ball && ballOnLane ? ballMu : undefined; };

    // Floor and side-wall contacts before the first pin take a ball out of
    // play. A kickback can send it back onto the lane without a floor hit.
    // Keep the ball visible and colliding with scenery, leaving the rack intact.
    function onGutter(body) {
      if (body === sim.ball && sim.shot.firstPin < 0) {
        sim.shot.gutter = true;
        body.staticOnly = true;
      }
    }

    function placePin(i, x, z, yaw) {
      const p = pins[i];
      p.enabled = true;
      p.px = x; p.py = PIN.comHeight; p.pz = z;
      p.vx = p.vy = p.vz = p.wx = p.wy = p.wz = 0;
      p.qx = 0; p.qy = Math.sin(yaw / 2); p.qz = 0; p.qw = Math.cos(yaw / 2);
      RigidLib.wake(p);
      p.asleep = true;
    }

    let seed = (opts.seed === undefined ? 1 : opts.seed) >>> 0;
    function random() {                 // mulberry32: small, fast, and the same everywhere
      seed = (seed + 0x6D2B79F5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    function scatter() {                // normal, sd SPOT_SCATTER, cut off at 2 sd
      let g;
      do { g = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()); } while (Math.abs(g) > 2);
      return g * SPOT_SCATTER;
    }

    function removeBall() {
      if (sim.ball) { sim.ball.enabled = false; sim.ball = null; }
    }

    sim.oilLane = function (patternId) { sim.lane = OilLib.createLane(patternId); };
    sim.setTransition = function (k) { transition = k; };

    // Call immediately before launch. The spare pins may be off spot and
    // worn oil may have very different friction from a freshly laid pattern.
    // A study gets its own copy of the lane and of every stationary pin.
    sim.deliverySetup = function () {
      return {
        pattern: sim.lane.pattern.id, units: sim.lane.units.slice(), transition,
        pins: pins.map(p => ({
          enabled: p.enabled, px:p.px, py:p.py, pz:p.pz,
          qx:p.qx, qy:p.qy, qz:p.qz, qw:p.qw, mass:p.mass,
          I0:p.I0, I1:p.I1, I2:p.I2
        }))
      };
    };

    sim.setBall = function (ball) {
      ballSpec = ball;
      if (ballBody) { ballBody.enabled = false; world.bodies.splice(world.bodies.indexOf(ballBody), 1); ballBody = null; }
      sim.ball = null;
    };

    sim.rack = function (spotted, exact) {
      removeBall();
      for (let i = 0; i < pins.length; i++) {
        const s = Spec.PIN_SPOTS[i];
        if (exact) placePin(i, s.x, s.z, 0);
        else placePin(i, s.x + scatter(), s.z + scatter(), 2 * Math.PI * random());
        const mass = exact ? Spec.PIN_MASS : Spec.PIN_MASS_MIN + (Spec.PIN_MASS_MAX - Spec.PIN_MASS_MIN) * random();
        const k = mass / Spec.PIN_MASS;
        RigidLib.setMass(pins[i], mass, [PIN.inertia[0] * k, PIN.inertia[1] * k, PIN.inertia[2] * k]);
        if (spotted && !spotted[i]) pins[i].enabled = false;
      }
      sim.phase = "idle";
    };

    sim.launch = function (r) {
      // A partial substep belongs to the previous delivery.
      accumulator = 0;
      if (!ballBody) {
        const o = ballSpec.centerOffset;
        ballBody = world.addBody({
          mass: ballSpec.mass, inertia: ballSpec.inertia, spheres: [{ x: o[0], y: o[1], z: o[2], r: ballSpec.radius }], material: "ball",
        });
      }
      const b = ballBody;
      b.enabled = true; b.staticOnly = false;
      const q = r.preservePose && r.q ? r.q : BallsLib.orientation(ballSpec, r.wx, r.wy, r.wz, r.q);
      b.qx = q[0]; b.qy = q[1]; b.qz = q[2]; b.qw = q[3];
      b.px = b.py = b.pz = 0;
      RigidLib.wake(b);
      // Body position is the centre of mass; the caller gave the geometric centre.
      b.px = r.x - b.sw[0]; b.py = r.y - b.sw[1]; b.pz = r.z - b.sw[2];
      // Likewise the launch velocity describes the moving geometric
      // centre. Subtract omega × offset once to obtain the COM velocity.
      b.wx = r.wx; b.wy = r.wy; b.wz = r.wz;
      b.vx = r.vx - (b.wy*b.sw[2] - b.wz*b.sw[1]);
      b.vy = r.vy - (b.wz*b.sw[0] - b.wx*b.sw[2]);
      b.vz = r.vz - (b.wx*b.sw[1] - b.wy*b.sw[0]);
      RigidLib.wake(b);
      sim.ball = b;
      world.setRestitution("ball", "pin", PAIRS["ball|pin"].rest);
      OilLib.wipe(film);

      const shot = sim.shot = newShot();
      shot.release = { x:r.x, y:r.y, z:r.z, vx:r.vx, vy:r.vy, vz:r.vz, clearance:r.y-ballSpec.radius };
      const vh = Math.hypot(r.vx, r.vz), w = Math.hypot(r.wx, r.wy, r.wz);
      shot.speed = Math.hypot(r.vx, r.vy, r.vz);
      shot.revs = w * 60 / (2 * Math.PI);
      shot.launchAngle = Math.atan2(r.vx, -r.vz) * 180 / Math.PI;
      if (w > 1e-6 && vh > 1e-6) {
        const dx = r.vx / vh, dz = r.vz / vh;               // travel direction
        const forward = r.wx * dz - r.wz * dx;              // component along (up x travel): pure forward roll
        const side = -(r.wx * dx + r.wz * dz);              // component along -travel: turns the ball left
        shot.axisRotation = Math.atan2(side, forward) * 180 / Math.PI;
        const tilt = Math.atan2(r.wy, Math.hypot(r.wx, r.wz)) * 180 / Math.PI;
        shot.axisTilt = shot.axisRotation < 0 ? -tilt : tilt;
      }
      standingAtLaunch = sim.standing().filter(Boolean).length;
      sim.phase = "rolling";
      pinfallClock = stillClock = pitClock = restClock = 0; stepCount = 0; prevVx = 0;
      events.length = 0;
      wasOnLane = false;
      releaseAxis = null;
    };

    sim.standing = function () {
      return pins.map(function (p) {
        return p.enabled && p.r11 > STANDING_COS && Math.abs(p.py - PIN.comHeight) < 0.02 &&
          p.pz > Spec.DECK_END_Z && Math.abs(p.px) < Spec.HALF_WIDTH;
      });
    };

    sim.clearDeadwood = function () {
      const up = sim.standing();
      for (let i = 0; i < pins.length; i++) {
        if (!up[i]) { pins[i].enabled = false; continue; }
        const p = pins[i];
        placePin(i, p.px, p.pz, 2 * Math.atan2(p.qy, p.qw));
      }
      removeBall();
      sim.phase = "idle";
    };

    sim.ballCenter = function (out) {
      const b = sim.ball;
      out[0] = b.sw[0]; out[1] = b.sw[1]; out[2] = b.sw[2];
      return out;
    };

    const shellVelocity = [0,0,0];
    sim.ballCenterVelocity = function(out){
      const b=sim.ball,x=b.sw[0]-b.px,y=b.sw[1]-b.py,z=b.sw[2]-b.pz;
      out[0]=b.vx+b.wy*z-b.wz*y;
      out[1]=b.vy+b.wz*x-b.wx*z;
      out[2]=b.vz+b.wx*y-b.wy*x;
      return out;
    };

    sim.pinBase = function (i, out) {
      const p = pins[i];
      out[0] = p.px - p.r01 * PIN.comHeight; out[1] = p.py - p.r11 * PIN.comHeight; out[2] = p.pz - p.r21 * PIN.comHeight;
      return out;
    };

    sim.drainEvents = function () { const e = events; events = []; return e; };

    // Oil exchange and friction under the ball for the coming step.
    function wetContact(b) {
      sim.ballCenter(center);
      ballOnLane = center[1] - R < 0.0015 && Math.abs(center[0]) < Spec.HALF_WIDTH && center[2] < 0 && center[2] > Spec.DECK_END_Z;
      const was = wasOnLane;
      wasOnLane = ballOnLane;
      if (!ballOnLane) return;
      // The lowest point of the ball, as a direction in the ball's own frame.
      const bx = -b.r10, by = -b.r11, bz = -b.r12;
      sim.ballCenterVelocity(shellVelocity);
      ballMu = OilLib.contact(sim.lane, film, ballSpec.surface, center[0], center[2],
        bx, by, bz, Math.hypot(shellVelocity[0], shellVelocity[2]) * DT, transition, was ? lastTouch : null);
      lastTouch[0] = bx; lastTouch[1] = by; lastTouch[2] = bz;
    }

    function observe(b) {
      const shot = sim.shot;
      shot.time += DT;
      const x = center[0], z = center[2];
      if (ballOnLane) {
        if (!shot.laydown) shot.laydown = { board: Spec.xToBoard(x), feet: Spec.zToFeet(z) };
        if (shot.arrows === null && z <= Spec.ARROWS_Z) shot.arrows = Spec.xToBoard(x);
        if (!shot.breakpoint && z < -20 * Spec.FOOT && prevVx !== 0 && b.vx * prevVx < 0 && z > Spec.HEAD_PIN_Z + 0.5) {
          shot.breakpoint = { board: Spec.xToBoard(x), feet: Spec.zToFeet(z) };
        }
        if (Math.abs(b.vx) > 0.01) prevVx = b.vx;
        if (stepCount % SAMPLE_EVERY === 0) {
          sim.ballCenterVelocity(shellVelocity);
          const sx = shellVelocity[0] + b.wz * R, sz = shellVelocity[2] - b.wx * R;      // slip of the contact point: v + w x (0,-R,0)
          shot.path.push({ x: x, z: z, slip: Math.hypot(sx, sz), mu: ballMu });
        }
      }
      if (!shot.entry && (z < Spec.HEAD_PIN_Z + R + 0.07 || shot.firstPin >= 0)) {
        shot.entry = {
          board: Spec.xToBoard(x), speed: Math.hypot(b.vx, b.vz),
          angle: Math.abs(Math.atan2(b.vx, -b.vz)) * 180 / Math.PI,
        };
        // Give moderate deliveries more pin speed without changing the slow
        // ramp test or the 14 mph robot. Use the speed before the rack once,
        // so a fast shot slowing down inside the rack gets no extra rebound.
        const v = shot.entry.speed;
        const blend = Math.max(0, Math.min(1, (v - 2.7) / 1.65, (5.91 - v) / 1.25));
        world.setRestitution("ball", "pin", PAIRS["ball|pin"].rest + 0.12 * blend);
      }
      // Track flare: the spread of the oil rings the ball wears, i.e. the largest angle
      // between the spin axis at release and the spin axis since, measured in the ball's
      // own frame and turned into inches of surface. It is what a bowler reads off the
      // ball after the shot: core precession (Euler's equations) and friction turning the
      // axis both move it; a pin-on-axis or pancake core keeps it near zero.
      if (!shot.entry) {
        const wx = b.r00 * b.wx + b.r10 * b.wy + b.r20 * b.wz;
        const wy = b.r01 * b.wx + b.r11 * b.wy + b.r21 * b.wz;
        const wz = b.r02 * b.wx + b.r12 * b.wy + b.r22 * b.wz;
        const w = Math.hypot(wx, wy, wz);
        if (w > 3) {
          if (!releaseAxis) releaseAxis = [wx / w, wy / w, wz / w];
          const c = Math.max(-1, Math.min(1, (wx * releaseAxis[0] + wy * releaseAxis[1] + wz * releaseAxis[2]) / w));
          shot.flare = Math.max(shot.flare, Math.acos(c) * R / Spec.INCH);
        }
      }
    }

    function record(impacts) {
      for (let i = 0; i < impacts.length; i++) {
        const m = impacts[i], a = m.a, other = m.b;
        let kind;
        if (other) {
          const ballHit = a === sim.ball || other === sim.ball;
          kind = ballHit ? "ballpin" : "pinpin";
          if (ballHit && sim.shot.firstPin < 0) sim.shot.firstPin = pins.indexOf(a === sim.ball ? other : a);
        } else {
          const mat = world._names[m.box.mat];
          if (a === sim.ball) kind = mat === "lane" ? "balllane" : mat === "pit" ? "pit" : "ballgutter";
          else kind = mat === "lane" || mat === "gutter" ? "pinfloor" : mat === "pit" ? "pit" : "pinwall";
        }
        if (events.length < 64) events.push({ kind: kind, speed: m.speed, x: m.x, y: m.y, z: m.z });
      }
    }

    // The deck is at rest when no pin that could still change the count is moving
    // enough to matter: pins lying in the pit or the gutters are down whatever they do
    // (a tapered pin rolls in circles in the pit for a long time), and a pin creeping
    // across the deck at a few cm/s cannot knock another down.
    const CREEP_SQ = 0.05 * 0.05;
    function pinsAtRest() {
      for (let i = 0; i < pins.length; i++) {
        const p = pins[i];
        if (!p.enabled || p.asleep || p.pz < Spec.DECK_END_Z || Math.abs(p.px) > Spec.HALF_WIDTH + 0.05) continue;
        const spin = p.bound * p.bound * (p.wx * p.wx + p.wy * p.wy + p.wz * p.wz);
        if (p.vx * p.vx + p.vy * p.vy + p.vz * p.vz > CREEP_SQ || spin > CREEP_SQ) return false;
      }
      return true;
    }

    function advance() {
      const b = sim.ball;
      if (b) {
        wetContact(b);
        const drag = AIR_DRAG * Math.hypot(b.vx, b.vy, b.vz) * b.invMass * DT;
        b.vx -= b.vx * drag; b.vy -= b.vy * drag; b.vz -= b.vz * drag;
      } else {
        ballOnLane = false;
      }
      world.step(DT);
      stepCount++;
      if (world.impacts.length) record(world.impacts);

      if (b) {
        sim.ballCenter(center);
        observe(b);
        if (stepCount % 24 === 0) OilLib.absorb(film, ballSpec.surface, 24 * DT);
        if (sim.phase === "rolling" && (sim.shot.firstPin >= 0 || center[2] < Spec.HEAD_PIN_Z)) sim.phase = "pinfall";
        const speed = Math.hypot(b.vx, b.vy, b.vz);
        stillClock = speed < 0.05 ? stillClock + DT : 0;
        if (center[2] < Spec.DECK_END_Z) pitClock += DT;
        if (pitClock > 0.7 || stillClock > 1.2 || sim.shot.time > ROLLING_PATIENCE || center[1] < -2) {
          if (sim.phase === "rolling") sim.phase = "pinfall";
          removeBall();
        }
      }
      for (let i = 0; i < pins.length; i++) {
        const p = pins[i];
        if (p.enabled && p.py < -2) p.enabled = false;
      }
      if (sim.phase === "pinfall") {
        pinfallClock += DT;
        restClock = !sim.ball && pinsAtRest() ? restClock + DT : 0;
        if ((restClock > 0.5 && pinfallClock > PINFALL_MIN) || pinfallClock > PINFALL_PATIENCE) {
          sim.phase = "settled";
          sim.shot.pinsDown = standingAtLaunch - sim.standing().filter(Boolean).length;
        }
      }
    }

    sim.step = function (seconds) {
      accumulator += Math.min(seconds, 0.1);
      while (accumulator >= DT) {
        advance(); accumulator -= DT;
        if (sim.onStep) sim.onStep(sim, stepCount);
      }
    };

    sim.oilLane(opts.setup?.pattern || opts.pattern || "house");
    sim.rack();
    if (opts.setup) {
      transition = opts.setup.transition;
      sim.lane.units.set(opts.setup.units);
      for (let i = 0; i < pins.length; i++) {
        const p = Object.assign(pins[i], opts.setup.pins[i]);
        RigidLib.setMass(p, p.mass, [p.I0, p.I1, p.I2]);
      }
    }
    return sim;
  }

  return { create: create, PIN: PIN, DT: DT };
})();

if (typeof module !== "undefined" && module.exports) module.exports = BowlingSim;

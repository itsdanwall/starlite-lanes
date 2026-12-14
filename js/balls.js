/*
 * balls.js — the arsenal: what a bowling ball is made of, as physics inputs.
 *
 * A ball is a choice of weight, coverstock, surface finish, core and layout.
 * Balls.build() turns those five choices into the numbers the simulation
 * needs and nothing else: mass, the three principal moments of inertia, where
 * the bowler's spin axis sits relative to the core, how far the centre of
 * mass is from the geometric centre, and the cover's friction behaviour.
 *
 * Body frame of a built ball: +y is the core's low-RG axis (the "pin"),
 * +x its high-RG axis (the mass bias / PSA), +z the intermediate axis.
 *
 * Interface
 *   Balls.WEIGHTS, COVERS, SURFACES, CORES, LAYOUTS, SIDE_WEIGHTS
 *       option lists; every entry has { id, name } and most a `blurb`.
 *   Balls.DEFAULT                    a sensible first ball: { weight, cover, surface, core, layout, sideWeight }
 *   Balls.build(choice)              -> ball
 *       ball.mass (kg), ball.radius (m), ball.inertia [Ix, Iy, Iz] (kg m^2),
 *       ball.spinAxis [x,y,z]   unit vector, body frame: where the release's rotation axis (the
 *                               bowler's positive axis point) sits. Layouts are measured from the
 *                               PAP, so the ball is "drilled" for whatever axis each release has.
 *       ball.grip { palm, fingers }   unit vectors, body frame: from the ball's centre to the middle
 *                               of the grip (where the palm lies), and along the surface there toward
 *                               the finger holes. A hand of either side in these holes rolls the ball
 *                               off its fingers about spinAxis.
 *       ball.centerOffset [x,y,z]  geometric centre relative to the centre of mass, body frame (m)
 *       ball.surface { muDry, muOil, bite, holds, absorb }   see oil.js
 *       ball.rg, ball.diff, ball.intDiff (inches), ball.look { base, swirl, accent }, ball.name
 *   Balls.DRILLING                   where the holes are, as angles (rad) at the ball's centre from the
 *       middle of the grip: { thumb (toward the wrist), fingers (toward the fingertips), between (each
 *       finger hole off the midline), thumbHole, fingerHole (the holes' own angular radii) }
 *   Balls.fingerOffset(radius)        distance in metres from the bridge to either parallel shaft axis
 *   Balls.orientation(ball, ax, ay, az, from?) -> [qx,qy,qz,qw] placing ball.spinAxis along world
 *       (ax,ay,az): of all such orientations the one nearest `from` ([x,y,z,w]; default unturned), so a
 *       ball seen in a hand keeps its holes where they were as the physics takes it
 */
const Balls = (function () {
  "use strict";

  const Spec = (typeof LaneSpec !== "undefined") ? LaneSpec : require("./lanespec.js");

  const WEIGHTS = [10, 11, 12, 13, 14, 15, 16].map(function (lb) { return { id: lb, name: lb + " lb" }; });

  // bite: oil units at which a 2000-grit surface of this cover keeps 1/e of its dry grip;
  // holds: oil units that cling to its track (both grow with roughness); absorb: rate
  // (1/s) at which the cover soaks that film in. Reactive resin drinks its track dry
  // within about a revolution, so it meets dry boards with dry cover; urethane and
  // plastic carry their oil down the lane and smear it on the back end. The ratio
  // muDry/muOil is what makes a cover angular (pearl ~14) or smooth (urethane ~5).
  const COVERS = [
    { id: "plastic", name: "Plastic", muDry: 0.06, muOil: 0.010, bite: 1.0, holds: 4, absorb: 0,
      blurb: "Polyester. Barely grips even dry boards: goes straight. The spare ball.",
      look: { base: "#1b3a8f", swirl: "#4f86ff", accent: "#e8f0ff" } },
    { id: "urethane", name: "Urethane", muDry: 0.125, muOil: 0.034, bite: 4.5, holds: 5, absorb: 0.3,
      blurb: "Reads the lane early and arcs smoothly. Carries oil down the lane.",
      look: { base: "#1d1d22", swirl: "#5a5f6e", accent: "#d9d9d9" } },
    { id: "pearl", name: "Reactive Pearl", muDry: 0.16, muOil: 0.017, bite: 1.5, holds: 3, absorb: 2.5,
      blurb: "Skids through the oil, then turns hard on the dry: long and angular.",
      look: { base: "#5b0f6b", swirl: "#ff4fd8", accent: "#ffe27a" } },
    { id: "hybrid", name: "Reactive Hybrid", muDry: 0.165, muOil: 0.023, bite: 2.6, holds: 4, absorb: 3,
      blurb: "Between pearl and solid: some mid-lane read, still strong off the dry.",
      look: { base: "#0d4f5c", swirl: "#27d6c4", accent: "#f4ff8a" } },
    { id: "solid", name: "Reactive Solid", muDry: 0.17, muOil: 0.030, bite: 4.0, holds: 5, absorb: 4,
      blurb: "Digs into oil and starts hooking early. Smooth, heavy, continuous.",
      look: { base: "#7a1010", swirl: "#ff7b2e", accent: "#111111" } },
  ];

  const SURFACES = [
    { id: "500", name: "500 grit", grit: 500, blurb: "Rough. Cuts through heavy oil, hooks early, burns up on dry lanes." },
    { id: "1000", name: "1000 grit", grit: 1000, blurb: "Sanded. Early, even roll." },
    { id: "2000", name: "2000 grit", grit: 2000, blurb: "The usual out-of-box sanded finish." },
    { id: "4000", name: "4000 grit", grit: 4000, blurb: "Smooth. More length, more shape at the back." },
    { id: "polish", name: "Polished", grit: 6000, blurb: "Slides farthest through oil and saves its energy for the back end." },
  ];

  // RG and differentials in inches, as printed on a 15 lb ball's spec sheet.
  const CORES = [
    { id: "pancake", name: "Pancake", rg: 2.70, diff: 0.008, intDiff: 0,
      blurb: "A puck of weight under the label. No flare, no opinion." },
    { id: "control", name: "Control symmetric", rg: 2.57, diff: 0.028, intDiff: 0,
      blurb: "Higher RG, low differential: stores energy, small flare, predictable." },
    { id: "benchmark", name: "Benchmark symmetric", rg: 2.50, diff: 0.045, intDiff: 0,
      blurb: "The middle of the bag. Revs up in the mid-lane, 4-5 in of flare." },
    { id: "length", name: "High-RG length", rg: 2.61, diff: 0.040, intDiff: 0,
      blurb: "Resists revving up until late. For dry lanes or slow speed." },
    { id: "heavy", name: "Low-RG symmetric", rg: 2.47, diff: 0.054, intDiff: 0,
      blurb: "Revs up immediately and flares a lot. For oil." },
    { id: "asym", name: "Strong asymmetric", rg: 2.49, diff: 0.054, intDiff: 0.018,
      blurb: "Mass bias adds a second preferred axis: faster transition, sharper change of direction." },
  ];

  // pin: inches from the bowler's axis point to the core's pin. psa: degrees the mass bias is
  // turned about the pin, away from the plane holding pin and axis point.
  const LAYOUTS = [
    { id: "axis", name: 'Pin on axis (0")', pin: 0.0, psa: 0,
      blurb: "The ball spins about its own stable axis: almost no flare, rolls early and smooth." },
    { id: "strong", name: 'Max flare (3 3/8")', pin: 3.375, psa: 40,
      blurb: "Pin 45 degrees from the axis: the core is as unstable as it can be. Most flare, most hook." },
    { id: "bench", name: 'Benchmark (4 1/2")', pin: 4.5, psa: 50,
      blurb: "A strong all-round drilling." },
    { id: "control", name: 'Control (5 1/2")', pin: 5.5, psa: 65,
      blurb: "Pin far from the axis: less flare, more length, a gentler move." },
    { id: "rico", name: 'Pin on track (6 3/4")', pin: 6.7, psa: 0,
      blurb: "The other stable axis. Tiny flare, very late and very little." },
  ];

  const SIDE_WEIGHTS = [
    { id: -1, name: "1 oz negative" }, { id: 0, name: "None" }, { id: 1, name: "1 oz positive" }, { id: 3, name: "3 oz positive" },
  ].map(function (s) { s.blurb = "Static imbalance toward (positive) or away from the axis point. Legal up to 3 oz; real, but small."; return s; });

  // The holes sit on the sphere. The two finger shafts run parallel
  // from the last ring of the bevel, 1.4 mm below the mouth plane.
  const DRILLING = { thumb: 0.5, fingers: 0.68, between: 0.12, thumbHole: 0.118, fingerHole: 0.104 };
  function fingerOffset(radius) {
    const {fingers,between,fingerHole}=DRILLING,a=Math.hypot(fingers,between);
    return (radius*Math.cos(fingerHole)-.0014)*between*Math.sin(a)/a;
  }
  const GRIP_TO_AXIS = 1.17;      // rad: the axis point is about 5 in round the ball from the middle of the grip

  const DEFAULT = { weight: 15, cover: "hybrid", surface: "2000", core: "benchmark", layout: "bench", sideWeight: 0 };

  function pick(list, id) {
    for (let i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) return list[i];
    return list[0];
  }

  function build(choice) {
    const weight = pick(WEIGHTS, choice.weight), cover = pick(COVERS, choice.cover), surface = pick(SURFACES, choice.surface);
    const core = pick(CORES, choice.core), layout = pick(LAYOUTS, choice.layout), side = pick(SIDE_WEIGHTS, choice.sideWeight);
    const lb = weight.id, mass = lb * Spec.LB, radius = Spec.BALL_RADIUS;

    // Light balls cannot fit a dense core: RG rises and the differential shrinks.
    const strength = Math.max(0.3, Math.min(1, (lb - 8) / 6));
    const rg = core.rg + (15 - Math.min(15, lb)) * 0.012;
    const diff = core.diff * strength, intDiff = core.intDiff * strength;
    function moment(rgInches) { const k = rgInches * Spec.INCH; return mass * k * k; }
    const inertia = [moment(rg + diff), moment(rg), moment(rg + diff - intDiff)];

    const angle = layout.pin * Spec.INCH / radius, turn = layout.psa * Math.PI / 180;
    const spinAxis = [Math.sin(angle) * Math.cos(turn), Math.cos(angle), Math.sin(angle) * Math.sin(turn)];

    // The grip, GRIP_TO_AXIS from the axis point (on the side toward +x, or +z if the axis is +x
    // itself), its fingers square to the line between them.
    let over = [1 - spinAxis[0] * spinAxis[0], -spinAxis[0] * spinAxis[1], -spinAxis[0] * spinAxis[2]];
    if (Math.hypot(over[0], over[1], over[2]) < 1e-3) over = [-spinAxis[2] * spinAxis[0], -spinAxis[2] * spinAxis[1], 1 - spinAxis[2] * spinAxis[2]];
    const ol = Math.hypot(over[0], over[1], over[2]), ca = Math.cos(GRIP_TO_AXIS), sa = Math.sin(GRIP_TO_AXIS);
    const palm = [0, 1, 2].map(function (k) { return ca * spinAxis[k] + sa * over[k] / ol; });
    const f = [palm[1] * spinAxis[2] - palm[2] * spinAxis[1], palm[2] * spinAxis[0] - palm[0] * spinAxis[2], palm[0] * spinAxis[1] - palm[1] * spinAxis[0]];
    const fl = Math.hypot(f[0], f[1], f[2]), grip = { palm: palm, fingers: [f[0] / fl, f[1] / fl, f[2] / fl] };

    // A do-do scale reads the difference between the ball's halves; two
    // hemispheres that differ by w put the centre of mass w*(3R/8)/m off centre.
    const shift = side.id / 16 * Spec.LB * (3 * radius / 8) / mass;
    const centerOffset = [-shift * spinAxis[0], -shift * spinAxis[1], -shift * spinAxis[2]];

    // Rougher surfaces reach through more oil and drag a little even when flooded.
    const rough = 2000 / surface.grit;
    return {
      choice: { weight: weight.id, cover: cover.id, surface: surface.id, core: core.id, layout: layout.id, sideWeight: side.id },
      name: lb + " lb " + cover.name + " / " + core.name,
      mass: mass, radius: radius, inertia: inertia, spinAxis: spinAxis, grip: grip, centerOffset: centerOffset,
      rg: rg, diff: diff, intDiff: intDiff,
      surface: {
        muDry: cover.muDry * (1 + 0.03 * Math.log2(surface.grit / 2000)),
        muOil: cover.muOil * (1 + 0.2 * Math.log2(rough)),
        bite: cover.bite * Math.pow(rough, 0.75),
        holds: cover.holds * Math.pow(rough, 0.5),
        absorb: cover.absorb,
      },
      look: cover.look,
    };
  }

  /** See the interface: spinAxis onto world (ax,ay,az) by the shortest turn from orientation `from`. */
  function orientation(ball, ax, ay, az, from) {
    const l = Math.hypot(ax, ay, az);
    if (l < 1e-9) return from ? from.slice() : [0, 0, 0, 1];
    ax /= l; ay /= l; az /= l;
    const s = from ? rotate(from, ball.spinAxis) : ball.spinAxis, dot = s[0] * ax + s[1] * ay + s[2] * az;
    let turn;
    if (dot < -0.999999) {
      // Opposite: turn half way round any axis perpendicular to the spin axis.
      let px = -s[1], py = s[0], pz = 0;
      if (Math.hypot(px, py) < 1e-6) { px = 0; py = -s[2]; pz = s[1]; }
      const pl = Math.hypot(px, py, pz);
      turn = [px / pl, py / pl, pz / pl, 0];
    } else {
      const q = [s[1] * az - s[2] * ay, s[2] * ax - s[0] * az, s[0] * ay - s[1] * ax, 1 + dot], ql = Math.hypot(q[0], q[1], q[2], q[3]);
      turn = [q[0] / ql, q[1] / ql, q[2] / ql, q[3] / ql];
    }
    return from ? multiply(turn, from) : turn;
  }

  // Quaternions as [x,y,z,w]: v turned by q, and the turn b followed by the turn a.
  function rotate(q, v) {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
  }
  function multiply(a, b) {
    return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  }

  // Body frame -> WebXR grip frame. Aim the drilling normal towards the
  // palm, then rotate about that normal until both holes point down -Y.
  // The sign of the right-hand frame is immaterial as long as it stays
  // continuous from the held ball to the first simulated substep.
  function gripFrame(grip,hand) {
    const palm=orientation({spinAxis:grip.palm},hand==="left"?-1:1,0,0);
    const f=rotate(palm,grip.fingers);
    const half=.5*Math.atan2(f[2],-f[1]);
    return multiply([Math.sin(half),0,0,Math.cos(half)],palm);
  }

  return {
    WEIGHTS: WEIGHTS, COVERS: COVERS, SURFACES: SURFACES, CORES: CORES, LAYOUTS: LAYOUTS, SIDE_WEIGHTS: SIDE_WEIGHTS,
    rotate, multiply, gripFrame, fingerOffset, DEFAULT: DEFAULT, DRILLING: DRILLING, build: build, orientation: orientation,
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Balls;

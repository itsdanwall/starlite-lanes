/*
 * oil.js — lane conditioner: where it is, what it does to friction, how it moves.
 *
 * A lane is dressed by a machine that lays stripes of oil ("loads") between
 * two boards from the foul line to some distance, then buffs what is left on
 * its brush out to the pattern length. This module builds that film from a
 * load list, answers "how slippery is it here for this ball surface", and
 * moves oil between lane and ball as the ball travels: the ball's track picks
 * oil up in the heads (the lane dries out where you play — "breakdown") and
 * smears it onto the dry back end ("carrydown"). A ball whose track flares
 * meets the lane with fresh, dry cover every revolution; one that does not
 * rolls over its own oily ring. Nothing here is scripted per ball type.
 *
 * Oil thickness is in lane-machine "units" (1 unit ~ 0.0167 mL per sq ft);
 * a typical house shot is ~100 units in the middle of the heads, ~10 outside.
 *
 * Interface
 *   Oil.PATTERNS                     [{ id, name, lengthFt, blurb }]
 *   Oil.createLane(patternId)        -> lane (fresh oil)
 *   Oil.unitsAt(lane, x, z)          -> oil units at a world position (0 off the oiled part)
 *   Oil.createFilm()                 -> the oil on one ball's surface (starts wiped clean)
 *   Oil.wipe(film)                   towel the ball off
 *   Oil.contact(lane, film, surface, x, z, bx, by, bz, distance, transition, from?) -> mu
 *       One moment of ball-on-lane contact: the ball point with unit direction
 *       (bx,by,bz) in the BALL's frame touches the lane at (x,z) while the
 *       contact travels `distance` metres along the lane. Exchanges oil between
 *       the two films (scaled by `transition`: 0 freezes the lane) and returns
 *       the friction coefficient that applied. With `from` ([x,y,z], the ball's
 *       contact direction one moment earlier) the contact is a step of rolling:
 *       every patch of cover swept between the two directions meets the lane,
 *       none skipped however fast the ball turns, and the mean mu is returned.
 *   Oil.absorb(film, surface, dt)    a porous cover soaks up its own film over time
 *   Oil.friction(surface, units)     -> mu under a film of `units`
 *   Oil.filmAt(film, bx, by, bz)     -> units on the ball at that surface direction
 *
 * `surface` is { muDry, muOil, bite, holds, absorb }: friction on a dry lane, on
 * a flooded one, the film thickness (units) at which the surface still keeps
 * 1/e of its dry grip, the thickest film (units) that clings to it, and the
 * fraction of its film absorbed per second.
 */
const Oil = (function () {
  "use strict";

  const Spec = (typeof LaneSpec !== "undefined") ? LaneSpec : require("./lanespec.js");

  const COLS = Spec.BOARDS;                 // one column per board, column 0 = board 1
  const ROWS_PER_FOOT = 4;
  const ROWS = Spec.LENGTH_FT * ROWS_PER_FOOT;
  const LANE_CELL_AREA = Spec.BOARD_WIDTH * Spec.FOOT / ROWS_PER_FOOT;

  const FACE = 32;                          // ball film: a cube map, FACE x FACE cells per face
  const FILM_CELLS = 6 * FACE * FACE;
  const FILM_CELL_AREA = 4 * Math.PI * Spec.BALL_RADIUS * Spec.BALL_RADIUS / FILM_CELLS;
  const TRACK_WIDTH = 0.025;                // m, width of the oil ring a ball's track wears
  const PICKUP = 0.5;                       // share of the theoretical film split a real pass achieves

  // Loads are [edgeBoard, endFt, units]: oil `units` thick from board `edgeBoard`
  // to its mirror on the other side, from the foul line to `endFt`, then buffed
  // (thinning) out to the pattern length.
  const PATTERNS = [
    { id: "house", name: "House Shot", lengthFt: 40,
      blurb: "40 ft, about 9:1. Heavy oil in the middle, dry outside: miss right and it hooks back, miss left and it holds.",
      loads: [[2, 12, 12], [8, 22, 22], [10, 28, 26], [12, 32, 20], [14, 34, 12], [10, 14, 14]] },
    { id: "sport", name: "Sport 39", lengthFt: 39,
      blurb: "39 ft, about 2.6:1. Little help from the lane. Breakpoint near board 8.",
      loads: [[2, 16, 30], [6, 24, 14], [9, 30, 14], [12, 33, 12], [15, 35, 8]] },
    { id: "short", name: "Short 34", lengthFt: 34,
      blurb: "34 ft. The back end starts early; play near the gutter and keep the ball in front of you.",
      loads: [[2, 10, 26], [5, 18, 12], [9, 24, 14], [12, 28, 10]] },
    { id: "long", name: "Long 45", lengthFt: 45,
      blurb: "45 ft. Very little dry lane to hook on: play straighter and deeper, around board 14 at the breakpoint.",
      loads: [[2, 18, 22], [7, 30, 20], [10, 36, 22], [13, 40, 16], [16, 42, 10]] },
    { id: "flat", name: "Flat 42", lengthFt: 42,
      blurb: "42 ft, nearly 1:1 gutter to gutter. Every miss is punished.",
      loads: [[2, 36, 55], [12, 38, 10]] },
  ];

  function createLane(patternId) {
    const pattern = PATTERNS.find(function (p) { return p.id === patternId; }) || PATTERNS[0];
    const raw = new Float32Array(COLS * ROWS);
    for (const load of pattern.loads) {
      const edge = load[0], endFt = load[1], amount = load[2];
      for (let r = 0; r < ROWS; r++) {
        const ft = (r + 0.5) / ROWS_PER_FOOT;
        if (ft >= pattern.lengthFt) break;
        let u = amount;
        if (ft > endFt) u *= 0.6 * Math.pow(1 - (ft - endFt) / (pattern.lengthFt - endFt), 1.5);
        for (let b = edge; b <= COLS + 1 - edge; b++) raw[r * COLS + b - 1] += u;
      }
    }
    // The brush feathers each load's edge across about a board.
    const units = new Float32Array(COLS * ROWS);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const l = raw[r * COLS + Math.max(0, c - 1)], m = raw[r * COLS + c], rt = raw[r * COLS + Math.min(COLS - 1, c + 1)];
        units[r * COLS + c] = 0.25 * l + 0.5 * m + 0.25 * rt;
      }
    }
    return { pattern: pattern, units: units };
  }

  // Column (fractional) and row (fractional) of a world position; cell centres at integers.
  function unitsAt(lane, x, z, footprint) {
    const cf = Spec.xToBoard(x) - 1, rf = -z / Spec.FOOT * ROWS_PER_FOOT - 0.5;
    if (cf < -0.5 || cf > COLS - 0.5 || rf < -0.5 || rf > ROWS - 0.5) return 0;
    const c0 = Math.max(0, Math.min(COLS - 2, Math.floor(cf))), r0 = Math.max(0, Math.min(ROWS - 2, Math.floor(rf)));
    const fc = Math.max(0, Math.min(1, cf - c0)), fr = Math.max(0, Math.min(1, rf - r0));
    const u = lane.units, i = r0 * COLS + c0;
    if (footprint) { footprint.i = i; footprint.fc = fc; footprint.fr = fr; }
    return (u[i] * (1 - fc) + u[i + 1] * fc) * (1 - fr) + (u[i + COLS] * (1 - fc) + u[i + COLS + 1] * fc) * fr;
  }

  function createFilm() { return new Float32Array(FILM_CELLS); }
  function wipe(film) { film.fill(0); }

  function filmIndex(bx, by, bz) {
    const ax = Math.abs(bx), ay = Math.abs(by), az = Math.abs(bz);
    let face, u, v;
    if (ax >= ay && ax >= az) { face = bx > 0 ? 0 : 1; u = by / ax; v = bz / ax; }
    else if (ay >= az) { face = by > 0 ? 2 : 3; u = bx / ay; v = bz / ay; }
    else { face = bz > 0 ? 4 : 5; u = bx / az; v = by / az; }
    const iu = Math.min(FACE - 1, Math.floor((u + 1) * 0.5 * FACE)), iv = Math.min(FACE - 1, Math.floor((v + 1) * 0.5 * FACE));
    return (face * FACE + iv) * FACE + iu;
  }

  function filmAt(film, bx, by, bz) { return film[filmIndex(bx, by, bz)]; }

  function friction(surface, units) {
    return surface.muOil + (surface.muDry - surface.muOil) * Math.exp(-units / surface.bite);
  }

  // A rolling step longer than about one film cell is cut into pieces so that every
  // cell of the track is wetted and read, instead of every second or third one; and
  // each piece is a strip TRACK_WIDTH wide across the track (the oil ring a real ball
  // wears is about an inch wide), so cover only counts as fresh once flare has moved
  // the track off its old ring, not merely off one film cell.
  const SWEEP_STEP = 0.9 / FACE;               // radians per piece: under the smallest cube-map cell
  const STRIP = 7;                              // samples across the track
  const STRIP_STEP = TRACK_WIDTH / STRIP / Spec.BALL_RADIUS;   // radians between them

  // Reuse the sampled footprint in this hot loop. Pick up oil in proportion
  // to each cell's contribution and spread carrydown by area, even on dry cells.
  const footprint = { i: -1, fc: 0, fr: 0 };
  function transfer(u, i, weight, change, onLane) {
    const fraction = change > 0 ? weight * u[i] / onLane : weight;
    u[i] = Math.max(0, u[i] - change * fraction);
  }

  function contact(lane, film, surface, x, z, bx, by, bz, distance, transition, from) {
    footprint.i = -1;
    const onLane = unitsAt(lane, x, z, footprint);
    taken[0] = 0;
    let mu;
    if (!from) {
      mu = touch(film, surface, onLane, bx, by, bz, TRACK_WIDTH * distance);
    } else {
      const fx = from[0], fy = from[1], fz = from[2];
      const cos = Math.max(-1, Math.min(1, fx * bx + fy * by + fz * bz));
      const n = Math.min(24, Math.max(1, Math.ceil(Math.acos(cos) / SWEEP_STEP)));
      // Across the track: the axis of the sweep (or, for a ball that is not turning,
      // any direction perpendicular to the contact).
      let ax = fy * bz - fz * by, ay = fz * bx - fx * bz, az = fx * by - fy * bx;
      let al = Math.sqrt(ax * ax + ay * ay + az * az);
      if (al < 1e-9) { ax = by; ay = -bx; az = 0; al = Math.sqrt(ax * ax + ay * ay); if (al < 1e-9) { ax = 0; ay = bz; az = -by; al = Math.abs(bz) + Math.abs(by); } }
      ax /= al; ay /= al; az /= al;
      const area = TRACK_WIDTH / STRIP * distance / n;
      mu = 0;
      for (let i = 1; i <= n; i++) {
        const t = i / n, px = fx + (bx - fx) * t, py = fy + (by - fy) * t, pz = fz + (bz - fz) * t;
        for (let k = 0; k < STRIP; k++) {
          const o = (k - (STRIP - 1) / 2) * STRIP_STEP;
          const qx = px + ax * o, qy = py + ay * o, qz = pz + az * o;
          const l = Math.sqrt(qx * qx + qy * qy + qz * qz) || 1;
          mu += touch(film, surface, onLane, qx / l, qy / l, qz / l, area);
        }
      }
      mu /= n * STRIP;
    }
    if (transition > 0 && footprint.i >= 0 && taken[0] !== 0) {
      const { i, fc, fr } = footprint, u = lane.units;
      const change = taken[0] * transition * FILM_CELL_AREA / LANE_CELL_AREA;
      transfer(u, i, (1 - fc) * (1 - fr), change, onLane);
      transfer(u, i + 1, fc * (1 - fr), change, onLane);
      transfer(u, i + COLS, (1 - fc) * fr, change, onLane);
      transfer(u, i + COLS + 1, fc * fr, change, onLane);
    }
    return mu;
  }

  // One film cell meets `onLane` units of lane over `area` m^2 of it: the film splits
  // and the friction that applied is returned; what the cell gained adds to `taken` (a typed array:
  // a double in a closure variable is boxed anew on every write, and this runs ~100 times a step).
  const taken = new Float64Array(1);
  function touch(film, surface, onLane, bx, by, bz, area) {
    const cell = filmIndex(bx, by, bz);
    const onBall = film[cell];
    const mu = friction(surface, onLane + onBall);
    // Where two wetted surfaces part, the film splits evenly between them...
    const met = Math.min(1, area / FILM_CELL_AREA);
    // ...up to what will cling to the ball; the rest is squeezed out and stays on the lane.
    const gained = Math.min(surface.holds - onBall, ((onLane + onBall) / 2 - onBall) * met * PICKUP);
    film[cell] = onBall + gained;
    taken[0] += gained;
    return mu;
  }

  function absorb(film, surface, dt) {
    if (!surface.absorb) return;
    const keep = Math.exp(-surface.absorb * dt);
    for (let i = 0; i < FILM_CELLS; i++) film[i] *= keep;
  }

  return {
    PATTERNS: PATTERNS.map(function (p) { return { id: p.id, name: p.name, lengthFt: p.lengthFt, blurb: p.blurb }; }),
    createLane: createLane, unitsAt: unitsAt,
    createFilm: createFilm, wipe: wipe, filmAt: filmAt,
    contact: contact, absorb: absorb, friction: friction,
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Oil;

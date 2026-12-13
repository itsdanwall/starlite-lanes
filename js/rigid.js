/*
 * rigid.js — a small rigid-body world, written from scratch for bowling.
 *
 * Bodies are free rigid bodies with a full (principal-axis) inertia tensor,
 * so an unbalanced bowling-ball core precesses the way a real one does.
 * Each body collides as a set of spheres fixed in its frame (one sphere for a
 * ball, a stack along the axis for a pin) plus, optionally, a flat circular
 * base ("rim") so a pin can stand, rock and tip on its edge and strike other
 * bodies with it. The static world is a set of axis-aligned boxes.
 *
 * Contacts are solved with sequential impulses: Coulomb friction is solved as
 * one coupled 2-D impulse per contact and clamped to the friction cone, which
 * is what makes skid -> hook -> roll of a ball come out of the solver instead
 * of being scripted. Angular momentum is conserved exactly between contacts.
 * Impacts are taken one at a time, each bouncing with its pair's restitution,
 * before resting contact is solved. Whatever a struck body rests on in the
 * static world braces it through the blow, as an anvil's floor does: a pin
 * standing flat does not hop when the ball presses it down, and a pin that
 * lands on one lying on the deck is thrown back up. Between free bodies a blow
 * that drives one into another makes a second impact, with a bounce of its own.
 *
 * Interface
 *   const world = Rigid.createWorld({ gravity, materials, pairs });
 *     materials: ["ball", "pin", ...] names; pairs: { "ball|pin": { mu, rest } }
 *     Optional fadeAbove (m/s) softens restitution by a fourth-root law above that closing speed.
 *     (order-independent; a missing pair falls back to pairs["*"]).
 *   world.addBody({ mass, inertia:[Ix,Iy,Iz], spheres:[{x,y,z,r}], rim:{y,r,material}|null,
 *                   material, canSleep, rollDamp })            -> body
 *     rim.material: what the base is made of where it stands or lands on a box, if not
 *     what the body is made of.
 *     rollDamp (1/s): while the body rests on something its spin decays at this rate.
 *   world.addBox({ min:[x,y,z], max:[x,y,z], material, muFor, onTouch })  -> box
 *     muFor(body) -> friction coefficient for this body on this box, or
 *     undefined to use the pair table. (The oil on a lane lives behind this.)
 *     onTouch(body) runs for each actual contact, excluding speculative gaps.
 *   world.step(dt)      advance all awake bodies by dt seconds
 *   world.impacts       [{ a, b|null, box|null, speed, x, y, z }] collisions that
 *                       began or hit hard during the last step (for sound)
 *
 * A body's state is plain fields: position of the centre of mass (px,py,pz),
 * velocity (vx,vy,vz), orientation quaternion (qx,qy,qz,qw), angular velocity
 * in world axes (wx,wy,wz), and `asleep`. Callers may write them directly but
 * must call Rigid.wake(body) afterwards so derived data is rebuilt; `enabled =
 * false` removes a body from the world without deleting it. A body with
 * `staticOnly` set still hits boxes but skips other bodies on subsequent steps.
 * Rigid.sphereCenter(body, i, out) gives a collision sphere's world position.
 * Rigid.setMass(body, mass, inertia) changes a body's mass and principal inertia.
 */
const Rigid = (function () {
  "use strict";

  const ITERATIONS = 10;
  const SLOP = 0.0002;              // penetration (m) tolerated without correction
  const PUSH_RATE = 0.2;            // fraction of excess penetration removed per step
  const MAX_PUSH_SPEED = 1.5;       // m/s, cap on positional correction
  const REST_THRESHOLD = 0.25;      // approach speed (m/s) below which contacts do not bounce
  // One impact's normal and friction impulses depend on each other; four passes settle them.
  const STRIKE_ITERATIONS = 4;
  // A blow on a braced body takes more: each pass the brace hands back what the body gave way,
  // a share that shrinks by the body's part of the pair's mass (a ball on a lying pin: 0.8 a pass).
  // Passes stop once the surfaces part within BOUNCE_TOLERANCE (m/s) of the speed they should,
  // or at this many.
  const BRACED_ITERATIONS = 40;
  const BOUNCE_TOLERANCE = 0.01;
  // Rounds of impacts within a step, each round caused by the one before. A guard, not a tuning
  // value: in strikes 95 % of steps with an impact need one round and 1 in 250 would use more.
  const IMPACT_SWEEPS = 8;
  const IMPACT_THRESHOLD = 0.3;     // approach speed (m/s) worth reporting as an impact
  const SLEEP_SPEED_SQ = 0.02 * 0.02;
  const SLEEP_TIME = 0.5;
  const WAKE_SPEED_SQ = 4 * SLEEP_SPEED_SQ;  // a partner this lively wakes a sleeping body
  // An even ring of this many base-rim points stands for the whole circle of a pin standing flat.
  // Struck at the same spot, a racked pin's launch then varies by 0.03 m/s and 0.7 rad/s
  // with the yaw it stands at (a tripod: 0.25 m/s up and 3 rad/s of tumble); 24 points agree
  // with 6 to within that.
  const FLAT_RIM_POINTS = 6;
  const RIM_CATCH = 0.04;           // how far below a surface a base rim point still counts as on it
  const MARGIN = 0.0005;            // m: contacts are made this far out ("speculative"), so a body at
                                    // rest never loses contact for a step and falls a step's worth

  function createWorld(opts) {
    const names = opts.materials;
    const n = names.length;
    const mu = new Float64Array(n * n), rest = new Float64Array(n * n), fade = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const p = opts.pairs[names[i] + "|" + names[j]] || opts.pairs[names[j] + "|" + names[i]] || opts.pairs["*"];
        mu[i * n + j] = p.mu; rest[i * n + j] = p.rest; fade[i * n + j] = p.fadeAbove || 0;
      }
    }
    const world = {
      gravity: opts.gravity === undefined ? -9.80665 : opts.gravity,
      bodies: [], boxes: [], impacts: [],
      _names: names, _n: n, _mu: mu, _rest: rest, _fade: fade,
      _contacts: [], _count: 0,
    };
    world.addBody = function (spec) { return addBody(world, spec); };
    world.addBox = function (spec) { return addBox(world, spec); };
    world.setRestitution = function (first, second, value) {
      const i = names.indexOf(first), j = names.indexOf(second);
      if (i < 0 || j < 0 || !(value >= 0 && value <= 1)) throw Error("Invalid restitution pair or value");
      rest[i * n + j] = rest[j * n + i] = value;
    };
    world.step = function (dt) { step(world, dt); };
    return world;
  }

  function addBody(world, spec) {
    const ns = spec.spheres.length;
    const spheres = new Float64Array(ns * 4);
    let bound = 0;
    for (let i = 0; i < ns; i++) {
      const s = spec.spheres[i];
      spheres[i * 4] = s.x; spheres[i * 4 + 1] = s.y; spheres[i * 4 + 2] = s.z; spheres[i * 4 + 3] = s.r;
      bound = Math.max(bound, Math.hypot(s.x, s.y, s.z) + s.r);
    }
    if (spec.rim) bound = Math.max(bound, Math.hypot(spec.rim.y, spec.rim.r));
    // A stack of spheres on the body's own y axis, lowest first (a pin), lets a partner's
    // sphere be tested only against the few spheres level with it.
    let axial = ns > 1, maxR = 0;
    for (let i = 0; i < ns; i++) {
      const s = spec.spheres[i];
      if (s.x !== 0 || s.z !== 0 || (i > 0 && s.y < spec.spheres[i - 1].y)) axial = false;
      maxR = Math.max(maxR, s.r);
    }
    const b = {
      px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
      qx: 0, qy: 0, qz: 0, qw: 1, wx: 0, wy: 0, wz: 0,
      mass: spec.mass, invMass: 1 / spec.mass,
      I0: spec.inertia[0], I1: spec.inertia[1], I2: spec.inertia[2],
      spheres: spheres, sphereCount: ns, sw: new Float64Array(ns * 3), axial: axial, maxR: maxR,
      rim: spec.rim || null, bound: bound,
      mat: world._names.indexOf(spec.material),
      rimMat: world._names.indexOf(spec.rim && spec.rim.material || spec.material),
      canSleep: !!spec.canSleep, rollDamp: spec.rollDamp || 0,
      asleep: false, enabled: true, staticOnly: false, quiet: 0, touched: false,
      braces: [],   // this step's contacts on which the body rests against the static world
      // derived by refresh(): rotation matrix and world-frame inverse inertia
      r00: 1, r01: 0, r02: 0, r10: 0, r11: 1, r12: 0, r20: 0, r21: 0, r22: 1,
      ii00: 0, ii01: 0, ii02: 0, ii11: 0, ii12: 0, ii22: 0,
      ux: 0, uy: 0, uz: 0, // positional-correction pseudo velocity
    };
    refresh(b);
    world.bodies.push(b);
    return b;
  }

  function addBox(world, spec) {
    const box = {
      x0: spec.min[0], y0: spec.min[1], z0: spec.min[2],
      x1: spec.max[0], y1: spec.max[1], z1: spec.max[2],
      mat: world._names.indexOf(spec.material), muFor: spec.muFor || null, onTouch: spec.onTouch || null,
    };
    world.boxes.push(box);
    return box;
  }

  /** Rebuild rotation matrix, world inverse inertia and sphere positions from the state. */
  function refresh(b) {
    const x = b.qx, y = b.qy, z = b.qz, w = b.qw;
    const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - w * z), r02 = 2 * (x * z + w * y);
    const r10 = 2 * (x * y + w * z), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - w * x);
    const r20 = 2 * (x * z - w * y), r21 = 2 * (y * z + w * x), r22 = 1 - 2 * (x * x + y * y);
    b.r00 = r00; b.r01 = r01; b.r02 = r02; b.r10 = r10; b.r11 = r11; b.r12 = r12; b.r20 = r20; b.r21 = r21; b.r22 = r22;
    const a = 1 / b.I0, c = 1 / b.I1, d = 1 / b.I2;
    b.ii00 = r00 * r00 * a + r01 * r01 * c + r02 * r02 * d;
    b.ii01 = r00 * r10 * a + r01 * r11 * c + r02 * r12 * d;
    b.ii02 = r00 * r20 * a + r01 * r21 * c + r02 * r22 * d;
    b.ii11 = r10 * r10 * a + r11 * r11 * c + r12 * r12 * d;
    b.ii12 = r10 * r20 * a + r11 * r21 * c + r12 * r22 * d;
    b.ii22 = r20 * r20 * a + r21 * r21 * c + r22 * r22 * d;
    const s = b.spheres, sw = b.sw;
    for (let i = 0, j = 0; i < b.sphereCount; i++, j += 3) {
      const sx = s[i * 4], sy = s[i * 4 + 1], sz = s[i * 4 + 2];
      sw[j] = b.px + r00 * sx + r01 * sy + r02 * sz;
      sw[j + 1] = b.py + r10 * sx + r11 * sy + r12 * sz;
      sw[j + 2] = b.pz + r20 * sx + r21 * sy + r22 * sz;
    }
  }

  function wake(b) { b.asleep = false; b.quiet = 0; refresh(b); }

  function setMass(b, mass, inertia) {
    b.mass = mass; b.invMass = 1 / mass;
    b.I0 = inertia[0]; b.I1 = inertia[1]; b.I2 = inertia[2];
    refresh(b);
  }

  function sphereCenter(b, i, out) {
    out[0] = b.sw[i * 3]; out[1] = b.sw[i * 3 + 1]; out[2] = b.sw[i * 3 + 2];
    return out;
  }

  // ---- contact generation -------------------------------------------------

  function newContact(world) {
    const list = world._contacts;
    if (world._count === list.length) {
      list.push({
        a: null, b: null, box: null, ring: false, arriving: false, brace: false,
        nx: 0, ny: 0, nz: 0, depth: 0,
        rax: 0, ray: 0, raz: 0, rbx: 0, rby: 0, rbz: 0,
        mu: 0, rest: 0, fadeAbove: 0, target: 0, push: 0,
        t1x: 0, t1y: 0, t1z: 0, t2x: 0, t2y: 0, t2z: 0,
        kn: 0, k11: 0, k12: 0, k22: 0,
        jn: 0, j1: 0, j2: 0, jp: 0,
      });
    }
    return list[world._count++];
  }

  // Contact of body `a`, made there of material `mat`, with `b` or static `box` at world point p;
  // normal from b toward a.
  function addContact(world, a, mat, b, box, px, py, pz, nx, ny, nz, depth) {
    const c = newContact(world);
    c.a = a; c.b = b; c.box = box; c.ring = false;
    c.nx = nx; c.ny = ny; c.nz = nz; c.depth = depth;
    c.rax = px - a.px; c.ray = py - a.py; c.raz = pz - a.pz;
    if (b) { c.rbx = px - b.px; c.rby = py - b.py; c.rbz = pz - b.pz; }
    c.jn = 0; c.j1 = 0; c.j2 = 0; c.jp = 0;
    const other = b ? b.mat : box.mat;
    const k = mat * world._n + other;
    let mu = world._mu[k];
    if (box && box.onTouch && depth >= 0) box.onTouch(a);
    if (box && box.muFor) {
      const m = box.muFor(a);
      if (m !== undefined) mu = m;
    }
    c.mu = mu;
    c.rest = world._rest[k];
    c.fadeAbove = world._fade[k];
    a.touched = true;
    if (b) b.touched = true;
    return c;
  }

  function sphereVsBox(world, a, cx, cy, cz, r, box) {
    const qx = cx < box.x0 ? box.x0 : cx > box.x1 ? box.x1 : cx;
    const qy = cy < box.y0 ? box.y0 : cy > box.y1 ? box.y1 : cy;
    const qz = cz < box.z0 ? box.z0 : cz > box.z1 ? box.z1 : cz;
    const dx = cx - qx, dy = cy - qy, dz = cz - qz;
    const d2 = dx * dx + dy * dy + dz * dz;
    const rm = r + MARGIN;
    if (d2 > rm * rm) return;
    if (d2 > 1e-14) {
      const d = Math.sqrt(d2);
      addContact(world, a, a.mat, null, box, qx, qy, qz, dx / d, dy / d, dz / d, r - d);
      return;
    }
    // Centre inside the box: leave through the nearest face.
    let best = cx - box.x0, nx = -1, ny = 0, nz = 0;
    if (box.x1 - cx < best) { best = box.x1 - cx; nx = 1; }
    if (cy - box.y0 < best) { best = cy - box.y0; nx = 0; ny = -1; nz = 0; }
    if (box.y1 - cy < best) { best = box.y1 - cy; nx = 0; ny = 1; nz = 0; }
    if (cz - box.z0 < best) { best = cz - box.z0; nx = 0; ny = 0; nz = -1; }
    if (box.z1 - cz < best) { best = box.z1 - cz; nx = 0; ny = 0; nz = 1; }
    addContact(world, a, a.mat, null, box, cx + nx * best, cy + ny * best, cz + nz * best, nx, ny, nz, r + best);
  }

  // A pin rests on its base circle. Once it leans, the circle meets a surface at its lowest
  // point: that point and its neighbours at +-120 degrees give a single rocking point that
  // turns into a tripod as it comes upright. While it stands so nearly upright that the whole
  // circle is within contact reach (its rim's height spread under MARGIN), the circle is
  // represented evenly by FLAT_RIM_POINTS points instead: a tripod there would be oriented by
  // the body's yaw (or by round-off in the tilt), and a blow's response through the deck — the
  // friction and edge forces that hold the base back as the pin is struck — would depend on
  // which way the pin happened to be turned on its spot.
  function rimVsBoxes(world, a) {
    const rim = a.rim;
    const ax = a.r01, ay = a.r11, az = a.r21;            // pin axis (body +y) in world
    const cx = a.px + ax * rim.y, cy = a.py + ay * rim.y, cz = a.pz + az * rim.y;
    // Direction, within the base plane, that points most steeply downhill.
    let ux = ax * ay, uy = ay * ay - 1, uz = az * ay;
    let ul = Math.sqrt(ux * ux + uy * uy + uz * uz);     // sine of the lean (times cos, ~1 here)
    const flat = 2 * rim.r * ul < MARGIN;
    if (flat) { ux = a.r00; uy = a.r10; uz = a.r20; ul = 1; }  // any direction in the base plane
    ux /= ul; uy /= ul; uz /= ul;
    const wx = ay * uz - az * uy, wy = az * ux - ax * uz, wz = ax * uy - ay * ux; // axis x u
    const n = flat ? FLAT_RIM_POINTS : 3;
    for (let k = 0; k < n; k++) {
      const t = 2 * Math.PI * k / n, co = Math.cos(t), si = Math.sin(t);
      const px = cx + rim.r * (co * ux + si * wx);
      const py = cy + rim.r * (co * uy + si * wy);
      const pz = cz + rim.r * (co * uz + si * wz);
      for (let i = 0; i < world.boxes.length; i++) {
        const box = world.boxes[i];
        if (px < box.x0 || px > box.x1 || pz < box.z0 || pz > box.z1) continue;
        if (py >= box.y1 + MARGIN || py < box.y1 - RIM_CATCH) continue;
        addContact(world, a, a.rimMat, null, box, px, py, pz, 0, 1, 0, box.y1 - py).ring = flat;
      }
    }
  }

  function bodyVsBoxes(world, a) {
    const R = a.bound;
    for (let i = 0; i < world.boxes.length; i++) {
      const box = world.boxes[i];
      if (a.px + R < box.x0 || a.px - R > box.x1 || a.py + R < box.y0 || a.py - R > box.y1 ||
          a.pz + R < box.z0 || a.pz - R > box.z1) continue;
      for (let s = 0; s < a.sphereCount; s++) {
        sphereVsBox(world, a, a.sw[s * 3], a.sw[s * 3 + 1], a.sw[s * 3 + 2], a.spheres[s * 4 + 3], box);
      }
    }
    if (a.rim) rimVsBoxes(world, a);
  }

  function bodyVsBody(world, a, b) {
    const dx = a.px - b.px, dy = a.py - b.py, dz = a.pz - b.pz, R = a.bound + b.bound;
    if (dx * dx + dy * dy + dz * dz > R * R) return;
    let hit = false;
    if (a.axial && !b.axial) { const t = a; a = b; b = t; }
    // With b an axial stack, a sphere of a can only touch b's spheres whose height on b's axis
    // is within reach of its own; the rest are skipped without a distance test.
    const bx = b.r01, by = b.r11, bz = b.r21, reach = b.maxR + MARGIN;
    for (let i = 0; i < a.sphereCount; i++) {
      const ax = a.sw[i * 3], ay = a.sw[i * 3 + 1], az = a.sw[i * 3 + 2], ar = a.spheres[i * 4 + 3];
      let lo = 0, hi = b.sphereCount;
      if (b.axial) {
        const fx = ax - b.px, fy = ay - b.py, fz = az - b.pz, t = fx * bx + fy * by + fz * bz;
        const lim = ar + reach, rho2 = fx * fx + fy * fy + fz * fz - t * t;
        if (rho2 > lim * lim) continue;
        while (lo < hi && b.spheres[lo * 4 + 1] < t - lim) lo++;
        while (hi > lo && b.spheres[(hi - 1) * 4 + 1] > t + lim) hi--;
      }
      // One contact per sphere of a: where it overlaps several neighbouring spheres of b it is
      // touching one smooth surface, and the deepest overlap stands for it.
      let best = -1, bestDepth = -Infinity;
      for (let j = lo; j < hi; j++) {
        const ex = ax - b.sw[j * 3], ey = ay - b.sw[j * 3 + 1], ez = az - b.sw[j * 3 + 2];
        const rr = ar + b.spheres[j * 4 + 3], rm = rr + MARGIN;
        const d2 = ex * ex + ey * ey + ez * ez;
        if (d2 >= rm * rm || d2 < 1e-14) continue;
        const depth = rr - Math.sqrt(d2);
        if (depth > bestDepth) { bestDepth = depth; best = j; }
      }
      if (best < 0) continue;
      const ex = ax - b.sw[best * 3], ey = ay - b.sw[best * 3 + 1], ez = az - b.sw[best * 3 + 2];
      const d = Math.sqrt(ex * ex + ey * ey + ez * ez), nx = ex / d, ny = ey / d, nz = ez / d;
      const back = b.spheres[best * 4 + 3] - bestDepth / 2;
      addContact(world, a, a.mat, b, null, b.sw[best * 3] + nx * back, b.sw[best * 3 + 1] + ny * back, b.sw[best * 3 + 2] + nz * back,
        nx, ny, nz, bestDepth);
      hit = true;
    }
    if (a.rim && baseVsSpheres(world, a, b)) hit = true;
    if (b.rim && baseVsSpheres(world, b, a)) hit = true;
    // A sleeping body is woken only by a partner that is really moving. Two bodies at
    // rest against each other (deadwood leaning on a standing pin) would otherwise wake
    // each other in turn for ever and the deck would never come to rest.
    if (hit) {
      if (a.asleep && moving(b)) wake(a);
      if (b.asleep && moving(a)) wake(b);
    }
  }

  // The flat base of body `a` against the spheres of body `b`. The sphere stack is rounded off
  // above the base, so on its own it leaves the base's outer edge out of reach: a tumbling pin's
  // base driven into another pin's belly met it late and on too short a lever. The base is a
  // disc; a sphere touches either its face (centre below the base) or its edge (centre beside it).
  // Spheres whose centre is inside the body (above the base, within its radius) are left to the
  // sphere stack.
  function baseVsSpheres(world, a, b) {
    const rim = a.rim, ax = a.r01, ay = a.r11, az = a.r21;
    const cx = a.px + ax * rim.y, cy = a.py + ay * rim.y, cz = a.pz + az * rim.y;
    let hit = false;
    for (let j = 0; j < b.sphereCount; j++) {
      const sx = b.sw[j * 3], sy = b.sw[j * 3 + 1], sz = b.sw[j * 3 + 2], r = b.spheres[j * 4 + 3];
      const dx = sx - cx, dy = sy - cy, dz = sz - cz;
      const h = dx * ax + dy * ay + dz * az;                      // height of the centre above the base plane
      if (h > r + MARGIN) continue;
      let qx = dx - h * ax, qy = dy - h * ay, qz = dz - h * az;   // its offset within the base plane
      const rho = Math.sqrt(qx * qx + qy * qy + qz * qz);
      if (rho <= rim.r && h > 0) continue;
      if (rho > rim.r) { const s = rim.r / rho; qx *= s; qy *= s; qz *= s; }
      const px = cx + qx, py = cy + qy, pz = cz + qz;           // nearest point of the disc
      const ex = px - sx, ey = py - sy, ez = pz - sz, d2 = ex * ex + ey * ey + ez * ez;
      const rm = r + MARGIN;
      if (d2 >= rm * rm || d2 < 1e-14) continue;
      const d = Math.sqrt(d2);
      addContact(world, a, a.mat, b, null, px, py, pz, ex / d, ey / d, ez / d, r - d);
      hit = true;
    }
    return hit;
  }

  function moving(b) {
    return !b.asleep && b.vx * b.vx + b.vy * b.vy + b.vz * b.vz +
      b.bound * b.bound * (b.wx * b.wx + b.wy * b.wy + b.wz * b.wz) > WAKE_SPEED_SQ;
  }

  // ---- solver -------------------------------------------------------------

  // K * dir for one body at lever arm r: how much the contact point's velocity
  // changes per unit impulse along dir, added into K. Scratch results live in typed arrays, not in
  // closure variables: a double held in a closure is boxed, a heap allocation on every write.
  const K = new Float64Array(3);
  function addResponse(b, rx, ry, rz, dx, dy, dz) {
    const cx = ry * dz - rz * dy, cy = rz * dx - rx * dz, cz = rx * dy - ry * dx;    // r x dir
    const ax = b.ii00 * cx + b.ii01 * cy + b.ii02 * cz;
    const ay = b.ii01 * cx + b.ii11 * cy + b.ii12 * cz;
    const az = b.ii02 * cx + b.ii12 * cy + b.ii22 * cz;
    K[0] += b.invMass * dx + ay * rz - az * ry;
    K[1] += b.invMass * dy + az * rx - ax * rz;
    K[2] += b.invMass * dz + ax * ry - ay * rx;
  }

  function applyImpulse(b, rx, ry, rz, jx, jy, jz) {
    b.vx += jx * b.invMass; b.vy += jy * b.invMass; b.vz += jz * b.invMass;
    const cx = ry * jz - rz * jy, cy = rz * jx - rx * jz, cz = rx * jy - ry * jx;
    b.wx += b.ii00 * cx + b.ii01 * cy + b.ii02 * cz;
    b.wy += b.ii01 * cx + b.ii11 * cy + b.ii12 * cz;
    b.wz += b.ii02 * cx + b.ii12 * cy + b.ii22 * cz;
  }

  // Relative velocity of a over b at the contact point, in U.
  const U = new Float64Array(3);
  function relativeVelocity(c) {
    const a = c.a, b = c.b;
    U[0] = a.vx + a.wy * c.raz - a.wz * c.ray;
    U[1] = a.vy + a.wz * c.rax - a.wx * c.raz;
    U[2] = a.vz + a.wx * c.ray - a.wy * c.rax;
    if (b) {
      U[0] -= b.vx + b.wy * c.rbz - b.wz * c.rby;
      U[1] -= b.vy + b.wz * c.rbx - b.wx * c.rbz;
      U[2] -= b.vz + b.wx * c.rby - b.wy * c.rbx;
    }
  }

  // How the bodies answer an impulse at this contact: the velocity it makes there per unit
  // of impulse, along the normal (kn) and in the tangent plane (k11, k12, k22).
  function respond(c) {
    K[0] = K[1] = K[2] = 0;
    addResponse(c.a, c.rax, c.ray, c.raz, c.nx, c.ny, c.nz);
    if (c.b) addResponse(c.b, c.rbx, c.rby, c.rbz, c.nx, c.ny, c.nz);
    c.kn = K[0] * c.nx + K[1] * c.ny + K[2] * c.nz;

    K[0] = K[1] = K[2] = 0;
    addResponse(c.a, c.rax, c.ray, c.raz, c.t1x, c.t1y, c.t1z);
    if (c.b) addResponse(c.b, c.rbx, c.rby, c.rbz, c.t1x, c.t1y, c.t1z);
    c.k11 = K[0] * c.t1x + K[1] * c.t1y + K[2] * c.t1z;
    c.k12 = K[0] * c.t2x + K[1] * c.t2y + K[2] * c.t2z;
    K[0] = K[1] = K[2] = 0;
    addResponse(c.a, c.rax, c.ray, c.raz, c.t2x, c.t2y, c.t2z);
    if (c.b) addResponse(c.b, c.rbx, c.rby, c.rbz, c.t2x, c.t2y, c.t2z);
    c.k22 = K[0] * c.t2x + K[1] * c.t2y + K[2] * c.t2z;
  }

  function prepare(world, c, dt) {
    const a = c.a, b = c.b, nx = c.nx, ny = c.ny, nz = c.nz;
    // Any orthonormal tangent pair will do.
    let t1x, t1y, t1z;
    if (Math.abs(ny) > 0.7) { t1x = 1 - nx * nx; t1y = -nx * ny; t1z = -nx * nz; }
    else { t1x = -ny * nx; t1y = 1 - ny * ny; t1z = -ny * nz; }
    const l = Math.sqrt(t1x * t1x + t1y * t1y + t1z * t1z);
    t1x /= l; t1y /= l; t1z /= l;
    const t2x = ny * t1z - nz * t1y, t2y = nz * t1x - nx * t1z, t2z = nx * t1y - ny * t1x;
    c.t1x = t1x; c.t1y = t1y; c.t1z = t1z; c.t2x = t2x; c.t2y = t2y; c.t2z = t2z;
    respond(c);

    relativeVelocity(c);
    const vn = U[0] * nx + U[1] * ny + U[2] * nz;
    c.arriving = vn < -REST_THRESHOLD;   // closing fast before anything this step has acted on it
    c.brace = !b && c.depth >= 0 && !c.arriving;
    if (c.brace) a.braces.push(c);
    if (c.depth < 0) {
      // Not touching yet: let the gap close this step, no faster (a resting body stays put);
      // a real impact is left to the step in which it happens, so that it bounces.
      c.target = c.arriving ? -Infinity : c.depth / dt;
      c.push = 0;
      return;
    }
    c.target = 0;
    c.push = Math.min(MAX_PUSH_SPEED, Math.max(0, c.depth - SLOP) * PUSH_RATE / dt);
    if (vn < -IMPACT_THRESHOLD) {
      world.impacts.push({
        a: a, b: b, box: c.box, speed: -vn,
        x: a.px + c.rax, y: a.py + c.ray, z: a.pz + c.raz,
      });
    }
  }

  function solveContact(c) {
    const a = c.a, b = c.b, nx = c.nx, ny = c.ny, nz = c.nz;

    relativeVelocity(c);
    let dj = (c.target - (U[0] * nx + U[1] * ny + U[2] * nz)) / c.kn;
    const jn = Math.max(0, c.jn + dj);
    dj = jn - c.jn; c.jn = jn;
    if (dj !== 0) {
      applyImpulse(a, c.rax, c.ray, c.raz, dj * nx, dj * ny, dj * nz);
      if (b) applyImpulse(b, c.rbx, c.rby, c.rbz, -dj * nx, -dj * ny, -dj * nz);
    }

    // Friction: the impulse that would stop the slip outright, clamped to the cone.
    relativeVelocity(c);
    const u1 = U[0] * c.t1x + U[1] * c.t1y + U[2] * c.t1z, u2 = U[0] * c.t2x + U[1] * c.t2y + U[2] * c.t2z;
    const det = c.k11 * c.k22 - c.k12 * c.k12;
    let j1 = c.j1 - (c.k22 * u1 - c.k12 * u2) / det;
    let j2 = c.j2 - (c.k11 * u2 - c.k12 * u1) / det;
    const limit = c.mu * c.jn, mag = Math.sqrt(j1 * j1 + j2 * j2);
    if (mag > limit) { const s = mag > 0 ? limit / mag : 0; j1 *= s; j2 *= s; }
    const d1 = j1 - c.j1, d2 = j2 - c.j2;
    c.j1 = j1; c.j2 = j2;
    const fx = d1 * c.t1x + d2 * c.t2x, fy = d1 * c.t1y + d2 * c.t2y, fz = d1 * c.t1z + d2 * c.t2z;
    applyImpulse(a, c.rax, c.ray, c.raz, fx, fy, fz);
    if (b) applyImpulse(b, c.rbx, c.rby, c.rbz, -fx, -fy, -fz);
  }

  // Order the first `count` contacts by depth, deepest first (insertion sort: the list is short).
  function deepestFirst(contacts, count) {
    for (let i = 1; i < count; i++) {
      const c = contacts[i];
      let j = i - 1;
      for (; j >= 0 && contacts[j].depth < c.depth; j--) contacts[j + 1] = contacts[j];
      contacts[j + 1] = c;
    }
  }

  // One impact. If the surfaces at this contact are closing faster than REST_THRESHOLD,
  // bounce them apart with the pair's restitution and friction, there and then, and say so.
  // The impulse is spent here: resting contact afterwards starts from nothing, so it can
  // only push the bodies apart, never take the bounce back.
  // Whatever the two bodies were resting on in the static world braces them through the blow
  // (see hold). A brace that is itself found closing, driven by an impact on some other body,
  // stops the body there and gives nothing back.
  function strike(c) {
    return c.depth >= 0 && blow(c, REST_THRESHOLD, BRACED_ITERATIONS);
  }

  // Stop a struck body sinking into what it rests on. A support in the static world is stiff
  // and already loaded: it answers within the blow, so the body stays where it is and the
  // striker rebounds as from the body and its support together, while the support itself
  // returns nothing (a pin standing flat does not hop; one lying on the deck is an anvil).
  function hold(braces) {
    for (let i = 0; i < braces.length; i++) blow(braces[i], 0, 1);
  }

  // If contact c is closing faster than `threshold`, drive it in at most `passes` passes to the
  // speed it should part at (none for a brace), holding the braces of its bodies after each
  // pass, and say whether it was. Only ever pushes; what it pushes is spent.
  // A base standing flat is struck where its circle is closing fastest, wherever on the
  // circle that is; the evenly spaced points it rests on (c.ring) only say it is down.
  function blow(c, threshold, passes) {
    const rx = c.rax, ry = c.ray, rz = c.raz;
    if (c.ring) aimAtFastestRimPoint(c);
    relativeVelocity(c);
    const vn = U[0] * c.nx + U[1] * c.ny + U[2] * c.nz;
    const hit = vn < -threshold;
    if (hit) {
      if (c.ring) respond(c);
      const fade = c.fadeAbove > 0 && -vn > c.fadeAbove ? Math.pow(c.fadeAbove / -vn, 0.25) : 1;
      c.target = c.brace ? 0 : -c.rest * vn * fade;
      for (let it = 1; it <= passes; it++) {
        solveContact(c);
        if (!c.brace) { hold(c.a.braces); if (c.b) hold(c.b.braces); }
        if (it < STRIKE_ITERATIONS) continue;
        relativeVelocity(c);
        if (c.target - (U[0] * c.nx + U[1] * c.ny + U[2] * c.nz) < BOUNCE_TOLERANCE) break;
      }
      c.target = 0; c.jn = 0; c.j1 = 0; c.j2 = 0;
    }
    if (c.ring) {
      c.rax = rx; c.ray = ry; c.raz = rz;
      if (hit) respond(c);
    }
    return hit;
  }

  // Move a flat base's contact to the point of its rim that approaches the surface fastest:
  // normal speed along the rim is const + r d.(n x w) for the unit direction d in the base
  // plane, least where d points against the in-plane part of n x w. With no such part (no
  // tumble) every point closes alike and the contact stays where it is.
  function aimAtFastestRimPoint(c) {
    const a = c.a, rim = a.rim, ax = a.r01, ay = a.r11, az = a.r21;
    let gx = c.ny * a.wz - c.nz * a.wy, gy = c.nz * a.wx - c.nx * a.wz, gz = c.nx * a.wy - c.ny * a.wx;
    const along = gx * ax + gy * ay + gz * az;
    gx -= along * ax; gy -= along * ay; gz -= along * az;
    const l = Math.sqrt(gx * gx + gy * gy + gz * gz);
    if (l < 1e-9) return;
    const k = -rim.r / l;
    c.rax = ax * rim.y + k * gx; c.ray = ay * rim.y + k * gy; c.raz = az * rim.y + k * gz;
  }

  // Penetration is removed by a separate, linear-only "push" velocity that is
  // applied to positions and then discarded, so overlap never turns into energy.
  function solvePush(c) {
    if (c.push === 0) return;
    const a = c.a, b = c.b;
    let un = a.ux * c.nx + a.uy * c.ny + a.uz * c.nz;
    let w = a.invMass;
    if (b) { un -= b.ux * c.nx + b.uy * c.ny + b.uz * c.nz; w += b.invMass; }
    let dj = (c.push - un) / w;
    const jp = Math.max(0, c.jp + dj);
    dj = jp - c.jp; c.jp = jp;
    a.ux += dj * a.invMass * c.nx; a.uy += dj * a.invMass * c.ny; a.uz += dj * a.invMass * c.nz;
    if (b) { b.ux -= dj * b.invMass * c.nx; b.uy -= dj * b.invMass * c.ny; b.uz -= dj * b.invMass * c.nz; }
  }

  function integrate(b, dt) {
    b.px += (b.vx + b.ux) * dt; b.py += (b.vy + b.uy) * dt; b.pz += (b.vz + b.uz) * dt;
    b.ux = b.uy = b.uz = 0;

    // Rotate at constant angular MOMENTUM, not constant angular velocity: the
    // spin axis of an asymmetric body then wanders through the body exactly as
    // Euler's equations say (this is what makes a bowling ball's track flare).
    const wbx = b.r00 * b.wx + b.r10 * b.wy + b.r20 * b.wz;
    const wby = b.r01 * b.wx + b.r11 * b.wy + b.r21 * b.wz;
    const wbz = b.r02 * b.wx + b.r12 * b.wy + b.r22 * b.wz;
    const lbx = b.I0 * wbx, lby = b.I1 * wby, lbz = b.I2 * wbz;
    const Lx = b.r00 * lbx + b.r01 * lby + b.r02 * lbz;
    const Ly = b.r10 * lbx + b.r11 * lby + b.r12 * lbz;
    const Lz = b.r20 * lbx + b.r21 * lby + b.r22 * lbz;

    // Midpoint rule: turn by the angular velocity half a step ahead (from
    // Euler's equation in the body frame), which keeps energy drift second order.
    const h = 0.5 * dt;
    const mbx = wbx - h * (wby * lbz - wbz * lby) / b.I0;
    const mby = wby - h * (wbz * lbx - wbx * lbz) / b.I1;
    const mbz = wbz - h * (wbx * lby - wby * lbx) / b.I2;
    const mx = b.r00 * mbx + b.r01 * mby + b.r02 * mbz;
    const my = b.r10 * mbx + b.r11 * mby + b.r12 * mbz;
    const mz = b.r20 * mbx + b.r21 * mby + b.r22 * mbz;
    const w = Math.sqrt(mx * mx + my * my + mz * mz);
    if (w > 1e-9) {
      const half = 0.5 * w * dt, s = Math.sin(half) / w, cw = Math.cos(half);
      const dx = mx * s, dy = my * s, dz = mz * s;
      const x = b.qx, y = b.qy, z = b.qz, q = b.qw;
      const nx = dx * q + cw * x + dy * z - dz * y;
      const ny = dy * q + cw * y + dz * x - dx * z;
      const nz = dz * q + cw * z + dx * y - dy * x;
      const nw = cw * q - dx * x - dy * y - dz * z;
      const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
      b.qx = nx * l; b.qy = ny * l; b.qz = nz * l; b.qw = nw * l;
    }
    refresh(b);
    b.wx = b.ii00 * Lx + b.ii01 * Ly + b.ii02 * Lz;
    b.wy = b.ii01 * Lx + b.ii11 * Ly + b.ii12 * Lz;
    b.wz = b.ii02 * Lx + b.ii12 * Ly + b.ii22 * Lz;
  }

  function step(world, dt) {
    const bodies = world.bodies;
    world._count = 0;
    world.impacts.length = 0;

    for (let i = 0; i < bodies.length; i++) { bodies[i].touched = false; bodies[i].braces.length = 0; }
    // Body pairs first: a sleeper struck this step wakes here, and must then get its
    // floor contacts and gravity in this same step. (Generating box contacts in the
    // same pass let a pin woken by a body later in the list take the whole impact
    // with no floor under it, so the outcome depended on the order of the bodies.)
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      if (!a.enabled || a.staticOnly) continue;
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        if (b.enabled && !b.staticOnly && !(a.asleep && b.asleep)) bodyVsBody(world, a, b);
      }
    }
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (!b.enabled || b.asleep) continue;
      b.vy += world.gravity * dt;
      bodyVsBoxes(world, b);
    }

    const contacts = world._contacts, count = world._count;
    for (let i = 0; i < count; i++) prepare(world, contacts[i], dt);
    // Impacts, one after another, until nothing is closing fast any more: a blow that drives a
    // body into another (a pin pinched between two others) makes a second impact, which bounces
    // with its own restitution. Deepest first: the deeper overlap began earlier, so the blow
    // comes before what it causes.
    deepestFirst(contacts, count);
    for (let sweep = 0; sweep < IMPACT_SWEEPS; sweep++) {
      let any = false;
      for (let i = 0; i < count; i++) if (strike(contacts[i])) any = true;
      if (!any) break;
    }
    for (let it = 0; it < ITERATIONS; it++) {
      for (let i = 0; i < count; i++) solveContact(contacts[i]);
    }
    for (let it = 0; it < 3; it++) {
      for (let i = 0; i < count; i++) solvePush(contacts[i]);
    }

    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (!b.enabled) continue;
      if (b.asleep) { b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0; continue; }   // a sleeper takes no impulse home
      if (b.touched && b.rollDamp) {
        const k = Math.max(0, 1 - b.rollDamp * dt);
        b.wx *= k; b.wy *= k; b.wz *= k;
      }
      integrate(b, dt);
      if (!b.canSleep) continue;
      const rw = b.bound * b.bound * (b.wx * b.wx + b.wy * b.wy + b.wz * b.wz);
      if (b.touched && b.vx * b.vx + b.vy * b.vy + b.vz * b.vz + rw < SLEEP_SPEED_SQ) {
        b.quiet += dt;
        if (b.quiet > SLEEP_TIME) { b.asleep = true; b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0; }
      } else {
        b.quiet = 0;
      }
    }
  }

  return { applyImpulse, createWorld: createWorld, wake: wake, setMass: setMass, sphereCenter: sphereCenter };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Rigid;

/*
 * hand.js — the player's hand: a glove that holds a bowling ball the way a bowler does.
 *
 *   const hand = buildHand(THREE, "left" | "right");
 *   hand.mesh                 a Group; pose it with the WebXR grip-space pose
 *   hand.setHolding(bool)     gripping the ball, or open and empty
 *
 * Built in grip space (WebXR): -Z along the handle toward the thumb, -Y from
 * wrist to knuckles, the palm facing -X on a right hand (+X on a left, which is
 * the right one mirrored).
 *
 * Holding, the palm lies flat on the ball where release.js holds it, the middle
 * and ring fingers and the thumb go into the holes balls.js drills, the other
 * two fingers spread on the cover, and a cuff runs back up the forearm: a firm
 * wrist behind the ball, which is what a bowler sees at their own side. Empty,
 * it is an open hand with a coloured palm, so which way the palm faces still
 * reads in the corner of the eye. Two draw calls, one shown at a time.
 */
import { createBatch } from "./merge.js";

const BALL_R = LaneSpec.BALL_RADIUS;

export function buildHand(THREE, side) {
  // Lit a little from within, so the glove reads in a dim alley.
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x161a2a });
  const BACK = new THREE.Color(0x7f93c8), PAD = new THREE.Color(0x35d0bd), THUMB = new THREE.Color(0xffc934), CUFF = new THREE.Color(0x4a5478);
  const V = function (x, y, z) { return new THREE.Vector3(x, y, z); };
  const up = V(0, 1, 0), m = new THREE.Matrix4(), q = new THREE.Quaternion(), capsules = new Map();

  // A capsule of radius r from a to b, into a batch.
  function limb(batch, a, b, r, color) {
    const length = a.distanceTo(b), key = r.toFixed(4) + ":" + length.toFixed(4);
    if (!capsules.has(key)) capsules.set(key, new THREE.CapsuleGeometry(r, length, 3, 8));
    q.setFromUnitVectors(up, b.clone().sub(a).normalize());
    m.compose(a.clone().add(b).multiplyScalar(0.5), q, V(1, 1, 1));
    batch.add(capsules.get(key), material, m, color);
  }
  // The palm: a flattened ellipsoid at `at`, `normal` out of its back, `along` toward the fingers; its inner face a coloured pad.
  function palm(batch, at, normal, along) {
    const g = new THREE.SphereGeometry(1, 16, 10);
    g.applyMatrix4(m.makeBasis(normal, along, normal.clone().cross(along)).scale(V(0.016, 0.052, 0.045)).setPosition(at));
    g.computeVertexNormals();
    const colors = [], n = g.attributes.normal;
    for (let i = 0; i < n.count; i++) {
      const c = -(n.getX(i) * normal.x + n.getY(i) * normal.y + n.getZ(i) * normal.z) > 0.3 ? PAD : BACK;
      colors.push(c.r, c.g, c.b);
    }
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    batch.add(g, material);
  }
  const forearm = function (batch, wrist) { limb(batch, wrist, wrist.clone().add(V(0, 0.085, 0)), 0.025, CUFF); };

  // ---- holding (a right hand): everything is placed on the ball ----
  const centre = V.apply(null, Release.ballCenter([0, 0, 0], [0, 0, 0, 1], "right", [0, 0, 0]));
  const out = centre.clone().negate().normalize(), tips = V(0, -1, 0), across = V(0, 0, 1);
  // A point on the ball `a` rad toward the fingertips and `b` rad across (+ toward the little finger)
  // from the middle of the grip, `lift` m off the cover (negative: down a hole).
  const spot = function (a, b, lift) {
    const r = Math.hypot(a, b) || 1e-9, k = Math.sin(r) / r;
    return centre.clone().addScaledVector(out, (BALL_R + lift) * Math.cos(r)).addScaledVector(tips, (BALL_R + lift) * a * k).addScaledVector(across, (BALL_R + lift) * b * k);
  };
  const D = Balls.DRILLING, IN_HOLE = -0.03, KNUCKLES = 0.38;
  const holding = createBatch(THREE);
  palm(holding, spot(-0.05, 0, 0.008), out, tips);
  // [across at the knuckle, across at the tip, how far round the ball the tip reaches]: index and little finger lie on the cover.
  for (const f of [[-0.30, -0.42, 1.02], [0.29, 0.42, 0.88]]) {
    const mid = spot((KNUCKLES + f[2]) / 2, (f[0] + f[1]) / 2, 0.009);
    limb(holding, spot(KNUCKLES, f[0], 0.009), mid, 0.0088, BACK);
    limb(holding, mid, spot(f[2], f[1], 0.008), 0.008, BACK);
  }
  // Middle and ring finger: over the cover, then down their holes.
  for (const s of [-1, 1]) {
    const bend = spot(D.fingers - D.fingerHole, s * D.between, 0.012);
    limb(holding, spot(KNUCKLES, s * 0.10, 0.01), bend, 0.0088, BACK);
    limb(holding, bend, spot(D.fingers, s * D.between, IN_HOLE), 0.0082, BACK);
  }
  // Thumb: from the side of the palm's heel across to its hole on the midline.
  const thumbBend = spot(-D.thumb + 0.06, -D.thumbHole - 0.1, 0.014);
  const closedThumb = createBatch(THREE), liftedThumb = createBatch(THREE);
  const base = spot(-0.16, -0.42, 0.012);
  limb(closedThumb, base, thumbBend, 0.0105, THUMB);
  limb(closedThumb, thumbBend, spot(-D.thumb, 0, IN_HOLE), 0.0098, THUMB);
  const high = spot(-.38, -.51, .023);
  limb(liftedThumb, base, high, .0105, THUMB);
  limb(liftedThumb, high, spot(-.55, -.42, .028), .0098, THUMB);
  forearm(holding, V(0.006, 0.055, 0));

  // ---- empty: an open hand, fingers a little curled toward the palm ----
  const open = createBatch(THREE);
  palm(open, V(0.004, -0.004, 0), V(1, 0, 0), tips);
  for (const f of [[-0.031, 0.94], [-0.011, 1], [0.010, 0.95], [0.029, 0.8]]) {      // [z at the knuckle, length]
    const z = f[0], joint = V(-0.004, -0.05 - 0.042 * f[1], z * 1.1);
    limb(open, V(0.004, -0.05, z), joint, 0.0088, BACK);
    limb(open, joint, V(-0.02, -0.05 - 0.075 * f[1], z * 1.15), 0.008, BACK);
  }
  limb(open, V(0, 0.022, -0.04), V(-0.012, -0.008, -0.07), 0.0105, THUMB);
  limb(open, V(-0.012, -0.008, -0.07), V(-0.024, -0.036, -0.084), 0.0098, THUMB);
  forearm(open, V(0.006, 0.055, 0));

  const group = new THREE.Group(), gripping = new THREE.Group(), empty = new THREE.Group();
  holding.build(gripping); open.build(empty);
  const [closed] = closedThumb.build(gripping), [lifted] = liftedThumb.build(gripping);
  group.add(gripping, empty);
  gripping.visible = false;
  if (side === "left") group.scale.x = -1;
  return { mesh: group, setHolding(on, thumbUp) {
    gripping.visible = on; empty.visible = !on;
    closed.visible = !thumbUp; lifted.visible = thumbUp;
  } };
}

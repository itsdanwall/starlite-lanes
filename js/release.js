/*
 * release.js — from a tracked hand to a bowling ball leaving it.
 *
 * The problem: a Touch controller weighs 150 g, a ball 7 kg. Nothing in the
 * hand resists the swing, the ball's weight is not there to pull it off the
 * thumb at the bottom of the arc, and tracking is worst exactly when the hand
 * is fastest or behind the body. This module is the one place that decides
 * how to turn that motion into a believable release. The decisions:
 *
 *  - The ball sits where a firm wrist holds it: flat against the palm, its
 *    centre straight out from it, so with the arm hanging the hand is behind
 *    the ball. As the thumb clears it starts to pivot off the fingertips.
 *  - What the ball does is read from the WRIST, not from the controller: a
 *    seven-kilogram ball is carried by the arm, so flicking or turning the
 *    hand moves the controller sideways without throwing a real ball sideways.
 *  - Direction is what the player means: the heading the arm has been swinging
 *    along over the last ~120 ms (most of a metre of travel), not the hand's
 *    sideways jiggle in the last frame. Speed is read over a short window at
 *    the bottom of the swing, where the ball comes off the hand — letting go a
 *    little late lofts the ball, it does not throw it upward.
 *  - Both come from one weighted fit of the wrist's path to everything the
 *    runtime says: positions, and the pose's own velocities where the browser
 *    reports them (the Quest does; nothing depends on them). Tracking is
 *    distrusted where it should be: poses marked emulated (the controller out
 *    of the cameras' view behind the body), the dead-reckoned stretch before
 *    a jump in the track, and the few frames after the cameras find the
 *    controller again. A jump moves where the hand is, not how it moves, so
 *    each stretch between jumps gets its own offset in the fit.
 *  - Ball speed is the arm's speed carried out to the ball's centre (about a
 *    fifth faster than the wrist), softly capped by the ball's weight: nobody
 *    swings 16 lb at 30 mph, whatever they do with a weightless controller.
 *  - Palm angle and turn through the shot set the spin axis. FingerLift
 *    integrates the opposing thumb and fingertip loads over the last 50 ms.
 *    Snap, speed and support set the effort. In Roll off the two control
 *    edges constrain the thumb clearance time. Sample position and orientation
 *    at separation so the solver inherits the held ball's marked surface.
 *  - The ball leaves from where the hand is, and falls as a ball falls. Let go
 *    standing upright, at hip height, it is lofted a couple of metres and lands
 *    with a thud, as it would in an alley; nothing here lowers it or softens
 *    that (an earlier version glided it down to the lane in an eighth of a
 *    second, which looked like the ball being pulled out of the hand).
 *
 * Interface
 *   Release.ballCenter(pos, quat, hand, out)   where the ball sits for a grip pose
 *       pos [x,y,z], quat [x,y,z,w]: the WebXR grip-space pose; hand: "right" | "left"
 *   Release.createTracker()                    -> tracker
 *   Release.track(tracker, t, pos, quat, hand, motion?)
 *       record one frame of the holding hand (t in seconds). motion, all optional:
 *       { linearVelocity [x,y,z] m/s, angularVelocity [x,y,z] rad/s, emulated: bool } as XRPose has them
 *   Release.reset(tracker)
 *   Release.ready(tracker, t, opened = t)      -> true if the hand was seen well enough lately to read a
 *       release at time t (seconds). If the trigger opens while it is not, keep tracking and compute
 *       once it is. Cancel after Release.WAIT seconds to exclude the follow-through.
 *   Release.compute(tracker, { hand, twoHanded, mass, radius, opened?, thumbLead?, ball?, inHand? })
 *       opened is the trigger opening time in seconds, defaulting to the last pose.
 *       -> { x,y,z, vx,vy,vz, wx,wy,wz }  the ball's state (centre, m, m/s, rad/s) as it leaves the
 *          hand. Zero velocity if there is too little recent motion.
 *   Release.spinAxis(quat, hand, out)          unit axis a ball let go straight down the lane (-z) from this
 *       grip orientation would roll about, before any turn or snap -> out: what to show in the hand
 */
const Release = (function () {
  "use strict";

  const PIVOT = 0.075;            // m from the grip origin toward the forearm: about the wrist
  const RADIUS = (typeof LaneSpec !== "undefined" ? LaneSpec : require("./lanespec.js")).BALL_RADIUS;
  const HOLD = RADIUS + 0.012;    // radius plus the distance from grip origin to the cover
  const SPEED_WINDOW = 0.075;     // s of history the speed fit uses
  const DIR_WINDOW = 0.12;        // s of history the heading uses
  const PEAK_WINDOW = 0.05;       // s before letting go in which the bottom of the swing is looked for
  const SPIN_WINDOW = 0.045;      // s over which hand rotation is averaged
  const KEEP = 0.45;              // s of history retained
  const JUMP = 0.018;             // m off the track's own extrapolation that counts as a tracking jump
  const REFOUND = 0.02;           // m: a jump this big is the cameras finding a lost controller
  const SETTLE = 0.03;            // s after that before the track is trusted again
  const LET_GO = 0.45;           // trigger or grip opening, before the hand is fully open
  const FRESH = 0.035;            // s: a release needs a pose at least this recent
  const STALE = 0.1;              // s without a pose after which the motion is unknown
  const GAIN = 1.24;              // ball-centre speed per (fitted) wrist speed, for an arm swinging from the shoulder
  const CAP = 9.8;                // m/s a 15 lb ball approaches however wild the swing (~22 mph)
  const MAX_RISE = 0.10, MAX_DROP = 0.35;   // limits on vertical speed, as a fraction of forward speed
  const DEAD = 5, FULL = 90;                // degrees: palm angle read as no rotation / as full side roll
  const BACKUP_DEAD = 20, BACKUP_MAX = 40;  // reverse rotation takes a deliberate turn, and is limited
  const TURN_TIME = 0.015;                  // s of turning-through that counts as hand position
  const TILT = 2.2, MAX_TILT = 35;          // degrees of axis tilt per rad/s of turning through, limit
  const NATURAL_TILT = 0.15;                // degrees of tilt per degree of rotation: a hand round the side lifts up it
  const liftModel = typeof module !== "undefined" && module.exports ? require("./lift.js") : FingerLift;
  const rotationModel = typeof module !== "undefined" && module.exports ? require("./pad-motion.js") : PadMotion;
  const ballMath = typeof module !== "undefined" && module.exports ? require("./balls.js") : Balls;
  const DEG = Math.PI / 180;

  // Grip-space axes (WebXR): -Z along the handle toward the thumb, +X out of the back of
  // a right hand (the palm of a left one), +Y from the knuckles toward the wrist.
  function axes(q, hand) {
    const x = q[0], y = q[1], z = q[2], w = q[3], s = hand === "left" ? 1 : -1;
    return {
      palm: [s * (1 - 2 * (y * y + z * z)), s * 2 * (x * y + w * z), s * 2 * (x * z - w * y)],       // out of the palm
      fingers: [-2 * (x * y - w * z), -(1 - 2 * (x * x + z * z)), -2 * (y * z + w * x)],            // wrist -> knuckles
      // Axis a ball rolling off these fingers turns about: along the handle, away from a right thumb.
      roll: [-s * 2 * (x * z + w * y), -s * 2 * (y * z - w * x), -s * (1 - 2 * (x * x + y * y))],
    };
  }

  // Prior saves used a single yaw adjustment. Keep an angle for those
  // clients, and accept the old number as a valid controller mount.
  function neutralAngle(q, hand) {
    const a = axes(q, hand);
    if (a.fingers[1] > -0.60) return null;
    return Math.atan2(-a.roll[2], -a.palm[2]);
  }

  function adjustGrip(q, angle, out) {
    if (Array.isArray(angle)) {
      const r = ballMath.multiply(q, angle);
      for (let i=0; i<4; ++i) out[i]=r[i];
      return out;
    }
    const [x,y,z,w] = q, c = Math.cos(angle/2), s = Math.sin(angle/2);
    out[0] = x*c - z*s; out[1] = y*c + w*s;
    out[2] = z*c + x*s; out[3] = w*c - y*s;
    return out;
  }

  const inverseMount = ([x,y,z,w])=>[-x,-y,-z,w];
  function mount(settings,hand){
    if(!Number.isFinite(settings[hand]))return null;
    const q=settings[hand+"Fit"];
    if(Array.isArray(q)&&q.length===4&&q.every(Number.isFinite)&&Math.abs(1-Math.hypot(...q))<1e-5)return q;
    return adjustGrip([0,0,0,1],settings[hand],[]);
  }

  // Resting beside the thigh, the virtual hand hangs with fingers down
  // and palm towards the pins. Remove a *fixed local* handle rotation.
  // A subsequent wrist turn therefore survives intact in world space.
  // Input samples already include any previous correction. Undo it once.
  function fitMount(tracker,t,hand,previous=null){
    const samples=tracker.samples,last=samples.at(-1);
    if(!last || last.t>t || t-last.t>.035)return null;
    let from=last.t;
    const sum=[0,0,0,0];
    for(let i=samples.length-1;i>=0;i--){
      const p=samples[i];
      if(last.t-p.t>.14)break;
      if(p.emulated||p.drifted||p.settling||p.piece!==last.piece||from-p.t>.035)return null;
      const move=Math.hypot(...p.grip.map((v,k)=>v-last.grip[k]));
      const dot=p.q.reduce((s,v,k)=>s+v*last.q[k],0);
      if(move>.021 || Math.abs(dot)<Math.cos(2.5*DEG))return null;
      for(let j=0;j<4;j++)sum[j]+=dot<0?-p.q[j]:p.q[j];
      from=p.t;
    }
    const len=Math.hypot(...sum);
    if(last.t-from<.09 || !Number.isFinite(len) || len<.5)return null;
    const q=sum.map(v=>v/len);
    const raw=previous?ballMath.multiply(q,inverseMount(previous)):q;
    const yaw=neutralAngle(raw,hand);
    if(yaw===null)return null;
    const target=hand==="left"?Math.PI/2:-Math.PI/2;
    const correction=adjustGrip(inverseMount(raw),target,[]);
    // A quaternion and its negative represent the same mount.
    const sign=correction[3]<0?-1:1;
    const rotation=correction.map(x=>sign*x);
    return {yaw,rotation,delta:previous?ballMath.multiply(inverseMount(previous),rotation):rotation};
  }

  // A held trigger arms one roll. Require an uninterrupted descending arc
  // into the low point, with forward travel and a level or rising wrist.
  function swingBottom(tracker) {
    const samples = tracker.samples, last = samples.at(-1);
    if (!last || last.emulated || last.settling) return false;
    let drop = false;
    for (let i = samples.length - 2; i >= 0; i--) {
      const p = samples[i], dt = last.t - p.t;
      if (dt > 0.32 || p.piece !== last.piece || p.emulated || p.drifted ||
          samples[i+1].t - p.t > 0.04) break;
      if (dt >= 0.075 && p.y - last.y >= 0.055 && p.z - last.z >= 0.19) {
        drop = true;
        break;
      }
    }
    if (!drop) return false;
    const fit = measure(tracker, last.t);
    if (!fit) return false;
    const [x,y,z] = fit.v;
    return z < -1.45 && Math.abs(x) < -z * 0.65 && y >= z * 0.045 && y < -z * 0.38;
  }

  // B/Y marks thumb lift only. Let the tracked wrist carry the ball for
  // about a diameter. Lock the interval on that edge so the aim and wrist
  // turn keep updating while the time of separation stays predictable.
  function thumbLift(tracker, t, previous=null, radius=RADIUS) {
    const a=tracker.samples.at(-2),b=tracker.samples.at(-1);
    if(!a||!b||b.t!==t||b.t<=a.t||b.t-a.t>FRESH||a.piece!==b.piece||
       a.emulated||b.emulated||a.settling||b.settling||a.drifted||b.drifted)return null;
    if(previous)return b.piece===previous.piece?previous:null;
    const start=crossing(a.t,b.t,1,0);
    if(!ready(tracker,t,start))return null;
    const motion=measure(tracker,start);
    if(!motion)return null;
    const [x,,z]=motion.v;
    if(!(z< -1.1&&Math.abs(x)< -z))return null;
    const speed=GAIN*Math.hypot(x,z);
    const duration=liftModel.finish(speed,radius);
    return {start,end:start+duration,duration,speed,piece:b.piece};
  }

  function ballCenter(pos, quat, hand, out, angle=0) {
    const palm = axes(quat, hand).palm;
    out[0] = pos[0] + HOLD * palm[0]; out[1] = pos[1] + HOLD * palm[1]; out[2] = pos[2] + HOLD * palm[2];
    if (angle) {
      const delta=ballMath.rotate(quat,liftModel.pivot(hand,angle).delta);
      for (let i=0;i<3;i++) out[i]+=delta[i];
    }
    return out;
  }

  function attitude(quat, hand, inHand, angle=0) {
    const q=angle?ballMath.multiply(quat,liftModel.pivot(hand,angle).q):quat;
    return ballMath.multiply(q,inHand);
  }

  // Thumb and squeeze must part on separate tracked samples. A thumb lift
  // alone never launches the ball. Replacing the thumb resets the sequence.
  function rollOff(stage, thumbDown, squeeze, tracked) {
    if (!tracked) return "cancel";
    if (squeeze < LET_GO) return stage === "fingers" && !thumbDown ? "launch" : "cancel";
    return thumbDown ? "thumb" : "fingers";
  }

  function createTracker() { return { samples: [], piece: 0, found: -Infinity }; }
  function reset(tracker) { tracker.samples.length = 0; tracker.piece = 0; tracker.found = -Infinity; }

  function ready(tracker, t, opened = t) {
    const s = tracker.samples, n = s.length;
    if (n < 3 || t - opened > SPEED_WINDOW || t - s[n - 1].t > FRESH) return false;
    // Two recent poses with measured speeds constrain the quadratic fit
    // after a gap without waiting another frame into the follow-through.
    const measured = s[n - 1].v && s[n - 2].v && t - s[n - 2].t <= FRESH;
    if (!measured && t - s[n - 3].t > SPEED_WINDOW) return false;
    // A fit recovered after a gap must still include a pose near the
    // opening hand. Three good follow-through frames alone are insufficient.
    for (let i = n - 1; i >= 0 && s[i].t >= opened - FRESH; i--) {
      if (s[i].t <= opened + FRESH) return true;
    }
    return false;
  }

  // Each sample carries `piece`, which goes up by one at every jump or gap in the track:
  // a jump moves where the tracked hand is, not how it is moving, so the fits below give
  // each piece its own offset and share the motion.
  function track(tracker, t, pos, quat, hand, motion) {
    const m = motion || {}, s = tracker.samples;
    const f = axes(quat, hand).fingers;
    const sample = {
      t: t, q: [quat[0], quat[1], quat[2], quat[3]], piece: 0,
      x: pos[0] - PIVOT * f[0], y: pos[1] - PIVOT * f[1], z: pos[2] - PIVOT * f[2],     // the wrist
      v: m.linearVelocity ? vec(m.linearVelocity) : null,
      w: m.angularVelocity ? vec(m.angularVelocity) : null,
      emulated: !!m.emulated,
      grip: [pos[0], pos[1], pos[2]],
    };
    if (sample.v && sample.w) {
      // The reported velocity is the grip origin's; the wrist's differs by w x (wrist - grip).
      const r = [-PIVOT * f[0], -PIVOT * f[1], -PIVOT * f[2]], w = sample.w;
      sample.v = [sample.v[0] + w[1] * r[2] - w[2] * r[1], sample.v[1] + w[2] * r[0] - w[0] * r[2], sample.v[2] + w[0] * r[1] - w[1] * r[0]];
    }
    const prev = s[s.length - 1], miss = offTrack(s, sample);
    if (prev && (t - prev.t > STALE || prev.emulated !== sample.emulated || miss > 0)) {
      tracker.piece++;
      // The cameras finding the controller again: the runtime may take a few frames to settle.
      if ((prev.emulated && !sample.emulated) || miss > REFOUND) {
        tracker.found = t;
        // What came before was dead reckoning, whether or not the runtime said so.
        for (let i = s.length - 1; i >= 0 && s[i].piece === prev.piece; i--) s[i].drifted = true;
      }
    }
    sample.piece = tracker.piece;
    sample.settling = t - tracker.found < SETTLE;
    s.push(sample);
    while (s.length && t - s[0].t > KEEP) s.shift();
  }

  function vec(p) { return Array.isArray(p) ? [p[0], p[1], p[2]] : [p.x, p.y, p.z]; }

  // How far (m) a new sample lands beyond the allowance off the track the last three samples of
  // its piece extrapolate to; 0 if on it. The allowance grows with the cube of the gap times the
  // jerk the motion itself suggests (|a|^2/|v|: ~800 m/s^3 at the bottom of a pendulum swing, far
  // more in a flick), since real motion bends off a parabola over a dropped frame or two.
  function offTrack(s, p) {
    const n = s.length;
    if (n < 3 || s[n - 3].piece !== s[n - 1].piece) return 0;
    const a = s[n - 3], b = s[n - 2], c = s[n - 1];
    const la = (p.t - b.t) * (p.t - c.t) / ((a.t - b.t) * (a.t - c.t));
    const lb = (p.t - a.t) * (p.t - c.t) / ((b.t - a.t) * (b.t - c.t));
    const lc = (p.t - a.t) * (p.t - b.t) / ((c.t - a.t) * (c.t - b.t));
    if (!isFinite(la + lb + lc)) return 0;
    const ex = la * a.x + lb * b.x + lc * c.x - p.x, ey = la * a.y + lb * b.y + lc * c.y - p.y, ez = la * a.z + lb * b.z + lc * c.z - p.z;
    const v1 = [(b.x - a.x) / (b.t - a.t), (b.y - a.y) / (b.t - a.t), (b.z - a.z) / (b.t - a.t)];
    const v2 = [(c.x - b.x) / (c.t - b.t), (c.y - b.y) / (c.t - b.t), (c.z - b.z) / (c.t - b.t)];
    const acc = Math.hypot(v2[0] - v1[0], v2[1] - v1[1], v2[2] - v1[2]) / ((c.t - a.t) / 2);
    const jerk = 300 + acc * acc / Math.max(1, Math.hypot(v2[0], v2[1], v2[2]));
    return Math.max(0, Math.hypot(ex, ey, ez) - JUMP - jerk / 3 * Math.abs((p.t - a.t) * (p.t - b.t) * (p.t - c.t)));
  }

  // How far each kind of sample is trusted: standard deviations of its position (m) and of
  // the velocity the runtime reported with it (m/s).
  function trust(p) {
    if (p.settling) return [0.02, 0.5];
    if (p.emulated || p.drifted) return [0.02, 0.25];
    return [0.0015, 0.12];
  }

  // Weighted least squares of one coordinate of the wrist's path over `samples`:
  //   position(tau) = offset[piece] + b tau + c tau^2   (c = 0 for degree 1), tau = t - tEnd,
  // from the positions and from any velocities the runtime reported (b + 2 c tau), each
  // weighted by trust(). coord(p) -> [position, velocity | null]. Returns { b, c }. A weak
  // prior (|b| ~ 30 m/s, |c| ~ 300 m/s^2) keeps it solvable from however little there is.
  function fit(samples, coord, tEnd, degree) {
    const pieces = [];
    for (const p of samples) if (pieces.indexOf(p.piece) < 0) pieces.push(p.piece);
    const k = pieces.length, n = k + (degree >= 2 ? 2 : 1);
    const A = [], y = [];
    for (let i = 0; i < n; i++) { A.push(new Array(n).fill(0)); y.push(0); }
    A[k][k] += 1 / 900; if (degree >= 2) A[k + 1][k + 1] += 1 / 90000;
    const row = new Array(n);
    const add = function (value, weight) {
      for (let i = 0; i < n; i++) { if (!row[i]) continue; y[i] += weight * row[i] * value; for (let j = 0; j < n; j++) A[i][j] += weight * row[i] * row[j]; }
    };
    for (const p of samples) {
      const u = p.t - tEnd, c = coord(p), sd = trust(p);
      row.fill(0); row[pieces.indexOf(p.piece)] = 1; row[k] = u; if (degree >= 2) row[k + 1] = u * u;
      add(c[0], 1 / (sd[0] * sd[0]));
      if (c[1] === null) continue;
      row.fill(0); row[k] = 1; if (degree >= 2) row[k + 1] = 2 * u;
      add(c[1], 1 / (sd[1] * sd[1]));
    }
    const x = solve(A, y);
    return x ? { b: x[k], c: degree >= 2 ? x[k + 1] : 0 } : { b: 0, c: 0 };
  }

  // Gaussian elimination with partial pivoting; null if singular.
  function solve(A, y) {
    const n = y.length;
    for (let i = 0; i < n; i++) {
      let m = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;
      if (Math.abs(A[m][i]) < 1e-15) return null;
      [A[i], A[m]] = [A[m], A[i]]; [y[i], y[m]] = [y[m], y[i]];
      for (let r = i + 1; r < n; r++) {
        const f = A[r][i] / A[i][i];
        for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
        y[r] -= f * y[i];
      }
    }
    const x = new Array(n);
    for (let i = n - 1; i >= 0; i--) {
      let v = y[i];
      for (let c = i + 1; c < n; c++) v -= A[i][c] * x[c];
      x[i] = v / A[i][i];
    }
    return x;
  }

  // Mean angular velocity (world axes) of the hand between two samples.
  function turnBetween(from, to) {
    const a = from.q, b = to.q, dt = to.t - from.t;
    if (dt <= 0) return [0, 0, 0];
    // d = b * conj(a)
    let dx = -b[3] * a[0] + b[0] * a[3] - b[1] * a[2] + b[2] * a[1];
    let dy = -b[3] * a[1] + b[1] * a[3] - b[2] * a[0] + b[0] * a[2];
    let dz = -b[3] * a[2] + b[2] * a[3] - b[0] * a[1] + b[1] * a[0];
    let dw = b[3] * a[3] + b[0] * a[0] + b[1] * a[1] + b[2] * a[2];
    if (dw < 0) { dx = -dx; dy = -dy; dz = -dz; dw = -dw; }
    const s = Math.hypot(dx, dy, dz);
    if (s < 1e-9) return [0, 0, 0];
    const k = 2 * Math.atan2(s, dw) / (s * dt);
    return [dx * k, dy * k, dz * k];
  }

  // The wrist's motion at the bottom of the swing: { t, v: [x,y,z], acc: [x,y,z] } or null.
  function measure(tracker, opened) {
    const all = tracker.samples, last = all[all.length - 1];
    if (!last) return null;
    const recent = function (window) { return all.filter(function (p) { return last.t - p.t <= window; }); };
    let near = recent(SPEED_WINDOW);
    if (near.length < 4) near = recent(2 * SPEED_WINDOW).slice(-4);     // dropped frames: reach further back
    if (near.length < 3 && !last.v) return null;
    const axis = function (k) { return function (p) { return [k === 0 ? p.x : k === 1 ? p.y : p.z, p.v ? p.v[k] : null]; }; };
    const fx = fit(near, axis(0), last.t, 2), fy = fit(near, axis(1), last.t, 2), fz = fit(near, axis(2), last.t, 2);
    // The bottom of the swing: the instant of greatest horizontal speed.
    // A delayed fit can use recovery samples, but the swing ends when
    // the trigger opens. Do not count acceleration after that instant.
    const end = opened === undefined ? 0 : Math.min(0, opened - last.t);
    let tau = end, best = -1;
    for (let u = Math.max(end - PEAK_WINDOW, near[0].t - last.t); u <= end + 1e-9; u += 0.0025) {
      const h = Math.hypot(fx.b + 2 * fx.c * u, fz.b + 2 * fz.c * u);
      if (h > best) { best = h; tau = u; }
    }
    // Horizontal speed may peak at either end of the fit. Sample rise at
    // release so a change of peak cannot flip a rising hand into a drop.
    const v = [fx.b + 2 * fx.c * tau, fy.b + 2 * fy.c * end, fz.b + 2 * fz.c * tau];
    // Heading over the longer window: the sideways drift of the wrist across the swing's own
    // direction, fitted as a straight line, so a wobble in the last frames averages away.
    const h = Math.hypot(v[0], v[2]), long = recent(DIR_WINDOW);
    if (h > 1e-6 && long.length >= 4) {
      const ux = v[0] / h, uz = v[2] / h;
      const lat = fit(long, function (p) { return [p.z * ux - p.x * uz, p.v ? p.v[2] * ux - p.v[0] * uz : null]; }, last.t, 1).b;
      const n = Math.hypot(h, lat);
      v[0] = (ux * h - uz * lat) / n * h; v[2] = (uz * h + ux * lat) / n * h;
    }
    return { t: last.t + tau, v: v, acc: [2 * fx.c, 2 * fy.c, 2 * fz.c] };
  }

  // The unit axis a ball rolls off the fingers about, travelling (dirX, 0, dirZ), for a handle
  // pointing (hx, *, hz) seen from above and the hand turning through at `turn` rad/s toward the
  // hook side. The palm's angle round the ball, from behind it, becomes axis rotation through a
  // small dead zone (so "palm behind" is a straight roll, not a slight hook); a palm turned
  // outward needs a deliberate turn to back the ball up, and then only so far; turning through
  // adds rotation and tilt, and a hand round the side lifts the axis a little by itself.
  function rollAxis(hx, hz, dirX, dirZ, turn, hand) {
    const side = hand === "left" ? -1 : 1;
    let palm = Math.atan2(-(hx * dirX + hz * dirZ), hx * dirZ - hz * dirX) / DEG * side;
    // A pendulum swing cannot roll a ball off the fingers backwards: a palm that faces
    // the bowler's rear is read as its mirror image, facing the pins.
    if (Math.abs(palm) > 90) palm = (palm > 0 ? 180 : -180) - palm;
    const at = palm + turn * TURN_TIME / DEG;
    let rotation = at >= 0 ? Math.min(90, Math.max(0, (at - DEAD) * 90 / (FULL - DEAD)))
      : -Math.min(BACKUP_MAX, Math.max(0, (-at - BACKUP_DEAD) * 0.75));
    const tilt = Math.max(-MAX_TILT / 3, Math.min(MAX_TILT, NATURAL_TILT * Math.abs(rotation) + TILT * turn));
    rotation *= side;
    // Rotated from forward roll (up x travel) toward -travel by `rotation`, tilted up by `tilt`.
    const cr = Math.cos(rotation * DEG), sr = Math.sin(rotation * DEG), ct = Math.cos(tilt * DEG), st = Math.sin(tilt * DEG);
    return [ct * (cr * dirZ - sr * dirX), st * (rotation < 0 ? -1 : rotation > 0 ? 1 : side), ct * (-cr * dirX - sr * dirZ)];
  }

  function spinAxis(quat, hand, out) {
    const r = axes(quat, hand).roll, a = rollAxis(r[0], r[2], 0, -1, 0, hand);
    out[0] = a[0]; out[1] = a[1]; out[2] = a[2];
    return out;
  }

  // Interpolate analogue crossings between two valid samples. Digital
  // edges have no sub-frame information, use the middle of their bracket.
  function crossing(prev, now, from, to, level = LET_GO) {
    if (!Number.isFinite(prev) || !Number.isFinite(from) || !Number.isFinite(to) ||
        !(prev < now && now-prev <= FRESH && from >= level && to < level)) return now;
    const u = from === 1 && to === 0 ? .5 : (from-level)/(from-to);
    return prev + u*(now-prev);
  }

  // A controller can travel about a ball radius between XR samples.
  // Reconstruct the pose at separation on a continuous track. Do not
  // interpolate through reacquisition jumps or an extended tracking gap.
  function separation(samples, opened) {
    const last = samples.at(-1);
    if (!(opened < last.t)) return last;
    let i = samples.length-1;
    while (i > 0 && samples[i-1].t >= opened) i--;
    const a = samples[i-1], b = samples[i];
    if (!a || a.piece !== b.piece || b.t-a.t > FRESH || b.t <= a.t || b.t === opened) return b;
    const u = (opened-a.t)/(b.t-a.t);
    const lerp = (p,q,s=1) => p.map((x,k)=>x+u*(s*q[k]-x));
    const dot = a.q.reduce((v,x,k)=>v+x*b.q[k],0);
    const q = lerp(a.q,b.q,dot<0?-1:1), norm = Math.hypot(...q);
    return {t:opened, piece:b.piece, grip:lerp(a.grip,b.grip), q:q.map(x=>x/norm),
      w:a.w && b.w ? lerp(a.w,b.w) : null};
  }

  // Only the short centre trace used to inspect this one throw survives
  // the tracker. Discard a whole segment on a tracking jump or a stale
  // pose. Missing samples must never be presented as a recorded swing.
  function heldPath(tracker,r,hand,radius=RADIUS) {
    const path=[{t:0,p:[r.x,r.y,r.z]}];
    let piece;
    for(let i=tracker.samples.length-1;i>=0;i--){
      const a=tracker.samples[i],t=a.t-r.sampledAt;
      if(t>FRESH)continue;
      if(piece===undefined)piece=a.piece;
      if(a.piece!==piece||a.emulated||a.settling||a.drifted||a.angle==null)return null;
      if(t>-.004)continue;
      const p=ballCenter(a.grip,a.q,hand,[],a.angle);
      p[0]+=a.rigX;p[2]+=a.rigZ;
      p[1]=Math.max(p[1],radius);
      const end=path[0],dt=end.t-t;
      const delta=end.p.map((x,j)=>x-p[j]);
      if(!(dt>0&&dt<=FRESH&&Math.hypot(...delta)<.045+dt*15))return null;
      if(t<=-.1+1e-8){
        // Keep no location from before the inspection window.
        path.unshift({t:-.1,p:p.map((x,j)=>x+delta[j]*(-.1-t)/dt)});
        return path.length>=5?path:null;
      }
      path.unshift({t,p});
    }
    return null;
  }

  function compute(tracker, opts) {
    const all = tracker.samples, last = all[all.length - 1];
    const radius = opts.radius || RADIUS;
    if (!last) return { x: 0, y: radius, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0 };
    const at = separation(all,opts.opened);
    const c = ballCenter(at.grip, at.q, opts.hand, [0, 0, 0], opts.angle);
    const out = { x: c[0], y: Math.max(radius, c[1]), z: c[2], vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0 };
    out.sampledAt = at.t;
    out.handPose = at.q.slice();
    const motion = measure(tracker, opts.opened);
    if (!motion) return out;
    const mv = motion.v, wristSpeed = Math.hypot(mv[0], mv[2]);
    if (wristSpeed < 0.05) return out;

    // What a swing that fast does to a ball this heavy.
    const limit = CAP * Math.pow(6.804 / (opts.mass || 6.804), 0.35), arm = GAIN * wristSpeed;
    const speed = arm / Math.pow(1 + Math.pow(arm / limit, 6), 1 / 6);
    const dirX = mv[0] / wristSpeed, dirZ = mv[2] / wristSpeed;
    out.vx = dirX * speed; out.vz = dirZ * speed;
    out.vy = Math.max(-MAX_DROP, Math.min(MAX_RISE, mv[1] / wristSpeed)) * speed;

    // ---- spin -----------------------------------------------------------------
    // Reacquisition can displace the wrist even when the inertial rotation
    // track stayed continuous. Reject orientation gaps or implausible jumps
    // independently, so a short, noisy translation cannot erase the turn.
    const spin = [at];
    for (let i=all.length-1;i>=0;i--) {
      const p=all[i], next=spin[0];
      if (p.t>=at.t) continue;
      const dt=next.t-p.t;
      if (at.t-p.t>SPIN_WINDOW || dt<=0 || dt>FRESH ||
          (p.piece!==next.piece && Math.hypot(...turnBetween(p,next))>70)) break;
      spin.unshift(p);
    }
    // Trapezoidal weights avoid overweighting an interpolated last pose
    // that may be only a fraction of a millisecond from its neighbour.
    const span=at.t-spin[0].t;
    const weights=spin.map((p,i)=>span ?
      ((spin[i+1]||p).t - (spin[i-1]||p).t)/(2*span) : 1);
    // Hand rotation: the runtime's gyro where reported, else the orientation change across the window.
    let wh;
    if (spin.every(function (p) { return p.w; })) {
      wh = [0, 0, 0];
      for (let i=0;i<spin.length;i++) for (let k=0;k<3;k++) wh[k] += spin[i].w[k]*weights[i];
    } else wh = turnBetween(spin[0], at);
    // Less what the arm's own arc accounts for: (v x a)/|v|^2 is how fast the path is turning.
    const ax = motion.acc[0], ay = motion.acc[1], az = motion.acc[2], vx = mv[0], vy = mv[1], vz = mv[2], v2 = vx * vx + vy * vy + vz * vz;
    const rel = [wh[0] - (vy * az - vz * ay) / v2, wh[1] - (vz * ax - vx * az) / v2, wh[2] - (vx * ay - vy * ax) / v2];

    // Where the hand is: the handle's heading seen from above, averaged over the window.
    let hx = 0, hz = 0;
    for (let i=0;i<spin.length;i++) {
      const r = axes(spin[i].q, opts.hand).roll;
      hx += r[0]*weights[i]; hz += r[2]*weights[i];
    }
    const a = axes(at.q, opts.hand), f = a.fingers, r0 = a.roll, side = opts.hand === "left" ? -1 : 1;
    // Turning through: rotation about the forearm toward the hook side (rad/s).
    const turn = -(rel[0] * f[0] + rel[1] * f[1] + rel[2] * f[2]) * side;

    const snap = Math.max(0, -(rel[0] * r0[0] + rel[1] * r0[1] + rel[2] * r0[2]));   // uncocking turns the hand against the roll-off
    const axis = rollAxis(hx, hz, dirX, dirZ, turn, opts.hand);
    return finishRelease(out,opts,at.q,axis,speed,snap,turn);
  }

  // Both a tracked delivery and a controlled experiment enter the same
  // calculation once hand attitude, axis, speed and wrist action are known.
  function finishRelease(out,opts,pose,axis,speed,snap,turn) {
    const radius=opts.radius||RADIUS;
    // The marked cover stays in exactly the attitude the hand imparted.
    // Use the core inertia about the actual axis in that orientation.
    let localAxis;
    if (opts.inHand) {
      out.q = attitude(pose,opts.hand,opts.inHand,opts.angle);
      out.preservePose = true;
      const [x,y,z,w] = out.q;
      localAxis = ballMath.rotate([-x,-y,-z,w],axis);
    }
    out.lift = liftModel.estimate({speed,snap,turn,radius,ball:opts.ball,mass:opts.mass,
      localAxis,twoHanded:opts.twoHanded,noThumb:opts.noThumb,lead:opts.thumbLead,autoLead:opts.autoLead,contact:opts.contact});
    const w = out.lift.rate;
    out.wx = w * axis[0]; out.wy = w * axis[1]; out.wz = w * axis[2];
    if(opts.ball&&out.q&&!opts.prescribedStart)rotationModel.tracked(out,opts.ball,opts.hand,axis);
    return out;
  }

  return { heldPath, crossing, rollOff, mount, fitMount, neutralAngle, adjustGrip, thumbLift, swingBottom, attitude, LET_GO, WAIT:SPEED_WINDOW, ballCenter, createTracker, track, reset, ready, compute, spinAxis, rollAxis, finishRelease };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Release;

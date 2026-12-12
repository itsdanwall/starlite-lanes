/*
 * sounds.js — what each sound in a bowling alley physically is, rendered to samples.
 *
 * Pure: no Web Audio, no DOM, no timers. Every recipe takes a sample rate and a
 * seeded random source and returns Float32Arrays; audio.js turns them into
 * AudioBuffers once and decides when, where and how loud they play.
 *
 *   const s = synthesize(sampleRate, seed)
 *     s.impacts[kind][level][variant]   one collision, kind as in sim.drainEvents() plus "ballpit" and
 *                                       "step" (the bowler's own footfall, its speed their walking pace);
 *                                       level 0..2 = soft..hard contact (duller..brighter)
 *     s.roll                            seamless loop: ball-on-lane rumble at ROLL_REF_SPEED
 *     s.motor                           seamless 1 s loop: pinsetter motor and gearbox at speed
 *     s.hvac                            [left, right] seamless loop: the hall's air handling
 *     s.reverb                          [left, right] impulse response of the hall (hallResponse(sr))
 *     s.clunk[], s.pinset[], s.sweep[]  pinsetter: sweep bar on its stops, ten pins set down,
 *                                       deadwood pushed into the pit
 *     s.ballReturn                      the ball under the floor, up the lift, clacking home
 *                                       at RETURN_ARRIVAL seconds into the buffer
 *     s.buzzer                          the foul-line buzzer
 *     s.neighbours[]                    other lanes' shots, as neighbourShot() makes them
 *     s.sampleRate                      the rate it was all rendered at (any context can play it)
 *   neighbourShot(sampleRate, s, seed, strike)   another lane's whole shot, roll then pins
 *   pickImpact(levels, kind, speed, rng), impactGain(kind, speed)   which buffer and how loud for a hit
 *   hallResponse(sampleRate)            the hall's impulse response alone, at another rate
 *   chimeTones(sampleRate, notes)       a short run of soft bell tones, 0.11 s apart
 *
 * Units: one-shot buffers are scaled so their peak is the sound's pressure at 1 m for an impact
 * at REF_SPEED[kind], in the mix's full-scale units (1.0 ~ 100 dB SPL). The loops are scaled to
 * an RMS at 1 m. So relative loudness between sounds is decided here, from what they are;
 * audio.js only adds speed, distance and the room.
 */

export const REF_SPEED = { ballpin: 4, pinpin: 2, pinfloor: 1, pinwall: 1, pit: 1, ballpit: 4, balllane: 1.5, ballgutter: 1, step: 1.5 };
export const ROLL_REF_SPEED = 7;           // m/s the roll loop is rendered for
export const RETURN_ARRIVAL = 2.8;         // s into ballReturn when the ball clacks against the others
export const NEIGHBOUR_ROLL_TIME = 2.3;    // s a neighbour's ball takes to reach its pins (mean)

// Pressure at 1 m (peak, full-scale units) for a REF_SPEED impact of each kind. A strike is many
// of these at once 18 m away; the ball's thud on the lane happens a metre or two from your ears.
const SOURCE_PEAK = { ballpin: 3.6, pinpin: 2.2, pinfloor: 1.0, pinwall: 1.3, pit: 0.6, ballpit: 2.0, balllane: 0.5, ballgutter: 0.55, step: 0.1 };
const ROLL_RMS = 0.1;                      // ball rolling at ROLL_REF_SPEED, 1 m
const MOTOR_RMS = 0.2;                     // pinsetter running, 1 m from the machine
const HVAC_RMS = 0.004;                    // the room's air handling, anywhere (diffuse)

// Contact time (s) of each impact at levels soft/mid/hard. Hertzian contact shortens as the
// closing speed rises; a short contact excites the high modes, a long one only the low.
const CONTACT = {
  ballpin: [0.0009, 0.0005, 0.00028],      // urethane/resin cover on the pin's Surlyn coat
  pinpin: [0.0006, 0.00035, 0.0002],       // coat on coat: the brightest clack in the alley
  pinfloor: [0.0016, 0.0011, 0.0007],      // a pin's side landing flat on the phenolic deck
  pinwall: [0.0012, 0.0008, 0.0005],       // pin into a kickback plate
  pit: [0.004, 0.0028, 0.002],             // pin onto the pit mat: rubber, nothing gets through
  ballpit: [0.016, 0.011, 0.008],          // 7 kg into the hanging cushion
  balllane: [0.002, 0.0014, 0.001],        // ball landing on the lane
  ballgutter: [0.0016, 0.0011, 0.0008],    // ball dropping into the moulded gutter
  step: [0.008, 0.006, 0.004],             // a bowling shoe's sole on the approach
};
const VARIANTS = { ballpin: 6, pinpin: 6, pinfloor: 5, pinwall: 4, pit: 4, ballpit: 2, balllane: 2, ballgutter: 2, step: 4 };

// ---- small DSP kit: everything works in place on Float32Arrays ---------------------------------

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RBJ-cookbook biquad run over x in place. type: lowpass | highpass | bandpass | peaking. */
function biquad(x, type, f, q, sr, gainDb) {
  const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === "lowpass") { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === "highpass") { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === "bandpass") { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else { const A = Math.pow(10, gainDb / 40); b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

/** One-pole low-pass (6 dB/octave) in place. */
function onePole(x, f, sr) {
  const k = 1 - Math.exp(-2 * Math.PI * f / sr);
  let y = 0;
  for (let i = 0; i < x.length; i++) { y += k * (x[i] - y); x[i] = y; }
  return x;
}

function white(n, rng) {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = rng() * 2 - 1;
  return x;
}

/** Add a decaying sinusoid (one vibrational mode) to out from sample `at`. t60 in seconds. */
function addMode(out, at, f, amp, t60, sr, phase) {
  if (f >= sr * 0.48 || amp <= 0) return;
  const r = Math.exp(-6.9078 / (t60 * sr)), w = 2 * Math.PI * f / sr;
  const cr = Math.cos(w) * r, ci = Math.sin(w) * r;
  let re = amp * Math.cos(phase), im = amp * Math.sin(phase);
  const end = Math.min(out.length, at + Math.ceil(t60 * 1.5 * sr));     // to -90 dB
  for (let i = Math.max(0, at); i < end; i++) {
    out[i] += im;
    const nr = re * cr - im * ci;
    im = re * ci + im * cr; re = nr;
  }
}

/** Relative force spectrum of a half-sine contact of duration tau, smoothed (no nulls). */
function contactWeight(f, tau) { const u = 1.4 * f * tau; return 1 / (1 + u * u); }

/** Raised-cosine fade-in over n samples from `at`: an impact's force builds over its contact. */
function fadeIn(x, at, n) {
  for (let i = 0; i < n && at + i < x.length; i++) x[at + i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / n);
}

/** The broadband crack of the contact itself: a few ms of noise, as bright as the contact is short. */
function addCrack(out, at, amp, tau, sr, rng, highpass) {
  const n = Math.ceil((0.004 + 4 * tau) * sr), b = new Float32Array(n), decay = (0.00035 + 0.7 * tau) * sr;
  for (let i = 0; i < n; i++) b[i] = (rng() * 2 - 1) * Math.exp(-i / decay);
  biquad(b, "highpass", highpass, 0.7, sr);
  onePole(b, Math.min(12000, 1 / (1.2 * tau)), sr);
  fadeIn(b, 0, Math.max(2, Math.round(tau * sr * 0.5)));
  mix(out, b, at, amp / (peak(b) || 1));
}

function mix(out, src, at, gain) {
  const end = Math.min(out.length, at + src.length);
  for (let i = Math.max(0, at); i < end; i++) out[i] += src[i - at] * gain;
}

/** Drop the tail below -66 dB of the peak: a voice should end when it is inaudible, not later. */
function trimmed(x) {
  const floor = peak(x) * 5e-4;
  let end = x.length;
  while (end > 1 && Math.abs(x[end - 1]) < floor) end--;
  return x.slice(0, Math.min(x.length, end + 64));
}

function peak(x) { let p = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; } return p; }
function rms(x) { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / x.length); }
function scale(x, k) { for (let i = 0; i < x.length; i++) x[i] *= k; return x; }

/** Make noise of length n + fade loop seamlessly: the tail is cross-faded (equal power) onto the head. */
function loopify(x, fade) {
  const n = x.length - fade, out = x.slice(0, n);
  for (let i = 0; i < fade; i++) {
    const g = i / fade;
    out[i] = x[i] * Math.sqrt(g) + x[n + i] * Math.sqrt(1 - g);
  }
  return out;
}

// ---- the pins -----------------------------------------------------------------------------------

// A pin is laminated hard maple, hollow-cored, in a plastic coat: a stubby non-uniform beam. Its
// knock is a family of inharmonic bending modes over a lower "belly" mode (the thick body
// breathing about the hollow). Real pins differ by wear and moisture, so every pin is its own.
const PIN_F1 = [650, 1050];                 // first bending mode, Hz
const PIN_RATIOS = [0.56, 1, 2.42, 3.95, 5.8, 7.9];
const PIN_AMPS = [0.5, 1, 0.85, 0.7, 0.5, 0.35];
const PIN_T60 = [0.07, 0.12];               // decay of the first mode, s (higher modes die faster)
const PIN_RADIATION = 900;                  // Hz where the pin (12 cm across) becomes an efficient radiator
                                            // (ka = 1); below it, pressure falls 6 dB/octave

function pinBody(rng) {
  const f1 = PIN_F1[0] + rng() * (PIN_F1[1] - PIN_F1[0]), t0 = PIN_T60[0] + rng() * (PIN_T60[1] - PIN_T60[0]);
  return PIN_RATIOS.map(function (r, k) {
    const f = f1 * r * (1 + (rng() - 0.5) * 0.06);
    return { f: f, a: PIN_AMPS[k], t60: k === 0 ? t0 * 1.2 : t0 * Math.pow(f1 / f, 0.7) };
  });
}

/** Add a struck pin. where 0..1 up the pin picks which modes the blow excites; damp < 1 when it
 *  lies on something that drinks its vibration. */
function addPin(out, at, body, amp, tau, where, damp, sr, rng) {
  body.forEach(function (m, k) {
    const shape = 0.3 + 0.7 * Math.abs(Math.cos(Math.PI * (k + 0.5) * where + 0.7 * k)), u = m.f / PIN_RADIATION;
    addMode(out, at, m.f, amp * m.a * shape * contactWeight(m.f, tau) * u / Math.sqrt(1 + u * u), m.t60 * damp, sr, rng() * Math.PI * 0.5);
  });
}

// ---- impact recipes: one function per kind, (sr, tau, rng) -> Float32Array ---------------------

const RECIPES = {
  // The ball drives through a pin: the pin's knock, the crack of the contact, and a short low
  // "thock" from 7 kg being stopped hard (rigid-body radiation of the ball itself).
  ballpin: function (sr, tau, rng) {
    const x = new Float32Array(Math.round(0.4 * sr));
    addPin(x, 0, pinBody(rng), 1, tau, 0.2 + rng() * 0.3, 1, sr, rng);
    addMode(x, 0, 300 + rng() * 120, 0.55, 0.035, sr, 0.3);
    addCrack(x, 0, 1.5, tau, sr, rng, 700);
    fadeIn(x, 0, Math.round(tau * sr * 0.5));
    return x;
  },
  // Two pins: both ring, the coats clack brighter than anything else.
  pinpin: function (sr, tau, rng) {
    const x = new Float32Array(Math.round(0.32 * sr));
    addPin(x, 0, pinBody(rng), 1, tau, rng(), 1, sr, rng);
    addPin(x, 0, pinBody(rng), 0.7, tau, rng(), 1, sr, rng);
    addCrack(x, 0, 1.7, tau, sr, rng, 1000);
    fadeIn(x, 0, Math.round(tau * sr * 0.5));
    return x;
  },
  // A pin slapping the deck: its modes choked by the deck it lies on, plus the deck and lane bed
  // underneath (low, short). Often a second, smaller bounce: the start of the clatter.
  pinfloor: function (sr, tau, rng) {
    const x = new Float32Array(Math.round(0.32 * sr)), body = pinBody(rng);
    addPin(x, 0, body, 0.8, tau, rng(), 0.5, sr, rng);
    addMode(x, 0, 170 + rng() * 70, 0.7, 0.07, sr, 0.2);
    addMode(x, 0, 390 + rng() * 90, 0.35, 0.05, sr, 0.9);
    addCrack(x, 0, 0.4, tau, sr, rng, 500);
    if (rng() < 0.6) {
      const at = Math.round((0.025 + rng() * 0.05) * sr);
      addPin(x, at, body, 0.3, tau * 1.3, rng(), 0.45, sr, rng);
      addCrack(x, at, 0.15, tau, sr, rng, 500);
    }
    fadeIn(x, 0, Math.round(tau * sr * 0.5));
    return x;
  },
  // Pin into a kickback: the side plate is a big laminate panel that booms under the knock.
  pinwall: function (sr, tau, rng) {
    const x = new Float32Array(Math.round(0.42 * sr));
    addPin(x, 0, pinBody(rng), 0.8, tau, rng(), 0.9, sr, rng);
    const p0 = 150 + rng() * 40;
    [[1, 0.8, 0.2], [2.3, 0.5, 0.14], [4.1, 0.35, 0.1], [6.6, 0.2, 0.07]].forEach(function (m) {
      addMode(x, 0, p0 * m[0], m[1] * contactWeight(p0 * m[0], tau), m[2], sr, rng());
    });
    addCrack(x, 0, 0.5, tau, sr, rng, 600);
    fadeIn(x, 0, Math.round(tau * sr * 0.5));
    return x;
  },
  // A pin landing in the pit: a rubber mat and the pins already there smother it. Thump, little ring.
  pit: function (sr, tau, rng) {
    const x = new Float32Array(Math.round(0.26 * sr));
    addPin(x, 0, pinBody(rng), 0.6, tau, rng(), 0.3, sr, rng);
    addMode(x, 0, 95 + rng() * 40, 1, 0.06, sr, 0.1);
    addMode(x, 0, 230 + rng() * 60, 0.4, 0.04, sr, 0.5);
    biquad(x, "lowpass", 1100, 0.7, sr);
    fadeIn(x, 0, Math.round(tau * sr * 0.4));
    return x;
  },
  // The ball into the pit cushion: a heavy pad on a frame, a deep damped whump with no edge,
  // then the ball dropping onto the pit floor.
  ballpit: function (sr, tau, rng) {
    const x = new Float32Array(Math.round(0.7 * sr));
    addMode(x, 0, 48 + rng() * 14, 1, 0.2, sr, 0);
    addMode(x, 0, 118 + rng() * 30, 0.55, 0.1, sr, 0.4);
    addMode(x, 0, 260 + rng() * 60, 0.2, 0.06, sr, 0.8);
    const n = white(Math.round(0.08 * sr), rng);
    for (let i = 0; i < n.length; i++) n[i] *= Math.exp(-i / (0.015 * sr));
    biquad(n, "lowpass", 280, 0.7, sr);
    mix(x, n, 0, 0.5 / (peak(n) || 1));
    fadeIn(x, 0, Math.round(tau * sr));
    const at = Math.round((0.12 + rng() * 0.06) * sr), drop = new Float32Array(Math.round(0.3 * sr));
    addMode(drop, 0, 75 + rng() * 20, 0.35, 0.12, sr, 0.2);
    addMode(drop, 0, 210, 0.15, 0.05, sr, 0.6);
    fadeIn(drop, 0, Math.round(0.004 * sr));
    mix(x, drop, at, 1);
    return x;
  },
  // A ball landing on the lane: boards over a bed of supports. A low boom, a little knock.
  balllane: function (sr, tau, rng) {
    const x = new Float32Array(Math.round(0.5 * sr));
    addMode(x, 0, 80 + rng() * 16, 1, 0.24, sr, 0);
    addMode(x, 0, 165 + rng() * 25, 0.55, 0.14, sr, 0.5);
    addMode(x, 0, 340 + rng() * 50, 0.3 * contactWeight(340, tau), 0.07, sr, 0.9);
    addMode(x, 0, 620 + rng() * 80, 0.2 * contactWeight(620, tau), 0.03, sr, 1.2);
    addCrack(x, 0, 0.25, tau, sr, rng, 300);
    fadeIn(x, 0, Math.round(tau * sr * 0.6));
    return x;
  },
  // A footfall on the approach: the boards answer low and briefly, under the brush of a soft sole.
  step: function (sr, tau, rng) {
    const x = new Float32Array(Math.round(0.25 * sr));
    addMode(x, 0, 75 + rng() * 20, 1, 0.09, sr, 0);
    addMode(x, 0, 160 + rng() * 40, 0.4 * contactWeight(160, tau), 0.05, sr, 0.5);
    const brush = white(Math.round(0.06 * sr), rng);
    for (let i = 0; i < brush.length; i++) brush[i] *= Math.exp(-i / (0.014 * sr));
    biquad(brush, "lowpass", 900, 0.7, sr);
    mix(x, brush, 0, 0.3 / (peak(brush) || 1));
    fadeIn(x, 0, Math.round(tau * sr));
    return x;
  },
  // A ball dropping into the gutter: a moulded channel with air under it — a hollow clonk.
  ballgutter: function (sr, tau, rng) {
    const x = new Float32Array(Math.round(0.5 * sr)), g0 = 230 + rng() * 40;
    [[1, 1, 0.26], [2.25, 0.7, 0.18], [3.7, 0.45, 0.12], [5.8, 0.25, 0.08]].forEach(function (m) {
      addMode(x, 0, g0 * m[0], m[1] * contactWeight(g0 * m[0], tau), m[2], sr, rng());
    });
    addMode(x, 0, 90 + rng() * 15, 0.6, 0.12, sr, 0);
    addCrack(x, 0, 0.3, tau, sr, rng, 400);
    fadeIn(x, 0, Math.round(tau * sr * 0.6));
    return x;
  },
};

// ---- the continuous sounds ------------------------------------------------------------------------

// Rolling noise comes from roughness on the ball and lane at the contact patch: its time spectrum
// is the surface's spatial spectrum scaled by speed (audio.js plays this loop faster for a faster
// ball), coloured by the lane bed, which does not move with speed (audio.js's surface EQ).
function rollLoop(sr, rng) {
  const n = Math.round(4 * sr), fade = Math.round(0.4 * sr), x = white(n + fade, rng);
  biquad(x, "highpass", 28, 0.7, sr);
  onePole(x, 140, sr);                       // -6 dB/oct above 140 Hz: rumble, not hiss
  onePole(x, 1400, sr);                      // and steeper above the contact patch's size
  const sizzle = white(n + fade, rng);
  biquad(sizzle, "bandpass", 2200, 0.6, sr);
  mix(x, sizzle, 0, 0.012);
  // The lane is not uniform: slow swells as the ball crosses denser and softer stretches.
  let g = 0, gt = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % 2400 === 0) gt = (rng() - 0.5) * 0.5;
    g += (gt - g) * 0.0004;
    x[i] *= 1 + g;
  }
  const out = loopify(x, fade);
  return scale(out, ROLL_RMS / rms(out));
}

// An induction motor (1740 rpm, 29 Hz shaft) with 120 Hz magnetic hum, a gear stage meshing 27
// teeth (783 Hz whine, sidebands at the shaft rate) and belt/chain rattle. Every partial is a
// whole number of Hz, so one second loops exactly; the noise is cross-faded.
function motorLoop(sr, rng) {
  const n = sr, fade = Math.round(0.2 * sr), x = new Float32Array(n);
  const partials = [[29, 0.5], [58, 0.35], [87, 0.25], [116, 0.18], [145, 0.12], [174, 0.08], [120, 0.45], [240, 0.18], [360, 0.06],
    [783, 0.22], [754, 0.08], [812, 0.08], [1566, 0.05]];
  for (const p of partials) {
    const ph = rng() * 2 * Math.PI;
    addMode(x, 0, p[0], p[1], 1e9, sr, ph);
  }
  const rattle = white(n + fade, rng);
  biquad(rattle, "bandpass", 420, 0.8, sr);
  for (let i = 0; i < rattle.length; i++) rattle[i] *= 0.55 + 0.45 * Math.sin(2 * Math.PI * 7 * i / sr) * Math.sin(2 * Math.PI * 29 * i / sr);
  const r = loopify(rattle, fade);
  mix(x, r, 0, 0.9 / (rms(r) || 1) * rms(x) * 0.6);
  return scale(x, MOTOR_RMS / rms(x));
}

// Air handling: broadband, mostly below 300 Hz, the fans' blade rate faintly in it.
// Left and right are independent noise so the bed is wide and diffuse, not a point in your head.
function hvacLoop(sr, rng) {
  const n = Math.round(4 * sr), fade = Math.round(0.4 * sr);
  return [0, 1].map(function () {
    const x = white(n + fade, rng);
    biquad(x, "highpass", 35, 0.7, sr);
    onePole(x, 220, sr);
    const air = white(n + fade, rng);
    biquad(air, "highpass", 1500, 0.7, sr);
    mix(x, air, 0, 0.006);
    const out = loopify(x, fade);
    addMode(out, 0, 96, 0.02, 1e9, sr, rng() * 6);
    return scale(out, HVAC_RMS / rms(out));
  });
}

// A big hard hall (lanes, glass, block walls, a low acoustic ceiling over the approach): early
// reflections from ceiling and the nearer walls, then a diffuse tail that decays faster in the highs
// (air and soft furnishings), so the room is darker than the sounds in it. The tail is white noise
// split into three complementary bands, each with its own decay, so its spectrum starts flat. It is
// scaled so a steady sound in the mid band comes back at the send level (unit power gain); the low
// band, ringing longer, comes back a little stronger, as in a real room (Sabine: energy ~ T60).
const REVERB_T60 = { low: 1.9, mid: 1.5, high: 0.75 };   // s, below ~500 Hz / ~500-2500 / above ~2500
const REVERB_EARLY = 0.15;                                // energy of the early reflections, same units
export function hallResponse(sr, seed) {
  const rng = mulberry32(seed === undefined ? 7 : seed);
  const len = Math.round(2.4 * sr), pre = Math.round(0.011 * sr);
  const k = [REVERB_T60.low, REVERB_T60.mid, REVERB_T60.high].map(function (t) { return Math.exp(-6.9078 / (t * sr)); });
  let unit = 0;                                            // energy of white noise under the mid envelope
  const kOnset = Math.exp(-1 / (0.03 * sr));
  for (let i = pre, g = 1, d = 1; i < len; i++, g *= k[1], d *= kOnset) unit += (1 - d) * (1 - d) * g * g / 3;
  return [0, 1].map(function (ch) {
    const x = white(len, rng), low = onePole(x.slice(), 500, sr), rest = new Float32Array(len);
    for (let i = 0; i < len; i++) rest[i] = x[i] - low[i];
    const mid = onePole(rest.slice(), 2500, sr);
    let gl = 1, gm = 1, gh = 1, d = 1;
    for (let i = 0; i < len; i++) {
      if (i < pre) { x[i] = 0; continue; }
      x[i] = (1 - d) * (low[i] * gl + mid[i] * gm + (rest[i] - mid[i]) * gh);
      gl *= k[0]; gm *= k[1]; gh *= k[2]; d *= kOnset;
    }
    scale(x, 1 / Math.sqrt(unit));
    const taps = [0.006, 0.0105, 0.017, 0.024, 0.031, 0.043, 0.052, 0.066, 0.079], smear = Math.round(0.0006 * sr);
    let w = 0, sum = 0;
    taps.forEach(function (t) { w += 1 / (1 + t / 0.02); });
    for (let i = 0; i < 4 * smear; i++) sum += Math.exp(-2 * i / smear) / 3;
    taps.forEach(function (t, j) {
      const at = Math.round((t + (ch ? 0.0013 * (j % 3) : 0.0009 * (j % 2))) * sr), e = REVERB_EARLY / (1 + t / 0.02) / w;
      // a short burst of noise, not a smooth blip: a smooth one would be all bass.
      const a = Math.sqrt(e / sum);
      for (let i = 0; i < 4 * smear; i++) x[at + i] += a * Math.exp(-i / smear) * (rng() * 2 - 1);
    });
    return x;
  });
}

// ---- the pinsetter, the ball return, the foul line ------------------------------------------------

// The sweep bar (a steel channel) landing on its rubber stops: frame thump, damped steel ring.
function clunk(sr, rng) {
  const x = new Float32Array(Math.round(0.45 * sr)), tau = 0.0018;
  [[95, 1, 0.16], [210, 0.6, 0.12], [470, 0.4, 0.09], [1180, 0.3, 0.12], [2350, 0.15, 0.08]].forEach(function (m) {
    addMode(x, 0, m[0] * (1 + (rng() - 0.5) * 0.05), m[1] * contactWeight(m[0], tau), m[2], sr, rng());
  });
  addCrack(x, 0, 0.25, tau, sr, rng, 300);
  fadeIn(x, 0, Math.round(0.001 * sr));
  return scale(x, 1.3 / peak(x));
}

// The setting table lowering ten pins onto the deck together: soft, dull knocks within ~70 ms.
function pinset(sr, rng) {
  const x = new Float32Array(Math.round(0.45 * sr));
  for (let i = 0; i < 10; i++) {
    const at = Math.round(rng() * 0.07 * sr);
    addPin(x, at, pinBody(rng), 0.25 + rng() * 0.2, 0.002, rng(), 0.45, sr, rng);
    addMode(x, at, 180 + rng() * 60, 0.25, 0.05, sr, 0);
  }
  addMode(x, Math.round(0.08 * sr), 120, 0.6, 0.1, sr, 0);           // the table reaching its stop
  return scale(x, 0.6 / peak(x));
}

// Deadwood shoved off the deck by the sweep: a handful of muffled knocks into the pit.
function sweepClatter(sr, rng) {
  const x = new Float32Array(Math.round(0.9 * sr));
  for (let i = 0; i < 7; i++) {
    const v = RECIPES.pit(sr, CONTACT.pit[1], rng);
    mix(x, v, Math.round(rng() * 0.55 * sr), 0.4 + rng() * 0.6);
  }
  return scale(x, 0.5 / peak(x));
}

// The ball coming back: rolling in the return track under the approach (a hollow tube, getting
// nearer), lifted up into the hood, then clacking into the balls waiting on the rack.
function ballReturnSound(sr, rng) {
  const len = Math.round((RETURN_ARRIVAL + 0.6) * sr), x = new Float32Array(len);
  const rumble = white(len, rng);
  biquad(rumble, "highpass", 40, 0.7, sr);
  biquad(rumble, "lowpass", 220, 0.7, sr);
  biquad(rumble, "peaking", 140, 3, sr, 9);
  const t1 = RETURN_ARRIVAL - 0.35;
  for (let i = 0; i < len; i++) {
    const t = i / sr, env = t < t1 ? Math.pow(t / t1, 2) : Math.max(0, 1 - (t - t1) / 0.12);
    x[i] = rumble[i] * env;
  }
  scale(x, 0.035 / rms(x.subarray(Math.round((t1 - 0.6) * sr), Math.round(t1 * sr))));
  const lift = white(Math.round(0.4 * sr), rng);
  biquad(lift, "bandpass", 650, 1.2, sr);
  for (let i = 0; i < lift.length; i++) lift[i] *= Math.sin(Math.PI * i / lift.length);
  mix(x, lift, Math.round((RETURN_ARRIVAL - 0.42) * sr), 0.02 / (rms(lift) || 1));
  // Resin on resin: two hard spheres, a short bright clack and a rebound.
  [[0, 1], [0.13, 0.35], [0.24, 0.12]].forEach(function (c) {
    const at = Math.round((RETURN_ARRIVAL + c[0]) * sr), tau = 0.00015, k = new Float32Array(Math.round(0.15 * sr));
    [[1850, 1, 0.05], [3050, 0.7, 0.035], [4600, 0.4, 0.025], [640, 0.6, 0.04]].forEach(function (m) {
      addMode(k, 0, m[0] * (1 + (rng() - 0.5) * 0.04), m[1] * contactWeight(m[0], tau), m[2], sr, rng());
    });
    addCrack(k, 0, 0.6, tau, sr, rng, 1200);
    scale(k, 0.4 * c[1] / peak(k));
    mix(x, k, at, 1);
  });
  return x;
}

// A foul-line buzzer: an AC buzzer's armature slapping its contact 120 times a second, each slap
// ringing the diaphragm; harsh but not loud.
function buzzer(sr, rng) {
  const len = Math.round(0.9 * sr), x = new Float32Array(len), period = sr / 120;
  for (let k = 0; k * period < len - 0.05 * sr; k++) {
    const at = Math.round(k * period);
    addMode(x, at, 1450, 0.6, 0.012, sr, 0);
    addMode(x, at, 2650, 0.35, 0.009, sr, 0);
    addMode(x, at, 520, 0.5, 0.016, sr, 0);
  }
  const hum = new Float32Array(Math.round(period));
  for (let i = 0; i < hum.length; i++) hum[i] = 0.3 * Math.tanh(3 * Math.sin(2 * Math.PI * i / period));
  for (let i = 0; i < len; i++) x[i] += hum[i % hum.length];
  biquad(x, "highpass", 200, 0.7, sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    x[i] *= Math.min(1, t / 0.006) * Math.min(1, Math.max(0, (len / sr - t) / 0.04));
  }
  return scale(x, 0.35 / peak(x));
}

// ---- the whole bank ----------------------------------------------------------------------------------

/** Every sound the alley needs, rendered at sample rate sr. About 0.1 s of work on a desktop:
 *  do it once, early (it needs no AudioContext). */
export function synthesize(sr, seed) {
  const rng = mulberry32(seed === undefined ? 1 : seed), impacts = {};
  for (const kind in RECIPES) {
    const levels = CONTACT[kind].map(function (tau) {
      const v = [];
      for (let i = 0; i < VARIANTS[kind]; i++) v.push(RECIPES[kind](sr, tau, rng));
      return v;
    });
    let ref = 0;
    for (const x of levels[1]) ref += peak(x) / levels[1].length;
    const k = SOURCE_PEAK[kind] / ref;
    impacts[kind] = levels.map(function (l) { return l.map(function (x) { return trimmed(scale(x, k)); }); });
  }
  const s = {
    sampleRate: sr, impacts: impacts, roll: rollLoop(sr, rng), motor: motorLoop(sr, rng), hvac: hvacLoop(sr, rng), reverb: hallResponse(sr),
    clunk: [clunk(sr, rng), clunk(sr, rng)].map(trimmed), pinset: [pinset(sr, rng), pinset(sr, rng)].map(trimmed),
    sweep: [sweepClatter(sr, rng), sweepClatter(sr, rng)].map(trimmed), ballReturn: ballReturnSound(sr, rng), buzzer: buzzer(sr, rng),
  };
  s.neighbours = [true, true, false].map(function (strike, i) { return neighbourShot(sr, s, (seed || 1) * 31 + i, strike); });
  return s;
}

/** Pick from levels (impacts[kind], or anything shaped like it) the sound of a collision at
 *  `speed`: speed sets the contact (level), rng the variant. */
export function pickImpact(levels, kind, speed, rng) {
  const u = speed / REF_SPEED[kind];
  const l = levels[u < 0.45 ? 0 : u < 1.2 ? 1 : 2];
  return l[Math.floor(rng() * l.length)];
}

/** Pressure gain for an impact at `speed` relative to the buffer's REF_SPEED level. Radiated
 *  pressure goes nearly as the closing speed; capped so a freak solver spike stays a hit. */
export function impactGain(kind, speed) { return Math.min(2.5, Math.pow(speed / REF_SPEED[kind], 0.9)); }

/**
 * Another lane's shot, mono, as if 1 m from everything (audio.js places and attenuates it):
 * its ball rolling for rollTime (about NEIGHBOUR_ROLL_TIME) s, then its pins. -> { samples, rollTime }. strike: a full, fast rack going
 * down; otherwise a lighter hit. The event mix follows what sim.js produces for real shots.
 */
export function neighbourShot(sr, s, seed, strike) {
  const rng = mulberry32(seed), rollT = NEIGHBOUR_ROLL_TIME * (0.85 + rng() * 0.3);
  const len = Math.round((rollT + 1.9) * sr), x = new Float32Array(len), at0 = Math.round(rollT * sr);
  const roll = s.roll, off = Math.floor(rng() * roll.length), rate = 0.9 + rng() * 0.25, speedGain = Math.pow(rate, 1.5);
  for (let i = 0; i < at0 + 0.08 * sr; i++) {
    const p = (off + i * rate) % roll.length, j = Math.floor(p), f = p - j;
    const env = Math.min(1, i / (0.12 * sr)) * Math.min(1, Math.max(0, (at0 + 0.08 * sr - i) / (0.08 * sr)));
    x[i] = (roll[j] * (1 - f) + roll[(j + 1) % roll.length] * f) * env * speedGain;
  }
  const k = strike ? 1 : 0.45;
  const plan = [["ballpin", 7 * k, 0.35, 2.4], ["pinpin", 26 * k, 0.45, 1.2], ["pinfloor", 22 * k, 1.2, 0.8], ["pinwall", 7 * k, 0.9, 1], ["pit", 35 * k, 1.4, 0.9]];
  for (const p of plan) {
    for (let i = 0; i < Math.round(p[1]); i++) {
      const t = p[0] === "pit" ? 0.3 + rng() * p[2] : Math.pow(rng(), 1.6) * p[2], v = p[3] * (0.3 + 2 * rng() * rng());
      mix(x, pickImpact(s.impacts[p[0]], p[0], v, rng), at0 + Math.round(t * sr), impactGain(p[0], v));
    }
  }
  mix(x, s.impacts.ballpit[1][0], at0 + Math.round(0.33 * sr), 0.8);
  biquad(x, "lowpass", 4500, 0.7, sr);         // off-axis and through other players: a little duller
  return { samples: x, rollTime: rollT };
}

/** Soft bell tones (Hz), 0.11 s apart: a fundamental with a quiet octave and a fleeting upper partial. */
export function chimeTones(sr, notes) {
  const step = 0.11, len = Math.round(((notes.length - 1) * step + 1.0) * sr), x = new Float32Array(len);
  notes.forEach(function (f, i) {
    const at = Math.round(i * step * sr), n = new Float32Array(len - at);
    addMode(n, 0, f, 1, 0.9, sr, 0);
    addMode(n, 0, 2 * f, 0.22, 0.45, sr, 0);
    addMode(n, 0, 3.98 * f, 0.07, 0.15, sr, 0);
    fadeIn(n, 0, Math.round(0.004 * sr));
    mix(x, n, at, 1);
  });
  return scale(x, 1 / peak(x));
}

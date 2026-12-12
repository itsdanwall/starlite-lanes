/*
 * audio.js — the sound of the alley: where each sound happens, how loud it is when it gets to
 * you, and the room it happens in. What each sound *is* lives in sounds.js (no audio files).
 *
 *   const audio = createAudio();
 *   audio.unlock()                      call from a user gesture; browsers start audio suspended
 *   audio.setEnabled(on)
 *   audio.listen(position, forward)     the player's head and facing ([x,y,z] each), once a frame.
 *                                       This is also the clock that keeps the house ambience going.
 *   audio.rolling(speed, position, surface, slip, spin)
 *                                       the ball on the floor this frame. speed m/s (0, or no call,
 *                                       fades it out); surface "lane" | "deck" | "gutter" (default
 *                                       lane); slip m/s of the contact patch (a skidding ball is
 *                                       smoother and quieter); spin rad/s (sets the once-a-turn pulse)
 *   audio.impact(kind, speed, position) one collision; kind as in sim.drainEvents(), plus "ballpit"
 *                                       for the ball itself hitting the pit (the sim says "pit" for
 *                                       ball and pins alike) and "step" for the bowler's own footfall;
 *                                       speed m/s closing speed (a footfall's: the walking pace)
 *   audio.machine(seconds)              the pinsetter cycle: the sweep comes down over its first
 *                                       0.5 s, pins are set 0.4 s before the end, the sweep lifts last
 *   audio.ballReturn(seconds)           the ball back under the floor, arriving after `seconds`
 *   audio.foul()                        the foul-line buzzer
 *   audio.chime(notes)                  a short run of tones (Hz) for a strike or spare
 *
 * Every platform failure (no Web Audio, context refused) is absorbed here: the rest of the game
 * calls these unconditionally.
 *
 *   createSoundscape(context, opts)     the same sounds on any BaseAudioContext, so they can be
 *                                       rendered offline and measured; createAudio wraps one.
 *                                       opts: { sounds (from sounds.js synthesize; made if absent),
 *                                       and for tests seed, reverb, ambience, limiter — the last three
 *                                       default to true }. Also has .stats() -> voice counts.
 */
import {
  synthesize, hallResponse, pickImpact, impactGain, chimeTones, mulberry32, ROLL_REF_SPEED, RETURN_ARRIVAL,
} from "./sounds.js";

// ---- where things are (world metres, as main.js and sim.js use) --------------------------------

const DECK_POS = [0, 0.1, -19.0];               // middle of the pin deck, for the pinsetter's pins
const MACHINE_POS = [0, 0.9, -19.7];            // the pinsetter, behind the masking unit
const RETURN_POS = [-0.86, 0.55, 1.6];          // the ball return on the approach
const HOUSE_POS = [0, 2.4, -3.4];               // the score monitor: the lane's own little speaker
const NEIGHBOUR_LANES = [-6.88, -5.16, -3.44, -1.72, 1.72, 3.44, 5.16, 6.88];
const NEIGHBOUR_PINS_Z = -18.6, NEIGHBOUR_START_Z = -1.5;

// ---- the mix ---------------------------------------------------------------------------------------

const SAMPLE_RATE = 48000;           // the sounds are rendered at this rate; a context at another plays them resampled
const MAX_VOICES = 40;               // concurrent impact voices; past this the quietest-by-now is stolen
const IMPACT_EMITTERS = 4;           // HRTF panners shared by all collisions
const EMITTER_SNAP = 0.4;            // m: a hit this close to a sounding emitter plays from it
const FRAME_SPREAD = 0.014;          // s: a frame's collisions happened across its span; spread them back
const CRITICAL_DISTANCE = 8;         // m at which a source's direct sound equals the hall's reverb
const NEIGHBOUR_GAIN = 0.18;         // other lanes: further off than the geometry says, behind people
const NEIGHBOUR_SEND = 0.2;          // and wetter (heard mostly via the room)
const NEIGHBOUR_GAP = [5, 15];       // s between other lanes' shots
const MOTOR_LEVEL = 0.6, CLUNK_LEVEL = 1, CHIME_LEVEL = 0.45;
const MASTER = 0.7;                  // trim ahead of the limiter
const LIMIT = { threshold: -6, knee: 3, ratio: 20, attack: 0.001, release: 0.15 };

// What the ball rolls on: the bed under it colours the rumble (peaking EQs) and changes its level.
// lane: boards on a sub-floor (a boom near 90 Hz); deck: hard phenolic over a solid base, brighter;
// gutter: a moulded channel with air under it, hollow and resonant.
const SURFACES = {
  lane: { a: [90, 1.1, 6], b: [260, 1.4, 1], level: 1, bright: 1 },
  deck: { a: [140, 1.0, 3], b: [900, 1.2, 5], level: 1.2, bright: 1.4 },
  gutter: { a: [330, 5, 12], b: [740, 6, 8], level: 1.2, bright: 1.3 },
};
const ROLL_AM = 0.12;                // depth of the once-per-revolution pulse when truly rolling
const SKID_QUIET = 0.5, SKID_SMOOTH = 0.6;  // a ball skidding on oil: this much quieter, this much duller

export function createSoundscape(ctx, opts) {
  opts = Object.assign({ seed: 1, reverb: true, ambience: true, limiter: true }, opts);
  const rng = mulberry32(opts.seed * 7919 + 13);
  const s = opts.sounds || synthesize(SAMPLE_RATE, opts.seed), sr = s.sampleRate;
  const stats = { voices: 0, peakVoices: 0, played: 0, stolen: 0, dropped: 0 };
  let enabled = true;

  function buffer(channels) {
    const b = ctx.createBuffer(channels.length, channels[0].length, sr);
    channels.forEach(function (c, i) { b.getChannelData(i).set(c); });
    return b;
  }
  const impacts = {};
  for (const kind in s.impacts) impacts[kind] = s.impacts[kind].map(function (l) { return l.map(function (x) { return buffer([x]); }); });
  const roll = buffer([s.roll]), motor = buffer([s.motor]), clunks = s.clunk.map(function (x) { return buffer([x]); });
  const pinsets = s.pinset.map(function (x) { return buffer([x]); }), sweeps = s.sweep.map(function (x) { return buffer([x]); });
  const returnSound = buffer([s.ballReturn]), buzzer = buffer([s.buzzer]);
  const neighbourShots = s.neighbours.map(function (n) { return { buffer: buffer([n.samples]), rollTime: n.rollTime }; });
  const chimes = {};

  // ---- the bus: direct sound and a shared room, into a limiter ----
  const master = ctx.createGain();
  master.gain.value = MASTER;
  if (opts.limiter) {
    const lim = ctx.createDynamicsCompressor();
    for (const k in LIMIT) lim[k].value = LIMIT[k];
    master.connect(lim); lim.connect(ctx.destination);
  } else master.connect(ctx.destination);
  const dry = ctx.createGain(); dry.connect(master);
  const wet = ctx.createGain();
  wet.channelCount = 1; wet.channelCountMode = "explicit";
  if (opts.reverb) {
    const room = ctx.createConvolver();
    room.normalize = false;
    // A convolver's response must be at the context's own rate (every other buffer is resampled).
    const ir = ctx.sampleRate === sr ? s.reverb : hallResponse(ctx.sampleRate);
    const irBuffer = ctx.createBuffer(2, ir[0].length, ctx.sampleRate);
    irBuffer.getChannelData(0).set(ir[0]); irBuffer.getChannelData(1).set(ir[1]);
    room.buffer = irBuffer;
    wet.connect(room); room.connect(master);
  }

  // An emitter is a fixed point sounds come from: HRTF-panned and distance-attenuated direct
  // sound, plus a send to the room that distance does not reduce (the reverberant field is
  // everywhere), so far things are quieter and wetter without anything special-cased.
  function emitter(pos, model, send) {
    const input = ctx.createGain(), pan = ctx.createPanner(), toRoom = ctx.createGain();
    pan.panningModel = model; pan.distanceModel = "inverse"; pan.refDistance = 1; pan.rolloffFactor = 1; pan.maxDistance = 10000;
    place(pan, pos, 0, false);
    input.connect(pan); pan.connect(dry);
    toRoom.gain.value = send; input.connect(toRoom); toRoom.connect(wet);
    return { input: input, pan: pan, busyUntil: 0 };
  }
  const SEND = 1 / CRITICAL_DISTANCE;
  const ball = emitter([0, 0.1, -1], "HRTF", SEND);
  const spots = [];
  for (let i = 0; i < IMPACT_EMITTERS; i++) { const e = emitter(DECK_POS, "HRTF", SEND); e.pos = DECK_POS.slice(); spots.push(e); }

  // The emitter a collision at pos plays from: one already sounding nearby, else the longest-idle
  // one moved there, else (all busy elsewhere) the nearest. At 18 m, 0.4 m is about a degree.
  function spotFor(pos, now) {
    let near = spots[0], nd = Infinity, idle = null;
    for (const e of spots) {
      const d = Math.hypot(e.pos[0] - pos[0], e.pos[1] - pos[1], e.pos[2] - pos[2]);
      if (d < nd) { nd = d; near = e; }
      if (e.busyUntil <= now && (!idle || e.busyUntil < idle.busyUntil)) idle = e;
    }
    if (nd <= EMITTER_SNAP || !idle) return near;
    idle.pos[0] = pos[0]; idle.pos[1] = pos[1]; idle.pos[2] = pos[2];
    place(idle.pan, pos, now, false);
    return idle;
  }
  const machineEm = emitter(MACHINE_POS, "HRTF", SEND);
  const returnEm = emitter(RETURN_POS, "HRTF", SEND);
  const house = emitter(HOUSE_POS, "HRTF", SEND);
  const neighbours = [0, 1].map(function () { return emitter([-3.44, 0.2, NEIGHBOUR_PINS_Z], "equalpower", NEIGHBOUR_SEND); });

  // ---- the ball's rumble: one looping chain, steered every frame ----
  const rollSrc = ctx.createBufferSource(), rollLp = ctx.createBiquadFilter(), rollA = ctx.createBiquadFilter(), rollB = ctx.createBiquadFilter();
  const rollAm = ctx.createGain(), rollLevel = ctx.createGain(), lfo = ctx.createOscillator(), lfoDepth = ctx.createGain();
  rollSrc.buffer = roll; rollSrc.loop = true;
  rollLp.type = "lowpass"; rollLp.Q.value = 0.5;
  rollA.type = rollB.type = "peaking";
  rollLevel.gain.value = 0; lfoDepth.gain.value = 0; lfo.frequency.value = 10;
  rollSrc.connect(rollLp); rollLp.connect(rollA); rollA.connect(rollB); rollB.connect(rollAm); rollAm.connect(rollLevel); rollLevel.connect(ball.input);
  lfo.connect(lfoDepth); lfoDepth.connect(rollAm.gain);
  rollSrc.start(); lfo.start();
  let rollSurface = null, rollTarget = -1, rollBright = -1, rollTurn = -1;
  setSurface("lane", 0);

  function setSurface(name, t) {
    const sf = SURFACES[name] || SURFACES.lane;
    rollSurface = name;
    rollA.frequency.setTargetAtTime(sf.a[0], t, 0.03); rollA.Q.setTargetAtTime(sf.a[1], t, 0.03); rollA.gain.setTargetAtTime(sf.a[2], t, 0.03);
    rollB.frequency.setTargetAtTime(sf.b[0], t, 0.03); rollB.Q.setTargetAtTime(sf.b[1], t, 0.03); rollB.gain.setTargetAtTime(sf.b[2], t, 0.03);
  }

  // ---- the house: air handling, always on ----
  if (opts.ambience) {
    const hvac = ctx.createBufferSource();
    hvac.buffer = buffer(s.hvac); hvac.loop = true;
    hvac.connect(dry); hvac.start();
  }
  let nextNeighbour = 3 + rng() * 5;

  // ---- one-shot voices ----
  const active = [];

  // Play `buf` from emitter `em`. Impact voices (pooled) share MAX_VOICES: when full, the voice
  // that is quietest by now is faded out to make room, unless the newcomer is quieter still.
  function play(buf, em, gain, when, rate, pooled, offset) {
    const now = ctx.currentTime;
    rate = rate || 1;
    if (pooled && active.length >= MAX_VOICES) {
      let q = -1, ql = Infinity;
      for (let i = 0; i < active.length; i++) {
        const v = active[i], left = Math.max(0, v.end - now) / (v.end - v.t0), l = v.level * left * left;
        if (l < ql) { ql = l; q = i; }
      }
      if (gain <= ql) { stats.dropped++; return null; }
      const v = active[q];
      v.g.gain.setTargetAtTime(0, now, 0.004);
      v.src.stop(now + 0.03);
      active.splice(q, 1);
      stats.stolen++;
    }
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; src.playbackRate.value = rate; g.gain.value = gain;
    src.connect(g); g.connect(em.input);
    src.start(Math.max(when, now), offset || 0);
    const v = { src: src, g: g, t0: when, end: when + (buf.duration - (offset || 0)) / rate, level: gain };
    src.onended = function () {
      g.disconnect();
      const i = active.indexOf(v);
      if (i >= 0) active.splice(i, 1);
      stats.voices = active.length;
    };
    em.busyUntil = Math.max(em.busyUntil, v.end);
    if (pooled) { active.push(v); stats.voices = active.length; stats.peakVoices = Math.max(stats.peakVoices, active.length); }
    stats.played++;
    return v;
  }

  // Another lane's shot, somewhere along the house: the ball rolls away from its bowler, then the
  // rack goes, then (a little later) that lane's pinsetter.
  function neighbour(when) {
    const em = neighbours[0].busyUntil < when ? neighbours[0] : neighbours[1].busyUntil < when ? neighbours[1] : null;
    if (!em) return;
    const shot = neighbourShots[Math.floor(rng() * neighbourShots.length)];
    const x = NEIGHBOUR_LANES[Math.floor(rng() * NEIGHBOUR_LANES.length)];
    if (em.pan.positionX) {
      em.pan.positionX.setValueAtTime(x, when);
      em.pan.positionZ.setValueAtTime(NEIGHBOUR_START_Z, when);
      em.pan.positionZ.linearRampToValueAtTime(NEIGHBOUR_PINS_Z, when + shot.rollTime);
    } else em.pan.setPosition(x, 0.2, NEIGHBOUR_PINS_Z);
    play(shot.buffer, em, NEIGHBOUR_GAIN * (0.6 + 0.6 * rng()), when, 1, false);
    const whirr = play(motor, em, 0, when + shot.rollTime + 1.4, 1, false);
    whirr.src.loop = true;
    whirr.g.gain.setValueAtTime(0, when + shot.rollTime + 1.4);
    whirr.g.gain.setTargetAtTime(NEIGHBOUR_GAIN * 0.5, when + shot.rollTime + 1.4, 0.1);
    whirr.g.gain.setTargetAtTime(0, when + shot.rollTime + 4.2, 0.1);
    whirr.src.stop(when + shot.rollTime + 4.9);
    em.busyUntil = when + shot.rollTime + 5;
  }

  return {
    setEnabled: function (on) {
      enabled = on;
      master.gain.setTargetAtTime(on ? MASTER : 0, ctx.currentTime, 0.03);
    },

    listen: function (pos, fwd) {
      const l = ctx.listener;
      if (l.positionX) {
        l.positionX.value = pos[0]; l.positionY.value = pos[1]; l.positionZ.value = pos[2];
        l.forwardX.value = fwd[0]; l.forwardY.value = fwd[1]; l.forwardZ.value = fwd[2];
        l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
      } else {
        l.setPosition(pos[0], pos[1], pos[2]); l.setOrientation(fwd[0], fwd[1], fwd[2], 0, 1, 0);
      }
      const now = ctx.currentTime;
      if (opts.ambience && now + 0.25 > nextNeighbour) {
        const when = Math.max(now + 0.05, nextNeighbour);
        nextNeighbour = when + NEIGHBOUR_GAP[0] + rng() * (NEIGHBOUR_GAP[1] - NEIGHBOUR_GAP[0]);
        if (enabled) neighbour(when);
      }
    },

    rolling: function (speed, pos, surface, slip, spin) {
      const t = ctx.currentTime;
      speed = speed > 0 ? speed : 0;
      if (speed === 0) {
        if (rollTarget !== 0) { rollLevel.gain.setTargetAtTime(0, t, 0.05); lfoDepth.gain.setTargetAtTime(0, t, 0.05); rollTarget = 0; }
        return;
      }
      if (pos) place(ball.pan, pos, t, rollTarget > 0);     // glide while rolling; jump to a new ball
      const name = SURFACES[surface] ? surface : "lane", sf = SURFACES[name];
      if (name !== rollSurface) setSurface(name, t);
      const skid = Math.min(1, (slip || 0) / speed), u = speed / ROLL_REF_SPEED;
      const level = Math.pow(u, 1.5) * sf.level * (1 - SKID_QUIET * skid);
      if (Math.abs(level - rollTarget) > 0.01 * rollTarget + 1e-4) {
        rollLevel.gain.setTargetAtTime(level, t, 0.04);
        lfoDepth.gain.setTargetAtTime(ROLL_AM * (1 - skid), t, 0.04);
        rollSrc.playbackRate.setTargetAtTime(Math.min(1.4, 0.35 + 0.65 * u), t, 0.05);
        rollTarget = level;
      }
      const bright = (250 + 160 * speed) * sf.bright * (1 - SKID_SMOOTH * skid);
      if (Math.abs(bright - rollBright) > 0.02 * rollBright) { rollLp.frequency.setTargetAtTime(bright, t, 0.04); rollBright = bright; }
      const turn = Math.max(1, (spin > 0 ? spin : speed / 0.108) / (2 * Math.PI));       // revolutions per second
      if (Math.abs(turn - rollTurn) > 0.02 * rollTurn) { lfo.frequency.setTargetAtTime(turn, t, 0.05); rollTurn = turn; }
    },

    impact: function (kind, speed, pos) {
      if (!enabled || !impacts[kind] || !(speed > 0)) return;
      const now = ctx.currentTime, ballHit = kind === "balllane" || kind === "ballgutter" || kind === "ballpit";
      let em = ball;
      if (ballHit) place(ball.pan, pos, now, false);       // the ball's own emitter, so it lands where it rolls
      else em = spotFor(pos, now);
      play(pickImpact(impacts[kind], kind, speed, rng), em, impactGain(kind, speed), now + 0.004 + rng() * FRAME_SPREAD, 0.96 + rng() * 0.08, true);
    },

    machine: function (seconds) {
      if (!enabled) return;
      const t = ctx.currentTime + 0.02, end = t + seconds;
      const m = play(motor, machineEm, 0, t, 1, false);
      m.src.loop = true;
      m.src.playbackRate.setValueAtTime(0.45, t); m.src.playbackRate.setTargetAtTime(1, t, 0.15);
      m.src.playbackRate.setTargetAtTime(0.45, end - 0.3, 0.2);
      m.g.gain.setValueAtTime(0, t); m.g.gain.setTargetAtTime(MOTOR_LEVEL, t, 0.08); m.g.gain.setTargetAtTime(0, end - 0.25, 0.12);
      m.src.stop(end + 0.6);
      play(clunks[0], machineEm, CLUNK_LEVEL, t + 0.45, 1, false);                  // sweep down onto its stops
      play(sweeps[Math.floor(rng() * 2)], spotFor(DECK_POS, t), 0.8, t + 0.8, 1, false);    // deadwood shoved into the pit
      play(pinsets[Math.floor(rng() * 2)], spotFor(DECK_POS, t), 1, end - 0.42, 1, false);  // the table sets the pins
      play(clunks[1], machineEm, CLUNK_LEVEL * 0.6, end - 0.03, 1, false);          // sweep up
    },

    ballReturn: function (seconds) {
      if (!enabled) return;
      const now = ctx.currentTime, start = now + seconds - RETURN_ARRIVAL;
      play(returnSound, returnEm, 1, Math.max(now, start), 1, false, Math.max(0, now - start));
    },

    foul: function () { if (enabled) play(buzzer, house, 1, ctx.currentTime + 0.01, 1, false); },

    chime: function (notes) {
      if (!enabled || !notes || !notes.length) return;
      const key = notes.join(",");
      if (!chimes[key]) chimes[key] = buffer([chimeTones(sr, notes)]);
      play(chimes[key], house, CHIME_LEVEL, ctx.currentTime + 0.01, 1, false);
    },

    stats: function () { return Object.assign({}, stats); },
  };
}

/** The game's sound: one real AudioContext, created on the first user gesture. */
export function createAudio() {
  let ctx = null, scape = null, sounds = null, enabled = true;
  // Rendering the sounds is a fraction of a second's work and needs no AudioContext, so it is done
  // shortly after load, well before a gesture can ask for them (and not inside that gesture).
  const warm = setTimeout(function () { if (!sounds) sounds = synthesizeOrNull(); }, 600);
  function call(name) {
    return function (a, b, c, d, e) { if (scape) scape[name](a, b, c, d, e); };
  }
  return {
    unlock: function () {
      if (!ctx) {
        ctx = openContext();
        clearTimeout(warm);
        if (ctx && !sounds) sounds = synthesizeOrNull();
        scape = ctx && sounds ? soundscapeOrNull(ctx, sounds) : null;
        if (scape) scape.setEnabled(enabled);
      }
      if (ctx && ctx.state !== "running") resume(ctx);
    },
    setEnabled: function (on) { enabled = on; if (scape) scape.setEnabled(on); },
    listen: call("listen"), rolling: call("rolling"), impact: call("impact"), machine: call("machine"),
    ballReturn: call("ballReturn"), foul: call("foul"), chime: call("chime"),
  };
}

// ---- platform guards (the only places a browser's audio can fail) ----------------------------------

/** Move a panner to pos at time t; glide: ease there over ~15 ms (a moving source, so its
 *  distance gain and HRTF do not step every frame) rather than jump (a new sound somewhere). */
function place(pan, pos, t, glide) {
  if (!pan.positionX) { pan.setPosition(pos[0], pos[1], pos[2]); return; }
  const ps = [pan.positionX, pan.positionY, pan.positionZ];
  for (let i = 0; i < 3; i++) {
    if (glide) ps[i].setTargetAtTime(pos[i], t, 0.015);
    else ps[i].setValueAtTime(pos[i], t);
  }
}

function openContext() {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctx) return null;
  try { return new Ctx({ latencyHint: "interactive" }); } catch (e) { return null; }
}

// A failure past this point is a bug, not the platform: the game plays on silent, but says so.
function soundscapeOrNull(ctx, sounds) {
  try { return createSoundscape(ctx, { sounds: sounds }); } catch (e) { console.error("sound off:", e); return null; }
}

function synthesizeOrNull() {
  try { return synthesize(SAMPLE_RATE, 1); } catch (e) { console.error("sound off:", e); return null; }
}

function resume(ctx) {
  try { const p = ctx.resume(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* stays silent */ }
}

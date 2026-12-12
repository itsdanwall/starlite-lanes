/*
 * approach.js — the walk to the foul line, for a bowler with no room to walk.
 *
 * A bowler takes four or five steps to the line and times the swing to them; a
 * living room has space for one. With this on, the alley carries the player
 * the rest of the way. The decisions:
 *
 *  - It goes when the bowler goes. Holding the ball still is the stance (the
 *    approach is "set"); the ball then dropping or drawing back out of the
 *    stance, the pushaway falling into the swing, is the first step. Lifting
 *    the ball or moving it slowly starts nothing.
 *  - It arrives when the ball does. The walk is paced by the bowler's own
 *    tempo, the time their last few deliveries took from first step to letting
 *    go, so that it is in its last, slowing stride (the slide) as the ball
 *    leaves the hand, from however far back they stand. Standing further back
 *    is a quicker walk, up to MAX_SPEED; past that it arrives late instead.
 *  - It is easy on the stomach: straight ahead only, speed eased in and out
 *    with no jolt, and it never passes the line. Let go early and it slides to
 *    a stop where it is.
 *
 * Interface
 *   Approach.create(tempo?)          -> a    tempo: a.tempo saved from an earlier sitting
 *   Approach.step(a, t, dt, input)   -> metres to carry the bowler toward the pins this frame (>= 0)
 *       t, dt: seconds. input: { held: a hand has the ball,
 *         hand: [x,y,z] that hand's velocity relative to the bowler's body, m/s, pins toward -z (null: not tracked),
 *         toLine: metres the bowler has still to go to where the walk stops (<= 0: there) }
 *   Approach.delivered(a, t)         a delivery left the hand at t: the tempo learns from it
 *   a.phase     "idle" (no ball) | "stance" (ball held) | "set" (held still: the next drop goes) | "walking"
 *               | "there" (at the line, ball still in hand) | "sliding" (stopping once the ball has gone)
 *   a.speed     m/s the bowler is being carried at
 *   a.strides   footfalls so far in this walk
 *   a.tempo     s from first step to letting go
 */
const Approach = (function () {
  "use strict";

  const STILL = 0.35;             // m/s: a ball hand slower than this is holding a stance
  const SET_TIME = 0.35;          // s of that before the approach is set
  const GO = 0.8;                 // m/s down or back that is the ball leaving the stance
  const TEMPO = 1.4;              // s, until the bowler's own is known: a drop, a backswing and a swing
  const TEMPO_RANGE = [0.8, 3];   // s: a snatched swing .. a deliberate five-step
  const REMEMBER = 3;             // deliveries the tempo is the median of, so one odd one changes nothing
  const SLIDE = 0.25;             // s of walk still to run when the ball is due to leave the hand
  const MAX_SPEED = 2.2;          // m/s at the walk's fastest: the last steps of a brisk approach
  const BRAKE = 5;                // m/s^2 stopping after an early release (a sliding shoe, about half a g)
  const STRIDE = 0.7;             // m between footfalls

  function create(tempo) {
    return { phase: "idle", speed: 0, strides: 0, tempo: clampTempo(tempo || TEMPO), recent: [], still: 0, started: 0, elapsed: 0, length: 0, time: 0, walked: 0 };
  }
  function clampTempo(s) { return Math.max(TEMPO_RANGE[0], Math.min(TEMPO_RANGE[1], s)); }

  function step(a, t, dt, input) {
    const toLine = Math.max(0, input.toLine), v = input.hand;
    if (!input.held) {
      // The ball has gone (thrown, put down, or lost with the tracking): stop from whatever speed this is.
      a.phase = a.speed > 0 ? "sliding" : "idle";
      a.speed = Math.max(0, a.speed - BRAKE * dt);
      return Math.min(a.speed * dt, toLine);
    }
    if (a.phase === "idle" || a.phase === "sliding") { a.phase = "stance"; a.still = 0; a.speed = 0; }
    if (a.phase === "stance" && v) {
      a.still = Math.hypot(v[0], v[1], v[2]) < STILL ? a.still + dt : 0;
      if (a.still >= SET_TIME) a.phase = "set";
    } else if (a.phase === "set" && v && Math.max(-v[1], v[2]) > GO && toLine > 0) {
      a.phase = "walking"; a.started = t; a.elapsed = 0; a.walked = 0; a.strides = 0;
      a.length = toLine;
      // Eased from rest to rest, the walk's top speed is 1.5 times its mean.
      a.time = Math.max(a.tempo + SLIDE, 1.5 * a.length / MAX_SPEED);
      return 0;  // the first step starts now
    }
    if (a.phase !== "walking") return 0;
    // Use the same bounded frame time for progress and speed. Catching up to
    // wall time after a stall would add a burst of speed to the ball.
    // Keep started on the headset clock for learning the bowler's tempo.
    a.elapsed += dt;
    const u = Math.min(1, a.elapsed / a.time);
    const move = Math.max(0, Math.min(a.length * u * u * (3 - 2 * u) - a.walked, toLine));
    a.walked += move;
    a.speed = move / dt;
    a.strides = Math.floor(a.walked / STRIDE + 0.5);
    if (u >= 1 || toLine - move <= 0) { a.phase = "there"; a.speed = 0; }
    return move;
  }

  function delivered(a, t) {
    if (a.phase !== "walking" && a.phase !== "there") return;
    a.recent.push(clampTempo(t - a.started));
    if (a.recent.length > REMEMBER) a.recent.shift();
    a.tempo = a.recent.slice().sort(function (x, y) { return x - y; })[a.recent.length >> 1];
  }

  return { create: create, step: step, delivered: delivered };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Approach;

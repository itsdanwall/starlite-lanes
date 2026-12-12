/*
 * calls.js — what just happened, in bowling's own words.
 *
 * Owns the bowler's vocabulary for a delivery: the shot read in the bowler's
 * own boards (a left-hander counts from the left gutter, so the pocket is
 * board 17.5 for everybody), the call of the hit (flush, high, light,
 * Brooklyn, nose ...), and the name of the leave (10 pin, 7-10, bucket,
 * Greek church, washout ...) with the USBC definition of a split.
 *
 * Interface
 *   Calls.read(shot, hand)     -> reading: a sim.shot in the bowler's own terms (hand: "right" | "left")
 *       { hand, mph, entryMph, revs, rotation, tilt, launch, loft, laydown, arrows, breakpoint:{board,feet}|null,
 *         entry:{board,angle}|null, gutter, firstPin, pinsDown, flare, exit }
 *       boards count from the bowler's own outside gutter (1..39); launch is degrees toward the
 *       outside (board 1); rotation is positive when the ball hooks toward the pocket; exit is the
 *       last board the ball was on the lane (where it left for the gutter or the deck).
 *   Calls.ownBoard(board, hand) -> a lane board (counted from the right) in the bowler's count; its own inverse
 *   Calls.hit(reading, strike) -> { id, name, offset }  where the ball met the pins
 *       id: "pocket" | "high" | "nose" | "brooklyn" | "light" | "thin" | "over" | "wide" | "gutter" | "none"
 *       (over: missed the head pin on the high side, crossed right over; wide: missed it on the light side);
 *       offset: entry board minus the pocket (+ high), or null
 *   Calls.leave(standing)      -> { pins: [numbers], count, name, split }
 *       standing: boolean[10] by pin number - 1, as sim.standing() gives it. name is "" for a strike.
 *   Calls.isSplit(standing)    -> boolean, the USBC rule (head pin down, and a pin down between or
 *                                 immediately ahead of standing pins)
 *   Calls.pinBoard(pin, hand)  -> board (own count) of pin number 1..10
 *   Calls.POCKET               17.5
 */
const Calls = (function () {
  "use strict";

  const Spec = (typeof LaneSpec !== "undefined") ? LaneSpec : require("./lanespec.js");
  const MPH = 0.44704;
  const POCKET = Spec.POCKET_BOARD;
  const HEAD = 20;                         // board under the head pin

  function ownBoard(board, hand) { return hand === "left" ? 40 - board : board; }

  function read(shot, hand) {
    const own = function (b) { return b === null || b === undefined ? null : ownBoard(b, hand); };
    const sign = hand === "left" ? -1 : 1;
    return {
      hand: hand === "left" ? "left" : "right",
      mph: shot.speed / MPH,
      entryMph: shot.entry ? shot.entry.speed / MPH : null,
      revs: shot.revs,
      rotation: sign * shot.axisRotation,
      tilt: Math.abs(shot.axisTilt),
      launch: sign * shot.launchAngle,
      loft: shot.laydown ? shot.laydown.feet : null,
      laydown: shot.laydown ? own(shot.laydown.board) : null,
      arrows: own(shot.arrows),
      breakpoint: shot.breakpoint ? { board: own(shot.breakpoint.board), feet: shot.breakpoint.feet } : null,
      entry: shot.entry && !shot.gutter ? { board: own(shot.entry.board), angle: shot.entry.angle } : null,
      gutter: !!shot.gutter,
      firstPin: shot.firstPin,
      pinsDown: shot.pinsDown,
      flare: shot.flare,
      exit: shot.path.length ? own(Spec.xToBoard(shot.path[shot.path.length - 1].x)) : null,
    };
  }

  // ---- the hit ------------------------------------------------------------
  //
  // Boards are about 1.06 in; the ball is about 8 boards wide and a pin about 4.5,
  // so the ball's centre touches the head pin anywhere within ~6.3 boards of board 20; wider than that
  // it can still take the 3 (or 2) and the pins behind, which is a thin hit or a Brooklyn, not a miss.
  // The bands below are where bowlers draw the lines, in boards of ball centre at the deck.

  function hit(r, strike) {
    if (r.gutter) return { id: "gutter", name: "Gutter", offset: null };
    if (!r.entry) return { id: "none", name: "", offset: null };
    const d = r.entry.board - POCKET;
    let id;
    if (r.firstPin < 0) id = d > 0 ? "over" : "wide";            // touched no pin at all
    else if (Math.abs(d) <= 1) id = "pocket";
    else if (d > 1 && d <= 2) id = "high";
    else if (d > 2 && d <= 4) id = "nose";
    else if (d > 4) id = "brooklyn";
    else if (d >= -2.5) id = "light";
    else id = "thin";
    const names = { pocket: "Flush pocket", high: "High pocket", nose: "Nose hit", brooklyn: "Brooklyn", light: "Light pocket", thin: "Thin hit" };
    let name = names[id];
    if (strike && id !== "pocket") name = (id === "brooklyn" ? "Brooklyn" : id === "nose" ? "Lucky" : id === "high" ? "High" : "Light") + " strike";
    if (id === "over" || id === "wide") name = "Missed " + ((id === "over") === (r.hand === "right") ? "left" : "right");
    return { id: id, name: name, offset: d };
  }

  // ---- the leave ----------------------------------------------------------

  // Pins behind each pin, left then right as the bowler sees them (pin numbers).
  const BEHIND = { 1: [2, 3], 2: [4, 5], 3: [5, 6], 4: [7, 8], 5: [8, 9], 6: [9, 10] };
  const ROW_OF = [0, 1, 1, 2, 2, 2, 3, 3, 3, 3];
  const COL_OF = [0, -0.5, 0.5, -1, 0, 1, -1.5, -0.5, 0.5, 1.5];    // in pin spacings, + to the right

  // Pin indices 0..9 with no pin spot between them: touching neighbours, or one hidden right behind the other.
  function adjacent(a, b) {
    const dr = Math.abs(ROW_OF[a] - ROW_OF[b]), dc = Math.abs(COL_OF[a] - COL_OF[b]);
    return (dr === 0 && dc === 1) || (dr === 1 && dc === 0.5) || (dr === 2 && dc === 0);     // the last: a sleeper (2-8)
  }

  function isSplit(standing) {
    if (standing[0]) return false;
    const up = [];
    for (let i = 0; i < 10; i++) if (standing[i]) up.push(i);
    if (up.length < 2) return false;
    // (b) a pin down immediately ahead of two standing pins.
    for (const p in BEHIND) {
      const pair = BEHIND[p];
      if (!standing[p - 1] && standing[pair[0] - 1] && standing[pair[1] - 1]) return true;
    }
    // (a) a pin down between standing pins: the standing pins do not form one touching group.
    const seen = [up[0]], stack = [up[0]];
    while (stack.length) {
      const a = stack.pop();
      for (const b of up) if (seen.indexOf(b) < 0 && adjacent(a, b)) { seen.push(b); stack.push(b); }
    }
    return seen.length < up.length;
  }

  const NAMED = {
    "7-10": "7-10 split", "4-6-7-10": "Big four", "4-6-7-8-10": "Greek church", "4-6-7-9-10": "Greek church",
    "2-4-5-8": "Bucket", "3-5-6-9": "Bucket", "2-7": "Baby split", "3-10": "Baby split",
    "5-7-10": "Lily", "2-7-10": "Christmas tree", "3-7-10": "Christmas tree",
    "5-10": "Dime store", "5-7": "Dime store", "8-10": "Cincinnati", "7-9": "Cincinnati",
    "1-2-4-7": "Picket fence", "1-3-6-10": "Picket fence", "2-8": "Sleeper", "3-9": "Sleeper", "1-5": "Sleeper",
    "4-6": "4-6 split", "4-7-10": "Big three", "6-7-10": "Big three",
  };

  function leave(standing) {
    const pins = [];
    for (let i = 0; i < 10; i++) if (standing[i]) pins.push(i + 1);
    const key = pins.join("-"), split = isSplit(standing);
    let name;
    if (pins.length === 0) name = "";
    else if (pins.length === 10) name = "All ten";
    else if (NAMED[key]) name = NAMED[key] + (/^\d/.test(NAMED[key]) ? "" : " (" + key + ")");
    else if (pins.length === 1) name = key + " pin";
    else if (pins.length > 5) name = pins.length + " pins";
    else if (standing[0] && isSplit(standing.map(function (s, i) { return i === 0 ? false : s; }))) name = "Washout (" + key + ")";
    else name = key + (split ? " split" : "");
    return { pins: pins, count: pins.length, name: name, split: split };
  }

  function pinBoard(pin, hand) {
    return ownBoard(Spec.xToBoard(Spec.PIN_SPOTS[pin - 1].x), hand);
  }

  return { read: read, ownBoard: ownBoard, hit: hit, leave: leave, isSplit: isSplit, pinBoard: pinBoard, POCKET: POCKET };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Calls;

/*
 * coach.js — the adjustment a good coach would call after a ball.
 *
 * Reads one delivery (a Calls reading, plus the pins before and after it) and
 * says, in one or two short lines, what happened and what to change. The
 * rules are the ones bowlers are taught:
 *
 *   - Strike ball: move in the direction of the miss. Missed high (left of the
 *     pocket for a right-hander) -> move left; light -> move right. Feet move
 *     about one board per board of miss, eyes half as far ("2 and 1"): the
 *     ball then crosses different oil at a different angle and finishes about
 *     a board and a half to two boards the other way per 2-and-1.
 *   - The same line finishing steadily higher means the track is drying out:
 *     move before it costs a strike. Steadily lighter means carrydown.
 *   - Spares: a straight ball across the lane to the key pin, corner pins
 *     from the far side ("cross-lane"); a miss is fixed by a parallel move of
 *     feet and target, since a straight ball goes where it is aimed.
 *
 * Everything is in the bowler's own boards (Calls.read), so it holds for a
 * left-hander as it does for a right-hander; the words left/right are put
 * back in physical terms only when the text is written.
 *
 * Interface
 *   Coach.advise({ reading, before, after, foul, history, cover, fullRack? })
 *       -> { say: [headline, line?], move: { feet, target } | null, next: { laydown, arrows } | null }
 *     reading   Calls.read() of the ball just thrown
 *     before    boolean[10] standing when it was thrown (all true: a full rack)
 *     after     boolean[10] standing once it settled
 *     history   earlier readings of this bowler's full-rack balls, oldest first (for trends)
 *     cover     the ball's coverstock id (spare advice suggests plastic)
 *     move      boards to move, + toward the bowler's own left gutter (board 39): feet at the
 *               laydown, target at the arrows. null: keep the line.
 *     next      the line to try next, as laydown board and arrows board (own count), if known
 *   Coach.spareLine(standing, hand) -> { laydown, arrows, entry, target, pins } own boards
 *       a straight line that picks the leave up: lay the ball down on `laydown`, cross the
 *       arrows at `arrows`; it reaches the head pin's row at board `entry`.
 *   Coach.spareTip(standing, hand, cover) -> one line to show before a spare ball
 *   Coach.DRILLS                [{ id, name, sets }] spare practice: each set is a leave (pin numbers)
 *   Coach.drill(id, n)          -> boolean[10] the leave to rack for the nth ball of a drill (cycles its sets)
 *   Coach.arrowsFor(laydown, launch)  -> board at the arrows of a straight line (launch: deg toward board 1)
 *   Coach.launchFor(laydown, arrows)  -> launch angle (deg toward board 1) through those two boards
 *   Coach.applyMove({ laydown, launch }, move) -> { laydown, launch } the line after the move
 */
const Coach = (function () {
  "use strict";

  const node = typeof module !== "undefined" && module.exports;
  const Spec = node ? require("./lanespec.js") : LaneSpec;
  const CallsLib = node ? require("./calls.js") : Calls;

  const ARROWS_FT = 15;
  const BOARDS_PER_FOOT = 12 / (Spec.BOARD_WIDTH / Spec.INCH);       // ~11.3 boards of width per foot
  const ROW_FT = 12 * Math.sqrt(3) / 2 / 12;                         // pin row spacing, feet

  function arrowsFor(laydown, launch) { return laydown - Math.tan(launch * Math.PI / 180) * ARROWS_FT * BOARDS_PER_FOOT; }
  function launchFor(laydown, arrows) { return Math.atan((laydown - arrows) / (ARROWS_FT * BOARDS_PER_FOOT)) * 180 / Math.PI; }
  function applyMove(line, move) {
    const a = arrowsFor(line.laydown, line.launch), l = line.laydown + move.feet;
    return { laydown: l, launch: launchFor(l, a + move.target) };
  }

  // ---- words ----------------------------------------------------------------

  function side(n, hand) { return (n > 0) === (hand !== "left") ? "left" : "right"; }     // own +boards -> physical
  function boards(n) { const a = Math.round(Math.abs(n) * 2) / 2; return (a === 0.5 ? "half a" : String(a).replace(".5", "½")) + (a === 1 || a === 0.5 ? " board" : " boards"); }
  function round(b) { return String(Math.round(b * 2) / 2).replace(/^0?\.5$/, "½").replace(".5", "½"); }
  function moveText(m, hand) {
    if (m.target === 0) return "Move " + boards(m.feet) + " " + side(m.feet, hand) + ", same target.";
    if (m.feet === 0) return "Same feet; aim " + boards(m.target) + " " + side(m.target, hand) + " at the arrows.";
    if (m.feet === m.target) return "Move feet and target " + boards(m.feet) + " " + side(m.feet, hand) + ".";
    return "Move " + round(Math.abs(m.feet)) + " and " + round(Math.abs(m.target)) + " " + side(m.feet, hand) + " (feet " + round(Math.abs(m.feet)) + ", eyes " + round(Math.abs(m.target)) + ").";
  }

  // A strike-ball correction for a miss of `miss` boards (+ high): one board of feet per board missed, eyes half.
  function strikeMove(miss) {
    const feet = Math.sign(miss) * Math.min(6, Math.max(1, Math.round(Math.abs(miss))));
    return { feet: feet, target: Math.round(feet) / 2 };
  }

  // ---- spare lines ------------------------------------------------------------

  function spareLine(standing, hand) {
    const pins = [];
    for (let i = 0; i < 10; i++) if (standing[i]) pins.push({ n: i + 1, b: CallsLib.pinBoard(i + 1, hand), row: [0, 1, 1, 2, 2, 2, 3, 3, 3, 3][i] });
    if (!pins.length) return null;
    let target = pins;
    const span = function (ps) { const bs = ps.map(function (p) { return p.b; }); return { lo: Math.min.apply(null, bs), hi: Math.max.apply(null, bs) }; };
    // The ball touches pins within ~6.3 boards of its centre, so it can cover about 12 boards at once.
    // A wider split cannot all be had: take the side with more pins (ties: the one nearer the front, then the light side).
    if (span(pins).hi - span(pins).lo > 12 && CallsLib.isSplit(standing)) {
      const groups = [];
      for (const p of pins) {
        const g = groups.find(function (gr) { return gr.some(function (q) { return Math.abs(q.b - p.b) <= 12 && Math.abs(q.row - p.row) <= 1 && Math.abs(q.b - p.b) < 7; }); });
        if (g) g.push(p); else groups.push([p]);
      }
      groups.sort(function (a, b) {
        return b.length - a.length || Math.min.apply(null, a.map(function (p) { return p.row; })) - Math.min.apply(null, b.map(function (p) { return p.row; })) || span(a).lo - span(b).lo;
      });
      target = groups[0];
    }
    const s = span(target), front = target.reduce(function (a, p) { return p.row < a.row ? p : a; });
    let q;
    if (s.hi - s.lo <= 12) q = (s.lo + s.hi) / 2;
    else {                       // a long diagonal (1-2-4-7, a washout): into the front pin's pocket on that side,
      // nearly flush on the pin behind it (4 boards off the head pin: measured as the middle of the window that
      // clears both the picket fences and the 1-2-10 washout in the sim)
      const rest = target.filter(function (p) { return p !== front; });
      const mean = rest.reduce(function (a, p) { return a + p.b; }, 0) / rest.length;
      q = front.b + Math.max(-4, Math.min(4, mean - front.b));
    }
    q = Math.max(5, Math.min(35, q));                         // the ball's centre stays 4 boards off the channel
    // Cross-lane: from the far side of the lane, straight at the target.
    const laydown = Math.max(8, Math.min(32, 40 - q)), depth = 60 + front.row * ROW_FT;
    return {
      laydown: laydown, arrows: laydown + (q - laydown) * ARROWS_FT / depth, entry: laydown + (q - laydown) * 60 / depth,
      target: q, pins: target.map(function (p) { return p.n; }),
    };
  }

  // A measured full-lane release on fresh house oil with the default hybrid.
  // Only the initial conditions are prescribed. The rack decides the rebound.
  const KICKBACK = Object.freeze({ board: 22.5, angle: 3.4, mph: 23, rpm: 600, rot: 50, tilt: 5 });

  // Keep browser sliders, the recorded example and headless tests identical.
  function demoRelease(line, hand) {
    const v = line.mph * 0.44704, w = line.rpm * 2 * Math.PI / 60;
    const angle = line.angle * Math.PI / 180, rot = line.rot * Math.PI / 180, tilt = line.tilt * Math.PI / 180;
    const dx = Math.sin(angle), dz = -Math.cos(angle), spin = Math.cos(tilt) * w;
    const m = hand === "left" ? -1 : 1;
    return {
      x: m * Spec.boardToX(line.board), y: Spec.BALL_RADIUS + 0.03, z: -0.15, vx: m * v * dx, vy: 0, vz: v * dz,
      wx: spin * (Math.cos(rot) * dz - Math.sin(rot) * dx), wy: m * Math.sin(tilt) * w, wz: m * spin * (-Math.cos(rot) * dx - Math.sin(rot) * dz),
    };
  }

  // Desktop demonstration delivery: the straight spare line needs zero rotation.
  // Keep these benchmark release values in one place so the bench and its check agree.
  function spareDemo(standing, hand) {
    const line = spareLine(standing, hand);
    if (!line) return null;
    return {
      mph: 17, rpm: 350, rot: 0, tilt: 12,
      board: Math.round(line.laydown * 2) / 2,
      angle: Math.round(launchFor(line.laydown, line.arrows) * 10) / 10,
    };
  }

  function isSevenTen(standing) {
    return standing[6] && standing[9] && standing.filter(Boolean).length === 2;
  }

  function spareTip(standing, hand, cover) {
    const line = spareLine(standing, hand);
    if (!line) return "";
    if (isSevenTen(standing)) {
      const corner = hand === "left" ? 7 : 10;
      return "7-10: clip the inside of the " + corner + " for a wall rebound. A direct hit takes one.";
    }
    const l = CallsLib.leave(standing);
    return (l.name || "Spare") + ": lay down on " + round(line.laydown) + ", cross the arrows at " + round(line.arrows) + ", straight" +
      (cover && cover !== "plastic" && (line.target < 12 || line.target > 28) ? " (plastic won't hook)." : ".");
  }

  // ---- after the ball -----------------------------------------------------------

  // Same line, finishing steadily higher (+) or lower (-): boards of drift between the first and the
  // latest third of the balls thrown on this line (at least six, the last 20), or 0 if under a board.
  // Thirds, not single balls, so one wild shot is not mistaken for the lane changing.
  function drift(r, history) {
    if (!r.entry || r.arrows === null) return 0;
    const same = history.filter(function (h) { return h.entry && h.arrows !== null && Math.abs(h.arrows - r.arrows) < 1.5 && Math.abs(h.laydown - r.laydown) < 2; }).slice(-19);
    same.push(r);
    if (same.length < 6) return 0;
    const k = Math.floor(same.length / 3);
    const mean = function (list) { return list.reduce(function (a, h) { return a + h.entry.board; }, 0) / list.length; };
    const d = mean(same.slice(-k)) - mean(same.slice(0, k));
    return Math.abs(d) >= 1 ? d : 0;
  }

  function nextLine(r, move) {
    if (r.laydown === null || r.arrows === null) return null;
    return { laydown: r.laydown + (move ? move.feet : 0), arrows: r.arrows + (move ? move.target : 0) };
  }

  function advise(o) {
    const r = o.reading, hand = r.hand, history = o.history || [];
    const full = o.fullRack === undefined ? o.before.every(Boolean) : o.fullRack;
    const left = CallsLib.leave(o.after), was = CallsLib.leave(o.before);
    if (o.foul) return { say: ["Foul: over the line.", "Start your approach half a step further back."], move: null, next: null };
    if (!full) return spare(o, r, was, left);

    const strike = left.count === 0, call = CallsLib.hit(r, strike);
    let say = [], move = null;
    if (call.id === "gutter" || call.id === "none") {
      const over = r.exit !== undefined && r.exit !== null && r.exit > 20;      // crossed the lane and fell off the high side
      move = { feet: 0, target: over ? -3 : 3 };
      say = [over ? "Hooked across into the far gutter." : "Gutter before it could hook back.", moveText(move, hand)];
      if (!over && r.rotation < 10) say[1] += " Or turn your hand to the side for hook.";
    } else if (strike && Math.abs(call.offset) <= 2.5) {
      const d = drift(r, history);
      if (d) { move = strikeMove(d); say = ["Strike, but " + (d > 0 ? "finishing higher each ball: the track is drying." : "finishing weaker each ball: carrydown."), moveText(move, hand) + " Get ahead of it."]; }
      else say = [call.id === "pocket" ? "Strike! Flush in the pocket." : call.name + ". Don't chase it.", "Repeat that: same feet, same target."];
    } else if (Math.abs(call.offset) <= 1) {
      const d = drift(r, history);
      const flat = r.entry.angle < 3;
      say = ["Good shot. " + left.name + " stood.", flat ? "Came in flat (" + r.entry.angle.toFixed(1) + "°): more revs or a stronger ball adds angle." : "That's bowling. Keep the line."];
      if (d) { move = strikeMove(d); say[1] = "Finishing " + (d > 0 ? "higher" : "weaker") + " each ball. " + moveText(move, hand); }
    } else {
      const miss = call.offset, high = miss > 0;
      move = strikeMove(miss);
      // Missed the head pin altogether, or no room left to move the feet: that is aim, not line. A board
      // at the arrows moves the ball 3-4 boards at the pins.
      const aim = call.id === "over" || call.id === "wide" || r.laydown === null || r.laydown + move.feet > 36 || r.laydown + move.feet < 4;
      if (aim) move = { feet: 0, target: -Math.sign(miss) * Math.max(1, Math.min(4, Math.round(Math.abs(miss) / 3.5 * 2) / 2)) };
      say = [call.name + (strike ? "" : ": " + left.name) + ". " + boards(miss) + " " + (high ? "high" : "light") + ".", moveText(move, hand)];
      if (!high && !r.breakpoint && Math.abs(r.rotation) < 10) say[1] += " Turn your hand to the side for hook.";
      else if (Math.abs(miss) >= 5 && !aim) say[1] += high ? " Or throw it faster." : " Or slow it down.";
    }
    if (r.loft !== null && r.loft > 8 && say.length < 3) say.push("Lofted " + Math.round(r.loft) + " ft: let go lower, by your ankle.");
    else if (r.mph < 12 && say.length < 3) say.push("Slow ball (" + Math.round(r.mph) + " mph): swing through faster.");
    return { say: say, move: move, next: nextLine(r, move) };
  }

  function spare(o, r, was, left) {
    const hand = r.hand;
    if (left.count === 0) return { say: [was.split ? "Converted the " + was.name + "!" : "Spare!", ""].filter(Boolean), move: null, next: null };
    if (isSevenTen(o.before) && left.count === 1) {
      return {say: ["One corner down.", "The pin needs to rebound across the pit."], move:null, next:null};
    }
    const line = spareLine(o.before, hand);
    const say = [(r.pinsDown === 0 ? "Missed the " : "Left the ") + (r.pinsDown === 0 ? was.name : left.name) + "."];
    let move = null;
    if (line && r.entry) {
      const miss = r.entry.board - line.entry;
      if (Math.abs(miss) > 8) say.push("Way off the line (" + boards(miss) + " " + side(miss, hand) + "): start again from the spare line.");
      else if (Math.abs(miss) >= 1) {
        const n = -Math.round(miss * 2) / 2;
        move = { feet: n, target: n };
        say.push("Arrived " + boards(miss) + " " + side(miss, hand) + " of the line. " + moveText(move, hand));
      } else say.push("On line: hit it a touch " + (r.mph < 15 ? "firmer." : "straighter."));
    } else if (line) {
      say.push("Lay down on " + round(line.laydown) + ", cross the arrows at " + round(line.arrows) + ".");
    }
    return { say: say.slice(0, 3), move: move, next: line && r.laydown !== null && move ? { laydown: r.laydown + move.feet, arrows: r.arrows + move.target } : null };
  }

  // ---- spare practice -------------------------------------------------------------

  const DRILLS = [
    { id: "10", name: "10 pin", sets: [[10]] }, { id: "7", name: "7 pin", sets: [[7]] },
    { id: "6-10", name: "6-10", sets: [[6, 10]] }, { id: "4-7", name: "4-7", sets: [[4, 7]] },
    { id: "3-6-10", name: "3-6-10", sets: [[3, 6, 10]] }, { id: "bucket", name: "Bucket", sets: [[2, 4, 5, 8], [3, 5, 6, 9]] },
    { id: "baby", name: "Baby split", sets: [[3, 10], [2, 7]] }, { id: "7-10", name: "7-10", sets: [[7, 10]] },
    ...["5", "2-8", "2-4-5-8", "3-5-6-9", "3-10", "2-7", "5-10", "1-2-10", "4-6"].map(id => ({
      id, name: id === "5" ? "5 pin" : id, sets: [id.split("-").map(Number)]
    })),
    { id: "singles", name: "All ten", sets: [[1], [2], [3], [4], [5], [6], [7], [8], [9], [10]] },
    { id: "mix", name: "League mix", sets: [[10], [7], [3, 6, 10], [2, 4, 5, 8], [6, 10], [2, 8], [4, 7], [3, 10], [1, 2, 4], [5]] },
  ];
  function drill(id, n) {
    const d = DRILLS.find(function (x) { return x.id === id; }) || DRILLS[0];
    const pins = d.sets[(n | 0) % d.sets.length];
    return Array.from({ length: 10 }, function (_, i) { return pins.indexOf(i + 1) >= 0; });
  }

  return { KICKBACK, demoRelease, isSevenTen, advise: advise, spareLine: spareLine, spareDemo: spareDemo, DRILLS: DRILLS, drill: drill, spareTip: spareTip, arrowsFor: arrowsFor, launchFor: launchFor, applyMove: applyMove };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Coach;

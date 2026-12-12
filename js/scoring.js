/*
 * scoring.js — tenpin scoring.
 *
 * A game is just the list of deliveries. Everything else — frames, marks,
 * running totals, whose pins are standing — is derived from that list, so
 * there is no state to get out of step.
 *
 * Interface
 *   Scoring.create()                 -> game
 *   Scoring.roll(game, pins, foul, split)  record a delivery that knocked down `pins`; a foul scores 0;
 *                                    split: the ball left a split (the scoresheet circles its count)
 *   Scoring.next(game)               -> { frame: 1..10, ball: 1..3, fullRack, over }
 *       what the next delivery is; fullRack says whether it is thrown at ten fresh pins
 *   Scoring.canStrike(game)         -> whether clearing all ten on the next ball earns X
 *   Scoring.frames(game)             -> ten of { marks: string[], splits: boolean[], total: number|null }
 *       marks are scoresheet symbols ("X", "/", "-", "F", "1".."9"); splits[k] is true where mark k
 *       is circled for a split; total is the running score
 *       once the frame's bonus balls have been thrown, else null
 *   Scoring.total(game)              -> score so far (pinfall plus every bonus already earned)
 */
const Scoring = (function () {
  "use strict";

  function create() { return { rolls: [] }; }

  function roll(game, pins, foul, split) {
    if (next(game).over) return;
    game.rolls.push({ pins: foul ? 0 : pins, foul: !!foul, split: !!split && !foul });
  }

  // Split the roll list into frames: [{ start, count }] with `count` rolls thrown so far.
  function layout(game) {
    const r = game.rolls, frames = [];
    let i = 0;
    for (let f = 0; f < 10; f++) {
      const start = i;
      if (f < 9) {
        if (i < r.length && r[i].pins === 10) i += 1;
        else i = Math.min(r.length, i + 2);
      } else {
        const first = r[i], second = r[i + 1];
        const bonus = first && (first.pins === 10 || (second && first.pins + second.pins === 10));
        i = Math.min(r.length, i + (bonus ? 3 : 2));
      }
      frames.push({ start: start, count: i - start });
    }
    return frames;
  }

  function isComplete(game, f, frame) {
    const r = game.rolls, a = r[frame.start], b = r[frame.start + 1];
    if (!a) return false;
    if (f < 9) return a.pins === 10 || frame.count === 2;
    if (!b) return false;
    return (a.pins === 10 || a.pins + b.pins === 10) ? frame.count === 3 : true;
  }

  function next(game) {
    const frames = layout(game), r = game.rolls;
    for (let f = 0; f < 10; f++) {
      const fr = frames[f];
      if (isComplete(game, f, fr)) continue;
      // A fresh rack unless pins from this frame's previous ball are still up.
      let fullRack = true;
      if (fr.count > 0) {
        const prev = r[fr.start + fr.count - 1];
        const before = fr.count === 2 ? r[fr.start] : null;
        const cleared = prev.pins === 10 || (before && before.pins !== 10 && before.pins + prev.pins === 10);
        fullRack = cleared || prev.foul;   // pins felled on a foul are respotted
      }
      return { frame: f + 1, ball: fr.count + 1, fullRack: fullRack, over: false };
    }
    return { frame: 10, ball: 3, fullRack: false, over: true };
  }

  // A foul restores pins without creating a new strike opportunity.
  // A tenth-frame bonus after a strike or spare really starts a new rack.
  function canStrike(game) {
    const n = next(game);
    return !n.over && (n.ball === 1 || (n.fullRack && !game.rolls[game.rolls.length - 1].foul));
  }

  function mark(rollEntry, previous) {
    if (rollEntry.foul) return "F";
    if (previous && previous.pins < 10 && previous.pins + rollEntry.pins === 10) return "/";
    if (rollEntry.pins === 10) return "X";
    return rollEntry.pins === 0 ? "-" : String(rollEntry.pins);
  }

  function frames(game) {
    const r = game.rolls, lay = layout(game);
    let running = 0, open = true;
    return lay.map(function (fr, f) {
      const marks = [], splits = [];
      for (let k = 0; k < fr.count; k++) {
        splits.push(!!r[fr.start + k].split);
        const prev = k > 0 ? r[fr.start + k - 1] : null;
        // In the tenth, a ball after a strike or spare starts a new rack: it cannot be a spare off the last one.
        const pairs = prev && !(f === 9 && (prev.pins === 10 || (k === 2 && r[fr.start].pins + prev.pins === 10 && r[fr.start].pins !== 10)));
        marks.push(mark(r[fr.start + k], pairs ? prev : null));
      }
      let total = null;
      const a = r[fr.start], b = r[fr.start + 1], c = r[fr.start + 2];
      if (open && a) {
        if (a.pins === 10) { if (b && c) total = 10 + b.pins + c.pins; }
        else if (b && a.pins + b.pins === 10) { if (c) total = 10 + c.pins; }
        else if (b) total = a.pins + b.pins;
      }
      if (total === null) open = false; else { running += total; total = running; }
      return { marks: marks, splits: splits, total: total };
    });
  }

  function total(game) {
    const r = game.rolls, lay = layout(game);
    let sum = 0;
    for (let f = 0; f < 10; f++) {
      const s = lay[f].start, a = r[s], b = r[s + 1], c = r[s + 2];
      if (!a) break;
      sum += a.pins;
      if (f === 9) { sum += (b ? b.pins : 0) + (lay[f].count === 3 && c ? c.pins : 0); continue; }
      if (a.pins === 10) sum += (b ? b.pins : 0) + (c ? c.pins : 0);
      else if (b) sum += b.pins + (a.pins + b.pins === 10 && c ? c.pins : 0);
    }
    return sum;
  }

  return { create: create, roll: roll, next: next, canStrike: canStrike, frames: frames, total: total };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Scoring;

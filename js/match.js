/*
 * match.js — several bowlers sharing one lane, taking turns.
 *
 * Owns the rotation: each bowler throws a whole frame (two balls, or one on
 * a strike; up to three in the tenth), then the lane passes to the next
 * bowler who still has frames to bowl. Every bowler keeps an ordinary
 * Scoring game; the oil, being on the lane, is shared — which is the point.
 *
 * Interface
 *   Match.create(count)           -> match for 1..4 bowlers (seats 0..count-1), bowler 0 up
 *   Match.next(match)             -> { seat, frame, ball, fullRack, over }
 *       who throws next and at what; over once every bowler has finished
 *   Match.roll(match, pins, foul, split) -> { seat, mark, passed }
 *       record the delivery for the bowler who was up; mark is the scoresheet symbol it
 *       earned; passed is true when that finished their turn and the lane moved on
 *   Match.game(match, seat)       -> that bowler's Scoring game
 *   Match.leaders(match)          -> all seats tied for the highest total
 *   Match.leader(match)           -> first seat with the highest total (compatibility)
 */
const Match = (function () {
  "use strict";

  const ScoringLib = (typeof Scoring !== "undefined") ? Scoring : require("./scoring.js");

  function create(count) {
    const n = Math.max(1, Math.min(4, count | 0));
    const games = [];
    for (let i = 0; i < n; i++) games.push(ScoringLib.create());
    return { games: games, up: 0 };
  }

  function next(match) {
    const n = ScoringLib.next(match.games[match.up]);
    return { seat: match.up, frame: n.frame, ball: n.ball, fullRack: n.fullRack, over: n.over };
  }

  function roll(match, pins, foul, split) {
    const seat = match.up, game = match.games[seat], before = ScoringLib.next(game);
    if (before.over) return { seat: seat, mark: "", passed: false };
    ScoringLib.roll(game, pins, foul, split);
    const after = ScoringLib.next(game);
    const mark = ScoringLib.frames(game)[before.frame - 1].marks[before.ball - 1];
    const passed = after.over || after.frame !== before.frame;
    if (passed) {
      // The next bowler in seat order who still has frames to bowl; if nobody does, stay (the match is over).
      for (let k = 1; k <= match.games.length; k++) {
        const s = (seat + k) % match.games.length;
        if (!ScoringLib.next(match.games[s]).over) { match.up = s; break; }
      }
    }
    return { seat: seat, mark: mark, passed: passed && match.up !== seat };
  }

  function leaders(match) {
    const scores = match.games.map(ScoringLib.total), best = Math.max(...scores);
    const seats = [];
    scores.forEach(function (score, seat) { if (score === best) seats.push(seat); });
    return seats;
  }

  function leader(match) { return leaders(match)[0]; }

  return { create: create, next: next, roll: roll, game: function (match, seat) { return match.games[seat]; }, leader: leader, leaders: leaders };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Match;

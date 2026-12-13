/*
 * lanespec.js — the regulation tenpin lane, as numbers.
 *
 * Owns every physical dimension of the lane, pin deck, pins and ball (USBC
 * equipment specifications), and the conversions between the three ways a
 * position on the lane gets named: metres, feet down-lane, and board number.
 *
 * World frame (shared by physics and rendering, so nothing ever converts):
 *   x  right, as the bowler faces the pins          (metres)
 *   y  up; the lane surface is y = 0
 *   z  toward the bowler; the foul line is z = 0, the head pin is z = -18.288
 *
 * Boards are numbered 1..39 from the RIGHT edge (the right-hander's
 * convention); board 20 is the centre. Fractional boards are meaningful:
 * the strike pocket for a right-hander is board 17.5.
 */
const LaneSpec = (function () {
  "use strict";

  const INCH = 0.0254;
  const FOOT = 0.3048;
  const LB = 0.45359237;

  const BOARDS = 39;
  const WIDTH = 41.5 * INCH;
  const BOARD_WIDTH = WIDTH / BOARDS;
  const HALF_WIDTH = WIDTH / 2;
  const GUTTER_WIDTH = 9.25 * INCH, GUTTER_DEPTH = 1.875 * INCH;
  // Shared cross section for the displayed channel and its contact check.
  // Coordinates are relative to the centre of the trough.
  const GUTTER_PROFILE = Array.from({length:17},(_,i)=>{
    const t=(i-8)/8;
    return [t*GUTTER_WIDTH/2,-GUTTER_DEPTH*Math.sqrt(1-t*t)];
  });

  const HEAD_PIN_Z = -60 * FOOT;
  const PIN_SPACING = 12 * INCH;
  const ROW_SPACING = PIN_SPACING * Math.sqrt(3) / 2;
  const DECK_END_Z = HEAD_PIN_Z - 34.1875 * INCH; // tail plank: back edge of the pin deck

  // Pin spots in regulation numbering: index 0 is the head pin, 6..9 the back row left to right.
  const PIN_SPOTS = [
    [0, 0], [-0.5, 1], [0.5, 1], [-1, 2], [0, 2], [1, 2], [-1.5, 3], [-0.5, 3], [0.5, 3], [1.5, 3],
  ].map(function (rc) {
    return { x: rc[0] * PIN_SPACING, z: HEAD_PIN_Z - rc[1] * ROW_SPACING };
  });

  // Pin profile: [height above base, diameter], inches (USBC pin specification).
  const PIN_PROFILE_IN = [
    [0, 2.031], [0.75, 2.828], [2.25, 3.906], [3.375, 4.510], [4.5, 4.766], [5.875, 4.563],
    [7.25, 3.703], [8.625, 2.472], [9.375, 1.965], [10, 1.797], [10.875, 1.870], [11.75, 2.094],
    [12.625, 2.406], [13.5, 2.547], [14.2, 2.36], [14.7, 1.75], [15, 0],
  ];

  /** x (m) of the centre of a (possibly fractional) board number. */
  function boardToX(board) { return HALF_WIDTH - (board - 0.5) * BOARD_WIDTH; }

  /** Fractional board number under x (m). 0.5 and 39.5 are the lane edges. */
  function xToBoard(x) { return (HALF_WIDTH - x) / BOARD_WIDTH + 0.5; }

  /** Distance past the foul line, in feet, of world z. */
  function zToFeet(z) { return -z / FOOT; }

  return {
    INCH: INCH, FOOT: FOOT, LB: LB,
    BOARDS: BOARDS, WIDTH: WIDTH, BOARD_WIDTH: BOARD_WIDTH, HALF_WIDTH: HALF_WIDTH,
    LENGTH_FT: 60,
    APPROACH_LENGTH: 15 * FOOT,
    HEAD_PIN_Z: HEAD_PIN_Z, DECK_END_Z: DECK_END_Z,
    DECK_START_Z: HEAD_PIN_Z + 15 * INCH,     // where the round gutters give way to the flat ones
    GUTTER_WIDTH, GUTTER_DEPTH, GUTTER_PROFILE,
    FLAT_GUTTER_DEPTH: 3.5 * INCH,
    KICKBACK_X: 60.125 / 2 * INCH,            // inner face of each kickback plate (60 1/8 in apart)
    PIT_DEPTH: 4.5 * INCH,
    PIT_LENGTH: 30 * INCH,
    ARROWS_Z: -15 * FOOT,                     // centre arrow; outer arrows step back toward the bowler
    PIN_SPOTS: PIN_SPOTS,
    PIN_HEIGHT: 15 * INCH,
    PIN_MASS: 3.5 * LB,                       // regulation 3 lb 8 oz ...
    PIN_MASS_MIN: (3 + 6 / 16) * LB,          // ... and the legal range, 3 lb 6 oz ..
    PIN_MASS_MAX: (3 + 10 / 16) * LB,         // .. 3 lb 10 oz
    PIN_SPOT_TOLERANCE: INCH / 16,            // spots lie on a 12 in triangle to +-1/16 in
    PIN_RG2: 13.90 * INCH * INCH,             // m^2: radius of gyration squared about a transverse axis
                                              // through the centre of gravity (13.20 .. 14.60 in^2 allowed)
    PIN_BASE_RADIUS: 1.0155 * INCH,
    PIN_PROFILE_IN: PIN_PROFILE_IN,
    BALL_RADIUS: 4.275 * INCH,                // 8.500 .. 8.595 in diameter allowed
    POCKET_BOARD: 17.5,
    boardToX: boardToX, xToBoard: xToBoard, zToFeet: zToFeet,
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = LaneSpec;

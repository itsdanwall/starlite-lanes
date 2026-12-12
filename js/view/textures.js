import { venue } from "./venue.js";
/*
 * textures.js — every surface in the alley, painted on a canvas.
 *
 * There are no image files: each texture is drawn here once, at load (the
 * ball's when the player changes ball), and never redrawn per frame. Sizes are
 * chosen for what a Quest can resolve at the distance each surface is seen
 * from; every texture is mipmapped.
 *
 *   const tex = paintTextures(THREE, lanes);   lanes: the lane offsets [-2..2], for the lane numbers
 *   tex.lane, tex.approach, tex.carpet, tex.mask, tex.pin, tex.houseBall, tex.blob,
 *   tex.ceiling, tex.wall, tex.curtain, tex.signs        THREE.Texture (approach, carpet, ceiling and
 *                                                         curtain tile: the caller sets .repeat)
 *   tex.SIGNS { exit, shoes, snacks, proShop, logo, pinCam, console }   [u0, v0, u1, v1] regions of tex.signs
 *   tex.ball(look, { grit, axis, grip })                  -> a new texture for the ball in play
 *       look { base, swirl, accent } (CSS colours); axis [x, y, z]: the bowler's axis point in the
 *       ball's body frame, which places the oil ring; grip { palm, fingers } (a built ball's, see
 *       balls.js): where its holes are. The caller disposes the old one.
 */
const Spec = LaneSpec;

import { houseArt, marquee, concourseWall } from "./house-art.js";

export function paintTextures(THREE, lanes, room) {
  function canvasTexture(w, h, draw, tiles) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    if (tiles) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }

  // Deterministic noise so the alley looks the same every visit.
  let seed = 7;
  function rand() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }

  // ---- wood -----------------------------------------------------------------

  // Boards running the length of the canvas. tone(y) -> [hue, sat%, light%] lets one lane carry
  // maple heads, pine mid-lane and a maple deck, as a wood lane is built.
  function drawBoards(ctx, w, h, boards, tone) {
    const bw = w / boards, bands = 64;
    for (let b = 0; b < boards; b++) {
      const dh = (rand() - 0.5) * 4, dl = (rand() - 0.5) * 7, ds = (rand() - 0.5) * 8;
      for (let k = 0; k < bands; k++) {
        const t = tone((k + 0.5) / bands);
        ctx.fillStyle = "hsl(" + (t[0] + dh) + "," + (t[1] + ds) + "%," + (t[2] + dl) + "%)";
        ctx.fillRect(b * bw, k / bands * h, bw + 1, h / bands + 1);
      }
      for (let k = 0; k < 18; k++) {                     // grain: long faint streaks
        ctx.fillStyle = "rgba(" + (rand() < 0.5 ? "90,50,15," : "255,244,220,") + (0.03 + rand() * 0.06) + ")";
        ctx.fillRect(b * bw + rand() * bw, rand() * h, 1 + rand() * 1.5, h * (0.03 + rand() * 0.2));
      }
      // Stagger the butt joints, with a warm edge and fine cathedral grain.
      for (let y = rand() * 480; y < h; y += 270 + rand() * 470) {
        ctx.fillStyle = "#4b1b0d4a"; ctx.fillRect(b * bw, y, bw, 1.4);
        ctx.fillStyle = "#fff3cd3d"; ctx.fillRect(b * bw, y + 1.4, bw, 1);
        ctx.fillStyle = rand() > 0.5 ? "#81310916" : "#fff0b518";
        ctx.fillRect(b * bw, y, bw, 235);
        const x = (b + 0.5) * bw;
        ctx.strokeStyle = "#6d330c20"; ctx.lineWidth = 0.7;
        for (let i = 1; i <= 4; i++) {
          ctx.beginPath(); ctx.moveTo(x - i, y + 150);
          ctx.quadraticCurveTo(x + i, y + i * 18 - 110, x + i, y + 180); ctx.stroke();
        }
      }
      ctx.fillStyle = "rgba(70,40,12,0.26)";
      ctx.fillRect(b * bw, 0, 1, h);
    }
  }

  const LANE_LENGTH = -Spec.DECK_END_Z;
  const lane = canvasTexture(512, 4096, function (ctx, w, h) {
    // y = 0 is the deck end, y = 1 the foul line. Pine from 16 ft to the deck.
    const pineFrom = 1 - 16 * Spec.FOOT / LANE_LENGTH, pineTo = 1 - (-Spec.HEAD_PIN_Z - 3 * Spec.FOOT) / LANE_LENGTH;
    drawBoards(ctx, w, h, Spec.BOARDS, function (y) {
      const pine = y > pineTo && y < pineFrom;
      return pine ? [30, 59, 56] : [34, 63, 66];
    });
    const edge = ctx.createLinearGradient(0,0,w,0);
    edge.addColorStop(0,"#39111d66"); edge.addColorStop(0.12,"#39111d00");
    edge.addColorStop(0.88,"#39111d00"); edge.addColorStop(1,"#39111d66");
    ctx.fillStyle=edge; ctx.fillRect(0,0,w,h);
    const px = function (x) { return (x + Spec.HALF_WIDTH) / Spec.WIDTH * w; };
    const py = function (feet) { return h - feet * Spec.FOOT / LANE_LENGTH * h; };
    const boardPx = w / Spec.BOARDS, aspect = (h / LANE_LENGTH) / (w / Spec.WIDTH);
    ctx.fillStyle = "#24140a";
    // targeting dots at 7 ft: boards 3, 5, 8, 11, 14 from each edge
    for (const b of [3, 5, 8, 11, 14, 26, 29, 32, 35, 37]) {
      ctx.beginPath(); ctx.ellipse(px(Spec.boardToX(b)), py(7), boardPx * 0.32, boardPx * 0.32 * aspect, 0, 0, 7); ctx.fill();
    }
    // seven arrows on boards 5..35, a chevron between 12 and 16 ft with the centre one deepest
    for (let i = 0; i < 7; i++) {
      const board = 5 + i * 5, feet = 15.9 - Math.abs(i - 3) * 1.2, x = px(Spec.boardToX(board));
      ctx.beginPath();
      ctx.moveTo(x, py(feet + 0.6)); ctx.lineTo(x - boardPx * 0.55, py(feet)); ctx.lineTo(x + boardPx * 0.55, py(feet));
      ctx.closePath(); ctx.fill();
    }
    // range finders
    ctx.fillStyle = "#3a2414";
    for (const m of [[10, 34, 37], [30, 34, 37], [15, 40, 43], [25, 40, 43]]) {
      ctx.fillRect(px(Spec.boardToX(m[0])) - boardPx * 0.35, py(m[2]), boardPx * 0.7, py(m[1]) - py(m[2]));
    }
    // pin spots
    ctx.fillStyle = "rgba(40,24,12,0.8)";
    for (const s of Spec.PIN_SPOTS) {
      ctx.beginPath(); ctx.ellipse(px(s.x), py(-s.z / Spec.FOOT), 0.026 / Spec.WIDTH * w, 0.026 / LANE_LENGTH * h, 0, 0, 7); ctx.fill();
    }
    // the tail plank: a dark strip at the back edge of the deck
    ctx.fillStyle = "#3b2a1c"; ctx.fillRect(0, 0, w, 4);
    ctx.fillStyle = "#0c0c0c"; ctx.fillRect(0, h - 3, w, 3);       // foul line
  });

  const approach = canvasTexture(512, 512, function (ctx, w, h) {
    drawBoards(ctx, w, h, 20, function () { return [34, 55, 61]; });
  }, true);

  const carpet = canvasTexture(256, 256, function (ctx, w, h) {
    ctx.fillStyle = "#14102a"; ctx.fillRect(0, 0, w, h);
    const colors = venue.colors;
    for (let i = 0; i < 90; i++) {
      ctx.strokeStyle = colors[i % 4]; ctx.globalAlpha = 0.45; ctx.lineWidth = 2;
      const x = rand() * w, y = rand() * h, r = 4 + rand() * 9;
      ctx.beginPath();
      if (i % 3 === 0) ctx.arc(x, y, r, 0, 7); else { ctx.moveTo(x - r, y); ctx.lineTo(x, y - r); ctx.lineTo(x + r, y); }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }, true);

  // ---- the masking unit: drawn already lit (it is seen, not lit) ---------------

  const mask = canvasTexture(2048, 320, (c, w, h) => marquee(c, w, h, lanes));

  // ---- pins and balls ---------------------------------------------------------

  // v runs base (0) to crown (1) over the pin's 15 in; u once round it.
  const pin = canvasTexture(128, 512, function (ctx, w, h) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#fbfaf6"); g.addColorStop(1, "#f1ede4");
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const y = function (inches) { return h - inches / 15 * h; };
    ctx.fillStyle = "#c8141c";
    for (const band of [[9.2, 9.75], [10.25, 10.8]]) ctx.fillRect(0, y(band[1]), w, y(band[0]) - y(band[1]));
    // a small crown on the front and back of the neck, under the stripes
    for (const u of [0.25, 0.75]) {
      const cx = u * w, base = y(8.3), top = y(8.85), half = w * 0.06;
      ctx.beginPath();
      ctx.moveTo(cx - half, base); ctx.lineTo(cx - half, top); ctx.lineTo(cx - half * 0.5, top + (base - top) * 0.45);
      ctx.lineTo(cx, top - 2); ctx.lineTo(cx + half * 0.5, top + (base - top) * 0.45); ctx.lineTo(cx + half, top); ctx.lineTo(cx + half, base);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = "rgba(60,50,40,0.16)"; ctx.fillRect(0, y(0.45), w, y(0) - y(0.45));   // scuffed base
  });

  // Draw swirls of one colour over the whole canvas.
  function swirls(ctx, w, h, color, n, maxWidth) {
    ctx.strokeStyle = color; ctx.lineCap = "round";
    for (let i = 0; i < n; i++) {
      ctx.globalAlpha = 0.12 + rand() * 0.25; ctx.lineWidth = maxWidth * (0.15 + rand() * 0.85);
      const x = rand() * w, y = h * (0.1 + rand() * 0.8);
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + (rand() - 0.5) * w * 0.5, y + (rand() - 0.5) * h * 0.6, x + (rand() - 0.5) * w * 0.5, y + (rand() - 0.5) * h * 0.6, x + (rand() - 0.5) * w * 0.7, y + (rand() - 0.5) * h * 0.6);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Greyscale, so one texture serves every house ball: instance colours tint it.
  const houseBall = canvasTexture(256, 128, function (ctx, w, h) {
    ctx.fillStyle = "#c8c8c8"; ctx.fillRect(0, 0, w, h);
    swirls(ctx, w, h, "#ffffff", 26, 18);
    swirls(ctx, w, h, "#7a7a7a", 12, 10);
    ctx.fillStyle = "#101010";
    for (const hole of [[0.23, 0.42, 4], [0.27, 0.42, 4], [0.25, 0.6, 5]]) { ctx.beginPath(); ctx.arc(hole[0] * w, hole[1] * h, hole[2], 0, 7); ctx.fill(); }
  });

  // The ball in play: a canvas of swirls, then features placed by direction on the sphere
  // (so holes stay round at any latitude): grip, the core's pin at +y, an oil ring round the axis.
  function ball(look, opts) {
    return canvasTexture(1024, 512, function (ctx, w, h) {
      ctx.fillStyle = look.base; ctx.fillRect(0, 0, w, h);
      swirls(ctx, w, h, look.swirl, 46, 40);
      // logo on the equator, -z side
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = look.accent; ctx.font = "italic 900 58px Georgia, serif";
      ctx.fillText(venue.name.split(" ")[0].toUpperCase(), 0.75 * w, 0.5 * h);
      ctx.font = "700 22px Arial, sans-serif"; ctx.fillText("★  PRO SERIES  ★", 0.75 * w, 0.5 * h + 44);

      const img = ctx.getImageData(0, 0, w, h), px = img.data;
      const hex = new THREE.Color(look.accent).getHex(), accent = [hex >> 16 & 255, hex >> 8 & 255, hex & 255];
      const axis = normalize(opts.axis);
      // The holes, where balls.js drills them: placed from the middle of the grip.
      const grip = opts.grip, D = Balls.DRILLING, across = cross(grip.palm, grip.fingers);
      const at = function (a, b) {              // a point a rad toward the fingertips, b rad across
        const r = Math.hypot(a, b), k = Math.sin(r) / r;
        return normalize(add(scale(grip.palm, Math.cos(r)), add(scale(grip.fingers, a * k), scale(across, b * k))));
      };
      const holes = [[at(-D.thumb, 0), D.thumbHole], [at(D.fingers, -D.between), D.fingerHole], [at(D.fingers, D.between), D.fingerHole]];
      const pinMark = [0, 1, 0], ringAt = Math.cos(1.78);      // oil ring ~102 degrees from the axis point
      const shine = 1 - Math.min(1, (opts.grit || 2000) / 6000);   // sanded covers show a duller ring
      for (let r = 0; r < h; r++) {
        const theta = (r + 0.5) / h * Math.PI, st = Math.sin(theta), ct = Math.cos(theta);
        for (let c = 0; c < w; c++) {
          const phi = (c + 0.5) / w * 2 * Math.PI;
          const d0 = -Math.cos(phi) * st, d1 = ct, d2 = Math.sin(phi) * st, k = (r * w + c) * 4;
          // oil ring: a soft band where the ball has been in contact with the lane
          const ring = Math.abs(d0 * axis[0] + d1 * axis[1] + d2 * axis[2] - ringAt);
          if (ring < 0.09) {
            const f = (1 - ring / 0.09) * (0.18 + 0.12 * shine);
            px[k] *= 1 - f; px[k + 1] *= 1 - f; px[k + 2] *= 1 - f * 0.6;
          }
          // the core's pin: a small accent dot
          const pinDot = d0 * pinMark[0] + d1 * pinMark[1] + d2 * pinMark[2];
          if (pinDot > Math.cos(0.055)) { px[k] = accent[0]; px[k + 1] = accent[1]; px[k + 2] = accent[2]; }
          for (const hole of holes) {
            const angle = Math.acos(Math.min(1, d0 * hole[0][0] + d1 * hole[0][1] + d2 * hole[0][2]));
            if (angle < hole[1] + 0.022) {
              // a bevelled rim catching the light, then the dark hole
              const v = angle < hole[1] ? 10 + 18 * Math.max(0, angle / hole[1] - 0.7) : 200;
              px[k] = px[k + 1] = px[k + 2] = v;
            }
          }
        }
      }
      ctx.putImageData(img, 0, 0);
    });
  }

  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function len(a) { return Math.hypot(a[0], a[1], a[2]); }
  function normalize(a) { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

  // ---- the room -----------------------------------------------------------------

  const blob = canvasTexture(64, 64, function (ctx) {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, "rgba(0,0,0,0.8)"); g.addColorStop(0.5, "rgba(0,0,0,0.35)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  });

  const { wall, ceiling } = houseArt(canvasTexture, room.front, room.back, room.width, room.height, room.pitch);

  // The pit curtain: black drapes with folds catching a little of the deck light.
  const curtain = canvasTexture(256, 64, function (ctx, w, h) {
    for (let x = 0; x < w; x++) {
      const f = 0.5 + 0.5 * Math.sin(x / w * Math.PI * 2 * 9 + Math.sin(x * 0.11) * 0.6);
      const v = Math.round(8 + 22 * f * f);
      ctx.fillStyle = "rgb(" + v + "," + v + "," + (v + 3) + ")"; ctx.fillRect(x, 0, 1, h);
    }
  }, true);

  // One atlas for every sign, so they all draw in one call.
  const SIGNS = {};
  const signs = canvasTexture(1024, 512, function (ctx, w, h) {
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    function region(name, x, y, rw, rh, draw) {
      ctx.save(); ctx.translate(x, y); draw(rw, rh); ctx.restore();
      SIGNS[name] = [x / w, 1 - (y + rh) / h, (x + rw) / w, 1 - y / h];
    }
    function glowText(text, x, y, font, color, glow) {
      ctx.font = font; ctx.shadowColor = glow; ctx.shadowBlur = 14; ctx.fillStyle = color; ctx.fillText(text, x, y); ctx.shadowBlur = 0;
    }
    region("exit", 0, 0, 256, 96, function (rw, rh) {
      ctx.fillStyle = "#0c1a10"; ctx.fillRect(0, 0, rw, rh);
      glowText("EXIT", rw / 2, rh / 2 + 3, "900 70px Arial, sans-serif", "#5dff8a", "#1bff5c");
    });
    region("shoes", 256, 0, 384, 96, function (rw, rh) {
      ctx.fillStyle = "#0a0b18"; ctx.fillRect(0, 0, rw, rh);
      glowText("SHOES", rw / 2, rh / 2 + 3, "italic 900 64px Georgia, serif", "#ffe7a0", "#ff3d7f");
    });
    region("snacks", 640, 0, 384, 96, function (rw, rh) {
      ctx.fillStyle = "#0a0b18"; ctx.fillRect(0, 0, rw, rh);
      glowText("SNACK BAR", rw / 2, rh / 2 + 3, "italic 900 56px Georgia, serif", "#c9fff6", "#27d6c4");
    });
    region("proShop", 0, 96, 384, 96, function (rw, rh) {
      ctx.fillStyle = "#0a0b18"; ctx.fillRect(0, 0, rw, rh);
      glowText("PRO SHOP", rw / 2, rh / 2 + 3, "italic 900 56px Georgia, serif", "#ffd23d", "#ff8a3d");
    });
    region("logo", 384, 96, 640, 160, function (rw, rh) {
      ctx.fillStyle = "#07081a"; ctx.fillRect(0, 0, rw, rh);
      glowText("★ " + venue.name + " ★", rw / 2, rh / 2, "italic 900 76px Georgia, serif", "#fff3d6", "#ff3d7f");
    });
    region("pinCam", 256, 256, 256, 64, function (rw, rh) {
      ctx.fillStyle = "#0a0b18"; ctx.fillRect(0, 0, rw, rh);
      ctx.fillStyle = "#ff2a2a"; ctx.beginPath(); ctx.arc(30, rh / 2, 11, 0, 7); ctx.fill();
      ctx.textAlign = "left"; ctx.font = "700 36px Arial, sans-serif"; ctx.fillStyle = "#f2efe6"; ctx.fillText("PIN CAM", 54, rh / 2 + 2);
      ctx.textAlign = "center";
    });
    region("console", 0, 256, 256, 160, function (rw, rh) {     // the bowler's score console screen
      const g = ctx.createLinearGradient(0, 0, 0, rh);
      g.addColorStop(0, "#14204a"); g.addColorStop(1, "#0a0f26");
      ctx.fillStyle = g; ctx.fillRect(0, 0, rw, rh);
      ctx.fillStyle = "#ffd23d"; ctx.font = "700 22px Arial, sans-serif"; ctx.fillText("LANE 13 · 14", rw / 2, 24);
      ctx.fillStyle = "#27d6c4";
      for (let i = 0; i < 4; i++) { ctx.fillRect(18, 48 + i * 26, 150, 16); ctx.fillStyle = i % 2 ? "#27d6c4" : "#ff3d7f"; }
      ctx.fillStyle = "#f2efe6"; ctx.font = "700 18px Arial, sans-serif"; ctx.fillText("BOWL", rw - 44, rh - 26);
    });
  });

  return {
    lane: lane, approach: approach, carpet: carpet, mask: mask, pin: pin, houseBall: houseBall, blob: blob,
    back: canvasTexture(1960,660,concourseWall), ceiling: ceiling, wall: wall, curtain: curtain, signs: signs, SIGNS: SIGNS, ball: ball,
  };
}

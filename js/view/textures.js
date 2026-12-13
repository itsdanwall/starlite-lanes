import { backstop } from "./pit.js";
import { pourCover, spareCover } from "./cover.js";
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
import { artwork } from "./assets.js";
const [maple,grain,panel]=await Promise.all(["maple","oilgrain","kickback"].map(artwork));
const Spec = LaneSpec;

import { houseArt, floorFinish, marquee, header, concourseWall } from "./house-art.js";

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

  // ---- wood -----------------------------------------------------------------

  const kickback=new THREE.Texture(panel);
  kickback.colorSpace=THREE.SRGBColorSpace;
  kickback.anisotropy=4;
  kickback.needsUpdate=true;
  const oilgrain=new THREE.Texture(grain);
  oilgrain.wrapS=oilgrain.wrapT=THREE.RepeatWrapping;
  oilgrain.needsUpdate=true;

  const LANE_LENGTH=-Spec.DECK_END_Z;
  const lane=canvasTexture(maple.width,maple.height,function(ctx,w,h){
    ctx.drawImage(maple,0,0);
    const edge = ctx.createLinearGradient(0,0,w,0);
    edge.addColorStop(0,"#341a0c42"); edge.addColorStop(0.12,"#39111d00");
    edge.addColorStop(0.88,"#39111d00"); edge.addColorStop(1,"#341a0c42");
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

  const approach=canvasTexture(maple.width,1024,(ctx,w,h)=>{
    ctx.drawImage(maple,0,maple.height-h,w,h,0,0,w,h);
  },true);

  const carpet = canvasTexture(896,896,floorFinish,true);

  // ---- the masking unit: drawn already lit (it is seen, not lit) ---------------

  const mask = canvasTexture(2048, 320, (c, w, h) => marquee(c, w, h, lanes));

  // ---- pins and balls ---------------------------------------------------------

  // White plastic over maple, red neck stripes and the house stamp.
  const pin = canvasTexture(768, 1024, function (ctx, w, h) {
    const g = ctx.createLinearGradient(0,0,0,h), y=inches=>h-inches*h/15;
    g.addColorStop(0,"#f6f5f2");g.addColorStop(.36,"#fbfaf7");g.addColorStop(.86,"#f0ece4");g.addColorStop(1,"#d5c9b5");
    ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
    for(const [a,b] of [[9.2,9.75],[10.25,10.8]]){
      ctx.fillStyle="#9c0011";ctx.fillRect(0,y(b),w,y(a)-y(b));
      ctx.fillStyle="#d20922";ctx.fillRect(0,y(b)+2,w,y(a)-y(b)-4);
    }
    // Lathe seam is at the front, so repeat the crest on both edges.
    for(const u of [0,.5,1]){
      ctx.save();ctx.translate(u*w,y(8.18));ctx.scale(1.34,1);
      ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.strokeStyle=ctx.fillStyle="#af1720";ctx.lineWidth=3;
      ctx.beginPath();ctx.ellipse(0,0,59,27,-.14,0,2*Math.PI);ctx.stroke();
      ctx.font="italic 900 26px Georgia,serif";
      ctx.fillText("Starlite",0,-2,100);
      ctx.fillStyle="#384154";
      ctx.font="bold 13px Arial,sans-serif";ctx.fillText("P R O   T E N",0,42);
      ctx.restore();
    }
    for(const u of [.25,.75]){
      ctx.fillStyle="#4d5868";ctx.font="bold 14px monospace";
      ctx.textAlign="center";ctx.fillText("SL • 12",u*w,y(1.66));
    }
    // A small number of mineral specks, dark rubber rubs and chips in the finish.
    let local=230721;
    const rnd=()=>((local=(local*1664525+1013904223)>>>0)/4294967296);
    for(let i=0;i<4700;i++){
      const x=rnd()*w,t=rnd(),b=y(15*t*t);
      ctx.globalAlpha=.028+rnd()**5*.24;
      ctx.strokeStyle=i%3?"#4a3221":"#ffffff";
      ctx.lineWidth=.3+rnd()*1.5;
      ctx.beginPath();ctx.moveTo(x,b);
      ctx.lineTo(x+(rnd()-.5)*27,b+(rnd()-.5)*12);ctx.stroke();
    }
    ctx.globalAlpha=1;
    ctx.fillStyle="#ece0c9";ctx.fillRect(0,y(.26),w,17);
    ctx.fillStyle="#998670";ctx.fillRect(0,y(.285),w,2);
    ctx.fillStyle="#666053";ctx.fillRect(0,y(.055),w,5);
  });

  const houseBall=spareCover(THREE);

  const ball=(look,opts)=>pourCover(THREE,look,opts,venue);

  // ---- the room -----------------------------------------------------------------

  const blob = canvasTexture(64, 64, function (ctx) {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, "rgba(0,0,0,0.8)"); g.addColorStop(0.5, "rgba(0,0,0,0.35)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  });

  const { wall, ceiling } = houseArt(canvasTexture, room.front, room.back, room.width, room.height, room.pitch);

  const curtain=backstop(canvasTexture);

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
    header:canvasTexture(2048,256,header),
    lane,oilgrain,kickback, approach: approach, carpet: carpet, mask: mask, pin: pin, houseBall: houseBall, blob: blob,
    back: canvasTexture(1960,660,concourseWall), ceiling: ceiling, wall: wall, curtain: curtain, signs: signs, SIGNS: SIGNS, ball: ball,
  };
}

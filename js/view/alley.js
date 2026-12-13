import { binary } from "./assets.js";
import { dressReturns } from "./returns.js";
import { fixtures } from "./fixtures.js";
import { venue, boulevard, melody } from "./venue.js";
/*
 * alley.js — the bowling centre you stand in, built procedurally.
 *
 * Owns every mesh, material and light: five lanes (the middle one is yours)
 * with gutters, capping, pin decks, kickbacks, pits and masking units; the
 * pinsetter's sweep and spotting table; ball returns, settees, score
 * consoles, ball racks, counters and signs; the overhead monitors and a live
 * pin camera; and a little life on the neighbouring lanes.
 *
 * The lane is a mirror at grazing angles. That gloss is a second, upside-down
 * copy of what stands on the lanes (pins, balls, the sweep, the masking unit
 * and the lights over the lanes), seen through a lane surface whose opacity
 * follows Fresnel's law: near your feet you see wood, sixty feet away you see
 * the lit pin deck reflected back at you. Textures are painted in textures.js.
 *
 * Nothing here knows the rules of bowling or runs physics. The controller
 * poses the things that move through the small interface below.
 *
 *   const alley = buildAlley(THREE);
 *   alley.scene
 *   alley.setPin(i, base | null, quaternion)   pose pin i by the centre of its base; null hides it
 *   alley.setBall(center | null, quaternion)   pose the ball in play; null hides it
 *   alley.setBallLook(look, finish)            repaint the ball: look { base, swirl, accent } (CSS colours);
 *                                              finish { grit, axis, grip }: surface grit (500..6000, higher
 *                                              is shinier), and a built ball's spinAxis and grip (balls.js)
 *   alley.setSweep(drop, back) -> z            0..1 each: bar lowered to the lane; pushed back to the pit.
 *                                              Returns the bar's z, so pins can be pushed ahead of it.
 *   alley.showOil(lane | null)                 tint the lane by its oil (an Oil lane), or hide the tint
 *   alley.showTrace(path | null)               draw a ball path [{x, z, slip}] on the lane, or clear it
 *   alley.update(dt, renderer)                 once a frame, before the scene is drawn: runs the spotting
 *                                              table, the neighbouring lanes and the pin camera
 *   alley.scoreScreen, alley.statsScreen       meshes whose material.map the controller supplies
 *   alley.LANE_PITCH                           metres between lane centres
 *
 * The spotting table and the pin camera need no instructions of their own:
 * the table comes down to carry any pin posed upright above the deck while the
 * sweep is down, and the pin camera is live (re-rendered, at half rate) while
 * the ball is past the arrows, pins are moving or the sweep is down, and for
 * two seconds after; otherwise its monitor holds the last picture, dimmed.
 */
import { createDeckShade } from "./deck-shade.js";
import { deckCamera } from "./deck-camera.js";
import { dressConcourse, cushion } from "./concourse.js";
import { planarFloor,reflectedEye } from "./planar.js";
import { lacquer, houseHighlights, laneReflection } from "./finish.js";
import { paintTextures } from "./textures.js";
import { drilledBall } from "./cover.js";
import { channels,pitLight } from "./pit.js";
import { houseLighting, diffuser } from "./lighting.js";
import { createBatch } from "./merge.js";

const adjacent=BowlingReplay.adjacent(await binary("lanes.bin"));
const Spec = LaneSpec;
const PinShape = BowlingSim.PIN;

const LANE_PITCH = 1.72;
const CEILING = 3.3;
const LANES = [-2, -1, 0, 1, 2];
const LANE_LENGTH = -Spec.DECK_END_Z;
const PIT_BACK = Spec.DECK_END_Z - Spec.PIT_LENGTH;
const MASK_Z = Spec.HEAD_PIN_Z + 0.75;
const MASK_BOTTOM = 0.78;
const MASK_HEIGHT = 1.25;
const APPROACH_END = Spec.APPROACH_LENGTH + 0.3;
const BACK = 10.5;                                   // back wall of the concourse
const HALL_WIDTH = LANES.length * LANE_PITCH + 1.2;
const SWEEP_Z = Spec.HEAD_PIN_Z + 0.42;
const TABLE_PARK = 0.95;                             // spotting table's underside when up, hidden by the masking unit
const PIN_CAM_HOLD = 2.0;                            // s the pin camera stays live after the action stops
const NEIGHBOURS = LANES.filter(function (l) { return l !== 0; });

export function buildAlley(THREE) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x040509);
  const tex = paintTextures(THREE, LANES, { front: PIT_BACK, back: BACK, width: HALL_WIDTH, height: CEILING, pitch: LANE_PITCH });
  tex.approach.repeat.set(HALL_WIDTH / Spec.WIDTH, 1);
  tex.carpet.repeat.set(HALL_WIDTH / 3, (BACK - APPROACH_END) / 3);

  const occluders=Array.from({length:21},()=>new THREE.Vector4(0,0,0,0));
  const shade=createDeckShade(THREE,occluders);
  const inspectionFill={value:0},trackingEye={value:false};
  const channelMat=channels(THREE,tex.oilgrain,{...shade.uniforms,inspectionFill,trackingEye});

  // Deterministic noise: the same alley, and the same neighbours' games, every visit.
  let seed = 11;
  function rand() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
  const C = function (hex) { return new THREE.Color(hex); };
  const smooth = function (a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  // ---- materials --------------------------------------------------------------
  // Few, so the batches below make few draw calls. Colour mostly rides on vertices.

  const laneMat = new THREE.MeshStandardMaterial({ map: tex.lane, vertexColors: true, roughness: 0.2, metalness: 0, transparent: true });
  const reflection={target:new THREE.WebGLRenderTarget(384,216,
    {minFilter:THREE.LinearMipmapLinearFilter,generateMipmaps:true}),size:new THREE.Vector2()};
  reflection.map={value:reflection.target.texture};
  reflection.ball=new THREE.Vector4();
  reflection.emission={value:0};
  reflection.inspect=inspectionFill;
  reflection.tracking=trackingEye;
  const lighting=houseLighting(THREE,reflection,tex.oilgrain);
  lacquer(laneMat,tex.oilgrain,reflection,{...lighting.maps,...shade.uniforms});
  const approachMat = new THREE.MeshStandardMaterial({ map: tex.approach, roughness: 0.3 });
  const satin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.15 });
  const matte = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x151320 });
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  diffuser(glow,reflection);
  const carpetMat = new THREE.MeshBasicMaterial({ map: tex.carpet, toneMapped: false });
  const ceilingMat = new THREE.MeshBasicMaterial({ map: tex.ceiling, toneMapped: false });
  const wallMat = new THREE.MeshBasicMaterial({ map: tex.wall, toneMapped: false });
  const maskMat = new THREE.MeshBasicMaterial({ map: tex.mask, toneMapped: false });
  const headerMat=new THREE.MeshBasicMaterial({map:tex.header,toneMapped:false});
  const curtainMat = new THREE.MeshLambertMaterial({ map: tex.curtain });
  const signMat = new THREE.MeshBasicMaterial({ map: tex.signs, toneMapped: false });
  const pinMat = new THREE.MeshStandardMaterial({ map: tex.pin, roughness: 0.215 });
  tex.pin.wrapS=THREE.RepeatWrapping;
  const pinMirrorMat = new THREE.MeshBasicMaterial({ map: tex.pin, color: 0xc9b89f });
  const plateMat=new THREE.MeshStandardMaterial({ map:tex.kickback,roughness:.61,vertexColors:true });
  pitLight(plateMat,curtainMat,matte);
  const houseBallMat = new THREE.MeshStandardMaterial({ map: tex.houseBall, roughness: 0.18, metalness: 0.05 });
  const houseBallMirrorMat = new THREE.MeshBasicMaterial({ map: tex.houseBall, color: 0x9a9a9a });
  const shadowMat = new THREE.MeshBasicMaterial({ map: tex.blob, transparent: true, depthWrite: false });

  // Colours of things, in one place.
  const INK = {
    capping: C(venue.cap), kickback: C(0x3a3a42), pier: C(0x1c1d22), pit: C(0x050506),
    maskUnder: C(0x1a1820), above: C(0x282036), steel: C(0x5a606a), darkSteel: C(0x2a2d34), sweepFace: C(0x6a707c),
    hood: C(venue.hood), hoodTrim: C(venue.trim), rail: C(0xb8bcc4), vinylRed: C(venue.seat), vinylTeal: C(venue.second),
    console: C(0x15171e), counter: C(0x4a2a52), counterTop: C(0xa08c6c), rack: C(0x3a2c24), door: C(0x3a3944),
    panel: C(venue.lamp), deckLight: C(0xfff6e4), downlight: C(venue.lamp), neonPink: C(0xff3d7f), neonTeal: C(0x27d6c4),
    neonGold: C(0xffd23d), led: C(0xff2a2a),
  };

  const lanesBatch = createBatch(THREE);     // from the foul line on: seen by the pin camera too
  const roomBatch = createBatch(THREE);      // the rest of the room
  const concourseBatch = createBatch(THREE); // cull seating and counters together when facing downlane
  const mirrorBatch = createBatch(THREE);    // reflections of fixed things over the lanes
  const box = function (w, h, d) { return new THREE.BoxGeometry(w, h, d); };
  const plane = function (w, h, columns, rows) { return new THREE.PlaneGeometry(w, h, columns, rows); };

  // A cross-section [[x, y], ...], listed left to right, swept along -z from z0 to z1.
  function extrude(profile, z0, z1) {
    const n = profile.length, pos = new Float32Array(n * 2 * 3), idx = [];
    for (let i = 0; i < n; i++) {
      pos.set([profile[i][0], profile[i][1], z0], i * 6);
      pos.set([profile[i][0], profile[i][1], z1], i * 6 + 3);
      if (i < n - 1) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }   // faces up/inward
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  // A plane showing one region [u0, v0, u1, v1] of the sign atlas.
  function signPlane(region, w, h) {
    const g = plane(w, h), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, region[0] + uv.getX(i) * (region[2] - region[0]), region[1] + uv.getY(i) * (region[3] - region[1]));
    return g;
  }

  // ---- pins ---------------------------------------------------------------------

  // The regulation profile turned on a lathe: heights (in) to sample it at, and how many sides.
  function pinGeometry(heights, sides, crown) {
    // Recessed centre and a rounded nylon foot, visible on tumbling pins.
    const r = Spec.PIN_BASE_RADIUS;
    const pts = [new THREE.Vector2(0, 0.007), new THREE.Vector2(0.67*r, 0.006),
      new THREE.Vector2(0.73*r, 0),new THREE.Vector2(0.96*r, 0),new THREE.Vector2(r, 0.002)];
    if (sides>=24) pts.push(new THREE.Vector2(1.025*r,.005),new THREE.Vector2(.994*r,.006));
    for (const h of heights) pts.push(new THREE.Vector2(PinShape.profileRadius(h * Spec.INCH), h * Spec.INCH));
    const r0 = PinShape.profileRadius(14.2 * Spec.INCH);
    for (let i = 1; i <= crown; i++) {                   // domed crown
      const a = i / crown * Math.PI / 2;
      pts.push(new THREE.Vector2(r0 * Math.cos(a), (14.2 + 0.8 * Math.sin(a)) * Spec.INCH));
    }
    const g = new THREE.LatheGeometry(pts, sides);
    const uv = g.attributes.uv, p = g.attributes.position, n=g.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      uv.setY(i, p.getY(i) / Spec.PIN_HEIGHT);
      if(i%pts.length===pts.length-1)n.setXYZ(i,0,1,0);
      else if(i%pts.length===0)n.setXYZ(i,0,-1,0);
    }
    return g;
  }
  // Use more rings on the foreground rack seen in slow motion.
  const pinNear = pinGeometry([0.3, 0.9, 1.6, 2.3, 3.0, 3.8, 4.6, 5.4, 6.2, 7.0, 7.7, 8.4, 9.0, 9.5, 10.0, 10.5, 11.0, 11.6, 12.2, 12.8, 13.4, 13.9, 14.2], 32, 7);
  const pinFar = pinGeometry([0.9, 2.3, 3.8, 5.4, 7.0, 8.4, 9.5, 10.5, 11.6, 12.8, 13.9, 14.2], 10, 3);

  const mirror = new THREE.Group();          // everything in here is the lanes' reflection
  mirror.scale.y = -1;
  scene.add(mirror);

  // Your ten pins in one instanced draw, the neighbours' forty in another, and one each for
  // their reflections, which share the same matrices.
  function pinSet(geometry, count) {
    const set = new THREE.InstancedMesh(geometry, pinMat, count), twins = new THREE.InstancedMesh(pinFar, pinMirrorMat, count);
    twins.instanceMatrix = set.instanceMatrix;
    set.frustumCulled = twins.frustumCulled = false;
    scene.add(set); mirror.add(twins);
    return [set, twins];
  }
  const [pins, pinTwins] = pinSet(pinNear, 10);
  const [rackPins] = pinSet(pinFar, 10 * NEIGHBOURS.length);
  const contactMat=shadowMat.clone();
  contactMat.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace("#include <opaque_fragment>",
      "diffuseColor.a*=vColor.r;\n#include <opaque_fragment>");
  };
  const pinShadows = new THREE.InstancedMesh(plane(0.21, 0.21), contactMat, 30+11*NEIGHBOURS.length);
  const amount=C(0xffffff);
  for(let i=0;i<pinShadows.count;i++)pinShadows.setColorAt(i,amount);
  pinShadows.frustumCulled = false; pinShadows.renderOrder = 3;
  scene.add(pinShadows);

  const pose = new THREE.Object3D(), HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
  const FLAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  function poseInstance(mesh, i, x, y, z, q, s) {
    pose.position.set(x, y, z);
    if (q) pose.quaternion.copy(q); else pose.quaternion.identity();
    pose.scale.setScalar(s === undefined ? 1 : s);
    pose.updateMatrix();
    mesh.setMatrixAt(i, pose.matrix);
    mesh.instanceMatrix.needsUpdate = true;
  }

  // What the alley last saw of your pins, for the spotting table and the pin camera.
  const pinSeen = new Float32Array(10 * 4);          // x, y, z, upright (1 | 0); y < -1 when hidden

  // ---- the ball in play ---------------------------------------------------------

  const ballGeometry = drilledBall(THREE);
  let recordedLook = null, closeCover = null, movingCover = null;
  const gloveMap = {value:null};
  const palms={value:[new THREE.Vector4(0,0,0,0),new THREE.Vector4(0,0,0,0)]};
  const dimensions=new THREE.Vector4(HALL_WIDTH,APPROACH_END,LANE_PITCH,1);
  const ballMat = new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.015, vertexColors:true });
  const ballMirrorMat = new THREE.MeshBasicMaterial({ color: 0xb0b0b0, vertexColors:true });
  ballMat.defines.DRILLED = 1;
  for (const material of [houseBallMat, satin, pinMat]) houseHighlights(material,occluders,lighting.maps);
  houseHighlights(ballMat,occluders,{...lighting.maps,palms});
  pinMat.defines.ENAMEL = 1;
  pinMat.defines.DECK_OBJECT = ballMat.defines.DECK_OBJECT = 1;
  for (const material of [pinMirrorMat, ballMirrorMat, houseBallMirrorMat]) {
    laneReflection(material, LANE_PITCH, Spec.WIDTH, Spec.DECK_END_Z);
  }
  const ball = new THREE.Mesh(ballGeometry, ballMat);
  const ballTwin = new THREE.Mesh(ballGeometry, ballMirrorMat);
  ball.visible = ballTwin.visible = false;
  scene.add(ball); mirror.add(ballTwin);
  const ballShadow = new THREE.Mesh(plane(0.43, 0.43), shadowMat.clone());
  ballShadow.quaternion.copy(FLAT); ballShadow.renderOrder = 3; ballShadow.visible = false;
  scene.add(ballShadow);

  // ---- the lanes ------------------------------------------------------------------

  // How much light reaches the lane at world z: house lights over the heads, a dimmer
  // mid-lane, then the masking unit's lamps flooding the last few feet and the deck.
  function laneLight(z) {
    const feet = -z / Spec.FOOT;
    return (0.63 - 0.31 * smooth(4,42,feet) + .46 * smooth(54,60,feet)
      + .095 * Math.cos(z*2*Math.PI/2.6)) * (1-.64*smooth(60,63,feet));
  }

  const laneGeometry = (function () {
    const g = plane(Spec.WIDTH, LANE_LENGTH, 1, 116);
    g.rotateX(-Math.PI / 2); g.translate(0, 0, Spec.DECK_END_Z / 2);
    const p = g.attributes.position, colors = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) colors.fill(laneLight(p.getZ(i)), i * 3, i * 3 + 3);
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return g;
  })();

  const hw = Spec.GUTTER_WIDTH / 2;
  // Bright rolled edges, shaded sidewalls and a recessed dark bed.
  // Vertex colours stay in the static batch, including the deeper deck channel.
  function channel(profile, start, end) {
    const g = extrude(profile, start, end), colors = [];
    for (const [, , hex] of profile) {
      const c = C(hex);
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    return g;
  }
  const channelColors=[0x121316,0x15161a,0x1a1c21,0x23242b,0x31333a,0x3a3c43,0x45474e,0x66696e,0x24262b];
  const arc=Spec.GUTTER_PROFILE.map(([x,y],i)=>[x,y,channelColors[Math.abs(i-8)]]);
  const depth = Spec.FLAT_GUTTER_DEPTH;
  const gutterGeometry = channel(arc, 0, Spec.DECK_START_Z);
  const flatGutterGeometry = channel([[-hw,0,0x554f49],[-hw,-depth+.004,0x1b1615],
    [-hw+.005,-depth,0x141515],[-hw+.035,-depth,0x444244],[0,-depth,0x454042],
    [hw-.035,-depth,0x3c3b3b],[hw-.005,-depth,0x171818],
    [hw,-depth+.004,0x1b1615],[hw,0,0x554f49]], Spec.DECK_START_Z, Spec.DECK_END_Z);
  const divisionWidth = LANE_PITCH - 2 * Spec.KICKBACK_X;
  const kickLength = Spec.DECK_START_Z + 0.25 - PIT_BACK;

  function buildLane(l) {
    const x0 = l * LANE_PITCH, b = lanesBatch;
    const m = new THREE.Matrix4().makeTranslation(x0, 0, 0);
    b.add(laneGeometry, laneMat, m);
    for (const s of [-1, 1]) {
      const x = x0 + s * (Spec.HALF_WIDTH + hw);
      b.place(gutterGeometry, channelMat, x, 0, 0);
      b.place(flatGutterGeometry, channelMat, x, 0, 0);
      b.place(box(0.009, 0.008, LANE_LENGTH), satin, x - s * (hw - 0.0045), -0.003,
        Spec.DECK_END_Z / 2, 0, 0, 0, INK.steel);
      b.place(box(Spec.GUTTER_WIDTH, Spec.PIT_DEPTH - depth, 0.02), matte, x,
        -(Spec.PIT_DEPTH + depth) / 2, Spec.DECK_END_Z - 0.011, 0, 0, 0, INK.pit);
      // Keep the inside face on the same plane as the collider. The
      // kickback plate has a thin wear strip and recessed fasteners.
      const side = x0 + s * Spec.KICKBACK_X;
      const mid = (Spec.DECK_START_Z + 0.25 + PIT_BACK) / 2;
      const plate=plane(kickLength,.81,16,6), colors=[];
      const p=plate.attributes.position;
      for(let j=0;j<p.count;j++){
        const z=mid+s*p.getX(j), y=p.getY(j)+.32;
        const light=(.045+.95*smooth(-19.87,-18.56,z))*(.35+.65*smooth(-.08,.16,y))*(1-.86*smooth(.34,.73,y));
        colors.push(light,.94*light,.84*light);
      }
      plate.setAttribute("color",new THREE.Float32BufferAttribute(colors,3));
      b.place(plate,plateMat,side-s*.001,.32,mid,0,-s*Math.PI/2);
      b.place(box(.004,.007,kickLength),satin,side-s*.002,.303,mid,0,0,0,C(0x504b43));
      b.place(box(.012,.042,kickLength),matte,side,.712,mid,0,0,0,C(0x25231e));
      b.place(box(0.05, 0.95, kickLength), matte, x0 + s * (Spec.KICKBACK_X + 0.025), 0.475 - Spec.FLAT_GUTTER_DEPTH, mid, 0, 0, 0, INK.kickback);
    }
    // the capping between this lane and the next to the right, its pier at the deck, and
    // the foul-line sensor on it
    for (const s of l === LANES[0] ? [-1, 1] : [1]) {
      const xd = x0 + s * LANE_PITCH / 2;
      const length = -Spec.DECK_START_Z - 0.25;
      for (const edge of [-1, 1]) {
        const x = xd + edge * (divisionWidth / 2 - 0.014);
        b.place(box(.018,.015,length),satin,x,.014,-length/2,0,0,0,C(0x737378));
      }
      for(let z=-.04;z>-length;z-=1.92){
        b.place(box(divisionWidth-.046,.005,.008),matte,xd,.011,z,0,0,0,C(0x191b1d));
        b.place(box(divisionWidth-.046,.004,.005),satin,xd,.011,z-.007,0,0,0,INK.steel);
      }
      // A shallow crown on the inspection cover catches a soft line on
      // either side. Leave a clear step down to the bottom of the trough.
      const w=divisionWidth/2;
      b.place(extrude([[-w,-.06],[-w,.004],[-w+.005,.009],[0,.011],
        [w-.005,.009],[w,.004],[w,-.06]],0,-length),satin,xd,0,0,0,0,0,INK.capping);
      b.place(box(divisionWidth, MASK_BOTTOM + 0.3, 0.5), matte, xd, (MASK_BOTTOM + 0.3) / 2 - 0.1, Spec.DECK_START_Z, 0, 0, 0, INK.pier);
      b.place(box(0.05, 0.1, 0.06), satin, xd, 0.06, -0.03, 0, 0, 0, INK.darkSteel);
      b.place(box(0.012, 0.012, 0.004), glow, xd, 0.085, 0.002, 0, 0, 0, INK.led);
    }
    // pit: floor, the front of the deck, and the curtain at the back
    const pitWidth = 2 * Spec.KICKBACK_X;
    b.place(plane(pitWidth, Spec.PIT_LENGTH), curtainMat, x0, -Spec.PIT_DEPTH, (Spec.DECK_END_Z + PIT_BACK) / 2, -Math.PI / 2);
    b.place(box(Spec.WIDTH, Spec.PIT_DEPTH, 0.02), matte, x0, -Spec.PIT_DEPTH / 2, Spec.DECK_END_Z - 0.011, 0, 0, 0, INK.pit);
    b.place(plane(pitWidth, 1.03), curtainMat, x0, 1.03 / 2 - Spec.PIT_DEPTH, PIT_BACK);
    // Rubber pit cushion, mount and steel supports. Keep hardware behind
    // the playable pocket so bank shots can use the full width.
    const frame=box(pitWidth-.045,.042,.036);
    b.place(frame,matte,x0,.478,PIT_BACK+.018,0,0,0,C(0x211e19));
    b.place(box(pitWidth-.08,.012,.04),satin,x0,.494,PIT_BACK+.018,0,0,0,C(0x38342b));
    for (const s of [-1,1]){
      b.place(box(.085,.73,.04),plateMat,x0+s*(Spec.KICKBACK_X-.05),.31,PIT_BACK+.027,0,0,0,C(0x2f2c2a));
      b.place(box(.07,.065,kickLength),matte,x0+s*.69,.675,PIT_BACK+kickLength/2,0,0,0,C(0x282421));
    }
    for(let j=-4;j<=4;j++) b.place(box(.015,.018,.01),matte,x0+j*.165,.473,PIT_BACK+.04,0,0,0,C(0x3a3733));
    // the pin light under the masking unit: hidden from the bowler, bright in the lane's mirror
    const bar = box(Spec.WIDTH + 0.3, 0.025, 0.1);
    b.place(bar, glow, x0, MASK_BOTTOM + 0.015, MASK_Z - 0.16, 0, 0, 0, INK.deckLight);
    mirrorBatch.place(bar, glow, x0, MASK_BOTTOM + 0.015, MASK_Z - 0.16, 0, 0, 0, INK.deckLight);
  }
  LANES.forEach(buildLane);

  // The masking unit across the house: a lit face, its underside, and the wall above it.
  (function maskingUnit() {
    const width = LANES.length * LANE_PITCH, b = lanesBatch;
    for(const y of [MASK_BOTTOM,MASK_BOTTOM+MASK_HEIGHT]){
      b.place(box(width,.049,.048),satin,0,y,MASK_Z+.021,0,0,0,C(venue.trim));
      b.place(box(width,.012,.008),glow,0,y+.013,MASK_Z+.048,0,0,0,C(venue.cove));
    }
    for(let i=-2;i<=2;i++){
      b.place(box(1.456,.12,.063),matte,i*LANE_PITCH,MASK_BOTTOM+MASK_HEIGHT+.199,MASK_Z+.037,0,0,0,INK.console);
      b.place(box(1.33,.05,.03),glow,i*LANE_PITCH,MASK_BOTTOM+MASK_HEIGHT+.185,MASK_Z+.076,0,0,0,INK.panel);
    }
    const face = plane(width, MASK_HEIGHT);
    b.place(face, maskMat, 0, MASK_BOTTOM + MASK_HEIGHT / 2, MASK_Z);
    mirrorBatch.place(face, maskMat, 0, MASK_BOTTOM + MASK_HEIGHT / 2, MASK_Z);
    b.place(box(width, 0.04, 0.7), matte, 0, MASK_BOTTOM - 0.02, MASK_Z - 0.35, 0, 0, 0, INK.maskUnder);
    b.place(plane(width,CEILING-MASK_BOTTOM-MASK_HEIGHT),headerMat,0,(CEILING+MASK_BOTTOM+MASK_HEIGHT)/2,MASK_Z-.004);
    for (const s of [-1, 1]) b.place(box(0.6, CEILING, 0.05), matte, s * (HALL_WIDTH / 2 - 0.3), CEILING / 2, MASK_Z - 0.03, 0, 0, 0, C(venue.fascia));
  })();

  // ---- the pinsetter: sweep and spotting table (yours; the neighbours' are simpler) ---

  function sweepGeometry() {
    const b = createBatch(THREE), g = new THREE.Group(), span = 2 * Spec.KICKBACK_X - 0.04;
    b.place(box(span, 0.16, 0.035), satin, 0, 0.085, 0, 0, 0, 0, INK.sweepFace);
    b.place(box(span, 0.025, 0.05), satin, 0, 0.17, 0.005, 0, 0, 0, INK.steel);
    for (const s of [-1, 1]) {
      b.place(box(0.035, 1.3, 0.035), satin, s * (span / 2 - 0.02), 0.8, -0.03, 0, 0, 0, INK.darkSteel);   // arms up into the machine
      for (let k = 0; k < 4; k++) b.place(box(0.05, 0.05, 0.004), satin, s * (0.14 + k * 0.16), 0.085, 0.019, 0, 0, Math.PI / 4, INK.neonGold);   // hazard marks
    }
    b.place(box(span - 0.2, 0.014, 0.01), glow, 0, 0.155, 0.02, 0, 0, 0, INK.led);
    b.build(g);
    return g;
  }
  const sweep = sweepGeometry(), sweepTwin = sweepGeometry();
  scene.add(sweep); mirror.add(sweepTwin);
  sweep.visible = sweepTwin.visible = false;

  // Built with its underside (the cups' rims) at y = 0; posed by that height.
  function tableGeometry() {
    const b = createBatch(THREE), g = new THREE.Group(), cup = new THREE.CylinderGeometry(0.052, 0.058, 0.07, 10, 1, true);
    b.place(box(1.2, 0.05, 1.05), satin, 0, 0.095, Spec.HEAD_PIN_Z - 0.4, 0, 0, 0, INK.steel);
    for (const s of Spec.PIN_SPOTS) b.place(cup, satin, s.x, 0.035, s.z, 0, 0, 0, INK.darkSteel);
    for (const s of [-1, 1]) b.place(box(0.04, 0.9, 0.04), satin, s * 0.58, 0.55, Spec.HEAD_PIN_Z - 0.4, 0, 0, 0, INK.darkSteel);
    b.build(g);
    return g;
  }
  const table = tableGeometry(), tableTwin = tableGeometry();
  scene.add(table); mirror.add(tableTwin);
  let tableY = TABLE_PARK, sweepDown = false;
  table.position.y = tableTwin.position.y = tableY;
  tableTwin.visible = false;

  // ---- the room -------------------------------------------------------------------

  (function room() {
    const b = roomBatch, half = HALL_WIDTH / 2;
    b.place(plane(HALL_WIDTH, APPROACH_END), approachMat, 0, 0, APPROACH_END / 2, -Math.PI / 2);
    b.place(plane(HALL_WIDTH, BACK - APPROACH_END), carpetMat, 0, 0, (BACK + APPROACH_END) / 2, -Math.PI / 2);
    b.place(box(HALL_WIDTH, 0.012, 0.06), satin, 0, 0.006, APPROACH_END, 0, 0, 0, INK.counterTop);
    // approach dots at 12 and 15 ft, and the row just behind the foul line
    const dot = new THREE.CircleGeometry(0.012, 10);
    for (const z of [12 * Spec.FOOT, 15 * Spec.FOOT, 0.12]) {
      for (const l of LANES) {
        for (const board of [3, 5, 8, 11, 14, 20, 26, 29, 32, 35, 37]) b.place(dot, matte, l * LANE_PITCH + Spec.boardToX(board), 0.0015, z, -Math.PI / 2, 0, 0, C(0x2a1a0c));
      }
    }
    // the foul line carried across the approach between lanes
    b.place(plane(HALL_WIDTH, 0.012), matte, 0, 0.001, 0.006, -Math.PI / 2, 0, 0, C(0x0a0a0a));

    b.place(plane(HALL_WIDTH, BACK - PIT_BACK), ceilingMat, 0, CEILING, (BACK + PIT_BACK) / 2, Math.PI / 2);
    for (const s of [-1, 1]) {
      const wall = plane(BACK - PIT_BACK, CEILING);
      // Service walkway between the last channel and the baseboard.
      const apron=half-2*LANE_PITCH-(LANE_PITCH-Spec.KICKBACK_X);
      const outside=s*(half-apron/2);
      b.place(box(apron,.103,-MASK_Z),matte,outside,-.05,MASK_Z/2,0,0,0,C(0x54514e));
      b.place(box(.042,.087,-MASK_Z),satin,s*(half-apron+.022),.017,MASK_Z/2,0,0,0,INK.steel);
      for(let z=-1.92;z>MASK_Z;z-=1.92){
        b.place(box(apron-.05,.005,.011),matte,outside+s*.019,.003,z,0,0,0,INK.console);
      }
      const uv=wall.attributes.uv;
      for(let i=0;i<uv.count;i++)uv.setY(i,(s<0?.5:0)+uv.getY(i)*.5);
      b.place(wall, wallMat, s * half, CEILING / 2, (BACK + PIT_BACK) / 2, 0, -s * Math.PI / 2);
      b.place(box(0.03, 0.033, BACK - MASK_Z - 1), glow, s * (half - 0.02), 3.12, (BACK + MASK_Z) / 2, 0, 0, 0, C(venue.cove));
      for (const y of [0.12,0.96,3.2]) {
        b.place(box(0.08,0.07,BACK-MASK_Z), satin, s*(half-0.04),y,(BACK+MASK_Z)/2,0,0,0, C(venue.rail));
        b.place(box(0.085,0.015,BACK-MASK_Z),satin,s*(half-0.04),y+0.017,(BACK+MASK_Z)/2,0,0,0,C(venue.trim));
      }
      // a door and its exit sign near the back of each side wall
      b.place(box(0.04, 2.1, 1.0), matte, s * (half - 0.095), 1.05, BACK - 1.3, 0, 0, 0, INK.door);
      b.place(box(0.05, 0.04, 0.8), satin, s * (half - 0.139), 1.0, BACK - 1.3, 0, 0, 0, INK.rail);
      b.place(signPlane(tex.SIGNS.exit, 0.4, 0.15), signMat, s * (half - 0.03), 2.35, BACK - 1.3, 0, -s * Math.PI / 2);
    }
    b.place(plane(HALL_WIDTH, CEILING), new THREE.MeshBasicMaterial({ map: tex.back, toneMapped: false }), 0, CEILING / 2, BACK, 0, Math.PI);

    // ceiling: panels over the approach and concourse, downlights over the lanes, a soffit at the line
    for (const z of [1.4, 3.8, 6.6, 9.0]) {
      for (const x of [-3.44, -1.72, 0, 1.72, 3.44]) b.place(box(1.0, 0.02, 0.3), glow, x, CEILING - 0.032, z, 0, 0, 0, INK.panel);
    }
    // Lane lights: a strip over each lane every few metres. Their reflections are the
    // streaks of light that run down a glossy lane.
    const strip = plane(0.68, 0.18);
    for (let z = -5.2; z > Spec.HEAD_PIN_Z + 2.5; z -= 2.6) {
      b.place(box(HALL_WIDTH,0.10,0.36),satin,0,CEILING-0.055,z,0,0,0,C(venue.fascia));
      for (const l of LANES) {
        b.place(strip, glow, l * LANE_PITCH, CEILING - 0.132, z, Math.PI / 2, 0, 0, INK.downlight);
      }
    }
    fixtures(THREE,b,box,matte,satin,glow,half,CEILING,BACK,MASK_Z,LANE_PITCH);
  })();

  // Ball returns, one for each pair of lanes, at the back of the approach.
  const houseBalls = [];                  // [x, y, z, colour] of every ball that never moves
  const HOUSE_COLOURS = [0x1b3a8f, 0x7a1010, 0x0d4f5c, 0x5b0f6b, 0x1d1d22, 0xd06a12, 0x2b7a1c, 0xc2185b, 0x3949ab, 0x8d6e63];
  dressReturns(THREE,roomBatch,box,plane,satin,matte,shadowMat,LANE_PITCH,houseBalls,HOUSE_COLOURS,rand);

  // Settees and score consoles behind the approach, ball racks and counters along the back.
  (function concourse() {
    const b = concourseBatch, R = Spec.BALL_RADIUS;
    const pad = cushion(THREE,0.423,0.152,0.54,0.058);
    const bolster = cushion(THREE,0.482,0.54,0.18,0.073);
    const seatShadow = shadowMat.clone();
    seatShadow.polygonOffset = true;
    seatShadow.polygonOffsetFactor = -1;
    dressConcourse(THREE,b,box,satin,matte,glow,BACK,seatShadow);
    [[-0.5 * LANE_PITCH, INK.vinylRed], [1.5 * LANE_PITCH, INK.vinylTeal], [-2.4 * LANE_PITCH, INK.vinylTeal]].forEach(function (p, k) {
      const xc = p[0], zc = 6.75, r = 1.05, seats = k === 2 ? 4 : 7;
      for (let i = 0; i < seats; i++) {
        const a = (k === 2 ? 0.1 : -1.25) + i * 0.42, x = xc + r * Math.sin(a), z = zc + r * Math.cos(a);
        const bx = x + 0.29 * Math.sin(a), bz = z + 0.29 * Math.cos(a);
        b.place(box(0.41,0.23,0.46), matte, x,0.205,z,0,a,0, INK.console);
        b.place(box(0.42,0.029,0.49), satin, x,0.304,z,0,a,0, INK.rail);
        b.place(pad,satin,x,0.389,z,0,a,0,p[1]);
        b.place(bolster,satin,bx,0.61,bz,0,a,0,p[1]);
        // Rolled welt at the cushion seam and two recessed upholstery studs.
        b.place(box(.392,.006,.012),satin,x-.263*Math.sin(a),.422,z-.263*Math.cos(a),0,a,0,INK.counterTop);
        for(const dx of [-.098,.098]){
          b.place(new THREE.CylinderGeometry(.015,.014,.007,10),satin,
            bx+dx*Math.cos(a)-.091*Math.sin(a),.681,bz-dx*Math.sin(a)-.091*Math.cos(a),
            Math.PI/2,0,-a,p[1].clone().multiplyScalar(.48));
        }
        b.place(box(0.40,0.105,0.44), matte, x,0.055,z,0,a,0, C(0x0a0a0d));
      }
      if (k === 2) return;
      // the bowlers' console: pedestal and an angled screen
      b.place(box(0.1, 0.8, 0.1), satin, xc, 0.4, 5.95, 0, 0, 0, INK.console);
      b.place(box(0.46, 0.32, 0.05), satin, xc, 0.92, 5.95, -0.6, 0, 0, INK.console);
      b.place(signPlane(tex.SIGNS.console, 0.4, 0.26), signMat, xc, 0.92 + 0.033 * Math.sin(0.6), 5.95 + 0.033 * Math.cos(0.6), -0.6);
      b.place(cushion(THREE,.914,.045,.514,.013),satin,xc,.535,6.6,0,0,0,INK.rail);
      b.place(cushion(THREE,.91,.021,.51,.009),satin,xc,.559,6.6,0,0,0,INK.counterTop);
      b.place(new THREE.CylinderGeometry(.199,.22,.027,24),satin,xc,.016,6.6,0,0,0,INK.steel);
      b.place(box(0.08, 0.55, 0.08), satin, xc, 0.275, 6.6, 0, 0, 0, INK.console);
    });
    // ball racks: three sloping shelves of house balls
    for (const xr of [-0.95, 0.95]) {
      b.place(box(1.7, 1.4, 0.45), matte, xr, 0.7, BACK - 0.24, 0, 0, 0, INK.rack);
      for (let t = 0; t < 3; t++) {
        const y = 0.3 + t * 0.4;
        b.place(box(1.66, 0.03, 0.34), satin, xr, y, BACK - 0.5, 0.08, 0, 0, INK.steel);
        for (let i = 0; i < 6; i++) houseBalls.push([xr - 0.69 + i * 0.276, y + R + 0.01, BACK - 0.52, HOUSE_COLOURS[Math.floor(rand() * HOUSE_COLOURS.length)]]);
      }
    }
    b.place(signPlane(tex.SIGNS.logo, 2.6, 0.65), signMat, 0, 2.25, BACK - 0.02, 0, Math.PI);
    // shoe counter and snack bar
    [[-3.4, tex.SIGNS.shoes], [3.4, tex.SIGNS.snacks]].forEach(function (c) {
      b.place(box(2.4, 1.05, 0.6), matte, c[0], 0.525, BACK - 1.4, 0, 0, 0, INK.counter);
      b.place(box(2.5, 0.05, 0.7), satin, c[0], 1.07, BACK - 1.4, 0, 0, 0, INK.counterTop);
      b.place(box(2.4, 0.03, 0.02), glow, c[0], 0.95, BACK - 1.71, 0, 0, 0, c[0] < 0 ? INK.neonPink : INK.neonTeal);
      b.place(signPlane(c[1], 1.6, 0.4), signMat, c[0], 2.3, BACK - 0.02, 0, Math.PI);
      for (const dx of [-1.24,1.24]) b.place(box(0.05,1.05,0.24), satin, c[0]+dx,1.5,BACK-0.13,0,0,0,INK.rack);
    });
    b.place(signPlane(tex.SIGNS.proShop, 1.2, 0.3), signMat, -HALL_WIDTH / 2 + 0.03, 2.5, 6.4, 0, Math.PI / 2);
  })();

  const houseBallGeometry = new THREE.SphereGeometry(Spec.BALL_RADIUS, 18, 12);
  const houseBallMesh = new THREE.InstancedMesh(houseBallGeometry, houseBallMat, houseBalls.length);
  houseBalls.forEach(function (h, i) {
    pose.position.set(h[0], h[1], h[2]); pose.rotation.set(rand() * 6, rand() * 6, rand() * 6); pose.scale.setScalar(1); pose.updateMatrix();
    houseBallMesh.setMatrixAt(i, pose.matrix);
    houseBallMesh.setColorAt(i, C(h[3]));
  });
  scene.add(houseBallMesh);

  // ---- monitors -------------------------------------------------------------------
  // Hang the three housings from the soffit. The coaching screen used to
  // stand on a post in the player's down-lane sightline.
  const screenMat=()=>new THREE.MeshBasicMaterial({color:0xffffff,toneMapped:false});
  function monitor(w,h,x,y,z,yaw,material) {
    const node=new THREE.Mesh(plane(w,h),material);
    node.position.set(x,y,z);
    node.rotation.set(.205,yaw,0,"YXZ");
    node.updateMatrix();
    scene.add(node);
    function part(width,height,depth,dx,dy,dz,tint,mat=matte){
      const m=new THREE.Matrix4().makeTranslation(dx,dy,dz).premultiply(node.matrix);
      roomBatch.add(box(width,height,depth),mat,m,C(tint));
    }
    part(w+.071,h+.089,.088,0,-.008,-.048,0x0e1011);
    part(w-.095,h-.038,.101,0,0,-.112,0x191a1b);
    part(w+.041,.011,.006,0,-h*.5-.044,.001,0x353635,satin);
    part(w+.04,.009,.01,0,h*.5+.022,-.002,0x353636,satin);
    part(.071,.009,.007,0,-h*.5-.024,.001,0x909086,satin);
    part(.009,.005,.007,w*.5-.018,-h*.5-.024,.002,0x70d288,glow);
    for(const side of [-1,1]){
      const xx=x+side*w*.335*Math.cos(yaw);
      const zz=z-.13-side*w*.335*Math.sin(yaw);
      const bottom=y+h*.42;
      roomBatch.place(box(.04,CEILING-bottom,.04),matte,xx,(CEILING+bottom)/2,zz,0,0,0,C(0x18191c));
      roomBatch.place(box(.13,.045,.17),satin,xx,CEILING-.024,zz,0,0,0,C(0x303238));
    }
    return node;
  }
  const scoreScreen=monitor(2.84,.71,0,2.61,-3.16,0,screenMat());
  const statsScreen=monitor(1.055,1.055,-2.126,2.512,-2.929,.356,screenMat());
  const pinTarget=new THREE.WebGLRenderTarget(512,288);
  pinTarget.texture.colorSpace=THREE.SRGBColorSpace;
  const pinCam=deckCamera(THREE);
  const pinScreen=monitor(1.302,.732,2.218,2.6,-2.92,-.356,
    new THREE.MeshBasicMaterial({map:pinTarget.texture,toneMapped:false}));

  let pinCamFrame = 0, sinceAction = 0, pinCamDrawn = false;

  // ---- the neighbours: now and then a ball, a rack going down, the machine ---------

  const NB = NEIGHBOURS.length;
  const nbBalls = new THREE.InstancedMesh(houseBallGeometry, houseBallMat, NB);
  const nbBallTwins = new THREE.InstancedMesh(houseBallGeometry, houseBallMirrorMat, NB);
  nbBallTwins.instanceMatrix = nbBalls.instanceMatrix;
  // Use the same arms, steel, warning marks and cups. The table and
  // sweep each disappear with their reflected copy when all four park.
  const nbSweeps=new THREE.InstancedMesh(sweep.children.find(o=>o.material===satin).geometry,satin,NB);
  const nbSweepTwins=new THREE.InstancedMesh(nbSweeps.geometry,satin,NB);
  const nbTables=new THREE.InstancedMesh(table.children[0].geometry,satin,NB);
  const nbTableTwins=new THREE.InstancedMesh(nbTables.geometry,satin,NB);
  nbSweepTwins.instanceMatrix=nbSweeps.instanceMatrix;
  nbTableTwins.instanceMatrix=nbTables.instanceMatrix;
  let sweepMask=0,tableMask=0,ballMask=0;
  for(const m of [nbBalls,nbBallTwins,nbSweeps,nbSweepTwins,nbTables,nbTableTwins]){
    m.frustumCulled=false;m.visible=false;
    for(let k=0;k<NB;k++)m.setMatrixAt(k,HIDDEN);
  }
  for(let j=30;j<pinShadows.count;j++)pinShadows.setMatrixAt(j,HIDDEN);
  NEIGHBOURS.forEach(function (l, k) {
    const colour = C(HOUSE_COLOURS[[1,2,7,0][k]]);
    nbBalls.setColorAt(k, colour); nbBallTwins.setColorAt(k, colour);
  });
  scene.add(nbBalls, nbSweeps, nbTables); mirror.add(nbBallTwins, nbSweepTwins, nbTableTwins);

  const nbQuat=new THREE.Quaternion();
  function hide(mesh,i){
    mesh.setMatrixAt(i,HIDDEN);
    mesh.instanceMatrix.needsUpdate=true;
  }
  const neighbours=NEIGHBOURS.map((lane,k)=>{
    const x=lane*LANE_PITCH;
    return BowlingReplay.sideGame(adjacent,k,3+k*4.5+rand()*6,rand,{
      body(i,p){
        const mesh=i===10?nbBalls:rackPins,slot=i===10?k:k*10+i;
        const shade=30+k*11+i,ball=i===10;
        if(ball){
          ballMask=p?ballMask|1<<k:ballMask&~(1<<k);
          nbBalls.visible=nbBallTwins.visible=!!ballMask;
        }
        if(!p){
          hide(pinShadows,shade);
          return hide(mesh,slot);
        }
        poseInstance(mesh,slot,x+p[0],p[1],p[2],nbQuat.fromArray(p,3));
        // One shadow per distant body. Move it toward the belly as the
        // pin falls. The additional patches share the foreground draw.
        const dx=2*(p[3]*p[4]-p[6]*p[5]),dy=1-2*(p[3]*p[3]+p[5]*p[5]);
        const dz=2*(p[4]*p[5]+p[6]*p[3]);
        const lean=1-Math.abs(dy),h=ball?0:.115*lean;
        const xx=p[0]+h*dx,z=p[2]+h*dz;
        const gap=Math.max(0,p[1]+h*dy-(ball?Spec.BALL_RADIUS:.059*lean));
        if(gap>.18||Math.abs(xx)>Spec.HALF_WIDTH||z<Spec.DECK_END_Z)return hide(pinShadows,shade);
        poseInstance(pinShadows,shade,x+xx,.0025,z,FLAT,(ball?1.81:.8+.66*lean)+4*gap);
        amount.r=Math.exp(-gap*16);
        pinShadows.setColorAt(shade,amount);pinShadows.instanceColor.needsUpdate=true;
      },
      sweep(drop,back,carry){
        const z=SWEEP_Z+back*(Spec.DECK_END_Z-.1-SWEEP_Z);
        if(drop>.01)poseInstance(nbSweeps,k,x,(1-drop)*.62,z);
        else hide(nbSweeps,k);
        if(carry<.6)poseInstance(nbTables,k,x,carry+Spec.PIN_HEIGHT-.035,0);
        else hide(nbTables,k);
        sweepMask=drop>.01?sweepMask|1<<k:sweepMask&~(1<<k);
        tableMask=carry<.6?tableMask|1<<k:tableMask&~(1<<k);
        nbSweeps.visible=nbSweepTwins.visible=!!sweepMask;
        nbTables.visible=nbTableTwins.visible=!!tableMask;
        return z;
      }
    });
  });

  // ---- oil tint and ball trace ----------------------------------------------------

  const OIL_W = Spec.BOARDS, OIL_H = 120;
  const oilData = new Uint8Array(OIL_W * OIL_H * 4);
  const oilTexture = new THREE.DataTexture(oilData, OIL_W, OIL_H, THREE.RGBAFormat);
  oilTexture.magFilter = THREE.LinearFilter; oilTexture.minFilter = THREE.LinearFilter;
  const oilLength = Spec.LENGTH_FT * Spec.FOOT;
  const oilMesh = new THREE.Mesh(plane(Spec.WIDTH, oilLength), new THREE.MeshBasicMaterial({ map: oilTexture, transparent: true, depthWrite: false, toneMapped: false }));
  oilMesh.quaternion.copy(FLAT); oilMesh.position.set(0, 0.0012, -oilLength / 2);
  oilMesh.renderOrder = 2; oilMesh.visible = false;
  scene.add(oilMesh);

  const TRACE_MAX = 700;
  const tracePos = new Float32Array(TRACE_MAX * 2 * 3), traceCol = new Float32Array(TRACE_MAX * 2 * 3);
  const traceGeometry = new THREE.BufferGeometry();
  traceGeometry.setAttribute("position", new THREE.BufferAttribute(tracePos, 3));
  traceGeometry.setAttribute("color", new THREE.BufferAttribute(traceCol, 3));
  const traceIndex = [];
  for (let i = 0; i < TRACE_MAX - 1; i++) { const a = i * 2; traceIndex.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  traceGeometry.setIndex(traceIndex);
  const trace = new THREE.Mesh(traceGeometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
  trace.renderOrder = 4; trace.frustumCulled = false; trace.visible = false;
  scene.add(trace);

  // ---- light ------------------------------------------------------------------------
  // The room and deck cameras share the ambient light.

  const lights = [
    new THREE.HemisphereLight(0xfff0dc, 0xb2a1cb, 1.45),
    new THREE.DirectionalLight(0xffe3bf, 1.15),
    new THREE.PointLight(0xfff3df, 2.15, 7.5, 1.3),
  ];
  lights[1].position.set(1.2, 6, 6);
  lights[2].position.set(-0.48, MASK_BOTTOM - 0.05, MASK_Z - 0.45);
  scene.add(...lights);
  lights[0].layers.enable(1);

  // A tight shadow frustum follows the deck cameras only. The room and
  // headset eyes keep the inexpensive contact patches and house lights.
  const key = new THREE.DirectionalLight(0xfff5e5, 2.65);
  key.layers.set(1);
  key.target.position.set(0, 0, -18.7);
  key.position.set(-0.5, 1.65, -17.35);
  key.castShadow = true;
  key.shadow.mapSize.set(768, 768);
  Object.assign(key.shadow.camera, { left: -1.35, right: 1.35, bottom: -1.35, top: 1.35, near: 0.4, far: 4.6 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -0.00025;
  key.shadow.normalBias = 0.0015;
  key.shadow.radius = 2;
  scene.add(key, key.target);
  pins.castShadow = pins.receiveShadow = ball.castShadow = ball.receiveShadow = true;
  const fill = new THREE.DirectionalLight(0xc9e0f6, 0.62);
  fill.position.set(2, 1, -3);
  fill.layers.set(1);
  scene.add(fill);

  // ---- build the batches --------------------------------------------------------------

  // Stable names keep the offline light bake and renderer in agreement.
  for(const [name,m] of Object.entries({lane:laneMat,approach:approachMat,satin,matte,glow,
    kickback:plateMat,carpet:carpetMat,ceiling:ceilingMat,wall:wallMat,mask:maskMat,header:headerMat,
    rubber:curtainMat,signs:signMat,enamel:pinMat,resin:ballMat,spares:houseBallMat,channel:channelMat}))
    m.name=name;
  for(const [name,node] of Object.entries({pins,rackPins,ball,houseBallMesh,scoreScreen,statsScreen,pinScreen}))
    node.name=name;
  function finishBatch(batch,area,receives) {
    const meshes=batch.build(scene);
    for(const mesh of meshes) {
      const m=mesh.material;
      if(m.map===tex.blob) m.name="shadow";
      if(m.map===tex.back) m.name="back";
      mesh.name=area+"-"+m.name;
      mesh.userData.bake=(receives && !["shadow","glow","signs"].includes(m.name)) ||
        (area==="Lanes" && ["satin","lane"].includes(m.name));
      if(mesh.userData.bake)lighting.apply(mesh);
    }
    return meshes;
  }
  for (const mesh of finishBatch(lanesBatch,"Lanes",false)) {
    mesh.layers.enable(1);
    mesh.receiveShadow = true;
  }
  finishBatch(roomBatch,"Room",true);
  finishBatch(concourseBatch,"Concourse",true);
  mirrorBatch.build(mirror);
  // The pin camera (layer 1) sees your deck and what moves on it, and their reflections.
  for (const o of [pins, pinShadows, ball, ballShadow, sweep, table]) {
    o.traverse(function (c) { c.layers.enable(1); });
  }
  for (const o of [pinTwins,ballTwin,sweepTwin,tableTwin]) {
    o.traverse(c=>c.layers.enable(2));
  }

  function updateTable(dt) {
    // The highest upright pin posed above the deck while the sweep is down is in the table's grip.
    let carry = -1;
    if (sweepDown) {
      for (let i = 0; i < 10; i++) {
        const y = pinSeen[i * 4 + 1];
        if (pinSeen[i * 4 + 3] && y > 0.004 && y > carry) carry = y;
      }
    }
    const target = carry >= 0 ? carry + Spec.PIN_HEIGHT - 0.035 : TABLE_PARK, v = 4 * dt;
    tableY += Math.max(-v, Math.min(v, target - tableY));
    table.position.y = tableTwin.position.y = tableY;
    tableTwin.visible = tableY < TABLE_PARK - 0.01;     // parked, it is out of sight of the lane too
  }

  // Layer four isolates the moving rack and its lights. The close-up
  // reflects the actual shaded mesh and its individually rotated lettering.
  const floorEye=reflectedEye(THREE);
  let closePins,closeBall;
  function detail(material){
    const m=material.clone();
    m.defines={...material.defines,DECK_DETAIL:1};
    houseHighlights(m,occluders,{...lighting.maps,...shade.uniforms,boards:{value:tex.lane}});
    return m;
  }
  for (const o of [pins,ball,sweep,table,key,fill,lights[0]]) {
    o.traverse(c=>c.layers.enable(4));
  }
  function renderDeck(renderer, target, camera) {
    const shadows = renderer.shadowMap.enabled;
    const mask=camera.layers.mask;
    const patch=pinShadows.visible, ballPatch=ballShadow.visible;
    const enamel=pins.material,resin=ball.material;
    const xr = renderer.xr.enabled, prior = renderer.getRenderTarget();
    try {
      renderer.xr.enabled = false;
      renderer.shadowMap.enabled = false;
      const eye=!target&&!renderer.xr.isPresenting?floorEye(camera):null;
      if(eye){
        shade.begin(renderer);
        // Keep high-detail samplers and area-light loops out of the
        // headset programs entirely. Reuse the current ball finish.
        closePins??=detail(pinMat);
        closeBall??=detail(ballMat);
        closeBall.map=resin.map;
        closeBall.roughness=resin.roughness;
        ball.material=closeBall;
        pins.material=closePins;
        pinShadows.visible=ballShadow.visible=false;
        eye.layers.set(4);
      }else camera.layers.set(2);
      renderer.setRenderTarget(reflection.target);
      renderer.render(scene,eye||camera);
      camera.layers.mask=mask;
      if(target)reflection.size.set(target.width,target.height);
      else renderer.getDrawingBufferSize(reflection.size);
      renderer.shadowMap.enabled = true;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    } finally {
      shade.end();
      pins.material=enamel;
      ball.material=resin;
      if(closeBall)closeBall.map=null;
      pinShadows.visible=patch;
      ballShadow.visible=ballPatch;
      reflection.size.set(0,0);
      camera.layers.mask=mask;
      renderer.setRenderTarget(prior);
      renderer.shadowMap.enabled = shadows;
      renderer.xr.enabled = xr;
    }
  }

  function renderPinCam(renderer) {
    renderDeck(renderer, pinTarget, pinCam);
    pinCamDrawn = true;
  }

  // ---- interface ------------------------------------------------------------------------

  const SKID = [0.25, 0.75, 1.0], HOOK = [1.0, 0.62, 0.12], ROLL = [0.35, 1.0, 0.45];
  const pinQuat = new THREE.Quaternion();
  const contacts = DeckContacts.create(Spec, PinShape);

  const drawMaple=planarFloor(THREE,{scene,mirror,wood:laneMat,pass:reflection,skip:[pinShadows,ballShadow,oilMesh,trace]});
  function coverFinish(kind){
    const m=ballMat.clone();
    m.defines={...ballMat.defines,[kind]:1,COATED:1};
    houseHighlights(m,occluders,{...lighting.maps,gloveMap,
      boards:{value:tex.lane},walkup:{value:tex.approach},layoutMetres:{value:dimensions}});
    return m;
  }
  function withCover(material,draw){
    material.map=ballMat.map;
    material.roughness=ballMat.roughness;
    ball.material=material;
    try{return draw();}finally{
      ball.material=ballMat;
      material.map=null;
    }
  }

  return {
    scene: scene, renderDeck,
    shadeGrip(left,right){
      for(let i=0;i<2;i++){
        const h=i?right:left,p=h.position;
        const d=h.visible&&ball.visible?p.distanceToSquared(ball.position):1;
        palms.value[i].set(p.x,p.y,p.z,1-THREE.MathUtils.smoothstep(d,.18**2,.32**2));
      }
    },
    withGlove(map,side,draw){
      closeCover??=coverFinish("CLOSE_GRIP");
      gloveMap.value=map;
      dimensions.w=side;
      reflection.inspect.value=1;
      try{return withCover(closeCover,draw);}finally{
        gloveMap.value=null;
        reflection.inspect.value=0;
      }
    },
    drawFloor(renderer,camera,draw,follow=false){
      if(!ball.visible||ball.material!==ballMat||(!follow&&ball.position.z< -16.46)||renderer.xr.isPresenting)
        return drawMaple(renderer,camera,draw);
      movingCover??=coverFinish("ROLLING_COVER");
      // Follow stays on this material until the actual camera cut.
      // A slow ball can still be in view well past the start of the deck.
      trackingEye.value=follow;
      // The close varnish shader handles contact and the lamp ray on
      // separate paths. The flat patch would dim both indiscriminately.
      const patch=ballShadow.visible;
      if(follow&&ball.position.z<0&&Math.abs(ball.position.x)<Spec.HALF_WIDTH)ballShadow.visible=false;
      try{return withCover(movingCover,()=>drawMaple(renderer,camera,draw));}
      finally{trackingEye.value=false;ballShadow.visible=patch;}
    },
    scoreScreen: scoreScreen, statsScreen: statsScreen,
    get cover(){return ballMat.map.image;},
    LANE_PITCH: LANE_PITCH,

    setPin(i, base, q) { contacts.set(i, base, q); },
    setBall(center, q) { contacts.set(10, center, q); },

    // Commit a complete rack together so each pair sees the same instant.
    poseDeck() {
      const bodies = contacts.solve();
      for (let i = 0; i < 10; i++) {
        const b = bodies[i];
        this.drawPin(i, b.active ? b.base : null, b.q);
      }
      const b = bodies[10];
      this.drawBall(b.active ? b.base : null, b.q);
    },

    drawPin: function (i, base, q) {
      const o = i * 4;
      if (!base) {
        occluders[2*i].w=occluders[2*i+1].w=0;
        if (pinSeen[o + 1] > -1) sinceAction = 0;
        pinSeen[o + 1] = -2; pinSeen[o + 3] = 0;
        pins.setMatrixAt(i, HIDDEN); for (let j = 0; j < 3; j++) pinShadows.setMatrixAt(i * 3 + j, HIDDEN);
        pins.instanceMatrix.needsUpdate = pinShadows.instanceMatrix.needsUpdate = true;
        return;
      }
      const moved = Math.abs(pinSeen[o] - base[0]) + Math.abs(pinSeen[o + 1] - base[1]) + Math.abs(pinSeen[o + 2] - base[2]);
      if (moved > 0.0015) sinceAction = 0;
      pinSeen[o] = base[0]; pinSeen[o + 1] = base[1]; pinSeen[o + 2] = base[2];
      pinSeen[o + 3] = 1 - 2 * (q.x * q.x + q.z * q.z) > 0.97 ? 1 : 0;
      pinQuat.set(q.x, q.y, q.z, q.w);
      poseInstance(pins, i, base[0], base[1], base[2], pinQuat);
      // Project three soft patches along the rotated pin. When the base
      // flips up the belly and head still cast onto the wood beneath them.
      const dx = 2 * (q.x * q.y - q.w * q.z), dy = 1 - 2 * (q.x * q.x + q.z * q.z);
      const dz = 2 * (q.y * q.z + q.w * q.x);
      for(let j=0;j<2;j++){
        const h=j?.329:.115;
        occluders[2*i+j].set(base[0]+h*dx,base[1]+h*dy,base[2]+h*dz,j?.039:.063);
      }
      for (let j = 0; j < 3; j++) {
        const slot = 3 * i + j, h = j === 0 ? 0 : j === 1 ? 0.115 : 0.325;
        const y=base[1]+h*dy, x=base[0]+h*dx+y*.12, z=base[2]+h*dz-y*.19;
        const gap=Math.max(0,y-(j===0?0:j===1?.059:.035));
        if (y < -0.02 || gap > .22 || z < Spec.DECK_END_Z || Math.abs(x) > Spec.HALF_WIDTH) {
          pinShadows.setMatrixAt(slot, HIDDEN);
        } else {
          poseInstance(pinShadows,slot,x,.0025,z,FLAT,(j===1?.98:.68)+gap*5.7);
          amount.r=(j===0?1:.8)*Math.exp(-gap*20);
          pinShadows.setColorAt(slot,amount);
        }
      }
      pinShadows.instanceMatrix.needsUpdate = true;
      pinShadows.instanceColor.needsUpdate = true;
    },

    drawBall: function (center, q) {
      ball.visible = ballTwin.visible = !!center;
      ballShadow.visible = !!center && center[1] < 1.2 && center[1] > 0;
      if(center)occluders[20].set(center[0],center[1],center[2],Spec.BALL_RADIUS);
      else occluders[20].w=0;
      reflection.ball.copy(occluders[20]);
      if (!center) return;
      ball.position.set(center[0], center[1], center[2]);
      ball.quaternion.set(q.x, q.y, q.z, q.w).multiply(ballMat.map.userData.align);
      ballTwin.position.copy(ball.position); ballTwin.quaternion.copy(ball.quaternion);
      ballShadow.position.set(center[0], center[2] > 0 ? 0.004 : 0.003, center[2]);
      const lift = Math.max(0, center[1] - Spec.BALL_RADIUS);
      ballShadow.material.opacity = Math.max(0.15, 0.9 - lift * 1.3);
      ballShadow.scale.setScalar(1 + lift * 1.5);
      // Off the lane (in a gutter or the pit) there is no floor here to shade or to mirror in.
      if (center[2] < Spec.DECK_END_Z || (center[2] < 0 && Math.abs(center[0]) > Spec.HALF_WIDTH)) { ballShadow.visible = false; ballTwin.visible = false; }
      if (center[2] < Spec.ARROWS_Z && center[2] > PIT_BACK) sinceAction = 0;
    },

    // A change of bowler can repaint the live ball before the last shot is
    // replayed. Keep that one texture until the next launch or new game.
    rememberBall: function (keep) {
      if (recordedLook && recordedLook.map !== ballMat.map) recordedLook.map.dispose();
      recordedLook = keep ? { map: ballMat.map, roughness: ballMat.roughness } : null;
    },

    swapReplayBall: function () {
      if (!recordedLook || recordedLook.map === ballMat.map) return;
      const current = { map: ballMat.map, roughness: ballMat.roughness };
      ballMat.map = ballMirrorMat.map = recordedLook.map;
      ballMat.roughness = recordedLook.roughness;
      recordedLook = current;
    },

    setBallLook: function (look, finish) {
      if (ballMat.map && ballMat.map !== recordedLook?.map) ballMat.map.dispose();
      ballMat.map = ballMirrorMat.map = tex.ball(look, finish);
      // Polished covers shine; sanded ones are satin.
      const grit = finish.grit;
      ballMat.roughness = Math.max(0.06, Math.min(0.6, 0.62 - 0.17 * Math.log2(grit / 500)));
      ballMat.needsUpdate = ballMirrorMat.needsUpdate = true;
    },

    setSweep: function (drop, back) {
      const y = (1 - drop) * 0.62, z = SWEEP_Z + back * (Spec.DECK_END_Z - 0.1 - SWEEP_Z);
      sweep.position.set(0, y, z); sweepTwin.position.set(0, y, z);
      sweepDown = sweep.visible = sweepTwin.visible = drop > 0.01;
      if (sweepDown) sinceAction = 0;
      return z;
    },

    showOil: function (lane) {
      oilMesh.visible = !!lane;
      if (!lane) return;
      for (let r = 0; r < OIL_H; r++) {
        const z = -(r + 0.5) / OIL_H * oilLength;
        for (let c = 0; c < OIL_W; c++) {
          const u = Oil.unitsAt(lane, -Spec.HALF_WIDTH + (c + 0.5) * Spec.BOARD_WIDTH, z);
          const k = (r * OIL_W + c) * 4, a = Math.min(1, u / 70);
          oilData[k] = 40 + 60 * a; oilData[k + 1] = 150 - 40 * a; oilData[k + 2] = 255; oilData[k + 3] = 175 * Math.pow(a, 0.6);
        }
      }
      oilTexture.needsUpdate = true;
    },

    showTrace: function (path) {
      trace.visible = !!path && path.length > 1;
      if (!trace.visible) return;
      // Called every frame while the ball rolls: written in place, nothing allocated.
      const step = Math.max(1, Math.ceil(path.length / TRACE_MAX)), half = 0.012;
      let n = 0;
      for (let i = 0; i < path.length && n < TRACE_MAX; i += step, n++) {
        const p = path[i], c = p.slip > 2.5 ? SKID : p.slip > 0.3 ? HOOK : ROLL, k = n * 6;
        tracePos[k] = p.x - half; tracePos[k + 1] = 0.004; tracePos[k + 2] = p.z;
        tracePos[k + 3] = p.x + half; tracePos[k + 4] = 0.004; tracePos[k + 5] = p.z;
        traceCol[k] = traceCol[k + 3] = c[0]; traceCol[k + 1] = traceCol[k + 4] = c[1]; traceCol[k + 2] = traceCol[k + 5] = c[2];
      }
      traceGeometry.setDrawRange(0, Math.max(0, (n - 1) * 6));
      traceGeometry.attributes.position.needsUpdate = true;
      traceGeometry.attributes.color.needsUpdate = true;
    },

    update: function (dt, renderer, replaying) {
      this.poseDeck();
      for (let k = 0; k < neighbours.length; k++) neighbours[k](dt);
      updateTable(dt);
      sinceAction += dt;
      const live = sinceAction < PIN_CAM_HOLD;
      pinScreen.material.color.setScalar(live ? 1 : 0.4);
      if (!replaying && (!pinCamDrawn || (live && (pinCamFrame++ & 1) === 0))) renderPinCam(renderer);
    },

  };
}

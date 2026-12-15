/*
 * Final finger contact, shared between the in-hand model and the release lab.
 * Distances in m, forces in N, inertia in kg m², times in s, rates in rad/s.
 *
 * The wrist supplies terminal centre velocity and a nominal spin axis.
 * Use the projected inertia to estimate the load. PadMotion then advances
 * all three angular components without adding a second linear impulse.
 * Lab: apply individual forces directly to the 6-DOF body at the moving holes.
 * See docs/release-lab for calibration, filmed landmarks and assumptions.
 */
const FingerLift = (function () {
  "use strict";
  const B = typeof module !== "undefined" && module.exports ? require("./balls.js") : Balls;
  const reference = B.build(B.DEFAULT);
  const DURATION = 0.050;     // one observed lift, not the time between button edges
  const MAX_RATE = 68;        // comfort limit for an unloaded controller
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));

  function inertia(ball, axis) {
    const I = ball.inertia;
    return I[0]*axis[0]**2 + I[1]*axis[1]**2 + I[2]*axis[2]**2;
  }
  function gripInertia(ball) {
    const a = ball.grip.palm, b = ball.grip.fingers;
    return inertia(ball, [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]);
  }
  const referenceI = gripInertia(reference);
  function effortScale(I) { return Math.sqrt(I / referenceI); }

  // A finite, smooth pulse. The antiderivative makes the live impulse
  // independent of how many frames the browser delivered during contact.
  // A second harmonic moves peak effort without changing the total
  // scalar impulse. u is the phase of the last finger's peak measured
  // from the start of lift. The derivative vanishes at this phase.
  function pulseBias(ms) {
    if(!Number.isFinite(ms)||ms===-25)return 0;
    const u=Math.PI*(1+clamp(ms,-33,-17)/(1000*DURATION));
    return -Math.cos(u)/Math.cos(2*u);
  }
  function load(scale,duration,t,bias=0) {
    if(t<=0||t>=duration)return 0;
    const a=Math.PI*t/duration;
    return scale*Math.sin(a)*(1+bias*Math.cos(a));
  }
  function impulse(scale,duration,t,bias=0) {
    if(duration<=0||t<=0)return 0;
    const a=Math.PI*Math.min(1,t/duration);
    return scale*duration/Math.PI*(1-Math.cos(a)+.25*bias*(1-Math.cos(2*a)));
  }
  // One force, two independently timed pads. gap is the number of
  // seconds the middle fingertip clears before the ring (negative if
  // the ring clears first). The longer contact ends at duration.
  function pads(lift,t) {
    const p=lift.pads;
    const middle=p?.middle??lift.duration,ring=p?.ring??lift.duration;
    const share=p?.share??.5;
    return [load(lift.pull*share,middle,t,lift.bias),load(lift.pull*(1-share),ring,t,lift.bias)];
  }
  function combine(lift,t,fn) {
    const p=lift.pads;
    if(!p||p.middle===p.ring)return fn(lift.pull,lift.duration,t,lift.bias);
    return fn(lift.pull*p.share,p.middle,t,lift.bias)+fn(lift.pull*(1-p.share),p.ring,t,lift.bias);
  }
  function rateAt(lift, t) {
    return lift.carried + (lift.arm * combine(lift,t,impulse)
      - lift.radius * impulse(lift.drag, lift.thumb, t)) / lift.inertia;
  }

  // Integrate the angular speed analytically. The thumb contributes no
  // more torque after exit, but its change to angular speed remains.
  function integral(scale,duration,t,bias=0) {
    if(duration<=0||t<=0)return 0;
    const k=duration/Math.PI, a=Math.min(t,duration);
    return scale*k*(a-k*Math.sin(a/k)+2*(t-a)+.25*bias*(a-.5*k*Math.sin(2*a/k)));
  }
  function angleAt(lift,t) {
    return lift.carried*t + (lift.arm*combine(lift,t,integral)
      -lift.radius*integral(lift.drag,lift.thumb,t))/lift.inertia;
  }

  // A visible finish takes about a diameter of travel in the side footage.
  // For a slow lob, do not extrapolate that to hundreds of ms of pressure.
  function finish(speed, radius) {
    return clamp(2*radius / Math.max(.1,speed), .022, .044);
  }

  // An estimated fraction of the last finger roll is relative to the
  // palm. The rest travels with the moving wrist. Smooth onset and a
  // nonzero slope at the lip keep the cover turning into free flight.
  function opening(speed, control, thumbAge, swing=0, noThumb=false) {
    const interval=finish(speed,reference.radius);
    const analogue=clamp((.93-control)/(.93-.45),0,1);
    const timed=thumbAge==null?0:clamp(thumbAge/interval,0,1);
    const phase=Math.max(analogue,timed,swing);
    const fingers=clamp((analogue-.42)/.58,0,1);
    const thumb=noThumb?1:clamp(Math.max(phase*2.25,thumbAge==null?0:thumbAge/.013),0,1);
    const pose=2*thumb+Math.max(fingers,.8*swing,.55*timed);
    // With the side button still firmly down, the fingers stay loaded.
    // Only a partial arc is available until they start to extend.
    const roll=clamp((Math.max(analogue,.72*timed,swing)-.17)/.83,0,1);
    return {pose, angle: .26*clamp(speed/6,0,1)*roll*roll};
  }

  // Continue through the fingers with a secure controller grip. This
  // fraction comes from the swing and never uses the squeeze as a cue.
  function thumbOpening(finish,t){
    const phase=clamp((t-finish.start)/finish.duration,0,1);
    const thumb=clamp((t-finish.start)/.013,0,1);
    const fingers=clamp((phase-.33)/.67,0,1);
    return {pose:2*thumb+fingers,angle:.26*clamp(finish.speed/6,0,1)*phase*phase};
  }

  // The centre moves on an arc around the chord through both finger holes.
  // Transform in grip space, before the hand's orientation is applied.
  function pivot(hand, angle) {
    const side=hand==="left"?-1:1;
    const d=B.DRILLING, a=Math.hypot(d.fingers,d.between);
    const x=side*reference.radius*Math.cos(a);
    const y=-reference.radius*d.fingers*Math.sin(a)/a;
    const t=angle*side, c=Math.cos(t),s=Math.sin(t);
    return {q:[0,0,Math.sin(t/2),Math.cos(t/2)],delta:[x*(1-c)+s*y,y*(1-c)-s*x,0]};
  }

  // Articulate the palm behind the knuckles as the thumb comes free.
  // Right-hand grip coordinates. Left gloves mirror the deformed result.
  // The two inserted distal phalanges are excluded in the skinning step.
  function wristFrame(pose) {
    const amount=[0,0,.30,1,0][pose];
    const turn=-.58*amount, cant=.30*amount;
    const q=B.multiply([Math.sin(.5*cant),0,0,Math.cos(.5*cant)],
      [0,0,Math.sin(.5*turn),Math.cos(.5*turn)]);
    const joint=[-.003,-.027,0], moved=B.rotate(q,joint);
    return {q,delta:joint.map((x,i)=>x-moved[i])};
  }

  function gapLimit(interval){return Math.min(10,Math.floor(490*interval));}

  function estimate({speed, snap, turn, radius, ball, mass, localAxis, twoHanded, noThumb, lead, autoLead, contact}) {
    const I = ball ? (localAxis ? inertia(ball,localAxis) : gripInertia(ball))
      : referenceI * (mass || reference.mass)/reference.mass;
    const scale = effortScale(I);
    const typical = finish(speed, radius);
    const observed = Number.isFinite(lead);
    // The two buttons sample different digits at only 72–120 Hz. Let the
    // observed order matter without a one-frame jump in release strength.
    const automatic = Number.isFinite(autoLead) && !observed;
    const clear = observed ? .3*typical + .7*clamp(lead,0,DURATION) :
      automatic ? clamp(autoLead,0,DURATION) : typical;
    // The usual two-handed approach uses no thumb. A bowler who
    // intentionally uses the staged button can keep the thumb in.
    noThumb = noThumb ?? !!twoHanded;
    const thumb = noThumb ? 0 : DURATION-clear;
    // Effective finger spring demand. A firm swing carries rotation from the
    // arm. Uncupping and turning add load. The second hand permits more cup.
    // These gains map a light tracked handle to effort, not measured pad forces.
    const drive = (twoHanded ? 28 : 19)*speed + (twoHanded ? 13 : 10.8)*snap + 4.4*Math.abs(turn);
    const lift = {
      inertia:I, radius, duration:DURATION, arm:radius-.0075, thumb,
      carried:speed/.86/scale, pull:drive*scale, drag:.35*drive*scale,
      thumbLead:observed && !noThumb ? lead : null, twoHanded:!!twoHanded, noThumb:!!noThumb
    };
    if(automatic&&!noThumb)lift.autoLead=clear;
    if(contact){
      const duration=lift.noThumb?typical:clear;
      // The thumb always clears first in this family of releases. Restrict
      // the slider when the entire thumb-clear interval is short.
      const max=gapLimit(duration);
      const gap=clamp(contact.gap??0,-max,max)/1000;
      const share=clamp(contact.share??50,20,80)/100;
      if(gap!==0||share!==.5){
        lift.pads={share,gap,middle:DURATION-Math.max(gap,0),ring:DURATION+Math.min(gap,0)};
      }
      const bias=pulseBias(contact.peak);
      if(bias)lift.bias=bias;
      if(contact.drag!=null)lift.drag=clamp(contact.drag,0,70)/100*drive*scale;
    }
    // Bound the applied loads, not just the displayed result. The integrated
    // curve and the outgoing angular velocity must agree at separation.
    const raw = rateAt(lift,DURATION);
    const k = 1/Math.pow(1+(raw/MAX_RATE)**4,.25);
    lift.pull *= k; lift.drag *= k; lift.carried *= k;
    lift.rate = rateAt(lift,DURATION);
    return lift;
  }

  // The open shape tucks the thumb towards the palm. During withdrawal
  // keep enough radial clearance to move it outside a solid sphere.
  // Guide timing follows travel distance, independently of the thumb.
  // The Lab has a known exit. For live motion estimate the low point
  // from the descending tangent of a roughly arm-length arc.
  function guideLead(speed,radius){
    return clamp(1.65*finish(speed,radius),.037,.067);
  }
  function guidePeel(forward,vertical,radius){
    if(forward<=1.5)return 0;
    const weight=clamp((forward-1.5)/1.5,0,1);
    const untilLow=-.65*vertical/(forward*forward);
    return clamp(guideLead(forward,radius)-untilLow,0,.086)*weight*weight*(3-2*weight);
  }
  function guideShape(age){
    function ease(duration){
      const x=clamp(age/duration,0,1);
      return x*x*(3-2*x);
    }
    return {cup:1-ease(.058),clear:ease(.086)};
  }
  const holdDistance=reference.radius+.012;
  function guideDistance(cup){
    return holdDistance+.019*(1-cup);
  }

  return { holdDistance, guideDistance, guideLead, guidePeel, guideShape, pads, pulseBias, gapLimit, wristFrame, gripInertia, inertia, effortScale, load, impulse, rateAt, angleAt, estimate, finish, opening, thumbOpening, pivot };
})();
if (typeof module !== "undefined" && module.exports) module.exports = FingerLift;

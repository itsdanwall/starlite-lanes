/*
 * Last 50 ms of angular motion. Sum the three tangential impulses at
 * their moving holes in the ball frame. Advance world angular momentum
 * and orientation together with the full principal inertia tensor.
 * Swing fitting already supplies terminal translation in the game.
 */
const PadMotion=(()=>{
  "use strict";
  const node=typeof module!=="undefined"&&module.exports;
  const B=node?require("./balls.js"):Balls;
  const L=node?require("./lift.js"):FingerLift;
  const add=(a,b)=>a.map((x,i)=>x+b[i]);
  const scale=(a,k)=>a.map(x=>x*k);
  const unit=a=>scale(a,1/Math.hypot(...a));
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const inv=([x,y,z,w])=>[-x,-y,-z,w];
  const rot=(axis,angle)=>[...scale(axis,Math.sin(angle/2)),Math.cos(angle/2)];
  const times=B.multiply;
  const derivative=(q,w)=>scale(times([...w,0],q),.5);

  // Find the contact normals in the drilled ball, even when a controller
  // predicts a roll axis oblique to the line through the two finger holes.
  // A force at a hole cannot produce a moment along that hole's radius.
  function contacts(ball,hand,spin,lift){
    const D=B.DRILLING,g=ball.grip,spread=Math.hypot(D.fingers,D.between);
    const e=D.between*Math.sin(spread)/spread, c=Math.sqrt(1-e*e);
    const bridge=unit(add(scale(g.palm,Math.cos(spread)),
      scale(g.fingers,D.fingers*Math.sin(spread)/spread)));
    const chord=cross(g.palm,g.fingers), side=hand==="left"?-1:1;
    // Model less freedom across the holes than up the finger pads.
    // Keep the axial component and half the sideways component. This
    // gain and the 30-degree falloff are assumptions, not sensor readings.
    const drive=unit(add(spin,scale(chord,dot(spin,chord))));
    function contact(n,r){
      const tangent=cross(drive,n);
      const length=Math.hypot(...tangent);
      // Ease out the load near a radial drive. Normalizing a nearly
      // zero cross product would make the force direction unstable.
      const f=scale(tangent,1/Math.max(.5,length));
      // The holes are measured from the geometric centre, whereas the
      // inertia tensor and the moment arm use the actual centre of mass.
      const arm=add(ball.centerOffset,scale(n,r));
      return {n,arm,f,amount:Math.min(1,2*length),moment:cross(arm,f)};
    }
    const middle=contact(add(scale(bridge,c),scale(chord,side*e)),lift.arm/c);
    const ring=contact(add(scale(bridge,c),scale(chord,-side*e)),lift.arm/c);
    const thumb=contact(add(scale(g.palm,Math.cos(D.thumb)),scale(g.fingers,-Math.sin(D.thumb))),lift.radius);
    function torque(m,r,t){
      return add(add(scale(middle.moment,m),scale(ring.moment,r)),scale(thumb.moment,-t));
    }
    function force(m,r,t){
      return add(add(scale(middle.f,m),scale(ring.f,r)),scale(thumb.f,-t));
    }
    return {middle,ring,thumb,torque,force,bridge};
  }

  function solve(ball,hand,q0,axis,lift,steps=128,history=true){
    const spin=B.rotate(inv(q0),axis);
    const pads=contacts(ball,hand,spin,lift);
    const share=lift.pads?.share??.5;
    const middle=lift.pads?.middle??lift.duration;
    const ring=lift.pads?.ring??lift.duration;
    function impulse(t){
      const m=L.impulse(lift.pull*share,middle,t,lift.bias);
      const r=L.impulse(lift.pull*(1-share),ring,t,lift.bias);
      const thumb=L.impulse(lift.drag,lift.thumb,t);
      return pads.torque(m,r,thumb);
    }
    function rate(q,H){
      return B.rotate(q,B.rotate(inv(q),H).map((x,k)=>x/ball.inertia[k]));
    }
    function advance(q,w,h){
      const speed=Math.hypot(...w);
      if(speed<=1e-10)return q;
      return unit(times(rot(scale(w,1/speed),speed*h),q));
    }
    const dt=lift.duration/steps,frames=[];
    let q=q0,H=B.rotate(q0,spin.map((x,k)=>x*ball.inertia[k]*lift.carried));
    let w=scale(axis,lift.carried),last=[0,0,0],angle=0;
    for(let i=0;i<steps;i++){
      if(history)frames.push({q,w,dq:derivative(q,w)});
      const next=impulse((i+1)*dt);
      // Exact pulse area, evaluated in the changing body frame at the
      // midpoint. H is constant in world space whenever all loads are zero.
      const mid=advance(q,w,dt/2);
      const delta=B.rotate(mid,next.map((x,k)=>x-last[k]));
      const spinMid=rate(mid,add(H,scale(delta,.5)));
      q=advance(q,spinMid,dt);
      H=add(H,delta);
      w=rate(q,H);
      angle+=dt*Math.hypot(...spinMid);
      last=next;
    }
    if(history)frames.push({q,w,dq:derivative(q,w)});
    const lastPose={q,rate:Math.hypot(...w)};
    // Interpolating the pose and its derivative preserves the angular
    // velocity on both sides of the last millisecond and on free flight.
    function at(t){
      if(t<=0)return {q:times(rot(axis,t*lift.carried),q0),rate:lift.carried};
      if(t>=lift.duration)return lastPose;
      const i=Math.min(steps-1,Math.floor(t/dt)),a=frames[i],b=frames[i+1];
      const f=t/dt-i,h=f*f*(3-2*f);
      const q=unit(a.q.map((x,j)=>x+(b.q[j]-x)*h+
        dt*f*(1-f)*((1-f)*a.dq[j]-f*b.dq[j])));
      const w=a.w.map((x,j)=>x+f*(b.w[j]-x));
      return {q,rate:Math.hypot(...w)};
    }
    function loads(m,r,t){
      const moment=pads.torque(m,r,t);
      const signed=dot(moment,spin);
      return {middle:m*pads.middle.amount,ring:r*pads.ring.amount,drag:t*pads.thumb.amount,
        torque:signed,transverse:dot(moment,pads.bridge)};
    }
    function force(t){
      const [m,r]=L.pads(lift,t);
      const f=pads.force(m,r,L.load(lift.drag,lift.thumb,t));
      return B.rotate(at(t).q,f);
    }
    return {at,q,w,loads,force,bridge:pads.bridge,angle};
  }

  // Inverse boundary problem for preset swings. The measured quantity in
  // live play is the exit velocity. Reconstruct the earlier centre of mass
  // from that velocity, the three moving pad forces and a separate support
  // through the mass centre. The latter creates no second spin impulse.
  // Times here are relative to the LAST finger, unlike solve's elapsed time.
  function approach(ball,r,motion,steps=128,incoming=null){
    const g=9.80665,lift=r.lift,L=lift.duration;
    const speed=Math.hypot(r.vx,r.vz);
    const direction=[r.vx/speed,0,r.vz/speed];
    // Only part of the centre speed is due to the curved swing. The
    // bowler is also moving. 0.55 is an effective fit to one side view.
    const curved=.55*speed,rate=curved/.86,radial=curved*rate;
    function support(t){
      // Ease off the non-twisting support as the two pads load up.
      // It reaches zero by peak finger effort in the balanced case.
      const u=Math.min(1,Math.max(0,-2*t/L-1));
      const weight=ball.mass*u*u*(3-2*u),theta=(t+L)*rate;
      const f=scale(direction,-radial*Math.sin(theta)*weight);
      f[1]=(g+radial*Math.cos(theta))*weight;
      return f;
    }
    function force(t){
      return add(support(t),motion.force(t+L));
    }
    function accel(t){
      const a=scale(force(t),1/ball.mass);
      a[1]-=g;
      return a;
    }
    const shift=B.rotate(r.q,ball.centerOffset);
    const correction=cross(motion.w,shift);
    const p=[r.x,r.y,r.z].map((x,i)=>x-shift[i]);
    const v=[r.vx,r.vy,r.vz].map((x,i)=>x-correction[i]);
    // Include every pulse boundary, even a 1.8 ms thumb pulse, so that a
    // force can never smear into a gap between the finger exits. Before
    // lift, only the much slower shoulder term remains.
    const cuts=[0,-Math.abs(lift.pads?.gap||0),lift.thumb-L,-L/2,-L,-2*L].sort((a,b)=>b-a);
    const times=[0],frames=[{t:0,p,v,a:[0,-g,0]}];
    for(const t of cuts){
      const start=times.at(-1);
      if(start-t<1e-12)continue;
      const count=Math.ceil((start-t)/L*steps*(start<=-L?.125:1));
      const n=t===-L?Math.max(Math.ceil(steps/8),count):count;
      for(let j=1;j<n;j++)times.push(start-(start-t)*j/n);
      times.push(t);
    }
    // From a known release we step backwards. Simpson's rule on both
    // a and (s−t)*a includes the moment of each force within the step.
    // Cache complete intervals only, so seeking never changes the result.
    function step(end,t){
      const dt=end.t-t,a=accel(t),mid=accel(t+dt*.5);
      const p=end.p.map((x,j)=>x-dt*end.v[j]+dt*dt*(end.a[j]+2*mid[j])/6);
      const v=end.v.map((x,j)=>x-dt*(end.a[j]+4*mid[j]+a[j])/6);
      return {t,p,v,a};
    }
    // With an incoming swing, start from the same mass centre and
    // momentum as the reference at the start of lift. Use the same
    // quadrature in the forward direction, including the first moments
    // of each impulse. The reference supplies only the preceding arc.
    if(incoming){
      times.splice(times.indexOf(-L)+1);
      times.reverse();
      frames[0]=incoming.state(-L);
    }
    function state(t){
      if(incoming&&t<=-L)return incoming.state(t);
      const i=times.findLastIndex(x=>incoming?x<=t:x>=t);
      while(frames.length<=i)frames.push(step(frames.at(-1),times[frames.length]));
      const end=frames[i];
      return end.t===t?end:step(end,t);
    }
    function centre(t,q){
      return add(state(t).p,B.rotate(q,ball.centerOffset));
    }
    function exit(){
      const last=state(0);
      const [x,y,z]=add(last.p,shift);
      const [vx,vy,vz]=add(last.v,correction);
      return {x,y,z,vx,vy,vz};
    }
    function clearance(){
      // The input can be as low as 3 cm. Look along every integrated
      // interval, including the shift of the shell on a weighted core.
      state(incoming?0:-L);
      let low=Infinity;
      for(const f of frames){
        const shift=B.rotate(motion.at(f.t+L).q,ball.centerOffset);
        low=Math.min(low,f.p[1]+shift[1]-ball.radius);
      }
      return low;
    }
    return {centre,force,support,state,exit,clearance};
  }

  // A tracked hand specifies the pose at the END of lift. Solve in a
  // provisional frame, then rotate the entire motion so the last pose is
  // exactly the held cover. Keep only two small vectors for later review.
  function tracked(out,ball,hand,axis){
    const lift=out.lift;
    const path=solve(ball,hand,out.q,axis,lift,128,false);
    const align=times(out.q,inv(path.q));
    lift.startPose=unit(times(align,out.q));
    lift.startAxis=unit(B.rotate(align,axis));
    const w=B.rotate(align,path.w);
    lift.axialRate=lift.rate;
    lift.rate=Math.hypot(...w);
    [out.wx,out.wy,out.wz]=w;
  }

  // Morph the earlier pad along its own skin weights. Pulling both fingers
  // out independently only affects the distal chains, never the wrist.
  function opening(pads,interval,t,pose,pivot){
    const gap=pads?.gap||0;
    if(pose>=3||t<=-.68*interval)return [0,0];
    function pad(middle,lead){
      // The earlier the exit, the less the cover has pivoted. These
      // linear fits to the two skinned envelopes put both tips on
      // their own lip at separation, including slower, shorter pivots.
      const remaining=.26-pivot*(1-lead/interval)**2;
      const clear=middle?.858-.215*remaining:.852-.258*remaining;
      const base=.86*Math.min(1,1+t/(.68*interval));
      const end=lead>0?.86+.14*Math.min(1,lead/.007):clear;
      if(t>=0)return (end-.86)*(3-pose)/.14;
      const amount=t<=-lead?clear*(t+.68*interval)/(.68*interval-lead):
        clear+(end-clear)*(t+lead)/lead;
      return amount-base;
    }
    return [pad(true,Math.max(gap,0)),pad(false,Math.max(-gap,0))];
  }
  return {solve,opening,tracked,contacts,approach};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=PadMotion;

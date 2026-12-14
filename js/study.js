/*
 * A repeatable, inspectable delivery. The same drilling, trigger model,
 * inertia, torque pulse and 720 Hz rigid body as live play. Preset swings
 * integrate support and pad forces back from the launch. The hand follows
 * the holes by inverse kinematics. Tracked swings retain the actual path.
 * Times are in seconds, measured from the final finger exit.
 */
const ReleaseStudy = (function(){
  "use strict";
  const node=typeof module!=="undefined"&&module.exports;
  const B=node?require("./balls.js"):Balls;
  const R=node?require("./release.js"):Release;
  const L=node?require("./lift.js"):FingerLift;
  const Pads=node?require("./pad-motion.js"):PadMotion;
  const Sim=node?require("./sim.js"):BowlingSim;
  const Spec=node?require("./lanespec.js"):LaneSpec;
  const Replay=node?require("./replay.js"):BowlingReplay;
  const range=[-.100,.200];
  const presets={
    smooth:{cup:16,board:19,aim:1.7,name:"Smooth hook",speed:16.5,handAngle:41,snap:5,turn:2,lead:29,grip:"thumb"},
    spare:{cup:26,board:20,aim:.2,name:"Straight spare",speed:16,handAngle:1,snap:0,turn:0,lead:24,grip:"thumb"},
    power:{cup:32,board:26,aim:2.5,name:"Power hook",speed:18.5,handAngle:55,snap:14,turn:5,lead:36,grip:"thumb"},
    two:{cup:47,board:31,aim:3.9,name:"Two hands",speed:17.5,handAngle:62,snap:14,turn:4,lead:29,grip:"two"},
    fingers:{cup:33,board:25,aim:3,name:"No thumb",speed:15.5,handAngle:42,snap:8,turn:3,lead:0,grip:"fingers"},
    side:{cup:4,board:24,aim:2.05,name:"High side roll",speed:18,handAngle:74,snap:7,turn:2,lead:28,grip:"thumb"},
    backup:{cup:25,board:18,aim:-1.5,name:"Backup ball",speed:15,handAngle:-50,snap:4,turn:-2,lead:26,grip:"thumb"}
  };
  const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
  const mix=(a,b,t)=>a.map((d,i)=>d+t*(b[i]-d));
  const add=(a,b)=>a.map((d,i)=>d+b[i]);
  const sub=(a,b)=>a.map((d,i)=>d-b[i]);
  const scale=(a,t)=>a.map(d=>d*t);
  const inverse=q=>[-q[0],-q[1],-q[2],q[3]];
  const rotation=(axis,a)=>[...scale(axis,Math.sin(.5*a)),Math.cos(.5*a)];
  const X=[1,0,0],Y=[0,1,0],Z=[0,0,1];
  const rad=Math.PI/180;
  const smooth=t=>clamp(t)**2*(3-2*clamp(t));

  // Keep the original pose and pad channels for recorded comparisons.
  // The desktop lab now places each joint with HandMotion instead.
  // Position of the last thumb vertex at the mouth of the drilled cover,
  // measured between the seated glove (0) and the rim pose (1). Both
  // hands use the same mesh. Pose 2 has the thumb fully extended.
  const thumbRim=.893884;
  function thumbPose(t,interval){
    const draw=.014,extend=Math.min(.011,interval*.46);
    if(t<=-draw)return 0;
    if(t>=extend)return 2;
    // Join two cubic Hermite arcs with one nonzero velocity at the rim.
    // The harmonic mean of the two secant slopes keeps both monotone.
    const speed=2/(draw/thumbRim+extend/(2-thumbRim));
    if(t<0){
      const u=1+t/draw;
      return thumbRim*smooth(u)-speed*draw*u*u*(1-u);
    }
    const u=t/extend;
    return thumbRim+(2-thumbRim)*smooth(u)+speed*extend*u*(1-u)*(1-u);
  }
  const side=h=>h==="left"?-1:1;
  const rotRate=60/(Math.PI*2);
  function delivery(opt,ball){
    const hand=opt.hand,sign=side(hand);
    const speed=opt.speed*.44704;
    const yaw=opt.handAngle*rad*sign;
    // Board numbers start on the bowling-hand side. Rotate the complete
    // delivery around vertical to keep body-relative tilt and rotation.
    const aim=sign*opt.aim*rad;
    const local=R.rollAxis(-Math.cos(yaw),Math.sin(yaw),0,-1,opt.turn,hand);
    const axis=B.rotate(rotation(Y,-aim),local);
    const angle=L.opening(speed,R.LET_GO,null).angle;
    // Align the chord of the two fingertip holes with the exit axis.
    const heading=Math.atan2(axis[2],-axis[0]);
    const q=B.multiply(rotation(Y,heading-sign*Math.PI/2),
      B.multiply(rotation(X,-Math.asin(axis[1])*sign),rotation(Z,sign*.084)));
    const opts={hand,angle,ball,radius:ball.radius,mass:ball.mass,
      inHand:B.gripFrame(ball.grip,hand),twoHanded:opt.grip==="two",
      noThumb:opt.grip==="fingers"||opt.grip==="two"&&!opt.useThumb,thumbLead:opt.lead/1000,
      prescribedStart:true,contact:{gap:opt.gap,share:opt.share,drag:opt.drag,peak:opt.peak}};
    const initial={x:sign*Spec.boardToX(opt.board),y:ball.radius+opt.loft/100,z:-.112,
      vx:speed*Math.sin(aim),vy:opt.rise,vz:-speed*Math.cos(aim),handPose:q,angle};
    const r=R.finishRelease(initial,opts,q,axis,speed,opt.snap,opt.turn);
    // Set the initial elevation of the bridge, the midpoint between the
    // finger holes, at the start of lift. This is measured in the circle
    // normal to the spin axis. A high rev delivery starts farther under
    // the ball to avoid rolling all the way over the top at separation.
    const drilling=B.DRILLING,d=Math.hypot(drilling.fingers,drilling.between);
    const bridge=Math.atan2(drilling.fingers*Math.sin(d)/d,Math.cos(d));
    const excursion=L.angleAt(r.lift,r.lift.duration);
    r.padExit=clamp(excursion-opt.cup*rad,-.32,55*rad);
    r.padStart=r.padExit-excursion;
    // Turning the complete grip around the spin axis leaves the projected
    // inertia and effort unchanged. Only the initial phase of the cover
    // and palm changes. Tracked poses keep their original orientation.
    const offset=rotation(axis,r.padExit+bridge-.084-angle);
    r.q=B.multiply(offset,r.q);
    r.handPose=B.multiply(offset,r.handPose);
    return r;
  }

  // Cache a separate solver's substeps once. Seeking the film cannot
  // deliver a shot, disturb the oil, alter the next rack or write a save.
  function flight(r,ball,opt,setup){
    const sim=Sim.create({seed:1956,transition:0,pattern:opt.pattern,setup});
    if(!setup&&opt.rack){
      // Hide missing pins after spotting. Keep the remaining pin masses
      // and placement unchanged when comparing two spare leaves.
      sim.pins.forEach((p,i)=>{p.enabled=opt.rack.includes(i+1);});
    }
    const count=sim.standing().filter(Boolean).length;
    sim.setBall(ball);sim.launch(r);
    const frames=[],events=[];
    let touch,clip,film,tick=0;
    function capture(){
      const t=tick*Sim.DT,body=sim.ball;
      if(body){
        const p=sim.ballCenter([0,0,0]),q=[body.qx,body.qy,body.qz,body.qw];
        const rate=Math.hypot(body.wx,body.wy,body.wz);
        const v=sim.ballCenterVelocity([0,0,0]);
        const speed=Math.hypot(v[0],v[2]);
        const slip=Math.hypot(v[0]+body.wz*ball.radius,v[2]-body.wx*ball.radius);
        frames.push({p,q,rate,speed,slip});
        if(touch===undefined&&p[1]<=ball.radius+.0001&&p[2]<=0&&Math.abs(p[0])<=Spec.HALF_WIDTH)touch=t;
      }
      for(const e of sim.drainEvents()){
        const pit=e.kind==="pit"&&body&&Math.hypot(e.x-body.px,e.y-body.py,e.z-body.pz)<ball.radius+.04;
        events.push({t,kind:pit?"ballpit":e.kind,speed:e.speed,p:[e.x,e.y,e.z]});
      }
      clip?.capture(sim);
    }
    function step(){
      sim.step(Sim.DT);tick++;capture();
    }
    capture();
    for(let i=0;i<=Math.ceil(range[1]/Sim.DT);i++)step();
    function at(t){
      const n=clamp(t/Sim.DT,0,frames.length-1),i=Math.floor(n),u=n-i,a=frames[i],b=frames[i+1]||a;
      let q=mix(a.q,b.q,u),p=mix(a.p,b.p,u);
      if(i===0&&u>0){
        // The first secant includes a whole semi-implicit gravity step.
        // Keep every solver knot and ease in from the actual release
        // derivative to the usual interpolation at the next knot.
        const tangent=(x,y,v)=>scale(sub(scale(v,Sim.DT),sub(y,x)),u*(1-u)**2);
        p=add(p,tangent(a.p,b.p,[r.vx,r.vy,r.vz]));
        const dq=scale(B.multiply([r.wx,r.wy,r.wz,0],a.q),.5);
        q=add(q,tangent(a.q,b.q,dq));
      }
      return {p,q:scale(q,1/Math.hypot(...q)),rate:a.rate+(b.rate-a.rate)*u,
        speed:a.speed+(b.speed-a.speed)*u,slip:a.slip+(b.slip-a.slip)*u};
    }
    // Keep dragging the sliders cheap. The large pin replay and the
    // remainder of the 720 Hz solve are only needed for a full delivery.
    function roll(){
      if(film)return film;
      clip=Replay.create(Sim.DT);
      const offset=tick*Sim.DT;
      clip.capture(sim);
      while(sim.phase!=="settled")step();
      film={at,events,count,clip,shot:sim.shot,standing:sim.standing(),landing:touch,
        pattern:sim.lane.pattern.name,impact:offset+(clip.impactTime??clip.deckTime),
        deck:offset+clip.startTime,end:tick*Sim.DT};
      return film;
    }
    return {at,touch,roll};
  }

  // Shape-preserving cubic interpolation through the displayed centres.
  // The last tangent is the launch velocity used by the lane simulation.
  // All times and locations are from this throw, including any walk-up.
  function samplePath(path,r,radius){
    const velocity=path.map((b,i)=>{
      const left=path[i-1],right=path[i+1];
      if(!right)return [r.vx,r.vy,r.vz];
      const h=right.t-b.t,k=left?b.t-left.t:0;
      return b.p.map((x,j)=>{
        const next=(right.p[j]-x)/h;
        if(!left)return next;
        const prev=(x-left.p[j])/k;
        return prev*next<=0?0:3*(h+k)/((2*h+k)/prev+(h+2*k)/next);
      });
    });
    return t=>{
      const i=Math.max(0,path.findLastIndex(v=>v.t<=t));
      const a=path[i],b=path[i+1];
      if(!b)return a.p.slice();
      const dt=b.t-a.t,u=clamp((t-a.t)/dt);
      const p=mix(a.p,b.p,smooth(u));
      for(let j=0;j<3;j++)p[j]+=dt*u*(1-u)*((1-u)*velocity[i][j]-u*velocity[i+1][j]);
      p[1]=Math.max(radius,p[1]);
      return p;
    };
  }

  function initial(r){
    const lift=r.lift;
    lift.startAxis=scale([r.wx,r.wy,r.wz],1/lift.rate);
    lift.startPose=B.multiply(rotation(lift.startAxis,-L.angleAt(lift,lift.duration)),r.q);
  }

  function finish(r,motion){
    const lift=r.lift;
    r.handPose=B.multiply(B.multiply(motion.q,inverse(r.q)),r.handPose);
    r.q=motion.q;
    [r.wx,r.wy,r.wz]=motion.w;
    lift.axialRate=lift.rate;
    lift.rate=Math.hypot(...motion.w);
    const ct=Math.hypot(r.wx,r.wz)/lift.rate;
    const height=B.rotate(r.q,motion.bridge)[1];
    r.padExit=Math.asin(clamp(height/ct,-1,1));
  }

  // Compare a pad change against a balanced delivery at the same swing.
  // The effort limit and initial pose belong to that delivery. Changing
  // an exit or a force distribution cannot change the earlier momentum.
  function compare(opt,ball,r){
    const style=Object.values(presets).find(p=>p.name===opt.name);
    const lead=opt.referenceLead??style?.lead??presets.smooth.lead;
    const base=delivery({...opt,lead,
      gap:0,share:50,drag:35,peak:-25},ball);
    initial(base);
    const ref=base.lift;
    const motion=Pads.solve(ball,opt.hand,ref.startPose,ref.startAxis,ref);
    finish(base,motion);
    const lift=r.lift;
    lift.startPose=ref.startPose;
    lift.startAxis=ref.startAxis;
    lift.carried=ref.carried;
    lift.drag=ref.pull*clamp(opt.drag??35,0,70)/100;
    lift.pull=ref.pull;
    lift.rate=L.rateAt(lift,lift.duration);
    r.padStart=base.padStart;
    const approach=Pads.approach(ball,base,motion);
    let run;
    function position(t){
      if(t<0)return approach.centre(t,motion.at(t+ref.duration).q);
      run??=flight(base,ball,opt);
      return run.at(t).p;
    }
    return {release:base,approach,position,midPose:motion.at(ref.duration/2).q,lead,raised:0};
  }

  function create(settings={},tracked=null){
    const opt={...presets.smooth,hand:"right",weight:15,loft:7,rise:-.23,...settings};
    const hand=tracked?.hand||opt.hand,s=side(hand);
    const ball=tracked?.ball||B.build({...B.DEFAULT,...opt.ball,weight:opt.weight});
    const r=tracked?.release||delivery(opt,ball);
    const lift=r.lift,held=B.gripFrame(ball.grip,hand);
    const reference=!tracked&&opt.sameSwing?compare(opt,ball,r):null;
    const full=L.angleAt(lift,lift.duration);
    if(!tracked&&!reference)initial(r);
    let motion=null,approach=null;
    if(lift.startPose)motion=Pads.solve(ball,hand,lift.startPose,lift.startAxis,lift);
    if(!tracked){
      finish(r,motion);
      approach=Pads.approach(ball,r,motion,128,reference?.approach);
      if(reference){
        Object.assign(r,approach.exit());
        // The in-hand model ends before collision with the wood. If a
        // requested swing would hit early, raise BOTH paths together by
        // whole steps of the height control. Report the changed height.
        // Never clip a trajectory or replace its launch velocity.
        const low=approach.clearance();
        if(low<.0001){
          const raised=Math.ceil((.0002-low)*100);
          const fixed=create({...opt,loft:opt.loft+raised});
          fixed.reference.raised+=raised;
          return fixed;
        }
      }
    }
    const run=flight(r,ball,opt,tracked?.setup);
    const pivot=r.angle??.26;
    const exit=[r.x,r.y,r.z],speed=Math.hypot(r.vx,r.vz);
    const axis=scale([r.wx,r.wy,r.wz],1/lift.rate);
    const horizontal=[r.vx/speed,0,r.vz/speed];
    const arcRadius=.86,omega=speed/arcRadius;
    const lead=lift.duration-lift.thumb;
    const thumb=lift.noThumb?null:-lead;
    const incomingSpeed=reference?opt.speed*.44704:speed;
    const interval=lift.noThumb?L.finish(incomingSpeed,ball.radius):lead;
    const traced=tracked?.path?samplePath(tracked.path,r,ball.radius):null;
    function centre(t,q){
      if(t<0){
        if(traced)return traced(t);
        if(approach)return approach.centre(t,q||motion.at(t+lift.duration).q);
      }
      // The empty hand swings on after exit. A tracked throw without
      // enough samples for a trace also uses this fallback arc.
      const a=t*omega,along=arcRadius*Math.sin(a)-r.vy*(1-Math.cos(a))/omega;
      const up=arcRadius*(1-Math.cos(a))+r.vy*Math.sin(a)/omega;
      const c=add(exit,add(scale(horizontal,along),[0,up,0]));
      c[1]=Math.max(c[1],ball.radius);
      return c;
    }
    function heldPose(t){
      const u=clamp(1+t/interval);
      const elapsed=t+lift.duration;
      const state=motion?.at(elapsed);
      const q=state?.q||B.multiply(rotation(axis,L.angleAt(lift,elapsed)-full),r.q);
      const p=centre(t,q);
      // Bound the roll relative to the palm to the same arc as the live
      // grip. The rest of the angular displacement comes from the wrist.
      const fingerAngle=pivot*u*u;
      const handQ=B.multiply(q,inverse(R.attitude([0,0,0,1],hand,held,fingerAngle)));
      const handP=sub(p,R.ballCenter([0,0,0],handQ,hand,[],fingerAngle));
      // Both finger pads stay engaged through thumb clearance.
      const th=lift.noThumb?2:thumbPose(t+lead,interval);
      const pose=th+.86*clamp((u-.32)/.68);
      return {p,q,rate:state?.rate??L.rateAt(lift,elapsed),handP,handQ,pose,fingerAngle};
    }
    const last=heldPose(0),offset=sub(last.handP,last.p);
    const prev=heldPose(-1e-6);
    const separationVelocity=scale(sub(offset,sub(prev.handP,prev.p)),1e6);
    const wristRate=lift.rate-2*pivot/interval;
    const w=motion?sub(motion.w,scale(B.rotate(last.handQ,Z),s*2*pivot/interval)):null;
    const wristAxis=w&&Math.hypot(...w)>1e-8?scale(w,1/Math.hypot(...w)):axis;
    // The other hand cups the front quadrant. It clears before finger exit
    // and decelerates on its own arc. Neither path supplies a second impulse.
    const supportTime=lift.twoHanded?-clamp(1.65*L.finish(incomingSpeed,ball.radius),.037,.067):null;
    const guideAxis=[-s,0,0];
    function guidePose(t){
      const elapsed=Math.max(0,t-supportTime);
      const clear=smooth(elapsed/.086);
      const cup=1-smooth(elapsed/.058);
      const n=[-s*(.52+.37*clear),.31+.18*clear,-.83+.47*clear];
      const radial=scale(n,1/Math.hypot(...n));
      const turn=B.orientation({spinAxis:guideAxis},...radial);
      const q=B.multiply(turn,rotation(X,.15+.42*clear));
      const hand=guideAxis[0]<0?"left":"right";
      const along=t<=0?t:-.062*Math.expm1(-t/.062);
      const p=add(centre(along),scale(radial,L.guideDistance(cup)+.177*clear));
      // The support arm keeps opening away from the follow-through.
      // Leave room for a high side roll to cross the top of the ball.
      p[0]-=s*.083*smooth(elapsed/.126);
      if(t>0)p[1]+=.236*smooth(t/.17);
      return {p,q,pose:4,hand,cup};
    }
    function forces(time){
      const elapsed=time+lift.duration;
      const [middle,ring]=L.pads(lift,elapsed);
      const drag=L.load(lift.drag,lift.thumb,elapsed);
      return motion?motion.loads(middle,ring,drag):{middle,ring,drag,transverse:0,
        torque:(middle+ring)*lift.arm-drag*lift.radius};
    }
    function sample(time){
      const t=clamp(time,...range);
      const result=t<0?heldPose(t):run.at(t);
      if(t>=0){
        // At the lip the wrist and cover have different angular speeds.
        // Continue the hand's own tangent. Flexion subsides as the arm
        // swings up toward the target and slows independently of the ball.
        const decay=period=>-period*Math.expm1(-t/period);
        const duration=decay(.22);
        const arm=rotation([-horizontal[2],0,horizontal[0]],omega*(duration-decay(.016)));
        const follow=B.multiply(arm,rotation(wristAxis,(w?Math.hypot(...w):wristRate)*decay(.013)));
        result.handQ=B.multiply(follow,last.handQ);
        result.handP=add(centre(duration),add(offset,scale(separationVelocity,decay(.026))));
        // A quick thumb-to-finger sequence also has faster pad clearance.
        // Carry that slope through the first milliseconds of the opening.
        const openingRate=.86/(.68*interval);
        const fast=Math.max(0,openingRate/(2*1.14)-1/.065);
        const remaining=(1-clamp(t/.065))*(1-fast*decay(.007));
        result.pose=2.86+1.14*(1-remaining*remaining);
        result.fingerAngle=pivot;
      }
      if(lift.twoHanded)result.guide=guidePose(t);
      result.t=t;
      result.rpm=result.rate*rotRate;
      result.pads=Pads.opening(lift.pads,interval,t,result.pose,pivot);
      Object.assign(result,forces(t));
      result.pull=result.middle+result.ring;
      return result;
    }
    const line={
      board:Spec.xToBoard(s*r.x),angle:s*Math.atan2(r.vx,-r.vz)/rad,
      mph:speed/.44704,height:(r.y-ball.radius)*100
    };
    return {sample,forces,approach,reference,line,supportTime,hand,ball,release:r,lift,thumb,interval,landing:run.touch,roll:run.roll,
      pathPoints:tracked?.path?.length||0,
      speed,rpm:lift.rate*rotRate,axis,angle:motion?.angle??full,tracked:!!tracked};
  }
  return {create,presets,range};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=ReleaseStudy;

/*
 * Shared Release Lab and controller-driven arm kinematics. Millimetres in the unmirrored
 * grip frame. Each bone remains rigid. The skin, muscles and camera all
 * read the same sampled pose. No solver state or previous-frame history.
 */
const ArmAnatomy=(()=>{
  "use strict";
  const node=typeof module!=="undefined"&&module.exports;
  const B=node?require("./balls.js"):Balls;
  const Hand=node?require("./hand-motion.js"):HandMotion;
  const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const scale=(a,b)=>[a[0]*b,a[1]*b,a[2]*b];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const length=v=>Math.sqrt(dot(v,v)),unit=v=>scale(v,1/length(v));
  const mix=(a,b,f)=>add(scale(a,1-f),scale(b,f));
  const project=(v,n)=>sub(v,scale(n,dot(v,n)));
  const rad=Math.PI/180;
  // Shortest rotation from a to b, for two non-antipodal unit directions.
  function carry(v,a,b){
    const c=cross(a,b),p=cross(c,v);
    return add(add(v,p),scale(cross(c,p),1/(1+dot(a,b))));
  }
  function frame(origin,x,y,z=cross(x,y)){
    return {origin,x,y,z,at:(a,b,c)=>[
      origin[0]+x[0]*a+y[0]*b+z[0]*c,
      origin[1]+x[1]*a+y[1]*b+z[1]*c,
      origin[2]+x[2]*a+y[2]*b+z[2]*c
    ]};
  }
  // Ease into the end of each axis, then apply a combined limit.
  // These are animation limits fitted to this rig, not player measurements.
  function soften(a,limit){
    const edge=.68*limit;
    return Math.abs(a)<edge?a:Math.sign(a)*(edge+(limit-edge)*Math.tanh((Math.abs(a)-edge)/(limit-edge)));
  }
  function swingAxes(view,s,hand){
    const inv=s.handQ.map((v,i)=>i<3?-v:v);
    function local(x,y,z){
      const v=B.rotate(inv,[view.hand==="left"?-x:x,y,z]);
      if(view.hand==="left")v[0]*=-1;
      return v;
    }
    // Only the delivery is measured. Estimate a pendular swing from
    // speed and time, with independent flexion at the elbow. Attach the
    // wrist to the forearm at the lunate instead of stretching a sleeve.
    const t=s.t;
    const swing=.265+1.29*Math.tanh(view.speed*t/1.1);
    const back=local(.045,Math.cos(swing),Math.sin(swing));
    const {proximal,dorsal,flex,deviation}=wristAxes(hand,back);
    const elbowAxis=unit(project(local(1,.015,.045),proximal));
    const bend=(18+10*Math.tanh((t-.04)*11))*rad;
    const upper=add(scale(proximal,Math.cos(bend)),scale(cross(elbowAxis,proximal),-Math.sin(bend)));
    const pronation=Math.atan2(dot(cross(elbowAxis,dorsal),proximal),dot(elbowAxis,dorsal));
    return {proximal,dorsal,elbowAxis,upper,bend,pronation,flex,deviation};
  }
  function wristAxes({up,across,side},back){
    const f=soften(Math.atan2(dot(back,across),Math.max(.08,dot(back,up))),58*rad);
    const d=soften(Math.asin(Math.max(-1,Math.min(1,dot(back,side)))),24*rad);
    // A rounded envelope keeps an extreme bend about one axis from
    // coexisting with maximum bend about the other. The ordinary hook
    // is wholly inside the free part, even at the start of the swing.
    const extent=((f/(58*rad))**4+(d/(24*rad))**4)**.25;
    const fraction=extent<=.89?1:(.89+.11*Math.tanh((extent-.89)/.11))/extent;
    const flex=f*fraction,deviation=d*fraction;
    const line=add(scale(up,Math.cos(flex)),scale(across,Math.sin(flex)));
    const proximal=add(scale(line,Math.cos(deviation)),scale(side,Math.sin(deviation)));
    return {proximal,dorsal:carry(across,up,proximal),flex,deviation};
  }

  // The headset supplies a shoulder estimate and the controller anchors
  // the hand. Solve the arm toward that shoulder in the same grip frame
  // as the lens, without replaying its scripted pendulum over the player.
  function tracked(hand,fore,upperGoal,outward,landmarks,shoulder,hingeWrist,extension=0){
    const wrist=wristAxes(hand,fore);
    const {proximal,dorsal}=wrist;
    // Stabilise the hinge as the arm straightens. A little freedom to
    // rotate the upper arm lets the elbow follow a tucked or wide swing.
    const hinge=cross(upperGoal,fore);
    const pole=project(add(outward,scale(hinge,1.35)),proximal);
    const elbowAxis=length(pole)>.001?unit(pole):dorsal;
    const front=cross(elbowAxis,proximal);
    const bend=soften(Math.max(.035,Math.atan2(-dot(upperGoal,front),dot(upperGoal,proximal))),2.45);
    const upper=add(scale(proximal,Math.cos(bend)),scale(front,-Math.sin(bend)));
    const pronation=Math.atan2(dot(cross(elbowAxis,dorsal),proximal),dot(elbowAxis,dorsal));
    const state=arm(hand,landmarks,{...wrist,elbowAxis,upper,bend,pronation});
    // Wrist limits and the offset between the radial head and elbow
    // change where the hinge ends up. Aim the humerus from this actual
    // joint toward the shoulder without changing its length or roll.
    const from=unit(sub(state.shoulder,state.elbow)),goal=sub(shoulder,state.elbow);
    if(length(goal)>1){
      let to=unit(goal);
      const h=state.axes[26];
      if(extension>0){
        // Only the head and grip are tracked. Let the estimated shoulder
        // follow the actual forearm through extension. Blend directions
        // at the solved elbow so neither bone changes length.
        const line=unit(sub(state.elbow,hingeWrist));
        const aligned=Math.min(1,Math.max(0,(dot(line,to)-.55)/.3));
        to=unit(mix(to,line,.65*extension*aligned*aligned*(3-2*aligned)));
      }
      if(dot(from,to)>-.999){
        state.axes[26]=frame(state.elbow,carry(h.x,from,to),carry(h.y,from,to));
        state.shoulder=state.axes[26].at(...landmarks[2]);
        state.bend=Math.acos(Math.max(-1,Math.min(1,dot(proximal,to))));
      }
    }
    return state;
  }
  function arm(hand,landmarks,swing){
    const {q,up,across,side,thumbAxis}=hand;
    const axes=[];
    const {proximal,dorsal,elbowAxis,upper,bend,pronation,flex,deviation}=swing;
    // Split the bend between the radiocarpal and midcarpal joints.
    // The proximal row follows less of the side bend. Pivoting both
    // rows about the wrist origin alone jams the scaphoid against
    // the capitate. A short glide lets their curved faces roll past.
    // Distances in mm are fitted to this particular reduced skeleton.
    const deviationSin=dot(proximal,side);
    const central=unit(sub(unit(mix(up,proximal,.36)),scale(side,.105*deviationSin)));
    const delta=sub(central,up);
    const travel=.73+1.56*Math.hypot(.02,length(sub(proximal,up)))+2.8*deviationSin**2;
    const glide=scale(central,travel);
    const seat=add(q[0],glide);
    axes[0]=frame(add(seat,scale(delta,4)),carry(across,up,central),central);
    axes[4]=frame(q[0],across,up,side);
    const seatGap=1.14+4.7*Math.hypot(.035,deviationSin);
    const radial=frame(add(add(seat,delta),scale(proximal,seatGap)),dorsal,proximal);

    // The radius follows the hand about the line joining the radial
    // head and the distal ulna. The ulna stays aligned to the elbow.
    // Both frames have exactly the same points along the rotation axis.
    const [distal,elbowOffset,shoulderOffset,headOffset]=landmarks;
    const pivot=radial.at(...distal);
    axes[24]=frame(pivot,dorsal,proximal);
    axes[25]=frame(pivot,elbowAxis,proximal);
    const elbow=axes[25].at(...elbowOffset);
    axes[26]=frame(elbow,elbowAxis,upper);
    const shoulder=axes[26].at(...shoulderOffset);
    const radialHead=axes[24].at(...headOffset);

    // Each phalanx has an explicit dorsal surface and hinge axis. The
    // flexor and extensor insertions use these same coordinate frames.
    if(q.length>1)for(const k of [1,5,10,15,20]){
      const n=k===1?3:4;
      for(let j=k;j<k+n;j++){
        const shaft=sub(q[j+1],q[j]),direction=unit(shaft);
        const pole=j<4?scale(thumbAxis,-1):side;
        const dx=unit(cross(pole,direction));
        axes[j]=frame(q[j],shaft,dx,cross(direction,dx));
      }
    }
    return {hand,axes,elbow,shoulder,radialHead,radial,pronation,flex,deviation,bend};
  }

  function bind(buffer){
    const data=new DataView(buffer);
    if(data.getUint32(0)!==0x41414831)throw Error("Invalid AAH model");
    const count=data.getUint16(4,true),n=data.getUint16(6,true),faces=data.getUint32(8,true);
    const offset=60+n*4;
    if(n!==30||offset+count*8+faces*6!==buffer.byteLength)throw Error("Truncated AAH model");
    const landmarks=Array.from({length:4},(_,i)=>new Float32Array(buffer,12+12*i,3));
    const ranges=new Uint16Array(buffer,60,2*n);
    const packed=new Int16Array(buffer,offset,count*4);
    const index=new Uint16Array(buffer,offset+count*8,faces*3);
    const local=new Float32Array(count*3),position=new Float32Array(count*3);
    const shade=new Float32Array(count),joint=new Uint8Array(count);
    for(let i=0,b=0;b<n;b++){
      const k=ranges[b*2],plain=k===0||k===4||k>=24;
      for(;i<ranges[2*b+1];i++){
        local[3*i]=packed[4*i]/(plain?50:10000);
        local[3*i+1]=packed[4*i+1]/(plain?50:100);
        local[3*i+2]=packed[4*i+2]/(plain?50:100);
        shade[i]=packed[4*i+3]/255;
        joint[i]=k;
      }
    }
    function pose(view,s,hand=Hand.skeleton(view,s)){
      return apply(arm(hand,landmarks,swingAxes(view,s,hand)));
    }
    function apply(state){
      for(let i=0,b=0;b<n;b++){
        const {x,y,z,origin}=state.axes[ranges[2*b]];
        for(;i<ranges[2*b+1];i++){
          const j=3*i,u=local[j],v=local[j+1],w=local[j+2];
          position[j]=.001*(origin[0]+x[0]*u+y[0]*v+z[0]*w);
          position[j+1]=.001*(origin[1]+x[1]*u+y[1]*v+z[1]*w);
          position[j+2]=.001*(origin[2]+x[2]*u+y[2]*v+z[2]*w);
        }
      }
      return state;
    }
    return {pose,apply,position,index,shade,joint,ranges,landmarks};
  }
  return {bind,swingAxes,tracked,math:{add,sub,dot,cross,unit,scale,mix,length,frame,carry,project}};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=ArmAnatomy;

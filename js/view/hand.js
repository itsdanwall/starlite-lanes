// One welded, articulated glove. All poses have the same topology. The wrist
// and grip use WebXR metres, +X out of a right hand, -Y towards the fingers.
// Source and binding are in tools/rolling-models.py and tools/hand-rig.py.
import { cloth,cuffEnd,rest,steps,trackedArm } from "./arm.js";
import { binary } from "./assets.js";
const [skin,map]=await Promise.all([binary("glove.bin"),binary("hand-rig.bin")]);
let joints,leather,nearby;

// Approximate the light lost to the ball at the vertices, shared by
// both head-mounted views. No depth capture or shadow texture needed.
function gloveLight(T,material) {
  nearby=new T.Vector4();
  material.onBeforeCompile=shader=>{
    shader.uniforms.nearby={value:nearby};
    shader.vertexShader="uniform vec4 nearby; varying vec3 textile;\n"+
      shader.vertexShader.replace("#include <project_vertex>",`
        #include <project_vertex>
        vec3 p=cameraPosition+transpose(mat3(viewMatrix))*mvPosition.xyz;
        vec3 n=inverseTransformDirection(transformedNormal,viewMatrix);
        vec3 offset=nearby.xyz-p;
        float d=max(.001,length(offset));
        float solid=nearby.w/d;
        float shade=saturate(dot(offset,n)/d*.72+.28)*solid*solid;
        float gap=1.-smoothstep(.001,.021,d-nearby.w);
        float edge=1.-saturate(dot(normalize(transformedNormal),normalize(-mvPosition.xyz)));
        textile=vec3(shade,gap*step(.01,nearby.w),edge*edge*edge);
      `);
    shader.fragmentShader="varying vec3 textile;\n"+
      shader.fragmentShader.replace("#include <opaque_fragment>",`
        outgoingLight*=vec3(.97,.89,.81);
        outgoingLight+=vec3(.0065,.0055,.0047)+.019*textile.z;
        outgoingLight*=1.-.59*saturate(textile.x)-.26*textile.y;
        #include <opaque_fragment>
      `);
  };
}

function panels(T){
  const c=document.createElement("canvas");
  c.width=c.height=1024;
  const g=c.getContext("2d");
  const box=(x,y,w,h,color,r=0)=>{
    g.fillStyle=color;g.beginPath();g.roundRect(x,y,w,h,r);g.fill();
  };
  const stitch=(d,width,color,dash=[])=>{
    g.strokeStyle=color;g.lineWidth=width;g.setLineDash(dash);g.stroke(new Path2D(d));g.setLineDash([]);
  };
  box(0,0,1024,1024,"#242c36");
  const back="M54 23 L470 23 L456 398 Q386 400 365 424 Q242 511 130 411 Q81 375 54 23Z";
  g.fillStyle="#485467";g.fill(new Path2D(back));
  stitch(back,12,"#121924");stitch(back,4,"#5c697a");stitch(back,2,"#c3bfad",[7,5]);
  const trim="M90 297 Q169 380 236 338 T428 250";
  stitch(trim,24,"#131a22");stitch(trim,12,"#b97440");stitch(trim,3,"#e8a96d");
  stitch("M87 327 Q169 409 238 366 T444 274",3,"#98a0a3",[6,5]);
  for(let i=0;i<4;i++){
    const x=[131,211,299,383][i];
    const y=[518,532,505,453][i];
    box(x-34,y-75,68,300,"#141e28",28);
    box(x-31,y-71,62,293,"#384353",28);
    for(let j=0;j<4;j++){
      box(x-28,y+j*12,56,7,"#202832",4);
      box(x-26,y+j*12,52,2,"#636974",1);
    }
    for(let a=0;a<3;a++)for(let b=0;b<5;b++){
      box(x-18+a*15,y-49+b*13,7,8,"#798187",4);
      box(x-18+a*15,y-49+b*13,7,6,"#0c1116",4);
    }
    stitch("M"+(x-25)+" "+(y+50)+"v120",2,"#a7a49a",[6,4]);
  }
  // Debossed ventilation and stitched wrist band. Right half is wrapped.
  for(let j=0;j<7;j++)for(let i=0;i<10;i++){
    const x=151+i*20+(j%2)*10,y=167+j*17;
    box(x,y,8,9,"#858994",4);box(x,y,8,7,"#191e26",4);
  }
  box(512,0,512,1024,"#202631");
  for(let i=0;i<512;i+=4)box(512+i,0,1,1024,"#373b46");
  box(512,114,512,388,"#151b21");
  box(512,137,512,339,"#343943");
  for(const y of [158,451])stitch("M512 "+y+"h512",4,"#a4a295",[6,4]);
  box(512,238,512,128,"#975330");
  box(512,254,512,96,"#c1793d");
  box(715,163,106,270,"#151821",12);box(718,172,100,250,"#d6c5a7",13);
  box(721,181,94,233,"#21262e",13);
  cloth(g);
  g.translate(768,294);g.scale(.63,-2.08);
  g.fillStyle="#dfc9a0";
  g.textAlign="center";g.textBaseline="middle";g.font="bold italic 67px Georgia,serif";
  g.fillText("SL",0,0);
  const pixels=g.getImageData(0,0,1024,1024);
  let seed=1325;
  for(let i=0;i<pixels.data.length;i+=4) {
    seed=(seed*1664525+1013904223)>>>0;
    const delta=((seed>>>24)/255-.5)*21;
    for(let k=0;k<3;k++)pixels.data[i+k]+=delta;
  }
  g.putImageData(pixels,0,0);
  const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  return new T.MeshStandardMaterial({map,roughness:.78,vertexColors:true});
}

function fitGlove(T,attached=false) {
  const [n,m]=new Uint16Array(skin,0,2);
  const index=Array.from(new Uint16Array(skin,4,m*3));
  const read=i=>Array.from(new Int16Array(skin,4+6*m+6*n*i,n*3),x=>x*.00001);
  const open=read(4),uv=[],colors=[];
  for(let i=0;i<n;i++){
    const [x,y,z]=open.slice(i*3,i*3+3);
    uv.push(Math.max(.004,Math.min(.49,.25-z*3.96)),1-(.075-y)*4.5);
    const pad=.45+.55*Math.min(1,Math.max(0,.5+(x-Math.min(0,y+.06)*.25)*66));
    colors.push(pad,pad,pad);
  }
  function finish(g){
    g.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
    g.setAttribute("color",new T.Float32BufferAttribute(colors,3));
    return g;
  }
  joints??=HandMotion.bind(map);
  if(n!==joints.n)throw Error("Hand topology differs from the release rig");
  const g=new T.BufferGeometry();
  g.userData.relaxed=new Float32Array(open);
  g.userData.cupped=new Float32Array(read(5));
  if(attached){
    // The lab can show two hands. Each needs its own mutable skin.
    g.setIndex(index);
    g.setAttribute("position",new T.Float32BufferAttribute(open,3).setUsage(T.DynamicDrawUsage));
    g.computeVertexNormals();
    g.attributes.normal.setUsage(T.DynamicDrawUsage);
    g.userData.glove=true;
    return finish(g);
  }
  rest.forEach(([y,rx,rz],j)=>{
    for(let i=0;i<=steps;i++){
      const a=(i/steps-.5)*2*Math.PI;
      const x=.008+rx*Math.cos(a),z=.002-rz*Math.sin(a);
      const k=uv.length/2;
      if(j && i) index.push(k-steps-2,k-steps-1,k,k-steps-2,k,k-1);
      const clothY=y<=cuffEnd?(y-.035)/.122:.463+(y-cuffEnd)*.761;
      uv.push(.501+i/steps*.498,1-clothY);
      const light=1-.23*T.MathUtils.smoothstep(y,.524,.77);
      colors.push(light,light,light);
      open.push(x,y,z);
    }
  });
  g.setIndex(index);
  g.setAttribute("position",new T.Float32BufferAttribute(open,3).setUsage(T.DynamicDrawUsage));
  g.computeVertexNormals();
  g.attributes.normal.setUsage(T.DynamicDrawUsage);
  g.boundingSphere=new T.Sphere(new T.Vector3(),1.44);
  g.userData.arm={first:n};
  return finish(g);
}

// The live hand is already tracked through the follow-through. Sample
// the Lab rig in local grip space, then unwind its authored palm turn
// after contact so it doesn't add a second swing to the controller.
const followTime=.20;
const delivery={hand:"right",thumb:-.03,interval:.03,lift:{},release:{},relaxedFinish:true};
function throwingGrip(T,g){
  const {relaxed,cupped}=g.userData,pos=g.attributes.position;
  const sample={handQ:[0,0,0,1],handP:[0,0,0],p:[]};
  // With a real controller the wrist has already travelled with the arm.
  // Retain the last contact point instead of playing that travel twice.
  const exit=HandMotion.skeleton(delivery,{...sample,t:0,fingerAngle:0,p:[0,0,0]});
  const exitWrist=new T.Vector3().fromArray(exit.wrist).multiplyScalar(.001);
  const frame={wrist:new T.Vector3(),up:new T.Vector3(),across:new T.Vector3()};
  const {wrist,up,across}=frame;
  const origin=new T.Vector3(.008,.039,.002),v=new T.Vector3(),pivot=new T.Vector3();
  const basis=new T.Matrix4(),turn=new T.Quaternion(),identity=new T.Quaternion();
  // Keep the grip's anatomical landmarks in the same local frame as
  // the skin when unwinding the reference swing. Only the palm follows
  // this transform. The controller supplies world position and rotation.
  function transform(f){
    f.q=f.q.map(q=>v.fromArray(q).multiplyScalar(.001).sub(pivot)
      .applyQuaternion(turn).add(wrist).multiplyScalar(1000).toArray());
    f.wrist=wrist.clone().multiplyScalar(1000).toArray();
    for(const key of ["across","up","side","thumbUp","thumbAxis"])
      f[key]=v.fromArray(f[key]).applyQuaternion(turn).toArray();
    return f;
  }
  const rest=HandMotion.skeleton(delivery,{...sample,t:followTime,fingerAngle:0,p:[-.6,0,0]});
  wrist.copy(origin);pivot.fromArray(rest.wrist).multiplyScalar(.001);
  basis.makeBasis(across.fromArray(rest.across),up.fromArray(rest.up),v.fromArray(rest.side));
  turn.setFromRotationMatrix(basis).invert();transform(rest);
  let last,cupLast,angleLast;
  function update(value,cup,angle){
    if(value===last&&cup===cupLast&&angle===angleLast)return false;
    last=value;cupLast=cup;angleLast=angle;
    const out=pos.array;
    if(value===4){
      frame.hand=rest;frame.load=cup;
      wrist.copy(origin);up.set(0,1,0);across.set(1,0,0);
      if(!cup)out.set(relaxed);
      else for(let i=0;i<relaxed.length;i++)out[i]=relaxed[i]+cup*(cupped[i]-relaxed[i]);
    }else{
      // Grip 0..2 slides the thumb, 2..3 rolls the pads off the lips.
      // Keep the measured pivot independent of the visual joint timing.
      const t=value<2?delivery.thumb-.045*(1-value/2):
        value<3?delivery.interval*(value-3):followTime*(value-3);
      sample.t=t;sample.fingerAngle=angle;
      Release.ballCenter(sample.handP,sample.handQ,"right",sample.p,angle);
      if(t>0)sample.p[0]-=t*2;
      const f=joints.pose(delivery,sample,out);
      frame.hand=f;frame.load=1-T.MathUtils.smoothstep(value,2.35,3.1);
      wrist.fromArray(f.wrist).multiplyScalar(.001);
      up.fromArray(f.up);across.fromArray(f.across);
      if(t>0){
        // Keep independent knuckle curls as the strap settles back onto
        // the tracked wrist. Only the last part blends to the idle glove.
        const unwind=T.MathUtils.smoothstep(t,0,.096);
        const settle=T.MathUtils.smoothstep(t,0,.145);
        const open=T.MathUtils.smoothstep(t,.09,followTime);
        basis.makeBasis(across,up,v.fromArray(f.side));
        turn.setFromRotationMatrix(basis).invert().slerp(identity,1-unwind);
        up.applyQuaternion(turn);across.applyQuaternion(turn);
        pivot.copy(wrist);wrist.copy(exitWrist).lerp(origin,settle);
        transform(f);
        for(let i=0;i<relaxed.length;i+=3){
          v.fromArray(out,i).sub(pivot).applyQuaternion(turn).add(wrist);
          out[i]=v.x+open*(relaxed[i]-v.x);
          out[i+1]=v.y+open*(relaxed[i+1]-v.y);
          out[i+2]=v.z+open*(relaxed[i+2]-v.z);
        }
      }
    }
    g.computeVertexNormals();
    return true;
  }
  return {frame,update,exitWrist,origin};
}

// Side-view film shows the wrist climbing the back of the ball while
// the pads still point down. A controller cannot turn inside a closed
// fist. Supply the missing part of that roll about the finger chord's
// axis. This is a drawing transform on a fresh copy of the grip pose.
function deliveryRoll(T,mesh,side,grip){
  const sign=side==="left"?-1:1,axis=new T.Vector3(0,0,sign);
  const local=new T.Quaternion(),world=new T.Quaternion(),inv=new T.Quaternion();
  const centre=new T.Vector3(),shift=new T.Vector3(),wrist=new T.Vector3();
  const zero=[0,0,0],id=[0,0,0,1];
  const {smoothstep,clamp}=T.MathUtils;
  function pitch(q,pose,speed,twoHanded){
    // Only assist the forward swing. Count any pitch already supplied
    // by the bowler, and taper out for a nearly horizontal handle.
    const {x,y,z,w}=q;
    const up=1-2*(x*x+z*z),back=sign*2*(x*y+w*z);
    const measured=Math.atan2(back,Math.max(.1,up));
    const goal=.24+.38*smoothstep(pose,0,2)+.32*smoothstep(pose,2,3);
    // A supported hand starts cupped behind the ball. Leave room
    // for the guide and for the player's own turn through the bottom.
    const target=twoHanded ? .48+.16*smoothstep(pose,2,3):goal;
    return clamp(target-measured,0,twoHanded ? .68:1.12)*smoothstep(speed,1,4)*smoothstep(up,.15,.72);
  }
  function held(centreWorld,ballQ,pose,speed,twoHanded=false){
    const a=pitch(mesh.quaternion,pose,speed,twoHanded);
    grip.frame.reach=smoothstep(a,0,.36);
    if(!a)return;
    local.setFromAxisAngle(axis,a);
    inv.copy(mesh.quaternion).invert();
    world.copy(mesh.quaternion).multiply(local).multiply(inv);
    centre.fromArray(centreWorld);
    mesh.position.sub(centre).applyQuaternion(world).add(centre);
    mesh.quaternion.multiply(local);
    ballQ.premultiply(world);
  }
  function exit(q,angle,speed,twoHanded=false){
    const pose=new T.Quaternion().fromArray(q);
    const amount=pitch(pose,3,speed,twoHanded);
    const direction=axis.clone().applyQuaternion(pose);
    const centre=Release.ballCenter(zero,id,side,[],angle);
    return {amount,direction,centre};
  }
  function free(state,age,ballQ){
    if(!state?.amount||age>=.32)return;
    const {amount,direction}=state;
    // Rejoin the simulated cover gradually, leaving the launch pose,
    // inertia, spin calculation and replay samples untouched.
    world.setFromAxisAngle(direction,amount*(1-smoothstep(age,0,.32)));
    ballQ.premultiply(world);
    if(age>=.16||!mesh.visible)return;
    grip.frame.reach=smoothstep(amount,0,.36)*(1-smoothstep(age,.034,.11));
    // The wrist keeps rising as the fingers peel up. Let the palm open
    // before the wrist offset settles back to the controller.
    centre.fromArray(state.centre);
    wrist.lerpVectors(grip.exitWrist,grip.origin,smoothstep(age,0,.145));wrist.x*=sign;
    local.setFromAxisAngle(axis,amount);
    shift.copy(wrist).sub(centre).applyQuaternion(local).add(centre).sub(wrist)
      .multiplyScalar(1-smoothstep(age,.039,.16));
    local.setFromAxisAngle(axis,amount*(1-smoothstep(age,0,.026)));
    shift.add(wrist).sub(centre.copy(wrist).applyQuaternion(local));
    mesh.position.add(shift.applyQuaternion(mesh.quaternion));
    mesh.quaternion.multiply(local);
  }
  return {held,exit,free};
}

export function buildHand(T,side,attached=false) {
  if(!leather){leather=panels(T);gloveLight(T,leather);}
  const mesh=new T.Mesh(fitGlove(T,attached),leather);
  if(attached)mesh.frustumCulled=false;
  const rig=mesh.geometry.userData.arm;
  const sleeve=rig&&trackedArm(T,mesh,side,rig.first);
  const grip=rig&&throwingGrip(T,mesh.geometry);
  const roll=rig&&deliveryRoll(T,mesh,side,grip);
  let value=4,cup=0,angle=0;
  let inspected=false;
  function dress(eye,look,cover,headRight,anatomy=false){
    if(!mesh.visible||!sleeve)return;
    if(cover?.visible)nearby.set(cover.position.x,cover.position.y,cover.position.z,LaneSpec.BALL_RADIUS);
    else nearby.w=0;
    const changed=grip.update(value,cup,angle);
    sleeve(eye,look,cover,headRight,grip.frame,changed||inspected,anatomy);
    inspected=anatomy;
  }
  if(side==="left")mesh.scale.x=-1;
  function pose(open,guide=0,pivot=0){
    value=open;cup=guide;angle=pivot;
    if(grip)grip.frame.reach=0;
  }
  function follow(age,pivot){
    pose(3+T.MathUtils.clamp(age/followTime,0,1),0,pivot);
  }
  function inspect(view,s,guide){
    const g=mesh.geometry,pos=g.attributes.position,out=pos.array;
    let frame=null;
    if(guide){
      const {relaxed,cupped}=g.userData,k=s.guide.cup;
      for(let i=0;i<out.length;i++)out[i]=relaxed[i]+k*(cupped[i]-relaxed[i]);
    }else frame=joints.pose(view,s,out);
    pos.needsUpdate=true;g.computeVertexNormals();
    return frame;
  }
  const outward=new T.Vector3(),normal=new T.Vector3(),align=new T.Quaternion();
  const sign=side==="left"?-1:1;
  // Project a nearby support grip onto the solid cover. Never feed a
  // projected pose back into tracking, the support timer or the launch.
  function support(centre,peel=0){
    normal.fromArray(centre).multiplyScalar(-1).add(mesh.position);
    const d=normal.length();
    if(d<1e-5||d>=.222)return;
    const {smoothstep}=T.MathUtils;
    normal.multiplyScalar(1/d);
    const fit=1-smoothstep(d,.167,.222);
    const shape=FingerLift.guideShape(peel);
    const cup=(1-smoothstep(d,FingerLift.holdDistance+.006,.179))*shape.cup;
    // Open the fingers first. Then clear the side of the ball. The
    // bowler supplies the rest of the sweep with the other controller.
    const clear=shape.clear*fit;
    normal.x+=sign*.38*clear;normal.y+=.18*clear;
    normal.normalize();
    outward.set(sign,0,0).applyQuaternion(mesh.quaternion);
    align.setFromUnitVectors(outward,normal).multiply(mesh.quaternion);
    mesh.quaternion.slerp(align,fit);
    const contact=Math.max(d,FingerLift.guideDistance(cup)+.035*clear);
    mesh.position.fromArray(centre).addScaledVector(normal,contact);
    pose(4,cup);
  }
  // Releasing the guide trigger starts the peel. Keep fitting against
  // the moving cover until the tracked palm clears it, including the
  // first free frames. Never carry a contact across tracking loss.
  const residual=new T.Quaternion(),rawInverse=new T.Quaternion();
  let lastTouch=-Infinity,lastPeel=0,lastFit=-Infinity;
  function resetGuide(){lastTouch=lastFit=-Infinity;lastPeel=0;}
  function guide(t,centre,pressed,peel=0){
    if(!mesh.visible||t<lastTouch){resetGuide();return;}
    const d=normal.fromArray(centre).distanceTo(mesh.position);
    const age=t-lastFit;
    if(d<1e-5||(d>=.222&&age>=.058)){resetGuide();return;}
    if(pressed&&d<.222){
      lastTouch=t;
      lastPeel=peel;
    }else if(!Number.isFinite(lastTouch))return;
    rawInverse.copy(mesh.quaternion).invert();
    support(centre,lastPeel+(t-lastTouch));
    if(d<=.167){
      residual.copy(mesh.quaternion).multiply(rawInverse);
      lastFit=t;
    }else if(age<.058){
      // Fast withdrawals cross the fitting band in a frame. Keep
      // following the controller and blend out the wrist correction
      // over time as well as distance.
      align.copy(residual).multiply(rawInverse.invert());
      mesh.quaternion.slerp(align,1-T.MathUtils.smoothstep(age,0,.058));
    }
  }
  if(!attached)pose(4);
  return { mesh,pose,follow,roll,inspect,support,guide,resetGuide,dress,setHolding(on,thumbUp) { pose(on ? (thumbUp?2:0):4); } };
}

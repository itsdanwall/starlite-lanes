// Dress the two first-person wrists without introducing a new draw or a
// second owner of the hand. The measured grip and head are read-only.
// Longitudinal coordinate is 0 at the band, 1 at the elbow, 2 at
// the shoulder. The small changes in diameter make cloth gather at bends.
import { binary } from "./assets.js";
import { skeleton,softTissue } from "./anatomy.js";
const bones=await binary("arm-bones.bin");
const landmarks=Array.from({length:4},(_,i)=>new Float32Array(bones,12+i*12,3));
export const cuffEnd=.091, steps=28;
const band=[[.039,.018,.030],[.043,.027,.037],[.046,.029,.038],
  [.048,.030,.039],[.05,.03,.039],[.051,.029,.038],
  [.083,.029,.037],[.084,.03,.038],[.087,.03,.038],[cuffEnd,.028,.035]];
const rings=[
  [.018,.026,.034],[.038,.026,.034],[.055,.026,.034],[.069,.026,.034],
  [.09,.027,.035],[.14,.028,.036],[.21,.031,.038],[.33,.034,.041],
  [.46,.038,.043],[.61,.042,.046],[.75,.043,.047],[.84,.042,.045],
  [.9,.041,.043],[.95,.041,.042],[1,.042,.042],
  [1.06,.043,.042],[1.12,.045,.044],[1.19,.047,.046],
  [1.26,.049,.048],[1.31,.051,.051],[1.32,.057,.057],[1.34,.058,.058],
  [1.37,.057,.058],[1.44,.061,.062],
  [1.5,.067,.066],[1.66,.071,.073],[1.82,.075,.077],[2,.078,.08],
  [2.08,.081,.082],[2.17,.083,.084],[2.27,.085,.086],
  [2.36,.084,.085],[2.445,.077,.077],[2.48,.00001,.00001]
];
// The closed shape at rest also supplies UVs when setting up the VBO.
export const rest=[...band,...rings.map(([u,a,b])=>[cuffEnd+u*.28,a,b])];

export function cloth(g){
  g.fillStyle="#39404e";g.fillRect(512,474,512,550);
  for(let i=0;i<512;i+=4){
    g.fillStyle="#475068";g.fillRect(512+i,475,1,550);
  }
  for(const x of [560,816]){
    g.fillStyle="#4b5566";g.fillRect(x,492,126,532);
    g.fillStyle="#161c25";g.fillRect(x,492,6,532);g.fillRect(x+120,492,6,532);
    g.fillStyle="#88837a";
    for(let y=493;y<1024;y+=7)g.fillRect(x+4,y,2,4);
  }
  // Tonal piping and facings in the team's colours on the raglan.
  for(const x of [566,822]){
    g.fillStyle="#222b36";g.fillRect(x,695,112,153);
    g.fillStyle="#965b37";g.fillRect(x,691,112,5);
    g.fillStyle="#c29564";g.fillRect(x,699,112,2);
  }
  // A short jersey ends above the elbow. Wrap a single continuous strip
  // from the leather band to the hem, with a warmer patch at the joint.
  const skin=g.createLinearGradient(0,474,0,762);
  for(const [at,color] of [[0,"#774637"],[.042,"#ca8966"],[.41,"#d29a75"],
    [.7,"#c98a69"],[.76,"#b8755a"],[.88,"#ce9271"],[.98,"#c78b68"],[1,"#905543"]])
    skin.addColorStop(at,color);
  g.fillStyle=skin;g.fillRect(512,474,512,289);
  const shade=g.createLinearGradient(512,0,1024,0);
  shade.addColorStop(0,"#ffd4ae33");shade.addColorStop(.5,"#84412c16");shade.addColorStop(1,"#ffd4ae33");
  g.fillStyle=shade;g.fillRect(512,474,512,289);
  let seed=83;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  for(let i=0;i<460;i++){
    const x=512+rand()*512,y=483+rand()*268;
    g.strokeStyle="rgba(81,42,26,"+(.03+rand()*.12)+")";
    g.beginPath();g.moveTo(x,y);g.quadraticCurveTo(x+1,y+2,x+rand()*4-2,y+2+rand()*3);g.stroke();
  }
  for(const [y,h,tint] of [[762,7,"#1b1b22"],[770,4,"#b27244"],[776,2,"#e2bb7c"],[881,6,"#242431"],[897,127,"#323846"]]){
    g.fillStyle=tint;g.fillRect(512,y,512,h);
  }
}

// Reuse the Lab bone meshes and attachment paths without its separate
// camera and studio. Construct them only for the instrumented arm.
function inspection(T,mesh){
  const rig=ArmAnatomy.bind(bones),tissue=ArmTissue.create(true);
  const bone=skeleton(T,rig),group=new T.Group();
  group.name="Throwing arm anatomy";group.add(bone);mesh.add(group);
  let soft;
  // Keep the jersey attached to the player above the cutaway.
  const g=mesh.geometry;
  const hem=rings.findIndex(([u])=>u>=1.31);
  const start=g.index.count-(rings.length-1-hem)*steps*6;
  return (state,load,on)=>{
    group.visible=on;
    g.setDrawRange(on?start:0,Infinity);
    if(!on)return;
    rig.apply(state);
    bone.geometry.attributes.position.needsUpdate=true;
    bone.geometry.computeVertexNormals();
    tissue.pose(state,{pull:load*130,drag:load*35,middle:load*70,ring:load*60});
    if(!soft){soft=softTissue(T,tissue);group.add(soft.mesh);}
    soft.draw("muscles");
  };
}

// The glove and cuff share a draw. Only upload the sleeve while the grip
// is steady. Its first ring sits inside the palm, as in the Release Lab.
export function trackedArm(T,mesh,side,first){
  const s=side==="left"?-1:1;
  const vector=()=>new T.Vector3();
  const wrist=vector(),axis=vector(),across=vector(),other=vector(),along=vector(),pole=vector();
  const shoulder=vector(),collar=vector(),elbow=vector(),joint=vector(),fore=vector(),ball=vector();
  let inspect;
  const upperDir=vector(),lateral=vector();
  const dir=vector(),n=vector(),offset=vector(),p=vector();
  const inverse=new T.Quaternion(),rotation=new T.Quaternion();
  const layers=rest.map(([y,a,b],i)=>({u:rings[i-band.length]?.[0]??0,
    d:y-band[0][0],a,b,c:vector()}));
  const {position,normal}=mesh.geometry.attributes;
  const ca=[],sa=[];
  for(let i=0;i<=steps;i++){
    const a=(i/steps-.5)*2*Math.PI;
    ca.push(Math.cos(a));sa.push(Math.sin(a));
  }
  for(const row of layers){
    row.weave=ca.map((x,i)=>{
      const u=row.u;
      if(!u)return {ripple:1,slope:0};
      if(u<1.32){
        // Muscles taper into long wrist tendons. The thumb-side ridge,
        // flexors and extensors turn around the ulna at different radii.
        const bell=(c,w)=>Math.exp(-(((u-c)/w)**2));
        const side=sa[i],radial=Math.max(0,side),palm=Math.max(0,-x);
        const ridge=.095*radial**6*bell(.66,.32);
        const flex=.068*palm**4*bell(.54,.32);
        const ext=.056*Math.max(0,x)**4*bell(.63,.28);
        const cords=.017*(.5+.5*Math.cos(17*side))*x*x*bell(.12,.16);
        const elbow=.095*Math.max(0,-side)**4*bell(1,.074);
        const crease=-.085*radial**3*bell(.95,.06);
        return {ripple:1+ridge+flex+ext+cords+elbow+crease,
          slope:-.13*bell(.44,.36)+.10*bell(.86,.12),
          grip:flex,flex:radial**3*bell(1.27,.17)*.08+crease};
      }
      const fold=39*u+4*x,rib=76*u-5*sa[i];
      return {ripple:1+.017*Math.sin(fold)+.011*Math.sin(rib),
        slope:-row.a*(.66*Math.cos(fold)+.8*Math.cos(rib))/.28};
    });
  }
  function local(v){
    v.applyQuaternion(inverse);
    v.x*=s; // left and right use the same unmirrored mesh space
  }
  function dress(eye,look,cover,headRight,frame,changed,anatomy){
    if(!mesh.visible)return;
    inverse.copy(mesh.quaternion).invert();
    wrist.copy(frame.wrist);
    axis.copy(frame.up);
    across.copy(frame.across);
    // Put the hinge just inside the strap. Palm pitch ends here, so a
    // turning thumb cannot rotate a rigid extra length of forearm.
    joint.copy(wrist).addScaledVector(axis,.012);
    // A glance at the screen or at the other hand should have little
    // effect on the inferred torso. Let the lane set most of its heading.
    // Use the head's right axis to keep heading stable when looking
    // straight down. A large turn carries the shoulders with it so the
    // back of the shirt stays behind the wearer during a backswing.
    const heading=headRight?Math.atan2(-headRight.z,headRight.x):Math.atan2(-look.x,-look.z);
    const yaw=heading-.64*Math.sin(heading),c=Math.cos(yaw),sn=Math.sin(yaw);
    shoulder.set(s*.18*c+.115*sn,-.215,.115*c-s*.18*sn).add(eye).sub(mesh.position);
    // Join the upper sleeve to the neck, keeping the closing seam behind
    // both eyes even if the player turns or looks directly at the floor.
    collar.set(.176*sn+s*.115*c,-.172,.176*c-s*.115*sn);
    collar.addScaledVector(look,-Math.max(0,collar.dot(look)+.012));
    collar.add(eye).sub(mesh.position);
    local(collar);
    local(shoulder);
    along.subVectors(shoulder,joint);
    const d=along.length();
    if(d>.001)along.multiplyScalar(1/d);else along.copy(axis);
    // Project the relaxed elbow (out, down and behind the torso) onto
    // the circle where the two arm segments meet. Palm roll is a weak
    // hint only. Dampen the pole if it lines up with the reach.
    pole.set(s*.58*c+.82*sn,-.78,.82*c-s*.58*sn);
    local(pole);
    pole.addScaledVector(axis,.22);
    pole.addScaledVector(along,-pole.dot(along));
    pole.multiplyScalar(1/Math.sqrt(.045+pole.lengthSq()));
    const reach=Math.max(.25,d);
    if(d<reach)shoulder.copy(joint).addScaledVector(along,reach);
    // Smooth the transition to full extension. Tracked hands can reach
    // beyond a nominal arm, especially when the player leans forward.
    const forearm=.265,upper=.305;
    const slack=forearm+upper-reach;
    const length=reach+.5*(slack+Math.hypot(slack,.046));
    const radius=forearm*length/(forearm+upper);
    const span=(reach*reach+radius*radius-(length-radius)**2)/(2*reach);
    const bend=Math.sqrt(Math.max(0,radius*radius-span*span));
    // The moving glove climbs the ball during delivery. Treating that
    // as a shorter reach pulls the elbow back just as it should extend.
    const extension=(frame.reach||0)*T.MathUtils.smoothstep(d,.26,.44);
    const height=bend+(Math.min(bend,.005)-bend)*extension;
    elbow.copy(joint).addScaledVector(along,span).addScaledVector(pole,height);
    fore.subVectors(elbow,joint).normalize();
    upperDir.subVectors(shoulder,elbow).normalize();
    lateral.set(s*c,0,-s*sn);local(lateral);
    const state=ArmAnatomy.tracked(frame.hand,fore.toArray(),upperDir.toArray(),lateral.toArray(),landmarks,
      p.copy(shoulder).multiplyScalar(1000).toArray(),extension?p.copy(joint).multiplyScalar(1000).toArray():null,extension);
    const load=frame.load;
    const flex=Math.min(1,state.bend/.95);
    // The radius turns with the palm, the ulna with the elbow. Carry
    // the skin around that axis instead of rolling the whole upper arm.
    const twist=Math.atan2(-Math.cos(state.pronation),-Math.sin(state.pronation));
    // The headset shoulder is an aiming target. Only the solved shoulder
    // ends the upper arm, including on a reach beyond the nominal span.
    elbow.fromArray(state.elbow).multiplyScalar(.001);
    shoulder.fromArray(state.shoulder).multiplyScalar(.001);
    fore.subVectors(elbow,joint).normalize();
    if(anatomy&&!inspect)inspect=inspection(T,mesh);
    if(inspect)inspect(state,load,anatomy);

    if(cover?.visible){
      ball.copy(cover.position).sub(mesh.position);
      local(ball);
    }
    for(const {u,d,c,a,b} of layers){
      if(u===0){
        // A short rounded hinge through the band, then a straight radius
        // and ulna all the way to the elbow.
        const h=Math.max(0,1-d/.024);
        c.copy(joint).addScaledVector(fore,d-.012)
          .addScaledVector(fore,.012*h*h).addScaledVector(axis,-.012*h*h);
      }else if(u<=1){
        c.copy(joint).addScaledVector(fore,cuffEnd-band[0][0]-.012).lerp(elbow,u);
      }else if(u<1.78)c.lerpVectors(elbow,shoulder,u-1);
      else {
        // Round the deltoid into the shirt without continuing the shaft
        // of the upper arm past the shoulder socket.
        const h=(u-1.78)/.70;
        c.lerpVectors(elbow,shoulder,.78).multiplyScalar((1-h)*(1-h))
          .addScaledVector(shoulder,2*h*(1-h)).addScaledVector(collar,h*h);
      }
      if(Math.abs(u-1)<.21){
        // Round the elbow instead of pinching the cloth to a corner.
        const k=.103*(1-Math.abs(u-1)/.21)**2;
        c.addScaledVector(joint,k*.5).addScaledVector(shoulder,k*.5).addScaledVector(elbow,-k);
      }
      if(cover?.visible){
        offset.subVectors(c,ball);
        const radius=LaneSpec.BALL_RADIUS+Math.max(a,b)*1.035+.001;
        if(offset.lengthSq()<radius*radius){
          if(offset.lengthSq()<1e-10)offset.subVectors(wrist,ball);
          c.copy(ball).addScaledVector(offset.normalize(),radius);
        }
      }
    }
    let k=first,previousTurn=0;
    for(let j=0;j<layers.length;j++){
      const {weave,c,a,b}=layers[j];
      dir.subVectors(layers[Math.min(j+1,layers.length-1)].c,j?layers[j-1].c:wrist);
      if(dir.lengthSq()>1e-10){
        dir.normalize();
        rotation.setFromUnitVectors(axis,dir);
        across.applyQuaternion(rotation);axis.copy(dir);
      }
      across.addScaledVector(axis,-across.dot(axis)).normalize();
      const turn=twist*T.MathUtils.smoothstep(layers[j].u,0,1);
      across.applyAxisAngle(axis,turn-previousTurn);previousTurn=turn;
      other.crossVectors(axis,across);
      for(let i=0;i<=steps;i++){
        const w=weave[i],slope=w.slope;
        const ripple=w.ripple+(w.grip||0)*load+(w.flex||0)*flex;
        p.copy(c).addScaledVector(across,ripple*a*ca[i]).addScaledVector(other,ripple*b*sa[i]);
        n.copy(across).multiplyScalar(b*ca[i]).addScaledVector(other,a*sa[i]).normalize()
          .addScaledVector(axis,slope).normalize();
        position.setXYZ(k,p.x,p.y,p.z);normal.setXYZ(k,n.x,n.y,n.z);k++;
      }
    }
    for(const attr of [position,normal]){
      attr.clearUpdateRanges();
      const start=changed?0:first;
      attr.addUpdateRange(3*start,3*(k-start));
      attr.needsUpdate=true;
    }
  }
  return dress;
}

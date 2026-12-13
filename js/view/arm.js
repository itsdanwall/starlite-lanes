// Dress the two first-person wrists without introducing a new draw or a
// second owner of the hand. The measured grip and head are read-only.
// Longitudinal coordinate is 0 at the band, 1 at the elbow, 2 behind
// the shoulder. The small changes in diameter make cloth gather at bends.
export const cuffEnd=.091, steps=20;
const rings=[
  [.018,.029,.036],[.038,.031,.038],[.055,.031,.038],[.069,.03,.037],
  [.09,.032,.038],[.14,.034,.040],[.21,.035,.041],[.33,.038,.044],
  [.46,.043,.047],[.61,.048,.052],[.75,.05,.054],[.84,.053,.055],
  [.9,.052,.053],[.95,.056,.055],[1,.054,.054],
  [1.06,.056,.055],[1.12,.055,.055],[1.19,.057,.056],[1.34,.063,.061],
  [1.5,.067,.066],[1.66,.071,.073],[1.82,.075,.077],[2,.078,.08],
  [2.08,.081,.081],[2.18,.087,.089],[2.29,.091,.094],[2.42,.095,.10],[2.48,.00001,.00001]
];
// The closed shape at rest also supplies UVs when setting up the VBO.
export const rest=rings.map(([u,a,b])=>[cuffEnd+u*.28,a,b]);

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
  for(const [y,h,tint] of [[475,13,"#1b1b22"],[488,4,"#8b898b"],[500,9,"#a76734"],
    [514,3,"#e2bb7c"],[613,7,"#895637"],[624,3,"#d09857"],[878,20,"#242431"]]){
    g.fillStyle=tint;g.fillRect(512,y,512,h);
  }
}

// The hand uses relative morphs so the renderer can deform the sleeve in
// place without resending a morph texture or touching the fingers.
export function movingTail(T,g){
  const first=g.attributes.position.count-(steps+1)*rings.length;
  for(const key of ["position","normal"]){
    const attr=g.attributes[key];
    attr.setUsage(T.DynamicDrawUsage);
    for(const shape of g.morphAttributes[key]){
      for(let i=0;i<3*first;i++)shape.array[i]-=attr.array[i];
      shape.array.fill(0,3*first);
    }
  }
  g.morphTargetsRelative=true;
  g.boundingSphere=new T.Sphere(new T.Vector3(),1.44);
  return first;
}

export function trackedArm(T,mesh,side,first,frames){
  const s=side==="left"?-1:1;
  const vector=()=>new T.Vector3();
  const wrist=vector(),axis=vector(),across=vector(),other=vector(),along=vector(),pole=vector();
  const shoulder=vector(),collar=vector(),elbow=vector(),control=vector(),fore=vector(),ball=vector();
  const dir=vector(),n=vector(),offset=vector(),p=vector();
  const inverse=new T.Quaternion(),rotation=new T.Quaternion();
  const layers=rings.map(([u,a,b])=>({u,a,b,c:vector()}));
  const {position,normal}=mesh.geometry.attributes;
  const ca=[],sa=[];
  for(let i=0;i<=steps;i++){
    const a=(i/steps-.5)*2*Math.PI;
    ca.push(Math.cos(a));sa.push(Math.sin(a));
  }
  for(const row of layers){
    row.weave=ca.map((x,i)=>{
      const u=row.u;
      const fold=39*u+4*x,rib=76*u-5*sa[i];
      return {ripple:1+.017*Math.sin(fold)+.011*Math.sin(rib),
        slope:-row.a*(.66*Math.cos(fold)+.8*Math.cos(rib))/.28};
    });
  }
  const joints=frames.map(({q,delta})=>{
    const turn=rotation.fromArray(q);
    return {p:new T.Vector3(.008,cuffEnd,.002).applyQuaternion(turn).add(p.fromArray(delta)),
      axis:new T.Vector3(0,1,0).applyQuaternion(turn),a:new T.Vector3(1,0,0).applyQuaternion(turn)};
  });
  function local(v){
    v.applyQuaternion(inverse);
    v.x*=s; // left and right use the same unmirrored mesh space
  }
  function dress(eye,look,cover,headRight){
    if(!mesh.visible)return;
    inverse.copy(mesh.quaternion).invert();
    const w=mesh.morphTargetInfluences;
    wrist.set(0,0,0);axis.set(0,0,0);across.set(0,0,0);
    let base=1;
    for(let i=0;i<w.length;i++)base-=w[i];
    for(let i=0;i<joints.length;i++){
      const weight=i?w[i-1]:base;
      if(!weight)continue;
      const f=joints[i];
      wrist.addScaledVector(f.p,weight);
      axis.addScaledVector(f.axis,weight);across.addScaledVector(f.a,weight);
    }
    axis.normalize();
    // A glance at the screen or at the other hand should have little
    // effect on the inferred torso. Let the lane set most of its heading.
    // Use the head's right axis to keep heading stable when looking
    // straight down. A large turn carries the shoulders with it so the
    // back of the shirt stays behind the wearer during a backswing.
    const heading=headRight?Math.atan2(-headRight.z,headRight.x):Math.atan2(-look.x,-look.z);
    const yaw=heading-.64*Math.sin(heading),c=Math.cos(yaw),sn=Math.sin(yaw);
    shoulder.set(s*.18*c+.115*sn,-.215,.115*c-s*.18*sn).add(eye).sub(mesh.position);
    // Carry the shoulder into the back of the jersey. Even looking
    // down an arm, the hidden closing seam lies behind both eyes.
    collar.set(.385*sn+s*.053*c,-.14,.385*c-s*.053*sn);
    collar.addScaledVector(look,-Math.max(0,collar.dot(look)+.085));
    collar.add(eye).sub(mesh.position);
    local(collar);
    local(shoulder);
    along.subVectors(shoulder,wrist);
    const d=along.length();
    if(d>.001)along.multiplyScalar(1/d);else along.copy(axis);
    pole.set(s*.61,-.84,.67);
    local(pole);
    pole.addScaledVector(axis,.77);
    pole.addScaledVector(along,-pole.dot(along));
    // The family of valid elbows is a circle. Bias toward the hip and
    // back from the fingers. Smooth both the straight reach and the pole
    // singularity, and let the estimated arm stretch on a long backswing.
    const reach=Math.max(.27,d);
    const length=.57;
    const height=.5*Math.sqrt(Math.max(0,length*length-reach*reach));
    const bend=height*(1-T.MathUtils.smoothstep(d,.46,.57));
    pole.multiplyScalar(1/Math.sqrt(.01+pole.lengthSq()));
    elbow.copy(wrist).addScaledVector(along,reach*.45).addScaledVector(pole,bend);
    if(d<.27)shoulder.copy(wrist).addScaledVector(along,.27);
    fore.subVectors(elbow,wrist);
    const foreLength=fore.length();
    fore.normalize();
    control.copy(axis).lerp(fore,.32+.58*T.MathUtils.smoothstep(-axis.dot(fore),.06,.95))
      .normalize().multiplyScalar(.39*foreLength).add(wrist);
    if(cover?.visible){
      ball.copy(cover.position).sub(mesh.position);
      local(ball);
    }
    for(const {u,c,a,b} of layers){
      if(u<=1){
        c.copy(wrist).multiplyScalar((1-u)*(1-u)).addScaledVector(control,2*u*(1-u))
          .addScaledVector(elbow,u*u);
      }else if(u<1.78)c.lerpVectors(elbow,shoulder,u-1);
      else {
        // The rounded raglan seam starts about 7 cm before the joint.
        const h=(u-1.78)/.70;
        c.lerpVectors(elbow,shoulder,.78).multiplyScalar((1-h)*(1-h))
          .addScaledVector(shoulder,2*h*(1-h)).addScaledVector(collar,h*h);
      }
      if(Math.abs(u-1)<.21){
        // Round the elbow instead of pinching the cloth to a corner.
        const k=.103*(1-Math.abs(u-1)/.21)**2;
        c.addScaledVector(wrist,k*.5).addScaledVector(shoulder,k*.5).addScaledVector(elbow,-k);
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
    let k=first;
    for(let j=0;j<layers.length;j++){
      const {weave,c,a,b}=layers[j];
      dir.subVectors(layers[Math.min(j+1,layers.length-1)].c,j?layers[j-1].c:wrist);
      if(dir.lengthSq()>1e-10){
        dir.normalize();
        rotation.setFromUnitVectors(axis,dir);
        across.applyQuaternion(rotation);axis.copy(dir);
      }
      across.addScaledVector(axis,-across.dot(axis)).normalize();
      other.crossVectors(axis,across);
      for(let i=0;i<=steps;i++){
        const {ripple,slope}=weave[i];
        p.copy(c).addScaledVector(across,ripple*a*ca[i]).addScaledVector(other,ripple*b*sa[i]);
        n.copy(across).multiplyScalar(b*ca[i]).addScaledVector(other,a*sa[i]).normalize()
          .addScaledVector(axis,slope).normalize();
        position.setXYZ(k,p.x,p.y,p.z);normal.setXYZ(k,n.x,n.y,n.z);k++;
      }
    }
    for(const attr of [position,normal]){
      attr.clearUpdateRanges();
      attr.addUpdateRange(3*first,3*(k-first));
      attr.needsUpdate=true;
    }
  }
  return dress;
}

/*
 * Release Lab and WebXR. Reconstruct the bowling hand in grip space
 * from the time of each pad's last contact. The launch is read-only.
 * Coordinates here are in millimetres, time in milliseconds. The final
 * vertex buffer is in metres and is mirrored as a whole for a left hand.
 */
const HandMotion=(()=>{
  "use strict";
  const node=typeof module!=="undefined"&&module.exports;
  const B=node?require("./balls.js"):Balls;
  const L=node?require("./lanespec.js"):LaneSpec;
  const R=L.BALL_RADIUS*1000,D=B.DRILLING,rad=Math.PI/180;
  const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
  const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const scale=(a,k)=>[a[0]*k,a[1]*k,a[2]*k];
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const unit=a=>scale(a,1/Math.sqrt(dot(a,a)));
  const X=[1,0,0],Y=[0,1,0],Z=[0,0,1];
  function curve(t,from,to){
    const u=clamp((t-from)/(to-from));
    return u*u*u*(10+u*(6*u-15));
  }
  function rotate(v,s,c){return [v[0]*c-v[1]*s,v[0]*s+v[1]*c,v[2]];}
  function toward(from,to,f){
    if(f<=0)return from;
    if(f>=1)return to;
    return unit(add(scale(from,1-f),scale(to,f)));
  }
  function axis(a,b){
    const angle=Math.hypot(a,b),s=Math.sin(angle)/angle;
    return [Math.cos(angle),-a*s,b*s];
  }
  // The ball centre and pad chord use the same grip coordinates as
  // Release.ballCenter. Rotation about the chord leaves both mouths fixed.
  const directions=[axis(-D.thumb,0),axis(D.fingers,-D.between),axis(D.fingers,D.between)];
  // The finger mouths sit on the sphere. Below the 1.4 mm bevel,
  // their shafts run parallel, as in tools/rolling-models.py.
  const cosSide=Math.hypot(directions[1][0],directions[1][1]);
  const offset=B.fingerOffset(L.BALL_RADIUS)*1000;
  // Positive part rounded over a 2 mm band of soft tissue.
  const press=x=>x>1?x:x< -1?0:(x+1)*(x+1)/4;
  const rest=[-R-12,0,0];
  const mouths=directions.map(n=>add(rest,scale(n,R)));
  const bridge=[mouths[1][0],mouths[1][1],0];

  // Solve for a knuckle on the intersection of two spheres. The pole
  // selects the outward bend of a loaded finger.
  function hinge(root,end,a,b,pole){
    const v=sub(end,root),d=dot(v,v),k=(d+a*a-b*b)/(2*d);
    const height=Math.sqrt(Math.max(0,a*a-k*k*d));
    const out=unit(sub(pole,scale(v,dot(v,pole)/d)));
    return add(add(root,scale(v,k)),scale(out,height));
  }

  // Hold the same nonzero speed on both sides of the lip. After exit
  // continue a short distance before curling the digit towards the palm.
  function slide(age,depth,span,extra){
    const r=age<=0?depth:extra;
    // A quarter micron outside the sphere avoids rounding into the hole.
    return .00025+r*Math.sin(Math.PI/2*clamp(age*depth/(span*r),-1,1));
  }

  // With the thumb seated, work from the bore back up to the saddle
  // joint. A small change of the shaft angle and the two flexion angles
  // can then move the whole palm. There is no independent target for the
  // knuckle to chase. All three segments share a moving flexion plane.
  function thumbGrip(age){
    // Blend the final axial slide into the wrist's movement. Matching
    // slopes at zero avoids a second shove as the thumb comes free.
    const depth=33,span=45,extra=4.2;
    const distance=age<=0?slide(age,depth,span,extra):
      .00025+extra*Math.tanh(age*Math.PI*depth/(2*span*extra));
    const travel=(distance+depth)/depth;
    const normal=directions[0];
    const bank=(39-6*travel)*rad;
    const lateral=[normal[1]*Math.cos(bank),-normal[0]*Math.cos(bank),-Math.sin(bank)];
    const ray=a=>add(scale(normal,Math.cos(a)),scale(lateral,Math.sin(a)));
    const ip=(16-5*travel)*rad,mcp=(26-8*travel)*rad;
    const lean=(4+travel*(12+12*travel))*rad;
    const pitch=(30+16*travel)*rad;
    // The rotated glove pad extends just beyond the tip landmark.
    const tip=add(mouths[0],scale(normal,distance+.49035*curve(age,-22,0)));
    const end=add(tip,scale(ray(lean),23.6));
    const joint=add(end,scale(ray(lean+ip),29));
    const base=add(joint,scale(ray(lean+ip+mcp),30));
    const local=v=>rotate(v,Math.sin(pitch),Math.cos(pitch));
    return {base,pitch,ip,mcp,forward:local(ray(lean+ip+mcp+Math.PI)),
      pad:local(ray(lean+ip+mcp+Math.PI/2))};
  }

  // Orthonormal axes keep the web, thumbnail and tendon insertions on
  // the same side of a turning thumb. Flexion happens AFTER opposition.
  function placeThumb(q,grip,free,relax,orient,open){
    const span=open?.76-.58*relax:.28-.16*relax;
    const forward=toward(grip.forward,unit([-.73,-.54,-span]),free);
    const towardPalm=toward(grip.pad,unit([-.16,-.86,.265]),free);
    const hinge=unit(cross(forward,towardPalm)),pad=cross(hinge,forward);
    const ip=grip.ip+rad*free*(-2+9*relax);
    const mcp=grip.mcp+rad*free*(-3+10*relax);
    function segment(k,angle,length){
      const dir=add(scale(forward,Math.cos(angle)),scale(pad,Math.sin(angle)));
      q[k+1]=add(q[k],scale(orient(dir),length));
    }
    segment(1,0,30);segment(2,mcp,29);segment(3,mcp+ip,23.6);
    return orient(hinge);
  }

  function skeleton(view,s){
    const t=s.t*1000,lead=view.interval*1000;
    const open=view.thumb==null;
    const age=open?1000:t-view.thumb*1000;
    const gap=(view.lift.pads?.gap||0)*1000;
    const arc=clamp(.26+.45*(view.release.padExit??.35),.2,.6);
    const grip=thumbGrip(open?-21:age);
    const relax=curve(t,58,166);
    const free=open?1:curve(age,0,112);
    const drive=curve(t,-Math.min(lead,29),Math.min(lead*.93,27));
    const follow=curve(t,-4,98);
    const roll=curve(t,-9,94);
    const angle=grip.pitch+rad*(8*drive+50*follow-10*relax);
    const turn=rad*(9*roll-4*relax);
    const tilt=rad*(12*drive+16*follow-12*relax);
    const sn=-Math.sin(angle),cs=Math.cos(angle);
    const a=Math.cos(turn),b=Math.sin(turn);
    const ct=Math.cos(tilt),st=Math.sin(tilt);
    const orient=([x,y,z])=>{
      const w=z*a-x*b;
      return rotate([x*a+z*b,y*ct-w*st,w*ct+y*st],sn,cs);
    };
    // The third and fourth metacarpal heads straddle the origin.
    // Offsets in this frame are constant for the whole motion.
    const saddle=[-16,67.5,-26];
    const anchor=sub(grip.base,rotate(saddle,-Math.sin(grip.pitch),Math.cos(grip.pitch)));
    const shift=22*drive+8*follow+5*curve(age,0,23)*(1-drive);
    const knuckles=add(anchor,[shift,-3*drive+6*follow,6*drive]);
    const palm=v=>add(knuckles,orient(v));
    const q=[];
    q[0]=palm([0,92,0]);
    q[1]=palm(saddle);
    q[5]=palm([-1,63,-20]);
    q[10]=palm([2,64,-6]);
    q[15]=palm([1,65,8]);
    q[20]=palm([-5,66,19]);
    q[6]=palm([-3,2,-32]);
    q[11]=palm([0,-1,-11]);
    q[16]=palm([0,1,11]);
    q[21]=palm([-6,10,30]);
    const thumbAxis=placeThumb(q,grip,free,relax,orient,open);

    // The finger holes turn about their shared chord. Continue the
    // final angular velocity as the pads roll over the respective lips.
    const cover=s.fingerAngle*(1+2*(-6*Math.expm1(-Math.max(0,t)/6))/lead);
    const rolled=n=>rotate(n,Math.sin(cover),Math.cos(cover));
    const direction=(bend,splay)=>{
      const y=bend*rad,z=splay*rad;
      return orient([-Math.sin(y)*Math.cos(z),-Math.cos(y)*Math.cos(z),Math.sin(z)]);
    };
    // As the wrist uncups the knuckle can get too far from the last
    // joint for a bent finger to reach. Let the pad roll toward the palm,
    // keeping the fingertip in the hole and the knuckle short of a lock.
    function rollPad(tip,base,dir,lengths,slack){
      const axis=sub(base,tip),d=Math.sqrt(dot(axis,axis));
      const u=scale(axis,1/d),a=dot(dir,u);
      const reach=lengths[0]+lengths[1]-slack,distal=lengths[2];
      const limit=(d*d+distal*distal-reach*reach)/(2*d*distal);
      if(a>=limit+.075)return dir;
      // Round the change of constraint over a small angular band.
      const k=Math.min(1,a<limit-.075?limit:limit+(a-limit+.075)**2/.3);
      return add(scale(u,k),scale(unit(sub(dir,scale(u,a))),Math.sqrt(1-k*k)));
    }
    // A relaxed controller finish leaves some daylight between the
    // returning pads and thumb. The reduction starts after separation
    // and fades out as the hand returns to rest.
    const close=view.relaxedFinish?1-.6*curve(t,4,45)*(1-curve(t,83,165)):1;
    function inserted(ring){
      const sign=ring?1:-1,k=ring?16:11;
      const duration=clamp(lead*(ring?1.06:.72),ring?19:16,ring?34:26);
      const elapsed=t+Math.max(0,-sign*gap);
      const n=rolled(directions[ring?2:1]);
      const h=mouths[ring?2:1];
      const depth=slide(elapsed,ring?15.1:16.2,duration,ring?15.4:15);
      const tip=add(h,scale(n,depth));
      const sizes=ring?[39,26,22.2]:[41,26,23.3];
      const tilt=ring?.172-.12*curve(elapsed,-6,2):.102-.085*curve(elapsed,-6,8);
      const tangent=rotate(n,Math.sin(tilt),Math.cos(tilt));
      const slack=1.35+(ring?-.82:1.65)*curve(elapsed,-4,14);
      const dip=add(tip,scale(rollPad(tip,q[k],tangent,sizes,slack),sizes[2]));
      const pip=hinge(q[k],dip,sizes[0],sizes[1],[1,-.1,sign*.04]);
      const held=[q[k],pip,dip,tip];
      for(let i=0;i<3;i++){
        const u=curve(elapsed,i*1.6,(ring?49:56)+(elapsed-t)+i*(ring?2:2.8));
        const curl=curve(t-12*clamp((.46-arc)/.26),(ring?9:21)+i*2.5,(ring?54:80)+i*2);
        const release=curve(t,73+i*4,168+i*6);
        const bend=(ring?[17,48,84]:[11,37,72])[i]+close*curl*(ring?[17,47,58]:[17,44,47])[i]
          -release*(ring?[14,32,51]:[13,27,33])[i];
        const free=direction(bend,sign*(ring?[5,0,-2]:[4,2,-1])[i]);
        const dir=toward(unit(sub(held[i+1],held[i])),free,u);
        q[k+i+1]=add(q[k+i],scale(dir,sizes[i]));
      }
    }
    inserted(false);inserted(true);

    // Index and little finger ride the outside of the ball. They unload
    // earlier and close by different amounts as the arm swings up.
    function outside(little){
      const sign=little?1:-1,k=little?21:6;
      const lengths=little?[32,21,18]:[40,24,20];
      const rest=little?[-20,-5,6]:[-12,5,14];
      for(let i=0;i<3;i++){
        const lag=[0,3.5,8][i];
        const peel=curve(t, -lead-(little?11:2)+lag, (little?3:10)+lag);
        const curl=curve(t,(little?6:14)+lag,(little?56:77)+lag);
        const relax=curve(t,(little?65:84)+lag,171+lag);
        const bend=rest[i]-peel*(little?[4,9,15]:[12,21,26])[i]
          +close*curl*(little?[36,70,93]:[12,23,34])[i]-relax*(little?[16,28,39]:[4,12,17])[i];
        const splay=sign*([11,8,4][i]+peel*[1,1,1][i]-curl*[8,6,5][i]);
        q[k+i+1]=add(q[k+i],scale(direction(bend,splay),lengths[i]));
      }
    }
    outside(false);outside(true);
    const inv=s.handQ.map((v,i)=>i<3?-v:v);
    const centre=scale(B.rotate(inv,sub(s.p,s.handP)),1000);
    if(view.hand==="left")centre[0]*=-1;
    return {q,centre,thumbUp:orient(Y),thumbAxis,
      opposition:1-free,wrist:palm([0,83,0]),
      up:orient(Y),across:orient(X),side:orient(Z)};
  }

  // The file contains the local coordinates of each point relative to
  // the bones which drive it. The same topology is used for both hands.
  function bind(buffer){
    const [n,count]=new Uint16Array(buffer,0,2);
    const ends=new Uint16Array(buffer,4,n);
    const off=4+2*n;
    if(ends[n-1]!==count||off+count*8!==buffer.byteLength)throw Error("Invalid glove binding");
    const packed=new Uint8Array(buffer,off,count*8);
    const local=new Int16Array(buffer,off,count*4);
    const matrices=new Float64Array(25*12);
    const mask=new Uint8Array(n),distal=new Uint8Array(n);
    const tips=new Uint16Array(5);
    const maxima=[0,0,0,0,0];
    for(let i=0,k=0;i<n;i++){
      let max=0;
      for(;k<ends[i];k++){
        const j=packed[8*k],w=packed[8*k+1],id=j?1+Math.floor(j/5):0;
        if(w>max){max=w;mask[i]=id;distal[i]=Number(j===3||j===13||j===18);}
        if([3,8,13,18,23].includes(j)&&w===255&&local[k*4+1]>maxima[id-1]){
          maxima[id-1]=local[k*4+1];
          tips[id-1]=i;
        }
      }
    }

    function matrix(j,p,u,v,w){
      for(let i=0,k=j*12;i<3;i++){
        matrices[k+i]=p[i];
        matrices[k+i+3]=u[i]*(j?.0001:.01);
        matrices[k+i+6]=v[i]*.01;
        matrices[k+i+9]=w[i]*.01;
      }
    }
    function pose(view,s,out){
      const frame=skeleton(view,s),{q,up,across,side}=frame;
      matrix(0,q[0],across,up,side);
      for(let j=1;j<24;j++){
        if(j%5===4)continue;
        const bone=sub(q[j+1],q[j]);
        const u0=unit(cross(bone,j<4?frame.thumbUp:Z));
        const v0=unit(cross(bone,u0));
        // Opposition rotates the leather around the long axis too.
        // Without this twist the web folds back into the base of the thumb.
        const phi=j<4?[0,-1.26,-1.1,-.63][j]*frame.opposition:0;
        const u=add(scale(u0,Math.cos(phi)),scale(v0,Math.sin(phi)));
        const v=add(scale(v0,Math.cos(phi)),scale(u0,-Math.sin(phi)));
        const width=j<5?.93:.95;
        matrix(j,q[j],bone,scale(u,width),scale(v,width));
      }
      const c=frame.centre,m=matrices;
      // Signed gap to the outer sphere at the nearest part of each
      // fingertip pad. At the mouth the soft edge can still be in the
      // bore after the centre of the pad has passed the rim.
      const nearest=[Infinity,Infinity,Infinity];
      const axes=directions.map(n=>rotate(n,Math.sin(s.fingerAngle),Math.cos(s.fingerAngle)));
      for(let i=0,k=0;i<n;i++){
        let x=0,y=0,z=0;
        for(;k<ends[i];k++){
          const j=packed[k*8]*12,a=packed[k*8+1]/255;
          const u=local[k*4+1],v=local[k*4+2],w=local[k*4+3];
          x+=a*(m[j]+m[j+3]*u+m[j+6]*v+m[j+9]*w);
          y+=a*(m[j+1]+m[j+4]*u+m[j+7]*v+m[j+10]*w);
          z+=a*(m[j+2]+m[j+5]*u+m[j+8]*v+m[j+11]*w);
        }
        // Blend the pressure from the cover and the wall across the
        // bevel. Projecting only to the nearest surface lets triangles
        // between two valid vertices cut diagonally through the lip.
        const dx=x-c[0],dy=y-c[1],dz=z-c[2],d2=dx*dx+dy*dy+dz*dz;
        if(d2<(R+2.95)**2){
          const d=Math.sqrt(d2),thumb=mask[i]===1;
          const h=d-R-.45;
          let outward=press(-h);
          if(distal[i]||thumb){
            const n=axes[thumb?0:mask[i]-2];
            const nx=thumb?n[0]:n[0]/cosSide,ny=thumb?n[1]:n[1]/cosSide;
            const axial=dx*nx+dy*ny;
            const rx=dx-axial*nx,ry=dy-axial*ny,rz=thumb?dz:dz-Math.sign(n[2])*offset;
            // Allow for the inner liner and the facets between its vertices.
            const r=Math.sqrt(rx*rx+ry*ry+rz*rz);
            const side=r-(R*Math.sin(thumb?D.thumbHole:D.fingerHole)-.29);
            if(axial>0&&side<7){
              const t=side+h,lip=1-curve(h,-.5,2.5);
              const inner=1-curve(t,0,4),outer=curve(t,-4,0);
              const inside=1-curve(side,4,7);
              const a=inside*inner*lip*press(side+.92*outer)/Math.max(.001,r);
              outward+=inside*(outer*press(-h+.92*inner*lip)-outward);
              x-=a*rx;y-=a*ry;z-=a*rz;
            }
          }
          const b=outward/d;
          x+=dx*b;y+=dy*b;z+=dz*b;
        }
        out[3*i]=x*.001;out[3*i+1]=y*.001;out[3*i+2]=z*.001;
        if(distal[i]){
          const j=mask[i]===1?0:mask[i]-2;
          nearest[j]=Math.min(nearest[j],(x-c[0])**2+(y-c[1])**2+(z-c[2])**2);
        }
      }
      frame.padGap=nearest.map(d=>Math.sqrt(d)-R);
      return frame;
    }
    return {n,pose,mask,tips};
  }
  return {skeleton,bind};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=HandMotion;

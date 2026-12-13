import { binary, artwork } from "./assets.js";

const [mesh, marble]=await Promise.all([binary("cover.bin"), artwork("resin")]);

export function drilledBall(T) {
  const [n,m]=new Uint16Array(mesh,0,2);
  const pts=new Int16Array(mesh,4,3*n), normals=new Int8Array(mesh,4+6*n,3*n);
  const liners=new Uint8Array(mesh,4+9*n,2*n);
  const idx=new Uint16Array(mesh,(5+11*n)&~1,3*m);
  const p=[], normal=[], uv=[], colors=[], index=[], copies=new Map();
  const u=[],v=[];
  for(let i=0;i<n;i++){
    const x=pts[3*i],y=pts[3*i+1],z=pts[3*i+2];
    u.push((Math.atan2(z,-x)/(2*Math.PI)+1)%1);
    v.push(1-Math.acos(y/Math.hypot(x,y,z))/Math.PI);
  }
  for(let i=0;i<idx.length;i+=3){
    const a=u[idx[i]],b=u[idx[i+1]],c=u[idx[i+2]];
    const seam=Math.max(a,b,c)-Math.min(a,b,c)>.5;
    for(let j=i;j<i+3;j++){
      const k=idx[j], wrap=seam && u[k]<.5, key=k+(wrap?n:0);
      if(!copies.has(key)){
        copies.set(key,p.length/3);
        for(let d=0;d<3;d++){
          p.push(pts[3*k+d]*.00001);
          normal.push(normals[3*k+d]/127);
        }
        uv.push(u[k]+(+wrap),v[k]);
        const shade=liners[2*k+1]/255;
        colors.push(1-liners[2*k]/255, shade, shade);
      }
      index.push(copies.get(key));
    }
  }
  const g=new T.BufferGeometry();
  for(const [name,data,size] of [["position",p,3],["normal",normal,3],["color",colors,3],["uv",uv,2]])
    g.setAttribute(name,new T.Float32BufferAttribute(data,size));
  g.setIndex(index);
  return g;
}

// Geometric drilling is local to the grip. Store its rotation with the
// paint so a replay after a layout change restores both at the same time.
export function pourCover(T,look,{axis,grip,grit},venue) {
  const a=new T.Vector3(...grip.palm),b=new T.Vector3(...grip.fingers);
  const align=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(a,b,a.clone().cross(b)));
  const inv=align.clone().invert();
  const pole=new T.Vector3(0,1,0).applyQuaternion(inv);
  const pap=new T.Vector3(...axis).applyQuaternion(inv).normalize();
  const c=document.createElement("canvas"),w=c.width=marble.width,h=c.height=marble.height;
  const ctx=c.getContext("2d",{willReadFrequently:true});
  ctx.drawImage(marble,0,0);
  const img=ctx.getImageData(0,0,w,h),px=img.data;
  const channels=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const base=channels(look.base),swirl=channels(look.swirl);
  const ink=channels(look.accent);
  const palette=new Uint8ClampedArray(3*256);
  for(let i=0;i<256;i++)for(let k=0;k<3;k++){
    const t=i/255, mix=Math.min(1,t*t*.94);
    palette[i*3+k]=(base[k]*(1-mix)*(.36+.73*t)+swirl[k]*mix*.97)+Math.max(0,i-241)*4;
  }
  const cs=[],sn=[];
  for(let i=0;i<w;i++){
    const u=(i+.5)*2*Math.PI/w;
    cs.push(-Math.cos(u));sn.push(Math.sin(u));
  }
  for(let j=0;j<h;j++){
    const t=(j+.5)*Math.PI/h,s=Math.sin(t),y=Math.cos(t);
    for(let i=0;i<w;i++){
      const x=cs[i]*s,z=sn[i]*s,k=4*(j*w+i),value=3*px[k];
      const pin=x*pole.x+y*pole.y+z*pole.z;
      const trail=x*pap.x+y*pap.y+z*pap.z+.205;
      const oil=1-Math.max(0,1-Math.abs(trail)/.042)*(.12+.035*Math.sin(trail*820))*(1-grit/12000);
      for(let d=0;d<3;d++)px[k+d]=pin>.9991?ink[d]:palette[value+d]*oil;
    }
  }
  ctx.putImageData(img,0,0);
  ctx.translate(.764*w,.5*h);
  ctx.textAlign="center";ctx.textBaseline="middle";
  ctx.fillStyle=ctx.strokeStyle=look.accent;
  ctx.globalAlpha=.9;
  ctx.font="italic bold 42px Georgia,serif";
  ctx.fillText(venue.name.split(" ")[0].toUpperCase(),0,0,256);
  ctx.font="bold 14px Arial,sans-serif";
  ctx.fillText("P R O    S E R I E S",0,35);
  ctx.lineWidth=2;
  ctx.beginPath();ctx.ellipse(0,2,146,60,-.22,Math.PI*1.14,Math.PI*1.89);ctx.stroke();
  ctx.beginPath();ctx.ellipse(0,2,146,60,-.22,.14,Math.PI*.67);ctx.stroke();
  ctx.font="14px monospace";ctx.fillText("SL  104  32  68",-.515*w,4);
  const tex=new T.CanvasTexture(c);
  tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=4;tex.wrapS=T.RepeatWrapping;
  tex.userData.align=align;
  return tex;
}

// Shared by the instanced rack, return and neighbouring lanes. Lighter and
// darker bands in the pour pick up the per-instance colour of each ball.
export function spareCover(T){
  const canvas=document.createElement("canvas");
  const w=canvas.width=768,h=canvas.height=384;
  const c=canvas.getContext("2d",{willReadFrequently:true});
  c.drawImage(marble,0,0,w,h);
  const img=c.getImageData(0,0,w,h),p=img.data;
  for(let i=0;i<p.length;i+=4){
    const t=94+.70*p[i];
    p[i]=p[i+1]=p[i+2]=t;
  }
  c.putImageData(img,0,0);
  for(const [x,y,r] of [[.222,.411,13],[.277,.411,13],[.25,.573,16]]){
    const bore=c.createRadialGradient(w*x,h*y,1,w*x,h*y,r);
    for(const [k,col] of [[0,"#020202"],[.79,"#101010"],[.89,"#383838"],[.98,"#eeeeee"],[1,"#dddddd"]])bore.addColorStop(k,col);
    c.fillStyle=bore;c.beginPath();c.arc(w*x,h*y,r,0,Math.PI*2);c.fill();
  }
  c.fillStyle=c.strokeStyle="#fbfbfb";
  c.lineWidth=2;c.textAlign="center";c.font="900 16px Arial";
  c.beginPath();c.ellipse(.746*w,.492*h,54,22,-.08,0,2*Math.PI);c.stroke();
  c.fillText("HOUSE",.746*w,.507*h);
  const t=new T.CanvasTexture(canvas);
  t.colorSpace=T.SRGBColorSpace;t.wrapS=T.RepeatWrapping;
  return t;
}

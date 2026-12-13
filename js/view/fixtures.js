import { venue } from "./venue.js";

// Physical recesses, wiring covers, grilles and wall fittings. All share the
// room's static batches, including the diffusers and metal trim.
export function fixtures(T,b,box,matte,satin,glow,half,top,back,mask,pitch) {
  const C=x=>new T.Color(x);
  const dark=C(0x222321),bronze=C(venue.trim),steel=C(0x8a8782),body=C(venue.fascia);
  function block(w,h,d,x,y,z,tint=body,m=matte){
    b.place(box(w,h,d),m,x,y,z,0,0,0,tint);
  }
  // A suspended bulkhead encloses the score monitor wiring.
  block(half*2,.206,1.01,0,top-.104,-3.30);
  block(half*2,.03,1.08,0,top-.211,-3.30,dark,satin);
  block(half*2,.032,.044,0,top-.173,-2.787,bronze,satin);
  block(half*2,.011,.042,0,top-.19,-2.788,C(venue.cove),glow);
  for(let i=-2;i<=2;i++) {
    const x=i*pitch;
    for(const z of [1.4,3.8,6.6,9.]){
      // The flush luminous panel itself is part of the main ceiling batch.
      block(1.09,.026,.384,x,top-.011,z,steel,satin);
      block(1.037,.029,.331,x,top-.018,z,dark);
    }
    for(let z=-5.2;z>-16;z-=2.6) {
      block(.82,.04,.278,x,top-.101,z,dark);
      block(.74,.011,.219,x,top-.124,z,steel,satin);
      for(const s of [-1,1])block(.025,.028,.21,x+s*.349,top-.127,z,body,satin);
    }
  }
  for(const side of [-1,1]){
    for(const z of [2.55,5.26,7.8,-6.41,-13.97]){
      const x=side*2.58;
      block(.59,.032,.58,x,top-.015,z,steel,satin);
      block(.54,.019,.53,x,top-.032,z,dark);
      for(let k=0;k<4;k++){
        const n=.446-.103*k;
        block(n,.008,n,x,top-.044-.01*k,z,steel,satin);
        block(n-.036,.01,n-.036,x,top-.048-.01*k,z,dark);
      }
    }
    // Shallow pilasters conceal the ends of the wall panels.
    for(let i=0;i<8;i++){
      const z=-15+3.2*i,x=side*(half-.068);
      block(.089,top,.294,x,top/2,z,body);
      block(.053,.944,.352,x-side*.043,.48,z,C(venue.rail));
      block(.094,.063,.346,x-side*.025,.964,z,bronze,satin);
      block(.139,.165,.438,x,top-.11,z,body);
      block(.122,.507,.217,x-side*.074,1.78,z,dark);
      const lamp=new T.CylinderGeometry(.081,.081,.392,12);
      const ring=new T.CylinderGeometry(.092,.092,.035,12);
      b.place(lamp,glow,x-side*.154,1.78,z,0,0,0,C(venue.lamp));
      for(const y of [1.576,1.984])b.place(ring,satin,x-side*.154,y,z,0,0,0,bronze);
      for(const s of [-1,1])block(.007,.407,.01,x-side*.21,1.78,z+s*.054,bronze,satin);
    }
    // Slatted end panels and a small PA cabinet at each end of the fascia.
    for(const z of [-3.23,5.4]){
      const x=side*(half-.42);
      block(.36,.125,.37,x,top-.073,z,dark);
      block(.29,.44,.3,x,top-.322,z,C(0x343538));
      block(.267,.413,.016,x,top-.321,z+.155,dark);
      for(const y of [top-.244,top-.407]){
        const speaker=new T.CylinderGeometry(.084,.084,.02,14);
        b.place(speaker,matte,x,y,z+.167,Math.PI/2,0,0,C(0x0a0a0a));
      }
    }
    block(.086,.086,back-mask,side*(half-.087),3.16,(back+mask)/2,body);
  }
}

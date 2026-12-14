/*
 * Illustrative attachment paths for the desktop Release Lab. All offsets
 * are in the moving anatomical frames in arm-anatomy.js. Paths are drawn
 * in millimetres and resampled independently at the requested instant.
 * The study's loads modulate the muscle contours. Nothing feeds back into
 * the release solver and these bulges are not measured muscle forces.
 */
const ArmTissue=(()=>{
  "use strict";
  const A=typeof module!=="undefined"&&module.exports?require("./arm-anatomy.js"):ArmAnatomy;
  const {add,sub,scale,mix,dot,unit,cross,length,project,carry}=A.math;
  const tendon=(p,width=1.5,depth=1)=>[p,width,depth,1];
  const belly=(p,width,depth,fade=0)=>[p,width,depth,fade];
  const clamp=x=>Math.min(1,Math.max(0,x));

  function routes(state,s,path){
    const {axes,hand,elbow,radial,pronation}=state;
    const {q,across,up,side}=hand;
    const palm=axes[4].at;
    const at=(j,f,x=0,z=0)=>axes[j].at(f,x,z);
    const upper=axes[26].at;
    // Coordinates along the interosseous space. Dorsal and ulnar offsets
    // rotate from wrist to elbow, keeping insertions with their own bone.
    const fore=(h,x,z)=>{
      const f=clamp(h/256),turn=(-Math.PI/2-pronation)*f;
      const c=Math.cos(turn),k=Math.sin(turn);
      const centre=mix(q[0],elbow,f);
      return add(centre,add(scale(radial.x,c*x+k*z),scale(radial.z,c*z-k*x)));
    };
    const lateral=upper(23,2,-1),medial=upper(-22,1,-3);
    const thumb=Math.tanh(s.drag/55),load=Math.tanh(s.pull/165);
    const curled=1-dot(unit(axes[11].x),unit(axes[12].x));
    const flexion=1+.12*load+.08*curled;
    // FPL passes on the palm side through the carpal tunnel. EPL turns
    // around the dorsal tubercle of the radius. Both continue beyond the
    // interphalangeal joint, unlike EPB which ends on the nearer phalanx.
    path("Flexor pollicis longus",1,radial.x,
      tendon(fore(198,-4,-8),5,3),
      belly(fore(166,-15,-12),8,6,.19),
      belly(fore(122,-18,-15),9,8+1.6*thumb),
      belly(fore(80,-18,-15),6.5,5.5+thumb,.14),
      tendon(fore(43,-16,-11),2.4,1.8),
      tendon(fore(11,-13,-9),2,1.45),tendon(palm(-15,-10,-9),2,1.4),
      tendon(palm(-22.5,-23,-12.7),1.94,1.35),
      tendon(at(1,.29,-5.5,-3.5),2.1,1.35),tendon(at(1,.74,-5.2,-1),1.9,1.5),
      tendon(at(2,.05,-6.55),1.85,1.5),tendon(at(2,.47,-5.35),1.8,1.4),
      tendon(at(2,.9,-4.55),1.75,1.3),tendon(at(3,.15,-4.38),1.7,1.2),
      tendon(at(3,.29,-3.4,-.3),1.45,.78));
    path("Extensor pollicis longus",2,radial.x,
      tendon(axes[25].at(-8,167,24),4,2.1),belly(axes[25].at(-4,128,25.5),7,5.5,.13),
      belly(axes[25].at(-1,87,21.7),6.3,5.5),belly(fore(78,16,1),4.8,3.6,.28),
      tendon(fore(45,13,-5),1.75,1.22),tendon(fore(21,15,-8),1.55,1.1),
      tendon(fore(11,14,-10),1.5,1.08),tendon(axes[0].at(7.3,-8.8,-22.6),1.54,1.1),
      tendon(palm(-16,-12,-25),1.6,1.1),
      tendon(at(1,.18,7.4,2.7),1.65,1.1),tendon(at(1,.7,6.7,1.1),1.85,1.12),
      tendon(at(2,.03,7.25),2.3,1.15),tendon(at(2,.57,5.45),2.35,.8),
      tendon(at(2,.97,5.11),2.5,.76),tendon(at(3,.15,4.5),2.5,.7),
      tendon(at(3,.3,2.06,-.2),1.96,.64));
    path("Abductor pollicis longus",3,radial.x,
      tendon(fore(193,9,6),4,1.8),belly(fore(157,14,-4),8,6,.16),
      belly(fore(118,16,-12),7.4,6.3),belly(fore(84,12,-21),6.5,5,.08),
      tendon(fore(46,4,-27),2.45,1.6),tendon(fore(17,-1,-29),2.3,1.5),
      tendon(palm(-7,-10,-28),2.6,1.38),tendon(at(1,.15,1,4),3,1));
    path("Extensor pollicis brevis",3,radial.x,
      tendon(fore(142,11,-11),3,1.5),belly(fore(106,19,-13),6.3,5),
      belly(fore(80,17,-20),5,4.4,.1),tendon(fore(42,9,-26),1.6,1.2),
      tendon(fore(16,4,-29),1.45,1.1),tendon(palm(-3,-12,-29),1.45,1.05),
      tendon(at(1,.38,5,6),1.5,1.1),tendon(at(1,.92,5.7,4.2),1.7,.96),
      tendon(at(2,.23,3.5,2.55),2.2,.65));

    // The thenar eminence changes shape as the first ray comes out
    // of opposition. Its deep adductor spans the thumb-index web.
    const thenar=hand.opposition*1.9+thumb;
    path("Opponens pollicis",3,hand.side,
      tendon(palm(-11,-24,-19),4,1.8),belly(palm(-19,-35,-23),8.4,6.1,.12),
      belly(at(1,.38,-6,3.4),8,5+thenar),belly(at(1,.68,-4,4.1),6,4.1,.13),
      tendon(at(1,.85,-2,3),3,1.2));
    path("Flexor pollicis brevis",3,hand.across,
      tendon(palm(-13,-19,-7),3,1.35),belly(palm(-20,-34,-10),8,6.4,.17),
      belly(at(1,.44,-10,-3),8.8,6.8+thenar),
      belly(at(1,.84,-9,-2),6,4,.16),tendon(at(2,.2,-4,1),2.8,1.3));
    path("Abductor pollicis brevis",3,hand.side,
      tendon(palm(-11,-8,-16),3.9,1.1),belly(mix(palm(-20,-28,-26),at(1,.26,-6,5),.42),8,4.9,.16),
      belly(at(1,.45,-6,6),7.8+thenar,5.8),belly(at(1,.78,-4,6),6.4,4.4,.12),
      tendon(at(2,.2,-2,5),3.8,1.3));
    path("Adductor pollicis",3,across,
      tendon(at(10,.21,-4,0),8,1.7),belly(at(10,.42,-8,-4),12,4,.15),
      belly(mix(at(10,.6,-14,-6),at(1,.85,-6,-5),.45),12+thumb,6.4),
      belly(at(1,.83,-8,-6),6,3.7,.11),tendon(at(2,.2,-3,-4),2,1.2));

    // Common extensor belly and deep digital flexor. Each tendon then
    // follows one moving ray. The extensor hood divides into a central
    // insertion and two lateral bands, which meet at the distal joint.
    path("Extensor digitorum",4,radial.x,
      tendon(lateral,5,2),belly(fore(222,15,-12),11,8,.24),
      belly(fore(180,26,-5),16,11),belly(fore(137,25,-2),14.5,9),
      belly(fore(99,20,2),12,6,.38),tendon(fore(70,17,2),9.6,1.6));
    path("Flexor digitorum profundus",4,radial.x,
      tendon(fore(226,0,10),6,2),belly(fore(198,-12,8),12,8,.1),
      belly(fore(152,-15,3),13.5,9.5*flexion),belly(fore(116,-13,4),11,8*flexion),
      belly(fore(81,-11,2),8,5,.21),tendon(fore(64,-10,1),6,2.6));
    const fingers=["Index","Middle","Ring","Little"];
    for(let i=0;i<4;i++){
      const k=5*(i+1),j=k+1,u=i-1.5,z=u*5.55;
      const size=[.97,1,.92,.8][i],name=fingers[i];
      const pull=Math.tanh((i===1?s.middle:i===2?s.ring:0)/87);
      const d=(ax,t,x,b=0)=>at(ax,t,size*x,size*b);
      const flex=(ax,t,x,b=0,w=1.92,h=1.35)=>tendon(d(ax,t,-x,b),w*size,h*size);
      const ext=(ax,t,x,b=0,w=1.86,h=.96)=>tendon(d(ax,t,x,b),w*size,h*size);
      path(name+" deep flexor",5,radial.x,
        belly(fore(122,-14,z+2),3.4,3.7+pull,.19),
        belly(fore(94,-12,z),3.7,3.1+pull,.25),tendon(fore(56,-11,z*.8),2,1.68),
        tendon(fore(13,-11,z*.83),2,1.5),tendon(palm(-12,-14,z*.91),2,1.4),
        flex(k,.23,9),flex(k,.65,9),flex(k,.9,9.5),
        flex(j,.09,9),flex(j,.5,6.85),flex(j,.9,6.45),
        flex(j+1,.12,5.95),flex(j+1,.6,5.2),flex(j+1,.87,4.8,0,1.54,1.06),
        flex(j+2,.16,4.05,0,1.5,.96),flex(j+2,.29,2.02,0,1.3,.74));
      path(name+" superficial flexor",5,radial.x,
        tendon(medial,3.4,2.1),belly(fore(211,-20,z+6),5.8,6,.22),
        belly(fore(167,-28,z*1.5),6.6,9.5*flexion+pull),
        belly(fore(130,-26,z*1.32),5.8,8+pull),belly(fore(94,-20,z),4.4,5.3,.09),
        tendon(fore(59,-17,z),2.3,1.7),tendon(fore(17,-15,z*.86),2.3,1.6),
        tendon(palm(-16,-19,z),2.28,1.57),flex(k,.36,12,0,2.4),
        flex(k,.79,12.2,0,2.6),flex(j,.07,11.2,0,2.85),flex(j,.31,9.2,0,2.8));
      path(name+" extensor",5,radial.x,
        belly(fore(126,24,z),4.4,4.5,.18),belly(fore(96,20,z),3.75,3.3,.45),
        tendon(fore(67,17,z),1.97,1.1),tendon(fore(25,16,z),1.8,1.06),
        tendon(palm(12,-3,z*1.22),1.85,1.04),ext(k,.08,8),
        ext(k,.46,7.65),ext(k,.88,8.9,0,2.58),ext(j,.015,9.45,0,3.9),
        ext(j,.2,7.6,0,4.5),ext(j,.45,6.07,0,3.2),
        ext(j,.77,5.94,0,2.2),ext(j,.97,6.2,0,2),
        ext(j+1,.12,5.5,0,2),ext(j+1,.28,2.18,0,1.87,.74));
      for(const sign of [-1,1]){
        path(name+" flexor slip",5,axes[j].y,
          flex(j,.27,9,sign,1.65,.87),flex(j,.56,6.68,sign*2.9,1.45,.92),
          flex(j,.87,5.55,sign*3.3,1.25,.81),flex(j+1,.12,4.41,sign*3.5,1.17,.72),
          flex(j+1,.39,1.86,sign*2.47,1.18,.79));
        path(name+" lateral band",5,axes[j].y,
          ext(j,.11,7.9,sign*2.95,1.26,.7),ext(j,.43,4,sign*4.9,1.35,.68),
          ext(j,.92,2.7,sign*5.84,1.24,.6),ext(j+1,.24,3.82,sign*4.04,1.18,.71),
          ext(j+1,.68,4.25,sign*2.1,1.12,.55),ext(j+1,.98,4.57,sign*.85,1.15,.7),
          ext(j+2,.28,1.06,sign*.41,1.05,.65));
      }
      path(name+" lumbrical",6,across,
        tendon(palm(-13,-25,z-2),2,.9),belly(d(k,.34,-10,-5),3.7,3.2),
        belly(d(k,.72,-8.2,-7.5),4.44,3.2),belly(d(k,1,-4,-8.4),3.3,2.1,.2),
        tendon(d(j,.27,0,-6.5),1.5,.8),ext(j,.49,3.55,-5,1.2,.68));
    }

    // Broad muscle bellies fill the web spaces between adjacent rays.
    for(let i=0;i<4;i++){
      const j=5*(i+1),k=i===0?1:j-5;
      const a=(u,h)=>mix(at(k,u,h),at(j,u,h),i===0?.69:.5);
      const index=i===0?6:i===1?11:i===2?11:16;
      const edge=i<2?-1:1;
      path("Dorsal interosseous "+(i+1),6,across,
        tendon(a(.1,-.5),3.1,2.2),belly(a(.33,.26),6,5,.13),
        belly(a(.64,.65),i?6.9:10,6.4),belly(a(.88,1.7),i?5.2:8,4.7,.08),
        tendon(at(index,.09,1,7*edge),2.8,1.45),tendon(at(index,.28,2.4,5.42*edge),2.3,1.1));
    }
    path("Abductor digiti minimi",6,across,
      tendon(palm(-13,-10,15),3.8,1.5),belly(at(20,.12,-4,7),5,4.8,.24),
      belly(at(20,.51,-5,8.6),7.1,6.5),belly(at(20,.85,-4,8),6.4,4.4,.1),
      tendon(at(21,.19,-2,5.7),2,1.3));
    path("Opponens digiti minimi",6,across,
      tendon(palm(-12,-18,9),3.3,1.6),belly(at(20,.13,-7,-2),6,5,.12),
      belly(at(20,.45,-9,1),8,5.8),belly(at(20,.8,-6.2,3),6.8,4,.18),
      tendon(at(20,.95,-3.2,4),3,1.3));

    // Pulley bands retain each deep flexor against its phalanges.
    // They end at the margins of the bone rather than encircling the
    // extensor apparatus on the back of the digit.
    function pulley(label,j,t,width,x,z){
      const band=(u,v,k=1)=>tendon(at(j,t,u*x,v*z),width*k,.46);
      path(label,8,axes[j].z,band(-.03,-.52,.71),band(-.4,-.84),
        band(-.81,-.7),band(-1,-.27),band(-1,.27),band(-.81,.7),
        band(-.4,.84),band(-.03,.52,.71));
    }
    pulley("Thumb pulley",2,.24,3,8.25,8);
    pulley("Thumb oblique pulley",2,.66,2.63,6.77,6.88);
    for(let i=0;i<4;i++){
      const j=6+i*5,scale=[.98,1,.91,.82][i];
      pulley(fingers[i]+" A2 pulley",j,.48,5.5*scale,9.22*scale,7.7*scale);
      pulley(fingers[i]+" A4 pulley",j+1,.46,3.3*scale,6.92*scale,6.32*scale);
    }
    path("Extensor retinaculum",8,radial.z,
      tendon(fore(34,-3,-21),6,1.1),tendon(fore(34,3,-29),7.4,.86),
      tendon(fore(30,13,-24),8.3,.8),tendon(fore(26,17,-12),8.5,.92),
      tendon(fore(21,18.4,0),8,.99),tendon(fore(19,15.8,14),7.5,.98),
      tendon(fore(16,9,24),7.4,.77),tendon(fore(14,2,25),6.4,.79),
      tendon(fore(12,-3,19),5,.79));
    path("Flexor retinaculum",8,axes[4].z,
      tendon(palm(-10,-10,-16),5.6,1.5),tendon(palm(-16,-12,-16),8,.89),
      tendon(palm(-18,-13,-7),9,.93),tendon(palm(-18,-15,4),8.4,.86),
      tendon(palm(-17,-13,14),6.5,.91),tendon(palm(-13,-11,17),5,.94));

    // The two broad origins of the first dorsal interosseous meet
    // along the radial side of the proximal index phalanx.
    path("First dorsal interosseous, radial head",6,side,
      tendon(at(1,.25,-2,4),5,2),belly(at(1,.5,-5,4.7),10,3.7,.22),
      belly(mix(at(1,.76,-6,3),at(5,.67,-5,-6),.43),12,5.1),
      belly(at(5,.77,-4,-7),6.8,4.7,.15),tendon(at(6,.15,1,-5),3,1.5));

    // Wrist stabilisers run on either side of the long digital tendons.
    path("Flexor carpi radialis",4,radial.x,
      tendon(medial,4,2),belly(fore(218,-18,3),9,7,.32),
      belly(fore(184,-27,-11),10.5,8.5*flexion),belly(fore(139,-27,-19),9,7),
      belly(fore(97,-21,-22),6,5.5,.23),tendon(fore(54,-17,-21),2.8,1.9),
      tendon(fore(12,-14,-18),2.6,1.67),tendon(palm(-11,-15,-17),2.5,1.75),
      tendon(at(5,.08,-3,0),3.6,1.1));
    path("Flexor carpi ulnaris",4,radial.x,
      tendon(medial,5,2.7),belly(fore(225,-14,17),9,8,.21),
      belly(fore(167,-21,23),12,9.5*flexion),belly(fore(122,-18,25),10,9),
      belly(fore(83,-12,24),7,6,.3),tendon(fore(45,-10,22),3.5,2.16),
      tendon(fore(13,-12,18),3.8,2.3),tendon(palm(-13,-12,16),4,1.8));
    path("Extensor carpi ulnaris",4,radial.x,
      tendon(lateral,5,2),belly(fore(219,22,6),8.5,6.4,.17),
      belly(fore(174,22,17),10,9),belly(fore(115,15,22),9,7.8),
      belly(fore(79,10,24),6,5.5,.23),tendon(fore(40,7,24),2.8,2),
      tendon(fore(15,5,22),2.84,1.92),tendon(at(20,.08,3.6,3.4),3.7,1.5));
    path("Extensor carpi radialis longus",4,radial.z,
      tendon(upper(18,48,0),5.1,2),belly(fore(251,7,-25),9,7,.18),
      belly(fore(213,13,-30),11.3,9.5),belly(fore(166,16,-28),11,8.6),
      belly(fore(123,13,-25),7,5.5,.28),tendon(fore(70,12,-21),2.5,1.66),
      tendon(fore(27,12,-18),2.25,1.5),tendon(palm(9,-4,-18),2.3,1.57),
      tendon(at(5,.08,4.7,-1),3.1,1.6));
    path("Extensor carpi radialis brevis",4,radial.x,
      tendon(lateral,5,2),belly(fore(222,18,-22),9,7,.21),
      belly(fore(182,24,-17),10.3,8.9),belly(fore(137,21,-16),8,7),
      belly(fore(103,16,-13),5,5,.32),tendon(fore(55,14,-13),2.4,1.6),
      tendon(fore(15,13,-14),2.3,1.46),tendon(at(10,.06,5,-1),2.85,1.35));
    path("Brachioradialis",4,radial.z,
      tendon(upper(24,87,0),6,2),belly(upper(29,48,-7),9,6.8,.25),
      belly(fore(245,-10,-31),14,9),belly(fore(201,-8,-34),16.8,11),
      belly(fore(157,-7,-34),13.4,10),belly(fore(109,-6,-29),8,5.7,.29),
      tendon(fore(66,-4,-29),4.35,1.95),tendon(fore(23,-5,-25),3.7,1.5));
    path("Pronator teres",4,radial.x,
      tendon(medial,5,2),belly(fore(229,-18,5),8,6,.23),
      belly(fore(204,-23,-5),10.4,9),belly(fore(170,-19,-17),9.4,8),
      tendon(fore(129,-6,-24),4,1.75));
    path("Pronator quadratus",4,radial.x,
      tendon(fore(46,-5,13),9,2.8),belly(fore(44,-10,4),15,4.2),
      belly(fore(40,-11,-7),15,4.3),tendon(fore(38,-7,-18),8,2.4));

    // Elbow and upper arm. The two heads of biceps converge on the
    // proximal radius. Triceps attaches on the back of the proximal ulna.
    const contraction=clamp(state.bend/.55);
    const upperPoint=(t,d,z)=>upper(t*45+d,t*287,z);
    for(const side of [-1,1]){
      path(side<0?"Biceps, short head":"Biceps, long head",7,axes[26].z,
        tendon(upperPoint(.995,side*12,-9),5.2,2.1),
        belly(upperPoint(.84,side*12,-22),11,9,.3),
        belly(upperPoint(.61,side*12,-27),15,14+contraction*4),
        belly(upperPoint(.39,side*11,-28),14,15+contraction*4),
        belly(upperPoint(.22,side*8,-25),10.2,9.3,.16),
        tendon(upper(5+side*2.5,5,-19),3.45,2.5),
        tendon(fore(218,-6,-15),2.8,1.7));
    }
    path("Brachialis",7,axes[26].z,
      tendon(upperPoint(.64,0,-4),12,4),belly(upperPoint(.45,1,-10),19,9,.1),
      belly(upperPoint(.25,0,-14),20,10.4),belly(upper(0,26,-14),16,8,.22),
      tendon(fore(232,-5,2),6.7,2.6));
    for(const j of [-1,0,1]){
      path(["Triceps, long head","Triceps, medial head","Triceps, lateral head"][j+1],7,axes[26].z,
        tendon(upperPoint(j===1?.76:.94,j*12,9),6,2.6),
        belly(upperPoint(.67,j*14,18),11,10,.11),
        belly(upperPoint(.49,j*14.7,j?18:26),13,14),belly(upperPoint(.32,j*15,j?15:23),12,13),
        belly(upperPoint(.17,j*11,j?13:21),9,8,.41),
        tendon(upper(j*5,9,22),6.7,2.7),tendon(fore(245,19,0),5,2));
    }
    path("Deltoid",7,axes[26].x,
      tendon(upperPoint(1,-4,-3),13,8),belly(upperPoint(.99,16,0),22,14,.19),
      belly(upperPoint(.9,23,0),29,17),belly(upperPoint(.75,23,-2),24,17),
      belly(upperPoint(.6,18,-1),14,9,.22),tendon(upperPoint(.53,7,0),5.3,3));
  }

  // Hermite centreline with short tangents at tight bends. A large
  // change in segment length (e.g. across a flexed joint) cannot pull
  // the interpolant far beyond the two guides.
  function section(a,b,ta,tb,u){
    const r=u*u*(3-2*u);
    return add(mix(a,b,r),add(scale(ta,u*(1-u)**2),scale(tb,u*u*(u-1))));
  }
  function create(live=false){
    const steps=live?2:4;
    let built=false;
    const mesh={names:[],spans:[]};
    function layout(items){
      const index=[];
      let start=0;
      items.forEach(({label,group,controls},owner)=>{
        const rings=steps*(controls.length-1)+1;
        const sides=live?7:group===5?10:group===6?12:16;
        const first=index.length;
        for(let i=1;i<rings;i++)for(let j=0;j<sides;j++){
          const a=start+(i-1)*sides+j,b=start+(i-1)*sides+(j+1)%sides;
          index.push(a,b,a+sides,a+sides,b,b+sides);
        }
        const last=start+(rings-1)*sides;
        for(let j=2;j<sides;j++)index.push(start,start+j,start+j-1,last,last+j-1,last+j);
        mesh.spans.push({owner,start,sides,rings,group,first,count:index.length-first});
        mesh.names.push(label);start+=rings*sides;
      });
      if(start>65535)throw Error("Arm surface exceeds index range");
      mesh.index=new Uint16Array(index);
      mesh.position=new Float32Array(start*3);
      mesh.fibre=new Float32Array(start*4);
      mesh.owner=new Uint8Array(start);
      mesh.paths=[];
      for(const {owner,start,sides,rings} of mesh.spans){
        for(let i=0;i<rings*sides;i++){
          const angle=Math.PI*2*(i%sides)/sides;
          mesh.fibre[4*(start+i)]=Math.cos(angle);
          mesh.fibre[4*(start+i)+1]=Math.sin(angle);
          mesh.owner[start+i]=owner;
        }
      }
      built=true;
    }
    function smoothWidth(points,j,k,u){
      const a=points[j][k],b=points[j+1][k],d=b-a;
      const before=j>0?a-points[j-1][k]:d;
      const after=j+2<points.length?points[j+2][k]-b:d;
      const left=d*before>0?2*d*before/(d+before):0;
      const right=d*after>0?2*d*after/(d+after):0;
      return a+d*u*u*(3-2*u)+left*u*(1-u)**2-right*u*u*(1-u);
    }
    // Each thumb tendon has a fixed length from its distal insertion
    // to the muscle-tendon junction. A changing route slides the tendon
    // under its guides. Scale both belly radii by the square root of the
    // length ratio (constant-volume approximation). Reference lengths in
    // mm are fitted to the unmirrored model during the lift.
    const thumbUnits=[{belly:122,cord:172},{belly:107,cord:193}];
    function strand({controls,normal},{start,sides,rings,owner}){
      const {position,fibre}=mesh;
      const guides=controls.map(c=>c[0]);
      const tangents=guides.map((p,i)=>{
        const a=guides[i-1],b=guides[i+1];
        if(!a)return sub(b,p);
        if(!b)return sub(p,a);
        const slope=sub(b,a);
        const reach=1.18*Math.min(length(sub(p,a)),length(sub(b,p)));
        return scale(slope,Math.min(.5,reach/Math.max(.001,length(slope))));
      });
      const centres=[];
      for(let i=0;i<rings;i++){
        const j=Math.min(controls.length-2,Math.floor(i/steps));
        centres.push(section(guides[j],guides[j+1],tangents[j],tangents[j+1],i/steps-j));
      }
      const distance=[0];
      for(let i=1;i<rings;i++)distance[i]=distance[i-1]+length(sub(centres[i],centres[i-1]));
      const arc=distance[rings-1];
      const model=thumbUnits[owner];
      const muscle=model?arc-model.cord:0;
      let old,thin,segment=0;
      for(let i=0;i<rings;i++){
        const p=centres[i],after=centres[Math.min(i+1,rings-1)],before=centres[Math.max(0,i-1)];
        const delta=sub(after,before);
        const axis=length(delta)>.001?unit(delta):old||[1,0,0];
        if(!old||dot(axis,old)<-.97){
          const out=project(normal,axis);
          thin=length(out)>.01?unit(out):unit(cross(axis,Math.abs(axis[1])>.9?[1,0,0]:[0,1,0]));
        }else thin=carry(thin,old,axis);
        const wide=cross(axis,thin);
        old=axis;
        // Advect the fibre texture with the insertion. Move the belly
        // taper over the centreline without moving its skeletal guides.
        let coordinate=distance[i],profile=i,stretch=1;
        if(model){
          coordinate=coordinate<muscle?coordinate*model.belly/muscle:coordinate+model.belly-muscle;
          const f=clamp((distance[i]-model.belly-20)/42);
          const d=coordinate+(distance[i]-coordinate)*f*f*(3-2*f);
          while(segment<controls.length-2&&distance[(segment+1)*steps]<d)segment++;
          const first=distance[segment*steps],last=distance[(segment+1)*steps];
          profile=steps*(segment+clamp((d-first)/(last-first)));
          stretch=Math.sqrt(model.belly/muscle);
        }
        const j=Math.min(controls.length-2,Math.floor(profile/steps)),u=profile/steps-j;
        const a=controls[j],b=controls[j+1];
        const x=smoothWidth(controls,j,1,u),y=smoothWidth(controls,j,2,u);
        const shade=a[3]+(b[3]-a[3])*u;
        const size=stretch+(1-stretch)*shade;
        for(let k=start+i*sides;k<start+(i+1)*sides;k++){
          const dx=size*y*fibre[4*k],dy=size*x*fibre[4*k+1];
          for(let m=0;m<3;m++)position[3*k+m]=.001*(p[m]+dx*thin[m]+dy*wide[m]);
          fibre[4*k+2]=coordinate;
          fibre[4*k+3]=shade;
        }
      }
      mesh.paths[owner]={guides,centres,arc,muscle};
    }
    function pose(state,s){
      const paths=[];
      routes(state,s,(label,group,normal,...controls)=>paths.push({label,group,normal,controls}));
      if(!built)layout(paths);
      paths.forEach((p,i)=>strand(p,mesh.spans[i]));
      return mesh;
    }
    mesh.pose=pose;
    return mesh;
  }
  return {create};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=ArmTissue;

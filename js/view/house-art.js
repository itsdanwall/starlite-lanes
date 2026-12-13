import { venue, boulevard, melody } from "./venue.js";
// Starlite's painted wall panels and baked light spill. Canvas coordinates
// here run in metres so the lamps, glow and trim line up in the room.
const [coral, mint, amber, ivory] = venue.colors;

function pool(c, x, y, rx, ry, color, strength = 1) {
  c.save();
  c.translate(x, y); c.scale(rx, ry);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, color); g.addColorStop(1, color + "00");
  c.globalAlpha = strength; c.globalCompositeOperation = "lighter";
  c.fillStyle = g; c.fillRect(-1, -1, 2, 2); c.restore();
}

function star(c, x, y, r, color) {
  c.save(); c.translate(x, y); c.scale(r, r);
  c.fillStyle = color; c.beginPath(); c.moveTo(0, -1.4);
  for (let i = 0; i < 4; i++) {
    c.quadraticCurveTo(0, 0, 1, 0);
    c.rotate(Math.PI / 2);
  }
  c.fill(); c.restore();
}

// A separate strip for each wall allows lettering to read correctly when
// the same architecture is approached from opposite ends of the room.
export function houseArt(texture,front,back,width,height,pitch) {
  const length=back-front;
  let seed=19231;
  const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  function tooth(c,w,h,strength){
    const image=c.getImageData(0,0,w,h),p=image.data;
    for(let i=0;i<p.length;i+=4){
      const delta=(rnd()-.48)*strength-(rnd()<.016?strength*1.55:0);
      for(let k=0;k<3;k++)p[i+k]+=delta;
    }
    c.putImageData(image,0,0);
  }
  const wall=texture(4096,896,(c,w,h)=>{
    const L=length*100;
    for(const side of [-1,1]){
      c.save();c.translate(0,side<0?0:h/2);c.scale(w/L,h/660);
      const at=z=>(side<0?back-z:z-front)*100;
      c.fillStyle=venue.wall;c.fillRect(0,0,L,330);
      // Painted wall panels, a continuous hardwood chair rail and kickboard.
      for(let x=0;x<L;x+=60){
        c.fillStyle="#00000013";c.fillRect(x,0,.75,234);
        c.fillStyle="#ffffff15";c.fillRect(x+.75,0,.45,234);
      }
      c.fillStyle=boulevard?"#244168":melody?"#664256":"#422c20";c.fillRect(0,234,L,96);
      for(let x=0;x<L;x+=10.6){
        c.fillStyle=boulevard?"#325986":melody?"#804c61":"#845135";
        c.fillRect(x,236,9.9,84);
        c.globalAlpha=.33*rnd();
        c.fillStyle="#130801";c.fillRect(x,235,10.4,85);c.globalAlpha=1;
        for(let i=0;i<10;i++){
          c.fillStyle=i%3?"#240d061c":"#ffbe9825";c.fillRect(x+rnd()*10,237+rnd()*22,.51,39+rnd()*26);
        }
      }
      c.fillStyle="#272326";c.fillRect(0,320,L,10);
      c.fillStyle="#00000052";c.fillRect(0,232,L,8);
      if(boulevard){
        c.fillStyle="#213f73";c.fillRect(0,202,L,4);
        c.fillStyle="#235487";c.fillRect(0,209,L,13);
      }else if(melody){
        c.fillStyle="#ebd8be";c.fillRect(0,213,L,10);
        for(let x=0;x<L;x+=10)for(let j=0;j<2;j++){
          c.fillStyle="#351e2b";c.fillRect(x+j*5,213+j*5,5,5);
        }
        c.fillStyle="#ad283a";c.fillRect(0,204,L,5);
      }else{
        for(const [k,ink] of ["#a64034","#dc923d","#e3ca89"].entries()){
          c.fillStyle=ink;c.fillRect(0,207+k*6,L,4.6);
        }
        for(const z of [-13.4,-7,-.6,5.8]){
          const x=at(z);
          for(let i=-3;i<=3;i++)star(c,x+i*23,85+i*4,Math.abs(i)===0?17:5,ivory);
        }
      }
      const words=(x,y,label,size,width,ink,script)=>{
        c.fillStyle=ink;c.textBaseline="middle";c.textAlign="center";
        c.font=script?"italic 900 "+size+"px Georgia,serif":"900 "+size+"px Arial,sans-serif";
        c.fillText(label,x,y,width);
      };
      if(boulevard){
        words(at(-10.2),84,"Welcome to",37,224,"#2f3748",true);
        words(at(-10.2),134,"BOULEVARD BOWL",39,276,"#15528b");
        words(at(-.6),120,"S C H E N E C T A D Y",32,268,"#254575");
      }else if(melody){
        for(const z of [-10.2,-.6]){
          const x=at(z);
          c.fillStyle="#272427";c.fillRect(x-126,65,252,88);
          c.fillStyle="#dba046";c.fillRect(x-126,65,252,4);
          words(x,100,"MELODY  LANES",30,226,"#ffdd59");
          words(x,131,"S U N S E T    P A R K",11,205,"#f9edd1");
        }
      }else{
        for(const z of [-10.2,-.6]){
          const x=at(z);
          c.save();c.translate(x,115);c.rotate(-.055);
          words(0,4,"Starlite",63,233,"#14272b",true);
          words(0,0,"Starlite",63,233,"#f4dbab",true);
          words(0,44,"L  A  N  E  S",18,188,"#e0aa6b");
          star(c,105,-39,12,amber);star(c,122,-13,4,ivory);c.restore();
        }
        for(const z of [-13.4,-7,2.6]){
          const x=at(z);
          for(let i=-1;i<=1;i++){
            c.fillStyle=i===0?"#f5d39c":"#bd673b";
            c.beginPath();
            c.moveTo(x+i*38-27,111);c.lineTo(x+i*38+27,136);
            c.lineTo(x+i*38-27,159);c.lineTo(x+i*38+5,136);c.fill();
          }
        }
      }
      c.restore();
    }
    tooth(c,w,h,12);
  });
  const ceiling=texture(1024,3072,(c,w,h)=>{
    c.save();c.scale(w/width,h/length);
    const dx=width/16,dy=1.20;
    c.fillStyle=boulevard?"#918b7d":"#22232a";c.fillRect(0,0,width,length);
    for(let x=0;x<width-.001;x+=dx)for(let y=0;y<length;y+=dy) {
      c.fillStyle=back-y>-.85?venue.above:venue.ceiling;
      c.fillRect(x+.008,y+.009,dx-.016,dy-.017);
      c.fillStyle="rgba(20,13,9,"+rnd()*.077+")";
      c.fillRect(x+.014,y+.015,dx-.027,dy-.028);
      c.strokeStyle="#ffffff35";c.lineWidth=.006;c.strokeRect(x+.012,y+.014,dx-.022,dy-.021);
    }
    c.restore();tooth(c,w,h,21);
  });
  return {wall,ceiling};
}


export function marquee(c,w,h,lanes) {
  const section=w/lanes.length;
  c.fillStyle="#171819";c.fillRect(0,0,w,h);
  c.textAlign="center";c.textBaseline="middle";
  function polygon(color,...points){
    c.fillStyle=color;c.beginPath();
    for(const [x,y] of points)c.lineTo(x,y);
    c.closePath();c.fill();
  }
  for(const [i,lane] of lanes.entries()){
    const x=(i+.5)*section;
    c.save();c.translate(x,0);c.beginPath();c.rect(-section*.5+3,7,section-6,216);c.clip();
    c.fillStyle=boulevard?"#b69668":melody?"#691f2b":"#163939";c.fillRect(-220,0,440,230);
    if(boulevard){
      for(let j=0;j<200;j++){
        c.fillStyle=j%3?"#643e2327":"#fff6c43f";c.fillRect(-214,j*1.25,428,.66);
      }
      for(const [j,col] of ["#403329","#faf5dd","#26476e","#458bb5","#79c0d2"].entries()) {
        const v=176-j*15;
        polygon(col,[-v,32+8*j],[v,32+8*j],[0,212-j*11]);
      }
      star(c,0,96,31,"#ffefd3");
    }else if(melody){
      for(let j=-4;j<5;j++) {
        const v=j*105;
        polygon(j%2?"#bf3e30":"#90222a",[v-125,222],[v-60,223],[v+166,0],[v+110,0]);
      }
      for(let a=0;a<5;a++){
        c.strokeStyle="#ffb327";c.lineWidth=2;c.beginPath();
        c.moveTo(-252,142+9*a);c.lineTo(260,44+a*9);c.stroke();
      }
      c.save();c.translate(0,97);c.rotate(-.18);c.scale(88,88);
      c.fillStyle=ivory;c.fillRect(-.36,-.55,.82,.13);
      for(const dx of [-.36,.37]){
        c.fillRect(dx,-.55,.09,.98);c.beginPath();c.ellipse(dx-.12,.42,.21,.14,-.28,0,Math.PI*2);c.fill();
      }
      c.restore();
    }else{
      for(const sign of [-1,1]){
        c.save();c.scale(sign,1);
        for(const [j,col] of ["#ae3c2a","#e28a35","#efd397"].entries()){
          const y=j*25;
          polygon(col,[0,207-y],[236,95-y],[236,77-y],[0,189-y]);
        }
        c.restore();
      }
      c.beginPath();c.arc(0,110,76,0,Math.PI*2);c.fillStyle="#14292e";c.fill();
      c.strokeStyle=amber;c.lineWidth=4;c.stroke();
      star(c,0,110,48,ivory);
      for(const sign of [-1,1])star(c,sign*106,55,15,amber);
    }
    const fall=c.createLinearGradient(0,0,0,225);
    fall.addColorStop(0,"#00000077");fall.addColorStop(.22,"#fff5ce26");fall.addColorStop(.75,"#ffffff00");fall.addColorStop(1,"#00000088");
    c.fillStyle=fall;c.fillRect(-221,0,442,230);
    c.restore();
    c.fillStyle=lane===0?"#f8d487":"#fff2cd";c.font="900 65px Arial";c.fillText(lane+13,x,271);
    for(const sign of [-1,1]){
      c.fillStyle=sign>0?"#352e29":"#e15c37";c.beginPath();c.arc(x+sign*111,271,7,0,Math.PI*2);c.fill();
      if(sign<0)pool(c,x-111,271,54,36,coral,.35);
    }
  }
  c.fillStyle="#c8b599";c.fillRect(0,224,w,6);
  // Illuminated centre sign set into the fascia.
  c.fillStyle=boulevard?"#faf7e7":melody?"#191821":"#112b2c";
  c.beginPath();c.roundRect(w/2-382,18,764,191,18);c.fill();
  c.strokeStyle=boulevard?"#365374":"#d6aa68";c.lineWidth=4;c.stroke();
  c.fillStyle=boulevard?"#28538a":melody?"#ffdc58":"#ffeac7";
  c.font=boulevard||melody?"900 86px Arial,sans-serif":"italic 900 110px Georgia,serif";
  c.fillText(boulevard||melody?venue.name.toUpperCase():venue.name,w/2,119,701);
}


export function concourseWall(c, w, h) {
  c.scale(w/1960,h/660);
  c.fillStyle="#321d29"; c.fillRect(0,0,1960,660);
  for (let x=0;x<1960;x+=22) {
    c.fillStyle=x%3?"#6a3935":"#734238"; c.fillRect(x,0,19,660);
    c.fillStyle="#a76644"; c.fillRect(x,0,2,660);
  }
  c.textAlign="center"; c.textBaseline="middle";
  for (const x of [300,980,1660]) {
    pool(c,x,180,480,350,x===300?"#128991":"#e44934",0.62);
    c.fillStyle="#190f1b"; c.fillRect(x-255,250,510,380);
    c.fillStyle="#ffbc70"; c.fillRect(x-255,250,510,6);
  }
  for (const x of [670,1290]) {
    star(c,x,172,50,amber); star(c,x+35,108,14,ivory); star(c,x-28,229,11,mint);
  }
  // Hand-lettered diner board in a cream enamel surround.
  c.fillStyle=ivory; c.fillRect(68,272,464,134);
  c.fillStyle="#3c1826"; c.fillRect(74,278,452,122);
  c.font="italic bold 24px Georgia"; c.fillStyle=amber;
  c.fillText("★   " + venue.city.toUpperCase() + "   ★",300,296);
  c.font="bold 17px Arial"; c.fillStyle=ivory;
  for(const [i, line] of ["PEPPERONI    3.50","PRETZEL         2.00","HOT DOG        2.75","ROOT BEER    1.50","CHERRY COLA    1.50","MALT                     3.25"].entries()) {
    c.fillText(line,192+Math.floor(i/3)*216,326+i%3*28);
  }
  // Rented pairs, heel stripes facing out, in numbered pigeonholes.
  for(let row=0;row<4;row++) for(let i=0;i<8;i++) {
    const x=1420+i*60,y=265+row*73;
    c.fillStyle="#51282a"; c.fillRect(x,y,58,69);
    c.fillStyle="#201622"; c.fillRect(x+2,y+2,54,54);
    for (let foot=0;foot<2;foot++) {
      const u=x+6+foot*24;
      c.fillStyle=(i+row)%3 ? "#d14d38":"#46a2a8";
      c.beginPath(); c.roundRect(u,y+19,21,34,6); c.fill();
      c.fillStyle="#fff4d8"; c.fillRect(u,y+40,21,5); c.fillRect(u,y+49,21,5);
      c.fillStyle="#2c1622"; c.fillRect(u+3,y+20,15,5);
    }
    c.font="bold 11px Arial"; c.fillStyle=ivory; c.fillText(i+5,x+28,y+63);
  }
  for (let x=0;x<1960;x+=36) pool(c,x,36,64,94,"#ff9961",0.22);
}

// A three-metre repeat, with the weave substantially finer than the motif.
// The flecks in the Schenectady floor are chips in a warm terrazzo base.
export function floorFinish(c,w,h){
  let seed=11073;
  const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  c.fillStyle=boulevard?"#b5afa3":melody?"#39323b":"#313139";
  c.fillRect(0,0,w,h);
  if(boulevard){
    for(let i=0;i<46540;i++){
      const x=rnd()*w,y=rnd()*h,s=.56+Math.pow(rnd(),3)*3.86;
      c.fillStyle=["#867b6c","#f8ebd6","#444549","#796858","#d5cbb7","#b5a896"][i%6];
      c.globalAlpha=.58+rnd()*.36;
      c.beginPath();c.moveTo(x-s,y);c.lineTo(x-.7*s,y-s);
      c.lineTo(x+s,y-s*rnd());c.lineTo(x+.4*s,y+s);c.fill();
    }
    c.globalAlpha=.54;
    for(let i=0;i<3;i++){
      c.fillStyle="#685f50";c.fillRect(0,i*h/3,w,1.2);c.fillRect(i*w/3,0,1.2,h);
    }
  }else{
    for(let i=0;i<6;i++)for(let j=0;j<6;j++){
      c.fillStyle=(i+j)%2?"#111216":"#ffffff";
      c.globalAlpha=melody?.035:.014;c.fillRect(i*w/6,j*h/6,w/6,h/6);
    }
    for(let i=0;i<162;i++){
      const atX=rnd()*w,atY=rnd()*h,a=rnd()*6.28;
      const shade=venue.colors[i%4];
      c.globalAlpha=.14+rnd()*.36;
      for(const x of [atX,atX<w/2?atX+w:atX-w])for(const y of [atY,atY<h/2?atY+h:atY-h]){
        if(x<-80||x>w+80||y<-80||y>h+80)continue;
        c.save();c.translate(x,y);c.rotate(a);
        c.strokeStyle=c.fillStyle=shade;c.lineWidth=1.7;
        if(i%7===0){
          for(const r of [29,34,39]){
            c.beginPath();c.arc(0,0,r,.45,2.56);c.stroke();
          }
        }else if(i%3===0){
          if(melody)c.fillRect(-5,-2,10,4);
          else star(c,0,0,i%2?8:12,shade);
        }else {
          c.beginPath();c.moveTo(-17,0);c.lineTo(-9,5);
          c.lineTo(0,-5);c.lineTo(11,2);c.lineTo(18,0);c.stroke();
        }
        c.restore();
      }
    }
  }
  c.globalAlpha=1;
  const img=c.getImageData(0,0,w,h),p=img.data;
  for(let j=0,i=0;j<h;j++)for(let k=0;k<w;k++,i+=4){
    const speck=rnd()-.5;
    const grain=boulevard?speck*36:speck*43+((k+j)%2-0.5)*11+(rnd()<.025?49:0);
    for(let n=0;n<3;n++)p[i+n]+=grain;
  }
  c.putImageData(img,0,0);
}

// Above the masking units are framed club pennants and perforated slats.
// These are original house decorations, with no real results or sponsors.
export function header(c,w,h){
  const base=boulevard?"#dbd8ca":melody?"#483345":"#3e443f";
  c.fillStyle=base;c.fillRect(0,0,w,h);
  for(let x=0;x<w;x+=11){
    c.fillStyle="#1515195c";c.fillRect(x,0,3,h);
    c.fillStyle="#f9dfaf27";c.fillRect(x+3,0,1,h);
    c.fillStyle="#1212128e";
    for(let y=3;y<h;y+=5)c.fillRect(x+5,y,2,2);
  }
  const shadow=c.createLinearGradient(0,0,0,h);
  shadow.addColorStop(0,"#0609149c");shadow.addColorStop(.52,"#06091432");shadow.addColorStop(1,"#06091499");
  c.fillStyle=shadow;c.fillRect(0,0,w,h);
  c.textAlign="center";c.textBaseline="middle";
  for(let i=0;i<5;i++){
    const x=(i+.5)*w/5;
    const blue=boulevard?"#294770":melody?"#36213b":"#123736";
    const other=boulevard?"#e2dec4":melody?"#94402f":"#803c28";
    const ink=i%2&&boulevard?"#24406c":"#eedcb3";
    c.save();c.translate(x,42);
    c.fillStyle="#0908099e";c.fillRect(-124,6,252,123);
    c.fillStyle=i%2?other:blue;c.fillRect(-126,0,252,119);
    c.strokeStyle=ink;c.lineWidth=2;
    c.strokeRect(-119,6,238,105);
    c.fillStyle=ink;c.font="italic 900 23px Georgia,serif";
    c.fillText(["Youth League","Open Play","300 Club","Mixed Doubles","League Night"][i],0,72,202);
    c.font="bold 11px Arial,sans-serif";
    c.fillText("•   "+venue.name.toUpperCase()+"   •",0,95,188);
    for(let k=-1;k<=1;k++)star(c,k*34,35,k?7:16,ink);
    c.restore();
    pool(c,x,244,w/8,133,boulevard?"#fff9df":"#ffe6bd",.34);
  }
}

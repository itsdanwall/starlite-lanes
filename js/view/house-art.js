import { venue } from "./venue.js";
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

function emblem(c, x, y, size, flip) {
  if (venue.motif === "music") {
    c.save(); c.translate(x,y); c.scale(size,size);
    c.rotate(-0.18);
    for (let j=0;j<5;j++) {
      c.fillStyle = mint; c.fillRect(-1.42, j*0.19-0.32,2.84,0.024);
    }
    c.fillStyle = coral;
    c.fillRect(-0.38,-0.59,1.02,0.18);
    for (const u of [-0.38,0.56]) {
      c.fillRect(u,-0.52,0.08,0.99);
      c.beginPath(); c.ellipse(u-0.15,0.48,0.25,0.17,-0.27,0,Math.PI*2); c.fill();
    }
    star(c,1.08,-0.58,0.18,amber);
    c.restore(); return;
  }
  if (venue.motif === "chevron") {
    c.save(); c.translate(x,y); c.scale(size*flip,size);
    for (const [i,color] of [mint,ivory,coral].entries()) {
      const u = i*0.47-0.81;
      c.strokeStyle=color; c.lineWidth=0.27;
      c.beginPath(); c.moveTo(u,-0.61); c.lineTo(u+0.53,0); c.lineTo(u,0.61); c.stroke();
    }
    star(c,1.15,0,0.24,amber);
    c.restore(); return;
  }
  c.save(); c.translate(x, y); c.scale(flip * size, size);
  for (const [i, color] of [coral, amber, ivory, mint].entries()) {
    c.fillStyle = color; c.beginPath();
    c.moveTo(-3.2, -0.92 + i * 0.26); c.lineTo(0, -0.44 + i * 0.23);
    c.lineTo(0, -0.24 + i * 0.23); c.fill();
  }
  function disk(x, y, r, color) {
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fillStyle = color; c.fill();
  }
  disk(0, 0, 0.53, ivory); disk(0, 0, 0.48, "#28274a");
  disk(-0.21, -0.16, 0.066, ivory); disk(-0.015, -0.26, 0.066, ivory); disk(0.06, -0.014, 0.08, ivory);
  for (const [px, py, a] of [[1.26,-0.15,0.96],[0.63,-0.48,0.38],[0.85,0.37,1.87]]) {
    c.save(); c.translate(px, py); c.rotate(a);
    c.fillStyle = ivory; c.beginPath(); c.moveTo(-0.1,0.48);
    c.bezierCurveTo(-0.3,0.18,-0.03,-0.04,-0.075,-0.28);
    c.bezierCurveTo(-0.18,-0.58,0.18,-0.58,0.075,-0.28);
    c.bezierCurveTo(0.03,-0.04,0.3,0.18,0.1,0.48); c.fill();
    c.fillStyle = "#e93a45"; c.fillRect(-0.08,-0.21,0.16,0.046); c.fillRect(-0.08,-0.14,0.16,0.035);
    c.restore();
  }
  star(c, 0.36, -0.59, 0.18, amber); star(c, 1.68, 0.19, 0.13, mint); c.restore();
}

export function houseArt(texture, front, back, width, height, pitch) {
  const length = back - front;
  const wall = texture(4096, 512, (c, w, h) => {
    c.scale(w / length, h / height);
    const g = c.createLinearGradient(0, 0, 0, height);
    for (const [y, color] of [[0,"#171627"],[0.12,"#32314c"],[0.37,"#131830"],[0.65,"#26243a"],[0.7,"#12111d"],[1,"#080812"]]) g.addColorStop(y,color);
    c.fillStyle = g; c.fillRect(0,0,length,height);
    for (let x = 0; x < length; x += 0.09) {
      c.fillStyle = "#482d31"; c.fillRect(x,2.36,0.078,0.8);
      c.fillStyle = "#976047"; c.fillRect(x,2.36,0.009,0.8);
      c.fillStyle = "#ffffff09"; c.fillRect(x,0,0.01,2.33);
    }
    // The continuous racing stripes sweep up and over each mural.
    for (const [i, color] of [coral, "#fd8047", amber, ivory, mint].entries()) {
      c.strokeStyle = color; c.lineWidth = 0.063; c.beginPath();
      for (let x = 0; x <= length + 0.04; x += 0.04) {
        const y = 1.34 + 0.55 * Math.sin((x + front + 0.6) * Math.PI / 3.2) + i * 0.08;
        c.lineTo(x, y);
      }
      c.stroke();
    }
    for (let z = -15; z < back - 2; z += 3.2) {
      const x = z - front;
      pool(c,x,1.55,0.74,1.1,"#fd742c",0.55);
      pool(c,x,1.55,0.32,0.58,"#ffa644",0.58);
      pool(c,x,2.56,0.92,0.48,"#e06820",0.22);
      star(c,x + 1.32,0.58,0.2,amber); star(c,x + 1.67,0.39,0.08,ivory);
      star(c,x - 0.67,1.96,0.09,ivory);
    }
    for (let z = -13.4; z < 7; z += 6.4) {
      const x = z - front;
      c.fillStyle="#1b1a34"; c.beginPath(); c.ellipse(x,1.48,1.38,0.83,-0.18,0,Math.PI*2); c.fill();
      c.lineWidth=0.016; c.strokeStyle=amber; c.stroke();
      emblem(c,x - 0.26,1.58,0.83,1);
    }
    for (let x=0; x<length; x+=0.65) {
      pool(c,x,0.12,0.88,0.55,"#7748ee",0.32);
      pool(c,x,2.34,0.8,0.2,"#fe7136",0.32);
    }
  });
  const ceiling = texture(512, 1536, (c, w, h) => {
    // The ceiling faces down. Its upper edge in the texture is toward the seats.
    c.scale(w / width, h / length);
    c.fillStyle = venue.ceiling; c.fillRect(0,0,width,length);
    for (let x=0; x<width; x+=0.6) for (let y=0; y<length; y+=0.6) {
      c.strokeStyle = "#101222"; c.lineWidth=0.012; c.strokeRect(x,y,0.6,0.6);
    }
    for (const x of [0,width]) for (let y=0; y<length; y+=1.1)
      pool(c,x,y,1.8,1.6,x ? "#1688a8" : "#ad235f",0.44);
    for (const z of [9,6.6,3.8,1.4,-5.2,-7.8,-10.4,-13,-15.6]) {
      const y = back - z;
      for (let l=-2; l<=2; l++) {
        const x = width / 2 + l*pitch;
        pool(c,x,y,1.2,1.1,"#ffab66",z>0 ? 0.42 : 0.25);
        pool(c,x,y,0.86,0.35,"#ffdd9e",0.55);
      }
    }
  });
  return { wall, ceiling };
}

export function marquee(c, w, h, lanes) {
  const g=c.createLinearGradient(0,0,0,h);
  g.addColorStop(0,"#1c163b"); g.addColorStop(0.6,"#361539"); g.addColorStop(1,"#0b102b");
  c.fillStyle=g; c.fillRect(0,0,w,h);
  for (const side of [-1,1]) {
    pool(c,w/2+side*740,118,520,240,side<0?"#ad183e":"#08678a",0.85);
    for (const [i,color] of [coral,"#ff8044",amber,ivory,mint].entries()) {
      c.lineWidth=16; c.strokeStyle=color; c.beginPath(); c.moveTo(w/2+side*1080,64+i*22);
      c.bezierCurveTo(w/2+side*780,32+i*22,w/2+side*690,234+i*8,w/2+side*300,185+i*9); c.stroke();
    }
    emblem(c,w/2+side*725,122,109,-side);
    star(c,w/2+side*490,74,44,amber); star(c,w/2+side*382,146,20,ivory);
  }
  c.textAlign="center"; c.textBaseline="middle";
  c.font=venue.motif === "chevron" ? "italic 900 104px Arial" : "italic 900 124px Georgia, serif"; c.shadowColor="#ff245b"; c.shadowBlur=32;
  c.fillStyle="#ff3a5f"; c.fillText(venue.name,w/2,113,770);
  c.fillStyle="#fff2d7"; c.fillText(venue.name,w/2,105,770); c.shadowBlur=0;
  c.fillStyle="#100d20"; c.fillRect(0,226,w,94);
  c.fillStyle=coral; c.fillRect(0,226,w,6);
  c.font="900 62px Arial";
  lanes.forEach((lane,i)=>{
    const x=(i+0.5)*w/lanes.length;
    const color=lane===0?amber:ivory;
    pool(c,x,270,165,54,color,0.35);
    c.fillStyle=color; c.fillText(13+lane,x,275);
    for(const side of [-1,1]) for(let k=0;k<5;k++) {
      c.fillStyle=k===4?amber:color; c.fillRect(x+side*(80+k*20)-4,266,8,8);
    }
  });
}

// One painted backdrop behind the counters. Deep shelves, counter tops and
// everything seen up close sit in front of it in the scene.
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

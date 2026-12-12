import { venue } from "./venue.js";
// Repeated upholstery and snack-bar props share the existing room batches.
export function dressConcourse(THREE, b, box, satin, matte, glow, back, shadow) {
  const color = hex => new THREE.Color(hex);
  const cream = color(0xffe3a8), red = color(venue.seat), metal = color(0xb5b2ae);
  const dark = color(0x24212c), orange = color(0xff8135), blue = color(0x137f94);
  function block(x,y,z,w,h,d,tint,material=satin) {
    b.place(box(w,h,d),material,x,y,z,0,0,0,tint);
  }
  function round(x,y,z,top,bottom,h,tint,material=satin) {
    b.place(new THREE.CylinderGeometry(top,bottom,h,12),material,x,y,z,0,0,0,tint);
  }
  function cup(x,y,z,tint) {
    round(x,y+0.082,z,0.053,0.039,0.164,tint);
    round(x,y+0.10,z,0.049,0.046,0.035,cream);
    round(x,y+0.168,z,0.056,0.056,0.012,cream);
    b.place(new THREE.CylinderGeometry(0.004,0.004,0.115,6),glow,x+0.013,y+0.22,z,0,0,-0.2,red);
  }
  function shade(x,y,z,w,d) {
    b.place(new THREE.PlaneGeometry(w,d),shadow,x,y,z,-Math.PI/2);
  }
  for (const xc of [-0.86,2.58]) {
    cup(xc-0.27,0.57,6.63,red);
    cup(xc+0.31,0.57,6.51,blue);
    for (const dx of [-0.27,0.31]) shade(xc+dx,0.573,dx<0?6.63:6.51,0.22,0.19);
    block(xc,0.593,6.62,0.32,0.04,0.30,color(0xd9a563));
    block(xc,0.618,6.62,0.33,0.012,0.31,cream);
    for(const z of [6.51,6.73]) block(xc,0.626,z,0.33,0.004,0.026,red);
    shade(xc,0.004,6.95,3.4,2.6);
    shade(xc,0.004,5.73,0.94,1.9);
  }
  for (const x of [-3.4,3.4]) {
    // Ribbed counter fronts with a metal toe kick and warm pools under the lamps.
    for (let i=-10;i<=10;i++) block(x+i*0.11,0.51,back-1.712,0.082,0.74,0.028,color(0x984837));
    block(x,0.11,back-1.73,2.38,0.085,0.05,metal);
    block(x,1.05,back-1.76,2.54,0.05,0.05,cream);
    block(x,2.82,back-0.28,2.68,0.13,0.58,red);
    block(x,2.75,back-0.54,2.66,0.032,0.06,cream,glow);
    for (const dx of [-0.85,0,0.85]) {
      round(x+dx,2.98,back-1.22,0.012,0.012,0.64,dark);
      round(x+dx,2.62,back-1.22,0.054,0.19,0.19,red);
      round(x+dx,2.514,back-1.22,0.17,0.13,0.04,cream,glow);
    }
    block(x+0.62,1.15,back-1.41,0.39,0.105,0.32,dark);
    block(x+0.62,1.31,back-1.35,0.34,0.21,0.075,dark);
    block(x+0.62,1.31,back-1.39,0.29,0.16,0.01,color(0x319f9a),glow);
    shade(x,0.004,back-1.45,3.7,1.64);
  }
  for (let i=0;i<6;i++) cup(3.58+i*0.122,1.095,back-1.56,i%2?red:blue);
  // A little heated display cabinet with trays and stacks of takeaway cartons.
  const x=2.79,z=back-1.38;
  for (const y of [1.12,1.33,1.56]) {
    block(x,y,z,0.93,0.038,0.48,metal);
    block(x,y-0.02,z-0.24,0.90,0.015,0.02,orange,glow);
  }
  for(const dx of [-0.44,0.44]) for(const dz of [-0.21,0.21]) block(x+dx,1.34,z+dz,0.028,0.45,0.028,metal);
  for (const y of [1.16,1.37]) for (const dx of [-0.21,0.21]) {
    round(x+dx,y,z,0.185,0.173,0.038,orange);
    round(x+dx,y+0.024,z,0.157,0.157,0.012,red);
    for (let i=0;i<7;i++) round(x+dx+0.104*Math.cos(i*0.898),y+0.034,z+0.104*Math.sin(i*0.898),0.021,0.021,0.01,cream);
  }
  for (let i=0;i<4;i++) block(x,1.61+i*0.047,z,0.36,0.041,0.34,i%2?cream:red);
  for (const x of [-4.06,-3.82]) {
    block(x,1.15,back-1.49,0.17,0.11,0.33,red);
    block(x,1.22,back-1.42,0.17,0.085,0.17,blue);
    block(x,1.12,back-1.49,0.18,0.04,0.34,cream);
  }
}

// Round the edges by projecting a subdivided box onto a smaller box plus
// a constant-radius cushion. Vertex normals form continuous rolled corners.
export function cushion(THREE, w,h,d,r) {
  const g = new THREE.BoxGeometry(w,h,d,3,3,3);
  const point = new THREE.Vector3(), centre = new THREE.Vector3();
  const limit = new THREE.Vector3(w/2-r,h/2-r,d/2-r);
  const low = limit.clone().negate();
  const { position, normal } = g.attributes;
  for (let i=0; i<position.count; i++) {
    point.fromBufferAttribute(position,i);
    centre.copy(point).clamp(low,limit);
    point.sub(centre).normalize();
    normal.setXYZ(i,point.x,point.y,point.z);
    point.multiplyScalar(r).add(centre);
    position.setXYZ(i,point.x,point.y,point.z);
  }
  return g;
}

// Contact projection for one displayed frame. The solver applies the impact
// at the next tick after contact. At quarter speed that last fraction of a
// tick is visible. Only move the copies here, never the simulation or clip.
const DeckContacts = (function () {
  // A frame can lie between initial contact and the solver's next 720 Hz
  // step. Project only the displayed centre out of the wood or the drawn
  // trough. The measured trajectory and oil samples retain their raw data.
  function laneHeight(spec,x,y,z) {
    const r=spec.BALL_RADIUS;
    if(y>=r || z<=spec.DECK_START_Z-r)return y;
    const edge=Math.abs(x)-spec.HALF_WIDTH;
    if(z>=0 || edge<=0)return r;
    if(edge>=spec.GUTTER_WIDTH)return y;
    // In a cross section at the end of the round gutter the sphere
    // presents a smaller circle. Keep the last edge under it until clear.
    const dz=Math.max(0,spec.DECK_START_Z-z);
    const rr=Math.max(0,r*r-dz*dz);
    let top=Math.max(y,Math.sqrt(Math.max(0,r*r-z*z)));
    const profile=spec.GUTTER_PROFILE,at=edge-spec.GUTTER_WIDTH/2;
    for(let i=1;i<profile.length;i++){
      const a=profile[i-1],b=profile[i],slope=(b[1]-a[1])/(b[0]-a[0]);
      // Maximize the profile height plus the downward radius over each
      // segment. The unconstrained maximum has the same tangent as the ball.
      const u=Math.max(a[0],Math.min(b[0],at+slope*Math.sqrt(rr/(1+slope*slope))));
      const height2=rr-(u-at)**2;
      if(height2>=0)top=Math.max(top,a[1]+(u-a[0])*slope+Math.sqrt(height2));
    }
    return top;
  }

  function create(spec, pin) {
    const tail = spec.DECK_END_Z, back = tail - spec.PIT_LENGTH;
    const stack = pin.spheres.map(s => ({ h: s.y + pin.comHeight, r: s.r }));
    // Lowest point on each ring of the lathed surface. The collision
    // spheres alone miss a few millimetres near the base and crown.
    const rings = spec.PIN_PROFILE_IN.map(([h, d]) => [h * spec.INCH, d * spec.INCH / 2]);
    for (let i = 1; i <= 6; i++) {
      const a = i * Math.PI / 12;
      rings.push([(14.2 + 0.8 * Math.sin(a)) * spec.INCH, pin.profileRadius(14.2 * spec.INCH) * Math.cos(a)]);
    }
    const ball = [{ h: 0, r: spec.BALL_RADIUS }];
    const bodies = Array.from({ length: 11 }, (_, i) => ({
      points: (i === 10 ? ball : stack).map(s => ({ ...s, x: 0, y: 0, z: 0 })),
      base: [0, 0, 0], q: {}, active: false, weight: i === 10 ? 0.23 : 1,
      low: i === 10 ? [] : rings.map(() => ({ x: 0, y: 0, z: 0 })),
      x: 0, y: 0, z: 0, upright: false,
    }));

    function set(i, base, q) {
      const b = bodies[i];
      b.active = !!base;
      if (!base) return;
      const { x, y, z, w } = q;
      b.q.x = x; b.q.y = y; b.q.z = z; b.q.w = w;
      b.x = base[0]; b.y = base[1]; b.z = base[2];
      const dx = 2 * (x*y - w*z), dy = 1 - 2 * (x*x + z*z), dz = 2 * (y*z + w*x);
      b.upright = i !== 10 && dy > 0.99999;
      const lean = Math.sqrt(dx*dx + dz*dz);
      for (let k = 0; k < b.low.length; k++) {
        const h = rings[k][0], r = rings[k][1], point = b.low[k];
        const along = h + (lean ? dy * r / lean : 0);
        point.x = dx * along; point.y = dy * h - lean * r; point.z = dz * along;
      }
      for (const p of b.points) {
        p.x = p.h * dx; p.y = p.h * dy; p.z = p.h * dz;
      }
    }

    // Resolve just the deepest contact of a pair each iteration. Summing
    // impulses from adjacent spheres would open gaps along parallel pins.
    function separate(a, b) {
      let depth = 0, nx = 0, ny = 0, nz = 0;
      const x = a.x - b.x, y = a.y - b.y, z = a.z - b.z;
      for (const p of a.points) {
        const px = x + p.x, py = y + p.y, pz = z + p.z;
        for (const t of b.points) {
          const dx = px - t.x, dy = py - t.y, dz = pz - t.z;
          const d2 = dx*dx + dy*dy + dz*dz, r = p.r + t.r;
          if (d2 >= r*r) continue;
          const d = Math.sqrt(d2);
          if (r - d <= depth) continue;
          depth = r - d;
          nx = d ? dx/d : 1; ny = d ? dy/d : 0; nz = d ? dz/d : 0;
        }
      }
      if (depth > 0) {
        const da = depth * a.weight / (a.weight + b.weight), db = depth - da;
        a.x += nx*da; a.y += ny*da; a.z += nz*da;
        b.x -= nx*db; b.y -= ny*db; b.z -= nz*db;
      }
      return depth;
    }

    function support(b) {
      // Respect the drop beyond the tail plank and into the flat gutters.
      // The nylon foot is a disc, separate from the rounded pin profile.
      if (b.z > spec.DECK_START_Z + 0.5) return 0;
      const x0 = b.x, y0 = b.y, z0 = b.z;

      for (const p of b.points) {
        if (b.z + p.z < spec.DECK_START_Z) {
          const limit = spec.KICKBACK_X - p.r;
          b.x = Math.max(-limit - p.x, Math.min(limit - p.x, b.x));
          b.z = Math.max(b.z, back + p.r - p.z);
        }
        const x = b.x + p.x, z = b.z + p.z;
        const bed = z < tail ? -spec.PIT_DEPTH : -spec.FLAT_GUTTER_DEPTH;
        b.y = Math.max(b.y, bed + p.r - p.y);
        const dx = Math.max(0, Math.abs(x) - spec.HALF_WIDTH), dz = Math.max(0, tail - z);
        const d2 = dx*dx + dz*dz;
        if (d2 < p.r*p.r && b.y + p.y >= 0) {
          b.y = Math.max(b.y, Math.sqrt(p.r*p.r - d2) - p.y);
        }
      }
      for (const p of b.low) {
        const floor = b.z + p.z < tail ? -spec.PIT_DEPTH :
          Math.abs(b.x + p.x) > spec.HALF_WIDTH ? -spec.FLAT_GUTTER_DEPTH : 0;
        b.y = Math.max(b.y, floor - p.y);
      }
      return Math.abs(b.x-x0) + Math.abs(b.y-y0) + Math.abs(b.z-z0);
    }

    function solve() {
      const ball=bodies[10];
      if(ball.active)ball.y=laneHeight(spec,ball.x,ball.y,ball.z);
      for (let pass = 0; pass < 9; pass++) {
        let change = 0;
        for (let i = 0; i < 10; i++) {
          const a = bodies[i];
          if (!a.active) continue;
          for (let j = i + 1; j < 11; j++) {
            const b = bodies[j];
            if (!b.active) continue;
            if (a.upright && b.upright && (Math.abs(a.x-b.x) > 0.13 || Math.abs(a.z-b.z) > 0.13)) continue;
            // Bound each pin by a sphere around its midpoint.
            const p = a.points[9], t = b.points[j === 10 ? 0 : 9];
            const dx = a.x + p.x - b.x - t.x, dy = a.y + p.y - b.y - t.y, dz = a.z + p.z - b.z - t.z;
            if (dx*dx + dy*dy + dz*dz < 0.16) change = Math.max(change, separate(a, b));
          }
        }
        for (const b of bodies) if (b.active) change = Math.max(change, support(b));
        if (change < 0.00005) break;
      }
      for (const b of bodies) {
        b.base[0] = b.x; b.base[1] = b.y; b.base[2] = b.z;
      }
      return bodies;
    }
    return { set, solve };
  }
  return { create, laneHeight };
})();
if (typeof module !== "undefined" && module.exports) module.exports = DeckContacts;

// Keep the last pinfall and a short lead-in, even for a very slow roller.
// One slot per body stores its visible position and orientation, never a
// reference to a live body. NaN in the first coordinate means hidden.
const BowlingReplay = (function () {
  const STRIDE = 7, FRAME = 11 * STRIDE;
  function create(dt) {
    // Keep every collision tick so interpolation cannot skip a rebound.
    const hz = 1 / dt, capacity = Math.ceil(5 * hz);
    const data = new Float32Array(capacity * FRAME), pos = [0, 0, 0];
    let count = 0, entry = -1, contact = -1, start = 0;
    function reset() { count = start = 0; entry = contact = -1; }
    function capture(sim) {
      if (sim.phase === "idle") return;
      // A moving ball crosses the head-pin line well before it hits
      // a lone corner pin. Keep the lead-in even when the shot misses.
      if (entry < 0 && sim.phase === "pinfall") {
        entry = count;
        start = Math.max(0, entry - Math.round(hz * 0.22));
      }
      if (contact < 0 && sim.shot?.firstPin >= 0) contact = count;
      const base = (count++ % capacity) * FRAME;
      for (let i = 0; i <= 10; i++) {
        const b = i === 10 ? sim.ball : sim.pins[i], k = base + i * STRIDE;
        if (!b || !b.enabled) { data[k] = NaN; continue; }
        if (i === 10) sim.ballCenter(pos);
        else sim.pinBase(i, pos);
        data[k] = pos[0]; data[k + 1] = pos[1]; data[k + 2] = pos[2];
        data[k + 3] = b.qx; data[k + 4] = b.qy; data[k + 5] = b.qz; data[k + 6] = b.qw;
      }
      start = Math.max(start, count - capacity);
    }
    function pose(seconds, alley, q, next) {
      const frame = Math.min(count - 1, start + Math.max(0, seconds) * hz);
      const a = Math.floor(frame), b = Math.min(count - 1, a + 1), t = frame - a;
      for (let i = 0; i <= 10; i++) {
        const k = (a % capacity) * FRAME + i * STRIDE, l = (b % capacity) * FRAME + i * STRIDE;
        const visible = !Number.isNaN(data[k]);
        if (visible) {
          const u = Number.isNaN(data[l]) ? k : l;
          for (let j = 0; j < 3; j++) pos[j] = data[k + j] + t * (data[u + j] - data[k + j]);
          q.fromArray(data, k + 3).slerp(next.fromArray(data, u + 3), t);
        }
        if (i === 10) alley.setBall(visible ? pos : null, q);
        else alley.setPin(i, visible ? pos : null, q);
      }
    }
    return {
      reset, capture, pose,
      get startTime() { return start / hz; },
      get impactTime() { return contact < 0 ? null : contact / hz; },
      get deckTime() { return entry < 0 ? null : entry / hz; },
      get duration() { return entry < 0 ? 0 : (count - 1 - start) / hz; }
    };
  }
  // Sparse signed 16-bit tracks for the distant lanes. Decoding a body
  // uses the caller's scratch array. No solver, oil or replay is shared.
  function adjacent(bytes){
    const data=new Int16Array(bytes),hz=data[2];
    if(data[0]!==0x534c||data[1]!==1||hz<=0||!(data[3]>0))throw Error("Invalid lane recording");
    let at=4;
    const turns=Array.from({length:data[3]},()=>{
      const duration=data[at++]/hz,standing=data[at++],spare=!!data[at++];
      const tracks=Array.from({length:11},()=>{
        const count=data[at++],start=at,end=at+8*count;
        if(count<0||end>data.length)throw Error("Truncated motion");
        at=end;
        return {start,end};
      });
      function body(i,seconds,out){
        let {start:a,end:b}=tracks[i];
        const frame=Math.min(duration,Math.max(0,seconds))*hz;
        if(a===b||frame<data[a]||frame>=data[b-8]+1)return false;
        // Bracket in sampled frames. Neighbouring quaternions have
        // consistent signs. Preserve signs across rotations of >180°.
        b-=8;
        while(b>a+8){
          const mid=a+8*Math.floor((b-a)/16);
          if(data[mid]<=frame)a=mid;
          else b=mid;
        }
        const u=b===a?0:Math.min(1,(frame-data[a])/(data[b]-data[a]));
        for(let k=0;k<7;k++){
          const x=data[a+1+k];
          out[k]=x+(data[b+1+k]-x)*u;
        }
        out[0]/=8192;out[1]/=8192;out[2]/=1000;
        const scale=1/Math.hypot(out[3],out[4],out[5],out[6]);
        for(let j=3;j<7;j++)out[j]*=scale;
        return true;
      }
      return {body,duration,standing,spare};
    });
    if(at!==data.length)throw Error("Unexpected lane data");
    return turns;
  }
  // Cycle a distant lane. The next recording supplies the locations of
  // the standing pins after the sweep. A spare always follows its own
  // first ball, and each new rack chooses a different first ball.
  function sideGame(clips,index,delay,random,driver){
    const starts=clips.map((c,i)=>i).filter(i=>!clips[i].spare);
    const p=new Float64Array(7);
    let current=starts[index%starts.length],next=-1,t=-delay;
    const ramp=(value,a,b)=>{
      const u=Math.max(0,Math.min(1,(value-a)/(b-a)));
      return u*u*(3-2*u);
    };
    function rack(){
      for(let i=0;i<10;i++)driver.body(i,clips[current].body(i,0,p)?p:null);
    }
    rack();
    function update(dt){
      t+=dt;
      if(t<0)return;
      const clip=clips[current];
      if(t<=clip.duration){
        for(let i=0;i<11;i++)driver.body(i,clip.body(i,t,p)?p:null);
        return;
      }
      const spare=!!clips[current+1]?.spare;
      if(next===-1){
        if(spare)next=current+1;
        else{
          const prev=starts.indexOf(clip.spare?current-1:current);
          next=starts[(prev+1+Math.floor(random()*(starts.length-1)))%starts.length];
        }
        driver.body(10,null);
      }
      const a=t-clip.duration;
      const start=spare?1.1:.5,end=spare?3.6:3.1;
      const drop=ramp(a,0,.5)-ramp(a,end-.4,end);
      const lift=.46*(ramp(a,.5,1.1)-ramp(a,2.6,3.2));
      const lower=.72*(1-ramp(a,2,2.7));
      const park=.604;
      const carry=spare ? lift+park*(1-ramp(a,.15,.5)+ramp(a,3.2,3.55))
        : lower+park*ramp(a,2.7,3.05);
      const bar=driver.sweep(drop,ramp(a,start,start+.8)-ramp(a,start+.9,start+1.5),carry);
      for(let i=0;i<10;i++){
        if(spare&&(clip.standing&(1<<i))){
          clips[next].body(i,0,p);
          p[1]+=lift;
        }else if(!spare&&a>=2){
          clips[next].body(i,0,p);
          p[1]+=lower;
        }else if(a>=start+.8||!clip.body(i,clip.duration,p)){
          driver.body(i,null);
          continue;
        }else if(a>=start){
          p[2]=Math.min(p[2],bar-.065);
          p[1]-=.25*ramp(a,start+.68,start+.8);
        }
        driver.body(i,p);
      }
      if(a>=end){
        current=next;next=-1;
        t=-(spare?5+random()*6:7+random()*16);
        rack();
      }
    }
    return update;
  }
  return { create, adjacent, sideGame };
})();
if (typeof module !== "undefined" && module.exports) module.exports = BowlingReplay;

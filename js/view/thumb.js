// Anchor the view direction once, at mid-lift for the thumb and at exit
// for the finger holes. Following the holes would conceal the ball's turn
// relative to the fingertips. In Same swing, both shots use the usual pose.
export const thumbLens=view=>gripLens(view,false);
export const padLens=view=>gripLens(view,true);

function gripLens(view,pads){
  const {palm,fingers}=view.ball.grip;
  const sign=view.hand==="left"?-1:1;
  const q=pads?(view.reference?.release??view.release).q:(view.reference?.midPose??view.sample(-.025).q);
  const axis=palm.map((_,i)=>{
    const j=(i+1)%3,k=(i+2)%3;
    return palm[j]*fingers[k]-palm[k]*fingers[j];
  });
  const a=pads?-Balls.DRILLING.fingers:Balls.DRILLING.thumb;
  const normal=Balls.rotate(q,palm.map((p,i)=>Math.cos(a)*p-Math.sin(a)*fingers[i]));
  // Look across the finger holes from the little finger side, or over
  // the opposite edge of the hand for a clear view of the thumb.
  const eye=Balls.rotate(q,palm.map((p,i)=>pads?
    .52*p+.85*fingers[i]-.33*sign*axis[i]:.506*p-.631*fingers[i]+.588*sign*axis[i]));
  const yaw=Math.atan2(eye[0]*sign,eye[2]);
  const tilt=Math.asin(eye[1]/Math.hypot(...eye));
  return (p,t,turn=0,raise=0,zoom=1)=>{
    const u=Math.max(0,Math.min(1,t/.13)),open=u*u*(3-2*u);
    const rise=Math.max(0,Math.min(1,(t+.050)/.109));
    const lift=pads?.159*rise*rise*(3-2*rise)-.039:0;
    const offset=normal.map((x,i)=>(1-open)*((pads?.107:.083)*x+(i===1?lift:0)));
    const d=Math.max(.132+Math.hypot(...offset),((pads?.297:.309)+.29*open)/zoom);
    const target=p.map((x,i)=>x+offset[i]);
    const floor=Math.asin(Math.max(-.99,Math.min(.99,(.026-target[1])/d)));
    const el=Math.max(floor,Math.min(1.49,tilt+raise));
    const h=d*Math.cos(el);
    const position=[target[0]+h*sign*Math.sin(yaw+turn),target[1]+d*Math.sin(el),target[2]+h*Math.cos(yaw+turn)];
    return {position,target,focus:d-.032-.036*open};
  };
}

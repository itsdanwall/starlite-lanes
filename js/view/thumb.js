// A close view tied to the drilling at mid-lift. Anchor the camera ONCE.
// Following the rotating hole every frame would conceal the ball's turn
// relative to the fingertips. In Same swing, both shots use the usual pose.
export function thumbLens(view){
  const {palm,fingers}=view.ball.grip;
  const sign=view.hand==="left"?-1:1;
  const q=view.reference?.midPose??view.sample(-.025).q;
  const axis=palm.map((_,i)=>{
    const j=(i+1)%3,k=(i+2)%3;
    return palm[j]*fingers[k]-palm[k]*fingers[j];
  });
  const a=Balls.DRILLING.thumb;
  const normal=Balls.rotate(q,palm.map((p,i)=>Math.cos(a)*p-Math.sin(a)*fingers[i]));
  // Look obliquely over the outside edge of the hand so the thumb has
  // open space to move into. Swing the view around the same grip for a lefty.
  const eye=Balls.rotate(q,palm.map((p,i)=>.506*p-.631*fingers[i]+.588*sign*axis[i]));
  const yaw=Math.atan2(eye[0]*sign,eye[2]);
  const tilt=Math.asin(eye[1]/Math.hypot(...eye));
  return (p,t,turn=0,raise=0,zoom=1)=>{
    const u=Math.max(0,Math.min(1,t/.13)),open=u*u*(3-2*u);
    const d=Math.max(.195-.067*open,(.297+.29*open)/zoom);
    const target=p.map((x,i)=>x+.071*(1-open)*normal[i]);
    const floor=Math.asin(Math.max(-.99,Math.min(.99,(.026-target[1])/d)));
    const el=Math.max(floor,Math.min(1.49,tilt+raise));
    const h=d*Math.cos(el);
    const position=[target[0]+h*sign*Math.sin(yaw+turn),target[1]+d*Math.sin(el),target[2]+h*Math.cos(yaw+turn)];
    return {position,target,focus:d-.032-.036*open};
  };
}

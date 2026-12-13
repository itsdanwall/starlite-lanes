import { venue,boulevard } from "./venue.js";
import { cushion } from "./concourse.js";

// Swept mouldings with a hollow lip at the ball outlet. Local +Z points
// towards the seats, +Y is up. All rings have the same vertex count.
function shell(T,sections,sides=24){
  const p=[],faces=[];
  const squash=x=>Math.sign(x)*Math.abs(x)**.55;
  sections.forEach(([z,height,width,rise],j)=>{
    for(let i=0;i<sides;i++){
      const a=i*Math.PI*2/sides;
      p.push(width*squash(Math.cos(a)),height+rise*squash(Math.sin(a)),z);
      if(j>0){
        const k=(j-1)*sides+i,s=(j-1)*sides+(i+1)%sides;
        faces.push(k,s,k+sides,k+sides,s,s+sides);
      }
    }
  });
  const g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute(p,3));g.setIndex(faces);
  g.computeVertexNormals();
  return g;
}

export function dressReturns(T,b,box,plane,satin,matte,shadow,pitch,houseBalls,colours,rand){
  const C=v=>new T.Color(v),steel=C(0x969b9a),rubber=C(0x17181a),trim=C(venue.trim);
  const hood=C(boulevard?0x302e2b:venue.hood),ivory=C(boulevard?0xebe9df:0xc3bba7);
  const outer=shell(T,[
    [3.264,.178,.001,.001],[3.265,.178,.141,.111],[3.276,.18,.184,.142],
    [3.305,.189,.206,.164],[3.38,.221,.215,.2],[3.57,.275,.221,.253],
    [3.775,.326,.226,.303],[3.914,.346,.228,.322],[4.122,.35,.228,.325],
    [4.258,.35,.228,.325],[4.354,.354,.227,.319],[4.389,.363,.219,.299],
    [4.402,.379,.209,.272],[4.406,.442,.17,.179]]);
  const border=shell(T,[[4.396,.442,.171,.181],[4.412,.442,.17,.181],[4.425,.443,.158,.17],
    [4.427,.443,.15,.164],[4.425,.451,.146,.151]]);
  const opening=shell(T,[[4.425,.451,.146,.151],[4.415,.451,.14,.145],[4.269,.451,.137,.142],[4.267,.45,.001,.001]]);
  const band=shell(T,[[4.236,.35,.229,.326],[4.246,.35,.23,.327],[4.268,.35,.23,.327],[4.27,.35,.229,.326]]);
  const tray=shell(T,[[4.26,.151,.198,.146],[4.45,.145,.202,.138],[4.526,.107,.197,.101],
    [4.604,.071,.172,.062],[5.324,.069,.172,.06],[5.404,.093,.176,.084],
    [5.5,.18,.19,.171],[5.55,.231,.204,.227],[5.624,.262,.205,.253],
    [5.696,.264,.201,.253],[5.737,.26,.184,.226],[5.748,.253,.153,.201],[5.749,.253,.001,.001]]);
  const rail=new T.CylinderGeometry(.014,.014,1.232,10);
  const guide=new T.CylinderGeometry(.008,.008,1.148,8);
  const chrome=new T.CylinderGeometry(.012,.012,.09,8);
  const rest=cushion(T,.346,.135,.106,.027);
  for(const x of [-2.5*pitch,-.5*pitch,1.5*pitch]){
    const put=(g,tint,m=satin)=>b.place(g,m,x,0,0,0,0,0,tint);
    b.place(plane(.92,2.67),shadow,x,.002,4.458,-Math.PI/2);
    put(outer,hood);put(border,trim);put(opening,rubber,matte);put(band,steel);put(tray,ivory);
    b.place(box(.39,.043,1.118),matte,x,.025,3.87,0,0,0,rubber);
    b.place(rest,matte,x,.428,5.552,0,0,0,rubber);
    for (const side of [-1,1]){
      // Polished guide rails and satin side guards. A ball contacts the
      // rail cylinders along an 84 mm vertical offset from the axes.
      b.place(rail,satin,x+side*.089,.381,4.963,Math.PI/2+.022,0,0,steel);
      b.place(guide,satin,x+side*.127,.431,4.965,Math.PI/2+.022,0,0,trim);
      for(const z of [4.44,5.493])b.place(chrome,satin,x+side*.124,.388,z,0,0,0,steel);
      b.place(box(.012,.032,.51),satin,x+side*.224,.334,3.938,0,0,0,C(venue.stripe));
      b.place(box(.011,.01,.489),satin,x+side*.225,.304,3.95,0,0,0,ivory);
      for(const z of [3.82,4.18])b.place(new T.CylinderGeometry(.012,.012,.008,8),satin,
        x+side*.226,.238,z,0,0,Math.PI/2,steel);
    }
    // Dryer grille set into the crown.
    b.place(box(.164,.009,.202),matte,x,.672,4.067,0,0,0,rubber);
    for(let i=-4;i<=4;i++)b.place(box(.154,.006,.009),satin,x,.677,4.069+.021*i,0,0,0,steel);
    b.place(box(.16,.014,.069),satin,x,.613,3.752,-.416,0,0,trim);
    b.place(box(.133,.008,.049),matte,x,.623,3.753,-.416,0,0,rubber);
    const count=2+Math.floor(rand()*3);
    for(let i=0;i<count;i++)houseBalls.push([x,.454+i*.0049,5.385-i*.224,colours[Math.floor(rand()*colours.length)]]);
  }
}

// Small, precomputed assets live beside the game. The build enumerates every
// one in its offline manifest. Only initialise a playable scene once decoded.
const embedded=document.getElementById("starlite-assets");
const local=embedded?JSON.parse(embedded.textContent):null;
if(embedded)embedded.remove();

export async function binary(name) {
  if(local){
    const bytes=atob(local[name]),data=new Uint8Array(bytes.length);
    for(let i=0;i<bytes.length;i++)data[i]=bytes.charCodeAt(i);
    return data.buffer;
  }
  const response=await fetch(new URL("../../assets/"+name, import.meta.url));
  if(!response.ok) throw Error("Missing model "+name);
  return response.arrayBuffer();
}
export async function artwork(name) {
  const image=new Image();
  image.src=local?"data:image/webp;base64,"+local[name+".webp"]:new URL("../../assets/"+name+".webp", import.meta.url).href;
  await image.decode();
  return image;
}

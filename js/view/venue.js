// Interpretations of each house share the same measured tenpin layout.
// The geometry stays fixed so one set of indirect-light UVs serves all three.
export const venues = [
  { name:"Starlite Lanes", city:"Open bowling", motif:"comet",
    colors:["#d6513f","#6acab7","#f0ab4b","#fff2ce"], seat:0x984130, second:0x277068,
    ceiling:"#637077", above:"#bab5aa", wall:"#325154", rail:0x693620, hood:0x22525c,
    trim:0xc99154, stripe:0xe1b56e, cap:0x533b2a, lamp:0xffead1, cove:0xf1a54d, fascia:0x3a403e },
  { name:"Boulevard Bowl", city:"Schenectady", motif:"chevron",
    colors:["#bd4c29","#357cb3","#ddb65c","#fffae9"], seat:0x365369, second:0x315169,
    ceiling:"#e5e3da", above:"#eee9dc", wall:"#f7f4e0", rail:0x233b62, hood:0xe8e6d9,
    trim:0x4c5255, stripe:0x285787, cap:0x9a9c93, lamp:0xfaf9ee, cove:0xfff1d4, fascia:0xdbd8ce },
  { name:"Melody Lanes", city:"Sunset Park", motif:"music",
    colors:["#d53939","#6695b5","#f8b139","#f6eedb"], seat:0xa62830, second:0x383439,
    ceiling:"#4a475c", above:"#d7cebc", wall:"#ad7799", rail:0x65364b, hood:0x282330,
    trim:0x9d9d9a, stripe:0xd3433d, cap:0x494352, lamp:0xffeccb, cove:0xe789a6, fascia:0x45354b }
];
export const venue=venues[new URLSearchParams(location.search).get("center")|0]||venues[0];
export const boulevard=venue.motif==="chevron";
export const melody=venue.motif==="music";

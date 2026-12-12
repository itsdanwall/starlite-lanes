// Early interpretations share a lane pair and room shell.
export const venues = [
  { name: "Starlite Lanes", city: "Open bowling", motif:"comet", ceiling:"#222439", colors: ["#ff5267","#48e5d9","#ffb54b","#fff1be"], seat: 0xcb283d },
  { name: "Boulevard Bowl", city: "Schenectady", motif:"chevron", ceiling:"#49434b", colors: ["#f34238","#739afa","#ffac36","#fff4de"], seat: 0x2756a5 },
  { name: "Melody Lanes", city: "Sunset Park", motif:"music", ceiling:"#27213c", colors: ["#ef5593","#38ecd0","#ffcc53","#fff0e4"], seat: 0x007878 }
];
export const venue = venues[new URLSearchParams(location.search).get("center") | 0] || venues[0];

// Original pixel art for the cafe, drawn from small rectangles. No image files, no third-party art.
export const LOOK = {
  inexperienced: { name: "Inexperienced", job: "Visitor who isn't confident with computers", color: "#5b8fd0", top: "#6f9fdb", shade: "#5480b8", skin: "#fbd3b0", blush: "#f2a58f", hair: "#e9e2d8", dark: "#cfc5b8", legs: "#7d6650" },
  impatient: { name: "Impatient", job: "Visitor on a phone with no patience", color: "#dd7a45", top: "#ee8d55", shade: "#cc6c38", skin: "#dba277", blush: "#cf7a5a", hair: "#4a3038", dark: "#38232a", legs: "#56658c" },
  skeptical: { name: "Skeptical", job: "Visitor who doubts every claim", color: "#46a07c", top: "#55ab88", shade: "#3c8568", skin: "#a87352", blush: "#94553f", hair: "#33262a", dark: "#281d21", legs: "#5b5250" },
  researcher: { name: "Researcher", job: "Finds real rivals and checks they exist", color: "#a27bcb", top: "#dcc99c", shade: "#bfa977", skin: "#f7c9a2", blush: "#ec9a80", hair: "#a2683f", dark: "#875332", legs: "#85714f" },
  critic: { name: "Critic", job: "Weighs it all up and gives the verdict", color: "#d1564c", top: "#4a4152", shade: "#3a3241", skin: "#fce0c6", blush: "#f0a393", hair: "#5c4034", dark: "#483128", legs: "#4a4152" },
  generator: { name: "Idea maker", job: "Comes up with the ideas", color: "#cfa02e", top: "#f6f4ee", shade: "#d8d5cb", skin: "#eab991", blush: "#dd8d6f", hair: "#f2c445", dark: "#dba92e", legs: "#6b7090" },
  fixer: { name: "Fixer", job: "Fixes a copy of your code", color: "#3f8f9c", top: "#5a86b8", shade: "#456c98", skin: "#e8b48c", blush: "#d98a6c", hair: "#b5532f", dark: "#8f3f22", legs: "#456c98" },
};
const W = 22, H = 30;
export const INK = "#3a2a33";
const cache = new Map();

/** legs: 0 standing, 1/2 the two walking steps. mood changes the face only. */
export function sprite(id, legs, mood, blink) {
  const key = `${id}|${legs}|${mood}|${blink}`;
  if (cache.has(key)) return cache.get(key);
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const L = LOOK[id];
  const r = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x + 3, y + 4, w, h); };
  const a = legs === 1 ? 1 : 0, b = legs === 2 ? 1 : 0;
  // little legs and body
  r(5, 20, 2, 3 - a, L.legs); r(9, 20, 2, 3 - b, L.legs);
  r(4, 23 - a, 3, 1, INK); r(9, 23 - b, 3, 1, INK);
  r(4, 15, 8, 5, L.top); r(4, 19, 8, 1, L.shade);
  r(3, 16, 1, 3 + b, L.shade); r(12, 16, 1, 3 + a, L.shade);
  r(3, 19 + b, 1, 1, L.skin); r(12, 19 + a, 1, 1, L.skin);
  // big round head
  r(2, 3, 12, 12, L.skin); r(1, 5, 14, 8, L.skin);
  if (id === "critic") r(5, 11, 6, 1, L.hair); // the moustache sits under the face, so moods still show
  face(r, mood, blink, L);
  extras(r, id, L);
  outline(g);
  cache.set(key, c);
  return c;
}

function face(r, mood, blink, L) {
  r(2, 11, 2, 1, L.blush); r(12, 11, 2, 1, L.blush);
  const eye = (x) => { r(x, 8, 2, 3, INK); r(x, 8, 1, 1, "#fff"); };
  if (blink) { r(4, 10, 2, 1, INK); r(10, 10, 2, 1, INK); }
  else if (mood === "blocked") { for (const x of [4, 10]) { r(x - 1, 7, 3, 4, "#fff"); r(x, 9, 1, 1, INK); } }
  else if (mood === "happy") { for (const x of [4, 10]) { r(x, 8, 2, 1, INK); r(x - 1, 9, 1, 1, INK); r(x + 2, 9, 1, 1, INK); } }
  else { eye(4); eye(10); }
  if (mood === "annoyed") { r(3, 6, 2, 1, INK); r(5, 7, 1, 1, INK); r(11, 6, 2, 1, INK); r(10, 7, 1, 1, INK); r(6, 13, 4, 1, INK); r(5, 14, 1, 1, INK); r(10, 14, 1, 1, INK); }
  else if (mood === "happy") { r(6, 12, 4, 1, "#a8443f"); r(7, 13, 2, 1, "#e27a72"); }
  else if (mood === "confused") { r(10, 5, 3, 1, INK); r(3, 7, 2, 1, INK); r(7, 13, 1, 1, INK); r(8, 12, 2, 1, INK); }
  else if (mood === "blocked") r(7, 12, 2, 2, "#a8443f");
  else r(7, 12, 2, 1, "#a8443f");
}

function extras(r, id, L) {
  if (id === "inexperienced") { // fluffy silver bun, round glasses, cardigan
    r(6, 0, 4, 2, L.hair); r(3, 2, 10, 3, L.hair); r(1, 4, 3, 4, L.hair); r(12, 4, 3, 4, L.hair); r(1, 7, 1, 2, L.dark); r(14, 7, 1, 2, L.dark); r(6, 2, 4, 1, L.dark);
    for (const x of [3, 9]) { r(x, 7, 4, 1, "#7b8fb5"); r(x, 11, 4, 1, "#7b8fb5"); r(x, 8, 1, 3, "#7b8fb5"); r(x + 3, 8, 1, 3, "#7b8fb5"); }
    r(7, 8, 2, 1, "#7b8fb5"); r(7, 15, 2, 5, "#fff6e4");
  } else if (id === "impatient") { // swoopy hair, headphones, hoodie strings
    r(3, 1, 10, 3, L.hair); r(6, 0, 7, 1, L.hair); r(1, 3, 3, 4, L.hair); r(12, 3, 3, 3, L.hair); r(4, 4, 5, 1, L.hair); r(4, 1, 4, 1, L.dark);
    r(0, 3, 1, 5, "#f6efe6"); r(15, 3, 1, 5, "#f6efe6"); r(-1, 7, 2, 4, "#e2574c"); r(15, 7, 2, 4, "#e2574c");
    r(6, 15, 1, 2, "#fff6e4"); r(9, 15, 1, 2, "#fff6e4");
  } else if (id === "skeptical") { // soft hat, turned-up collar
    r(1, 5, 2, 4, L.hair); r(13, 5, 2, 4, L.hair);
    r(3, 0, 10, 4, "#8a7460"); r(5, -1, 6, 1, "#8a7460"); r(3, 3, 10, 1, "#e6bd62"); r(0, 4, 16, 1, "#75614f");
    r(4, 15, 3, 1, L.shade); r(9, 15, 3, 1, L.shade); r(7, 15, 2, 4, "#fff6e4");
  } else if (id === "researcher") { // explorer's hat, two plaits, satchel strap
    r(4, 0, 8, 3, "#ecdcae"); r(4, 2, 8, 1, "#b98a5a"); r(0, 3, 16, 1, "#d6c08a"); r(2, 4, 12, 1, L.hair);
    r(0, 5, 2, 9, L.hair); r(14, 5, 2, 9, L.hair); r(0, 12, 2, 1, "#e2574c"); r(14, 12, 2, 1, "#e2574c");
    r(5, 15, 1, 1, "#9a6238"); r(6, 16, 2, 1, "#9a6238"); r(8, 17, 2, 1, "#9a6238"); r(10, 18, 2, 2, "#9a6238");
  } else if (id === "critic") { // red beret, side hair, scarf
    r(1, 5, 2, 5, L.hair); r(13, 5, 2, 5, L.hair);
    r(1, 2, 14, 3, "#e2574c"); r(3, 0, 11, 2, "#e2574c"); r(4, 1, 4, 1, "#f08077"); r(9, -1, 1, 1, "#b8423a"); r(1, 4, 14, 1, "#b8423a");
    r(4, 15, 8, 1, "#e2574c"); r(9, 16, 2, 3, "#e2574c");
  } else if (id === "generator") { // cloud of yellow hair, lab coat
    r(2, 1, 12, 3, L.hair); r(3, -1, 3, 2, L.hair); r(7, -2, 3, 3, L.hair); r(11, -1, 3, 2, L.hair); r(0, 3, 3, 5, L.hair); r(13, 3, 3, 5, L.hair); r(4, 4, 3, 1, L.hair); r(9, 4, 3, 1, L.hair); r(5, 1, 2, 1, L.dark); r(10, 2, 2, 1, L.dark);
    r(7, 15, 2, 5, "#8fc1e3"); r(10, 16, 1, 2, "#e2574c");
  } else if (id === "fixer") { // yellow hard hat, overalls
    r(1, 5, 2, 4, L.hair); r(13, 5, 2, 4, L.hair); r(3, 5, 10, 1, L.hair);
    r(3, 0, 10, 4, "#f2c445"); r(5, -1, 6, 1, "#f2c445"); r(7, -1, 2, 5, "#ffe08a"); r(0, 4, 16, 1, "#d9a72c");
    r(4, 15, 8, 2, "#f6efe6"); r(5, 15, 1, 3, L.top); r(10, 15, 1, 3, L.top); r(7, 18, 2, 1, "#f2c445");
  }
}

/** One dark pixel around everything, which is what makes small sprites readable. */
function outline(g) {
  const img = g.getImageData(0, 0, W, H), src = new Uint8ClampedArray(img.data);
  const on = (x, y) => x >= 0 && y >= 0 && x < W && y < H && src[(y * W + x) * 4 + 3] > 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (on(x, y) || !(on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1))) continue;
    img.data.set([58, 42, 51, 255], (y * W + x) * 4);
  }
  g.putImageData(img, 0, 0);
}
export const SPRITE = { w: W, h: H, footX: 11, footY: 28 };

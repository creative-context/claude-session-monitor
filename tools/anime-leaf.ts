// Adds one rule to public/anime-layout.js, anime.js's layout module as built from its npm package:
// an element marked data-layout-leaf moves as one box. The module goes into every element under
// the root, measures each one and moves each on its own, and a part it hasn't seen before (a
// card's content drawn again, a new state's mark) it hides until the glide is halfway done or
// over, so a card showed empty while it glided. A grid it turns into a block while it moves, which
// a box that keeps its parts can't take. Marked, the card, row or meter is measured and moved as
// a whole, its parts drawn as they are inside it, and Last 7 Days measures about a tenth of what
// it did. Run it after building the module again; run twice, it changes nothing:
//
//   bun tools/anime-leaf.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const file = join(import.meta.dir, "..", "public", "anime-layout.js");
let src = readFileSync(file, "utf8");
const MARK = "data-layout-leaf";
const NOTE = ` * Then: bun tools/anime-leaf.ts (an element marked ${MARK} moves as one box)\n`;

// Where the module walks into an element's children (three places), and where it turns a grid
// into a block while it moves.
const edits: [string, string][] = [
  ["let y=_.lastElementChild;while(y)X.push(y,U)", `let y=(_.hasAttribute("${MARK}")?null:_.lastElementChild);while(y)X.push(y,U)`],
  ["let y=_.lastElementChild;while(y)X.push(y,Z)", `let y=(_.hasAttribute("${MARK}")?null:_.lastElementChild);while(y)X.push(y,Z)`],
  ["let W=_.lastElementChild;while(W)X.push(W,U)", `let W=(_.hasAttribute("${MARK}")?null:_.lastElementChild);while(W)X.push(W,U)`],
  [`if(C.measuredDisplay==="grid"||A.measuredDisplay==="grid")M.style.setProperty("display","block","important");`,
    `if(!M.hasAttribute("${MARK}")&&(C.measuredDisplay==="grid"||A.measuredDisplay==="grid"))M.style.setProperty("display","block","important");`],
];
let changed = 0;
for (const [from, to] of edits) {
  if (src.includes(to)) continue; // done before
  const n = src.split(from).length - 1;
  if (n !== 1) {
    console.error(`anime-leaf: expected one "${from.slice(0, 50)}…", found ${n}. The module changed: look at it again.`);
    process.exit(1);
  }
  src = src.replace(from, to);
  changed++;
}
if (!src.includes(NOTE)) src = src.replace(/( \* Built with: [^\n]*\n)/, `$1${NOTE}`);
writeFileSync(file, src);
console.log(changed ? `anime-leaf: ${changed} of ${edits.length} places changed` : "anime-leaf: already in place");

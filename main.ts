// Kestrel Vale — Ring Runner: entrypoint.
//
// The game itself is the static site under game/ (open game/index.html in
// a desktop browser, or run `node serve.ts`). This program hands the
// entry in: it copies game/ and screenshots/ to the output directory and
// writes dossier.json with the vendored make.fun library, exactly as the
// competition's gate will rebuild it. The copy is byte-for-byte and the
// dossier is a pure function of those files, so two runs write identical
// output. Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's caps: four screenshots of at most 256 KiB, a game tree of
// at most 993 entries and 48 MiB, paths of at most 1000 bytes.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
console.log('Kestrel Vale: game, screenshots and dossier.json written to', out);

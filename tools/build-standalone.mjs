import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { Script } from 'node:vm';

const root = new URL('../', import.meta.url);
const scripts = ['physics.js', 'renderer.js', 'motion.js', 'game.js'];
const names = ['index.html', 'style.css', ...scripts];
const parts = await Promise.all(names.map(name => readFile(new URL(name, root), 'utf8')));
const bundle = parts.slice(2).join('\n;\n');
new Script(bundle, {filename: 'jelly-standalone.js'});
let html = parts[0].replace('<link rel="stylesheet" href="style.css">', `<style>\n${parts[1]}\n</style>`);
for (const name of scripts) html = html.replace(`  <script src="${name}" defer></script>\n`, '');
html = html.replace('</body>', `<script>\n${bundle.replace(/<\/script/gi, '<\\/script')}\n</script>\n</body>`);
if (/<script\b[^>]*\bsrc=|<link\b[^>]*\bhref=/i.test(html)) throw new Error('External dependency remains');
const ids = new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g), match => match[1]));
const missing = Array.from(parts.at(-1).matchAll(/\$\('([^']+)'\)/g), match => match[1]).filter(id => !ids.has(id));
if (missing.length) throw new Error(`Missing game controls: ${missing.join(', ')}`);
for (const relative of ['publish/index.html', 'share/啵啵果冻.html']) {
  const target = new URL(relative, root);
  await mkdir(new URL('./', target), {recursive: true});
  const temporary = new URL(`${relative}.building`, root);
  await writeFile(temporary, html, 'utf8');
  await rename(temporary, target);
}
console.log(`Standalone game updated: ${Buffer.byteLength(html)} bytes, no external resources.`);

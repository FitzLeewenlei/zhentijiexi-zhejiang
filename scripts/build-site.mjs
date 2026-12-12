import { cp, mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';

const output = new URL('../dist/', import.meta.url);
await mkdir(output, { recursive: true });
for (const name of [
  'index.html', 'icons.js', 'account.js', 'learning.js', 'app.js', 'wordcard.js', 'wordbook.js', 'review.js', 'styles.css', 'zhejiang.css',
  'practice.js', 'practice-store.js', 'ink.js', 'practice.css',
  'study-abroad-2019.png', 'legacy-wordbook.html', 'legacy-wordbook.js'
]) {
  await copyFile(new URL('../' + name, import.meta.url), new URL(name, output));
}
for (const name of ['data', 'dict']) {
  await cp(new URL('../' + name, import.meta.url), new URL(name, output), { recursive: true });
}

// Older bookmarks saved only the translation. Never choose between different originals.
const catalog = JSON.parse(await readFile(new URL('data/catalog.json', output), 'utf8'));
const originals = new Map();
for (const [year, units] of Object.entries(catalog)) {
  for (const { id } of units) {
    const lesson = JSON.parse(await readFile(new URL('data/' + year + '/' + id + '.json', output), 'utf8'));
    for (const { zh, en } of lesson.passages.flatMap(passage => passage.sentences)) {
      if (!zh) continue;
      if (!originals.has(zh)) originals.set(zh, en);
      else if (originals.get(zh) !== en) originals.set(zh, null);
    }
  }
}
await writeFile(new URL('word-sources.json', output), JSON.stringify(Object.fromEntries(originals)));

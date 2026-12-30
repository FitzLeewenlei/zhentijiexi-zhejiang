import { rm, cp, mkdir, copyFile, readFile, readdir, writeFile } from 'node:fs/promises';
import { bookletRegions } from '../server/booklets.js';

const output = new URL('../dist/', import.meta.url);
const library = new URL('../server/library/',import.meta.url);
await mkdir(output, { recursive: true });
await mkdir(library,{recursive:true});
await rm(new URL('word-sources.json',output),{force:true});
const admin = new URL('admin/',output);
await mkdir(admin,{recursive:true});
await cp(new URL('../study/',import.meta.url),new URL('study/',output),{recursive:true});
for (const name of ['index.html','admin.css','admin.js','teaching.html','teaching.js','docx.js','grades.js']) {
  await copyFile(new URL('../admin/'+name,import.meta.url),new URL(name,admin));
}
for (const name of [
  'icons.js', 'account.js', 'learning.js', 'app.js', 'wordcard.js', 'wordbook.js', 'review.js', 'styles.css', 'zhejiang.css',
  'practice.js', 'practice-store.js', 'ink.js', 'practice.css', 'word-marks.js',
  'study-abroad-2019.png', 'legacy-wordbook.html', 'legacy-wordbook.js'
]) {
  await copyFile(new URL('../' + name, import.meta.url), new URL(name, output));
}
// Only catalogs remain static. Remove any public papers from an older in-place build.
await cp(new URL('../dict/',import.meta.url),new URL('dict/',output),{recursive:true});
for (const name of ['data', ...bookletRegions]) {
  const folder = new URL(name+'/',output);
  const target = new URL(name+'/',library);
  await rm(folder,{force:true,recursive:true});
  await rm(target,{force:true,recursive:true});
  await mkdir(folder,{recursive:true});
  await cp(new URL('../'+name,import.meta.url),target,{recursive:true});
  await copyFile(new URL('catalog.json',target),new URL('catalog.json',folder));
}

// Add the official number, record URL and local PNG file only after approval.
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const { publicSecurity } = JSON.parse(await read('deploy/filing.json'));
let securityLink = '';
if (publicSecurity !== null) {
  const { number, url, icon } = publicSecurity;
  const official = new URL(url);
  if (official.protocol !== 'https:' || !['beian.mps.gov.cn', 'www.beian.gov.cn'].includes(official.host) ||
      official.username || official.password || !/^[\u4e00-\u9fff\d ]+网安备 *\d+ *号$/.test(number) ||
      !/^[a-zA-Z0-9_-]+\.png$/.test(icon)) throw new Error('Check the official public security filing.');
  await copyFile(new URL('../deploy/' + icon, import.meta.url), new URL('police.png', output));
  securityLink = '<a target="_blank" rel="noopener noreferrer" href="' + official.href.replaceAll('&', '&amp;') +
    '"><img src="/police.png" width="18" height="18" alt="">' + number + '</a>';
}
const index = (await read('index.html')).replace('<!-- public-security-filing -->', () => securityLink);
const filing = index.match(/<div class="site-filing">[\s\S]*?<\/div>/)?.[0];
if (!filing) throw new Error('Missing site filing.');
const notice = (await read('deploy/restricted.html')).replace('<!-- site-filing -->', () => filing);
await writeFile(new URL('index.html', output), index);
await writeFile(new URL('restricted.html', output), notice);

// Older bookmarks saved only the translation. Never choose between different originals.
const catalog = JSON.parse(await readFile(new URL('data/catalog.json', output), 'utf8'));
const originals = new Map();
for (const [year, units] of Object.entries(catalog)) {
  for (const { id } of units) {
    const lesson = JSON.parse(await readFile(new URL('data/' + year + '/' + id + '.json', library), 'utf8'));
    for (const { zh, en } of lesson.passages.flatMap(passage => passage.sentences)) {
      if (!zh) continue;
      if (!originals.has(zh)) originals.set(zh, en);
      else if (originals.get(zh) !== en) originals.set(zh, null);
    }
  }
}
await writeFile(new URL('word-sources.json', library), JSON.stringify(Object.fromEntries(originals)));

// The new booklet has no token annotations. Link regular inflections back to
// unambiguous dictionary headwords, without modifying the dictionary or the saved spelling.
const entries = new Map();
for (const file of await readdir(new URL('dict/', output))) {
  if (!file.endsWith('.json')) continue;
  const shard = JSON.parse(await readFile(new URL('dict/' + file, output), 'utf8'));
  for (const [key, value] of Object.entries(shard)) entries.set(key, value);
}
const aliases = new Map();
function link(form, word) {
  if (entries.has(form)) return;
  aliases.set(form, aliases.has(form) && aliases.get(form) !== word ? null : word);
}
for (const [word, { senses = [] }] of entries) {
  if (!/^[a-z]{3,}$/.test(word)) continue;
  const verb = senses.some(s => /^v[ti]?\./.test(s));
  if (!verb && !senses.some(s => /^n\./.test(s))) continue;
  const y = /[^aeiou]y$/.test(word);
  link(y ? word.slice(0,-1)+'ies' : word + (/(s|x|z|ch|sh)$/.test(word) ? 'es' : 's'),word);
  if (verb) {
    link(y ? word.slice(0,-1)+'ied' : word.replace(/e$/,'')+'ed',word);
    link(word.replace(/([^e])e$/,'$1')+'ing',word);
    if (/^[^aeiou]+[aeiou][bdgmnpt]$/.test(word)) {
      link(word+word.at(-1)+'ing',word);
      link(word+word.at(-1)+'ed',word);
    }
  }
}
for (const region of bookletRegions) {
  const catalog = JSON.parse(await readFile(new URL(region+'/catalog.json', output), 'utf8'));
  for (const year of Object.keys(catalog)) {
    const file = new URL(region+'/' + year + '.json', library);
    const paper = JSON.parse(await readFile(file, 'utf8'));
    for (const unit of paper.units) {
      const tokens = new Set(JSON.stringify(unit).toLowerCase().match(/[a-z]+/g));
      unit.lemmas = Object.fromEntries([...tokens].filter(k=>aliases.get(k)).map(k=>[k,aliases.get(k)]));
    }
    await writeFile(file, JSON.stringify(paper));
  }
}

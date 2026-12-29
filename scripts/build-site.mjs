import { cp, mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';

const output = new URL('../dist/', import.meta.url);
await mkdir(output, { recursive: true });
for (const name of [
  'icons.js', 'account.js', 'learning.js', 'app.js', 'wordcard.js', 'styles.css', 'zhejiang.css',
  'study-abroad-2019.png', 'legacy-wordbook.html', 'legacy-wordbook.js'
]) {
  await copyFile(new URL('../' + name, import.meta.url), new URL(name, output));
}
for (const name of ['data', 'dict']) {
  await cp(new URL('../' + name, import.meta.url), new URL(name, output), { recursive: true });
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

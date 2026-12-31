#!/usr/bin/env python3
"""Build static study pages from a built release. Usage: python3 scripts/build-selfstudy.py RELEASE NEW_DIRECTORY"""
from hashlib import sha256
from pathlib import Path
import json
import re
import string
import sys

src = Path(sys.argv[1]).resolve(strict=True)
out = Path(sys.argv[2])
assets = {}
regions = dict(data=154, shandong=180, henan=216, sichuan=10, liaoning=16, jiangsu=42)

def check(ok, msg):
    if not ok:
        raise ValueError(msg)

def read(name):
    p = src / name
    check(p.resolve(strict=True) == p and p.is_file(), name)
    return p.read_bytes()

def original(name):
    return read('dist/' + name).decode()

def cut(s, a, b, new=''):
    i = s.index(a)
    return s[:i] + new + s[s.index(b, i + len(a)):]

def once(s, old, new=''):
    check(s.count(old) == 1, 'Unexpected source layout: ' + old)
    return s.replace(old, new)

def save(name, s):
    denied = r'\bAccount\b|/api/|/study/|/admin/|wordbook|account-change|激活码|付费|登录|云端|注册|购买|收费|单词本|作业管理'
    check(not re.search(denied, s, re.I), name + ' contains a private dependency')
    assets[name] = s.encode()

def lesson(path):
    raw = read('server/library/' + path)
    assets[path] = raw
    return json.loads(raw)

# Only material explicitly referenced by one of the six catalogs is copied.
keys = set()
for region, expected in regions.items():
    count = 0
    for year, entries in lesson(region + '/catalog.json').items():
        check(re.fullmatch('[0-9]{4}', year) and entries, 'bad year')
        ids = [u['id'] for u in entries]
        check(all(re.fullmatch('[a-zA-Z0-9_-]+', i) for i in ids) and len(set(ids)) == len(ids), year)
        if region == 'data':
            units = [lesson(f'data/{year}/{i}.json') for i in ids]
        else:
            units = lesson(f'{region}/{year}.json')['units']
        check([u['id'] for u in units] == ids, region + year)
        for unit in units:
            key = (year, unit.get('sheetId') or unit['id'])
            check(key not in keys, 'duplicate answer key ' + repr(key))
            keys.add(key)
            if unit.get('figure'):
                check(unit['figure']['src'] == 'study-abroad-2019.png', 'unknown image')
        count += len(units)
    check(count == expected, region + ' count ' + str(count))

for c in string.ascii_lowercase:
    name = 'dict/' + c + '.json'
    assets[name] = read('dist/' + name)
    check(isinstance(json.loads(assets[name]), dict), name)
for name in ['styles.css', 'zhejiang.css', 'practice.css', 'study-abroad-2019.png']:
    assets[name] = read('dist/' + name)
for name in ['icons.js', 'ink.js']:
    save(name, original(name))

assets['practice.css'] += """
#storage-info {border:1px solid #d6e3f3;background:#fff;color:#235594;font-size:14px;font-weight:550;white-space:nowrap;border-radius:10px;padding:7px 12px;cursor:pointer}
#storage-info:hover {background:#f2f7ff}
#storage-notice {padding:24px;width:min(410px,90vw);border:0;border-radius:18px;color:#182c48;box-shadow:0 12px 45px #0f27402b}
#storage-notice::backdrop {background:#0e253354}
#storage-notice h2 {font-size:19px;margin:0 0 10px}
#storage-notice p {font-size:15px;line-height:1.75;color:#37485f;margin:8px 0}
#storage-notice form {margin-top:16px;text-align:right}
#storage-notice button {background:#195aa9;color:white;border-radius:10px;padding:9px 16px;border:0;cursor:pointer}
@media(max-width:580px){#storage-info {font-size:12px;padding:7px 8px}.topbar-actions{gap:6px}}
""".encode()
html = original('index.html')
html = once(html, '  <script src="account.js" defer></script>\n')
html = cut(html, '      <button type="button" class="account-button"', '\n',
           '      <button type="button" id="storage-info" aria-haspopup="dialog" aria-controls="storage-notice">保存说明</button>')
html = cut(html, '    <button type="button" class="type-link" id="wordbook-open"', '  </nav>')
html = cut(html, '  <button class="text-button" type="button" id="report-lesson"', '\n')
html = cut(html, '    <div id="word-marks"', '    <button type="button" class="icon-button" id="dict-close"', '    <span>词典</span>\n')
html = cut(html, '  <div id="mark-status"', '  <div id="dict-content"')
html = html[:html.index('  <p id="wordbook-status"')] + """</dialog>
<dialog id="storage-notice" aria-labelledby="storage-title">
  <h2 id="storage-title">作答与笔迹保存在本机</h2>
  <p>在同一设备、同一浏览器打开相同省份、年份和题型，切到「刷题」就能继续。你的作答和笔迹不会上传。</p>
  <p>换设备或浏览器后无法带过去。清除网站数据或结束无痕浏览可能丢失记录。共用设备上的其他人也可能看到本机记录。</p>
  <form method="dialog"><button autofocus>知道了</button></form>
</dialog>
<noscript>请开启浏览器的 JavaScript 功能后查看学习资料。</noscript>
</body>
</html>
"""
check('鲁ICP备2026004734号-3' in html and 'https://beian.miit.gov.cn/' in html, 'ICP footer')
save('learning.js', """'use strict';
const Learning = (() => {
  const key = k => 'selfstudy-' + k;
  return {
    values(){try{return {sidebar:localStorage.getItem(key('sidebar')),pos:localStorage.getItem(key('pos'))}}catch{return {}}},
    set(k,v){try{localStorage.setItem(key(k),v)}catch{}}
  };
})();
document.getElementById('storage-info').onclick = () => document.getElementById('storage-notice').showModal();
""")
store = original('practice-store.js')
store = store[store.index('let database;'):store.index('async function local(')]
store = once(store, 'request.onerror = () => reject(request.error);', '''request.onerror = () => {database=undefined; reject(request.error);};
    request.onblocked = () => {database=undefined; reject(Error("blocked"));};''')
save('practice-store.js', store + """
async function local(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sheets', value ? 'readwrite' : 'readonly');
    const store = tx.objectStore('sheets');
    const request = value ? store.put(value, key) : store.get(key);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
    if (value) tx.commit?.();
  });
}
export function sheetStore(year, unit, {apply, report}) {
  const key = 'guest/practice/' + year + '/' + unit;
  let closed = false, latest, readOK = false;
  local(key).then(row => {
    if (closed) return;
    readOK = true;
    apply(row?.sheet || {answers:{},strokes:[]});
    report('作答与笔迹保存在本机');
  }).catch(() => {
    if (closed) return;
    readOK = false;
    apply({answers:{},strokes:[]});
    report('无法读取本机记录，本次练习不会保存。', 'warning');
  });
  async function edit(sheet) {
    if (!readOK || closed) return;
    const draft = latest = {sheet, revision:0, token:String(Date.now())};
    report('保存中…');
    try {
      await local(key, draft);
      if (!closed && latest === draft) report('已保存到本机');
    } catch {
      if (!closed && latest === draft) report('本机保存失败，请检查存储空间。','retry');
    }
  }
  return {edit, retry(){if (latest) void edit(latest.sheet)}, destroy(){closed=true}};
}
""")
def figures(s):
    return once(s, 'E(unit.figure.src)', 'E(new URL(unit.figure.src,import.meta.url).href)')

app = original('app.js')
app = cut(app, '  const access=Account.user?.access;', '  const stamp=++generation;')
app = once(app, 'await fetch(path);', "await fetch(new URL(path,import.meta.url),{credentials:'omit'});")
app = once(app, "const paperJSON=path=>cachedJSON('/api/library/'+path+'?view='+mode);", 'const paperJSON=cachedJSON;')
app = cut(app, '    if(error.status===403 || error.status===401){', """    $('#lesson-content').innerHTML='<p role="alert">此篇""")
app = cut(app, 'function applyAccess(){','  hydrateIcons();sidebar();','async function start(){\n')
app = app[:app.index('\nstart();')]+ '\nstart();\n'
app = once(app, '!Account.user?.access && region','region')
app = once(app, "    if(!solving)Dictionary.paintMarks($('#lesson-content'));\n")
app = once(app, "  Dictionary.paintMarks($('#answer-dialog'));\n")
save('app.js', figures(app))
practice = original('practice.js')
practice = cut(practice, '    if(Account.user?.access?.practice', '\n  }\n  function report(message, state)')
practice = cut(practice, "    if (state === 'conflict') {", '    pins.status(message, state);')
for part in ['  let lastSubmission;\n', '    lastSubmission=undefined;\n', 'if (Account.user !== undefined || Account.error) ', "  document.addEventListener('account-change', openStore, options);\n"]:
    practice = once(practice, part)
save('practice.js', figures(practice))
save('word-marks.js', next(x for x in original('word-marks.js').splitlines() if x.startswith('export const englishWords = ')) + '\n')
word = original('wordcard.js')
word = word[word.index('export const Dictionary'):]
word = cut(word, '  const bookKey', '  async function entry(word)', "  const card = $('#dictionary-dialog');\n")
word = cut(word, '  async function studyDefinition(item)', '    const stamp=++generation;', '  async function openEntry(item){\n')
word = cut(word, '    activeWord=item;', '    const heading=')
word = cut(word, "    $('#youdao-link').href=", '\n')
word = once(word, "fetch('dict/'+key+'.json')", "fetch(new URL('dict/'+key+'.json',import.meta.url),{credentials:'omit'})")
word = word[:word.index('    if(fromBook){')] + """  }
  let player;
  document.addEventListener('click',event=>{
    const button=event.target.closest('button[data-voice]');
    if(!button)return;
    const status=$('.pronunciation-status');
    const synth=window.speechSynthesis;
    const locale=button.dataset.voice==='2'?'en-US':'en-GB';
    const voices=synth?.getVoices().filter(v=>v.localService && /^en[-_]/i.test(v.lang))||[];
    const voice=voices.find(v=>v.lang.replace('_','-')===locale);
    if(!voice){status.textContent='此设备没有对应的本地英语语音。';return}
    status.textContent='';
    if(player) synth.cancel();
    player=new SpeechSynthesisUtterance(button.dataset.spoken);
    player.lang=locale;
    player.voice=voice;
    player.onerror=()=>{if(status.isConnected) status.textContent='此设备暂时无法播放。'};
    synth.speak(player);
  });
  card.addEventListener('close',()=>{
    if(player)window.speechSynthesis?.cancel();
    player=null;
    if(!card.open)$('#dict-content').replaceChildren();
  });
  return {open,labels};
})();
"""
save('wordcard.js', word)

def digest(files):
    h = sha256()
    for path in sorted(files):
        h.update((sha256(files[path]).hexdigest() + '  ' + path + '\n').encode())
    return h.hexdigest()

version = 'learn-' + digest(assets)[:14]
for f in ['styles.css','zhejiang.css','practice.css','app.js','learning.js','icons.js']:
    html = once(html, '="' + f + '"', '="/' + version + '/' + f + '"')
assets = {version + '/' + k:v for k,v in assets.items()}
save('index.html', html)
out.mkdir(mode=0o755, exist_ok=False)
for name, payload in assets.items():
    f = out / name
    f.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
    f.write_bytes(payload)
print('verified units:',len(keys), 'files:',len(assets), 'prefix:',version, 'sha256:',digest(assets))

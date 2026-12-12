import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function verifyPracticeRoute(page, year, id) {
  const paper = page.locator('#exam-paper');
  const lesson = JSON.parse(await readFile(new URL('../data/'+year+'/'+id+'.json', import.meta.url), 'utf8'));
  const source = year + '/' + id;
  await page.locator('.mode-nav [data-mode=practice]').evaluate(button => button.click());
  await paper.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('mode'), 'practice');
  const summary = await paper.evaluate(root => ({
    choiceNumbers:[...root.querySelectorAll('[data-question]')].map(el => el.dataset.question),
    fields:[...root.querySelectorAll('[data-response]')].map(el => el.dataset.response),
    options:root.querySelectorAll('[data-pick]').length,
    targets:root.querySelectorAll('.exam-tag').length,
    text:[...root.querySelectorAll('.exam-passage p')].map(el => {
      const copy = el.cloneNode(true);
      for (const blank of copy.querySelectorAll('.exam-blank')) blank.replaceWith('[' + blank.querySelector('select').dataset.response + ']');
      for (const number of copy.querySelectorAll('.exam-tag')) number.remove();
      for (const graphic of copy.querySelectorAll('table,figure')) graphic.remove();
      return copy.textContent.replace(/\s/g,'');
    }),
    leaks:document.querySelectorAll('#lesson-content :is(.answer-word,.full-answer,.sentence-card,[data-answer],.key-row,#model)').length,
    selected:root.querySelectorAll('[aria-pressed=true]').length,
    overflow:root.scrollWidth - root.clientWidth
  }));
  assert.equal(summary.leaks + summary.selected,0,source);
  assert.ok(summary.overflow <= 1,source + ' overflow ' + summary.overflow);
  const numbers = lesson.questions?.map(q => String(q.n)) ?? [];
  if (id === 'writing') {
    assert.deepEqual(summary.fields,['writing']);
    assert.deepEqual(summary.text,lesson.prompt.map(p => p.replace(/\s/g,'')),source);
    assert.equal(await paper.locator('img').count(),Number(Boolean(lesson.figure)));
    assert.equal(await paper.locator('table').count(),Number(Boolean(lesson.table)));
    return;
  }
  assert.deepEqual(summary.choiceNumbers, ['bank','gap'].includes(id) ? [] : numbers,source);
  assert.deepEqual(summary.fields, id.startsWith('r') ? [] : numbers,source);
  assert.equal(summary.options,lesson.questions.reduce((n,q) => n + Object.keys(q.options || {}).length, 0),source);
  if (id === 'e2c') assert.equal(summary.targets,5,source);
  if (lesson.note) assert.equal(await paper.locator('.exam-note').textContent(),lesson.note);
  const paragraphs = id === 'c2e' ? [] : lesson.passages.map(p => {
    let en = p.en;
    for (const [a,b,n] of [...p.spans].sort((a,b)=>b[0]-a[0])) en = en.slice(0,a)+'['+n+']'+en.slice(b);
    return en.replace(/\s/g,'');
  });
  assert.deepEqual(summary.text,paragraphs,source);
}

async function draw(page, locator, offset = 0) {
  await locator.scrollIntoViewIfNeeded();
  const {x,y,width,height} = await locator.boundingBox();
  const start = x + 2, top = y + height/2 + offset;
  await page.mouse.move(start,top);
  await page.mouse.down();
  await page.mouse.move(x+width-2,top+1,{steps:10});
  await page.mouse.up();
}
const practiceURL = (base, year, id) => base + '/?mode=practice&year=' + year + '&unit=' + id;
async function practice(page, base, year, id) {
  await page.goto(practiceURL(base,year,id), {waitUntil:'domcontentloaded'});
  await page.locator('#ink-open').waitFor();
}
const saved = page => page.locator('#draft-status').filter({hasText:'已保存到云端'}).waitFor();
const lines = page => page.locator('.ink-layer path');

export async function guestInk(base, context) {
  const device = await context({viewport:{width:1240,height:870},hasTouch:true});
  const page = await device.newPage();
  await page.route('**/api/auth/me',route => route.fulfill({status:401,json:{}}));
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  await page.goto(base);
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('.brand-name').textContent(),'浙江省专升本英语历年真题');
  assert.deepEqual(await page.locator('.mode-nav .type-card-name').allTextContents(),['刷题','历年真题解析','我的单词本']);
  assert.equal(await page.locator('#year option').count(),14);
  assert.equal(await page.locator('#type-nav [data-unit]').count(),11);
  await page.locator('#ink-open').click();
  const word = page.locator('.exam-passage [data-pin]').nth(12);
  await page.locator('[data-color="2"]').click();
  await page.locator('[data-width="4"]').click();
  await draw(page,word);
  assert.equal(await lines(page).first().getAttribute('stroke-width'),'4');
  assert.equal(await lines(page).first().getAttribute('stroke'),'#dc3645');
  await page.locator('[data-tool=marker]').click();
  const other = page.locator('.exam-passage [data-pin]').nth(1);
  await draw(page,other);
  assert.equal(await lines(page).count(),2);
  await page.locator('[data-tool=eraser]').click();
  await draw(page,other);
  assert.equal(await lines(page).count(),1);
  await page.locator('[data-tool=undo]').click();
  assert.equal(await lines(page).count(),2);
  await page.locator('[data-tool=redo]').click();
  assert.equal(await lines(page).count(),1);
  await page.locator('[data-tool=back]').click();
  await page.locator('[data-pick="1"][data-value=B]').click();
  await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  await page.reload();
  await page.locator('#ink-open').waitFor();
  assert.equal(await lines(page).count(),1);
  assert.equal(await page.locator('[data-pick="1"][aria-pressed=true]').getAttribute('data-value'),'B');
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(() => {
    const word = document.querySelectorAll('.exam-passage [data-pin]')[12].getBoundingClientRect();
    const path = document.querySelector('.ink-layer path').getBoundingClientRect();
    return Math.abs(path.x - word.x) < 4 && Math.abs(path.y-word.y-word.height/2) < 2;
  });
  // Windows Chrome can restore the previous question's scroll position on reload.
  // Let the desktop sidebar's resize animation finish before using touch coordinates.
  await page.evaluate(async () => {
    window.scrollTo({top:0,behavior:'instant'});
    await Promise.allSettled(document.querySelector('#main-shell').getAnimations().map(animation => animation.finished));
  });
  await page.locator('#ink-open').click();
  await other.scrollIntoViewIfNeeded();
  const pos = await other.boundingBox();
  await page.touchscreen.tap(pos.x + 6, pos.y + 8);
  assert.equal(await lines(page).count(),2);
  await page.locator('[data-tool=clear]').click();
  assert.equal(await lines(page).count(),0);
  await page.locator('[data-tool=undo]').click();
  assert.equal(await lines(page).count(),2);
  await page.locator('[data-tool=clear]').click();
  await page.keyboard.press('Escape');
  await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  await page.reload();
  await page.locator('#ink-open').waitFor();
  assert.equal(await lines(page).count(),0);
  await page.locator('#practice-actions [data-check]').click();
  await page.locator('#check-dialog .exam-score b').filter({hasText:'1'}).waitFor();
  await page.locator('#check-dialog [data-mode=analysis]').click();
  await page.locator('#answers').waitFor();
  assert.equal(await page.locator('#ink-open').count(),0);
  await page.goBack();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('[data-pick="1"][aria-pressed=true]').count(),1);
  await practice(page,base,2026,'cloze');
  await page.selectOption('[data-response="36"]','A');
  assert.equal(await page.locator('[data-pick="36"][data-value=A]').getAttribute('aria-pressed'),'true');
  await page.locator('[data-pick="36"][data-value=C]').click();
  assert.equal(await page.locator('[data-response="36"]').inputValue(),'C');
  await practice(page,base,2023,'r2');
  await page.locator('[data-pick="6"][data-value=C]').click();
  await page.locator('.exam-pager [data-check]').click();
  assert.equal(await page.locator('#check-dialog .match').count(),1);
  await practice(page,base,2016,'cloze');
  await page.locator('#practice-actions [data-check]').click();
  assert.equal(await page.locator('.exam-result').nth(16).locator('span').textContent(),'对照');
  await practice(page,base,2018,'writing');
  await page.locator('textarea').fill('My writing <script>test</script>');
  await page.locator('#practice-actions [data-check]').click();
  assert.equal(await page.locator('#check-dialog script').count(),0);
  await page.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  await page.reload();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('textarea').inputValue(),'My writing <script>test</script>');
  await page.locator('#sidebar-toggle').click();
  await page.selectOption('#year','2019');
  await page.locator('#type-nav [data-unit=writing]').click();
  await page.locator('#ink-open').waitFor();
  assert.equal(await page.locator('textarea').inputValue(),'');
  await page.locator('.source-figure').waitFor();
  assert.deepEqual(errors,[]);
  await device.close();
}

export async function accountInk(base, first, second) {
  const a = await first.newPage(), b = await second.newPage();
  await practice(a,base,2026,'bank');
  await a.route('**/api/practice/**',route => route.request().method()==='PUT' ? route.abort() : route.continue());
  await a.selectOption('[data-response="26"]','B');
  await a.locator('#ink-open').click();
  await draw(a,a.locator('.exam-pool [data-pin]').nth(1));
  await a.locator('#draft-status button').filter({hasText:'重试'}).waitFor();
  await a.unroute('**/api/practice/**');
  await a.locator('#draft-status button').click();
  await saved(a);
  await practice(b,base,2026,'bank');
  assert.equal(await b.locator('[data-response="26"]').inputValue(),'B');
  assert.equal(await lines(b).count(),1);
  await b.locator('#ink-open').click();
  await b.locator('[data-tool=clear]').click();
  await saved(b);
  await a.selectOption('[data-response="26"]','C');
  await a.locator('#draft-status button').filter({hasText:'载入云端'}).waitFor();
  a.once('dialog', dialog => dialog.accept());
  await a.getByRole('button',{name:'载入云端'}).click();
  await a.locator('#draft-status').filter({hasText:'已载入云端记录'}).waitFor();
  assert.equal(await lines(a).count(),0);
  assert.equal(await a.locator('[data-response="26"]').inputValue(),'B');
  await a.close();
  await b.close();
}

import { sheetStore } from './practice-store.js';
import { createInk } from './ink.js';

const E = escapeHTML;
const ranges = {
  r1:'1–5', r2:'6–10', r3:'11–15', r4:'16–20', gap:'21–25', bank:'26–35', cloze:'36–55',
  short:'56–60', c2e:'61–65', e2c:'66–70', writing:'作文'
};
const passages = { r1:'Passage One', r2:'Passage Two', r3:'Passage Three', r4:'Passage Four' };
const sectionName = item => passages[item.id] ? item.title + ' ' + item.id.slice(1) : item.title;

export function practiceNav(sections, active) {
  return sections.map(({id, title}, i) => '<button type="button" class="paper-link" data-unit="' + id +
    '" title="' + sectionName({id,title}) + '" ' + (active === id ? 'aria-current="page"' : '') +
    '><span class="paper-index">' + String(i+1).padStart(2, '0') + '</span><span class="paper-unit">' +
    sectionName({id,title}) + '</span><span class="paper-range">' + ranges[id] + '</span></button>').join('');
}

// Anchors are stable across line wrapping, sidebar toggles and screen rotation.
const pinned = text => String(text ?? '').split(/(\s+)/).map(t => !t.trim() ? t : '<span data-pin>' + E(t) + '</span>').join('');
function blank(number, opts) {
  return '<label class="exam-blank" data-pin><b>' + number + '</b>' +
    '<select data-response="' + number + '" aria-label="第 ' + number + ' 题"><option value="">—</option>' +
    Object.entries(opts).map(([k,v]) => '<option value="' + E(k) + '">' + E(k + '. ' + v) + '</option>').join('') +
    '</select><span aria-hidden="true">—</span>' + icon('chevron') + '</label>';
}

function article(unit) {
  const questions = new Map(unit.questions.map(q => [q.n,q]));
  const underlined = new Set(unit.underlined || []);
  for (const q of unit.questions) {
    const part = q.stem?.match(/underlined (?:word|expression|phrase|sentence)\s*["“'‘]([^"'”’]+)["”'’]/i);
    if (part) underlined.add(part[1]);
  }
  return '<div class="exam-passage" lang="en">' + unit.passages.map(p => {
    const marks = p.spans.map(([start,end,n]) => ({start,end,n,blank:true}));
    for (const [start,end,n] of p.targets || []) marks.push({start,end,n});
    for (const word of underlined) {
      const start = p.en.toLowerCase().indexOf(word.toLowerCase());
      if (start >= 0) marks.push({start, end:start + word.length});
    }
    let html = '', cursor = 0;
    for (const m of marks.sort((a,b) => a.start - b.start)) {
      if (m.start < cursor) continue;
      html += pinned(p.en.slice(cursor,m.start));
      if (m.blank) html += blank(m.n, unit.options || questions.get(m.n).options);
      else html += (m.n ? '<b class="exam-tag" data-pin>' + m.n + '</b> ' : '') +
        '<u>' + pinned(p.en.slice(m.start,m.end)) + '</u>';
      cursor = m.end;
    }
    return '<p>' + html + pinned(p.en.slice(cursor)) + '</p>';
  }).join('') + '</div>';
}
function prompt(unit) {
  const figure = unit.figure ? '<figure><img data-pin class="source-figure" src="' + E(unit.figure.src) +
    '" alt="' + E(unit.figure.alt) + '"></figure>' : '';
  const table = unit.table ? '<figure><table class="source-table"><thead><tr>' +
    unit.table.headers.map(t => '<th>' + pinned(t) + '</th>').join('') + '</tr></thead><tbody>' +
    unit.table.rows.map(row => '<tr>' + row.map(t => '<td>' + pinned(t) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></figure>' : '';
  return unit.prompt.map((t,i) => '<p>' + pinned(t) + '</p>' + (!i ? figure + table : '')).join('');
}
function optionList(unit) {
  return '<div class="exam-pool" lang="en">' + Object.entries(unit.options).map(([letter,text]) =>
    '<div><b data-pin>' + letter + '.</b><span>' + pinned(text) + '</span></div>').join('') + '</div>';
}
function answerBox(number) {
  const writing = number === 'writing';
  return '<textarea data-pin class="written-response" aria-label="' + (writing ? '作文' : '第 ' + number + ' 题作答') +
    '" data-response="' + number + '" maxlength="' + (writing ? 20000 : 3000) + '" rows="' + (writing ? 17 : 3) +
    '" placeholder="' + (writing ? '在此输入作文…' : '在此作答…') + '" spellcheck="false"></textarea>' +
    (writing ? '<div id="writing-count" aria-live="polite"></div>' : '');
}
function question(q) {
  return '<article class="exam-question" data-question="' + q.n + '"><div class="exam-stem">' +
    '<b data-pin>' + q.n + '.</b>' + (q.stem ? '<span>' + pinned(q.stem) + '</span>' : '') + '</div>' +
    (q.options ? '<div class="exam-choices" role="group" aria-label="第 ' + q.n + ' 题选项">' +
      Object.entries(q.options).map(([k,v]) => '<button type="button" data-pick="' + q.n +
        '" data-value="' + E(k) + '" aria-pressed="false"><b data-pin>' + E(k) + '</b><span lang="en">' +
        pinned(v) + '</span></button>').join('') + '</div>' : answerBox(q.n)) + '</article>';
}
function paperContent(unit) {
  const id = unit.id;
  if (unit.note) return '<p class="exam-note" data-pin>' + E(unit.note) + '</p>';
  const directions = unit.directions || ({
    bank:'从词库中选择合适的单词，点击文中空格作答。',
    gap:'从下方七个选项中选出五项，点击文中空格作答。',
    cloze:'选择最合适的选项填入空格，可在文中或下方作答。'
  })[id];
  let html = directions ? '<p class="exam-direction">' + pinned(directions) + '</p>' : '';
  if (id === 'writing') return '<div class="exam-passage">' + prompt(unit) + '</div>' + answerBox('writing');
  if (id === 'bank') html += optionList(unit);
  if (id !== 'c2e') html += article(unit);
  if (id === 'gap') html += optionList(unit);
  if (!unit.options) html += unit.questions.map(question).join('');
  return html;
}
function results(unit, answers) {
  if (unit.id === 'writing') {
    return '<h3>我的作文</h3><p>' + E(answers.writing || '未作答') + '</p><h3>参考范文</h3><p>' +
      E(unit.essayTitle) + '</p>' + unit.passages.map(p => '<p>' + E(p.en) + '</p>').join('');
  }
  let correct = 0, graded = 0;
  const rows = unit.questions.map(q => {
    const answer = answers[q.n]?.trim();
    const accepted = q.a ? [q.a, ...(q.alternative || [])] : [];
    const match = accepted.includes(answer);
    if (match) correct++;
    if (q.a) graded++;
    const status = !q.a ? '对照' : !answer ? '未答' : match ? '正确' : '错误';
    const reference = q.a ? accepted.join(' / ') : q.answerText;
    return '<div class="exam-result"><b>' + q.n + '.</b><div><p>作答　' + E(answer || '未作答') +
      '</p><p>参考　' + E(reference) + '</p></div><span class="' + (match ? 'match' : q.a && answer ? 'wrong' : '') +
      '">' + status + '</span></div>';
  });
  const score = graded ? '<p class="exam-score">答对 <b>' + correct + '</b> / ' + graded + ' 道客观题</p>' : '';
  return score + (graded < unit.questions.length ? '<p>主观题和无确定选项的题目请对照解析，不计入自动评分。</p>' : '') + rows.join('');
}

export function createPractice({year, unit, sections}) {
  const id = unit.id, index = sections.findIndex(s => s.id === id);
  const root = $('#lesson-content'), actions = $('#practice-actions'), dialog = $('#check-dialog');
  const hasQuestions = Boolean(unit.questions?.length || id === 'writing');
  const total = unit.questions?.length || 1;
  const showCheck = '<button type="button" class="exam-primary" data-check>' + icon('check') + '核对答案</button>';
  const navButton = (offset, text) => {
    const to = sections[index + offset];
    return to ? '<button type="button" data-unit="' + to.id + '" title="' + sectionName(to) + '">' +
      (offset < 0 ? icon('back') : '') + text + (offset > 0 ? icon('arrow') : '') + '</button>' : '<span></span>';
  };
  $('#lesson-title').textContent = unit.title;
  actions.hidden = !hasQuestions;
  actions.innerHTML = '<span class="exam-progress"></span>' + showCheck;
  root.innerHTML = '<div class="exam-meta"><span>' + icon('file') + '第 ' + (index+1) + ' / ' + sections.length +
    ' 节</span><div id="draft-status" role="status"></div></div>' +
    '<section id="exam-paper" class="paper-' + id + '" aria-label="真题试卷"><div class="exam-heading">' +
    '<h2 data-pin>' + (passages[id] || (id === 'writing' ? 'Writing' : unit.title)) + '</h2>' +
    '<span data-pin>' + (id === 'writing' ? '书面表达' : '第 ' + ranges[id] + ' 题') +
    '</span></div>' + paperContent(unit) + '<svg class="ink-layer" aria-hidden="true"></svg></section>' +
    '<nav class="exam-pager" aria-label="切换试题">' + navButton(-1,'上一节') + (hasQuestions ? showCheck :
      '<button type="button" data-mode="analysis">查看解析</button>') + navButton(1,'下一节') + '</nav>' +
    (hasQuestions ? '<div class="exam-end"><button data-reset type="button">清除本节作答</button>' +
      '<button data-mode="analysis" type="button">查看本节解析 ' + icon('arrow') + '</button></div>' : '');
  if (!hasQuestions) return {destroy() {}};

  const paper = $('#exam-paper');
  let answers = {}, store, ready = false;
  const pins = createInk(paper, $('#ink-tools'), save);
  function save() {
    if (ready) store.edit({answers:{...answers}, strokes:pins.strokes()});
  }
  function update() {
    const n = Object.values(answers).filter(v => v.trim()).length;
    $('.exam-progress', actions).innerHTML = '已答 <b>' + n + '</b> / ' + total +
      '<progress value="' + n + '" max="' + total + '" aria-label="本节作答进度"></progress>';
    for (const el of $$('[data-response]', paper)) {
      const value = answers[el.dataset.response] || '';
      if (el.value !== value) el.value = value;
      if (el.tagName === 'SELECT') {
        el.nextElementSibling.textContent = value || '—';
        el.parentElement.classList.toggle('filled', Boolean(value));
      }
    }
    for (const el of $$('[data-pick]', paper)) {
      el.setAttribute('aria-pressed', String(answers[el.dataset.pick] === el.dataset.value));
    }
    if (id === 'writing') $('#writing-count').textContent = ((answers.writing || '').match(/[a-z]+(?:['’-][a-z]+)*/gi) || []).length + ' 词';
    $('[data-reset]', root).disabled = !Object.keys(answers).length;
  }
  function respond(key, value) {
    if (!ready) return;
    if (value) answers[key] = value;
    else delete answers[key];
    update();
    save();
  }
  function check() {
    if (!ready) return;
    dialog.innerHTML = '<div class="answer-modal-heading"><h2 id="check-title">核对答案</h2>' +
      '<button type="button" class="icon-button" data-close="check-dialog" aria-label="关闭核对答案">' + icon('close') +
      '</button></div><div class="answer-modal-content">' + results(unit,answers) +
      '</div><div class="answer-modal-footer"><button type="button" data-close="check-dialog">返回作答</button>' +
      '<button type="button" class="exam-primary" data-mode="analysis">查看详细解析' + icon('arrow') + '</button></div>';
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  function report(message, state) {
    const status = $('#draft-status');
    status.textContent = message;
    status.classList.toggle('warn', Boolean(state));
    const button = (label, action) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = action;
      status.append(b);
    };
    if (state === 'retry') button('重试', () => store.retry());
    if (state === 'conflict') {
      button('载入云端', () => store.resolveConflict(false));
      button('保留本次', () => store.resolveConflict(true));
    }
    pins.status(message, state);
  }
  function setReady(value) {
    ready = value;
    paper.inert = !ready;
    $('#ink-tools').hidden = !ready;
    for (const button of $$('[data-check]')) button.disabled = !ready;
  }
  function apply(sheet) {
    dialog.close();
    dialog.replaceChildren();
    answers = {...sheet.answers};
    pins.replace(sheet.strokes);
    setReady(true);
    update();
  }
  function openStore() {
    pins.close();
    store?.destroy();
    apply({answers:{},strokes:[]});
    setReady(false);
    report('正在载入作答…');
    if (Account.user !== undefined || Account.error) store = sheetStore(year,id,{apply,report});
  }
  const events = new AbortController();
  const options = {signal:events.signal};
  document.addEventListener('account-change', openStore, options);
  actions.addEventListener('click', e => { if (e.target.closest('[data-check]')) check(); }, options);
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !ready) return;
    if (b.hasAttribute('data-check')) check();
    if (b.dataset.pick) {
      const {pick, value} = b.dataset;
      respond(pick, answers[pick] === value ? '' : value);
    }
    if (b.hasAttribute('data-reset') && window.confirm('清除本节的所有作答？手写笔迹将保留。')) {
      answers = {};
      update();
      save();
    }
  }, options);
  paper.addEventListener('input', e => {
    if (e.target.dataset.response) respond(e.target.dataset.response, e.target.value);
  }, options);
  openStore();
  return {destroy() {
    events.abort();
    store?.destroy();
    pins.destroy();
  }};
}

import { $,E,actions,areaNames,button,checks,china,day,empty,heading,option,panel,rate,run,select,session,show,stats,table,tag,time,titleOf,toast } from '../study/shared.js';
import { readDocx,parseQuestions } from './docx.js';
import { exportGrades } from './grades.js';
const {api,verify}=session({base:'/api/admin/',identityPath:'me',login:'/admin/',channel:'zhixing-admin',me:r=>r.admin,
  header:id=>({'X-Admin-Request':'1',...(id?{'X-Admin-Account':id}:{})})});
const save=label=>'<button class="primary">'+label+'</button>';
const rights={practice:'刷题',analysis:'解析',wordbook:'单词本'};
const inputs=(id,html,extra='stack')=>'<form id="'+id+'" class="'+extra+'">'+html+'</form>';
const areaOptions=()=>Object.entries(areaNames).map(([k,v])=>option(k,v)).join('');
let state,group,roster=[],tasks,catalog=[],report,editor,dirty=false;
const groups=()=>state.groups.map(g=>option(g.id,g.name+' · '+g.size+' 人',g.id===group)).join('');
const plans=()=>state.templates.map(p=>option(p.id,p.name+' · '+p.validity+' 天')).join('');
const planSelect=()=>'<label>权限模板<select name="template" required>'+plans()+'</select></label>';
const simple=(n,t,v='',max=80)=>'<label>'+t+'<input name="'+n+'" maxlength="'+max+'" required value="'+E(v)+'"></label>';
const number=(n,t,v,max=3650)=>'<label>'+t+'<input type="number" name="'+n+'" required min="1" max="'+max+'" value="'+v+'"></label>';
const allowed=r=>Object.keys(rights).filter(k=>r[k]).map(k=>rights[k]).join('、');
async function openTab(name){
  if(dirty&&!confirm('编辑内容尚未发布，确认离开？'))return;
  dirty=false;
  editor=null;
  await verify();
  select(name);
  if(['classes','cards','tasks'].includes(name))state=await api('school/overview');
  if(['tasks','papers','feedback'].includes(name))catalog=(await api('editor/catalog')).items;
  await ({classes:classroom,cards,tasks:homework,papers:papersList,feedback})[name]();
}
actions.tab=openTab;
async function classroom(){
  if(!state.groups.some(g=>g.id===group))group=state.groups[0]?.id;
  roster=group?(await api('school/members?group='+group)).members:[];
  const create=inputs('createGroup',simple('name','新班级名称')+save('创建班级'),'tools');
  const choose=inputs('chooseGroup','<label>当前班级<select name="group">'+groups()+'</select></label>'+save('查看名单'),'tools');
  const add=inputs('addMembers','<label>学生 ID，多个可用空格或逗号分隔<input name="ids" required placeholder="例如 12, 38, 52"></label>'+save('加入班级'),'tools');
  const rows=roster.map(m=>[E(m.username)+'<p>ID '+m.id+'</p>',m.disabled?tag('已停用','warn'):m.expiresAt&&Date.parse(m.expiresAt)<=Date.now()?tag('已到期'):tag('正常','ok'),
    day(m.expiresAt),button('remove','移出班级',m.id,'light')]);
  const batch=state.templates.length?inputs('batchGrant',planSelect()+save('全班应用'),'tools'):button('tab','先创建权限模板','cards');
  show(heading('班级管理',button('tab','模板与激活码','cards','primary'))+
    '<div class="grid">'+panel('新建班级',create)+panel('查看班级',group?choose:empty('创建班级后，可以添加学生和布置作业。'))+'</div>'+
    (group?'<div class="grid">'+panel('添加学生',add+'<p>在学生管理中查看学生 ID。也可发放绑定班级的激活码。</p>')+
      panel('批量设置',batch+inputs('extend',number('days','给有期限的账号延期（天）',30)+save('全班延期'),'tools')+
      '<small>延期不改变长期账号和停用状态，已过期账号从今天算起。</small>')+'</div>'+
      panel(E(state.groups.find(g=>g.id===group).name)+' · '+rows.length+' 人',table(['学生','状态','有效期至','操作'],rows,'还没有成员。')):''));
}
actions.createGroup=async data=>{group=(await api('school/groups',data)).id;await openTab('classes');toast('已创建班级');};
actions.chooseGroup=async data=>{group=data.group;await classroom();};
async function members(ids,remove){
  await api('school/members',{group,ids,remove});
  await openTab('classes');toast('名单已更新');
}
actions.addMembers=({ids})=>members(ids.trim().split(/[\s,，、]+/),false);
actions.remove=id=>{if(confirm('确认从班级移出学生 #'+id+'？账号和作答记录会保留。'))return members([id],true);};
async function grant(body){
  if(!roster.length)throw Error('请先加入学生。');
  const plan=state.templates.find(t=>t.id===body.template);
  const detail=plan?'使用“'+plan.name+'”替换所有成员的功能、省份和有效期，有效期从今天起 '+plan.validity+' 天。':'给全班有期限的账号延期 '+body.days+' 天。';
  if(!confirm('当前班级共 '+roster.length+' 人。'+detail+'确认执行？'))return;
  const r=await api('school/grant',{...body,group,ids:roster.map(m=>String(m.id))});
  await openTab('classes');toast('已更新 '+r.count+' 人');
}
actions.batchGrant=grant;
actions.extend=({days})=>grant({days:Number(days)});
function cards(){
  const form=inputs('template',simple('name','模板名称')+number('days','激活后有效天数（含兑换当天）',180)+
    '<b>学习功能</b>'+checks('features',rights)+'<b>可用省份</b>'+checks('areas',areaNames)+save('保存模板'));
  const issue=inputs('issue',planSelect()+'<label>兑换后分班<select name="group">'+option('','不自动分班')+groups()+'</select></label>'+
    '<div class="tools">'+number('count','生成数量',1,100)+number('days','兑换期限（天）',7,365)+'</div>'+
    '<p class="note">学生在学习中心兑换，或者在登录、凭邀请码注册时使用。激活码将替换原有功能、省份和到期日。完整码仅显示一次。</p>'+save('生成激活码'));
  const rows=state.templates.map(t=>[E(t.name),allowed(t.rights),t.rights.provinces.map(k=>areaNames[k]).join('、'),t.validity+' 天']);
  const history=state.cards.map(c=>{
    const status=c.usedAt?'已兑换':c.revoked?'已撤销':Date.parse(c.expiresAt)<=Date.now()?'已过期':'待兑换';
    return [E(c.suffix),E(c.template),E(c.groupName||'—'),time(c.expiresAt),tag(status,c.usedAt?'ok':''),c.usedBy?'ID '+c.usedBy:
      status==='待兑换'?button('revoke','撤销',c.id,'danger'):'—'];
  });
  show(heading('权限模板与激活码')+'<div class="grid">'+panel('新建模板',form)+panel('发放激活码',rows.length?issue:empty('保存一个模板后即可发放。'))+'</div>'+
    ''+panel('可用模板',table(['名称','功能','省份','有效期'],rows))+
    panel('最近 200 个激活码',table(['尾号','模板','绑定班级','兑换截止','状态','学生或操作'],history)));
}
actions.template=async(data,f)=>{
  const form=new FormData(f);
  const features=form.getAll('features');
  await api('school/templates',{name:data.name,days:Number(data.days),provinces:form.getAll('areas'),
    ...Object.fromEntries(Object.keys(rights).map(k=>[k,features.includes(k)]))});
  await openTab('cards');toast('权限模板已保存');
};
actions.issue=async data=>{
  const {codes}=await api('school/cards',{...data,count:Number(data.count),days:Number(data.days)});
  $('#issue').innerHTML='<h3>已生成 '+codes.length+' 个激活码</h3><p>请立即保存，关闭后仅保留尾号。</p>'+
    '<textarea id="plain" readonly spellcheck="false" rows="6">'+E(codes.join('\n'))+'</textarea><div class="tools">'+
    button('copy','复制全部','','primary')+button('tab','已保存，关闭','cards')+'</div>';
};
actions.copy=async()=>{$('#plain').select();await navigator.clipboard.writeText($('#plain').value);toast('已复制');};
actions.revoke=async id=>{if(confirm('撤销后该激活码无法再兑换。确认撤销？')){await api('school/revoke',{id});await openTab('cards');}};
let area='zhejiang',year='',search='';
function picker(){
  return '<div class="tools"><label>省份<select id="area">'+areaOptions()+option('other','其他省份')+'</select></label>'+
    '<label>年份<select id="years"></select></label><label>搜索单元<input id="keyword" type="search" placeholder="题型或标题" value="'+E(search)+'"></label></div><div id="papers"></div>';
}
function filterCatalog(render){
  const reload=()=>{search=$('#keyword').value.trim();year=$('#years').value;
    const result=catalog.filter(c=>c.region===area&&c.year===year&&titleOf(c).toLowerCase().includes(search.toLowerCase()));
    $('#papers').innerHTML=render(result);
  };
  const update=()=>{
    area=$('#area').value;
    const years=[...new Set(catalog.filter(c=>c.region===area).map(c=>c.year))].sort().reverse();
    $('#years').innerHTML=years.map(y=>option(y,y+' 年',y===year)).join('');
    reload();
  };
  $('#area').value=area;$('#area').onchange=update;$('#years').onchange=reload;$('#keyword').oninput=reload;
  update();
}
async function homework(){
  tasks=(await api('teacher/tasks')).tasks;
  const rows=tasks.map(t=>[E(t.title)+'<p>'+E(t.groupName)+'</p>',time(t.deadline),t.submitted+' / '+t.total,
    t.canSubmit?tag('进行中','ok'):tag(t.closed?'已结束':'已截止'),button('report','成绩分析',t.id)+(t.canSubmit?button('close','结束',t.id,'light'):'')]);
  show(heading('班级作业')+panel('发布作业',state.groups.length?inputs('createTask',
    '<div class="tools">'+simple('title','作业名称','',120)+'<label>班级<select name="group">'+groups()+'</select></label>'+
    '<label>截止时间（北京时间）<input name="due" type="datetime-local" required value="'+china(Date.now()+7*86400000).slice(0,16)+'"></label></div>'+
    picker()+'<p>仅有标准答案的客观题自动评分。请先确认班级成员已开通对应省份和刷题权限。</p>'+save('发布到班级')):
    button('tab','先建一个班级','classes','primary'))+panel('作业记录',table(['作业','截止时间','已交 / 班级人数','状态','操作'],rows)));
  if(state.groups.length)filterCatalog(items=>'<label>作业单元<select name="lesson" required>'+items.filter(c=>c.enabled&&c.lesson!=='zhejiang:2026:short').map(c=>option(c.lesson,titleOf(c))).join('')+'</select></label>');
}
actions.createTask=async({title,lesson,due,group})=>{
  if(!confirm('确认向所选班级发布“'+title+'”？'))return;
  await api('teacher/tasks',{title,lesson,group,deadline:new Date(due+':00+08:00').toISOString()});
  await homework();toast('作业已发布');
};
actions.close=async id=>{if(confirm('结束后将停止接收作答。确认结束？')){await api('teacher/close',{id});await homework();}};
actions.report=async id=>{
  report=await api('teacher/report?id='+id);
  const {students,task,questions}=report;
  const done=students.filter(s=>s.submitted);
  const graded=done.filter(s=>s.graded);
  const right=graded.reduce((v,s)=>v+s.correct/s.graded,0);
  const sorted=questions.slice().sort((a,b)=>Number(b.graded)-Number(a.graded)||a.right-b.right);
  const rows=students.map((s,i)=>[E(s.username)+'<p>ID '+s.id+'</p>',s.submitted?tag('已交','ok'):tag('未交','warn'),
    time(s.submitted),s.graded?s.correct+' / '+s.graded:'—',rate(s.correct,s.graded),s.submitted?button('detail','查看作答',i):'—']);
  show(heading(task.title,button('tab','返回作业','tasks')+button('export','导出 Excel','','primary'))+
    stats([['班级人数',students.length],['已交',done.length],['未交',students.length-done.length],['平均正确率',rate(right,graded.length)]])+
    panel('逐题分析 · 优先讲解错误率高的题',table(['题号','参考答案','选项分布','正确率'],sorted.map(q=>[E(q.n),E(q.answer||'—'),
      Object.entries(q.counts).map(([k,v])=>E(k)+' '+v+'人（'+rate(v,done.length)+'）').join('　')||'—',q.graded?rate(q.right,done.length):'—']))+
      '<p>以当前班级成员为准，正确率仅统计已提交且有标准答案的客观题。</p>')+
    panel(E(task.groupName)+' · 学生名单',table(['学生','状态','交卷时间','答对 / 已判','正确率','详情'],rows))+'<div id="detail"></div>');
};
actions.detail=i=>{
  const s=report.students[i];
  $('#detail').innerHTML=panel(E(s.username)+' 的作答',report.questions.map(q=>'<div class="item"><b>'+E(q.n)+'　'+E(q.stem)+'</b><div class="text">'+E([s.answers[q.n],s.answers[q.n+'-2'],s.answers[q.n+'-fix']].filter(Boolean).join(' · '))+'</div></div>').join(''));
  $('#detail').scrollIntoView();
};
actions.export=()=>exportGrades(report);
function papersList(){
  show(heading('题库编辑',button('newPaper','新增试卷 / 导入 Word','','primary'))+
    panel('按省份和年份查找',picker())+'<p class="note">原题与改动分开保存。更新同一单元会暂停旧版本作业的提交，旧成绩仍可查看。建议等作业收齐后再修改。</p>');
  filterCatalog(items=>table(['试卷及题型','当前版本','状态','操作'],items.map(c=>[E(titleOf(c)),c.edition?'版本 '+c.edition:'原版',
    c.enabled?tag('已发布','ok'):tag('已下架','warn'),button('edit','编辑',c.lesson)+button('toggle',c.enabled?'下架':'上架',c.lesson,'light')]),'当前条件下没有匹配试卷。'));
}
const areaField=(label,path,value,rows=2)=>'<label>'+E(label)+'<textarea data-path="'+E(path)+'" rows="'+rows+'">'+E(value)+'</textarea></label>';
const single=(label,path,value)=>'<label>'+E(label)+'<input data-path="'+E(path)+'" value="'+E(value)+'"></label>';
const mapFields=(label,path,map)=>Object.entries(map).map(([k,v])=>single(label+' '+k,path+'.'+k,v)).join('');
function questionEditor(q,i,custom){
  const path='questions.'+i+'.';
  return '<details class="card" '+(i===0?'open':'')+'><summary>'+E(q.n==='writing'?'作文':'第 '+(q.n||i+1)+' 题')+'　'+
    E(q.stem?.slice(0,55)||'查看题目与答案')+'</summary><div class="stack">'+areaField('题干',path+'stem',q.stem)+
    (custom?areaField('选项，每行一项，按 A、B、C、D 顺序填，主观题留空',path+'lines',Object.values(q.options).join('\n'),4):mapFields('选项',path+'options',q.options))+
    single('参考答案（选择题填字母）',path+'answer',q.answer)+
    (q.alternative?.length?'<small>原题另有可接受答案 '+E(q.alternative.join(' / '))+'。改变参考答案会清除原有备选答案。</small>':'')+
    areaField('解析',path+'why',q.why)+(custom?'':areaField('定位句',path+'quote',q.quote)+mapFields('选项辨析',path+'reject',q.reject))+
    (custom?button('removeQuestion','移除此题',i,'danger'):'')+'</div></details>';
}
function renderEditor(){
  const {body:b,history,lesson,edition}=editor;
  const custom=!lesson||lesson.startsWith('extra:');
  const settings=custom?'<div class="stack"><div class="tools"><label>省份<select data-path="region" id="newRegion">'+areaOptions()+
    option('other','其他省份')+'</select></label>'+single('其他省份名称','area',b.area)+single('年份','year',b.year)+'</div>'+
    single('试卷名称','title',b.title)+areaField('阅读材料或公共题干','passage',b.passage,5)+
    '<p>补充练习按省份授权。选择“其他省份”发布的新地区试卷仅对拥有全部六省刷题权限的账号开放。</p></div>':
    '<p>原文、题号和标注位置保持原样。这里的更改会生成新版本。需要重排题号或修改整篇原文时，可新建补充练习。</p>'+
    (Object.keys(b.shared).length?'<details><summary>公共选项</summary><div class="stack">'+mapFields('选项','shared',b.shared)+'</div></details>':'');
  const sentenceBlock=b.sentences?.length?panel('逐句解析与词义',b.sentences.map((s,i)=>{
    const path='sentences.'+i+'.';
    return '<details><summary>'+E((i+1)+'. '+s.en)+'</summary><div class="stack">'+areaField('译文',path+'zh',s.zh)+
      areaField('语法解析',path+'analysis',s.analysis)+Object.entries(s.gloss).map(([offset,v])=>single(
        '词义 · '+(s.en.slice(Number(offset)).match(/^[A-Za-z’-]+/)?.[0]||'位置 '+offset),path+'gloss.'+offset,v)).join('')+'</div></details>';
  }).join('')):'';
  const versions=history?.length?panel('历史版本',table(['版本','发布时间','操作人','操作'],history.map(v=>[v.revision===0?'原版':'版本 '+v.revision,
    time(v.created),E(v.actor),v.revision===edition?tag('当前'):button('restore','恢复并发布',v.revision)]))):'';
  show(heading(lesson?titleOf(b):'新建补充练习',button('tab','返回题库','papers'))+panel('试卷信息',settings)+
    b.questions.map((q,i)=>questionEditor(q,i,custom)).join('')+
    (custom?button('addQuestion','添加题目'):'')+sentenceBlock+versions+
    '<div class="sticky">'+button('preview','预览内容')+button('publish','保存并发布','','primary')+'</div>');
  if(custom)$('#newRegion').value=b.region;
  for(const control of document.querySelectorAll('[data-path]')){
    control.oninput=()=>{
      dirty=true;
      const path=control.dataset.path.split('.');
      const field=path.pop();
      const item=path.reduce((v,k)=>v[k],b);
      if(field==='lines')item.options=Object.fromEntries(control.value.split(/\r?\n/).filter(s=>s.trim()).map((v,i)=>[String.fromCharCode(65+i),v.trim()]));
      else item[field]=control.value;
    };
  }
}
actions.edit=async lesson=>{
  editor=await api('editor/paper?lesson='+encodeURIComponent(lesson));
  dirty=false;select('papers');renderEditor();
};
actions.preview=()=>{
  const b=editor.body;
  show(heading('发布前预览',button('resume','继续编辑')+button('publish','保存并发布','','primary'))+
    panel(b.title,'<div class="text">'+E(b.passage)+'</div>')+b.questions.map((q,i)=>panel('第 '+(q.n||i+1)+' 题',
      '<p class="text">'+E(q.stem)+'</p>'+Object.entries(Object.keys(q.options).length?q.options:b.shared||{}).map(([k,v])=>'<p>'+E(k)+' . '+E(v)+'</p>').join('')+
      '<p>答案　'+E(q.answer||'待人工核对')+'</p><p class="text">'+E(q.why)+'</p>')).join(''));
};
actions.resume=renderEditor;
actions.publish=async()=>{
  if(!confirm('确认发布此版本？现有同单元未交作业需重新布置。'))return;
  const {body,lesson,edition}=editor;
  const result=await api('editor/save',{lesson,edition,body,enabled:true});
  area=body.region;year=body.year;search='';dirty=false;
  await actions.edit(result.lesson);toast('已发布版本 '+result.edition);
};
actions.toggle=async lesson=>{
  const c=catalog.find(v=>v.lesson===lesson);
  if(!confirm('确定'+(c.enabled?'下架':'重新上架')+'该单元？旧版本作业将停止接收作答。'))return;
  await api('editor/save',{lesson,edition:c.edition,enabled:!c.enabled,restore:c.edition});
  await openTab('papers');toast('已更新上架状态');
};
actions.restore=async revision=>{
  if(!confirm('将按选中版本重新发布，并保留所有历史版本。未保存的编辑将丢失。继续？'))return;
  const {lesson,edition}=editor;
  await api('editor/save',{lesson,edition,restore:Number(revision),enabled:true});
  await actions.edit(lesson);toast('历史版本已恢复');
};
const blank=()=>({stem:'',answer:'',why:'',options:{}});
actions.addQuestion=()=>{editor.body.questions.push(blank());dirty=true;renderEditor();const d=[...document.querySelectorAll('details.card')].at(-1);d.open=true;d.scrollIntoView();};
actions.removeQuestion=i=>{if(confirm('从本次编辑中移除此题？')){editor.body.questions.splice(Number(i),1);dirty=true;renderEditor();}};
actions.newPaper=()=>{
  show(heading('新增试卷',button('tab','返回题库','papers'))+panel('导入 Word 或粘贴文字',
    '<div class="stack"><label>选取 .docx 文件<input type="file" accept=".docx" id="word"></label>'+
    '<p>在当前浏览器读取正文，支持每行一个选项和逐题答案的简体中文或英文文本。图片、公式、自动编号和跨栏表格需人工核对。识别后仍需检查并确认发布。</p>'+
    '<div class="note samples">阅读材料（可选）\n1. Which is correct?\nA. First\nB. Second\n答案：A\n解析：填写解析</div>'+
    '<textarea id="source" rows="12" placeholder="将试题粘贴到这里"></textarea><div class="tools">'+button('parse','识别并核对','','primary')+button('manual','从空白试卷开始')+'</div></div>'));
  $('#word').onchange=()=>run(async()=>{
    if($('#word').files[0]){$('#source').value=await readDocx($('#word').files[0]);dirty=true;toast('已读取正文，请检查题号和换行');}
  });
  $('#source').oninput=()=>{dirty=true;};
};
function startDraft(content){
  editor={body:{area:'',year:china(Date.now()).slice(0,4),region:area,title:'',...content}};
  dirty=true;renderEditor();
}
actions.parse=()=>startDraft(parseQuestions($('#source').value));
actions.manual=()=>startDraft({passage:'',questions:[blank()]});
async function feedback(){
  const {items}=await api('editor/feedback');
  show(heading('学生纠错')+panel('最近的反馈',table(['来源','单元','反馈内容','操作'],items.map(e=>{
    const item=catalog.find(c=>c.lesson===e.lesson);
    return [E(e.username)+'<p>'+time(e.created)+'</p>',item?E(titleOf(item)):E(e.lesson),E(e.message),
      button('edit','查看原题',e.lesson)+(e.resolved?tag('已处理','ok'):button('resolve','标记已处理',e.id,'light'))];
  }),'没有待处理的反馈。')));
}
actions.resolve=async id=>{await api('editor/resolve',{id});await feedback();toast('已标记为处理完成');};
addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=true;}});
await run(()=>openTab('classes'));

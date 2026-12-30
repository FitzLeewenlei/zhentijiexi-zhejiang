import { $,E,actions,areaNames,button,day,empty,heading,panel,rate,run,select,session,show,stats,table,tag,time,titleOf,toast,china } from './shared.js';

const {api,verify}=session({base:'/api/',login:'/',channel:'zhejiang-session',me:r=>r.user,
  header:id=>({'X-Zhejiang-Request':'1',...(id?{'X-Wordbook-Account':id}:{})})});
const home=()=>api('study/home');
let data,user,tab='overview',current,reviewMode='todo';
const help='仅统计近 30 天提交并保存的练习和作业。选择题有参考答案才会评分，重复练习按次统计。';
function summary(){
  const sum=k=>data.days.reduce((n,d)=>n+Number(d[k]||0),0);
  const minutes=data.minutes.reduce((n,d)=>n+Number(d.minutes),0);
  const pending=data.tasks.filter(a=>!a.submitted&&a.canSubmit&&!a.blocked);
  const todo=data.wrong.filter(q=>!q.mastered);
  const period=Array.from({length:7},(_,i)=>china(Date.now()-(6-i)*86400000).slice(0,10));
  const counts=period.map(day=>Number(data.days.find(d=>d.day===day)?.answered||0));
  const max=Math.max(1,...counts);
  const trends=period.map((day,i)=>'<div class="progress"><span>'+day.slice(5)+'</span><progress max="'+max+'" value="'+counts[i]+'"></progress><b>'+counts[i]+' 题</b></div>').join('');
  const info=data.words;
  const sorted=data.areas.filter(r=>Number(r.graded)).sort((a,b)=>a.correct/a.graded-b.correct/b.graded);
  const actionsHtml='<div class="tools">'+button('tab','查看作业','tasks','primary')+button('tab','复习错题','wrong')+'</div>';
  return '<div class="hero split"><div><h1>'+E(user.username)+'，继续学习</h1><p>待交作业 '+pending.length+' 份 · 待复习错题 '+todo.length+' 道</p></div>'+actionsHtml+'</div>'+
    stats([['近 30 天答题',sum('answered')],['客观题正确率',rate(sum('correct'),sum('graded'))],['活跃分钟',minutes],['学习天数',new Set([...data.minutes,...data.days].map(d=>d.day)).size]])+
    '<div class="grid">'+panel('近七天答题量',trends+'<small>活跃分钟按前台操作估算，同一分钟多标签只记一次。</small>')+
    '<div class="stack">'+panel('优先复习',sorted.length?sorted.slice(0,4).map(r=>'<div class="item split">'+E(titleOf(r))+tag(rate(r.correct,r.graded))+'</div>').join(''):empty('核对答案后，可在此查看薄弱单元。'))+
    panel('我的单词本',info?'<p>共 '+info.total+' 词　已复习 '+info.reviewed+' 词　到期 '+info.due+' 词</p>':empty('暂未开通单词本。'))+'</div></div>'+
    panel('各单元学习表现',table(['单元','答题量','答对 / 已判','正确率'],data.areas.map(a=>[E(titleOf(a)),a.answered,a.graded?a.correct+' / '+a.graded:'—',rate(a.correct,a.graded)]),'完成一节练习，核对答案后即可在此查看记录。')+'<p class="note">'+help+'</p>');
}
function taskView(){
  return heading('我的作业')+panel('班级任务',data.tasks.length?data.tasks.map((a,i)=>{
    const state=a.submitted?tag('已提交','ok'):a.closed?tag('已结束'):!a.canSubmit?tag('已截止'):a.blocked?tag('请联系老师确认权限或版本','warn'):tag('待完成','warn');
    const grade=a.submitted&&a.graded?' · 客观题 '+a.correct+' / '+a.graded:'';
    return '<div class="item split"><div><b>'+E(a.title)+'</b>　'+state+'<p>'+E(a.groupName)+' · 截止 '+time(a.deadline)+'（北京时间）'+grade+'</p></div>'+
      (!a.submitted&&a.canSubmit&&!a.blocked?button('task','开始作业',i,'primary'):'')+'</div>';
  }).join(''):empty('暂无班级作业。老师发布的任务会显示在这里。'));
}
function mistakeView(){
  const list=data.wrong.filter(e=>Boolean(e.mastered)===(reviewMode==='done'));
  return heading('错题本',button('mode','待复习','todo',reviewMode==='todo'?'primary':'')+button('mode','已掌握','done',reviewMode==='done'?'primary':''))+
    panel('客观题复习',!user.access.analysis?empty('开通解析权限后可以查看错题。'):table(['试题单元','题号','错题次数','最近练习','操作'],
      list.map(e=>[E(titleOf(e.info)),E(e.number),e.wrongCount,time(e.updated),button('review','重新作答',e.id,'primary')]),reviewMode==='todo'?'暂时没有待复习的错题。':'重做答对的题目会出现在这里。')+
      '<p class="note">核对答案时自动收录答错的客观题。重做答对会移到“已掌握”，再答错时自动回到“待复习”。</p>');
}
function extras(){
  return heading('补充练习')+panel('老师发布的试卷',table(['试卷','操作'],data.extras.map(e=>[E(titleOf(e)),button('extra','开始练习',e.lesson,'primary')]),'暂无补充练习。'));
}
function activateView(){
  const a=user.access;
  return heading('权限与激活')+'<div class="grid">'+panel('当前权限','<div class="stack"><p>有效期至　'+day(a.expiresAt)+'</p><div class="tools">'+
    [a.practice&&'刷题',a.analysis&&'解析',a.wordbook&&'单词本'].filter(Boolean).map(v=>tag(v)).join('')+'</div><p>省份　'+a.provinces.map(k=>areaNames[k]).join('、')+'</p><p>班级　'+(data.groups.map(g=>E(g.name)).join('、')||'暂无')+'</p></div>')+
    panel('兑换激活码','<form id="activate" class="stack"><label>激活码<input name="code" autocomplete="off" required maxlength="64" placeholder="ZX-"></label><p class="note">激活码只能使用一次。兑换将替换当前学习权限和有效期，不与原有效期累加。</p><button class="primary">确认兑换</button></form>')+'</div>';
}
async function openTab(name){
  if(current?.dirty&&!confirm('离开会放弃尚未提交的答案，确定离开？'))return;
  user=await verify();
  data=await home();
  current=null;
  tab=name;
  select(name);
  show(({overview:summary,tasks:taskView,wrong:mistakeView,more:extras,activate:activateView})[name]());
}
actions.tab=openTab;
actions.mode=mode=>{reviewMode=mode;show(mistakeView());};
actions.activate=async({code})=>{
  if(!confirm('确认用此码替换原有权限和到期时间？'))return;
  const result=await api('study/activate',{code:code.trim()});
  await openTab('activate');
  toast('已激活 '+result.name);
};
const field=(q,key)=>{
  const entries=Object.entries(q.options);
  if(!entries.length)return '<textarea aria-label="填写答案" name="'+key+'" rows="'+(key==='writing'?10:3)+'" maxlength="'+(key==='writing'?20000:3000)+'"></textarea>';
  return entries.map(([k,v])=>'<label class="choice"><input type="radio" name="'+key+'" value="'+E(k)+'"><strong>'+E(k)+'.</strong> '+E(v)+'</label>').join('');
};
async function openPaper(lesson,assignment,review){
  const doc=await api('study/paper?lesson='+encodeURIComponent(lesson));
  const {body}=doc;
  if(assignment&&doc.edition!==assignment.edition)throw Error('试题已经更新，请联系老师。');
  const qs=body.questions.filter(q=>!review||q.n===review.number);
  if(!qs.length)throw Error('本节目前没有可答题目。');
  current={lesson,assignment:assignment?.id,edition:doc.edition,review:review?.id,token:crypto.randomUUID()};
  show(heading(assignment?.title||body.title,button('tab','返回列表',tab)+button('report','题目纠错'))+
    (assignment?'<p class="note">截止时间 '+time(assignment.deadline)+'（北京时间）。仅交卷一次，填写完整后再提交。</p>':'')+
    (body.directions?'<div class="card text">'+E(body.directions)+'</div>':'')+
    (body.passage?'<div class="card text" lang="en">'+E(body.passage)+'</div>':'')+
    '<form id="attempt">'+qs.map(q=>'<section class="card stack"><b>'+E(q.n==='writing'?'写作':'第 '+q.n+' 题')+'</b><div class="text">'+E(q.stem)+'</div>'+
      field(q,E(q.n))+(q.pair?'<b>第二空</b>'+field(q,E(q.n)+'-2'):'')+
      (q.correction?'<label>改正内容<input name="'+E(q.n)+'-fix"></label>':'')+'</section>').join('')+
      '<div class="sticky"><button class="primary">'+(assignment?'提交作业':'提交作答')+'</button></div></form>');
  $('#attempt').oninput=()=>{current.dirty=true;};
}
actions.task=i=>{const a=data.tasks[i];return openPaper(a.lesson,a);};
actions.extra=lesson=>openPaper(lesson);
actions.review=id=>{const e=data.wrong.find(x=>x.id===id);return openPaper(e.lesson,null,e);};
actions.attempt=async answers=>{
  if(current.assignment&&!confirm('作业只能提交一次，确认交卷？'))return;
  const {lesson,assignment,edition,review,token}=current;
  const r=await api('study/submit',{lesson,assignment,edition,review,token,answers});
  current.dirty=false;
  show(heading(assignment?'交卷成功':'练习已记录',button('tab','返回列表',tab,'primary')+button('report','题目纠错'))+
    panel(r.graded?'客观题正确 '+r.right+' / '+r.graded:'作答已保存',
      r.results?.map(q=>'<div class="item"><b>'+E(q.n)+'　</b>'+tag(q.ok===null?'自行核对':q.ok?'正确':'错误',q.ok?'ok':'warn')+
        '<p>我的答案　'+E(answers[q.n])+'</p><p>参考答案　'+E(q.answer||'暂无标准答案')+'</p><p class="text">'+E(q.why)+'</p></div>').join('')||
        '<p>请返回学习中心查看完成状态。</p>'));
};
actions.report=async()=>{
  const message=prompt('请填写题号和问题描述。请勿填写个人信息。');
  if(message?.trim()){await api('study/feedback',{lesson:current.lesson,message:message.trim()});toast('已提交纠错');}
};
let lastActive=0;
for(const name of ['pointerdown','keydown','scroll'])document.addEventListener(name,()=>{lastActive=Date.now();},{passive:true,capture:true});
setInterval(()=>{if(!document.hidden&&Date.now()-lastActive<60000)void api('study/minute',{}).catch(()=>{});},30000);
addEventListener('beforeunload',event=>{if(current?.dirty){event.preventDefault();event.returnValue=true;}});
await run(()=>openTab(tab));

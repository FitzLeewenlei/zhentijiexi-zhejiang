const $ = selector => document.querySelector(selector);
const features = {practice:'刷题',analysis:'解析',wordbook:'单词本'};
const provinces = {zhejiang:'浙江',shandong:'山东',henan:'河南',sichuan:'四川',liaoning:'辽宁',jiangsu:'江苏'};
const modes = {open:'开放注册',invite:'邀请码注册',closed:'暂停注册'};
const paths = {
  users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M17 4a4 4 0 0 1 0 7 M22 21v-2a4 4 0 0 0-4-4',
  ticket:'M3 5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 0 0 0-6z M14 5v3m0 3v2m0 3v3',
  sliders:'M3 6h5m4 0h9M3 17h10m4 0h4 M8 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2',
  back:'M20 12H4m6 6-6-6 6-6',exit:'M10 3H4v18h6 M9 12h12m-5-5 5 5-5 5',
  refresh:'M20 4v6h-6m6 0a8 8 0 1 0-1 7',plus:'M12 4v16M4 12h16',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  check:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 6-6',
  activity:'M2 12h5l3-8 4 16 3-8h5'
};
const icon = key => '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[key]+'"/></svg>';
for(const node of document.querySelectorAll('[data-icon]')) node.insertAdjacentHTML('afterbegin',icon(node.dataset.icon));
const escape = value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const china = value=>new Date(+new Date(value)+8*3600000).toISOString();
const day = value=>china(value).slice(0,10);
const time = value=>value?china(value).slice(0,16).replace('T',' '):'暂无记录';
const lastDay = value=>value?day(+new Date(value)-1):'长期有效';
const chip = (label,style='')=>'<span class="chip state '+style+'">'+label+'</span>';
const modal=$('#modal');
let sessionTimer,adminId,view='students',page=1,items=[],policy,seq=0,toastTimer,timer,saving=false;

const signin=$('#signin');
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('zhixing-admin'):null;

function clearSecret(){
  $('#secret').value='';
  $('#secret').type='password';
  $('#reveal').textContent='显示';
  $('#reveal').setAttribute('aria-pressed','false');
  $('#reveal').setAttribute('aria-label','显示密码');
}

function lock(message=''){
  ++seq;
  clearTimeout(timer);
  clearTimeout(sessionTimer);
  modal.close();
  adminId=undefined;
  policy=undefined;
  view='students';
  page=1;
  items=[];
  $('#workspace').hidden=true;
  $('#gate').hidden=false;
  $('#signin-error').textContent=message;
  $('#enter').disabled=false;
  $('#search').value='';
  clearSecret();
  $('#status').value='all';
  $('#toast').hidden=true;
  for (const selector of ['#fields','tbody','#owner','#avatar','#health','#stats']) $(selector).replaceChildren();
  $('#settings').reset();
}

async function request(path,body){
  let response;
  try{
    response=await fetch('/api/'+path,{
      method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(30000),
      headers:{'X-Admin-Request':'1',...(adminId?{'X-Admin-Account':adminId}:{}),
        ...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined
    });
  }catch{ throw Error('无法连接管理服务，请检查网络后重试。'); }
  if(response.status===204)return;
  const result=await response.json().catch(()=>null);
  if(!response.ok || !result){
    const message=result?.error?.message || '无法读取管理数据，请稍后再试。';
    const error=Object.assign(Error(message),{code:result?.error?.code});
    if([401,403].includes(response.status) && path!=='admin/login')lock(message);
    throw error;
  }
  return result;
}

async function enter(admin){
  adminId=admin.id;
  clearSecret();
  clearTimeout(sessionTimer);
  sessionTimer=setTimeout(()=>lock('本次管理会话已到期，请重新登录。'),
    Math.max(0, Date.parse(admin.expiresAt)-Date.now()));
  await load();
}
function toast(message){
  clearTimeout(toastTimer);
  $('#toast').textContent=message;
  $('#toast').hidden=false;
  toastTimer=setTimeout(()=>$('#toast').hidden=true,3000);
}
function warn(error){
  $('#error').textContent=error.message;
  $('#error').hidden=false;
}
function state(s){
  if(s.disabled)return chip('已停用','bad');
  if(!s.expiresAt)return chip('正常');
  const left=Date.parse(s.expiresAt)-Date.now();
  return left<=0?chip('已到期','off'):left<=7*86400000?chip('即将到期','soon'):chip('正常');
}
function student(s){
  const rights=Object.keys(features).filter(f=>s[f]).map(f=>'<span class="chip">'+features[f]+'</span>').join('');
  const areas=s.provinces.length===6?'全部六省':s.provinces.map(p=>provinces[p]).join('、');
  return [
    '<div class="name"><b>'+escape(s.username.charAt(0).toUpperCase())+'</b><div><strong>'+escape(s.username)+'</strong><small>ID '+s.id+'</small></div></div>',
    state(s),(rights||'未开通')+'<small>'+(areas||'未选省份')+'</small>',lastDay(s.expiresAt),
    time(s.lastLogin),'<button class="link" data-edit="'+s.id+'">管理</button>'
  ];
}
function codeRow(s){
  const used=s.usedBy!==null,expired=Date.parse(s.expiresAt)<=Date.now();
  return ['•••• '+escape(s.suffix)+'<small>编号 '+s.id+'</small>',used?chip('已使用','off'):s.revoked?chip('已撤销','bad'):expired?chip('已过期','off'):chip('待使用'),
    time(s.createdAt),time(s.expiresAt),used?'ID '+s.usedBy:'—',used||s.revoked||expired?'':'<button class="link" data-revoke="'+s.id+'">撤销</button>'];
}
function renderHealth(data){
  const gb=bytes=>(bytes/1073741824).toFixed(2)+' GB';
  const rows=[
    ['应用连续运行',Math.floor(data.uptime/3600)+' 小时 '+Math.floor(data.uptime%3600/60)+' 分钟'],
    ['MySQL 连接','正常 · 查询耗时 '+data.latency+' ms'],
    ['主机空闲内存',gb(data.free)+' / '+gb(data.memory)],
    ['应用所在磁盘剩余空间',data.diskFree===null?'无法读取':gb(data.diskFree)],
    ['最近一次备份成功标记',data.backup?time(data.backup):data.configured?'未读取到成功标记':'尚未接入备份任务']
  ];
  $('#health').innerHTML='<h2>服务器概况</h2>'+rows.map(([k,v])=>'<p>'+k+'<strong>'+v+'</strong></p>').join('')+
    '<small>更新时间 '+time(Date.now())+'（北京时间）。备份时间只反映任务标记，恢复结果请以实际演练为准。</small>';
}
const lists={
  students:['学生列表',['学生账号','状态','学习权限','有效期至','最近登录','操作'],student,'还没有学生账号。注册学生后会自动出现在这里。'],
  codes:['邀请码记录',['邀请码尾号','状态','生成时间','失效时间','使用账号','操作'],codeRow,'尚未生成邀请码。'],
  events:['最近操作',['操作人','操作','变更内容','时间'],s=>[escape(s.actor),escape(s.action),escape(s.detail),time(s.createdAt)],'暂无管理操作。']
};
function renderList(data){
  const [title,headers,row,empty]=lists[view];
  items=data.items;
  $('#list-title').textContent=title;
  $('#filters').hidden=view!=='students';
  $('#strategy').hidden=view!=='codes';
  $('#strategy').innerHTML=icon('sliders')+modes[policy.registration];
  $('thead').innerHTML='<tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr>';
  $('tbody').innerHTML=items.map(s=>'<tr>'+row(s).map((v,i)=>'<td'+(i>1 && headers[i]!=='操作'?' data-label="'+headers[i]+'"':'')+'>'+v+'</td>').join('')+'</tr>').join('');
  $('#empty').hidden=!!items.length;
  $('#empty').textContent=view==='students' && ($('#search').value || $('#status').value!=='all')?'没有匹配的学生，试试其他筛选条件。':empty;
  $('#count').textContent='共 '+data.total+' 条';
  const pages=Math.max(1,Math.ceil(data.total/20));
  $('#prev').disabled=page<=1;
  $('#next').disabled=page>=pages;
  $('#page').textContent=page+' / '+pages;
}
async function load(){
  const stamp=++seq;
  $('#error').hidden=true;
  const params=new URLSearchParams({page,status:$('#status').value,q:$('#search').value});
  try{
    const [summary,data]=await Promise.all([request('admin/summary'),view==='policy'?null:request('admin/'+view+'?'+params)]);
    if(stamp!==seq)return;
    policy=summary.policy;
    $('#owner').textContent=summary.username;
    $('#avatar').textContent=summary.username.charAt(0).toUpperCase();
    $('#gate').hidden=true;
    $('#workspace').hidden=false;
    for(const b of document.querySelectorAll('nav button')){
      if(b.dataset.view===view){
        b.setAttribute('aria-current','page');
        $('#title').textContent=$('#crumb').textContent=b.textContent;
      }else b.removeAttribute('aria-current');
    }
    $('#stats').hidden=view!=='students';
    $('#generate').hidden=!['students','codes'].includes(view);
    $('#policy').hidden=view!=='policy';
    $('#health').hidden=view!=='health';
    $('#list').hidden=view==='policy'||view==='health';
    $('#hint').hidden=view!=='students' || !policy.guests;
    $('#hint').textContent='访客可以查看题库。若要按账号限制阅读，前往访问设置关闭访客阅读。';
    if(view==='health'){renderHealth(data);return;}
    if(view==='policy'){
      $('#settings').elements.registration.value=policy.registration;
      $('#settings').elements.guests.checked=policy.guests;
      return;
    }
    $('#stats').innerHTML=[
      ['total','学生总数','users','all'],['active','正常账号','check','active'],
      ['today','今日登录','activity','today'],['expiring','7 天内到期','clock','expiring']
    ].map(([key,label,i,status])=>'<button data-status="'+status+'" aria-pressed="'+($('#status').value===status)+'">'+label+'<b>'+summary.stats[key]+'</b>'+icon(i)+'</button>').join('');
    renderList(data);
  }catch(error){ if(stamp===seq){if($('#workspace').hidden)lock(error.message);else warn(error);} }
}
function go(next,number=1){
  if(saving)return;
  clearTimeout(timer);
  view=next;
  page=number;
  $('#health').hidden=$('#list').hidden=$('#policy').hidden=true;
  void load();
}
function show(title,html,submit,save){
  $('#dialog-title').textContent=title;
  $('#fields').innerHTML=html;
  $('#submit').textContent=submit;
  $('#problem').textContent='';
  $('#cancel').textContent='取消';
  $('#editor').onsubmit=async e=>{
    e.preventDefault();
    if(saving)return;
    saving=true;
    $('#submit').disabled=$('#close').disabled=$('#cancel').disabled=true;
    try{
      const stay=await save(e.target.elements);
      if(!stay){modal.close();toast('操作已保存');}
      await load();
    }catch(error){$('#problem').textContent=error.message;}
    finally{saving=false;$('#submit').disabled=$('#close').disabled=$('#cancel').disabled=false;}
  };
  if(!modal.open)modal.showModal();
}
modal.oncancel=e=>{if(saving)e.preventDefault();};
modal.onclose=()=>{ $('#fields').replaceChildren();$('#editor').onsubmit=null; };
$('#close').onclick=$('#cancel').onclick=()=>modal.close();
const check=(key,label,on)=>'<label><input type="checkbox" name="'+key+'" '+(on?'checked':'')+'>'+label+'</label>';
function edit(s){
  const fieldset=(title,map,selected)=>'<h3>'+title+'</h3><div class="options">'+Object.entries(map).map(([k,v])=>check(k,v,selected(k))).join('')+'</div>';
  show('管理学生 · '+s.username,'<p>ID '+s.id+'　注册于 '+time(s.createdAt)+'</p>'+
    fieldset('学习权限',features,k=>s[k])+fieldset('可用省份',provinces,k=>s.provinces.includes(k))+
    '<h3>有效期至（北京时间，含当天）</h3><input aria-label="有效期至" type="date" name="expiry" value="'+(s.expiresAt?lastDay(s.expiresAt):'')+'">'+
    '<p>留空表示长期有效。关闭解析后仅可作答，无法核对参考答案。</p>'+
    check('disabledAccount','停用账号',s.disabled)+'<p>停用会退出所有设备，保留作答、笔迹和单词本。</p>',
    '保存修改',async fields=>{
      const date=fields.expiry.value;
      const expiresAt=date?new Date(Date.parse(date+'T00:00:00+08:00')+86400000).toISOString():null;
      const disabled=fields.disabledAccount.checked;
      if(!s.disabled && (disabled || (expiresAt && Date.parse(expiresAt)<=Date.now())) &&
        !confirm('确认立即停止 '+s.username+' 的账号访问并退出所有设备？'))return true;
      await request('admin/students/'+s.id,{
        revision:s.revision,disabled,expiresAt,practice:fields.practice.checked,analysis:fields.analysis.checked,
        wordbook:fields.wordbook.checked,provinces:Object.keys(provinces).filter(p=>fields[p].checked)
      });
    });
}
$('#batch').onclick=()=>show('批量创建学生账号',
  '<h3>账号前缀</h3><input type="text" name="prefix" aria-label="账号前缀" pattern="[A-Za-z0-9_\\-]{1,20}" placeholder="例如 classA" required maxlength="20">'+
  '<h3>起始编号</h3><input type="number" required name="first" min="1" max="99999" value="1">'+
  '<h3>人数（1–10）</h3><input type="number" required name="amount" min="1" max="10" value="5">'+
  '<p>例如 classA001、classA002。所有账号默认长期有效、开通全部功能，重名时整批取消。可在关闭注册时使用。</p>',
  '确认创建',async fields=>{
    const {accounts}=await request('admin/batch',{prefix:fields.prefix.value,start:Number(fields.first.value),count:Number(fields.amount.value)});
    const lines=accounts.map(a=>a.username+'\t'+a.password);
    show('已创建 '+lines.length+' 个学生账号',
      '<p>初始密码仅显示一次。请分开发给本人，提醒学生在“我的账号”中修改密码。</p>'+
      '<textarea readonly spellcheck="false" aria-label="账号和初始密码">'+escape(lines.join('\n'))+'</textarea>',
      '复制全部',copyOnce);
    $('#cancel').textContent='完成';
    return true;
  });
async function copyOnce(){
  const area=$('#fields textarea');
  area.select();
  try{await navigator.clipboard.writeText(area.value);$('#submit').textContent='已复制';}
  catch{throw Error('请手动复制选中的内容。');}
  return true;
}
$('#generate').onclick=()=>show('生成一次性邀请码',
  '<h3>数量（1–100）</h3><input aria-label="数量" name="amount" type="number" required min="1" max="100" value="1">'+
  '<h3>邀请码有效天数（1–365）</h3><input aria-label="邀请码有效天数" type="number" required name="days" min="1" max="365" value="7">'+
  '<p>每个码可注册一个账号，注册后默认开通六省全部功能，长期有效。注册方式可在访问设置中修改。</p>',
  '生成',async fields=>{
    const data=await request('admin/codes',{count:Number(fields.amount.value),days:Number(fields.days.value)});
    show('已生成 '+data.codes.length+' 个邀请码','<p>请立即复制并妥善保存，关闭后只能看到尾号。'+
      (policy.registration==='invite'?'':'当前未开启邀请码注册，请先在访问设置中切换。')+'</p>'+
      '<textarea aria-label="新生成的邀请码" readonly spellcheck="false">'+escape(data.codes.join('\n'))+'</textarea>','复制全部',copyOnce);
    $('#cancel').textContent='完成';
    return true;
  });
$('tbody').onclick=e=>{
  const button=e.target.closest('button');
  if(!button)return;
  const s=items.find(item=>item.id===(button.dataset.edit||button.dataset.revoke));
  if(!s)return;
  if(button.dataset.edit)edit(s);
  else show('撤销邀请码','<p>确认撤销尾号为 '+escape(s.suffix)+' 的邀请码？撤销后无法再使用。</p>','确认撤销',async()=>{await request('admin/codes/'+s.id+'/revoke',{});});
};
$('#settings').onsubmit=async e=>{
  e.preventDefault();
  if(saving)return;
  const fields=e.target.elements;
  const changes={registration:fields.registration.value,guests:fields.guests.checked,revision:policy.revision};
  show('确认访问设置','<p>'+modes[changes.registration]+' · '+(changes.guests?'允许未登录访客读取完整题库':'仅登录后可查看题目')+'</p>','确认保存',
    async()=>{await request('admin/policy',changes);});
};
$('#hint').onclick=$('#strategy').onclick=()=>go('policy');
$('#stats').onclick=e=>{
  const b=e.target.closest('button');
  if(b){$('#status').value=b.dataset.status;$('#search').value='';go('students');}
};
for(const b of document.querySelectorAll('nav button'))b.onclick=()=>go(b.dataset.view);
$('#search').oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{page=1;void load();},250);};
$('#status').onchange=()=>{page=1;void load();};
$('#prev').onclick=()=>go(view,page-1);
$('#next').onclick=()=>go(view,page+1);
$('#refresh').onclick=()=>go(view,page);
$('#logout').onclick=async()=>{
  try {
    await request('admin/logout',{});
    channel?.postMessage('logout');
    lock('已退出管理后台。');
    signin.reset();
  }catch(error){warn(error);}
};
$('#reveal').onclick=()=>{
  const show=$('#secret').type==='password';
  $('#secret').type=show?'text':'password';
  $('#reveal').textContent=show?'隐藏':'显示';
  $('#reveal').setAttribute('aria-label',show?'隐藏密码':'显示密码');
  $('#reveal').setAttribute('aria-pressed',String(show));
};
signin.onsubmit=async event=>{
  event.preventDefault();
  if($('#enter').disabled)return;
  $('#enter').disabled=true;
  $('#enter').textContent='正在登录…';
  $('#signin-error').textContent='';
  try{
    const {admin}=await request('admin/login',{username:$('#operator').value.trim(),password:$('#secret').value});
    channel?.postMessage('login');
    await enter(admin);
  }catch(error){lock(error.message);$('#secret').focus();}
  finally{$('#enter').disabled=false;$('#enter').textContent='登录管理后台';}
};
if(channel)channel.onmessage=()=>location.reload();
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
document.addEventListener('visibilitychange',async()=>{
  if(document.hidden || !adminId)return;
  try{await request('admin/me');}catch(error){lock(error.message);}
});
try{await enter((await request('admin/me')).admin);}
catch(error){lock(error.code==='ADMIN_REQUIRED'?'':error.message);}

export const $=s=>document.querySelector(s);
export const E=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const areaNames={zhejiang:'浙江',shandong:'山东',henan:'河南',sichuan:'四川',liaoning:'辽宁',jiangsu:'江苏'};
export const china=value=>new Date(+new Date(value)+28800000).toISOString();
export const time=value=>value?china(value).slice(0,16).replace('T',' '):'—';
export const day=value=>value?china(+new Date(value)-1).slice(0,10):'长期';
export const rate=(right,graded)=>Number(graded)?Math.round(100*right/graded)+'%':'—';
export const titleOf=item=>[item.area||areaNames[item.region],item.year,item.title,item.unit,item.topic].filter(Boolean).join(' · ');
export const tag=(label,style='')=>'<span class="tag '+style+'">'+E(label)+'</span>';
export const empty=s=>'<p class="empty">'+E(s)+'</p>';
export const stats=items=>'<div class="stats">'+items.map(([label,n])=>'<div class="stat"><small>'+E(label)+'</small><strong>'+E(n)+'</strong></div>').join('')+'</div>';
export const table=(headers,rows,msg='暂无记录')=>rows.length?'<div class="scroll"><table><thead><tr>'+headers.map(h=>'<th>'+E(h)+'</th>').join('')+'</tr></thead><tbody>'+
  rows.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':empty(msg);
export const button=(action,label,id='',style='')=>'<button type="button" class="'+style+'" data-act="'+action+'" data-id="'+E(id)+'">'+E(label)+'</button>';
export const heading=(title,tools='')=>'<div class="split"><h1>'+E(title)+'</h1><div class="tools">'+tools+'</div></div>';
export const option=(value,label,active=false)=>'<option value="'+E(value)+'"'+(active?' selected':'')+'>'+E(label)+'</option>';
export const checks=(name,items,on=true)=>'<div class="tools">'+Object.entries(items).map(([k,v])=>'<label><input type="checkbox" name="'+name+'" value="'+E(k)+'" '+(on?'checked':'')+'>'+E(v)+'</label>').join('')+'</div>';
export const panel=(title,html)=>'<section class="card"><h2>'+E(title)+'</h2>'+html+'</section>';
export const actions={};
const view=$('#view');
let timer,identity,locked=false,pending=false;
export function toast(s){
  clearTimeout(timer);
  $('#toast').textContent=s;
  $('#toast').hidden=false;
  timer=setTimeout(()=>$('#toast').hidden=true,3600);
}
export function warn(e){
  $('#notice').textContent=e.message||String(e);
  $('#notice').hidden=false;
}
export function show(html){
  view.innerHTML=html;
  $('#notice').hidden=true;
  scrollTo(0,0);
}
export function select(tab){
  for(const b of document.querySelectorAll('nav button')){
    if(b.dataset.tab===tab)b.setAttribute('aria-current','page');
    else b.removeAttribute('aria-current');
  }
}
export function session({base,header,channel,login,me,identityPath="auth/me"}){
  function leave(){
    locked=true;
    view.replaceChildren();
    $('#me').textContent='';
    location.replace(login);
  }
  if(typeof BroadcastChannel==='function'){
    const bc=new BroadcastChannel(channel);
    bc.onmessage=()=>leave();
  }
  async function api(path='',body){
    if(locked)throw Error('请重新登录。');
    const response=await fetch(base+(path||identityPath),{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',
      headers:{...header(identity),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,
      signal:AbortSignal.timeout(30000)});
    if(response.status===204)return;
    const data=await response.json().catch(()=>null);
    if(response.status===401||data?.error?.code==='ACCOUNT_CHANGED'||(path===''&&response.status===403)){leave();throw Error('请重新登录。');}
    if(!response.ok||!data)throw Error(data?.error?.message||'服务暂时不可用，请稍后重试。');
    return data;
  }
  let expiry;
  async function verify(){
    const u=me(await api());
    if(!u||identity&&identity!==u.id){leave();throw Error('当前账号已改变。');}
    identity=u.id;
    $('#me').textContent=u.username;
    clearTimeout(expiry);
    if(u.expiresAt)expiry=setTimeout(leave,Math.max(0,Date.parse(u.expiresAt)-Date.now()));
    return u;
  }
  addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&identity)void verify().catch(()=>leave());
  });
  return {api,verify};
}
export async function run(action,b){
  if(pending)return;
  pending=true;
  $('#notice').hidden=true;
  if(b)b.disabled=true;
  try{await action();}catch(e){warn(e);}
  finally{pending=false;if(b)b.disabled=false;}
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button[data-tab],button[data-act]');
  if(b)void run(()=>actions[b.dataset.act||'tab'](b.dataset.tab||b.dataset.id,b),b);
});
document.addEventListener('submit',e=>{
  e.preventDefault();
  const f=e.target;
  if(actions[f.id])void run(()=>actions[f.id](Object.fromEntries(new FormData(f)),f),e.submitter);
});

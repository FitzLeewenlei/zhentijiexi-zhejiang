(() => {
  'use strict';
  const WORD_KEY='zhejiang-wordbook', SIDEBAR_KEY='zhejiang-sidebar', POS_KEY='zhejiang-pos', ACCOUNT_KEY='zhejiang-cloud-account';
  const $=s=>document.querySelector(s);
  const dialog=$('#account-dialog'), openButton=$('#account-open'), guest=$('#account-guest'), signed=$('#account-signed');
  const form=$('#account-form'), errorBox=$('#account-error'), confirmRow=$('#account-confirm-row'), hint=$('#account-password-hint'), submit=$('#account-submit');
  let mode='login', user=null, syncing=false, timer=null;
  const empty=()=>({schema:1,wordbook:[],settings:{sidebar:null,pos:null}});
  function localData(){
    let wordbook=[]; try {const v=JSON.parse(localStorage.getItem(WORD_KEY)||'[]');if(Array.isArray(v))wordbook=v;}catch{}
    return {schema:1,wordbook,settings:{sidebar:localStorage.getItem(SIDEBAR_KEY),pos:localStorage.getItem(POS_KEY)}};
  }
  function localBackupKey(id){return 'zhejiang-local-backup:'+id;}
  function localDataForUser(){
    const owner=localStorage.getItem(ACCOUNT_KEY);
    const current=localData();
    if(!owner||owner===user.id){
      if(!owner)localStorage.setItem(ACCOUNT_KEY,user.id);
      return current;
    }
    try{localStorage.setItem(localBackupKey(owner),JSON.stringify(current));}catch{}
    let saved=null;
    try{saved=JSON.parse(localStorage.getItem(localBackupKey(user.id))||'null');}catch{}
    const selected=saved&&saved.schema===1&&Array.isArray(saved.wordbook)?saved:empty();
    apply(selected);
    localStorage.setItem(ACCOUNT_KEY,user.id);
    return selected;
  }
  function merge(remote,local){
    const map=new Map();
    for(const row of [...(remote?.wordbook||[]),...(local?.wordbook||[])]) if(row?.word) map.set(row.word.toLowerCase(),{...(map.get(row.word.toLowerCase())||{}),...row});
    return {schema:1,wordbook:[...map.values()],settings:{sidebar:local.settings.sidebar||remote?.settings?.sidebar||null,pos:local.settings.pos||remote?.settings?.pos||null}};
  }
  function apply(data){
    localStorage.setItem(WORD_KEY,JSON.stringify(data.wordbook||[]));
    if(data.settings?.sidebar)localStorage.setItem(SIDEBAR_KEY,data.settings.sidebar);else localStorage.removeItem(SIDEBAR_KEY);
    if(data.settings?.pos)localStorage.setItem(POS_KEY,data.settings.pos);else localStorage.removeItem(POS_KEY);
    window.dispatchEvent(new CustomEvent('zhejiang:wordbook-updated'));
  }
  function status(text){const el=$('#account-sync-status');if(el)el.textContent=text;}
  async function api(path,options={}){
    const headers=new Headers(options.headers||{});
    if(options.body!=null)headers.set('Content-Type','application/json');
    const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options,headers});
    const data=await response.json().catch(()=>({}));
    return {response,data};
  }
  function render(){
    openButton.textContent=user?user.username:'登录 / 注册';
    guest.hidden=!!user;signed.hidden=!user;
    if(user)$('#account-username-display').textContent=user.username;
  }
  function setMode(value){
    mode=value==='register'?'register':'login';
    document.querySelectorAll('[data-account-mode]').forEach(b=>{const active=b.dataset.accountMode===mode;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
    confirmRow.hidden=mode!=='register';hint.hidden=mode!=='register';
    $('#account-password').autocomplete=mode==='register'?'new-password':'current-password';
    $('#account-password').minLength=mode==='register'?12:1;
    submit.textContent=mode==='register'?'创建账户':'登录';errorBox.textContent='';
  }
  async function sync(){
    if(!user||syncing)return;
    syncing=true;status('正在同步单词本和设置…');
    try{
      const remote=await api('/api/user-data');
      if(!remote.response.ok)throw Error(remote.data.error||'无法读取云端数据');
      const server=remote.data.data||empty(), local=localDataForUser(), combined=merge(server,local);
      const needs=!remote.data.data||JSON.stringify(combined)!==JSON.stringify(server);
      if(needs){
        const saved=await api('/api/user-data',{method:'PUT',body:JSON.stringify({data:combined,revision:remote.data.revision})});
        if(saved.response.status===409)throw Error('另一台设备刚刚更新了记录，请再次点击同步');
        if(!saved.response.ok)throw Error(saved.data.error||'云端保存失败');
      }
      apply(combined);localStorage.setItem(ACCOUNT_KEY,user.id);status('已同步到云端');
    }catch(e){status(e.message||'同步失败；本地记录仍保留');}
    finally{syncing=false;}
  }
  async function submitForm(event){
    event.preventDefault();
    const name=$('#account-username').value.trim(), password=$('#account-password').value;
    if(mode==='register'&&password!==$('#account-confirm').value){errorBox.textContent='两次输入的密码不一致';return;}
    submit.disabled=true;errorBox.textContent='';
    try{
      const result=await api('/api/auth/'+mode,{method:'POST',body:JSON.stringify({username:name,password})});
      if(!result.response.ok)throw Error(result.data.error||'账户操作失败');
      user=result.data.user;$('#account-password').value='';$('#account-confirm').value='';render();await sync();
    }catch(e){errorBox.textContent=e.message||'暂时无法连接';}
    finally{submit.disabled=false;submit.textContent=mode==='register'?'创建账户':'登录';}
  }
  async function logout(){
    const button=$('#account-logout');button.disabled=true;
    try{await api('/api/auth/logout',{method:'POST',body:'{}'});user=null;render();status('已退出登录；本设备单词本仍保留');}
    catch{status('退出登录失败，请检查网络');}
    finally{button.disabled=false;}
  }
  openButton.addEventListener('click',()=>{render();if(!dialog.open)dialog.showModal();});
  document.querySelectorAll('[data-account-mode]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.accountMode)));
  form.addEventListener('submit',submitForm);
  $('#account-logout').addEventListener('click',logout);
  $('#account-sync-now').addEventListener('click',sync);
  window.addEventListener('zhejiang:wordbook-changed',()=>{clearTimeout(timer);timer=setTimeout(sync,800);});
  window.addEventListener('zhejiang:settings-changed',()=>{clearTimeout(timer);timer=setTimeout(sync,800);});
  window.addEventListener('online',sync);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')sync();});
  dialog.addEventListener('close',()=>{$('#account-password').value='';$('#account-confirm').value='';});
  render();setMode('login');
  api('/api/auth/me').then(result=>{if(result.response.ok&&result.data.user){user=result.data.user;render();sync();}}).catch(()=>status('当前离线；本地单词本仍可使用'));
})();

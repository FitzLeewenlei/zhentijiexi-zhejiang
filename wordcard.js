'use strict';
const Dictionary = (() => {
  const norm = word => String(word || '').toLowerCase().replaceAll('’',"'").replace(/^[^a-z]+|[^a-z]+$/g,'');
  const labels = {n:'n. 名词',proper:'n. 专有名词',v:'v. 动词',aux:'aux. 助动词',adj:'adj. 形容词',adv:'adv. 副词',det:'det. 限定词',art:'art. 冠词',conj:'conj. 连词',prep:'prep. 介词',pron:'pron. 代词',to:'不定式符号',particle:'小品词',num:'num. 数词',interj:'int. 感叹词',contract:'缩写形式'};
  labels.link='v. 系动词';
  const short = {vt:'v',vi:'v',modal:'aux',int:'interj',abbr:'contract',a:'adj',excl:'interj',pl:'n'};
  const bundles = new Map();
  let generation = 0;
  const bookKey = 'zhejiang-wordbook';
  const book = $('#wordbook-dialog');
  const card = $('#dictionary-dialog');
  const save = $('#wordbook-save');
  const status = $('#wordbook-status');
  let activeWord;
  let bookChanged = false;

  function savedWords(){
    const rows=JSON.parse(localStorage.getItem(bookKey)||'[]');
    if(!Array.isArray(rows))throw new Error('Invalid wordbook');
    return rows.filter(row=>row && typeof row.word==='string' && row.word && typeof row.label==='string');
  }
  function updateSave(isSaved){
    save.setAttribute('aria-pressed',String(isSaved));
    save.textContent=isSaved?'移出单词本':'加入单词本';
  }
  function renderBook(){
    const content=$('#wordbook-content');
    try{
      const words=savedWords();
      content.innerHTML=words.length?'<ul class="wordbook-list">'+words.map(item=>
        '<li><button class="wordbook-entry" type="button" data-review-word="'+escapeHTML(item.word)+'">'+
        '<span class="wordbook-entry-word" lang="en">'+escapeHTML(item.label)+'</span>'+
        (item.gloss?'<span class="wordbook-entry-gloss">'+escapeHTML(item.gloss)+'</span>':'')+
        '</button></li>'
      ).join('')+'</ul>':'<p class="wordbook-empty">还没有收藏的单词。打开任意词卡，点「加入单词本」开始收集。</p>';
    }catch{
      content.innerHTML='<p class="wordbook-empty" role="alert">暂时无法读取单词本，请检查浏览器的站点存储设置。</p>';
    }
  }
  $('#wordbook-open').addEventListener('click',()=>{
    renderBook();
    book.showModal();
  });
  $('#wordbook-close').addEventListener('click',()=>book.close());
  $('#wordbook-content').addEventListener('click',event=>{
    const button=event.target.closest('[data-review-word]');
    if(!button)return;
    try{
      const item=savedWords().find(row=>row.word===button.dataset.reviewWord);
      if(item)openEntry(item);
    }catch{renderBook()}
  });
  save.addEventListener('click',()=>{
    if(!activeWord?.word)return;
    try{
      const words=savedWords();
      const isSaved=words.some(item=>item.word===activeWord.word);
      const updated=isSaved?words.filter(item=>item.word!==activeWord.word):[activeWord,...words];
      localStorage.setItem(bookKey,JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('zhejiang:wordbook-changed'));
      updateSave(!isSaved);
      status.textContent=isSaved?'已移出单词本。':'已加入单词本。';
      bookChanged=book.open;
    }catch{
      status.textContent='无法保存，请检查浏览器的站点存储设置。';
    }
  });
  async function entry(word) {
    if (!word || !/^[a-z]/.test(word)) return null;
    const key = word[0];
    if (!bundles.has(key)) bundles.set(key,fetch('dict/'+key+'.json').then(r=>r.ok?r.json():Promise.reject()).catch(()=>{bundles.delete(key);return {}}));
    return (await bundles.get(key))[word];
  }
  function pieces(rows) {
    const result = [];
    for (const raw of rows || []) {
      const line = raw.replace(/<[^>]*>/g,'');
      const match = line.match(/^\s*([a-z]+)\.\s*(.*)/i);
      if (!match) continue;
      const pos=short[match[1]] || match[1];
      if (!(pos in labels)) continue;
      const meanings=match[2].replace(/（[^）]*）|\([^)]*\)/g,'').split(/[；;，、]/);
      for (const m of meanings) {
        const zh=m.trim().replace(/^(?:表示|意为)[“「"]|^["“‘]|等含义.*$|["”」’]+$/g,'').trim();
        if (/[\u3400-\u9fff]/.test(zh) && zh.length<=22 && !/的(?:复数|过去式|过去分词|现在分词|第三人称)|形式$|^(?:用于|常用来|表示动词)|缩约形式|缩写形式/.test(zh)) result.push({pos,zh});
      }
    }
    return result;
  }
  const functionWords={
    the:['art','这（些），那（些）'],a:['art','一个'],an:['art','一个'],to:['to','引出动词不定式'],
    that:['conj','引出从句'],and:['conj','和'],or:['conj','或者'],but:['conj','但是'],it:['pron','它'],
    of:['prep','……的'],in:['prep','在……中'],for:['prep','为'],with:['prep','和……一起'],
    by:['prep','通过'],from:['prep','从'],on:['prep','在……上'],at:['prep','在'],into:['prep','进入……中'],
    'is':['aux','构成进行时或被动语态'],'are':['aux','构成进行时或被动语态'],'was':['aux','构成过去进行时或被动语态'],'were':['aux','构成过去进行时或被动语态'],
    has:['aux','构成完成时'],have:['aux','构成完成时'],had:['aux','构成过去完成时'],did:['aux','构成过去时疑问或强调'],do:['aux','构成疑问或强调'],
    been:['aux','构成完成进行时或被动语态'],will:['aux','将'],can:['aux','能'],could:['aux','能够'],may:['aux','可能'],might:['aux','或许'],should:['aux','应该'],would:['aux','会'],
    'not':['particle','不'],more:['det','更多的'],some:['det','一些'],any:['det','任何'],our:['det','我们的'],their:['det','他们的'],her:['det','她的'],his:['det','他的'],my:['det','我的']
  };
  function renderSenses(e,base,word,pos,zhContext,gloss) {
    let candidates=pieces([...(e?.senses||[]),...(base?.senses||[])]);
    const wanted=pos==='proper'?'n':pos==='link'?'v':pos;
    const immediate=functionWords[word];
    if(gloss) candidates.unshift({pos:wanted,zh:gloss});
    else if(immediate && immediate[0]===pos) candidates.push({pos:pos,zh:immediate[1]});
    if(!gloss&&pos==='to')candidates.unshift({pos:'to',zh:'引出动词不定式'});
    if(!gloss&&pos==='contract') {
      const contracted={"it's":"it is 或 it has 的缩写","don't":"do not 的缩写","doesn't":"does not 的缩写","didn't":"did not 的缩写","isn't":"is not 的缩写","wasn't":"was not 的缩写","aren't":"are not 的缩写","couldn't":"could not 的缩写","can't":"cannot 的缩写","won't":"will not 的缩写","they're":"they are 的缩写","you're":"you are 的缩写","there's":"there is 或 there has 的缩写","i'm":"I am 的缩写","i've":"I have 的缩写"};
      if(contracted[word]) candidates.unshift({pos,zh:contracted[word]});
    }
    function score(v) {
      return (v.pos===wanted?1000:0)+(gloss&&v.zh===gloss?800:0)+(zhContext && zhContext.includes(v.zh)?120+Math.min(v.zh.length,15):0)+(immediate&&v.pos===pos&&v.zh===immediate[1]?20:0);
    }
    candidates.sort((a,b)=>score(b)-score(a));
    const unique=new Set(), groups=new Map();
    for(const row of candidates){
      const signature=row.zh.replace(/[的地…\s]/g,'');
      if(!signature||unique.has(signature))continue;
      unique.add(signature);
      const k=pos==='proper'&&row.pos==='n'?'proper':pos==='link'&&row.pos==='v'?'link':row.pos;
      if(!groups.has(k))groups.set(k,[]);
      groups.get(k).push(row.zh);
      if(unique.size>=3)break;
    }
    return [...groups].map(([p,items])=>'<div class="dict-sense"><span class="dict-pos">'+escapeHTML(labels[p]||p)+'</span><span>'+items.map(escapeHTML).join('；')+'</span></div>').join('');
  }
  function open(button,zhContext=''){
    const word=norm(button.dataset.word);
    return openEntry({
      word,lemma:norm(button.dataset.lemma),pos:button.dataset.pos,zhContext,
      label:button.textContent.trim()||word,gloss:button.dataset.gloss||''
    });
  }
  async function openEntry(item){
    const stamp=++generation;
    const {word,lemma,pos,label,gloss,zhContext}=item;
    activeWord=item;
    status.textContent='';
    save.disabled=!word;
    try{
      updateSave(savedWords().some(row=>row.word===word));
    }catch{updateSave(false)}
    const heading='<h2 id="dict-word" lang="en">'+escapeHTML(label)+'</h2>';
    const immediate=renderSenses(null,null,word,pos,zhContext,gloss);
    const content=$('#dict-content');
    content.innerHTML=heading+(immediate?'<div class="dict-senses">'+immediate+'</div>':'')+
      '<p class="dict-fallback" role="status">正在加载词典…</p>';
    $('#youdao-link').href='https://dict.youdao.com/result?word='+encodeURIComponent(word)+'&lang=en';
    if(!card.open)card.showModal();
    const [found,base]=await Promise.all([entry(word),entry(lemma||word)]);
    if(stamp!==generation || !card.open)return;
    const e=(pos==='proper'&&found?.properEntry)||found||{};
    const prototype=norm(e.prototype);
    const b=(prototype && prototype!==(lemma||word) ? await entry(prototype) : base)||base||{};
    if(stamp!==generation || !card.open)return;
    const exact=Boolean(e.uk||e.us||e.phone),pron=exact?e:(e.basePronunciation||b);
    const ipa=[['英',pron.uk],['美',pron.us],...(!pron.uk&&!pron.us?[['音标',pron.phone]]:[])].filter(x=>x[1]);
    const spoken=exact?label:(pron.word||lemma);
    const sound=ipa.length ? (exact?'':'<span class="pronun-note">原形 '+escapeHTML(spoken)+'</span>')+'<div class="phonetics">'+ipa.map(([k,v])=>'<span class="phonetic-item"><small>'+k+'</small><span class="phonetic-ipa">/'+escapeHTML(v)+'/</span><button class="audio-button" data-voice="'+(k==='美'?'2':'1')+'" data-spoken="'+escapeHTML(spoken)+'" aria-label="播放'+k+'式发音">'+icon('audio')+'</button></span>').join('')+'</div><div class="pronunciation-status" role="status"></div>':'';
    const senses=renderSenses(e,b,word,pos,zhContext,gloss);
    content.innerHTML=heading+sound+(senses?'<div class="dict-senses">'+senses+'</div>':'<p class="dict-fallback">'+(pos==='proper'?'专有名称。':'此拼写暂无可核实的词典释义。')+'</p>');
  }
  let player;
  document.addEventListener('click',event=>{
    const button=event.target.closest('button[data-voice]');
    if(!button)return;
    player?.pause();
    const status=$('.pronunciation-status');
    if(status)status.textContent='';
    player=new Audio('https://dict.youdao.com/dictvoice?audio='+encodeURIComponent(button.dataset.spoken)+'&type='+button.dataset.voice);
    player.play().catch(()=>{if(status?.isConnected)status.textContent='暂时无法播放，可在词典中收听。'});
  });
  card.addEventListener('close',()=>{
    player?.pause();
    if(bookChanged && book.open){
      renderBook();
      $('#wordbook-close').focus();
    }
    bookChanged=false;
  });
  window.addEventListener('zhejiang:wordbook-updated',()=>{
    try{if(book.open)renderBook();if(activeWord)updateSave(savedWords().some(row=>row.word===activeWord.word));}catch{}
  });
  return {open,labels};
})();

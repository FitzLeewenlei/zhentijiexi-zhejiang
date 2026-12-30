import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Router,json } from 'express';
import { denied,event,provinces } from './access.js';
import { invalid } from './errors.js';
import { mutations,key,changed,requireField } from './course-access.js';

const read=async path=>JSON.parse(await readFile(new URL('./library/'+path+'.json',import.meta.url),'utf8'));
const catalog=new Map();
for(const region of provinces){
  const dir=region==='zhejiang'?'data':region;
  const file=JSON.parse(await readFile(new URL('../dist/'+dir+'/catalog.json',import.meta.url),'utf8'));
  for(const [year,units] of Object.entries(file)){
    for(const u of units){
      const lesson=[region,year,u.id].join(':');
      catalog.set(lesson,{lesson,region,year,unit:u.id,title:u.title,topic:u.topic||'',edition:0,enabled:true});
    }
  }
}
const latest=`SELECT v.* FROM lesson_versions v JOIN
  (SELECT lesson,MAX(revision) rev FROM lesson_versions GROUP BY lesson) b
  ON b.lesson=v.lesson AND b.rev=v.revision`;
export function permitted(user,info) {
  return user.access.practice && (info.region==='other'?user.access.provinces.length===provinces.length:user.access.provinces.includes(info.region));
}
export async function lessonList(db){
  const result=new Map(catalog);
  const [rows]=await db.query(`SELECT lesson,revision,enabled,body->>'$.title' title,body->>'$.region' region,
    body->>'$.year' examYear,body->>'$.area' area FROM (`+latest+') a');
  for(const r of rows){
    result.set(r.lesson,{...result.get(r.lesson),lesson:r.lesson,region:r.region,area:r.area,
      title:r.title,year:r.examYear,edition:r.revision,enabled:Boolean(r.enabled)});
  }
  return [...result.values()];
}
function fromUnit(info,u){
  const questions=(u.questions||[]).map(q=>({
    n:String(q.n),stem:q.stem??'',options:q.options||{},answer:q.a||q.answerText||'',
    alternative:q.alternative||[],why:q.why||'',reject:q.reject||{},quote:q.quote||'',
    group:q.group??null,pair:Boolean(q.pair),correction:Boolean(q.correction)
  }));
  const sentences=(u.passages||[]).flatMap(p=>p.sentences||[]).map(s=>({
    en:s.en,zh:s.zh||'',analysis:s.analysis||'',gloss:s.gloss||{}
  }));
  const writing=(u.kind||u.id)==='writing';
  if(writing)questions.push({n:'writing',stem:(u.prompt||[]).join('\n'),options:{},answer:'',alternative:[],why:'',reject:{},quote:''});
  const passage=(writing||u.id==='c2e'?'':(u.passages||[]).map(p=>{
    let en=p.en;

    for(const [l,r,n] of [...(p.spans||[])].sort((a,b)=>b[0]-a[0]))en=en.slice(0,l)+' ('+n+') ____ '+en.slice(r);
    return en;
  }).join('\n\n'));
  return {region:info.region,year:info.year,area:'',title:u.title,passage,questions,sentences,
    shared:u.options||{},groups:u.groups?.map(g=>g.options)||[],directions:u.directions||u.note||''};
}
export async function lessonDoc(db,lesson,revision){
  if(typeof lesson!=='string'||!(catalog.has(lesson)||/^extra:[a-f0-9-]{36}$/.test(lesson)))throw invalid('请指定有效的题目单元。');
  if(revision!==0){
    const [[row]]=await db.execute('SELECT * FROM lesson_versions WHERE lesson=? '+
      (revision===undefined?'ORDER BY revision DESC LIMIT 1':'AND revision=?'),revision===undefined?[lesson]:[lesson,revision]);
    if(row)return {lesson,edition:row.revision,enabled:Boolean(row.enabled),body:row.body};
    if(revision!==undefined)throw changed();
  }
  const info=catalog.get(lesson);
  if(!info)throw invalid('找不到此试卷。');
  const u=info.region==='zhejiang'?await read('data/'+info.year+'/'+info.unit):
    (await read(info.region+'/'+info.year)).units.find(v=>v.id===info.unit);
  return {lesson,edition:0,enabled:true,body:fromUnit(info,u)};
}
const clean=(s,max=5000)=>{
  if(typeof s!=='string'||s.length>max||s.includes('\0'))throw invalid('题目字段类型或长度不正确。');
  return s;
};
function updateMap(base,patch){
  return Object.fromEntries(Object.keys(base).map(k=>[k,clean(patch?.[k]??base[k])]));
}
export function prepareVersion(body,current){
  if(!body||!Array.isArray(body.questions)||body.questions.length>200)throw invalid('试卷最多包含 200 题。');
  const original=current?.body;
  const custom=!current||current.lesson.startsWith('extra:');
  let doc;
  if(custom){
    if(![...provinces,'other'].includes(body.region)||!/^(19|20)\d\d$/.test(body.year)||!body.questions.length)throw invalid('请设置省份、年份和题目。');
    doc={region:body.region,area:body.region==='other'?requireField(body.area,30):'',year:String(body.year),
      title:requireField(body.title,100),passage:clean(body.passage,50000),directions:'',sentences:[],shared:{},groups:[]};
  }else{
    if(original.questions.length!==body.questions.length)throw changed();
    doc={...original,shared:updateMap(original.shared,body.shared)};
    doc.sentences=original.sentences.map((s,i)=>{
      const p=body.sentences?.[i];
      if(!p)throw changed();
      return {...s,zh:clean(p.zh),analysis:clean(p.analysis),gloss:updateMap(s.gloss,p.gloss)};
    });
  }
  doc.questions=body.questions.map((q,i)=>{
    const previous=custom?null:original.questions[i];
    if(!q || (previous&&q.n!==previous.n))throw changed();
    let options;
    if(previous)options=updateMap(previous.options,q.options);
    else{
      const letters=Object.keys(q.options||{});
      if(letters.length>10||letters.length===1||letters.some((k,i)=>k!=='ABCDEFGHIJ'[i]))throw invalid('选项需从 A 开始连续排列，至少两个。');
      options=Object.fromEntries(letters.map(k=>[k,requireField(q.options[k],3000)]));
    }
    const item={...previous,n:previous?.n??String(i+1),options,stem:custom?requireField(q.stem,5000):clean(q.stem),
      why:clean(q.why),answer:clean(q.answer).trim(),quote:clean(q.quote??''),reject:updateMap(previous?.reject||{},q.reject)};
    const pool=choices(doc,item);
    item.alternative=(previous?.answer===item.answer)?previous.alternative:[];
    // The 2016 Zhejiang cloze includes a documented free-form key outside the option list.
    const unchangedText=previous&&item.answer===previous.answer&&!Object.hasOwn(pool,item.answer);
    if(Object.keys(pool).length&&!unchangedText){
      item.answer=item.answer.toUpperCase();
      if((previous?.answer||item.answer||custom)&&!Object.hasOwn(pool,item.answer))throw invalid('第 '+item.n+' 题的答案与可选项不一致。');
    }
    if(item.pair&&item.answer)throw invalid('双空题请保留人工核对方式。');
    return item;
  });
  return doc;
}
export function choices(doc,q) {
  if(Object.keys(q.options).length)return q.options;
  return doc.groups[q.group]||doc.shared;
}
export function assessable(doc,q){
  return !q.pair&&q.answer&&Object.hasOwn(choices(doc,q),q.answer);
}
export function forStudent(doc){
  return {title:doc.title,passage:doc.passage,region:doc.region,year:doc.year,directions:doc.directions,
    questions:doc.questions.map(q=>({n:q.n,stem:q.stem,pair:q.pair,correction:q.correction,options:choices(doc,q)}))};
}
// Only apply whitelisted text fields. Original annotations, unit keys and paper order stay unchanged.
function overlay(unit,row,allow){
  const doc=row.body;
  if(unit.options)unit.options=doc.shared;
  for(const q of unit.questions||[]){
    const patch=doc.questions.find(x=>x.n===String(q.n));
    if(!patch)continue;
    if(q.options)q.options=patch.options;
    if(q.stem!==undefined||patch.stem)q.stem=patch.stem;
    if(!allow)continue;
    if(assessable(doc,patch)){
      q.a=patch.answer;
      q.alternative=patch.alternative;
    }else if(patch.answer)q.answerText=patch.answer;
    q.why=patch.why;
    q.quote=patch.quote;
    q.reject=patch.reject;
  }
  const composition=doc.questions.find(q=>q.n==='writing');
  if(composition && (unit.prompt||[]).join('\n')!==composition.stem)unit.prompt=composition.stem.split('\n');
  if(composition&&allow)unit.writingReview={answer:composition.answer,why:composition.why};
  if(allow){
    let i=0;
    for(const p of unit.passages||[])for(const s of p.sentences||[]){
      const edited=doc.sentences[i++];
      if(edited&&s.en===edited.en) Object.assign(s,{zh:edited.zh,analysis:edited.analysis,gloss:edited.gloss});
    }
  }
  unit.editionNumber=row.revision;
}
export async function editedPaper(db,region,year,data,allow=true){
  const units=region==='data'?[data]:data.units;
  const prefix=(region==='data'?'zhejiang':region)+':'+year+':';
  const [rows]=await db.query(`SELECT v.* FROM lesson_versions v JOIN
    (SELECT lesson,MAX(revision) rev FROM lesson_versions WHERE lesson LIKE ? GROUP BY lesson) b
    ON b.lesson=v.lesson AND b.rev=v.revision`,[prefix+'%']);
  if(!rows.length)return data;
  const kept=units.filter(unit=>{
    const row=rows.find(r=>r.lesson===prefix+unit.id);
    if(!row)return true;
    if(!row.enabled)return false;
    overlay(unit,row,allow);
    return true;
  });
  if(region==='data'){
    if(!kept.length)throw denied('本单元已下架。');
    return kept[0];
  }
  data.units=kept;
  return data;
}
export function editorRouter(pool){
  const router=Router();
  router.use(json({limit:'768kb'}));
  const change=mutations(router,pool);
  router.get('/catalog',async(_req,res)=>res.json({items:await lessonList(pool)}));
  router.get('/paper',async(req,res)=>{
    const record=await lessonDoc(pool,req.query.lesson);
    const [history]=await pool.execute('SELECT revision,actor,created_at created,enabled FROM lesson_versions WHERE lesson=? ORDER BY revision DESC',[record.lesson]);
    if(catalog.has(record.lesson))history.push({revision:0,actor:'原始题库',enabled:true});
    res.json({...record,history});
  });
  change('/save',async(db,{lesson,edition,enabled,body,restore},actor)=>{
    if(typeof enabled!=='boolean')throw invalid('请确认发布状态。');
    const current=lesson?await lessonDoc(db,lesson):null;
    if(current&&current.edition!==edition)throw changed();
    const id=current?.lesson??'extra:'+randomUUID();
    const rev=(current?.edition??0)+1;
    let content;
    if(restore!==undefined){
      if(!current||!Number.isInteger(restore)||restore>=rev)throw changed();
      content=(await lessonDoc(db,id,restore)).body;
    }else content=prepareVersion(body,current);
    await db.execute('INSERT INTO lesson_versions(lesson,revision,enabled,body,actor) VALUES (?,?,?,?,?)',
      [id,rev,enabled,JSON.stringify(content),actor]);
    await event(db,actor,restore!==undefined?'恢复版本':enabled?'发布题库':'下架题库',id+' · 版本 '+rev);
    return {lesson:id,edition:rev};
  });
  router.get('/feedback',async(_req,res)=>{
    const [items]=await pool.query(`SELECT f.id,f.lesson,f.message,f.created_at created,f.resolved,u.username FROM lesson_feedback f JOIN users u
      ON u.id=f.user_id ORDER BY f.resolved,f.id DESC LIMIT 300`);
    res.json({items});
  });
  change('/resolve',async(db,{id},actor)=>{
    await db.execute('UPDATE lesson_feedback SET resolved=1 WHERE id=?',[key(id)]);
    await event(db,actor,'处理纠错','#'+id);
  });
  return router;
}

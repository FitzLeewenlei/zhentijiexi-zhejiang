import { Router,json } from 'express';
import { transaction } from './db.js';
import { denied,event } from './access.js';
import { invalid } from './errors.js';
import { mutations,requireField,key,changed,redeem } from './course-access.js';
import { lessonList,lessonDoc,permitted,assessable,choices,forStudent } from './lessons.js';

const answered=(q,answers)=>Object.hasOwn(answers,q.n)&&Boolean(answers[q.n]?.trim());
const correct=(q,value)=>[q.answer,...q.alternative].includes(value);
const assignmentFields=`a.id,a.lesson,a.title,a.deadline,a.closed,a.edition,c.name groupName`;
const assignmentJoin=' FROM assignments a JOIN classes c ON a.class_id=c.id ';
const roster=' JOIN class_members m ON m.class_id=c.id ';
const active=`a.deadline>UTC_TIMESTAMP(3) AND a.closed=0`;
const dateExpr="DATE_FORMAT(created_at+INTERVAL 8 HOUR,'%Y-%m-%d')";
const dayExpr="DATE_FORMAT(FROM_UNIXTIME(minute_key*60)+INTERVAL 8 HOUR,'%Y-%m-%d')";
const start='DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)-INTERVAL 8 HOUR-INTERVAL 29 DAY';

async function available(db,user,lesson,edition){
  const current=await lessonDoc(db,lesson);
  if(!current.enabled || !permitted(user,current.body))throw denied('此单元已下架或不在你的刷题范围。');
  if(edition!==undefined && edition!==current.edition)throw invalid('试题版本已变更，请刷新。旧作业请联系老师重新发布。');
  return current;
}
function evaluate(doc,answers){
  if(!answers||typeof answers!=='object'||Array.isArray(answers))throw invalid('请填写答案。');
  const fields=new Map();
  for(const q of doc.questions){
    fields.set(q.n,choices(doc,q));
    if(q.pair)fields.set(q.n+'-2',choices(doc,q));
    if(q.correction)fields.set(q.n+'-fix',{});
  }
  for(const [n,v] of Object.entries(answers)){
    const opts=fields.get(n);
    if(!opts||typeof v!=='string'||v.length>(n==='writing'?20000:3000)||
      (Object.keys(opts).length&&!Object.hasOwn(opts,v)))throw invalid('答案不符合当前题目格式，请核对。');
  }
  const attempted=doc.questions.filter(q=>answered(q,answers));
  if(!attempted.length)throw invalid('请至少完成一道题再提交。');
  const scored=attempted.filter(q=>assessable(doc,q));
  return {attempted,scored,right:scored.filter(q=>correct(q,answers[q.n])).length};
}

async function submit(db,user,body){
  const {lesson,edition,assignment,answers,token,review}=body;
  if(typeof token!=='string'||!/^[0-9a-f-]{36}$/.test(token)||!Number.isInteger(edition))throw invalid('提交标识无效。');
  const [[already]]=await db.execute('SELECT lesson,assignment_id FROM quiz_attempts WHERE user_id=? AND request_id=?',[user.id,token]);
  if(already){
    if(already.lesson!==lesson||already.assignment_id!==(assignment||null))throw changed();
    return {saved:true,duplicate:true};
  }
  if(assignment){
    const [[a]]=await db.execute('SELECT a.lesson,a.edition'+assignmentJoin+roster+'WHERE a.id=? AND m.user_id=? AND '+active+' FOR SHARE',
      [key(assignment),user.id]);
    if(!a||a.lesson!==lesson||a.edition!==edition||review)throw denied('作业已截止、已收回或不属于当前班级。');
  }
  const {body:doc}=await available(db,user,lesson,edition);
  const {attempted,scored,right}=evaluate(doc,answers);
  if(assignment && doc.questions.some(q=>!answered(q,answers)||(q.pair&&!answers[q.n+'-2'])||(q.correction&&!answers[q.n+'-fix']?.trim())))throw invalid('请完成全部题目再交作业。');
  if(review){
    const [[entry]]=await db.execute('SELECT number FROM review_questions WHERE id=? AND user_id=? AND lesson=? FOR UPDATE',
      [key(review),user.id,lesson]);
    if(!entry||scored.length!==1||entry.number!==scored[0].n||attempted.length!==1||!user.access.analysis)throw changed();
  }
  await db.execute(`INSERT INTO quiz_attempts(user_id,lesson,edition,assignment_id,request_id,answers,answered,correct,graded)
    VALUES (?,?,?,?,?,?,?,?,?)`,[user.id,lesson,edition,assignment||null,token,JSON.stringify(answers),attempted.length,right,scored.length]);
  for(const q of scored){
    const value=answers[q.n];
    if(correct(q,value)){
      await db.execute('UPDATE review_questions SET mastered=1,updated_at=UTC_TIMESTAMP(3) WHERE user_id=? AND lesson=? AND number=?',
        [user.id,lesson,q.n]);
    }else{
      await db.execute(`INSERT INTO review_questions(user_id,lesson,number,wrong_count,last_answer,updated_at)
        VALUES(?,?,?,1,?,UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE wrong_count=wrong_count+1,
        last_answer=?,mastered=0,updated_at=UTC_TIMESTAMP(3)`,[user.id,lesson,q.n,value,value]);
    }
  }
  if(!user.access.analysis)return {saved:true};
  return {saved:true,right,graded:scored.length,results:attempted.map(q=>({n:q.n,answer:q.answer,
    why:q.why,ok:assessable(doc,q)?correct(q,answers[q.n]):null}))};
}
export function studyRouter(pool){
  const r=Router();
  r.use(json({limit:'512kb'}));
  r.use((req,res,next)=>{
    if(req.method!=='GET' && (!req.is('application/json')||req.get('X-Wordbook-Account')!==req.user.id))throw denied('请刷新登录状态。');
    next();
  });
  r.post('/activate',async(req,res)=>res.json(await transaction(pool,db=>redeem(db,req.user.id,req.body?.code))));
  r.post('/minute',async(req,res)=>{
    await pool.execute(`INSERT INTO study_minutes(user_id,minute_key) VALUES(?,FLOOR(UNIX_TIMESTAMP()/60))
      ON DUPLICATE KEY UPDATE minute_key=minute_key`,[req.user.id]);
    res.sendStatus(204);
  });
  r.get('/home',async({user},res)=>{
    const [groups]=await pool.execute('SELECT c.name FROM class_members m JOIN classes c ON c.id=m.class_id WHERE m.user_id=?',[user.id]);
    const [tasks]=await pool.execute('SELECT '+assignmentFields+',p.created_at submitted,p.correct,p.graded,'+
      active+' canSubmit'+assignmentJoin+roster+`LEFT JOIN quiz_attempts p ON p.assignment_id=a.id AND p.user_id=m.user_id
      WHERE m.user_id=? ORDER BY a.id DESC LIMIT 300`,[user.id]);
    if(!user.access.analysis)for(const a of tasks){delete a.correct;delete a.graded;}
    const [days]=await pool.execute(`SELECT `+dateExpr+` day,SUM(answered) answered,SUM(correct) correct,SUM(graded) graded,
      COUNT(*) tries FROM quiz_attempts WHERE user_id=? AND created_at>=`+start+' GROUP BY day ORDER BY day DESC',[user.id]);
    if(!user.access.analysis)for(const d of days){delete d.correct;delete d.graded;}
    const [minutes]=await pool.execute('SELECT '+dayExpr+' day,COUNT(*) minutes FROM study_minutes WHERE user_id=? AND minute_key>=UNIX_TIMESTAMP('+
      start+')/60 GROUP BY day',[user.id]);
    const [stats]=await pool.execute(`SELECT lesson,SUM(answered) answered,SUM(correct) correct,SUM(graded) graded
      FROM quiz_attempts WHERE user_id=? AND created_at>=`+start+' GROUP BY lesson ORDER BY SUM(answered) DESC',[user.id]);
    const catalog=await lessonList(pool);
    const byId=new Map(catalog.map(c=>[c.lesson,c]));
    const allowed=entry=>entry?.enabled&&permitted(user,entry);
    for(const a of tasks){
      const entry=byId.get(a.lesson);
      a.blocked=!allowed(entry)||a.edition!==entry.edition;
    }
    const areas=stats.filter(d=>allowed(byId.get(d.lesson))).map(d=>({
      ...byId.get(d.lesson),answered:d.answered,...(user.access.analysis?{correct:d.correct,graded:d.graded}:{})
    }));
    const [errors]=user.access.analysis?await pool.execute(`SELECT id,lesson,number,wrong_count wrongCount,mastered,updated_at updated
      FROM review_questions WHERE user_id=? ORDER BY mastered,updated_at DESC`,[user.id]):[[]];
    const wrong=errors.filter(e=>allowed(byId.get(e.lesson))).map(e=>({...e,info:byId.get(e.lesson)}));
    const extras=catalog.filter(c=>c.lesson.startsWith('extra:')&&allowed(c));
    const [[words]]=user.access.wordbook?await pool.execute(`SELECT COUNT(*) total,COUNT(IF(review_count>0,1,NULL)) reviewed,
      COUNT(IF(next_review_at<=UTC_TIMESTAMP(),1,NULL)) due FROM wordbook_items WHERE user_id=?`,[user.id]):[[null]];
    res.json({groups,tasks,days,minutes,areas,wrong,extras,words});
  });
  r.get('/paper',async(req,res)=>{
    const doc=await available(pool,req.user,req.query.lesson);
    res.json({lesson:doc.lesson,edition:doc.edition,body:forStudent(doc.body)});
  });
  r.post('/submit',async(req,res)=>{
    try{res.json(await transaction(pool,db=>submit(db,req.user,req.body??{})));}
    catch(e){if(e.code==='ER_DUP_ENTRY')throw changed();throw e;}
  });
  r.post('/feedback',async(req,res)=>{
    const {lesson,message}=req.body??{};
    const doc=await lessonDoc(pool,lesson);
    const access=req.user.access;
    if(!doc.enabled||!permitted({access:{...access,practice:access.practice||access.analysis}},doc.body))throw denied('无权访问此单元。');
    await pool.execute('INSERT INTO lesson_feedback(user_id,lesson,message) VALUES (?,?,?)',[req.user.id,lesson,requireField(message,600)]);
    res.json({ok:true});
  });
  return r;
}

export function teacherRouter(pool){
  const r=Router();
  r.use(json({limit:'8kb'}));
  const change=mutations(r,pool);
  r.get('/tasks',async(_req,res)=>{
    const [tasks]=await pool.query('SELECT '+assignmentFields+',COUNT(m.user_id) total,COUNT(p.id) submitted, '+active+' canSubmit '+
      assignmentJoin+'LEFT'+roster+`LEFT JOIN quiz_attempts p ON p.assignment_id=a.id AND p.user_id=m.user_id
      GROUP BY a.id,c.id ORDER BY a.id DESC LIMIT 500`);
    res.json({tasks});
  });
  change('/tasks',async(db,{group,title,lesson,deadline},actor)=>{
    const due=new Date(deadline);
    if(!Number.isFinite(+due)||+due<=Date.now()||due.getUTCFullYear()>2100)throw invalid('截止时间应晚于当前时间。');
    const doc=await lessonDoc(db,lesson);
    if(!doc.enabled||!doc.body.questions.length)throw invalid('请选择有题目的在架单元。');
    const [[row]]=await db.execute('SELECT name FROM classes WHERE id=?',[key(group)]);
    if(!row)throw changed();
    const [result]=await db.execute('INSERT INTO assignments(class_id,title,lesson,edition,deadline) VALUES (?,?,?,?,?)',
      [group,requireField(title,120),lesson,doc.edition,due]);
    await event(db,actor,'发布班级作业',row.name+' · '+title);
    return {id:String(result.insertId)};
  });
  change('/close',async(db,{id},actor)=>{
    const [ret]=await db.execute('UPDATE assignments SET closed=1 WHERE id=? AND closed=0',[key(id)]);
    if(!ret.affectedRows)throw changed();
    await event(db,actor,'结束作业','#'+id);
  });
  r.get('/report',async(req,res)=>{
    const [[task]]=await pool.execute('SELECT '+assignmentFields+assignmentJoin+' WHERE a.id=?',[key(req.query.id)]);
    if(!task)throw changed();
    const [students]=await pool.execute(`SELECT u.id,COALESCE(d.username,u.username) username,p.created_at submitted,
      p.correct,p.graded,p.answered,p.answers FROM class_members m JOIN users u ON u.id=m.user_id
      LEFT JOIN d1_accounts d ON d.user_id=u.id LEFT JOIN quiz_attempts p ON p.user_id=m.user_id AND p.assignment_id=?
      WHERE m.class_id=(SELECT class_id FROM assignments WHERE id=?) ORDER BY p.created_at DESC,u.id`,[task.id,task.id]);
    const {body}=await lessonDoc(pool,task.lesson,task.edition);
    const submitted=students.filter(s=>s.submitted);
    const questions=body.questions.map(q=>{
      const counts={};
      const graded=Boolean(assessable(body,q));
      let right=0;
      for(const s of submitted){
        const value=s.answers[q.n];
        if(graded && correct(q,value))right++;
        if(Object.hasOwn(choices(body,q),value))counts[value]=(counts[value]||0)+1;
      }
      return {n:q.n,stem:q.stem,answer:q.answer,counts,graded,right};
    });
    res.json({task,questions,students,paper:forStudent(body)});
  });
  return r;
}

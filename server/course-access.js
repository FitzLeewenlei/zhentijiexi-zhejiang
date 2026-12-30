import { randomBytes } from 'node:crypto';
import { Router,json } from 'express';
import { digest, provinces, denied, event } from './access.js';
import { transaction } from './db.js';
import { lockAdmin } from './admin-auth.js';
import { invalid, HttpError } from './errors.js';

export function requireField(s,max=80) {
  if(typeof s !== 'string' || !s.trim() || s.length>max || s.includes('\0')) throw invalid('请检查名称、内容和长度。');
  return s.trim();
}
export function numeric(value,max=3650) {
  if(!Number.isInteger(value) || value<1 || value>max) throw invalid('请填写范围内的正整数。');
  return value;
}
export function key(value) {
  if(typeof value!=='string' || !/^[1-9]\d{0,18}$/.test(value)) throw invalid('编号无效。');
  return value;
}
export function changed() {
  return new HttpError(409,'CHANGED','记录已变化或重复，请刷新后再试。');
}
export function mutations(router,pool) {
  return (path,action)=>router.post(path,async (req,res)=>{
    try {
      const result=await transaction(pool,async db=>{
        await lockAdmin(db,req);
        return action(db,req.body??{},req.admin.username);
      });
      res.json(result??{ok:true});
    }catch(e){if(e.code==='ER_DUP_ENTRY')throw changed(); throw e;}
  });
}

function rights(body) {
  const {practice,analysis,wordbook,provinces:areas}=body;
  if(![practice,analysis,wordbook].every(b=>typeof b==='boolean')||!(practice||analysis||wordbook)||
    !Array.isArray(areas)||!areas.length||areas.some(p=>!provinces.includes(p))) throw invalid('请选择功能和省份。');
  return {practice,analysis,wordbook,provinces:provinces.filter(p=>areas.includes(p))};
}
async function ensureClass(db,id) {
  const [[item]]=await db.execute('SELECT name FROM classes WHERE id=? FOR UPDATE',[key(id)]);
  if(!item)throw invalid('找不到班级。');
  return item.name;
}
async function addMember(db,group,user) {
  await db.execute('INSERT INTO class_members(class_id,user_id) VALUES (?,?) ON DUPLICATE KEY UPDATE joined_at=joined_at',[group,user]);
}
async function setAccess(db,id,template) {
  const r=rights(template.rights);
  await db.execute('INSERT INTO account_access(user_id) VALUES (?) ON DUPLICATE KEY UPDATE user_id=user_id',[id]);
  // Grant through the final Beijing calendar day. A card never reactivates a disabled account.
  await db.execute(`UPDATE account_access SET practice=?,analysis=?,wordbook=?,provinces=?,
    expires_at=TIMESTAMPADD(DAY,?,DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR))-INTERVAL 8 HOUR,revision=revision+1
    WHERE user_id=?`,[r.practice,r.analysis,r.wordbook,r.provinces.join(','),template.validity,id]);
}
export async function redeem(db,id,code) {
  if(typeof code!=='string'||!/^ZX-[A-Za-z0-9_-]{24}$/.test(code)) throw invalid('请输入有效的激活码。');
  const [[card]]=await db.execute(`SELECT * FROM activation_cards WHERE digest=? AND revoked=0 AND
    redeemed_at IS NULL AND expires_at>UTC_TIMESTAMP(3) FOR UPDATE`,[digest(code)]);
  if(!card) throw denied('激活码不存在、已撤销、已使用或已过期。');
  if(card.class_id) await ensureClass(db,card.class_id);
  const [[row]]=await db.execute('SELECT disabled FROM account_access WHERE user_id=? FOR UPDATE',[id]);
  if(row?.disabled)throw denied('账号已停用。');
  await setAccess(db,id,card);
  if(card.class_id)await addMember(db,card.class_id,id);
  await db.execute('UPDATE activation_cards SET redeemed_by=?,redeemed_at=UTC_TIMESTAMP(3) WHERE id=?',[id,card.id]);
  await event(db,'学生 #'+id,'兑换激活码',card.template_name+' · 尾号 '+card.suffix);
  return {name:card.template_name};
}
export function classroomRouter(pool) {
  const router=Router();
  router.use(json({limit:'32kb'}));
  const change=mutations(router,pool);
  router.get('/overview',async (_req,res)=>{
    const [groups]=await pool.query(`SELECT c.id,c.name,COUNT(m.user_id) size FROM classes c LEFT JOIN class_members m
      ON m.class_id=c.id GROUP BY c.id ORDER BY c.id DESC`);
    const [templates]=await pool.query('SELECT * FROM access_templates ORDER BY id DESC');
    const [cards]=await pool.query(`SELECT a.id,a.suffix,a.template_name template,a.redeemed_by usedBy,
      a.redeemed_at usedAt,a.expires_at expiresAt,a.revoked,c.name groupName FROM activation_cards a
      LEFT JOIN classes c ON c.id=a.class_id ORDER BY a.id DESC LIMIT 200`);
    res.json({groups,templates,cards});
  });
  router.get('/members',async(req,res)=>{
    const [members]=await pool.execute(`SELECT u.id,COALESCE(d.username,u.username) username,a.disabled,a.expires_at expiresAt
      FROM class_members m JOIN users u ON u.id=m.user_id LEFT JOIN d1_accounts d ON u.id=d.user_id
      LEFT JOIN account_access a ON u.id=a.user_id WHERE m.class_id=? ORDER BY m.id DESC`,[key(req.query.group)]);
    res.json({members});
  });
  change('/groups',async(db,{name},actor)=>{
    const [r]=await db.execute('INSERT INTO classes(name) VALUES (?)',[requireField(name)]);
    await event(db,actor,'创建班级',name);
    return {id:String(r.insertId)};
  });
  change('/members',async(db,{group,ids,remove},actor)=>{
    const name=await ensureClass(db,group);
    if(!Array.isArray(ids)||!ids.length||ids.length>1000||typeof remove!=='boolean')throw invalid('请提供 1 至 1000 个学生 ID。');
    const users=[...new Set(ids.map(key))].sort();
    for(const id of users) {
      const [[row]]=await db.execute('SELECT id FROM users WHERE id=?',[id]);
      if(!row)throw invalid('未找到学生 ID '+id+'，本批修改已取消。');
      if(remove)await db.execute('DELETE FROM class_members WHERE class_id=? AND user_id=?',[group,id]);
      else await addMember(db,group,id);
    }
    await event(db,actor,remove?'移出班级':'加入班级',name+' · '+users.length+' 人');
  });
  change('/templates',async(db,body,actor)=>{
    const [r]=await db.execute('INSERT INTO access_templates(name,rights,validity) VALUES(?,?,?)',
      [requireField(body.name),JSON.stringify(rights(body)),numeric(body.days)]);
    await event(db,actor,'创建权限模板',body.name+' · '+body.days+' 天');
    return {id:String(r.insertId)};
  });
  change('/grant',async(db,{group,template,days,ids},actor)=>{
    const name=await ensureClass(db,group);
    const [members]=await db.execute('SELECT user_id FROM class_members WHERE class_id=? ORDER BY user_id',[group]);
    const list=members.map(m=>String(m.user_id));
    if(!Array.isArray(ids)||ids.length!==list.length||!list.length||[...ids].sort().join()!==list.sort().join())throw changed();
    if(template) {
      const [[plan]]=await db.execute('SELECT * FROM access_templates WHERE id=?',[key(template)]);
      if(!plan)throw changed();
      for(const id of list)await setAccess(db,id,plan);
      await event(db,actor,'批量授权',name+' · '+plan.name+' · '+list.length+' 人');
    } else {
      numeric(days);
      const [result]=await db.execute(`UPDATE account_access a JOIN class_members m ON a.user_id=m.user_id
        SET a.expires_at=TIMESTAMPADD(DAY,?,GREATEST(a.expires_at,DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)-INTERVAL 8 HOUR)),
        a.revision=a.revision+1 WHERE m.class_id=? AND a.expires_at IS NOT NULL`,[days,group]);
      await event(db,actor,'班级延期',name+' · '+days+' 天 · '+result.affectedRows+' 人');
      return {count:result.affectedRows};
    }
    return {count:list.length};
  });
  change('/cards',async(db,{template,group,count,days},actor)=>{
    if(group)await ensureClass(db,group);
    const [[plan]]=await db.execute('SELECT * FROM access_templates WHERE id=?',[key(template)]);
    if(!plan)throw changed();
    const codes=Array.from({length:numeric(count,100)},()=>'ZX-'+randomBytes(18).toString('base64url'));
    const expiry=new Date(Date.now()+86400000*numeric(days,365));
    await db.query(`INSERT INTO activation_cards(digest,suffix,template_name,rights,validity,class_id,expires_at)
      VALUES ?`,[codes.map(c=>[digest(c),c.slice(-6),plan.name,JSON.stringify(plan.rights),plan.validity,group||null,expiry])]);
    await event(db,actor,'生成激活码',plan.name+' · '+codes.length+' 个');
    return {codes};
  });
  change('/revoke',async(db,{id},actor)=>{
    const [r]=await db.execute('UPDATE activation_cards SET revoked=1 WHERE id=? AND redeemed_at IS NULL AND revoked=0',[key(id)]);
    if(!r.affectedRows)throw changed();
    await event(db,actor,'撤销激活码','#'+id);
  });
  return router;
}

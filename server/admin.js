import bcrypt from 'bcrypt';
import { rateLimit } from 'express-rate-limit';
import { freemem, totalmem } from 'node:os';
import { stat, statfs } from 'node:fs/promises';
import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { transaction } from './db.js';
import { HttpError, invalid } from './errors.js';
import { lockAdmin } from './admin-auth.js';
import { access, digest, event, provinces, sitePolicy } from './access.js';

const conflict = () => new HttpError(409,'STALE','记录已经变更，请刷新后重试。');
const userJoin = ' FROM users u LEFT JOIN account_access a ON a.user_id=u.id LEFT JOIN d1_accounts d ON d.user_id=u.id ';
const active = '(COALESCE(a.disabled,0)=0 AND (a.expires_at IS NULL OR a.expires_at>UTC_TIMESTAMP(3)))';
const now = 'UTC_TIMESTAMP(3)';
const today = 'DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)-INTERVAL 8 HOUR';
const listFields = `CAST(u.id AS CHAR) id,COALESCE(d.username,u.username) username,u.created_at createdAt,
  a.last_login lastLogin,a.disabled,a.expires_at,a.practice,a.analysis,a.wordbook,a.provinces,a.revision`;
const isId = id => /^[1-9]\d{0,19}$/.test(id) && BigInt(id) <= 18446744073709551615n;
const isFlag = value => typeof value === 'boolean';
const pageSize = 20;
const provinceLabels = {zhejiang:'浙江',shandong:'山东',henan:'河南',sichuan:'四川',liaoning:'辽宁',jiangsu:'江苏'};
function offset(query) {
  const page = Number(query.page ?? 1);
  if (!Number.isInteger(page) || page<1 || page>100000) throw invalid('无效页码。');
  return (page-1)*pageSize;
}
function parseAccess(body) {
  const { practice, analysis, wordbook, disabled, expiresAt, provinces: selected, revision } = body;
  if (![practice,analysis,wordbook,disabled].every(isFlag) || !Number.isInteger(revision) ||
      !Array.isArray(selected) || selected.length>provinces.length || selected.some(p=>!provinces.includes(p)) ||
      ((practice || analysis) && !selected.length)) throw invalid('请检查学习权限并选择可用省份。');
  const expiry = expiresAt === null ? null : new Date(expiresAt);
  if (expiry && (typeof expiresAt !== 'string' || !Number.isFinite(+expiry) ||
      expiry.toISOString() !== expiresAt || expiry.getUTCFullYear()<2000 || expiry.getUTCFullYear()>9998)) {
    throw invalid('到期时间无效。');
  }
  return [practice, analysis, wordbook, disabled, expiry, provinces.filter(p=>selected.includes(p)).join(',')];
}

export function adminRouter(pool,createUser) {
  const router = Router();
  function change(path, handler) {
    router.post(path, async (req,res)=>{
      const result = await transaction(pool,async db=>{
        await lockAdmin(db,req);
        return handler(db,req.body ?? {},req.params,(action,detail)=>event(db,req.admin.username,action,detail),res.locals.batch);
      });
      res.json(result ?? {ok:true});
    });
  }
  // Only observe the timestamp of a success marker. No access to backup files or keys.
  router.get('/health',async (_req,res)=>{
    const start=performance.now();
    await pool.query('SELECT 1');
    const latency=Math.round(performance.now()-start);
    const disk=await statfs(process.cwd()).catch(()=>null);
    const marker=process.env.BACKUP_SUCCESS_MARKER;
    const backup=marker?await stat(marker).catch(()=>null):null;
    res.json({latency,uptime:Math.floor(process.uptime()),memory:totalmem(),free:freemem(),
      diskFree:disk?disk.bavail*disk.bsize:null,backup:backup?.isFile()?backup.mtime:null,configured:Boolean(marker)});
  });
  router.post('/batch',rateLimit({windowMs:60000,limit:4,legacyHeaders:false,
    handler:()=>{throw new HttpError(429,'RATE_LIMIT','请稍后再批量创建。');}}),async(req,res,next)=>{
    const {prefix,count,start}=req.body ?? {};
    if (typeof prefix!=='string' || !/^[A-Za-z0-9_-]{1,20}$/.test(prefix) ||
        !Number.isInteger(start)||start<1||start>99999||!Number.isInteger(count)||count<1||count>10) {
      throw invalid('请检查账号前缀、起始编号和数量。');
    }
    // Hash before obtaining row locks. Keep batches small on the two-core server.
    res.locals.batch=[];
    for(let n=start;n<start+count;n++){
      const password=randomBytes(15).toString('base64url');
      res.locals.batch.push({username:prefix+String(n).padStart(3,'0'),password,hash:await bcrypt.hash(password,12)});
    }
    next();
  });
  change('/batch',async (db,_body,_params,log,batch)=>{
    try {
      for(const {username,hash} of batch) await createUser(db,username,hash);
    }catch(error){
      if(error.code==='ER_DUP_ENTRY')throw new HttpError(409,'USERNAME_TAKEN','有重名账号，本批未创建。请更改前缀或编号。');
      throw error;
    }
    await log('批量建立账号',batch[0].username+' 至 '+batch.at(-1).username+' · '+batch.length+' 人');
    return {accounts:batch.map(({username,password})=>({username,password}))};
  });
  router.get('/summary',async (req,res)=>{
    const [[stats]] = await pool.query(`SELECT COUNT(*) total,COUNT(IF(${active},1,NULL)) active,
      COUNT(IF(a.last_login>=${today},1,NULL)) today,
      COUNT(IF(${active} AND a.expires_at<=${now}+INTERVAL 7 DAY,1,NULL)) expiring
      ${userJoin}`);
    res.json({stats,policy:await sitePolicy(pool),username:req.admin.username});
  });
  router.get('/students',async (req,res)=>{
    const filter = new Map([
      ['all','1'],['active',active],['disabled','a.disabled=1'],
      ['expired','a.disabled=0 AND a.expires_at<='+now],['expiring',active+' AND a.expires_at<='+now+'+INTERVAL 7 DAY'],
      ['today','a.last_login>='+today]
    ]).get(req.query.status ?? 'all');
    const q = req.query.q ?? '';
    if (!filter || typeof q!=='string' || q.length>96) throw invalid('查询条件无效。');
    const clause = userJoin+'WHERE '+filter+' AND (LOCATE(?,LOWER(COALESCE(d.username,u.username)))>0 OR CAST(u.id AS CHAR)=?)';
    const terms = [q.trim().toLowerCase(),q.trim()];
    const [[{total}]] = await pool.execute('SELECT COUNT(*) total'+clause,terms);
    const [rows] = await pool.execute('SELECT '+listFields+clause+' ORDER BY u.id DESC LIMIT 20 OFFSET '+offset(req.query),terms);
    res.json({total,items:rows.map(row=>({
      id:row.id,username:row.username,createdAt:row.createdAt,lastLogin:row.lastLogin,
      disabled:Boolean(row.disabled),revision:row.revision ?? 0,...access(row)
    }))});
  });
  change('/students/:id',async (db,body,{id},log)=>{
    if (!isId(id)) throw invalid('账号无效。');
    const values = parseAccess(body);
    const [[target]] = await db.execute('SELECT '+listFields+userJoin+'WHERE u.id=CAST(? AS UNSIGNED) FOR UPDATE',[id]);
    if (!target || (target.revision ?? 0)!==body.revision) throw conflict();
    await db.execute('INSERT INTO account_access(user_id) VALUES (?) ON DUPLICATE KEY UPDATE user_id=user_id',[id]);
    const [result] = await db.execute(`UPDATE account_access SET practice=?,analysis=?,wordbook=?,disabled=?,
      expires_at=?,provinces=?,revision=revision+1 WHERE user_id=? AND revision=?`,[...values,id,body.revision]);
    if (!result.affectedRows) throw conflict();
    if (body.disabled || (values[4] && values[4]<=new Date())) await db.execute('DELETE FROM sessions WHERE user_id=?',[id]);
    const features = ['刷题','解析','单词本'].filter((_,i)=>values[i]).join('、') || '无学习权限';
    const regions=body.provinces.map(p=>provinceLabels[p]).join('、') || '未选省份';
    const expiry=values[4]?new Date(+values[4]+8*3600000-1).toISOString().slice(0,10):'长期';
    await log(body.disabled?'停用账号':target.disabled?'恢复账号':'修改权限',
      target.username+' #'+id+' · '+features+' · '+regions+' · '+expiry);
  });
  change('/policy',async (db,{registration,guests,revision},_params,log)=>{
    if (!['open','invite','closed'].includes(registration) || !isFlag(guests)) throw invalid('注册策略无效。');
    if ((await sitePolicy(db,true)).revision!==revision) throw conflict();
    await db.execute('UPDATE site_access SET registration=?,guests=?,revision=revision+1 WHERE id=1',[registration,guests]);
    await log('调整访问设置',({open:'开放注册',invite:'邀请码注册',closed:'暂停注册'})[registration]+(guests?' · 允许访客':' · 仅登录可读题'));
  });
  router.get('/codes',async (req,res)=>{
    const [items] = await pool.query(`SELECT CAST(id AS CHAR) id,suffix,created_at createdAt,expires_at expiresAt,
      CAST(used_by AS CHAR) usedBy,revoked FROM registration_codes ORDER BY id DESC LIMIT 20 OFFSET ${offset(req.query)}`);
    const [[{total}]] = await pool.query('SELECT COUNT(*) total FROM registration_codes');
    res.json({items,total});
  });
  change('/codes',async (db,{count,days},_params,log)=>{
    if (!Number.isInteger(count)||count<1||count>100||!Number.isInteger(days)||days<1||days>365) {
      throw invalid('每次可生成 1–100 个，有效期为 1–365 天。');
    }
    const codes = Array.from({length:count},()=>randomBytes(16).toString('base64url'));
    const expires = new Date(Date.now()+days*86400000);
    await db.query('INSERT INTO registration_codes(digest,suffix,expires_at) VALUES ?',
      [codes.map(code=>[digest(code),code.slice(-6),expires])]);
    await log('生成邀请码',count+' 个 · 有效期 '+days+' 天');
    return {codes};
  });
  change('/codes/:id/revoke',async (db,_body,{id},log)=>{
    if (!isId(id)) throw invalid('编号无效。');
    const [result] = await db.execute(`UPDATE registration_codes SET revoked=1 WHERE id=?
      AND used_by IS NULL AND revoked=0 AND expires_at>UTC_TIMESTAMP(3)`,[id]);
    if (!result.affectedRows) throw conflict();
    await log('撤销邀请码','#'+id);
  });
  router.get('/events',async (req,res)=>{
    const [items] = await pool.query(`SELECT actor,action_name action,detail,created_at createdAt
      FROM admin_events ORDER BY id DESC LIMIT 20 OFFSET ${offset(req.query)}`);
    const [[{total}]] = await pool.query('SELECT COUNT(*) total FROM admin_events');
    res.json({items,total});
  });
  return router;
}

import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import { Router, json } from 'express';
import { rateLimit } from 'express-rate-limit';
import { transaction } from './db.js';
import { denied, digest, event } from './access.js';
import { HttpError } from './errors.js';

const ttlMs=2 * 60 * 60 * 1000;
const expired=()=>new HttpError(401,'ADMIN_REQUIRED','请重新登录管理后台。');
const invalid=()=>new HttpError(401,'ADMIN_LOGIN_FAILED','管理员账号或密码有误。');
const sessionQuery=`SELECT CAST(a.id AS CHAR) id, a.username, s.expires_at AS expiresAt
  FROM admin_sessions s JOIN admin_accounts a ON a.id=s.admin_id
  WHERE s.digest=? AND a.enabled=1 AND s.expires_at > UTC_TIMESTAMP(3)`;

// Recheck after waiting for a write lock (e.g. during a password reset).
export async function lockAdmin(db,req) {
  const [[admin]]=await db.execute(sessionQuery+' FOR UPDATE',[req.adminDigest]);
  if (!admin || admin.id!==req.admin.id) throw expired();
}

export function adminAuth(pool,secureCookies) {
  const auth=Router();
  const name=secureCookies?'__Secure-zhixing_admin':'zhixing_admin';
  const options={httpOnly:true,secure:secureCookies,sameSite:'strict',path:'/api/admin'};
  const dummy=bcrypt.hash(randomBytes(32).toString('base64url'),12);
  const loginLimit=rateLimit({
    windowMs:15*60000,limit:8,skipSuccessfulRequests:true,standardHeaders:'draft-8',legacyHeaders:false,
    handler:(_req,_res,next)=>next(new HttpError(429,'ADMIN_LIMIT','尝试次数过多，请稍后再试。'))
  });
  auth.use((req,res,next)=>{
    const origin=req.get('origin');
    if ((origin && origin!==req.protocol+'://'+req.get('host')) ||
        (req.get('sec-fetch-site') && req.get('sec-fetch-site')!=='same-origin') ||
        req.get('X-Admin-Request')!=='1' ||
        (req.method!=='GET' && !req.is('application/json'))) {
      throw denied('请从本站独立管理页操作。');
    }
    const value=req.get('cookie')?.split(';').map(part=>part.trim())
      .find(part=>part.startsWith(name+'='))?.slice(name.length+1);
    if (/^[a-zA-Z0-9_-]{43}$/.test(value ?? '')) req.adminDigest=digest(value);
    next();
  });
  auth.use((req,res,next)=>req.path.startsWith('/editor/')||req.path.startsWith('/school/')?next():json({limit:'8kb'})(req,res,next));
  auth.post('/login',loginLimit,async(req,res)=>{
    const {username,password}=req.body ?? {};
    if (typeof username!=='string' || !/^[a-z0-9_-]{3,32}$/i.test(username) ||
        typeof password!=='string' || !password || Buffer.byteLength(password)>72) throw invalid();
    const [[row]]=await pool.execute(
      'SELECT id,username,password_hash FROM admin_accounts WHERE username=? AND enabled=1',[username]);
    const ok=await bcrypt.compare(password,row?.password_hash ?? await dummy);
    if (!row || !ok) throw invalid();
    const value=randomBytes(32).toString('base64url');
    const expiresAt=new Date(Date.now()+ttlMs);
    await transaction(pool,async db=>{
      const [[current]]=await db.execute(
        'SELECT password_hash FROM admin_accounts WHERE id=? AND enabled=1 FOR UPDATE',[row.id]);
      if (current?.password_hash!==row.password_hash) throw invalid();
      if (req.adminDigest) await db.execute('DELETE FROM admin_sessions WHERE digest=?',[req.adminDigest]);
      await db.execute('INSERT INTO admin_sessions(digest,admin_id,expires_at) VALUES(?,?,?)',
        [digest(value),row.id,expiresAt]);
      await db.execute('UPDATE admin_accounts SET last_login=UTC_TIMESTAMP(3) WHERE id=?',[row.id]);
      await event(db,row.username,'登录后台','管理会话已建立');
    });
    res.cookie(name,value,{...options,maxAge:ttlMs});
    res.json({admin:{id:String(row.id),username:row.username,expiresAt}});
  });
  auth.use(async(req,_res,next)=>{
    if (!req.adminDigest) throw expired();
    const [[admin]]=await pool.execute(sessionQuery,[req.adminDigest]);
    if (!admin) throw expired();
    if ((req.method!=='GET' || req.get('X-Admin-Account')) && req.get('X-Admin-Account')!==admin.id) {
      throw denied('管理账号已切换，请刷新页面。');
    }
    req.admin=admin;
    next();
  });
  auth.get('/me',(req,res)=>res.json({admin:req.admin}));
  auth.post('/logout',async(req,res)=>{
    await transaction(pool,async db=>{
      await db.execute('DELETE FROM admin_sessions WHERE digest=?',[req.adminDigest]);
      await event(db,req.admin.username,'退出后台','管理会话已结束');
    });
    res.clearCookie(name,options).sendStatus(204);
  });
  return auth;
}

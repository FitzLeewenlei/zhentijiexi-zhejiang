import { createHash } from 'node:crypto';
import { bookletRegions } from './booklets.js';
import { HttpError } from './errors.js';

export const provinces = ['zhejiang', ...bookletRegions];
export const denied = message => new HttpError(403, 'ACCESS_DENIED', message);
export const digest = code => createHash('sha256').update(code).digest();

export function access(row) {
  return {
    practice: Boolean(row?.practice ?? true),
    analysis: Boolean(row?.analysis ?? true),
    wordbook: Boolean(row?.wordbook ?? true),
    provinces: row?.provinces == null ? provinces : row.provinces.split(',').filter(Boolean),
    expiresAt: row?.expires_at ?? null
  };
}

export function checkAccount(row) {
  if (row?.disabled) throw denied('账号已停用，请联系管理员。');
  if (row?.expires_at && row.expires_at.getTime() <= Date.now()) throw denied('账号已到期，请联系管理员。');
  return access(row);
}

export async function sitePolicy(db, lock = false) {
  if (lock) await db.query('INSERT INTO site_access(id) VALUES (1) ON DUPLICATE KEY UPDATE id=1');
  const [[row]] = await db.query('SELECT registration, guests, revision FROM site_access WHERE id=1' + (lock ? ' FOR UPDATE' : ''));
  return { registration: row?.registration ?? 'open', guests: Boolean(row?.guests ?? true), revision: row?.revision ?? 0 };
}

// Claim and account creation commit together. A duplicate username never burns a code.
export async function registerAccess(db, id, invite, redeem) {
  const { registration } = await sitePolicy(db, true);
  if (registration === 'closed') throw denied('暂未开放注册，请使用已有账号登录。');
  if(typeof invite==='string' && /^ZX-[A-Za-z0-9_-]{24}$/.test(invite.trim()))return redeem(db,id,invite.trim());
  if (registration === 'invite') {
    const code = typeof invite === 'string' ? invite.trim() : '';
    if (!code) throw denied('请输入管理员发放的邀请码。');
    const [result] = await db.execute(`UPDATE registration_codes SET used_by=?
      WHERE digest=? AND used_by IS NULL AND revoked=0 AND expires_at>UTC_TIMESTAMP(3)`, [id, digest(code)]);
    if (!result.affectedRows) throw denied('邀请码无效、已使用或已过期。');
  }
}

export async function event(db, actor, action, detail) {
  await db.execute('INSERT INTO admin_events(actor,action_name,detail) VALUES (?,?,?)', [actor, action, detail]);
}

// Operator-only credential provisioning. Do not pass a password in argv or an environment variable.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import bcrypt from 'bcrypt';
import { connect, transaction } from './db.js';
import { event } from './access.js';

const [action, username, flag, ...rest] = process.argv.slice(2);
if (!['create','reset','disable'].includes(action) || !/^[a-z0-9_-]{3,32}$/i.test(username ?? '') ||
    (flag && (flag !== '--stdin' || action === 'disable')) || rest.length) {
  throw Error('Usage: node server/admin-account.js create|reset|disable USERNAME [--stdin]');
}

async function readPassword() {
  if (flag === '--stdin' && !process.stdin.isTTY) return readFileSync(0,'utf8').replace(/\r?\n$/, '');
  if (!process.stdin.isTTY || flag) throw Error('Use an interactive terminal or --stdin with a private pipe.');
  const silent = new Writable({write(_chunk,_encoding,done) {done();}});
  const prompt = createInterface({input:process.stdin,output:silent,terminal:true,historySize:0});
  prompt.on('SIGINT',()=>prompt.close());
  try {
    process.stderr.write('设置独立的管理员密码（至少 12 位，输入不回显） ');
    const first = await prompt.question('');
    process.stderr.write('\n再次输入密码 ');
    const second = await prompt.question('');
    if (first !== second) throw Error('两次输入的密码不同。');
    return first;
  } finally {
    process.stderr.write('\n');
    prompt.close();
  }
}

let hash;
if (action !== 'disable') {
  const password = await readPassword();
  if ([...password.trim()].length < 12 || Buffer.byteLength(password) > 72 || /[\r\n\0]/.test(password)) {
    throw Error('密码至少 12 个字符，UTF-8 编码最多 72 字节。');
  }
  hash = await bcrypt.hash(password,12);
}
const pool = connect({migration:true});
try {
  await transaction(pool,async db=>{
    const [[admin]]=await db.execute('SELECT id FROM admin_accounts WHERE username=? FOR UPDATE',[username]);
    if (action === 'create') {
      if (admin) throw Error('管理员已存在。如需重置密码，请使用 reset。');
      await db.execute('INSERT INTO admin_accounts(username,password_hash) VALUES (?,?)',[username,hash]);
    } else {
      if (!admin) throw Error('未找到此管理员。');
      if (action==='reset') {
        await db.execute('UPDATE admin_accounts SET password_hash=?,enabled=1 WHERE id=?',[hash,admin.id]);
      } else {
        await db.execute('UPDATE admin_accounts SET enabled=0 WHERE id=?',[admin.id]);
      }
      await db.execute('DELETE FROM admin_sessions WHERE admin_id=?',[admin.id]);
    }
    await event(db,'本机维护',({create:'创建管理员',reset:'重置并启用管理员',disable:'停用管理员'})[action],username);
  });
  console.log('管理员设置已更新。');
} finally {
  await pool.end();
}

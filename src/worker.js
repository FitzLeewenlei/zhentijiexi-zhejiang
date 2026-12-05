const COOKIE = "__Host-zhejiang_session";
const TTL = 30 * 24 * 60 * 60;
const encoder = new TextEncoder();
const MAX_BYTES = 2_000_000;
// Cloudflare Workers currently rejects PBKDF2 requests above 100,000 iterations.
const PBKDF2_ITERATIONS = 100000;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers
    }
  });
}
function fail(message, status) { return json({ error: message }, status); }
function b64(bytes) {
  let s = "";
  for (const n of bytes) s += String.fromCharCode(n);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function unb64(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  s += "=".repeat((4 - s.length % 4) % 4);
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
async function digest(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))), n => n.toString(16).padStart(2, "0")).join("");
}
async function passwordHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" }, key, 256);
  return "pbkdf2-sha256$" + PBKDF2_ITERATIONS + "$" + b64(salt) + "$" + b64(new Uint8Array(bits));
}
async function verifyPassword(password, stored) {
  const [kind, count, salt, expected] = String(stored).split("$");
  const iterations = Number(count);
  if (kind !== "pbkdf2-sha256" || !Number.isSafeInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS || !salt || !expected) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: unb64(salt), iterations, hash: "SHA-256" }, key, 256));
  const actual = b64(bits);
  return actual.length === expected.length && [...actual].reduce((n, c, i) => n | (c.charCodeAt(0) ^ expected.charCodeAt(i)), 0) === 0;
}
function username(value) {
  const name = String(value ?? "").normalize("NFKC").trim();
  if ([...name].length < 3 || [...name].length > 24 || !/^[\p{L}\p{N}_-]+$/u.test(name)) throw Error("用户名需为 3–24 位字母、数字、下划线或连字符");
  return { name, norm: name.toLowerCase() };
}
function cookie(token) { return COOKIE + "=" + token + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + TTL; }
function clearCookie() { return COOKIE + "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0"; }
function tokenFrom(request) {
  const item = (request.headers.get("Cookie") || "").split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  return item ? item.slice(COOKIE.length + 1) : "";
}
async function body(request) {
  if (!(request.headers.get("Content-Type") || "").includes("application/json")) throw Error("请求格式无效");
  const raw = await request.text();
  if (encoder.encode(raw).length > MAX_BYTES) throw Error("数据超过允许大小");
  return JSON.parse(raw);
}
function validData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data) || data.schema !== 1) return false;
  if (!Array.isArray(data.wordbook) || data.wordbook.length > 5000) return false;
  for (const item of data.wordbook) {
    if (!item || typeof item.word !== "string" || !item.word || typeof item.label !== "string" || !item.label) return false;
  }
  const settings = data.settings || {};
  return typeof settings === "object" && !Array.isArray(settings) &&
    (settings.sidebar == null || ["collapsed", "expanded"].includes(settings.sidebar)) &&
    (settings.pos == null || ["on", "off"].includes(settings.pos));
}
async function session(env, request) {
  const token = tokenFrom(request);
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT u.id,u.username,u.email,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?"
  ).bind(await digest(token)).first();
  if (!row || Number(row.expires_at) <= Math.floor(Date.now()/1000)) return null;
  return { id: row.id, username: row.username, email: row.email || null };
}
async function newSession(env, userId) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32)));
  const now = Math.floor(Date.now()/1000);
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now).run();
  await env.DB.prepare("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)")
    .bind(await digest(token), userId, now, now + TTL).run();
  return cookie(token);
}
async function userData(env, id) {
  const row = await env.DB.prepare("SELECT data_json,revision,updated_at FROM user_data WHERE user_id=?").bind(id).first();
  return row ? { data: JSON.parse(row.data_json), revision: Number(row.revision), updatedAt: Number(row.updated_at) } : { data: null, revision: 0, updatedAt: null };
}
async function rateLimit(env, request, norm) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = await digest(ip + "\\u0000" + norm);
  const now = Math.floor(Date.now()/1000), windowSeconds = 15 * 60;
  const row = await env.DB.prepare(
    "INSERT INTO auth_rate_limits(bucket_key,window_start,attempts) VALUES(?,?,1) " +
    "ON CONFLICT(bucket_key) DO UPDATE SET " +
    "attempts=CASE WHEN auth_rate_limits.window_start<=? THEN 1 ELSE auth_rate_limits.attempts+1 END," +
    "window_start=CASE WHEN auth_rate_limits.window_start<=? THEN excluded.window_start ELSE auth_rate_limits.window_start END " +
    "RETURNING attempts"
  ).bind(key,now,now-windowSeconds,now-windowSeconds).first();
  return Number(row?.attempts || 0) <= 8;
}
async function api(request, env) {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  if (path === "/api/health" && method === "GET") return json({ ok: true, site: "zhentijiexi-zhejiang" });
  if (["POST","PUT","DELETE","PATCH"].includes(method)) {
    const origin = request.headers.get("Origin");
    if ((origin && origin !== url.origin) || request.headers.get("Sec-Fetch-Site") === "cross-site") return fail("请求来源校验失败",403);
  }
  if (path === "/api/auth/register" && method === "POST") {
    try {
      const input = await body(request), name = username(input.username);
      if (!await rateLimit(env, request, name.norm)) return fail("操作过于频繁，请 15 分钟后再试",429);
      if (typeof input.password !== "string" || input.password.length < 12 || input.password.length > 128) return fail("密码长度需为 12–128 个字符",400);
      const now = Math.floor(Date.now()/1000), id = crypto.randomUUID(), hash = await passwordHash(input.password);
      await env.DB.prepare("INSERT INTO users(id,username,username_norm,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?)")
        .bind(id,name.name,name.norm,hash,now,now).run();
      return json({ user:{id,username:name.name,email:null} },201,{"Set-Cookie":await newSession(env,id)});
    } catch(e) {
      const message = String(e?.message || "unknown registration error");
      console.error("Registration failed", { message });
      if (message.includes("UNIQUE")) return fail("这个用户名已经被使用",409);
      if (message.includes("用户名") || message.includes("密码长度")) return fail(message,400);
      return fail("注册服务暂时不可用，请稍后重试",500);
    }
  }
  if (path === "/api/auth/login" && method === "POST") {
    try {
      const input = await body(request), name = username(input.username);
      if (!await rateLimit(env, request, name.norm)) return fail("操作过于频繁，请 15 分钟后再试",429);
      const row = await env.DB.prepare("SELECT id,username,password_hash,email FROM users WHERE username_norm=?").bind(name.norm).first();
      const ok = row ? await verifyPassword(String(input.password || ""), row.password_hash) : false;
      if (!ok) return fail("用户名或密码错误",401);
      const now = Math.floor(Date.now()/1000);
      await env.DB.prepare("UPDATE users SET last_login_at=?,updated_at=? WHERE id=?").bind(now,now,row.id).run();
      return json({user:{id:row.id,username:row.username,email:row.email||null}},200,{"Set-Cookie":await newSession(env,row.id)});
    } catch(e) { return fail(e.message.includes("用户名") ? e.message : "登录暂时无法完成",400); }
  }
  if (path === "/api/auth/logout" && method === "POST") {
    const token = tokenFrom(request);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await digest(token)).run();
    return json({ok:true},200,{"Set-Cookie":clearCookie()});
  }
  if (path === "/api/auth/me" && method === "GET") {
    return json({user:await session(env,request)});
  }
  if (path === "/api/user-data" && ["GET","PUT"].includes(method)) {
    const current = await session(env,request);
    if (!current) return fail("请先登录",401);
    if (method === "GET") return json(await userData(env,current.id));
    try {
      const input = await body(request), data = input.data, revision = input.revision;
      if (!validData(data)) return fail("用户数据格式无效",400);
      if (!Number.isSafeInteger(revision) || revision < 0) return fail("数据版本号无效",400);
      const serialized = JSON.stringify(data);
      if (encoder.encode(serialized).length > MAX_BYTES) return fail("用户数据超过允许大小",413);
      const now = Math.floor(Date.now()/1000);
      const result = revision === 0
        ? await env.DB.prepare("INSERT OR IGNORE INTO user_data(user_id,data_json,schema_version,revision,updated_at) VALUES(?,?,1,1,?)").bind(current.id,serialized,now).run()
        : await env.DB.prepare("UPDATE user_data SET data_json=?,revision=revision+1,updated_at=? WHERE user_id=? AND revision=?").bind(serialized,now,current.id,revision).run();
      if (Number(result.meta?.changes || 0) !== 1) return json({error:"revision_conflict",...(await userData(env,current.id))},409);
      return json({ok:true,revision:revision+1,updatedAt:now});
    } catch(e) { return fail(e.message.includes("请求") ? e.message : "用户数据保存失败",400); }
  }
  return fail("接口不存在",404);
}
async function backup(env) {
  if (!env.ACCOUNT_ID || !env.DATABASE_ID || !env.D1_BACKUP_TOKEN || !env.BACKUPS) throw Error("备份配置不完整");
  const endpoint = "https://api.cloudflare.com/client/v4/accounts/"+env.ACCOUNT_ID+"/d1/database/"+env.DATABASE_ID+"/export";
  const headers = {"Content-Type":"application/json","Authorization":"Bearer "+env.D1_BACKUP_TOKEN};
  let response = await fetch(endpoint,{method:"POST",headers,body:JSON.stringify({output_format:"polling"})});
  let payload = await response.json();
  if (!response.ok || !payload.success) throw Error("D1 导出请求失败");
  const bookmark = payload.result?.at_bookmark;
  for (let i=0;i<120 && !payload.result?.signed_url;i++) {
    await new Promise(resolve=>setTimeout(resolve,2000));
    response = await fetch(endpoint,{method:"POST",headers,body:JSON.stringify({output_format:"polling",current_bookmark:bookmark})});
    payload = await response.json();
    if (!response.ok || !payload.success) throw Error("D1 导出轮询失败");
  }
  const signed = payload.result?.signed_url;
  if (!signed) throw Error("D1 导出超时");
  const dump = await fetch(signed);
  if (!dump.ok || !dump.body) throw Error("下载 D1 备份失败");
  const date = new Date().toISOString().slice(0,10);
  await env.BACKUPS.put("weekly/"+date+".sql",dump.body,{httpMetadata:{contentType:"application/sql"},customMetadata:{databaseId:env.DATABASE_ID,bookmark:bookmark||"",createdAt:new Date().toISOString()}});
  const list = await env.BACKUPS.list({prefix:"weekly/",limit:1000});
  const objects = list.objects.sort((a,b)=>a.key.localeCompare(b.key));
  const expired = objects.slice(0,Math.max(0,objects.length-52)).map(o=>o.key);
  if (expired.length) await env.BACKUPS.delete(expired);
}
export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await api(request,env); }
      catch(e) { console.error("API error",e); return fail("服务暂时不可用，请稍后再试",500); }
    }
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    headers.set("X-Content-Type-Options","nosniff");
    headers.set("Referrer-Policy","strict-origin-when-cross-origin");
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  },
  async scheduled(_event,env,ctx) {
    ctx.waitUntil(backup(env).catch(error=>{console.error("D1 backup failed",error);throw error;}));
  }
};

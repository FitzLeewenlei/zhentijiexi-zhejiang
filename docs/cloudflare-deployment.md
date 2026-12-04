# 浙江专升本真题解析网站：Cloudflare 部署说明

## 当前仓库

GitHub 仓库：FitzLeewenlei/zhentijiexi-zhejiang
部署准备分支：cloudflare-deploy

当前网站为静态 HTML/CSS/JavaScript。前端题库从 data/ 加载，词典从 dict/ 加载。部署构建只把网站运行需要的文件复制到 dist/，不会公开 content/ 与 scripts/ 中的题库编辑源文件。

## Workers Builds 分支触发说明

- Workers Builds 的 Production branch 应设置为 cloudflare-deploy。
- 已经存在的旧构建记录仍然绑定原提交与原分支；Retry build 会重试该旧构建，不会把 main 的构建记录改成 cloudflare-deploy。
- 修改 Production branch 后，需要向 cloudflare-deploy 推送一个新的提交，才会触发新的生产构建。
- 本分支根目录包含 package.json，构建命令为 npm run build。若日志仍显示无法读取根目录 package.json，先核对该次构建记录显示的分支是否为 cloudflare-deploy。

## 生产架构

- Workers Static Assets：托管现有前端。
- Worker：同源注册、登录、会话与用户数据 API。
- D1：用户、会话、单词本和用户设置。
- R2：每周 SQL 备份。
- D1 Time Travel：数据库时间点恢复。
- Workers Builds：GitHub 分支推送后自动构建与部署。

## 已识别的浏览器本地数据

原站点使用以下 localStorage 键：
- zhejiang-wordbook：用户单词本数组。
- zhejiang-sidebar：侧栏展开状态。
- zhejiang-pos：是否显示词性标签。

部署代码保留这些键名和原有数据格式。注册、登录、同步与退出登录均不主动清空本地数据。云端数据与本地数据按单词合并，使用 revision 乐观锁处理多设备同时修改。

## 账户安全

- 只有普通用户，不设管理员或教师角色。
- 用户名 3–24 位，支持字母、数字、下划线和连字符。
- 密码 12–128 个字符，使用 PBKDF2-SHA-256 加盐哈希。
- 浏览器会话使用 Secure、HttpOnly、SameSite=Lax Cookie；数据库仅保存会话令牌的 SHA-256 哈希。
- 注册和登录按 IP 与用户名组合限流。
- 暂不要求邮箱；users 表预留邮箱绑定、验证与密码重置字段。邮箱找回流程需在以后接入邮件发送服务后启用。

## 备份

D1 Time Travel 自动提供时间点恢复：Free 通常保留最近 7 天，Workers Paid 通常保留最近 30 天。另由每周 Cron 任务通过 D1 Export API 导出 SQL 到 R2，保留最近 52 份。D1 导出期间数据库可能暂时无法处理查询，因此安排在北京时间周一凌晨 02:00 执行；首次上线后需要检查首份备份是否成功。

## Cloudflare 初始配置

1. 添加并验证现有域名 Zone，核对 DNS 导入结果。
2. 保留现有 MX、TXT、CAA 等记录，不要在未核对前更改 Nameserver。
3. 创建 D1 数据库 zhentijiexi-zhejiang-production。
4. 创建 R2 bucket zhentijiexi-zhejiang-backups。
5. 将 D1 database ID 与 Cloudflare account ID 写入 wrangler.jsonc。
6. 设置 Worker secrets：
   - APP_SECRET：至少 32 字节的随机高强度值。
   - D1_BACKUP_TOKEN：仅授予所需 D1 数据库导出权限的 API Token。
7. 执行 npm install、npm run build，并应用 migrations/0001_initial.sql。
8. 在 Cloudflare Workers Builds 中连接本仓库的 cloudflare-deploy 分支，Build command 为 npm run build，Deploy command 为 npx wrangler deploy。
9. 等待首轮部署完成，在 workers.dev 地址测试，再考虑接入正式域名。

不要把 API Token、APP_SECRET、密码或 .dev.vars 提交到 GitHub。

## 域名与本地数据

浏览器 localStorage 按协议、主机名和端口隔离。若原网站已经通过一个自有域名访问，并在 DNS 切换后继续使用完全相同的 HTTPS 主机名，原浏览器本地数据通常仍在同一来源下可读取。若从 github.io 地址切换到另一个主机名，旧来源的本地数据不会自动搬迁，必须先导出再导入。正式切换前必须确认原站点地址和目标域名。

GitHub Pages 与原始仓库在新站点验收完成前保持不变。

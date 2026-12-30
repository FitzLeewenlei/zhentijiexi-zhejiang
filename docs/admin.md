# 知行拾页 · 独立管理后台

参阅 [教学管理与学生学习中心](teaching.md) 和 [Windows 自动补拉](windows-backup.md)。

后台地址为 [www.yameiedu.bond/admin/](https://www.yameiedu.bond/admin/)，仅在部署完成且浏览器满足现有访问限制时可用。建议在自己的设备上收藏此地址。学生登录框、个人中心和首页均不放管理链接。后台使用原 HTTPS 端口，不新增端口或云服务。

## 第一次使用

1. 由服务器维护人员按下方步骤创建独立管理员。页面没有管理员注册、默认账号或通用密码。学生账号不会被自动提升为管理员。允许同名，但请使用与学生账号不同的独立密码。
2. 单独打开后台网址，输入管理账号和密码。后台登录有效期为两小时，使用后点击右上角或左下角的退出图标。退出后台不会退出学习站。
3. 先进入「访问设置」。为兼容旧版，首次升级沿用允许访客读题、开放注册的站内行为。外层公网限制仍由 Nginx 管理。若要按账号控制阅读，**关闭访客阅读**，再选「仅凭邀请码注册」或「暂停注册」并确认。访客阅读开启时，退出登录也能查看六省内容。
4. 「学生管理」支持按用户名、ID 和状态筛选。点「管理」可分别设置刷题、解析、单词本、允许的省份、有效期和停用状态。有效期按北京时间计算，包含所选日期当天。停用会清除登录会话，保留现有学习数据。按需恢复账号并调整期限。
5. 「批量建号」每批 1 至 10 人，初始密码各不相同。仅在创建时展示明文，分开发给本人，提醒对方在「我的账号」中修改。重名时整批取消。「邀请码」支持生成和撤销，每个码只能成功注册一次。邀请码的有效期仅限制注册时间。
6. 新学生默认开通全部六省和三项功能，长期有效。需要限制的班级，可先暂停自行注册，批量建号，在学生管理中设好各自权限再发账号。仅开刷题时，浙江题库隐藏参考答案及解析，其余五省保留项目已有的原文和题目。权限由服务器对后续请求核验。已在设备上查看或另存的内容无法远程收回。
7. 「操作记录」记录管理登录、建号、权限和策略变更等操作。「运行状态」展示应用运行时间、数据库查询耗时、主机内存及应用所在磁盘可用空间。可选的 BACKUP_SUCCESS_MARKER 指向一个只读时间标记，由原有备份任务成功后更新。没有接入时页面会说明。此标记无法证明备份可恢复，仍需独立恢复演练。

## 在现有杭州 ECS 受限发布

本说明适用于已有自建 MySQL 的六省版。沿用现有数据库、HTTPS、备案页、预览限制与备份任务，保持 3000、3306 只在本机可用。无需新建 RDS。先在隔离副本排练，保留当前版本号、配置和已验证可恢复的独立加密备份。数据库访问凭据仅保存在原有私有环境文件中，以下路径按实际配置核对。

先审阅代码和测试结果，在已检出的部署仓库内以发布账号执行，输入已审核版本的完整 40 位 Git 提交号。

```sh
read -r revision
./deploy/release.sh stage "$revision"
```

在已暂存版本目录中，以能读取对应环境文件的受信任身份核对迁移计划。完整教学版共 25 张业务表，原九表版本预计新增 16 张，已部署独立管理后台的 15 表版本预计新增 10 张。若出现未预计的改表、删除或其他业务库，先查明差异。

```sh
cd "/srv/zhejiang-exam/releases/$revision"
node --env-file=/etc/zhejiang-exam/server.env server/migrate.js --dry-run
```

确认备份、变更范围和回滚版本后执行。运行应用的账号只使用业务权限，迁移凭据不得交给常驻 Node 进程。

```sh
node --env-file=/etc/zhejiang-exam/migration.env server/migrate.js --apply
node --env-file=/etc/zhejiang-exam/server.env server/migrate.js --verify
node --env-file=/etc/zhejiang-exam/server.env server/check-db.js
```

后台基础表为 account_access、site_access、registration_codes、admin_events、admin_accounts、admin_sessions。教学功能另增 classes、class_members、access_templates、activation_cards、lesson_versions、assignments、quiz_attempts、review_questions、lesson_feedback、study_minutes。核对原账号、词本、笔迹及答题记录，检查备份与恢复脚本是否按固定九表工作，确保覆盖全部新增表。只将 dist 作为静态根目录。题库目录仍可静态读取，具体题目与浙江原句索引移至 server/library，由 /api/library/ 校验权限后提供。不要额外挂载源代码、备份或原有静态题库路径。

### 创建管理员

在受信任的交互式终端输入自定的账号名和两次密码。账号为 3 至 32 位英文字母、数字、下划线或短横线。密码至少 12 个字符，UTF-8 最多 72 字节，输入不回显。不要将密码写到命令、日志、聊天或仓库。

```sh
read -r operator
node --env-file=/etc/zhejiang-exam/migration.env server/admin-account.js create "$operator"
```

需要其他管理员时另选账号重复创建。所有管理员具有相同的站点管理权限。将 create 改为 reset 可重设密码并启用该账号，改为 disable 可停用。后两项都会撤销该管理员的现有会话。学习站密码和会话独立。

### 切换与复核

- 生产环境确认 NODE_ENV 为 production。单层 Nginx 反代应设置 TRUST_PROXY_HOPS=1，覆盖转发的 Host、X-Forwarded-Proto、X-Forwarded-For。管理接口仅接受本站同源请求。
- 比对当前 Nginx 配置与 deploy/aliyun-restricted.conf，保留原有预览访问规则。确保 /admin/ 能在原受限通道内提供 /admin/index.html，并确保 /admin/ 和 /study/ 下资源、/api/admin/、/api/study/ 和 /api/library/ 也受原有访问限制。若有配置修改，先验证 nginx -t 再平滑重载。不要用模板覆盖现场预览规则。检查旧静态缓存是否到期，尤其是此前缓存的脚本和试卷。
- 回到部署仓库，以发布账号执行 `./deploy/release.sh publish "$revision"`。验证健康检查、已部署版本、主页及独立管理页。用未获预览权限的浏览器核实公网仍显示备案页且管理接口受限。若原预览已过期，需恢复授权的受限访问方式。
- 用不同浏览器核对学生无法调用后台、同名学生和管理员登录互不影响、两套会话分别退出。登录失败时核对代理来源、访问授权与数据库迁移，勿移除鉴权。检查旧题库静态地址无法提供试卷正文。
- 如发布异常，先恢复原受限访问并停止写入，核对新增数据，再以发布账号执行 `./deploy/release.sh rollback "$previous"`，其中 previous 为此前记录的完整旧版本号。旧代码不校验新增权限，不可在旧版本上对外开放。保留新增表与备份，核对恢复结果后再恢复原访问范围。

## 隔离测试

使用本机一次性 MySQL 库 zhejiang_exam_test，配置对应的 .env 和 .env.migration，NODE_ENV 为 test，提供本地 Chromium 路径 CHROMIUM_PATH。不得使用真实业务库。测试会改变测试库注册策略、创建并清理测试账号，需独占该测试库。

```sh
npm ci
npm run build
npm run lint
npm run db:migrate
npm run db:verify
npm test
npm run test:admin
```

另开终端，在同一测试环境运行 npm start，待 /api/health 确认 isolatedTest 为 true 后执行 `npm run test:admin:browser` 和 `npm run test:browser`。两组浏览器测试之间重启测试服务以隔离限流计数。管理测试覆盖凭据隔离、过期、重置、停用、并发兑换、权限、页面入口与移动端操作。

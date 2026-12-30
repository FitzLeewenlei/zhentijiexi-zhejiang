# 将加密备份自动补拉到原 Windows 电脑

网站和 MySQL 仍在杭州 ECS 上。原有备份及恢复演练继续运行。Windows 登录后拉取服务器仍保留的加密文件，之后每三小时补拉，不开公网端口，不购买存储服务。服务器出站流量沿用现有计费。电脑长期离线时，已被服务器轮换清理的历史副本无法补拉。

## 先核对备份来源

- 首次部署前，核对现有备份文件实际目录、加密格式、保留周期和独立恢复密钥。确认备份脚本包含完整应用库，完成迁移后覆盖全部 25 张表。保留原 7 份日备份和 4 份周备份及隔离恢复任务，检查其表清单和登录隔离。不得把密钥放进下载目录。
- 导出目录仅允许放置已加密并成功封存的普通文件。下载器支持 .age、.gpg、.enc、.aes、.sealed、.p7m、.encrypted，文件名使用英文字母、数字、点、下划线或连字符。若原有目录还包含其他文件、子目录或文件名不适配，使用独立只读导出目录，由现有备份任务在校验成功后原子投放密文，按原策略轮转。文件名后缀不证明加密状态，必须先核实上游加密流程，切勿给明文简单更名。
- 服务器导出程序只读目录顶层，忽略符号链接、临时文件和非白名单文件。清单限 128 个文件。下载身份不能读取应用环境文件、数据库、备份密钥或日志，也无需 sudo。
- 从受信任的云控制台核实 ECS 的 SSH 主机公钥，取 /etc/ssh/ssh_host_ed25519_key.pub 的前两个字段。勿使用私钥或未经核实的网络扫描结果。

## 第一次连接

1. 将仓库中的 deploy/offsite 目录保存在原 Windows 电脑。使用有 Node.js 22.13+ 或 24、Windows OpenSSH 客户端的原登录用户，先在该目录的 PowerShell 运行下方准备步骤。脚本只在本机专用文件夹创建下载密钥和固定的主机公钥记录，准备步骤不注册任务。

```powershell
$server = Read-Host 'ECS host or IP'
$hostKey = Read-Host 'Verified ssh-ed25519 host public key (two fields)'
.\Install-Pull.ps1 -Server $server -VerifiedHostKey $hostKey -PrepareOnly
```

2. 在 ECS 使用单独的非管理身份 zhixing-backup。先检查是否已存在可复用的受限下载身份，确认允许新增下载授权后再配置。由维护人员将 source.mjs 固定安装在 root 控制的 /usr/local/lib/zhixing-backup/source.mjs。下载身份仅可读取上面确认的专门导出目录，无编辑权限。禁止密码登录、交互登录、代理及端口转发。SSH 强制命令需由受信任的系统 shell 执行，使用受 root 控制的授权文件，禁止其他认证路径。保留原运维登录方式及主机配置，不给 root 或 deployer 添加这把公钥。

3. 将准备步骤产生的 **公钥** 放在这一个只读身份的 authorized_keys 中，使用 restrict 和固定命令。示意行如下，按实际核实的 Node 路径和密文目录替换。不得粘贴占位行或私钥。

```text
restrict,command="/usr/bin/node /usr/local/lib/zhixing-backup/source.mjs /var/lib/zhixing-backup/export" ssh-ed25519 PUBLIC_KEY_OF_THE_WINDOWS_PULLER zhixing-download-only
```

4. 同一 PowerShell 窗口执行首次下载。服务器主机公钥不匹配、没有可用备份、磁盘空间不足、校验失败或最新备份已超过 48 小时，均会使首次安装停止。成功才会注册当前用户登录时运行的 Zhixing-Encrypted-Pull 任务。无需把电脑密码存入计划任务。

```powershell
.\Install-Pull.ps1 -Server $server -VerifiedHostKey $hostKey
Get-ScheduledTaskInfo -TaskName 'Zhixing-Encrypted-Pull'
Get-Content -Raw -LiteralPath "$env:LOCALAPPDATA\ZhixingBackup\status.json"
```

## 如何验收

- 在 %LOCALAPPDATA%\ZhixingBackup\archives 查看日期和校验和命名的密文。在 status.json 核对 ok、checked、newest、downloaded 和 verified。任务只在本 Windows 用户登录期间运行。程序检查远端文件长度和 SHA-256，校验完成前只写临时文件，已有内容异常时保留现场并停止。电脑端不会自动删除旧副本，需关注磁盘空间。状态文件只代表补拉结果。
- 用一份新下载的副本在隔离环境按原有解密流程恢复，核对表结构、行数、账号、词本和作业，核验密钥另有独立离线副本。首次确认后再依赖定时任务。至少按月演练。不要将生产密文、备份密钥或学生数据提交到仓库。
- 暂停可在任务计划程序中禁用 Zhixing-Encrypted-Pull。停用方案时，仅撤销下载身份对应的专用公钥并停用本机任务，保持原 ECS 备份运行。主机密钥变更需重新独立核验，不可关闭严格主机检查。

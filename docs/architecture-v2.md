# 三层插件与部署边界

| 进程 | 入口 | 边界 |
|---|---|---|
| Cordis | index.mjs、cordis.patch.yml | 按 sales-inbox 岗位卡和 Work Pulse 的 insert 格式声明 media。apply 幂等返回只读清单，无网络或后台任务 |
| API | server/api.mjs | createMediaApiServer(config) 构造未监听的 Node HTTP Server。显式 start() 绑定回环，close() 释放 |
| Worker | worker/index.mjs | createMediaWorker(config) 暴露 start、stop、status。仅独立 CLI 保持空载等待终止信号，不注册队列或付费客户端 |

shared/ 为纯函数，接收服务端解析好的角色、派工与账号授权。交接返回新对象，接收须提供 rawVersion。备注不含提取码，share.passcode 仅限受控内存，后续持久化需独立密文列和对象级权限。不得直接序列化交接对象给前端。排期为 UTC+8 本地分钟，默认占用一分钟，可传实际时长，区间左闭右开。

## 配置

MEDIA_HOST 只接受 127.0.0.1，MEDIA_PORT 为 0 到 65535 的十进制整数，测试用 0。能力开关只接受 true 或 false，默认 false。必须同时具备下表全部环境变量，值须为 8 到 4096 个可见 ASCII 字符。

| 开关 | 对应变量 |
|---|---|
| MEDIA_STORAGE_ENABLED | MEDIA_STORAGE_ACCESS_KEY、MEDIA_STORAGE_SECRET_KEY |
| MEDIA_ASR_ENABLED | MEDIA_ASR_API_KEY |
| MEDIA_AI_ENABLED | MEDIA_AI_API_KEY |
| MEDIA_FEISHU_ENABLED | MEDIA_FEISHU_APP_ID、MEDIA_FEISHU_APP_SECRET |

探针只返回配置开关与进程状态，ready 只表示骨架可响应，未检测供应商连通或凭据有效性。两个 API 前缀 /media/api/v1 和 /internal/media/v1 均固定拒绝，任何 Cookie、角色头、Bearer 或服务头都不能解锁。

## 后续接入

Batch 1 在办公底座登记岗位、接入验证会话与独立服务认证、任职周期撤销、数据库迁移与权限分表。补齐版本锁、审计事件、发布回执和快照幂等。团队可见性需按对象投影，操作人从可信会话取得。

Batch 2 接授权证据处理与飞书回写。执行前验额度和 ACL。deploy/ 提供模板，Linux 假设已提供 dsh-media 账户和 /usr/bin/node 24。仅将 Caddy 片段引入已鉴权站点，入口页面由宿主负责。未注册生产岗位、安装服务或执行部署。

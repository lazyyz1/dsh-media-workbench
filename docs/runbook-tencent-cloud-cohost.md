# 腾讯云 Ubuntu 24.04 CVM 同机部署、灰度与回滚

本手册供获得变更授权的主机、办公网关和媒体值班人使用。所有命令均为现场步骤。候选交付没有操作 CVM、云服务、办公开关或生产库。发布人先对照[版本清单](release-manifest-v2.md)登记两个运行版本、候选包和回退包摘要、变更窗口、灰度范围、值班人及停止条件。

**紧急情况直接执行[止损](#stop)**。恢复实例即使没有待核记录也必须保留冻结，直至人工签字。

## 1. 进入条件与首次装机

1. 主机负责人在实际运行目录核对完整 HEAD、运行进程对应构建和未提交差异。办公仓联测分支不能直接替换现场版本。确认现网具备已验收的 external-web、员工撤权和服务权威接口。未核清前保持 Core 和 Gateway 的 `OFFICE_MEDIA_ENABLED=false`。
2. 验证 Ubuntu 24.04、cgroup v2、CPU/内存/IO 控制器、磁盘和网络余量。主机时区须为 UTC+8，时钟同步。时区不符暂停启用 timer，不在共享主机上擅改时区。预留销售所需资源，检查负载、磁盘余量和 OOM 记录。slice 配额无法代替销售压力和网络验证。
3. 从受控软件源准备 `/usr/bin/node` 24、npm、ffmpeg（含 libx264、AAC、fps_mode passthrough 及 enc_time_base demux，需用目标版本实际跑转码验收）、ffprobe、fontconfig、fonts-noto-cjk、util-linux。需要图表渲染时安装 librsvg2-bin，并以 `--require-rsvg` 预检。只在授权变更窗口安装软件。
4. 核对独立备份卷的设备标识、加密、容量、挂载和恢复权限。未挂载时停止，禁止把备份写到根盘。为恢复另备隔离空间。以下示例由 root 在全新主机目录执行，已有账号和目录须先核实归属，不能覆盖既有配置。

```sh
set -eu
umask 077
timedatectl status
cat /sys/fs/cgroup/cgroup.controllers
/usr/bin/node --version
mountpoint -q /backup
findmnt --mountpoint /backup
id dsh-media || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin dsh-media
id dsh-media
install -d -o root -g root -m 0755 /opt/dsh-media-workbench
install -d -o root -g dsh-media -m 0750 /etc/dsh-media
install -d -o dsh-media -g dsh-media -m 0700 /var/lib/dsh-media /var/cache/dsh-media \
  /var/cache/dsh-media/tmp /var/cache/dsh-media/work /backup/dsh-media /srv/dsh-media-drills
```

账号不得加入销售、员工或特权组。只允许在媒体路径写入。不能通过给媒体账号增加销售授权来解决隔离失败。三处销售目录只做媒体身份的访问权限判断，禁止列目录、查库或读取配置。

校验交接包的独立 SHA-256，在新目录解包并校验包内 `SHA256SUMS`。从锁文件在隔离构建环境执行 `npm ci --ignore-scripts --include=optional`，以 `npm ls cos-nodejs-sdk-v5 --depth=0` 核对 3.0.0，开启存储前必须成功。由发布人将已核对的只读程序树放到 `/opt/dsh-media-workbench`，root 所有，服务账户只有读取和遍历权。保留上个批准版本及独立配置版本号。不要将真实配置放入包、用户家目录或 Harness。

```sh
cd /opt/dsh-media-workbench
sudo -u dsh-media env -i PATH=/usr/bin:/bin /bin/sh deploy/linux/preflight.sh --role host
install -m 0644 deploy/linux/dsh-media.slice deploy/linux/dsh-media-*.service \
  deploy/linux/dsh-media-backup.timer /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/dsh-media.slice /etc/systemd/system/dsh-media-*.service \
  /etc/systemd/system/dsh-media-backup.timer
systemd-analyze calendar '*-*-* 04:45:00'
systemctl daemon-reload
systemctl start dsh-media.slice
systemctl show dsh-media.slice -p CPUQuotaPerSecUSec -p MemoryHigh -p MemoryMax -p IOWeight -p TasksMax
```

必须先在单元沙箱外以真实媒体账户通过 host 预检，再验证单元内预检。主机检查与 `InaccessiblePaths` 两道隔离缺一不可。核实三个进程单元实际归属 dsh-media.slice，聚合上限为 CPU 150%、MemoryHigh 2G、MemoryMax 3G、IOWeight 20、TasksMax 256。timer 本身不运行业务进程，由它触发的 backup.service 加入同一 slice。

## 2. 分离配置、库与启动

使用 `deploy/linux/config/` 下三份示例分别建立 `/etc/dsh-media/{api,worker,backup}.env`。建议 root:root 0600，由 systemd 加载。禁止用 shell source 合并，禁止将配置打印到终端、日志或命令行。三份文件均强制存在。禁止符号链接、共享凭据、共用员工 UID 或复用销售库。

| 角色 | 现场填入 | 拒绝条件 |
| --- | --- | --- |
| API | 真实办公 HTTPS Origin、权威检查回环地址、独立 api.auth、两个 kid 到 Ed25519 SPKI PEM 的 JSON 映射。用单引号包裹 JSON，PEM 换行写为 JSON 转义 | 密钥分区重叠、混入 Worker 身份、缺失业务库、非回环监听 |
| Worker | 独立 worker.auth、相同办公权威地址、专属工作目录。按批准范围注入独立存储和模型配置 | API 身份、凭据缺失、未核清的处理器或预算 |
| Backup | 仅源库、工作目录、备份目录、保留天数、必需挂载点五项 | 业务密钥、令牌、其他角色配置、挂载点缺失 |

api.auth、worker.auth 为从办公侧分发的**不同**服务凭据，与 Core 对应副本逐个配对。使用 32 字节独立随机值的 base64url 编码，文件归 dsh-media，模式 0400 或 0600，单硬链接。私钥留在办公侧，提取码解密密钥独立托管。服务目录 0700，库文件 0600，工作目录中的已结算结果必须持久保留，禁止作为普通缓存清理。

交接领取需单独启用 `MEDIA_API_CREDENTIALS_ENABLED=true`。仅 API 配置 `MEDIA_API_CREDENTIAL_KEY_VERSION` 和 `MEDIA_API_CREDENTIAL_KEY_FILE`，使用独立绝对路径、无链接、dsh-media 0400 或 0600、恰好 32 字节随机二进制文件，不带编码或换行。历史只读文件配置为 `MEDIA_API_CREDENTIAL_HISTORY_JSON` 数组，每项仅 version 与 file。轮换时先保全旧文件并验证隔离恢复，新文件使用全新版本，禁止原版本换内容。先检查预检和 readyz 的 credentials 布尔项，复验新写、旧读和旧交接作废。任何仍在使用的版本不得移除。主密钥与数据库分开托管，禁止混入 Worker 和备份环境。

初始 `MEDIA_ENV=production`，`MEDIA_REQUIRED_CAPABILITIES` 为空，所有外部开关 false。按角色只声明本阶段必须可用的能力。正常初装 `MEDIA_RECOVERY_HOLD=false`，恢复时两角色显式设 true。API 和 Worker 的 stateDir 和 workRoot 必须分别一致。

**迁移独立执行**。先在演练环境证明快照、隔离恢复、旧版兼容或配套回退方案。全新空库确认目标不存在后，单独执行下列命令。已有库先保全原版快照及结果，核实可恢复再迁移。本文快照工具要求 Schema 4，旧库须用其配套工具验证。禁止直接在原库降级或覆盖。

```sh
cd /opt/dsh-media-workbench
test ! -e /var/lib/dsh-media/media.sqlite
sudo -u dsh-media env -i PATH=/usr/bin:/bin MEDIA_DB_PATH=/var/lib/dsh-media/media.sqlite \
  /bin/sh -c 'umask 077 && exec /usr/bin/node server/db/migrate.mjs'
```

检查输出版本为 3。用临时单元加载每个角色自己的 env，避免给交互式 shell 注入凭据。已部署服务也会通过 ExecStartPre 独立验证。

```sh
media_preflight() {
  role=$1
  shift
  case "$role" in api|worker|backup) ;; *) return 64 ;; esac
  systemd-run --quiet --wait --pipe --collect --uid=dsh-media --gid=dsh-media \
    --slice=dsh-media.slice --property=UMask=0077 --property="EnvironmentFile=/etc/dsh-media/$role.env" \
    /bin/sh /opt/dsh-media-workbench/deploy/linux/preflight.sh --role "$role" "$@"
}
media_preflight api
media_preflight worker
media_preflight backup
systemctl start dsh-media-api.service
media_preflight api --readyz-url http://127.0.0.1:3460/readyz
systemctl start dsh-media-worker.service
systemctl show dsh-media-api.service dsh-media-worker.service -p ActiveState -p Slice -p TasksCurrent
ss -ltn 'sport = :3460'
```

仅接受 `/readyz` 的 HTTP 200、database、ready、五项布尔检查均通过、recoveryHold 为 false 且队列五个计数可读。存活接口只作进程观察。严格探针不访问远端，不能证实权威服务器在线、外部 ACL 或真实计费。核对 Worker 的 running、blocked、consumers、activeJobs。全关时 consumers 应为 0，打开存储并装配处理器后才有 media.process 消费。检查排队量、死信和未知结果趋势，任何超预期积压暂停放量。

由办公负责人按 `deploy/caddy/media.Caddyfile.example` 核对站点，执行 `caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`。仅向办公 Gateway 127.0.0.1:3083 代理，验证伪造身份头已剥离，公网探针和内部请求均 404。禁止公开 3460。入口关闭时检查外部 /media 及其深链均不可用。

## 3. 实机压测和分阶段灰度

本机在新媒体仓执行 `node scripts/cohost-load-harness.mjs --duration-ms 2500`。报告为 `local-loopback-simulation`，RSS 属于共享进程，销售使用回环合成读写。每个上传会话由隔离媒体 API 接受两个分片并完成合并，存储为本地适配器。转码另用合成音视频，ASR 和飞书只走离线账本。保留原始 JSON，包括失败轮次。

CVM 上由办公负责人提供获准的独立回环探针 URL，填入 `SALES_PROBE_URL`。探针只操作隔离测试数据，接受 GET 和带幂等键的 POST，返回 2xx 及含正整数 `rssBytes` 的 JSON。禁止指向实际销售业务写接口。事前确认时间窗、可用空间、网络余量、销售基线和随时停止权限。由运维在媒体 slice 内执行，按实际压力选并发，独立监测销售进程与 cgroup。示例只在明确授权同机压测后使用。

```sh
test -n "$SALES_PROBE_URL"
systemd-run --quiet --wait --pipe --collect --uid=dsh-media --gid=dsh-media --slice=dsh-media.slice \
  --property=UMask=0077 --property=Nice=15 /usr/bin/node \
  /opt/dsh-media-workbench/scripts/cohost-load-harness.mjs --sales-probe-url "$SALES_PROBE_URL" \
  --scratch /var/cache/dsh-media/tmp --duration-ms 60000 --concurrency 4 --max-heavy 1
```

`cohost-target` 仅表示切换销售探针。媒体部分仍使用隔离 SQLite、离线分片适配、真实 FFmpeg 720p 和模拟外部账本。另行实测真实网关、COS 上传、回放、测速和授权链。比较同等并发下的 p50、p95、p99、错误率和峰值 RSS，增幅按混合值除以基线再减一计算。**p95 增幅超过 10%、p99 超过 20%、任一错误、重复扣费或标杆误写均中止**。缺样本、护栏失败、销售告警、空间不足、OOM、越权、凭据泄漏或未知外写立即止损。

| 阶段 | 进入条件与开放范围 | 放行证据与中止条件 |
| --- | --- | --- |
| 0 暗部署 | 已核版本、备份卷、回退包、隔离权限和预检。办公入口与外部开关全关 | 严格就绪、回环绑定、Caddy 和恢复冻结通过，完成同机压测与关停演练。任一失败留在暗部署 |
| 1 隔离单账号 | 授权一名在职员工、独立测试项目和账号。先在网关限制范围，再由办公负责人开启隔离入口 | 登录、撤权、再入职、来源与 CSRF、跨账号负例和审计闭环。任何越界或灰度外可见立即关闭 |
| 2 团队只读和上传 | 按岗位、项目、账号建小组。先只读，再仅对获准剪辑开放上传。只按需开启存储并声明 storage | 1 GB 弱网续传、双指纹、手机 Range、带宽及权限均通过。合并不明、播放异常、积压或销售退化即退回上一阶段 |
| 3 全功能 | 清单全部签收，按能力独立批准，确认生产处理器、账单只读回查、预算、人工复核、ACL 和停用链路可用 | 先小批再扩大。逐笔对账、复核外部回执、队列和保护记录。任何未知费用、未知写入或阈值突破立即冻结 |

存储开启前检查标准桶域名 `bucket.cos.region.myqcloud.com`、同地域内网路由与计量、私有桶及对象权限、CORS 最小来源与方法、版本化、分片完成和 PUT 防覆盖。仅获授权时执行 `media_preflight worker --live-cos`。匿名 HEAD 返回 403 只说明匿名访问遭拒，仍须核对实际对象、版本及企业权限。禁止使用 cos-internal 域名。

飞书 05 每片唯一 canonical，05 和 06 均在企业 ACL 通过后使用完整内部投影。逐次核验目标、节点、修订、托管区块及人工内容。实写需要验收官明确授权的隔离目录。当前 CLI 不会仅凭开关自动装配付费与写档依赖。缺可信账单接口、处理器、密钥或审批时保持对应功能关闭，禁止进入阶段 3。各阶段保存版本、时间、授权范围、监控摘要和批准人，脱敏后再共享。

<a id="stop"></a>
## 4. 紧急止损与一键回滚

**目标为 30 秒内切断媒体入口并停止媒体消费，销售 0 中断。此目标需现场计时验证。** 上线前由办公负责人预置 root 管理且媒体账户不可写的 `/usr/local/sbin/office-media-disable`。它必须持久化 `OFFICE_MEDIA_ENABLED=false`，按现场批准方式无损重载或切流到关闭媒体的网关，核实入口和深链拒绝后才能返回成功。办公初始化读取开关，单改 env、daemon-reload 或发送未经验证的信号都不能证明生效。无无损切换能力时不放量。

获授权值班人从故障确认开始计时，保持独立销售连续探针运行，执行一次。

```sh
sudo /bin/sh /opt/dsh-media-workbench/deploy/linux/rollback.sh --disable-media
```

- 前 10 秒由现场适配器关入口。失败仍继续停止媒体。随后并行停止媒体 Worker、API、备份 timer，核对 inactive，检查回环端口关闭。正在写入独立备份的作业由值班人观察到结束，失败快照不得发布。脚本返回非零立即升级，不能宣称回滚成功。
- 适配器缺失或超时时，由办公值班人通过已批准的网关路由封禁 /media 及子路径并核对实际开关。必要时单独执行 `systemctl stop dsh-media-worker.service dsh-media-api.service dsh-media-backup.timer`。禁止重启销售服务、变更销售数据库、重启主机或清空队列。
- 验证销售连续读写无错误、入口关闭、媒体无新租约和外发。记录实际耗时、在途请求、未决外部操作和成本预占。已发出请求不能按失败处理。长时间停用须避免重启后自动恢复消费，持久化两角色 hold，保持网关关闭。
- 代码回退先隔离保全日志与现库。确认旧包兼容 Schema 4 后恢复已批准的只读包及匹配配置、单元，再走阶段 0。禁止直接回放旧库、改写迁移或丢弃新回执。数据回退须独立授权并按下节恢复。

## 5. 在线备份、恢复及人工对账

保护窗为 UTC+8 每日 [21:40,22:40) 和 [03:10,04:30)，后者覆盖销售 03:30 加最多 10 分钟抖动。重任务按预计时长避窗，轻查询继续。定时器 04:45 加最多 10 分钟随机延迟，Persistent 补触发也检查当前窗口。估计无法在下一保护窗前完成时不手工启动。以下首次演练在非保护窗，确认没有其他备份运行后执行。

```sh
media_preflight backup
systemctl start dsh-media-backup.service
systemctl show dsh-media-backup.service -p Result -p ExecMainStatus
systemctl enable --now dsh-media-backup.timer
systemctl list-timers dsh-media-backup.timer
```

检查新 UTC 时间戳目录和摘要，记录异地受控副本及独立可信摘要。备份盘、工作目录与源库不可重叠。默认 14 天，仅清理同源且校验通过的过期快照。失败或中断保留 .partial 供排查。保护窗错过时在窗外人工补做。仅获紧急维护批准时，使用相同账户、slice、挂载、权限与纯 backup.env 上下文运行 `/bin/sh /opt/dsh-media-workbench/deploy/linux/backup/dsh-media-backup.sh --force-window`，记录原因。该选项不绕过挂载、完整性或权限要求。

快照保留业务库及其中的受控密文，只复制非账务且审计摘要一致的已结算 .result。COS 清单只含元数据，不含对象实体。另行保全 COS 历史版本及脱机解密密钥，禁止把 env、私钥或提取码混入快照。SHA256SUMS 校验文件一致性，来源真实性须与独立保管的摘要比对。

**隔离恢复**。先确认来源可信。由媒体账户在隔离环境执行下列步骤，`STAMP` 填入已核对的单个 UTC 时间戳目录名。禁止覆盖任何生产目录或复用失败的目标。

```sh
set -eu
umask 077
test -n "$STAMP"
snapshot="/backup/dsh-media/$STAMP"
target=$(mktemp -d /srv/dsh-media-drills/restore-XXXXXXXX)
(cd "$snapshot" && sha256sum --check --strict SHA256SUMS)
/usr/bin/node /opt/dsh-media-workbench/scripts/restore-drill.mjs --snapshot "$snapshot" --target "$target"
test -f "$target/recovery-hold.json"
```

工具先逐文件拒绝漏项、增项和篡改，再复制并复验。核对 integrity_check、foreign_key_check、Schema 4、全表行数、视频卡和剪辑、终审双指纹、COS 清单、AI 结果及标杆保护记录。确认回环 API 503、recoveryHold=true、Worker consumers=0、外部能力全关。清单只在隔离目录内查阅。缺结果、摘要差异、保护记录异常、incomplete 或证明失败都要继续冻结，换用可信快照另建目录。不得修改摘要来消除差异。

**逐项对账**。以租户、片号、原操作或任务编号登记处理人、回读时间、证据摘要、处置与复核人。只允许已授权人员通过可信只读接口查单。比较快照时间至停机间的全部外部流水，包含快照后新提交、租约过期和队列未结项，不能只看标记中的条数。

| 状态 | 操作和解除依据 |
| --- | --- |
| CREATE_UNKNOWN、CREATE_DISPATCHED、MANUAL_REVIEW | 冻结建页。按原操作、授权目录、节点及文档身份查回执，校对 ACL、版式、修订、锚点和审计。禁止按标题认领或重建。无法唯一确认继续冻结 |
| partial、CONTENT_SYNCING | 回读已有绑定及逐块指纹，保留人工评论、老板区和已完成待办语义。只对确认缺失且已批准的托管块制定修复清单，复验后再推进完整水位 |
| SUBMIT_UNKNOWN、SUBMIT_INTENT_RECORDED、SUBMITTED、QUERYING | 锁住预占。按原 provider_job_id 查单，禁重发付费请求。核对模型、批准范围、用量、费用、输出证据及时间窗 |
| RECONCILIATION_REQUIRED | 财务与业务共同核对唯一预占、结算、释放和项目余额。确认收费才按原单幂等入账，有明确未扣费证据才释放。缺正文或原单冲突不得补造、重扣或自动退款 |

另查每个 COS 对象版本、大小、摘要、衍生关系和存续状态，核对审片双资产。复核全部标杆及人工档案零写入。通过获批业务流程补证并保存审计，禁止直接 SQL 改成功。重验任职周期、岗位和项目授权，撤销失效会话，隔离过期租约，逐条决定积压任务是否仍获准执行。

**显式解除**。仅演练时始终保留 hold，不接流量。实际恢复另行批准，先停媒体并保持网关关闭，保全旧库、WAL、工作结果和配置。将核验通过的副本与冻结标记放入专有状态目录下全新的 0700 子目录，结果放入专有缓存目录下全新的 0700 工作子目录，逐文件复核。严禁直接让生产服务使用演练目录。API 和 Worker 同步切换 MEDIA_DB_PATH、MEDIA_STATE_DIR 和 MEDIA_WORK_ROOT，核对独立密钥版本并同步更新备份源库和工作目录。保持两角色环境冻结，确认严格探针仍为 503、Worker 仍为零消费。

业务、财务和运维确认无未决项并签字，单独归档标记和证据，才可由值班人移出状态和工作目录内的冻结标记并将两角色 `MEDIA_RECOVERY_HOLD=false`。重跑分角色预检，重新启动、复测撤权与队列，确认严格就绪 200 后从阶段 0 逐档恢复。任何一步异常立即重新冻结。

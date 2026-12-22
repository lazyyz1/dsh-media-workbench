# 鑫世界新媒体工作台 v2

[分岗工作台](docs/role-workbench.md) 覆盖导稿、审核、拍摄交接、剪辑、审片、发布与投流复盘。办公网关提供身份，独立 SQLite 保存事实。Cordis 只声明入口。默认无库时不消费任务。云服务和付费调用须另行配置与授权。

Node.js 24。完整离线验收还需要本机 Chromium、FFmpeg、FFprobe。生产存储使用锁文件指定的可选 SDK。

```sh
npm ci --prefix frontend
npm run build:frontend
npm run check
npm test
npm run start:api
# 在另一个终端按需启动
npm run start:worker
```

API 默认监听 127.0.0.1 的 3460 端口。配置 MEDIA_DB_PATH 后先按架构文档完成备份和恢复演练，单独执行 npm run migrate。API 不做迁移。Worker 可用 Ctrl+C 停止。

- [40 条工程红线](AGENTS.md)
- [架构与配置](docs/architecture-v2.md)
- [单片档案与外发约束](docs/dossier-v2-contract.md)
- [36 项测试去向及基线](docs/migration-inventory.md)

当前 `/media` 从 `frontend-2026-12-18` 的原组件和样式构建。运行与验收细节见[原版工作台接入说明](docs/restored-workbench.md)。

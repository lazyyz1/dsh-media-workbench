# 鑫世界新媒体工作台 v2

方案 D 下，Batch 1A 提供独立 SQLite、签名换票与撤权，Batch 1C 提供独立飞书写档器和受控验收脚本。Batch 1B 由办公网关另行接入。默认仍为无库骨架，Worker 不自动消费，Cordis 只声明入口。

Node.js 24，仓库根目录直接执行，无需安装依赖。

```sh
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

旧前端归档在附注标签 `frontend-2026-12-18`。本机被忽略的构建物不参与运行。

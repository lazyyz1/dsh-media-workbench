# 鑫世界新媒体工作台 v2

Batch 0 提供 Cordis 导航声明、独立回环 API、空载 Worker 和可离线复算的领域契约。初始状态没有业务会话、数据库、外部服务调用或可操作的生产页面。

Node.js 24，仓库根目录直接执行，无需安装依赖。

```sh
npm run check
npm test
npm run start:api
# 在另一个终端按需启动
npm run start:worker
```

API 默认监听 127.0.0.1 的 3460 端口。GET /healthz 和 /readyz 返回骨架进程状态。业务和内部接口均拒绝未验证请求。Worker 可用 Ctrl+C 停止。

- [40 条工程红线](AGENTS.md)
- [架构与配置](docs/architecture-v2.md)
- [单片档案与外发约束](docs/dossier-v2-contract.md)
- [36 项测试去向及基线](docs/migration-inventory.md)

旧前端归档在附注标签 `frontend-2026-12-18`。本机被忽略的构建物不参与运行。

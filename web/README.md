# Web 入口

办公网关验证会话后提供同源 /media、/media/studio、/media/ads 和 /media/rules。原生模块无需构建。入口和所有资源均受会话及白名单约束。浏览器只保留当前界面状态，操作后从服务端重读。生产默认关闭，离线验收和配置边界见 ../docs/architecture-v2.md。

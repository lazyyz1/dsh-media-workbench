export const manifest = Object.freeze({
  id: 'media',
  name: '新媒体工作台',
  description: '稿件、拍剪交接、发布与单片复盘',
  entry: '/media',
  runtime: 'external-web',
  accessRoles: Object.freeze(['member', 'access_admin', 'board_reader']),
  domainRoles: Object.freeze(['boss', 'ops', 'shooter', 'editor', 'media_buyer', 'admin', 'acting_reviewer']),
  offboard: Object.freeze(['revoke-session']),
  steps: Object.freeze([]),
  access: Object.freeze({}),
})

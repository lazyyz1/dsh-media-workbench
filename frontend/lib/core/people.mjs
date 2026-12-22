export function formatPerson(id,labels) {
  if (!id) return '未指定'
  if (labels && Object.hasOwn(labels,id)) return labels[id]
  return id.length>12 ? id.slice(0,5)+'…'+id.slice(-4) : id
}
export const roleNames={ops:'运营',editor:'剪辑',shooter:'拍摄',boss:'负责人',admin:'管理员',acting_reviewer:'审片',media_buyer:'投手'}

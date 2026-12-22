import { display, money, policyOf, projectDossier } from './projection.mjs'

const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const colors = ['#17418b','#1562ab','#067a8b','#04745f','#94601c']
export function renderDossierFunnelSvg(dossier, options = {}) {
  const { videoId, mode, m, financial, checks, funnel, story, verdict } = projectDossier(dossier, policyOf(options))
  const svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="920" viewBox="0 0 1600 920">',
    '<rect width="1600" height="920" fill="#eef3f9"/>',
    '<g font-family="Microsoft YaHei, Noto Sans CJK SC, SimHei, sans-serif">']
  const box = (x,y,w,h,fill,r = 18) => svg.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`)
  const label = (x,y,text,size = 28,fill = '#122c4c',weight = 500,anchor = 'start') =>
    svg.push(`<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}">${escape(text)}</text>`)
  box(34,32,1532,156,'#102946',26)
  label(76,89,'单片复盘   /   ' + videoId,30,'#92e7d4',700)
  label(76,147,verdict === '待核' ? '结论待核实' : [...verdict].slice(0,32).join(''),36,'white',700)
  label(1518,98,mode === 'paid' ? '投放观测' : '自然流观测',30,'white',600,'end')
  label(1518,145,'数据与视听节奏',22,'#b7cde2',400,'end')
  box(34,212,728,676,'white')
  label(74,275,'01    ' + (financial&&dossier.materialReview?'本片表现':mode === 'paid' ? '投放漏斗' : '自然流漏斗'),34,'#122c4c',700)
  label(720,273,financial&&dossier.materialReview?'海豚素材口径':'按阶段排列',22,'#526580',400,'end')
  const material=financial&&dossier.materialReview
  const stages=material?[['素材浏览',material.views],['点击人数',m.clickPeople],['添加次数',m.addCount],['转发次数',m.shares]]:funnel
  stages.forEach(([key,n,suffix],i) => {
    const x = 76 + i*36, y = 314 + i*105
    svg.push(`<path d="M${x} ${y} H${796-x} l-30 88 H${x+30} Z" fill="${colors[i]}"/>`)
    label(x+55,y+55,key,27,'white')
    const value = display(n,suffix)
    label(741-x,y+56,value,value.length > 10 ? 24 : 37,'white',700,'end')
  })
  box(69,757,656,96,'#eff5fc')
  const footer = financial ? [['消耗',money(m.spendFen)],material&&!m.addPeople?['每位点击',money(material.clickCostFen)]:['添加成本',money(m.costPerAddedFen)],['空耗率',display(m.idleSpendPct,'%')]]
    : [['数据口径',mode === 'paid' ? '付费播放' : '自然播放'],['缺失值','待核'],['真实零','保留']]
  footer.forEach(([name,value],i) => {
    label(174+i*220,791,name,21,'#51677e',500,'middle')
    label(174+i*220,833,value,value.length > 12 ? 16 : 27,'#17418b',700,'middle')
  })
  box(786,212,780,408,'white')
  label(826,275,'02    画面与声音实测值',34,'#122c4c',700)
  checks.forEach(([key,value],i) => {
    const x = 826 + i%3 * 238, y = 310 + Math.floor(i/3)*144
    box(x,y,222,128,'#f2f6fb',14)
    label(x+18,y+42,key,23,'#526580')
    label(x+18,y+93,value,value.length > 11 ? 20 : 29,colors[i%4],700)
  })
  box(786,642,780,246,'white')
  label(826,706,'03    五幕节奏',34,'#122c4c',700)
  story.forEach(([name,time],i) => {
    const x = 826 + i*142
    box(x,741,134,12,colors[i],6)
    label(x+67,798,name,26,colors[i],700,'middle')
    label(x+67,839,time,23,'#526580',500,'middle')
  })
  return svg.join('') + '</g></svg>'
}

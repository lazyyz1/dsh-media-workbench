import { sha256 } from '../../shared/contracts/office-identity-v1.mjs'

export const digest = value => sha256(JSON.stringify(value, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key,item[key]])) : item))
const textTypes = { text: 2, heading1: 3, heading2: 4, heading3: 5, bullet: 12, quote: 15, todo: 17 }
export const textField = block => Object.keys(textTypes).find(key => textTypes[key] === block.block_type)
export const textContent = block => block[textField(block)]?.elements.map(e => e.text_run?.content ?? '').join('')

export class BlockBuilder {
  roots = []
  nodes = []
  images = []
  groups = new Map()

  anchor(id) {
    this.id = id
    if (!this.groups.has(id)) this.groups.set(id, [])
    return this
  }
  add(type, field, value, children) {
    const group = this.groups.get(this.id)
    const id = this.id.replaceAll('.','_') + '_' + group.length
    const node = { block_id: id, block_type: type, [field]: value }
    if (children) node.children = children
    group.push(node)
    this.nodes.push(node)
    return id
  }
  root(...ids) { this.roots.push(...ids) }
  text(content, field = 'text', style = {}) {
    if (!Object.hasOwn(textTypes, field)) throw new Error('Unsupported text block')
    const runs = Array.isArray(content) ? content : [{ content }]
    const elements = runs.flatMap(run => {
      if (typeof run.content !== 'string') throw new Error('Invalid rich text')
      const chunks = ['']
      for (const { segment } of new Intl.Segmenter('zh',{ granularity:'grapheme' }).segment(run.content)) {
        if (segment.length > 1200) throw new Error('Text cluster too long')
        if (chunks.at(-1).length + segment.length > 1200) chunks.push('')
        chunks[chunks.length-1] += segment
      }
      return chunks.map(value => ({ text_run:{ content:value,text_element_style:{ ...style,...run.style } } }))
    })
    return this.add(textTypes[field], field, {
      elements,
      style: field === 'todo' ? { done: false } : {},
    })
  }
  divider() { return this.add(22, 'divider', {}) }
  image(slot, hash, width, height) {
    const id = this.add(27,'image',{})
    this.images.push({ id, slot, hash, width, height })
    return id
  }
  callout(children,{ background_color=5,border_color=background_color,emoji_id='pushpin' }={}) {
    return this.add(19,'callout',{ background_color,border_color,emoji_id },children)
  }
  column(...children) { return this.add(25,'grid_column',{ width_ratio: 25 },children) }
  grid(columns) { return this.add(24,'grid',{ column_size: columns.length },columns) }
  table(rows, widths, { headerRow=true }={}) {
    if (widths.reduce((a,b) => a+b,0) !== 800 || !rows.length || rows.some(row => row.length !== widths.length))
      throw new Error('Invalid table dimensions')
    const cells = rows.flatMap((row, i) => row.map(value => this.add(32,'table_cell',{},
      [this.text(value,'text',headerRow && i === 0 ? { bold: true } : {})])))
    return this.add(31,'table',{ property: { column_size: widths.length, row_size: rows.length,
      header_row: headerRow, column_width: widths } },cells)
  }
  build(allowed) {
    const anchors = allowed.map(({ id, immutable }) => {
      const blocks = this.groups.get(id)
      if (!blocks?.length) throw new Error('Missing anchor')
      const images = this.images.filter(image => blocks.some(b => b.block_id === image.id))
      return { anchorId: id, protected: immutable, blocks, images, contentHash: digest([blocks, images]) }
    })
    if (anchors.length !== this.groups.size) throw new Error('Unexpected anchor')
    return { childrenId: this.roots, descendants: this.nodes, images: this.images, anchors,
      hash: digest(anchors.map(a => a.contentHash)) }
  }
}

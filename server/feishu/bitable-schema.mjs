import { digest } from './block-builder.mjs'
import { ensure } from './document-state.mjs'
import { validId } from './kb-targets.mjs'
import { cleanText } from './projection.mjs'

// The approved profile is server configuration. Never learn a new schema from the data being checked.
export async function validateFields(client,target,schema) {
  const remote = await client.listFields(target)
  const normalize = fields => {
    ensure(Array.isArray(fields),'Invalid schema')
    return target.fields.map(name => {
      const matches = fields.filter(f => f?.field_name === name)
      ensure(matches.length === 1,'Missing or ambiguous schema field')
      const { type,property,is_computed } = matches[0]
      ensure([1,2,3,4,5,15].includes(type) && !is_computed,'Unsupported schema type')
      const options = [3,4].includes(type) ? property?.options?.map(x => x.name).sort() : []
      ensure(Array.isArray(options) && (![3,4].includes(type) || options.length > 0) &&
        options.every(x => typeof x === 'string' && x.trim()) && new Set(options).size === options.length,'Invalid schema options')
      return { name,type,options }
    })
  }
  const fields = normalize(remote)
  const schemaHash = digest(fields)
  ensure(schemaHash === digest(normalize(schema)),'Bitable schema drift')
  return { fields,schemaHash }
}

export function validateValue({ type,options },value) {
  if (value == null) return
  if (type === 1) ensure(typeof value === 'string','Invalid text')
  if (type === 2) ensure(Number.isFinite(value) && value >= 0,'Invalid number')
  if (type === 3) ensure(options.includes(value),'Invalid option')
  if (type === 4) ensure(Array.isArray(value) && value.every(v => options.includes(v)),'Invalid options')
  if (type === 5) ensure(Number.isSafeInteger(value),'Invalid date')
  if (type === 15) ensure(typeof value?.link === 'string','Invalid URL')
}

export async function authorizeTable(assertAuthorized,context) {
  ensure(validId(context.tenantId) && typeof assertAuthorized === 'function' &&
    await assertAuthorized(context) === true,'Table access denied')
}

export function textValue(value) {
  if (value == null) return null
  const text = cleanText(value,true)
  ensure(text,'Sensitive or invalid text')
  return text
}

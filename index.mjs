import { manifest } from './plugin/navigation/manifest.mjs'

export const name = 'media-workbench-entry'
export const pluginMeta = manifest

// Registration data only. The host owns navigation and session provisioning.
export function apply(ctx, config) {
  return pluginMeta
}

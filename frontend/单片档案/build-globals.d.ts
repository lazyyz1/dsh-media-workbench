// build.mjs embeds the dataset and reader in the HTML before booting the app.
declare const DATA: {
  lib: Record<string, any>[]
  stats: Record<string, any>
  earlier: Record<string, number>
  dzImages: Record<string, string>
  dossierFrames: Record<string, string>
}
declare const reader: typeof import('../拍剪联调/ads-ops/insights/reader')

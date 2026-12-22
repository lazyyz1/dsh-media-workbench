// Raw assets never enter browser persistence. Only explicitly selected
// files exist here while a submission or a review is in progress.
const files=new Map<string,File>()
export async function mediaFile(key:string,file?:File|null){
  if(file===null) files.delete(key)
  else if(file)files.set(key,file)
  return files.get(key)
}
export const deleteMedia=(key:string)=>files.delete(key)
export const clearMedia=()=>files.clear()
export const previewSource=(path:string)=>/^\/media\/api\/v1\/playback\/[\w-]+$/.test(path)?path:''
export const frameThumb=(s?:string)=>/^data:image\/(?:jpeg|png|webp);base64,/i.test(s||'')?s:undefined
export const cover=(s?:string)=>frameThumb(s)

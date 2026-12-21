import { sha256 } from '../contracts/office-identity-v1.mjs'
import { parseTranscriptText } from './transcript-text.mjs'

export function parseTranscript(format,input) {
  const data = parseTranscriptText(format,input)
  return { ...data,contentSha256:sha256(data.contentText) }
}

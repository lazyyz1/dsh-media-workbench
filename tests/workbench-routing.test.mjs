import test from 'node:test'
import assert from 'node:assert/strict'
import { pointer,matchVideo } from '../web/core/route.mjs'
test('only one literal video fragment, never fall through to the first item',()=>{
  const rows=[{videoId:'TEST-A'},{videoId:'TEST_2'}]
  assert.equal(matchVideo(rows,pointer('')),'TEST-A')
  assert.equal(matchVideo(rows,pointer('#video=TEST_2')),'TEST_2')
  for (const hash of ['#video=','#video=A&video=B','#video=A&role=boss','#video=%ZZ','#video=../X','#video=abs',
    '#video=_A','#video='+ 'A'.repeat(81),'#video=TEST-A#video=B','#video=MISSING','#role=A','#video=A&'])
    assert.equal(matchVideo(rows,pointer(hash)),null,hash)
})

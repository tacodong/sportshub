import test from 'node:test'
import assert from 'node:assert/strict'
import { channelResponse, channelRow } from './channels.mjs'

function fixture() {
  const calls = []
  const card = (event, origin) => ({
    id: 'sh_' + event.sourceIds[0].id, name:event.name, type:'tv',
    poster:origin + '/poster', behaviorHints:{defaultVideoId:'sh_' + event.sourceIds[0].id}
  })
  const streams = async (sources, env) => {
    calls.push([sources,env])
    return [{url:'https://example.org/live',name:'TSN 1'}]
  }
  const env = {qualityCache:()=>{}}
  const request = path => channelResponse(path,'https://example.org/private',env,card,streams)
  return {calls,request,env}
}

test('always-on channel cards and details work without fixtures or live discovery', async () => {
  const {request,calls} = fixture()
  const {metas} = await request('/catalog/tv/'+channelRow.id+'.json')
  assert.deepEqual(metas.map(m=>m.name),['TSN 1','ESPN','Sky Sports News'])
  assert.equal(new Set(metas.map(m=>m.id)).size,3)
  for(const m of metas) {
    assert.equal(m.behaviorHints.defaultVideoId,m.id)
    assert.equal((await request('/meta/tv/'+m.id+'.json')).meta.name,m.name)
    assert.ok(m.poster.startsWith('https://example.org/private/'))
  }
  assert.equal(calls.length,0)
  assert.deepEqual((await request('/catalog/tv/'+channelRow.id+'/skip=3.json')).metas,[])
})

test('only the selected fixed channel uses the normal quality-aware stream resolver', async () => {
  const {request,calls,env} = fixture()
  const {metas} = await request('/catalog/tv/'+channelRow.id+'.json')
  const result=await request('/stream/tv/'+metas[0].id+'.json')
  assert.equal(result.streams.length,1)
  assert.deepEqual(calls,[[[{provider:'NUVIO',id:'nuvio_sport_dlv_ch_111_tsn-1',viaAio:true}],env]])
  for(const path of ['/catalog/tv/live_now.json','/stream/tv/sh_unrelated.json','/manifest.json']) {
    assert.equal(await request(path),undefined)
  }
  assert.equal(calls.length,1)
})

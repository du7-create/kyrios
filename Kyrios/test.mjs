import {DatabaseSync} from 'node:sqlite'
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
const file=n=>read(new URL(n,import.meta.url),'utf8')
const source=file('worker.mjs')+'\nexport {handle,tick,storeBatch,gate,unlock,view,check}'
const {handle,tick,storeBatch,gate,unlock,view,check}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const db=new DatabaseSync(':memory:')
db.exec(file('schema.sql')+file('migration.sql'))
const e={MODE:'teste',GUILD:'1',ADMIN_PASSWORD:crypto.randomUUID(),STOCK_KEY:crypto.randomUUID(),LOCAL_CHECK:'sim',DB:{
 prepare(q){const st=db.prepare(q);let a=[];return {bind(...v){a=v;return this},first:()=>st.get(...a),all:()=>({results:st.all(...a)}),run:()=>({meta:st.run(...a)})}},
 batch(st){db.exec('BEGIN');try{const res=st.map(x=>x.run());db.exec('COMMIT');return res}catch(err){db.exec('ROLLBACK');throw err}}
}}
const send=(data,id='42',permissions='8')=>handle(e,{guild_id:'1',member:{permissions,user:{id}},data},{})
assert.equal((await send({name:'admin'})).type,9)
const login=value=>send({custom_id:'login',components:[{components:[{value}]}]})
assert.match((await login('x')).data.content,/incorreta/)
assert.equal((await login(e.ADMIN_PASSWORD)).data.flags,64)
assert.equal((await send({custom_id:'bulk'})).type,9)
assert.match((await send({custom_id:'bulk'},'2')).data.content,/expirada/)
assert.match((await send({name:'admin'},'42','0')).data.content,/administradores/)
const sample=file('estoque-LV.txt')
const lines=Array.from({length:500},(_,n)=>sample.split('\n')[0].replaceAll('001',String(n+100))).join('\n')
assert.match(await storeBatch(e,'LV',lines),/500 unidade/)
assert.match(await storeBatch(e,'LV',lines+'\n'+sample),/até 500/)
assert.match(await storeBatch(e,'LV',sample.split('\n')[0]+'\n'+lines.split('\n')[0].replace('LV-100','novo')),/já cadastrado/)
assert.equal(db.prepare('SELECT COUNT(*) n FROM stock').get().n,500)
assert.ok(!db.prepare('SELECT body FROM stock LIMIT 1').get().body.includes('https'))
assert.match((await send({name:'admin'})).data.embeds[0].description,/500/)
assert.match(await storeBatch(e,'LV',sample),/2 unidade/)
db.exec("INSERT INTO orders(id,buyer,country,price,state,created,mode) VALUES('abc','42','LV',299,'waiting',unixepoch(),'teste'); UPDATE stock SET owner='abc' WHERE id=1")
const order=()=>db.prepare('SELECT * FROM orders').get()
const item=db.prepare('SELECT * FROM stock WHERE id=1').get()
assert.equal((await unlock(e,item)).length,3)
assert.equal((await check(item,order(),{...e,MODE:'real'})).progress,0)
const whole=async id=>(await send({custom_id:'whole:abc'},id)).data.content
assert.match(await whole('42'),/indisponível/)
e.LOCAL_CHECK='nao'
global.fetch=async()=>Response.json({status:'CONCLUIDA',txid:'abc',pix:[{txid:'abc',valor:'2.99',endToEndId:'E1'}]})
await tick(e,order(),{})
assert.equal(order().state,'checking')
assert.match(await whole('42'),/indisponível/)
e.CHECK_URL='https://issuer.invalid';e.CHECK_KEY='x'
global.fetch=async()=>Response.json({ok:true,progress:55})
await tick(e,order(),{})
assert.equal(order().progress,55)
assert.equal(order().state,'checking')
global.fetch=async()=>Response.json({ok:true,progress:100})
await tick(e,order(),{})
assert.equal(order().state,'done')
assert.match(await whole('42'),/Letônia \(LV\)/)
assert.match(await whole('7'),/indisponível/)
assert.match((await view(e,{},order())).embeds[0].description,/https:/)
await send({custom_id:'logout'})
assert.equal((await send({name:'admin'})).type,9)
console.log('OK • login, sessão, 500 unidades, rollback, criptografia, validação, entrega e cópia privada')
const example=file('estoque-blocos.txt')
assert.match(await storeBatch(e,'',example.replaceAll('\n','\r\n').replace('\r\n\r\n','\r\n  \r\n\r\n')),/2 unidade/)
assert.match(await storeBatch(e,'',example),/já cadastrado/)
assert.match(await storeBatch(e,'',example.replace('\n\n','\n')),/quatro linhas/)
assert.match(await storeBatch(e,'BR',example),/único país/)
assert.match(await storeBatch(e,'',example.replace('https','http')),/HTTPS/)
const many=Array.from({length:500},(_,i)=>example.split('\n\n')[0].replaceAll('/1/','/lote'+i+'/')).join('\n\n')
assert.match(await storeBatch(e,'',many),/500 unidade/)
assert.match(await storeBatch(e,'',many+'\n\n'+example),/500 blocos/)
console.log('OK • blocos 2, 500, limite, país, duplicata, CRLF, separadores e HTTPS')
await login(e.ADMIN_PASSWORD)
const modal=(await send({custom_id:'paste'})).data
assert.equal(modal.components[0].component.max_length,4000)
async function submit(data,content,status=200){
 let task,result
 global.fetch=async(url,opts)=>{
  if(url.startsWith('https://cdn.discordapp.com/')){
   assert.equal(opts.redirect,'manual')
   return new Response(content,{status})
  }
  result=JSON.parse(opts.body).content
  return Response.json({})
 }
 const res=await handle(e,{guild_id:'1',member:{user:{id:'42'},permissions:'8'},data,token:'test'},{waitUntil(p){task=p}})
 if(res.type===4){assert.equal(res.data.flags,64);return res.data.content}
 assert.equal(res.type,5);assert.equal(res.data.flags,64);await task
 return result
}
const manual=value=>({custom_id:'saveBlocks',components:[{component:{custom_id:'blocks',value}}]})
const txt={custom_id:'upload',components:[{component:{custom_id:'file',values:['4']}}],resolved:{attachments:{'4':{url:'https://cdn.discordapp.com/attachments/example.txt',filename:'Teste.TXT',size:300}}}}
const batch=example.replaceAll('example.org/','example.org/manual/')
assert.match(await submit(manual(batch)),/2 unidade/)
assert.match(await submit(txt,batch),/já cadastrado/)
assert.match(await submit(txt,example.replaceAll('example.org/','example.org/txt/')),/2 unidade/)
assert.match(await submit(txt,'',302),/HTTP 302/)
assert.match(await submit(txt,new Uint8Array([255])),/UTF-8/)
assert.match(await submit(manual('x'.repeat(4001))),/4.000/)
console.log('OK • colar, TXT, duplicidade entre modos, sem redirecionar, UTF-8, limite')
const available=()=>db.prepare('SELECT count(*) AS n FROM stock WHERE owner IS NULL').get().n
const clear=async (country)=> (await send(country?{custom_id:'clearCountry',values:[country]}:{custom_id:'clearAll'})).data.custom_id
const confirm=(id,value)=>({custom_id:id,components:[{components:[{value}]}]})
assert.match((await send({custom_id:'clearStock'},'99')).data.content,/expirada/)
const before=available()
const prev=await clear()
assert.match((await send(confirm(prev,'EXCLUIR'))).data.content,/Nada/)
assert.equal(available(),before)
await storeBatch(e,'BR','br-01|https://example.org/a|https://example.org/b|https://example.org/br')
assert.match((await send(confirm(prev,'EXCLUIR TODOS '+before))).data.content,/mudou/)
assert.match(await submit(confirm(await clear('BR'),'EXCLUIR BR 1')),/1 \(BR\)/)
assert.equal(available(),before)
db.exec("UPDATE stock SET owner='reserva' WHERE id=2")
const remain=available()
assert.match(await submit(confirm(await clear(),'EXCLUIR TODOS '+remain)),/excluídas/)
assert.equal(available(),0)
assert.equal(db.prepare('SELECT count(*) n FROM stock').get().n,2)
assert.equal(db.prepare('SELECT count(*) n FROM inventory_links').get().n,2)
assert.match(await whole('42'),/Letônia/)
assert.match(await storeBatch(e,'LV',example),/2 unidade/)
console.log('OK • cancelamento, estoque alterado, país, todos, reserva, entrega antiga e reimportação')
const sendText=(value,sep='',cc='')=>submit({custom_id:'saveText',components:[{component:{custom_id:'blocks',value}},{component:{custom_id:'separator',value:sep}},{component:{custom_id:'country',value:cc}}]})
const pub=await send({custom_id:'publish'})
assert.equal(pub.type,4)
assert.equal(pub.data.flags,undefined)
assert.equal(pub.data.components[0].components[0].custom_id,'buy')
assert.match((await send({custom_id:'publish'},'43')).data.content,/expirada/)
assert.match(await sendText('Produto de exemplo\nTexto da segunda linha\n\nOutro item'),/2 unidade/)
assert.match(await sendText('A1 B2','E'),/2 unidade/)
assert.match(await sendText('Primeiro código\nSegundo código','L','BR'),/2 unidade/)
assert.match(await submit(manual('teste de outro texto\n\noutro texto 2')),/2 unidade/)
assert.match(await submit(txt,'outra unidade\n\ne mais uma'),/2 unidade/)
assert.match(await sendText('B2'),/já cadastrado/)
const one=db.prepare("SELECT * FROM stock WHERE country='XX' ORDER BY id LIMIT 1").get()
assert.ok(!one.body.includes('Produto'))
assert.equal((await unlock(e,one)).join('\n'),'Produto de exemplo\nTexto da segunda linha')
assert.equal((await check({...one,owner:'t'},{id:'t',country:'XX'},{...e,CHECK_URL:null,LOCAL_CHECK:'sim'})).progress,0)
assert.equal((await view(e,{},order())).embeds.length,1)
console.log('OK • publicação pública, sessão, estoque por blocos, linhas, palavras, texto criptografado e bloqueio pré-validação')

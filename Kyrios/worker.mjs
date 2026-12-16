async function registerOnce(e){
 if(!(e.BOT||e.bot)||!e.APP||!e.GUILD)return
 const stamp=e.APP+'/'+e.GUILD
 if((await first(e,'SELECT json FROM settings WHERE id=2'))?.json===stamp)return
 for(const [name,description] of [['admin','Configurar a loja'],['pedidos','Consultar minhas compras']]){
 await discord(e,'/applications/'+e.APP+'/guilds/'+e.GUILD+'/commands',{name,description,...(name==='admin'?{default_member_permissions:'8'}:{})})
 }
 await sql(e,'INSERT OR REPLACE INTO settings VALUES(2,?)',stamp).run()
}
// Integração futura: consulte o emissor autorizado usando o ID do item.
// Cada chamada deve ser idempotente. Retorne progress de 0 a 99 enquanto
// aguarda, ok:true e progress:100 somente após aprovação, ou rejected:true.
// Não abra URLs cadastradas nem faça login em contas. Sem simular progresso.
async function check(item, order, env) {
 if(item.owner!==order.id||item.country!==order.country)return {rejected:true}
 const urls=await unlock(env,item)
 if(!env.CHECK_URL){
  // Apenas o exemplo fictício é aprovado automaticamente na homologação.
  if(env.MODE==='teste'&&env.LOCAL_CHECK==='sim'&&!isText(item)&&urls.every(u=>u.startsWith('https://example.org/')))return {ok:true,progress:100}
  return {progress:0}
 }
 if(!env.CHECK_KEY||!env.CHECK_URL.startsWith('https://'))return {progress:0}
 const r=await fetch(env.CHECK_URL,{method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+env.CHECK_KEY,'Content-Type':'application/json'},body:JSON.stringify({order:order.id,item:item.id,label:item.label,country:item.country}),signal:AbortSignal.timeout(5000)})
 if(!r.ok)throw Error('validação')
 return r.json()
}
const enc=new TextEncoder()
const base64=b=>btoa(String.fromCharCode(...new Uint8Array(b)))
const digest=async s=>base64(await crypto.subtle.digest('SHA-256',enc.encode(s)))
const devices=['📱💻 Celular e PC','📺 Televisão','🎯 Direto']
const titleOf=s=>s.country==='XX'?'📦 Geral':country(s.country)+' ('+s.country+')'
const isText=s=>s.body.startsWith('t1:')
const protectedItem=(s)=>isText(s)||s.body.startsWith('v1:')
async function keyFor(e,init=false){
 if(!e.STOCK_KEY||e.STOCK_KEY.length<32)throw Error('chave')
 const fp=await digest('kyrios-v1'+e.STOCK_KEY)
 if(init)await sql(e,'INSERT OR IGNORE INTO inventory_keys VALUES(1,?)',fp).run()
 if((await first(e,'SELECT fp FROM inventory_keys WHERE id=1'))?.fp!==fp)throw Error('chave')
 return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',enc.encode(e.STOCK_KEY)),'AES-GCM',false,['encrypt','decrypt'])
}
const params=(cc,label,iv)=>({name:'AES-GCM',iv,additionalData:enc.encode(cc+'|'+label)})
async function unlock(e,s){
 if(!protectedItem(s))throw Error('formato')
 const [,iv,body]=s.body.split(':')
 const bin=t=>Uint8Array.from(atob(t),c=>c.charCodeAt(0))
 const key=await keyFor(e)
 return new TextDecoder().decode(await crypto.subtle.decrypt(params(s.country,(isText(s)?'text:':'')+s.label,bin(iv)),key,bin(body))).split('\n')
}
function parseLines(text){
 const rows=[]
 for(const [index,line] of text.split(/\r?\n/).entries()){
  if(!line.trim())continue
  const [label,...links]=line.split('|').map(t=>t.trim())
  if(!/^[A-Za-z0-9_.-]{1,60}$/.test(label)||links.length!==3||links.some(u=>!/^https:\/\/[\w.-]+\.[a-zA-Z]{2,}(?:[/?#][^\s<>`|\\]*)?$/.test(u)||u.length>550))return {error:'Confira a linha '+(index+1)+'. Use ID|HTTPS celular|HTTPS TV|HTTPS direto. Máximo de 550 caracteres por link.'}
  if(rows.length===500)return {error:'Envie até 500 unidades por arquivo.'}
  rows.push([label,...links])
 }
 return rows.length?{rows}:{error:'O arquivo está vazio.'}
}
function blocks(text,cc){
 const parts=text.trim().split(/\n(?:[^\S\n]*\n)+/)
 if(parts.length>500)return {error:'Envie até 500 blocos por arquivo.'}
 const lines=[]
 for(const [j,part] of parts.entries()){
  const a=part.split('\n').map(t=>t.trim())
  const err=msg=>({error:'Bloco '+(j+1)+' • '+msg+' Nada foi importado.'})
  if(a.length!==4)return err('Use quatro linhas por produto e uma linha em branco entre produtos.')
  const code=a[0].match(/\(([a-z]{2})\)\s*$/i)?.[1]?.toUpperCase()
  if(!code||region(code)===code)return err('Confira a sigla entre parênteses, por exemplo (LV).')
  if(cc&&code!==cc)return err('Use um único país por arquivo. País esperado: '+cc+'.')
  cc=code
  const f=a[0].match(/[🇦-🇿]{2}/u)?.[0]
  if(f&&f!==flag(cc))return err('A bandeira e a sigla não coincidem.')
  const fields=[/^(?:📱\s*💻\s*)?celular\s*(?:e|\/)\s*pc$/i,/^(?:📺\s*)?(?:televis[aã]o|tv)$/i,/^(?:🎯\s*)?direto$/i]
  const links=[]
  for(let k=1;k<=3;k++){
   const p=a[k].indexOf(':')
   if(p<0||!fields[k-1].test(a[k].slice(0,p).replaceAll('\uFE0F','').trim()))return err('Confira a linha '+(k+1)+' ('+devices[k-1]+').')
   const url=a[k].slice(p+1).trim().replace(/^<([^<>]+)>$/,'$1')
   if(!/^https:\/\//.test(url)||url.includes('|'))return err('Confira o link HTTPS da linha '+(k+1)+'.')
   links.push(url)
  }
  lines.push([cc+'-'+crypto.randomUUID().slice(0,13),...links].join('|'))
 }
 const result=parseLines(lines.join('\n'))
 if(result.error)result.error=result.error.replace('a linha','o bloco')
 return {...result,cc}
}
function simpleStock(text,cc,mode){
 const parts=text.split(mode==='E'?/\s+/:mode==='L'?/\n/:/\n(?:[^\S\n]*\n)+/).map(t=>t.trim()).filter(Boolean)
 if(!parts.length||parts.length>500)return {error:'Use entre 1 e 500 produtos por envio.'}
 cc=cc||'XX'
 const rows=[]
 for(const [idx,t] of parts.entries()){
  if(t.length>1800||t.includes('\u0000'))return {error:'Produto '+(idx+1)+' inválido. Limite de 1.800 caracteres por produto.'}
  rows.push([cc+'-'+crypto.randomUUID().slice(0,13),t])
 }
 return {rows,cc,simple:true}
}
async function storeBatch(e,cc,text,mode=''){

 text=text.replace(/\r\n?/g,'\n').trim()
 if(!['','B','E','L'].includes(mode))return 'Separador inválido. Use B (linha em branco), L (linha) ou E (espaço).'
 const top=text.split('\n',1)[0]
 const legacy=top.split('|').length===4&&top.includes('https://')
 const structured=/\([a-z]{2}\)\s*$/i.test(top)||/^[🇦-🇿]/u.test(top)||/📱|📺|🎯/.test(text)
 const parsed=mode?simpleStock(text,cc,mode):legacy?parseLines(text):structured?blocks(text,cc):simpleStock(text,cc,'B')
 if(parsed.error)return parsed.error
 cc=parsed.cc||cc
 if(!/^[A-Z]{2}$/.test(cc)||region(cc)===cc)return 'Use uma sigla de país como LV ou BR.'
 const {rows}=parsed
 if(!e.STOCK_KEY||e.STOCK_KEY.length<32)return 'Configure STOCK_KEY na Cloudflare com pelo menos 32 caracteres.'
 const key=await keyFor(e,true)
 const data=await Promise.all(rows.map(async ([id,...urls])=>{
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const [blob,h]=await Promise.all([crypto.subtle.encrypt(params(cc,(parsed.simple?'text:':'')+id,iv),key,enc.encode(urls.join('\n'))),digest(parsed.simple?'txt:'+urls[0]:urls[2])])
  return [id,(parsed.simple?'t1:':'v1:')+base64(iv)+':'+base64(blob),h]
 }))
 if(new Set(data.map(x=>x[0].toLowerCase())).size!==data.length||new Set(data.map(x=>x[2])).size!==data.length)return 'Texto, ID ou link direto repetido no arquivo. Nenhuma unidade adicionada.'
 const packed=JSON.stringify(data)
 if(enc.encode(packed).length>1900000)return 'Divida o arquivo em dois lotes menores.'
 const room="((SELECT count(distinct country) FROM stock WHERE owner IS NULL)<25 OR EXISTS(SELECT 1 FROM stock WHERE country=? AND owner IS NULL))"
 try{
  const [r]=await e.DB.batch([
   sql(e,"INSERT INTO stock(country,label,body) SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?) WHERE "+room,cc,packed,cc),
   sql(e,"INSERT INTO inventory_links(hash,unit) SELECT json_extract(value,'$[2]'),json_extract(value,'$[0]') FROM json_each(?) WHERE "+room,packed,cc)])
  return r.meta.changes?country(cc)+' • '+r.meta.changes+' unidade(s) cadastrada(s).':'Limite de 25 países disponíveis.'
 }catch(err){
  if(/unique|constraint/i.test(String(err)))return 'Texto, ID ou link direto já cadastrado. Nenhuma unidade adicionada.'
  throw err
 }
}
async function deliver(e,s,c,o,copy=false){
 const links=await unlock(e,s)
 const head=titleOf(s)
 const rawText=links.join('\n')
 if(copy&&isText(s))return plain(rawText.includes('```')?rawText:'```\n'+rawText+'\n```')
 if(copy)return plain('```\n'+[head,s.label,...links.map((u,j)=>devices[j]+': '+u)].join('\n')+'\n```')
 const buttons=[row(btn('whole:'+o.id,'Copiar produto completo',1))]
 if(!o.stars)buttons.push(row(...[1,2,3,4,5].map(n=>btn('rate:'+o.id+':'+n,n+' ⭐'))))
 if(isText(s))return card(c,head,'**'+s.label+'** • '+money(o.price)+'\n\n'+rawText+'\n\n'+(o.stars?'Obrigado pela avaliação!':'Como foi sua compra?'),buttons)
 return card(c,head,'**'+s.label+'** • '+money(o.price)+'\n\n'+links.map((u,j)=>devices[j]+': <'+u+'>').join('\n\n')+'\n\n'+(o.stars?'Obrigado pela avaliação!':'Como foi sua compra?'),buttons)
}
async function gate(e,uid,action,d){
 if(!e.ADMIN_PASSWORD||e.ADMIN_PASSWORD.length<12)return say('Configure ADMIN_PASSWORD como segredo com pelo menos 12 caracteres na Cloudflare.')
 const now=Math.floor(Date.now()/1000)
 const auth=await first(e,'SELECT * FROM admin_sessions WHERE uid=?',uid)
 if(action==='logout'){
  await sql(e,'UPDATE admin_sessions SET expires=0 WHERE uid=?',uid).run()
  return say('Sessão encerrada.')
 }
 if(action==='login'){
  const a=await first(e,'INSERT INTO admin_sessions(uid,failures,start) VALUES(?,1,?) ON CONFLICT(uid) DO UPDATE SET failures=CASE WHEN start<=?-600 THEN 1 ELSE failures+1 END,start=CASE WHEN start<=?-600 THEN ? ELSE start END RETURNING failures',uid,now,now,now,now)
  if(a.failures>5)return say('Limite de tentativas. Aguarde 10 minutos.')
  const input=d.components[0].components[0].value
  const hashes=await Promise.all([input,e.ADMIN_PASSWORD].map(digest))
  let diff=0
  for(let k=0;k<44;k++)diff|=hashes[0].charCodeAt(k)^hashes[1].charCodeAt(k)
  if(diff)return say('Senha incorreta. Abra /admin novamente.')
  await sql(e,'UPDATE admin_sessions SET expires=?, failures=0,start=? WHERE uid=?',now+600,now,uid).run()
  return
 }
 if(auth?.expires>now)return
 if(action!=='admin')return say('Sessão expirada. Abra /admin novamente.')
 return {type:9,data:{custom_id:'login',title:'Acesso à loja',components:[row({type:4,custom_id:'password',label:'Senha exclusiva do painel (campo visível)',style:1,min_length:12,max_length:128,required:true})]}}
}
const defaults={name:'Netflix',price:'2,99',intro:'Escolha sua região e receba seu link em uma mensagem privada.',notice:'Confira o país antes de pagar. A entrega ocorre após confirmação e verificação.',heading:'Escolha o país da conta',color:'E50914',footer:'Loja digital  •  Pix',buy:'Comprar agora',pay:'Gerar Pix',image:'',icon:'',reviews:'',style:'4'}
const forms={
 product:['Produto',['name','Nome',60],['price','Preço em reais',9],['intro','Apresentação',1000],['notice','Aviso ao comprador',650],['heading','Título dos países',100]],
 design:['Aparência',['color','Cor HEX sem #',6],['image','URL HTTPS do banner',450],['icon','URL HTTPS da miniatura',450],['footer','Rodapé',100],['style','Botão 1 azul, 2 cinza, 3 verde, 4 vermelho',1]],
 options:['Botões e avaliações',['buy','Botão da vitrine',60],['pay','Botão do Pix',60],['reviews','ID do canal de avaliações',20]],
 add:['Cadastrar unidade',['country','País (LV, BR, PT...)',2],['label','ID único do voucher',60],['pc','Celular e PC • HTTPS',550],['tv','Televisão • HTTPS',550],['direct','Direto • HTTPS',550]],
 remove:['Retirar unidade disponível',['item','Número da unidade',12]]
}
const row=(...components)=>({type:1,components})
const btn=(custom_id,label,style=2)=>({type:2,custom_id,label,style:+style})
const plain=content=>({content,allowed_mentions:{parse:[]}})
const reply=data=>({type:4,data:{flags:64,...plain(''),...data}})
const say=s=>reply(plain(s))
const money=n=>'R$ '+(n/100).toFixed(2).replace('.',',')
const cents=s=>Math.round(Number(s.replace(',','.'))*100)
const region=s=>s==='XX'?'Geral':new Intl.DisplayNames('pt-BR',{type:'region'}).of(s)
const flag=s=>s==='XX'?'📦':[...s].map(c=>String.fromCodePoint(c.charCodeAt(0)+127397)).join('')
const country=s=>flag(s)+' '+region(s)
const card=(c,title,description,components=[],banner=false)=>({
 allowed_mentions:{parse:[]},components,embeds:[{title,description,color:parseInt(c.color,16),footer:{text:c.footer},...(banner&&c.image?{image:{url:c.image}}:{}),...(c.icon?{thumbnail:{url:c.icon}}:{})}]})
const sql=(e,q,...args)=>args.length?e.DB.prepare(q).bind(...args):e.DB.prepare(q)
const first=(e,q,...a)=>sql(e,q,...a).first()
const config=async e=>({...defaults,...JSON.parse((await first(e,'SELECT json FROM settings WHERE id=1'))?.json||'{}')})
async function discord(e,path,data,method='POST',png){
 const headers=new Headers()
 if(!path.startsWith('/webhooks/')) headers.set('Authorization','Bot '+(e.BOT||e.bot))
 let body
 if(png){
  body=new FormData()
  body.set('payload_json',JSON.stringify(data))
  body.set('files[0]',new Blob([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],{type:'image/png'}),'pix.png')
 }else{headers.set('Content-Type','application/json');body=JSON.stringify(data)}
 const r=await fetch('https://discord.com/api/v10'+path,{headers,method,body})
 if(!r.ok){
  const err=await r.json().catch(()=>({}))
  throw Object.assign(Error('Discord '+r.status),{status:r.status,code:Number(err?.code)||0})
 }
 return r.status===204?null:r.json()
}
async function edit(e,t,data,png){
 for(const delay of [0,300,850]){
  if(delay)await new Promise(resolve=>setTimeout(resolve,delay))
  try{return await discord(e,'/webhooks/'+e.APP+'/'+t+'/messages/@original',{content:'',embeds:[],components:[],attachments:[],...data},'PATCH',png)}
  catch(err){if(delay===850||![404,502,503].includes(err.status))throw err}
 }
}
function explain(err){
 if(err.status===403)return 'Discord negou acesso. Confira as permissões do bot neste canal.'
 if(err.status===429)return 'Discord limitou as requisições. Aguarde um pouco e tente novamente.'
 if(err.status)return 'Discord respondeu HTTP '+err.status+' (código '+err.code+'). Confira o resultado antes de repetir.'
 return 'Não consegui confirmar a ação. Consulte o painel antes de repetir.'
}
async function channel(e,id){
 const ch=await discord(e,'/channels/'+id,undefined,'GET')
 if(ch.guild_id!==e.GUILD)throw Error('canal')
}
async function bank(e,o,create=false){
 const r=await fetch(e.PIX_URL,{method:'POST',headers:{Authorization:'Bearer '+e.BRIDGE,'Content-Type':'application/json'},body:JSON.stringify({id:o.id,price:o.price,mode:o.mode,create})})
 if(!r.ok)throw Error('Efí')
 return r.json()
}
function paid(o,b){
 return b.status==='CONCLUIDA'&&b.txid===o.id&&b.pix?.length===1&&b.pix.some(p=>p.txid===o.id&&p.endToEndId&&p.valor===(o.price/100).toFixed(2)&&!p.devolucoes?.length)
}
async function checkout(e,i,c,cc,price){
 const id=crypto.randomUUID().replaceAll('-',''),buyer=i.member.user.id
 const o={id,price,mode:e.MODE}
 const msg=s=>edit(e,i.token,plain(s))
 if(e.MODE==='teste'&&!(BigInt(i.member.permissions)&8n))return msg('Teste restrito à administração.')
 if(!e.STOCK_KEY||(!e.CHECK_URL&&e.LOCAL_CHECK!=='sim'))return msg('Loja em configuração. Nenhum Pix gerado.')
 const result=await e.DB.batch([
 sql(e,"INSERT OR IGNORE INTO orders(id,buyer,country,price,state,created,token,mode) VALUES(?,?,?,?,'new',unixepoch(),?,?)",id,buyer,cc,price,i.token,e.MODE),
 sql(e,"UPDATE stock SET owner=? WHERE id=(SELECT id FROM stock WHERE country=? AND owner IS NULL LIMIT 1) AND EXISTS(SELECT 1 FROM orders WHERE id=?)",id,cc,id),
 sql(e,"DELETE FROM orders WHERE id=? AND NOT EXISTS(SELECT 1 FROM stock WHERE owner=?)",id,id)])
 if(!result[0].meta.changes)return msg('Já existe um Pix aberto. Consulte /pedidos.')
 if(!result[1].meta.changes)return msg('Esse país acabou de esgotar.')
 try{
  const b=await bank(e,o,true)
  if(!b.code||!b.png)throw Error()
  await sql(e,"UPDATE orders SET code=?,state='waiting' WHERE id=?",b.code,id).run()
  const m=card(c,'Pix  •  '+money(price),country(cc)+' · 10 minutos\nA confirmação é automática.\n\n```'+b.code+'```',[row(btn('copy:'+id,'Copiar Pix',1))])
  m.embeds[0].image={url:'attachment://pix.png'}
  await edit(e,i.token,m,b.png)
 }catch{await msg('Falha ao exibir o Pix. Veja /pedidos ou fale com a equipe. Pedido '+id)}
}
async function view(e,c,o){
 const s=await first(e,'SELECT * FROM stock WHERE owner=?',o.id)
 const head=country(o.country)+'  •  '+money(o.price)
 if(['ready','done'].includes(o.state)&&s)return deliver(e,s,c,o)
 if(o.state==='checking')return card(c,head,'Pagamento confirmado\nVerificando o produto • '+o.progress+'%')
 if(o.state==='waiting')return plain('Aguardando Pix • '+head+'\n```'+o.code+'```')
 return plain(({new:'Preparando Pix. Se demorar, procure a equipe.',review:'A equipe precisa revisar o pagamento ou a entrega.',expired:'Pix encerrado.'})[o.state]+' '+o.id)
}
async function tick(e,o,c){
 const update=(state,progress=0)=>sql(e,'UPDATE orders SET state=?,progress=? WHERE id=? AND state=?',state,progress,o.id,o.state).run()
 const show=async()=>{if(o.token&&Date.now()/1000-o.created<870)await edit(e,o.token,await view(e,c,o)).catch(()=>{})}
 if(['new','waiting'].includes(o.state)){
  const b=await bank(e,o)
  if(!paid(o,b)){
   if(b.status==='CONCLUIDA'){await update('review');o.state='review';await show()}
   else if(['REMOVIDA_PELO_USUARIO_RECEBEDOR','REMOVIDA_PELO_PSP','EXPIRADA'].includes(b.status)||b.status==='ATIVA'&&Date.now()/1000-o.created>780){
    await e.DB.batch([sql(e,"UPDATE orders SET state='expired',token=NULL WHERE id=? AND state IN ('waiting','new')",o.id),sql(e,"UPDATE stock SET owner=NULL WHERE owner=? AND EXISTS(SELECT 1 FROM orders WHERE id=? AND state='expired')",o.id,o.id)])
    o.state='expired';await show()
   }
   return
  }
  if(!(await update('checking')).meta.changes)return
  o.state='checking';await show()
 }
 if(o.state==='checking'){
  const item=await first(e,'SELECT * FROM stock WHERE owner=?',o.id)
  const v=item?await check(item,o,e):{rejected:true}
  const state=v.rejected?'review':v.ok===true&&v.progress===100?'ready':'checking'
  const p=state==='ready'?100:Math.max(o.progress,Math.min(99,parseInt(v.progress)||0))
  if(!(await update(state,p)).meta.changes)return
  o.state=state;o.progress=p
  if(state!=='ready'){await show();return}
 }
 if(o.state==='ready'){
  await show()
  try{
   const dm=await discord(e,'/users/@me/channels',{recipient_id:o.buyer})
   await discord(e,'/channels/'+dm.id+'/messages',await view(e,c,o))
  }catch{console.warn('DM indisponível',o.id)}
  await sql(e,"UPDATE orders SET state='done',token=NULL WHERE id=?",o.id).run()
 }
}
async function handle(e,i,ctx){
 const d=i.data,uid=i.member?.user.id||i.user.id
 const [action,arg,n]=(d.custom_id||d.name).split(':')
 const c=await config(e)
 const later=fn=>{
  ctx.waitUntil(new Promise(resolve=>setTimeout(resolve,400)).then(fn).catch(err=>edit(e,i.token,plain(explain(err))).catch(()=>{})))
  return {type:5,data:{flags:64}}
 }
 if(action==='whole'){
  const o=await first(e,"SELECT * FROM orders WHERE id=? AND buyer=? AND state IN ('ready','done')",arg,uid)
  if(!o)return say('Entrega indisponível.')
  const item=await first(e,'SELECT * FROM stock WHERE owner=?',o.id)
  return reply(await deliver(e,item,c,o,true))
 }
 if(action==='rate'){
  if(!c.reviews||!(/^[1-5]$/.test(n)))return say('Canal de avaliações indisponível.')
  return later(async()=>{
   const result=await sql(e,"UPDATE orders SET stars=? WHERE id=? AND buyer=? AND stars IS NULL AND state IN ('ready','done')",+n,arg,uid).run()
   if(!result.meta.changes)return edit(e,i.token,plain('Avaliação já registrada ou pedido indisponível.'))
   try{
    await channel(e,c.reviews)
    await discord(e,'/channels/'+c.reviews+'/messages',card(c,'Compra verificada','⭐'.repeat(+n)+'  •  '+c.name))
   }catch(err){await sql(e,'UPDATE orders SET stars=NULL WHERE id=?',arg).run();throw err}
   await edit(e,i.token,plain('Obrigado por avaliar!'))
  })
 }
 if(i.guild_id!==e.GUILD)return say('Use no servidor da loja.')
 if(action==='pedidos'||action==='copy'||action==='order'){
  if(action==='pedidos'){
   const {results}=await sql(e,'SELECT * FROM orders WHERE buyer=? ORDER BY rowid DESC LIMIT 25',uid).all()
   if(!results.length)return say('Você ainda não tem pedidos.')
   return reply({...plain('Escolha um pedido'),components:[row({type:3,custom_id:'order',options:results.map(o=>({label:country(o.country)+' • '+money(o.price)+' • '+o.id.slice(-8),value:o.id}))})]})
  }
  const o=await first(e,'SELECT * FROM orders WHERE id=? AND buyer=?',arg||d.values[0],uid)
  if(!o)return say('Pedido indisponível.')
  if(action==='copy'&&o.state==='waiting')return say(o.code)
  return reply(await view(e,c,o))
 }
 if(action==='buy'){
  const {results}=await sql(e,'SELECT DISTINCT country FROM stock WHERE owner IS NULL ORDER BY country LIMIT 25').all()
  if(!results.length)return say('Sem estoque no momento.')
  return reply(card(c,c.heading,c.notice,[row({type:3,custom_id:'choose',placeholder:'Selecione uma região',options:results.map(({country:s})=>({label:region(s),emoji:{name:flag(s)},value:s}))})],true))
 }
 if(action==='choose')return reply(card(c,c.name+'  •  '+country(d.values[0]),'**'+money(cents(c.price))+'**\n\n'+c.notice,[row(btn('pix:'+d.values[0]+':'+cents(c.price),c.pay,c.style))]))
 if(action==='pix'&&(!(e.BOT||e.bot)||!e.BRIDGE||e.MODE!=='teste'))return say('Loja de teste em configuração.')
 if(action==='pix')return +n===cents(c.price)?later(()=>checkout(e,i,c,arg,+n)):say('Preço atualizado. Reabra a vitrine.')
 if(!(BigInt(i.member.permissions)&8n))return say('Somente administradores.')
 const blocked=await gate(e,uid,action,d)
 if(blocked)return blocked
 if(action==='admin'||action==='login'||action==='refresh'){
  const {results}=await sql(e,'SELECT country,count(*) AS total FROM stock WHERE owner IS NULL GROUP BY country ORDER BY country').all()
  const issues=await sql(e,"SELECT id,state FROM orders WHERE state IN ('review','new','checking') ORDER BY rowid DESC LIMIT 8").all()
  const total=results.reduce((a,r)=>a+r.total,0)
  return reply(card(c,'Painel • '+c.name,money(cents(c.price))+' • '+e.MODE+' • Sessão de 10 min\n\n**Estoque disponível • '+total+'**\n'+(results.map(s=>country(s.country)+' • '+s.total).join('\n')||'Sem unidades')+'\n\n**Colar estoque** • 4.000 caracteres ou **TXT** • até 500 produtos\nBlocos de links ou texto simples. Separe os produtos com uma linha em branco.\nUse links HTTPS autorizados.\n\n**Em análise**\n'+(issues.results.map(o=>o.state+' '+o.id).join('\n')||'Nenhum'),[row(...Object.entries(forms).map(([k,[title]])=>btn('form:'+k,title))),row(btn('paste','Colar estoque',3),btn('textPaste','Colar texto',1),btn('bulk','Importar TXT',1),btn('list:0','Ver estoque'),btn('clearStock','Limpar estoque',4)),row(btn('refresh','Atualizar'),btn('publish','Publicar aqui',3),btn('logout','Sair',4))]))
 }
 if(action==='clearStock'){
  const {results}=await sql(e,'SELECT country,count(*) AS n FROM stock WHERE owner IS NULL GROUP BY country ORDER BY country').all()
  if(!results.length)return say('Não há estoque livre para excluir. Reservas e pedidos permanecem protegidos.')
  const total=results.reduce((a,x)=>a+x.n,0)
  return reply(card(c,'Limpar estoque','Escolha um país ou todos. Só serão excluídas unidades disponíveis. Nenhum pedido será alterado.',[
   row({type:3,custom_id:'clearCountry',placeholder:'Escolher país',options:results.slice(0,25).map(x=>({label:country(x.country)+' • '+x.n+' disponíveis',value:x.country}))}),
   row(btn('clearAll','Excluir todos os disponíveis ('+total+')',4),btn('refresh','Cancelar'))
  ]))
 }
 if(['clearCountry','clearAll','confirmClear'].includes(action)){
  const scope=action==='clearCountry'?d.values[0]:action==='clearAll'?'TODOS':arg
  if(!/^(TODOS|[A-Z]{2})$/.test(scope))return say('Seleção inválida.')
  const query="SELECT id,label FROM stock WHERE owner IS NULL AND (?='TODOS' OR country=?) ORDER BY id"
  const {results}=await sql(e,query,scope,scope).all()
  if(!results.length)return say('Não há unidades disponíveis nessa seleção.')
  const packed=JSON.stringify(results)
  const mark=(await digest(uid+'|'+scope+'|'+packed)).slice(0,24)
  const expected='EXCLUIR '+scope+' '+results.length
  if(action!=='confirmClear')return {type:9,data:{custom_id:'confirmClear:'+scope+':'+mark,title:'Excluir '+results.length+' disponíveis • '+scope,components:[row({type:4,custom_id:'confirm',style:1,required:true,label:'Para apagar, digite '+expected,placeholder:'Feche para cancelar',max_length:45})]}}
  if(mark!==n)return say('O estoque mudou. Nenhum produto excluído. Abra Limpar estoque novamente.')
  if(d.components[0].components[0].value.trim().toUpperCase()!==expected)return say('Confirmação diferente. Nada foi excluído.')
  {
   const eligible="SELECT s.id FROM stock s JOIN json_each(?) j ON s.id=json_extract(j.value,'$.id') AND s.label=json_extract(j.value,'$.label') WHERE s.owner IS NULL AND (?='TODOS' OR s.country=?)"
   const [,deleted]=await e.DB.batch([
    sql(e,'DELETE FROM inventory_links WHERE unit IN (SELECT label FROM stock WHERE id IN ('+eligible+'))',packed,scope,scope),
    sql(e,'DELETE FROM stock WHERE owner IS NULL AND id IN ('+eligible+')',packed,scope,scope)])
   return say('Unidades excluídas • '+deleted.meta.changes+' ('+scope+'). Pedidos e reservas preservados. Use Atualizar no painel.')
  }
 }
 if(action==='list'){
  const page=Math.max(0,parseInt(arg)||0)
  const {results}=await sql(e,'SELECT id,country,label FROM stock WHERE owner IS NULL ORDER BY id LIMIT 21 OFFSET ?',page*20).all()
  const buttons=[]
  if(page)buttons.push(btn('list:'+(page-1),'Anterior'))
  if(results.length>20)buttons.push(btn('list:'+(page+1),'Próxima'))
  buttons.push(btn('refresh','Painel'))
  return reply(card(c,'Estoque • página '+(page+1),results.slice(0,20).map(s=>'#'+s.id+' '+flag(s.country)+' '+s.label).join('\n')||'Sem unidades',[row(...buttons)]))
 }
 if(['paste','bulk','textPaste'].includes(action)){
  const file=action==='bulk',simple=action==='textPaste'
  const entry=file?{type:18,label:'Arquivo TXT • UTF-8',description:'Blocos com links ou texto. Um país por lote.',component:{type:19,custom_id:'file',min_values:1,max_values:1,required:true}}:
   {type:18,label:simple?'Produtos em texto':'Produtos em blocos',description:'Uma linha vazia entre produtos. Até 4.000 caracteres. Enviar salva.',component:{type:4,style:2,custom_id:'blocks',max_length:4000,required:true,placeholder:simple?'Primeiro produto\n\nSegundo produto':'🇱🇻 Letônia (LV)\n📱💻 Celular e PC: https://example.org/1\n📺 Televisão: https://example.org/2\n🎯 Direto: https://example.org/3'}}
  return {type:9,data:{custom_id:file?'upload':simple?'saveText':'saveBlocks',title:file?'Importar até 500 unidades':simple?'Colar texto':'Colar estoque',components:[entry,
   {type:18,label:'País opcional',description:'Ex.: BR. Em branco, usa o país do bloco ou Geral para texto.',component:{type:4,style:1,custom_id:'country',min_length:2,max_length:2,required:false,placeholder:'BR'}},
   {type:18,label:'Separador de texto opcional',description:'B = linha vazia, L = cada linha, E = cada espaço. Deixe vazio para blocos com links.',component:{type:4,style:1,custom_id:'separator',max_length:1,required:false,placeholder:simple?'B':'Automático'}}
  ]}}
 }
 if(['upload','saveBlocks','saveText'].includes(action)){
  const processStock=async()=>{
  const fields=Object.fromEntries(d.components.flatMap(x=>x.component?[x.component]:x.components||[]).map(x=>[x.custom_id,x]))
  const msg=t=>t
  let text=fields.blocks?.value||''
  if(action==='upload'){
   const f=d.resolved?.attachments?.[fields.file?.values?.[0]]
   if(!f||!f.filename?.toLowerCase().endsWith('.txt')||f.size>900000||!/^https:\/\/cdn\.discordapp\.com\//.test(f.url))return msg('Use um TXT UTF-8 até 900 KB anexado pelo Discord.')
   try{
    // Workers exige manual neste ambiente. Nunca seguir um redirecionamento do anexo.
    const r=await fetch(f.url,{redirect:'manual',signal:AbortSignal.timeout(10000)})
    if(!r.ok)return msg('O Discord não forneceu o anexo (HTTP '+r.status+'). Reenvie o TXT ou use Colar estoque.')
    const bytes=await r.arrayBuffer()
    if(bytes.byteLength>900000)return msg('O TXT ultrapassa 900 KB. Divida em lotes.')
    try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(bytes)}catch{return msg('Salve o arquivo como UTF-8 ou use Colar estoque.')}
   }catch{return msg('Não consegui baixar o TXT. Reenvie o anexo ou use Colar estoque.')}
  }else if(text.length>4000)return msg('Cole até 4.000 caracteres por vez ou importe um TXT.')
  if(!text.trim())return msg('Nenhum produto recebido. Cole os blocos completos ou anexe o TXT.')
  let result
  try{
   result=await storeBatch(e,(fields.country?.value||'').trim().toUpperCase(),text,(fields.separator?.value||'').trim().toUpperCase()||(action==='saveText'?'B':''))
  }catch(error){
   result=error?.message==='chave'?'A chave de estoque não corresponde à original. Não troque a chave.':'Falha ao salvar o lote no D1. Consulte Ver estoque antes de reenviar.'
  }
  return msg(result)
  }
  if(action==='upload')return later(async()=>edit(e,i.token,plain(await processStock())))
  return say(await processStock())
 }
 if(action==='publish'){
  // Resposta pública nativa do botão. Não exibir o restante do painel.
  return {type:4,data:card(c,c.name,c.intro+'\n\n**Antes de comprar**\n'+c.notice,[row(btn('buy',c.buy,c.style))],true)}
 }
 if(action==='form'){
  const [title,...fields]=forms[arg]
  return {type:9,data:{title,custom_id:'save:'+arg,components:fields.map(([k,label,max_length])=>row({type:4,custom_id:k,label,max_length,style:max_length>500?2:1,required:!['icon','image','reviews'].includes(k),value:c[k]||''}))}}
 }
 if(action==='save'){
  const v=Object.fromEntries(d.components.map(({components:[x]})=>[x.custom_id,x.value.trim()]))
  if(arg==='add'){
   if([v.label,v.pc,v.tv,v.direct].some(x=>/[|\r\n]/.test(x)))return say('Um valor por campo, sem barras verticais.')
   return say(await storeBatch(e,v.country.toUpperCase(),[v.label,v.pc,v.tv,v.direct].join('|')))
  }
  if(arg==='remove'){
   const [,r]=await e.DB.batch([sql(e,'DELETE FROM inventory_links WHERE unit IN (SELECT label FROM stock WHERE id=? AND owner IS NULL)',v.item),sql(e,'DELETE FROM stock WHERE id=? AND owner IS NULL',v.item)])
   return say(r.meta.changes?'Removida.':'Unidade indisponível.')
  }
  const x={...c,...v}
  if(!/^\d{1,6}([,.]\d{1,2})?$/.test(x.price)||cents(x.price)<1||!/^[0-9a-f]{6}$/i.test(x.color)||!x.color||!/^[1-4]$/.test(x.style)||[x.icon,x.image].some(u=>u&&!/^https:\/\/\S+$/.test(u))||x.reviews&&!/^\d{17,20}$/.test(x.reviews)||![x.name,x.intro,x.heading,x.notice,x.buy,x.pay,x.footer].every(Boolean))return say('Confira preço, textos, cor, URLs e ID do canal.')
  await sql(e,'INSERT OR REPLACE INTO settings VALUES(1,?)',JSON.stringify(x)).run()
  return say('Salvo. Republique a vitrine para atualizar a mensagem inicial.')
 }
 return say('Ação indisponível.')
}
const hex=s=>Uint8Array.from(s.match(/../g)||[],x=>parseInt(x,16))
export default {
 async fetch(req,e,ctx){
  if(req.method!=='POST')return new Response('Kyrios | Discord | teste | v5')
  const raw=await req.text(),t=req.headers.get('x-signature-timestamp'),sig=req.headers.get('x-signature-ed25519')||''
  try{
   if(!/^\d+$/.test(t)||Math.abs(Date.now()/1000-Number(t))>300||!/^[a-f0-9]{128}$/i.test(sig))throw Error()
   const key=await crypto.subtle.importKey('raw',hex(e.PUBLIC_KEY),'Ed25519',false,['verify'])
   if(!await crypto.subtle.verify('Ed25519',key,hex(sig),new TextEncoder().encode(t+raw)))throw Error()
  }catch{return new Response('Assinatura inválida',{status:401})}
  const i=JSON.parse(raw)
  if(i.type===1)return Response.json({type:1})
  try{return Response.json(await handle(e,i,ctx))}catch{return Response.json(say('Não foi possível concluir. Consulte /pedidos ou a equipe.'))}
 },
 async scheduled(_,e){
  await registerOnce(e).catch(()=>console.warn('Confira o token e o acesso do bot ao servidor'))
  const c=await config(e)
  const {results}=await sql(e,"SELECT * FROM orders WHERE mode=? AND state IN ('new','waiting','checking','ready') AND created<unixepoch()-25 ORDER BY touched LIMIT 6",e.MODE).all()
  for(const o of results){
   if(!(await sql(e,'UPDATE orders SET touched=unixepoch() WHERE id=? AND touched=?',o.id,o.touched).run()).meta.changes)continue
   try{await tick(e,o,c)}catch{console.warn('Revisar integração',o.id)}
  }
  await sql(e,'UPDATE orders SET token=NULL WHERE created<unixepoch()-900 AND token IS NOT NULL').run()
 }
}

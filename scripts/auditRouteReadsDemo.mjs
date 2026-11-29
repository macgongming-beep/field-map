// Read-only navigation audit; auth bookkeeping only. Never allow production DB traffic.
import assert from 'node:assert/strict'
import { mkdirSync,writeFileSync } from 'node:fs'
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright')
const testPin=process.env.AUDIT_TEST_PIN
assert.ok(testPin,'Set AUDIT_TEST_PIN for the authorized demo accounts')
const base=process.env.AUDIT_URL??'http://127.0.0.1:5196'
assert.ok(['http://127.0.0.1:5196','https://chinese-territory-app-demo.vercel.app'].includes(base))
const out=process.env.AUDIT_OUTPUT??'backups/route-audit-20261130/navigation'
mkdirSync(out,{recursive:true})
const delay=Number(process.env.AUDIT_DELAY??150),rows=[],clients=[],blocked=[],browser=await chromium.launch()
const desktop=process.env.AUDIT_DESKTOP==='true'
const navSelector=desktop?'.desktop-sidebar-nav':'.bottom-nav'
const roles=(process.env.AUDIT_ROLES??'user,leader,admin').split(',')
const accounts={user:'봉사자',leader:'인도자',admin:'관리자'}
const routeNames={'/':'홈','/calendar':'캘린더','/territory':'나의 봉사','/zone':'구역'}
const readRpcs=new Set(['get_user_directory','get_my_notification_feed','get_recipient_return_visit_card_ids','get_card_summaries','get_card_boundaries_meta','territory_sync_clock','get_territory_changes','get_building_changes'])
const authRpcs=new Set(['auth_login','verify_session','auth_record_auto_login'])
try{
 for(const role of roles){
  assert.ok(accounts[role]);const context=await browser.newContext({viewport:desktop?{width:1440,height:1000}:{width:390,height:844},serviceWorkers:'block'}),page=await context.newPage()
  const c={role,context,page,reads:[],pending:new Set(),last:performance.now(),hold:null,errors:[],phase:'login'};clients.push(c)
  await page.addInitScript(()=>{
   window.__auditTrace=[]
   const sample=()=>{const loading=Boolean(document.querySelector('.app-loading')),home=document.querySelector('.mh-page'),homeMounted=Boolean(home),startup=Boolean(document.getElementById('app-startup'));const last=window.__auditTrace.at(-1);if(!last||last.loading!==loading||last.path!==location.pathname||last.homeMounted!==homeMounted||last.startup!==startup)window.__auditTrace.push({at:performance.now(),path:location.pathname,loading,homeMounted,startup,homeTop:home?.getBoundingClientRect().top??null});requestAnimationFrame(sample)}
   requestAnimationFrame(sample)
  })
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url())
   if(url.hostname.endsWith('.supabase.co')){
    if(url.origin!=='https://itjlykpjmlcvanqpmkmc.supabase.co'){
     blocked.push({role,reason:'Non-demo DB forbidden'});return route.abort()
    }
    if(!url.pathname.startsWith('/rest/v1/')){
     if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue()
     blocked.push({role,reason:'Non-REST write forbidden'});return route.abort()
    }
    const table=url.pathname.slice(9),method=req.method(),rpc=table.replace('rpc/','')
    if(rpc==='auto_close_stale_sessions')return route.fulfill({json:null})
    if(!['GET','HEAD','OPTIONS'].includes(method)&&!(method==='POST'&&table.startsWith('rpc/')&&(readRpcs.has(rpc)||authRpcs.has(rpc)))){
     blocked.push({role,table,method});return route.abort()
    }
    const entry={table,method,phase:c.phase,started:performance.now(),queryKeys:[...url.searchParams.keys()],select:url.searchParams.get('select'),filters:Object.fromEntries([...url.searchParams].filter(([k])=>['event_date','visited_at','service_date','id','card_id','building_id','unit_id'].includes(k)).map(([k,v])=>[k,/^\d|^\w+\.\d{4}-/.test(v)?v:v.split('.')[0]]))}
    c.reads.push(entry);c.pending.add(entry)
    try{
     await new Promise(r=>setTimeout(r,delay+(c.hold===table?3000:0)))
     const response=await route.fetch();entry.status=response.status();const body=await response.body();entry.bytes=body.length
     if(rpc==='auth_login'){const identity=JSON.parse(body.toString());assert.equal(identity[0]?.role,role,'Real role required')}
     await route.fulfill({response,body})
    }catch(e){entry.error=e.message;await route.abort().catch(()=>{})}finally{entry.finished=performance.now();c.pending.delete(entry);c.last=performance.now()}
    return
   }
   if(url.origin===new URL(base).origin)return route.continue()
   return route.abort()
  })
  page.on('pageerror',e=>c.errors.push(e.message))
  c.settle=async()=>{const start=performance.now();while(c.pending.size||performance.now()-Math.max(start,c.last)<700){assert.ok(performance.now()-start<60000,'Audit did not settle');await page.waitForTimeout(50)}}
  c.ready=async path=>{
   await page.waitForFunction(({path,desktop,navSelector})=>{
    if(location.pathname!==path||document.querySelector('.app-loading')||!document.querySelector(navSelector))return false
    const visible=s=>[...document.querySelectorAll(s)].some(e=>e.getClientRects().length)
    if(desktop)return visible(path==='/'?'.desktop-main .la-page':path==='/calendar'?'.calendar-layout':path==='/territory'?'.desktop-my-service-page':'.territory-main')
    return path==='/'?visible('.mh-page'):path==='/calendar'?visible('.mobile-calendar-day'):path==='/territory'?visible('.mobile-today-service-section'):Boolean([...document.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')==='지도'&&e.getClientRects().length))
   },{path,desktop,navSelector},{timeout:60000})
  }
  c.step=async(name,path,action)=>{
   await c.settle();c.phase=name;const start=performance.now(),from=c.reads.length
   await action();await c.ready(path);const readyMs=Math.round(performance.now()-start)
   await c.settle();const reads=c.reads.slice(from)
   const row={role,name,path,readyMs,settleMs:Math.round(performance.now()-start),requests:reads.length,bytes:reads.reduce((n,r)=>n+(r.bytes??0),0),reads:reads.map(r=>({...r,started:Math.round(r.started-start),finished:Math.round(r.finished-start)})),trace:await page.evaluate(()=>window.__auditTrace)}
   rows.push(row);console.log(JSON.stringify({...row,reads:undefined,trace:undefined}));writeFileSync(`${out}/result.json`,JSON.stringify({base,delay,rows,blocked},null,2))
  }
  c.go=async path=>{
   const nav=page.locator(navSelector),button=nav.getByRole('button',{name:routeNames[path],exact:true})
   if(!(await button.count()))return false
   await button.click();return true
  }
  await page.goto(base);await page.locator('#login-id').fill(accounts[role]);await page.locator('#pin').fill(testPin)
  await c.step('initial-home','/',()=>page.locator('.login-form button[type=submit]').click())
  c.paths=[]
  for(const path of ['/calendar','/territory','/zone'])if(await page.locator(navSelector).getByRole('button',{name:routeNames[path],exact:true}).count())c.paths.push(path)
  if(process.env.AUDIT_CAUSAL_ONLY!=='true')for(let lap=1;lap<=2;lap++)for(const path of [...c.paths,'/'])await c.step(`lap${lap}-${path}`,path,()=>c.go(path))
  // Fresh document is a new memory cache, but retains account and boundary device cache.
  await c.step('reload-home','/',()=>page.reload({waitUntil:'domcontentloaded'}))
  for(const table of (process.env.AUDIT_HOLDS??'informal_assets,return_visit_logs,buildings').split(',').filter(Boolean)){
   c.hold=table;await c.step(`hold-${table}-home`,'/',()=>page.reload({waitUntil:'domcontentloaded'}));c.hold=null
  }
  // Reload discards route snapshots. Populate and verify them before measuring expiry.
  if(process.env.AUDIT_EXPIRY!=='false')for(let lap=1;lap<=2;lap++)for(const path of [...c.paths,'/'])await c.step(`pre-expiry-${lap}-${path}`,path,()=>c.go(path))
  await page.screenshot({path:`${out}/${role}-home.png`})
  c.phase='idle';c.idleAt=Date.now()
 }
 if(process.env.AUDIT_EXPIRY!=='false'){
  const remaining=Math.max(...clients.map(c=>126000-(Date.now()-c.idleAt)),0)
  console.log(`Waiting ${remaining}ms for real cache expiry`);await new Promise(r=>setTimeout(r,remaining))
  for(const c of clients){
   for(const path of [...c.paths,'/'])await c.step(`expired-${path}`,path,()=>c.go(path))
   await c.step('foreground-home','/',()=>c.page.evaluate(()=>window.dispatchEvent(new Event('focus'))))
  }
 }
 for(const c of clients){
  assert.deepEqual(c.errors,[])
  assert.deepEqual(c.reads.filter(r=>r.error||r.status>=400),[],'Read failed; do not treat this as a successful navigation sample')
 }
 assert.deepEqual(blocked,[],'Unexpected write/RPC must be reviewed, not silently allowed')
}finally{
 writeFileSync(`${out}/result.json`,JSON.stringify({base,delay,desktop,rows,blocked,errors:clients.map(c=>({role:c.role,errors:c.errors})),allReads:clients.map(c=>({role:c.role,reads:c.reads}))},null,2))
 for(const c of clients){await c.page.screenshot({path:`${out}/${c.role}-last.png`}).catch(()=>{});await c.context.close()}
 await browser.close()
}

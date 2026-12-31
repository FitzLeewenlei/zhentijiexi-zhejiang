// Run with CHROME=/path/to/chromium node tests/selfstudy.mjs NEW_DIRECTORY
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, extname } from 'node:path';
import { chromium } from 'playwright-core';

const root=resolve(process.argv[2]), bundle=(await readdir(root)).find(x=>/^learn-[a-f0-9]{14}$/.test(x));
assert.ok(bundle);
const mime={'.html':'text/html','.js':'application/javascript','.json':'application/json','.css':'text/css','.png':'image/png'};
const server=createServer(async(req,res)=>{
  let p=new URL(req.url,'http://localhost').pathname;
  if(p==='/')p='/index.html';
  if(p!='/index.html' && !p.startsWith('/'+bundle+'/'))return res.writeHead(404).end();
  try{
    const body=await readFile(root+p);
    res.writeHead(200,{'Content-Type':mime[extname(p)],'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"}).end(body);
  }catch{res.writeHead(404).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/chromium',args:['--disable-dev-shm-usage']});
const errors=[];
async function page(width=1280){
  const pg=await browser.newPage({viewport:{width,height:825}});
  pg.setDefaultTimeout(9000);
  pg.on('pageerror',e=>{errors.push(e.message);console.error(String(e))});
  pg.on('response',r=>{if(r.status()>=400)errors.push('HTTP '+r.status()+' '+r.url())});
  pg.on('request',r=>{if(r.method()!=='GET'||!r.url().startsWith(base+'/')||r.url().includes('/api/'))errors.push(r.url())});
  return pg;
}
async function saveTest(){
  const p=await page();
  await p.goto(base);
  await p.locator('#ink-open').waitFor();
  assert.deepEqual(await p.locator('.mode-nav .type-card-name').allTextContents(),['刷题','历年真题解析']);
  assert.equal(await p.locator('#account-open,#wordbook-open,#study-entry,#account-dialog').count(),0);
  assert.equal(await p.locator('.site-filing a').first().textContent(),'鲁ICP备2026004734号-3');
  await p.locator('#storage-info').click();
  await p.locator('#storage-notice button').click();
  await p.locator('#ink-open').click();
  await p.locator('[data-color="2"]').click();
  const word=p.locator('.exam-passage [data-pin]').nth(12);
  await word.scrollIntoViewIfNeeded();
  const {x,y,width,height}=await word.boundingBox();
  await p.mouse.move(x+2,y+height/2);
  await p.mouse.down();
  await p.mouse.move(x+width-2,y+height/2+1,{steps:10});
  await p.mouse.up();
  await p.locator('.ink-layer path').first().waitFor();
  await p.locator('[data-tool=back]').click();
  await p.locator('[data-pick="1"][data-value=B]').click();
  await p.locator('#draft-status').filter({hasText:'已保存到本机'}).waitFor();
  await p.reload();
  await p.locator('[data-pick="1"][aria-pressed=true][data-value=B]').waitFor();
  assert.equal(await p.locator('.ink-layer path').count(),1);
  await p.locator('[data-check]').first().click();
  await p.locator('#check-dialog [data-mode=analysis]').click();
  await p.locator('#lesson-content .word[data-word=the]').first().click();
  await p.locator('#dict-content .dict-sense').first().waitFor();
  await p.locator('#dict-close').click();
  await p.goto(base+'/?year=2019&unit=writing&mode=practice');
  await p.locator('img.source-figure').waitFor();
  await p.waitForFunction(()=>document.querySelector('img.source-figure')?.naturalWidth>0);
  for(const width of [390,320]){
    await p.setViewportSize({width,height:780});
    await p.goto(base+'/?province=shandong&year=2026&unit=r1&mode=practice');
    await p.locator('#ink-open').waitFor();
    assert.equal(await p.locator('[data-pick][aria-pressed=true],.ink-layer path').count(),0);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await p.selectOption('#province','zhejiang');
    await p.locator('#ink-open').waitFor();
    await p.locator('[data-pick="1"][aria-pressed=true][data-value=B]').waitFor();
  }
  await p.close();
  const q=await page();
  await q.addInitScript(()=>{Object.defineProperty(window,'indexedDB',{get(){throw new Error('Storage unavailable')}})});
  await q.goto(base);
  await q.locator('#draft-status').filter({hasText:'不会保存'}).waitFor();
  await q.locator('[data-pick="1"][data-value=A]').click();
  assert.match(await q.locator('#draft-status').textContent(),/不会保存/);
  await q.close();
  console.log('PASS practice / drawing / reload / dictionary / image / mobile / storage error / province isolation');
}
async function sweep(region){
  const catalog=JSON.parse(await readFile(root+'/'+bundle+'/'+region+'/catalog.json'));
  const p=await page(1170);
  await p.goto(base);
  await p.locator('#ink-open').waitFor();
  const total=await p.evaluate(async({catalog,region})=>{
    let count=0;
    for(const [year,list] of Object.entries(catalog)){
      for(const {id,title} of list){
        for(const mode of ['practice','analysis']){
          const url='/?province='+(region==='data'?'zhejiang':region)+'&year='+year+'&unit='+id+'&mode='+mode;
          history.replaceState({},'',url);
          dispatchEvent(new PopStateEvent('popstate'));
          const test=()=>document.querySelector('#main').getAttribute('aria-busy')==='false' &&
              (mode!=='practice'||document.querySelector('#exam-paper:not([inert])')||document.querySelector('[role=alert]'));
          const until=performance.now()+5000;
          while(!test() && performance.now()<until) await new Promise(r=>setTimeout(r,2));
          const root=document.querySelector('#lesson-content');
          if(!test() || document.querySelector('#year').value!==year || document.querySelector('#lesson-title').textContent!==title ||
             root.querySelector('[role=alert]') || root.textContent.length<15 ||
             (mode==='practice' && !root.querySelector('#exam-paper.paper-'+id)) ||
             (mode==='analysis' && root.querySelector('#exam-paper')))throw Error(url+' '+root.textContent.slice(0,65));
        }
        count++;
      }
    }
    return count;
  },{catalog,region});
  console.log(region,total);
  await p.close();
  return total;
}
try{
  await saveTest();
  const regions=['data','shandong','henan','sichuan','liaoning','jiangsu'];
  let count=0;
  for(let i=0;i<regions.length;i+=3){
    const done=await Promise.all(regions.slice(i,i+3).map(sweep));
    count+=done.reduce((a,b)=>a+b,0);
  }
  assert.equal(count,618);
  console.log('PASS '+count+' units in both views');
  assert.deepEqual(errors,[]);
  console.log('PASS only same-origin static GETs');
}finally{
  await browser.close();
  server.close();
}

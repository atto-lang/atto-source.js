// Real Chromium+Node browser regression; never substitutes an ESM-only mock.
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readBrowserWorkerFixture} from './browser-worker-fixture-path.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const profile=await mkdtemp(join(tmpdir(),'ores-core-browser-'));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const server=createServer(async(request,response)=>{
  try {
    if(request.method!=='GET'&&request.method!=='HEAD'){
      response.writeHead(405,{Allow:'GET, HEAD'});response.end();return;
    }
    const url=new URL(request.url,'http://localhost');
    const pathname=decodeURIComponent(url.pathname);
    const file=resolve(root,pathname.startsWith('/')?pathname.slice(1):pathname);
    if(!file.startsWith(resolve(root)+sep)) {response.writeHead(403);response.end();return;}
    // A lexical root-prefix check does not stop an in-tree symlink from
    // resolving outside the checkout. Reuse the symlink-safe bounded reader.
    const admitted=await readBrowserWorkerFixture(
      root,request.url,{head:request.method==='HEAD'});
    response.setHeader('Cache-Control','no-store');
    response.setHeader('X-Content-Type-Options','nosniff');
    response.setHeader('Content-Type',admitted.contentType);
    response.end(request.method==='HEAD'?undefined:admitted.body);
  }catch{response.writeHead(404);response.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const chrome=spawn(process.env.CHROME_BIN||'google-chrome',[
  '--headless=new','--no-sandbox','--disable-dev-shm-usage','--no-first-run',
  '--disable-background-networking','--remote-debugging-port=0',
  '--user-data-dir='+profile,'about:blank'
],{stdio:['ignore','ignore','pipe']});
let exited=false,launchError=null,exitStatus=null,socket;
let stderrTail='';
chrome.stderr.setEncoding('utf8');
chrome.stderr.on('data',chunk=>{stderrTail=(stderrTail+chunk).slice(-16000);});
chrome.once('error',e=>{launchError=e;exited=true;});
chrome.once('exit',(code,signal)=>{exitStatus={code,signal};exited=true;});
const startupError=message=>new Error(message+'; launch='+String(launchError)+'; exit='+JSON.stringify(exitStatus)+'; stderr tail='+stderrTail);
try {
  let port;
  // Match the existing Worker smoke startup allowance. The guest result
  // deadline and required PASS markers remain unchanged.
  const startupDeadline=performance.now()+60000;
  while(performance.now()<startupDeadline){
    if(exited)throw startupError('browser process unavailable');
    try {
      const data=await readFile(join(profile,'DevToolsActivePort'),'utf8');
      const candidate=Number(data.split('\n')[0]);
      if(Number.isInteger(candidate)&&candidate>=1&&candidate<=65535){port=candidate;break;}
    }catch(error){
      if(error?.code!=='ENOENT')throw error;
    }
    await sleep(100);
  }
  if(!port)throw startupError('browser startup timed out after 60 seconds');
  const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const tab=tabs.find(t=>t.type==='page');
  if(!tab?.webSocketDebuggerUrl)throw new Error('no Chrome debugging page');
  socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{
    socket.addEventListener('open',resolve,{once:true});
    socket.addEventListener('error',()=>reject(Error('Chrome DevTools socket failed')),{once:true});
  });
  let seq=0;
  const jobs=new Map();
  socket.addEventListener('message',event=>{
    const packet=JSON.parse(event.data),job=jobs.get(packet.id);
    if(!job)return;
    jobs.delete(packet.id);
    if(packet.error)job.reject(Error(JSON.stringify(packet.error)));
    else job.resolve(packet.result);
  });
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;jobs.set(id,{resolve,reject});
    socket.send(JSON.stringify({id,method,params}));
  });
  await send('Page.enable');await send('Runtime.enable');
  const linked=process.argv[2]==='linked';
  if(process.argv.length>3||(process.argv[2]&&!linked))throw Error('usage: browser-core-smoke [linked]');
  const fixture=linked?'tests/core-linked-browser-smoke.html':'tests/core-browser-smoke.html';
  await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'+fixture});
  let result='';
  for(let i=0;i<120;i++){
    await sleep(100);
    const evaluated=await send('Runtime.evaluate',{
      expression:"document.querySelector('#result')?.textContent",returnByValue:true
    });
    result=evaluated.result?.value||'';
    if(result.startsWith('PASS_')||result.startsWith('FAIL_'))break;
  }
  console.log('Freestanding core real browser ESM: '+(result||'<no result>'));
  const expected=linked?'PASS_BROWSER_CORE_LINKED':'PASS_BROWSER_FREESTANDING_CORE';
  if(result!==expected)throw Error('browser core test failed: '+result);
} finally {
  socket?.close();
  chrome.kill('SIGTERM');
  server.closeAllConnections();
  await new Promise(r=>server.close(r));
  if(!exited)await Promise.race([new Promise(r=>chrome.once('exit',r)),sleep(1500)]);
  await rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:150}).catch(()=>{});
}


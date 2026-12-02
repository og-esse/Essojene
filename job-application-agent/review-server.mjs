import {londonLocation} from './operations.mjs';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
const store=process.env.JOB_AGENT_DIR??join(root,'.applications');
const token=randomBytes(32).toString('hex');
async function optional(path){try{return JSON.parse(await readFile(path));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
function command(args){return new Promise(resolve=>{
  const proc=spawn(process.execPath,[join(root,'agent.mjs'),...args],{cwd:root});
  let output='';proc.stdout.on('data',chunk=>output+=chunk);proc.stderr.on('data',chunk=>output+=chunk);
  proc.on('close',code=>resolve({code,output}));proc.on('error',()=>resolve({code:1,output:'Could not start agent.'}));
});}
async function records(){
  const rows=[];
  for(const id of await readdir(store)){
    if(!/^[\w-]+$/.test(id))continue;
    const job=await optional(join(store,id,'job.json'));
    if(!job||!londonLocation(job))continue;
    const [cv,packet,status,approval,input]=await Promise.all(['cv.json','review.json','status.json','approval.json','input.json'].map(file=>optional(join(store,id,file))));
    const review=cv?.review?await optional(cv.review):null;
    rows.push({job,cv,packet,status:status?.status??'discovered',approved:approval?.fingerprint===packet?.fingerprint&&Boolean(packet),input:input?.reasons??[],review});
  }
  return rows;
}
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'");
  try{
    const url=new URL(req.url,'http://127.0.0.1:4317');
    if(req.headers.host!=='127.0.0.1:4317')throw Error('Invalid host');
    if(req.method==='GET'&&url.pathname==='/api/jobs'){
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({token,rows:await records(),batch:await optional(join(store,'live-batch.json'))??[]}));return;
    }
    if(req.method==='GET'&&url.pathname==='/file'){
      const id=url.searchParams.get('id');if(!/^[\w-]+$/.test(id??''))throw Error('Invalid job');
      const cv=await optional(join(store,id,'cv.json'));
      const path=url.searchParams.get('kind')==='word'?cv?.docx:cv?.pdf;
      if(!path)throw Error('CV missing');
      res.setHeader('Content-Type',url.searchParams.get('kind')==='word'?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/pdf');
      res.end(await readFile(path));return;
    }
    if(req.method==='POST'&&url.pathname==='/api/action'){
      if(req.headers['x-review-token']!==token||req.headers.origin!=='http://127.0.0.1:4317')throw Error('Invalid review session');
      let body='';for await(const chunk of req){body+=chunk;if(body.length>100000)throw Error('Request too large');}
      const data=JSON.parse(body);
      if(!Array.isArray(data.ids)||!data.ids.length||data.ids.length>30||data.ids.some(id=>!/^[\w-]+$/.test(id)))throw Error('Invalid jobs');
      let result;
      if(data.action==='approve')result=await command(['approve',...data.ids]);
      else if(data.action==='prepare')result=await command(['daily','--limit','15']);
      else if(data.action==='refresh')result=await command(['review',...data.ids]);
      else if(data.action==='reject'){
        for(const id of data.ids)result=await command(['status',id,'skipped']);
      } else if(data.action==='answer'&&data.ids.length===1){
        const job=await optional(join(store,data.ids[0],'job.json'));
        if(typeof data.question!=='string'||typeof data.value!=='string')throw Error('Invalid answer');
        result=await command(['answer-question',job.company,data.question,data.value]);
        if(result.code===0)result=await command(['review',...data.ids]);
      }else throw Error('Unsupported action');
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));return;
    }
    const files={'/':'index.html','/app.js':'app.js','/style.css':'style.css'};
    if(req.method!=='GET'||!files[url.pathname]){res.statusCode=404;res.end();return;}
    res.setHeader('Content-Type',url.pathname.endsWith('.js')?'text/javascript':url.pathname.endsWith('.css')?'text/css':'text/html');
    res.end(await readFile(join(root,'review-ui',files[url.pathname])));
  }catch(error){res.statusCode=400;res.end(error.message);}
});
server.listen(4317,'127.0.0.1',()=>console.log('Review applications at http://127.0.0.1:4317'));

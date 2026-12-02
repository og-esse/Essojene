import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,rm,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {normalize,httpsUrl} from './jobs.mjs';

export async function resilientFetch(url, options) {
  let last;
  for(let attempt=0;attempt<3;attempt++){
    try {
      const response=await fetch(url,options);
      if(![500,502,503,504].includes(response.status)||attempt===2) return response;
      last=new Error('Temporary HTTP failure');
    } catch(error) { last=error; if(options?.signal?.aborted) throw error; }
    await new Promise(resolve=>setTimeout(resolve,500*2**attempt));
  }
  throw last;
}
export function londonLocation(job) {
  const location=job.location??'';
  const london=/\b(?:greater )?london\b/i.test(location)&&! /\b(?:ontario|canada)\b/i.test(location);
  const remote=job.arrangement==='Remote'||/\bremote\b/i.test(location);
  const hybrid=job.arrangement==='Hybrid'||/\bhybrid\b/i.test(location);
  const uk=/\b(?:UK|United Kingdom|Great Britain|England)\b/i.test(location);
  return london||Boolean(remote&&!hybrid&&uk);
}
export function duplicateKey(job) {
  const url=httpsUrl(job.applyUrl??job.url);
  const gh=url.pathname.match(/^\/([\w-]+)\/jobs\/(\d+)/);
  if(/greenhouse.io$/.test(url.hostname)&&gh)return 'gh-'+gh[1]+'-'+gh[2];
  const lever=url.pathname.match(/^\/([^/]+)\/([\w-]{20,})/);
  if(/lever.co$/.test(url.hostname)&&lever)return 'lever-'+lever[1]+'-'+lever[2];
  const ash=url.pathname.match(/^\/([^/]+)\/([\w-]{20,})/);
  if(url.hostname==='jobs.ashbyhq.com'&&ash)return 'ashby-'+ash[1]+'-'+ash[2];
  return createHash('sha256').update(normalize(job.company)+'|'+normalize(job.title)).digest('hex');
}
export async function runLocked(store,action) {
  await mkdir(store,{recursive:true,mode:0o700});
  const path=join(store,'workflow.lock');
  try {await mkdir(path);} catch(error){
    if(error.code!=='EEXIST')throw error;
    let pid;
    try{pid=JSON.parse(await readFile(join(path,'owner.json'))).pid;}catch{}
    if(pid){try{process.kill(pid,0);throw new Error('Another workflow is running.');}catch(e){if(e.code!=='ESRCH')throw e;}}
    else throw new Error('Workflow lock needs inspection before recovery.');
    await rm(path,{recursive:true});
    return runLocked(store,action);
  }
  try{
    await writeFile(join(path,'owner.json'),JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}),{mode:0o600});
    return await action();
  } finally{await rm(path,{recursive:true,force:true});}
}
export async function discoverEmployers(existing, seeds=[], request=resilientFetch) {
  const found=new Map(existing.map(board=>[board.provider+'/'+board.token,board]));
  const failures=[];
  for(const seed of seeds){
    try{
      const url=httpsUrl(seed.url);
      const response=await request(url.href,{signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw Error('HTTP '+response.status);
      const html=await response.text();
      for(const match of html.matchAll(/https:\/\/(?:job-boards|boards)\.greenhouse\.io\/([\w-]+)|https:\/\/jobs(?:\.(eu))?\.lever\.co\/([\w-]+)|https:\/\/jobs\.ashbyhq\.com\/([\w-]+)/g)){
        const provider=match[1]?'greenhouse':match[3]?(match[2]?'lever-eu':'lever'):'ashby';
        const token=match[1]??match[3]??match[4];
        if(!found.has(provider+'/'+token))found.set(provider+'/'+token,{provider,token,company:seed.company??token,discoveredFrom:url.href});
      }
    }catch(error){failures.push(seed.url+' '+error.message);}
  }
  return {boards:[...found.values()],failures};
}
export function conversionReport(rows) {
  const result={};
  for(const dimension of ['title','company','source','industry','technology','positioning','seniority']){
    const groups={};
    for(const row of rows.filter(row=>row.dateApplied)){
      for(const label of (Array.isArray(row[dimension])?row[dimension]:[row[dimension]??'Unknown'])){
        const g=groups[label]??={applications:0,interviews:0};
        g.applications++;if(['interview','offer'].includes(row.status)||row.interviewAt)g.interviews++;
      }
    }
    for(const g of Object.values(groups))g.conversion=g.interviews/g.applications;
    result[dimension]=groups;
  }
  return result;
}

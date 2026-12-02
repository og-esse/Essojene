import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {fetchBoard} from './jobs.mjs';
import {londonLocation,runLocked} from './operations.mjs';

const root=fileURLToPath(new URL('.',import.meta.url));
const store=process.env.JOB_AGENT_DIR??join(root,'.applications');
export async function validateRegistry({limit=262}={}) {
  await mkdir(join(store,'discovery'),{recursive:true,mode:0o700});
  const targets=JSON.parse(await readFile(join(root,'employers.json')));
  let previous=[];
  try{previous=JSON.parse(await readFile(join(store,'discovery','employers.json')));}catch(e){if(e.code!=='ENOENT')throw e;}
  const known=new Map(previous.map(row=>[row.company,row]));
  const profile=JSON.parse(await readFile(join(root,'profile.json')));
  const existing=new Map(profile.search.boards.map(board=>[board.company.toLowerCase(),board]));
  let cursor=0;
  const due=targets.filter(row=>!known.get(row.company)?.checkedAt||
    Date.now()-Date.parse(known.get(row.company).checkedAt)>7*86400000).slice(0,limit);
  async function request(url){
    const res=await fetch(url,{signal:AbortSignal.timeout(8000),headers:{'User-Agent':'JobApplicationAgent/1.0 public-career-reader'}});
    if(!res.ok)throw Error('HTTP '+res.status);
    if(!/text\/html|application\/json/.test(res.headers.get('content-type')??''))throw Error('Unexpected page type');
    return {url:res.url,body:(await res.text()).replaceAll('\\/','/')};
  }
  async function validate(target) {
    const row={...target,checkedAt:new Date().toISOString(),validation:'unverified',errors:[],feeds:[]};
    const board=existing.get(target.company.toLowerCase());
    if(board)row.feeds.push(board);
    const urls=[...target.careerCandidates,'https://'+target.domain+'/'];
    for(const url of urls){
      try{
        const page=await request(url);
        const ats=[...page.body.matchAll(/https:\/\/(?:job-boards|boards)\.greenhouse\.io\/([\w-]+)|https:\/\/jobs(?:\.(eu))?\.lever\.co\/([\w-]+)|https:\/\/jobs\.ashbyhq\.com\/([\w-]+)|https:\/\/careers\.smartrecruiters\.com\/([\w-]+)/g)];
        for(const match of ats)row.feeds.push({company:target.company,provider:match[1]?'greenhouse':match[3]?(match[2]?'lever-eu':'lever'):match[4]?'ashby':'smartrecruiters',token:match[1]??match[3]??match[4]??match[5]});
        if(/career|vacanc|join (?:our|the) team|open (?:roles|positions)|job openings/i.test(page.body)){
          row.careerUrl=page.url;row.validation='career page reachable';
          const links=[...page.body.matchAll(/href=["']([^"']+)["'][^>]*>([^<]*(?:Careers|careers|Jobs|jobs|Join us)[^<]*)</g)];
          if(links.length&&url.endsWith(target.domain+'/')){
            const next=new URL(links[0][1],page.url);
            if(next.protocol==='https:'){
              row.careerUrl=next.href;
              // The next run can inspect a discovered external careers page.
              if(!target.careerCandidates.includes(next.href))target.careerCandidates.unshift(next.href);
            }
          }
          break;
        }
      }catch(error){
        row.errors.push(url+' '+error.message);
        if(/HTTP (?:403|429)/.test(error.message))break;
      }
    }
    row.feeds=[...new Map(row.feeds.map(feed=>[feed.provider+'/'+feed.token,feed])).values()];
    const validated=[];
    for(const feed of row.feeds){
      try{
        const jobs=await fetchBoard(feed);
        const london=jobs.filter(londonLocation);
        validated.push({...feed,validatedAt:row.checkedAt,londonVacancies:london.length});
        if(london.length)row.londonTeam='verified by current London or UK-remote vacancies';
      }catch(error){row.errors.push(feed.provider+'/'+feed.token+' '+error.message);}
    }
    row.feeds=validated;
    known.set(target.company,row);
    console.log(target.company+' · '+row.validation+' · '+validated.length+' feeds');
  }
  await Promise.all(Array.from({length:4},async()=>{
    while(cursor<due.length){const target=due[cursor++];await validate(target);}
  }));
  const records=targets.map(row=>known.get(row.company)??row);
  await writeFile(join(store,'discovery','employers.tmp'),JSON.stringify(records,null,2),{mode:0o600});
  await rename(join(store,'discovery','employers.tmp'),join(store,'discovery','employers.json'));
  let old={boards:[]};
  try{old=JSON.parse(await readFile(join(store,'discovery','boards.json')));}catch(e){if(e.code!=='ENOENT')throw e;}
  const boards=[...new Map([...old.boards,...records.flatMap(row=>row.feeds??[])].map(board=>[board.provider+'/'+board.token,board])).values()];
  await writeFile(join(store,'discovery','boards.json'),JSON.stringify({...old,boards}),{mode:0o600});
  return {targets:targets.length,checked:due.length,reachable:records.filter(row=>row.careerUrl).length,feeds:boards.length};
}
if(process.argv[1]===fileURLToPath(import.meta.url)) console.log(await runLocked(store,()=>validateRegistry()));

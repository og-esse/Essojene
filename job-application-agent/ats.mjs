import {httpsUrl} from './jobs.mjs';
export function externalPosting(value){
 const url=httpsUrl(value), parts=url.pathname.split('/').filter(Boolean);
 if(/^jobs(?:\.eu)?\.lever\.co$/.test(url.hostname)&&parts.length>=2&&/^[\w-]+$/.test(parts[0])&&/^[\w-]+$/.test(parts[1])){
  return {provider:'lever',url:'https://'+url.host+'/'+parts[0]+'/'+parts[1]+'/apply',id:'lever-'+parts[0]+'-'+parts[1],path:'/'+parts[0]+'/'+parts[1]+'/apply',board:parts[0],number:parts[1]};
 }
 if(url.hostname==='jobs.ashbyhq.com'&&parts.length>=2){
  return {provider:'ashby',url:url.origin+'/'+parts[0]+'/'+parts[1]+'/application',id:'ashby-'+parts[0]+'-'+parts[1],path:url.pathname,board:parts[0],number:parts[1]};
 }
 if(url.hostname==='jobs.smartrecruiters.com'&&parts.length>=2){
  return {provider:'smartrecruiters',url:url.href,id:'smartrecruiters-'+parts[0]+'-'+parts[1].split('-')[0],path:url.pathname,board:parts[0]};
 }
 if(/\.myworkdayjobs\.com$/.test(url.hostname)){
  return {provider:'workday',url:url.href,id:'workday-'+url.hostname.split('.')[0]+'-'+parts.at(-1),path:url.pathname,board:url.hostname};
 }
 return undefined;
}
export async function leverPlan(posting){
 const {chromium}=await import('playwright-core');
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const page=await browser.newPage();
 const response=await page.goto(posting.url,{waitUntil:'domcontentloaded',timeout:20000});
 if(!response?.ok())throw Error('Lever application unavailable');
 const fields=await page.locator('input,textarea,select').evaluateAll(nodes=>nodes.filter(n=>n.type!=='hidden'&&n.getClientRects().length).map(n=>({
  name:n.name,type:n.type,label:n.getAttribute('aria-label')||n.closest('li')?.querySelector('label')?.textContent||n.placeholder||n.name,
  required:n.required||n.getAttribute('aria-required')==='true'
 })));
 const reasons=fields.filter(f=>f.required&&!['name','email','phone','resume'].includes(f.name)).map(f=>'Complete '+f.label.trim());
 return {answers:[],reasons,fields};
 }finally{await browser.close();}
}
export async function fillLever(page,posting,applicant){
 const response=await page.goto(posting.url,{waitUntil:'domcontentloaded',timeout:25000});
 if(!response?.ok())throw Error('Lever application unavailable');
 for(const [name,value]of [['name',applicant.firstName+' '+applicant.lastName],['email',applicant.email],['phone',applicant.phone]]){
  const field=page.locator('[name="'+name+'"]');if(value&&await field.count()===1)await field.fill(value);
 }
 await page.locator('input[type=file][name=resume]').setInputFiles(applicant.resume);
}
export async function submitLever(page,posting,recordAttempt){
 const current=new URL(page.url()),expected=new URL(posting.url);
 if(current.origin!==expected.origin||current.pathname!==expected.pathname)throw Error('Return to the reviewed Lever application.');
 const button=page.locator('button[type=submit],button#btn-submit').filter({hasText:/submit/i});
 await button.first().click({trial:true,timeout:5000});
 const invalid=await page.locator(':invalid').count();if(invalid)throw Error('Complete required fields first.');
 await recordAttempt();
 try{
 await button.first().click();
 await page.getByText(/application (?:has been |was )?(?:successfully )?submitted|thank you for applying/i).first().waitFor({timeout:15000});
 return true;
 }catch{return false;}
}

export async function inspectExternal(posting) {
 const {chromium}=await import('playwright-core');
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage();
  const response=await page.goto(posting.url,{waitUntil:'domcontentloaded',timeout:25000});
  if(!response?.ok())throw Error('Application page HTTP '+response?.status());
  await page.locator('body').waitFor();
  const blocked=await page.getByText(/access denied|verify you are human|sign in to apply/i).count();
  if(blocked) return {answers:[],reasons:['Complete the employer login or verification in your browser.'],fields:[]};
  const fields=await page.locator('input,textarea,select').evaluateAll(nodes=>nodes.filter(node=>node.type!=='hidden'&&node.getClientRects().length).map(node=>({
    name:node.name||node.id,type:node.type,required:node.required||node.getAttribute('aria-required')==='true',
    label:node.getAttribute('aria-label')||Array.from(node.labels??[],label=>label.textContent).join(' ')||node.placeholder||'Employer field'
  })));
  return {answers:[],fields,reasons:['Review and complete the '+posting.provider+' form using the prepared PDF and standing answers.']};
 }finally{await browser.close();}
}

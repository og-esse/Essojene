let state,active;
const $=id=>document.getElementById(id);
function el(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
function stage(row){if(row.status==='applied')return 'Submitted';if(['rejected','failed','interview','offer','skipped'].includes(row.status))return row.status;if(row.approved)return 'Approved';if(row.input.length)return 'Needs input';return row.cv?'Prepared':'Discovered';}
async function load(){state=await(await fetch('/api/jobs')).json();render();if(active)show(active);}
function selected(){return [...document.querySelectorAll('input[data-job]:checked')].map(n=>n.dataset.job);}
async function action(name,ids,extra={}){
 if(!ids.length)return;
 $('feedback').textContent='Processing selected applications…';
 try{const res=await fetch('/api/action',{method:'POST',headers:{'content-type':'application/json','x-review-token':state.token},body:JSON.stringify({action:name,ids,...extra})});const body=await res.text();$('feedback').textContent=body;await load();}catch(error){$('feedback').textContent=error.message;}
}
function render(){
 $('list').replaceChildren();
 for(const row of state.rows.filter(r=>(r.job.company+' '+r.job.title).toLowerCase().includes($('search').value.toLowerCase())&&(!$('filter').value||($('filter').value==='batch'?state.batch.some(job=>job.id===r.job.id):stage(r)===$('filter').value)))){
 const card=el('div');card.className='job';const check=el('input');check.type='checkbox';check.dataset.job=row.job.id;check.setAttribute('aria-label','Select '+row.job.company+' '+row.job.title);
 const button=el('button',row.job.company+' · '+row.job.title);button.append(el('small',row.job.location+' · '+stage(row)));button.onclick=()=>show(row.job.id);card.append(check,button);$('list').append(card);
 }}
function show(id){
 active=id;const row=state.rows.find(r=>r.job.id===id);if(!row)return;
 const target=$('detail');target.replaceChildren(el('h2',row.job.company+' · '+row.job.title),el('p',row.job.location+' · '+(row.job.salary??'Salary not advertised')+' · '+stage(row)));
 const controls=el('div');controls.className='actions';
 for(const [title,name]of[['Approve this recipient','approve'],['Refresh answers','refresh'],['Skip application','reject']]){const button=el('button',title);button.onclick=()=>action(name,[id]);controls.append(button);}target.append(controls);
 const link=el('a','Open employer application');link.href=row.job.applyUrl??row.job.url;link.target='_blank';link.rel='noopener noreferrer';target.append(link);
 if(row.cv){const section=el('section');section.append(el('h3','Tailored CV'));const preview=el('iframe');preview.title='Tailored CV for '+row.job.company;preview.src='/file?id='+encodeURIComponent(id);section.append(preview);const word=el('a','Download editable Word CV');word.href='/file?kind=word&id='+encodeURIComponent(id);section.append(word);target.append(section);}
 if(row.review){const section=el('section');section.append(el('h3','Suitability and CV changes'),el('p','Focus '+row.review.focus+' · matched terms '+row.review.includedKeywords.join(', ')),el('p','Requirements to review · '+row.review.keywordsToReview.join(', ')));
 for(const change of row.review.evidence){const detail=el('details');detail.append(el('summary',change.final),el('p','Master CV'),el('p',change.source));section.append(detail);}target.append(section);}
 const answers=el('section');answers.append(el('h3','Application answers'));
 for(const answer of row.packet?.answers??[])answers.append(el('p',answer.label+' — '+answer.value));
 if(row.packet?.standingAnswers){const detail=el('details');detail.append(el('summary','Standing answers for this application'));
 for(const [key,value]of Object.entries(row.packet.standingAnswers))if(typeof value==='string')detail.append(el('p',key+' — '+value));answers.append(detail);}
 for(const question of row.input){const block=el('div');block.append(el('label',question));const edit=el('textarea');edit.setAttribute('aria-label',question);const button=el('button','Save answer and refresh');button.onclick=()=>action('answer',[id],{question,value:edit.value});block.append(edit,button);answers.append(block);}target.append(answers);
 const detail=el('details');detail.append(el('summary','Job description'),el('pre',row.job.description));target.append(detail);
}
$('search').oninput=render;$('filter').onchange=render;$('approve').onclick=()=>action('approve',selected());$('refresh').onclick=()=>action('refresh',selected());load();

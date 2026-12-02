import { spawn } from 'node:child_process';
import { basename, extname, join, resolve } from 'node:path';
import { mkdir, mkdtemp, rename, rm, stat, writeFile, copyFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hasAiInstructions, mentions } from './jobs.mjs';
import { analyseRole, reviewLanguage } from './cv-analysis.mjs';

const engine = fileURLToPath(new URL('./tailor-cv.py', import.meta.url));
const formatTemplate = fileURLToPath(new URL('./Esse Ogbaran - Design Systems Practice CV Revised.docx', import.meta.url));

function run(command, args, input = '') {
  return new Promise((fulfil, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let detail = '';
    let output = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { detail += chunk; });
    child.stdin.on('error', reject);
    child.on('error', reject);
    child.on('close', code => code === 0 ? fulfil(output) : reject(new Error(detail.trim() || `${command} exited with code ${code}.`)));
    child.stdin.end(input);
  });
}

export async function masterEvidence(source, profile) {
  const records = JSON.parse(await run('python3', [engine, '--extract', resolve(source)]));
  return records.map((record, index) => ({ ...record, id: `master-${index + 1}`,
    skills: profile.search.skills.filter(term => mentions(record.text, term)) }));
}

function filenamePart(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 70);
}

function focusFor(job) {
  for (const [type, names] of [
    ['design', ['design system', 'design systems', 'ui engineer']],
    ['ai', ['AI product', 'AI products', 'AI engineer', 'AI applications', 'Applied AI']],
    ['fullstack', ['full stack', 'product engineer']],
    ['backend', ['backend', 'back end', 'Java', 'event streaming']],
    ['react', ['React']], ['angular', ['Angular']],
  ]) {
    if (names.some(name => mentions(job.title, name))) return type;
  }
  const requirements = job.description.slice(0, 6000);
  if (mentions(requirements, 'design tokens') && ['section library', 'component library'].some(term => mentions(requirements, term))) return 'design';
  if (mentions(requirements, 'React') && !mentions(requirements, 'Angular')) return 'react';
  if (mentions(requirements, 'Angular') && !mentions(requirements, 'React')) return 'angular';
  return 'frontend';
}

export async function inspectPDF(path) {
  const output = process.platform === 'darwin'
    ? await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `function run(argv) {
        ObjC.import('PDFKit');
        const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
        return JSON.stringify({ pages: Number(pdf.pageCount), hasText: Boolean(ObjC.unwrap(pdf.string)?.trim()) });
      }`, path])
    : await run('pdfinfo', [path]);
  if (process.platform === 'darwin') return JSON.parse(output);
  const pages = Number(/^Pages:\s+(\d+)/m.exec(output)?.[1]);
  const text = await run('pdftotext', [path, '-']);
  return { pages, hasText: Boolean(text.trim()) };
}

async function officeBinary() {
  if (process.env.JOB_AGENT_SOFFICE) return process.env.JOB_AGENT_SOFFICE;
  const app = '/Applications/LibreOffice.app/Contents/MacOS/soffice';
  if (process.platform === 'darwin' && await stat(app).catch(() => undefined)) return app;
  return 'soffice';
}

export async function tailorCV(job, profile, master, directory) {
  const source = resolve(master);
  if (extname(source).toLowerCase() !== '.docx') throw new Error('Use the verified master Word CV (.docx).');
  try {
    if (!(await stat(source)).isFile()) throw new Error('The master CV must be a Word file.');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Add Esse_Ogbaran_Master_CV_Updated.docx or specify --master with the path to your verified Word CV.');
    throw error;
  }
  if ([job.title, job.company, job.location, job.description].some(hasAiInstructions)) {
    throw new Error('Review the posting for instructions aimed at AI before tailoring or submitting a CV.');
  }
  const name = [profile.name, job.company, job.title].map(filenamePart).join('_') + '_CV';
  const target = join(directory, `${name}.docx`);
  const pdfPath = join(directory, `${name}.pdf`);
  const focus = focusFor(job);
  const analysis = analyseRole(job, [...profile.search.skills, 'AWS', 'Docker', 'Kubernetes', 'Playwright', 'Figma', 'Stripe',
    'OAuth2', 'JWT', 'FastAPI', 'MCP', 'LLM', 'LLM evaluation', 'PostgreSQL', 'design tokens', 'state management', 'CI/CD'], focus);
  const focusTerms = {
    frontend: ['TypeScript', 'React', 'Angular', 'JavaScript', 'HTML5', 'CSS3', 'Storybook', 'accessibility', 'Jest', 'Cypress'],
    react: ['React', 'TypeScript', 'JavaScript', 'HTML5', 'CSS3', 'design systems', 'components', 'Storybook', 'performance', 'accessibility', 'Jest', 'Cypress'],
    angular: ['Angular', 'TypeScript', 'NgRx', 'RxJS', 'Jest', 'Cypress'],
    design: ['React', 'Angular', 'Storybook', 'accessibility', 'design systems', 'components', 'design tokens'],
    fullstack: ['Java', 'Spring Boot', 'Node.js', 'Python', 'REST APIs', 'GraphQL', 'MongoDB', 'microservices'],
    backend: ['Java', 'Spring Boot', 'REST APIs', 'microservices', 'Kafka', 'Node.js', 'Python', 'MongoDB', 'GraphQL'],
    ai: ['AI-assisted', 'AI-assisted engineering', 'agentic workflows', 'MCP', 'LLM', 'AI-DLC', 'Codex', 'prompt', 'automation', 'Python'],
  }[focus];
  const terms = Object.fromEntries(profile.search.skills.filter(term => mentions(`${job.title}\n${job.description}`, term))
    .map(term => [term, mentions(job.title, term) ? 4 : 1]));
  for (const term of focusTerms) terms[term] = (terms[term] ?? 0) + 2;
  for (const term of analysis.essential) terms[term] = (terms[term] ?? 0) + 2;
  for (const term of analysis.contexts[0]?.signals ?? []) terms[term] = (terms[term] ?? 0) + 1;
  if (analysis.theme === 'internal tools') {
    for (const term of ['AI-assisted development', 'developer tooling', 'reusable components']) terms[term] = (terms[term] ?? 0) + 3;
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(join(directory, '.render-'));
  const office = await officeBinary();
  try {
    const intermediate = join(temporary, basename(target));
    const rendered = join(temporary, basename(pdfPath));
    for (let compact = 0; compact < 3; compact++) {
      let edited = JSON.parse(await run('python3', ['-B', engine, source, intermediate],
        JSON.stringify({ formatTemplate, focus, theme: analysis.theme, compact, terms,
          commerce: analysis.contexts.some(context => context.name === 'Commerce and payments'),
          startup: analysis.contexts[0]?.name === 'Start-ups and scale-ups',
          quantitative: /\b(?:quantitative|quant developer|model serving|machine learning|data scientist)\b/i.test(job.title),
          rightToWork: profile.rightToWork ?? '' })));
      reviewLanguage(edited, job.description);
      try {
        await run(office, ['--headless', `-env:UserInstallation=${pathToFileURL(join(temporary, 'office')).href}`,
          '--convert-to', 'pdf', '--outdir', temporary, intermediate]);
      } catch (error) {
        if (error.code === 'ENOENT') throw new Error('Install LibreOffice or set JOB_AGENT_SOFFICE to enable PDF export and page checks.');
        throw error;
      }
      const renderMetrics = async () => JSON.parse(await run('/usr/bin/osascript', ['-l', 'JavaScript',
        fileURLToPath(new URL('./render-pdf.js', import.meta.url)), rendered, temporary]));
      const iterations = [];
      if (process.platform === 'darwin' && (await inspectPDF(rendered)).pages === 1) {
        for (let extra = 1; extra <= 16; extra++) {
          const metrics = await renderMetrics();
          // The template has 24pt top/bottom margins. Measure content within them.
          const utilisation = (metrics[0].top - metrics[0].bottom) / (metrics[0].pageHeight - 48);
          iterations.push({ extra: extra - 1, utilisation });
          if (utilisation >= 0.845) break;
          const previous = edited;
          await copyFile(intermediate, join(temporary, 'best.docx'));
          await copyFile(rendered, join(temporary, 'best.pdf'));
          edited = JSON.parse(await run('python3', ['-B', engine, source, intermediate], JSON.stringify({
            formatTemplate, focus, theme: analysis.theme, compact, extra, terms,
            commerce: analysis.contexts.some(context => context.name === 'Commerce and payments'),
            startup: analysis.contexts[0]?.name === 'Start-ups and scale-ups',
            quantitative: /quantitative|model serving|machine learning/i.test(job.title),
            rightToWork: profile.rightToWork ?? '' })));
          reviewLanguage(edited, job.description);
          if (edited.text === previous.text) continue;
          await rm(rendered);
          await run(office, ['--headless', '-env:UserInstallation=' + pathToFileURL(join(temporary, 'office')).href,
            '--convert-to', 'pdf', '--outdir', temporary, intermediate]);
          if ((await inspectPDF(rendered)).pages > 1) {
            edited = previous;
            await copyFile(join(temporary, 'best.docx'), intermediate);
            await copyFile(join(temporary, 'best.pdf'), rendered);
            break;
          }
        }
      }
      const { pages, hasText } = await inspectPDF(rendered);
      if (!hasText || !Number.isInteger(pages) || pages < 1) throw new Error('PDF export failed the searchable-text or page-count check.');
      if (pages === 1 || (compact === 2 && pages === 2 && edited.secondPageEvidence.length > 0)) {
        let visual = [];
        if(process.platform==='darwin'){
          visual=JSON.parse(await run('/usr/bin/osascript',['-l','JavaScript',
            fileURLToPath(new URL('./render-pdf.js',import.meta.url)),rendered,temporary]));
          if(visual.some(page=>page.words<65 || page.clipped || page.usedHeight<0.22)) {
            if(compact<2){await rm(rendered);continue;}
            throw Error('CV has a nearly empty page and requires a layout edit.');
          }
        }
        const reviewPath = join(directory, 'cv-review.json');
        const includedKeywords = analysis.keywords.filter(term => mentions(edited.text, term));
        const hyperlinks = [];
        for(const url of [...new Set(edited.hyperlinks ?? [])]){
          if(!url.startsWith('https://')) {hyperlinks.push({url,status:'manual review'});continue;}
          try{
            const response = await fetch(url,{method:'HEAD',signal:AbortSignal.timeout(8000)});
            hyperlinks.push({url,status:response.status});
            if([404,410].includes(response.status))throw Error('CV hyperlink is unavailable: '+url);
          }catch(error){
            if(error.message.startsWith('CV hyperlink'))throw error;
            hyperlinks.push({url,status:'unverified'});
          }
        }
        const review = { careerSource: source, layoutIterations: iterations, contentPolicy: 'one-page-default', formatTemplate, selection: {
            founderIncluded: edited.founderIncluded, projectsIncluded: edited.projectsIncluded, skills: edited.skills,
            compact: edited.compact, secondPageEvidence: edited.secondPageEvidence, selections: edited.selections,
          }, hyperlinks, employer: job.company, role: job.title, ...analysis, pages, includedKeywords,
          visualPages: visual.map(page=>({page:page.page,words:page.words,clipped:page.clipped,usedHeight:page.usedHeight,preview:join(directory,'page-'+page.page+'.png')})),
          visualApprovalRequired: true,
          keywordsToReview: analysis.keywords.filter(term => !includedKeywords.includes(term)),
          evidence: edited.rewrites,
          findings: [
            pages === 1 ? 'The CV fits naturally on one searchable page.' : 'A second page retains relevant independent product or technical project evidence after content reduction.',
            'The written CV passed checks for em dashes, flagged filler, repeated bullets, and copied posting sentences.',
            edited.rewrites.length ? 'Rewritten bullets are mapped to matching master CV statements.' :
              'This master did not match the verified rewrite recipes. Review the original bullets manually.',
          ] };
        await writeFile(join(temporary, 'cv-review.json'), JSON.stringify(review, null, 2), { mode: 0o600 });
        for(const page of visual) await rename(page.preview,join(directory,'page-'+page.page+'.png'));
        await rename(intermediate, target);
        await rename(rendered, pdfPath);
        await rename(join(temporary, 'cv-review.json'), reviewPath);
        return { docx: target, pdf: pdfPath, pages, focus, review: reviewPath };
      }
      await rm(rendered);
    }
    throw new Error('The CV still needs a content edit to fit one page, or a justified second page.');
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

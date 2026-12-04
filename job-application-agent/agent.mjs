import {validateRegistry} from './registry.mjs';
import {runLocked, londonLocation, discoverEmployers, duplicateKey, conversionReport, resilientFetch} from './operations.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { applicationPlan, greenhousePosting, loadApplicant, reviewApplications } from './apply.mjs';
import { answerKeys, answerValue, questionLabel } from './answers.mjs';
import { masterEvidence, tailorCV } from './cv.mjs';
import { hasCurrentRoleAlignment } from './cv-analysis.mjs';
import { buildDraft } from './drafts.mjs';
import { advertisedSalary, assess, fetchBoard, hasAiInstructions, httpsUrl, jobArrangement, jobBoardName, jobBoardPosting, normalize } from './jobs.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const store = resolve(process.env.JOB_AGENT_DIR || join(here, '.applications'));
const masterCV = join(here, 'Esse_Ogbaran_Master_CV_Updated.docx');
const statuses = ['shortlisted', 'applied', 'interview', 'offer', 'rejected', 'skipped', 'failed'];
const help = `Job application agent

  scan                                  Find and rank jobs from configured boards
  run [--limit 3] [--ai]                 Scan and draft the best new matches
  list                                  Show saved jobs and their status
  import --title TITLE --company NAME --url URL --description FILE [--location LOCATION] [--apply-url URL]
  draft JOB_ID [--ai]                    Save resume bullets and a cover letter
  refresh-cvs                            Regenerate pending tailored CVs and their review packets
  cv JOB_ID [--master FILE] [--ai]        Tailor Word/PDF CVs, prioritising one readable page
  apply JOB_ID [JOB_ID ...]               Submit reviewed Greenhouse applications or show manual apply links
  daily [--limit 15] [--master FILE] [--submit] [--ai] [--ai-cv]
                                         Find roles, tailor CVs, and save the daily report
  tracker                                Export the application tracker as JSON
  review [JOB_ID ...]                    Refresh these packets and write the combined review queue
  approve JOB_ID [JOB_ID ...]             Approve complete review packets for these recipients
  answers                                Show the private standing answers
  answer KEY VALUE                       Save a standing answer for future applications
  answer-question COMPANY QUESTION VALUE Save a confirmed answer for this exact employer question
  sources                                List automatic feeds and other career sites
  annotate JOB_ID [--notes TEXT] [--recruiter CONTACT] [--follow-up YYYY-MM-DD]
  status JOB_ID STATUS                   ${statuses.join(', ')}

  --profile FILE                         Use a different candidate profile for any command
  --ai                                   Use OpenAI to draft. Default drafting runs locally.
  --apply-url URL                        Save the direct employer application link when importing a posting
  --applicant FILE                       Use a different local applicant file for apply
  --auto                                 Submit eligible standard forms using their tailored CVs
  --cover-letter FILE                    Attach a reviewed cover letter for one job`;

async function optional(read) {
  try {
    return await read();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function loadProfile(path) {
  const profile = path ? await readJson(path) :
    (await optional(() => readJson(join(here, 'profile.local.json')))) ?? await readJson(join(here, 'profile.json'));
  const text = value => typeof value === 'string' && Boolean(value.trim());
  const terms = values => Array.isArray(values) && values.every(value => text(value) && normalize(value));
  const search = profile?.search;
  if (!text(profile?.name) || !search || !['titles', 'excludeTitles', 'locations', 'skills'].every(key => terms(search[key])) ||
      !Array.isArray(search.boards) || !search.boards.every(board => text(board?.provider) && text(board?.token) && text(board?.company)) ||
      !Array.isArray(profile.evidence) || !profile.evidence.length || !profile.evidence.every(fact =>
        text(fact?.id) && text(fact.role) && text(fact.text) && terms(fact.skills)) ||
      new Set(profile.evidence.map(fact => fact.id)).size !== profile.evidence.length) {
    throw new Error('Invalid profile. Use profile.json as the template and give each evidence item a unique ID.');
  }
  return profile;
}

async function withMasterEvidence(profile, source, issues) {
  if (!await optional(() => stat(source))) throw new Error('Provide the verified master Word CV before drafting applications.');
  const evidence = await masterEvidence(source, profile);
  if (!evidence.length) {
    const message = 'No verified experience bullets could be read from the master CV. Cover letters need review.';
    if (issues) issues.push(message);
    else throw new Error(message);
  }
  return { ...profile, evidence };
}

function jobPath(id, file) {
  if (!/^[a-z\d][\w-]*$/i.test(id)) throw new Error('Invalid job ID.');
  return join(store, id, file);
}

async function save(id, file, content, { replace = true } = {}) {
  const target = jobPath(id, file);
  const directory = join(store, id);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, randomUUID());
  try {
    await writeFile(temporary, content, { mode: 0o600 });
    if (replace) await rename(temporary, target);
    else await link(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function savedJob(id) {
  const job = await optional(() => readJson(jobPath(id, 'job.json')));
  if (!job) throw new Error(`Job ${id} was not found. Run list to see saved IDs.`);
  return job;
}

function applicationId(job) {
  return greenhousePosting(job.applyUrl ?? job.url)?.id ?? job.id;
}

async function applicationState(job) {
  const id = applicationId(job);
  const [status, attempt] = await Promise.all([
    optional(() => readJson(jobPath(id, 'status.json'))),
    optional(() => stat(jobPath(id, 'submission-attempt.json'))),
  ]);
  const previous = status ?? (id === job.id ? undefined : await optional(() => readJson(jobPath(job.id, 'status.json'))));
  return { ...previous, status: previous?.status ?? 'shortlisted', attempted: Boolean(attempt) };
}

async function summary(job, profile) {
  const [state, draft] = await Promise.all([
    applicationState(job),
    optional(() => stat(jobPath(job.id, 'draft.md'))),
  ]);
  return { job, ...assess(job, profile.search), ...state, drafted: Boolean(draft) };
}

function printJobs(jobs) {
  if (!jobs.length) console.log('No jobs to show.');
  for (const { job, score, skills, status, attempted, drafted } of jobs) {
    const label = status === 'shortlisted' && attempted ? 'submission unconfirmed' : status;
    console.log(`${job.id}  ${job.title} · ${job.company} · ${job.location}`);
    console.log(`  ${label}${drafted ? ' / draft saved' : ''} · score ${score}${skills.length ? ` · ${skills.join(', ')}` : ''}\n  ${job.url}`);
    if (job.applyUrl) console.log(`  Employer application: ${job.applyUrl}`);
  }
}

function rank(jobs) {
  return jobs.sort((left, right) => right.score - left.score || left.job.id.localeCompare(right.job.id));
}

async function scan(profile, issues = []) {
  const registry = await optional(() => readJson(jobPath('discovery', 'boards.json')));
  const discovery = await discoverEmployers([...(registry?.boards ?? []), ...profile.search.boards], profile.search.discoverySeeds ?? []);
  await save('discovery', 'boards.json', JSON.stringify(discovery));
  issues.push(...discovery.failures);
  const boards = discovery.boards;
  if (!boards.length) throw new Error('Add at least one board to search.boards.');
  const results = await Promise.allSettled(boards.map(board => fetchBoard(board)));
  const jobs = new Map();
  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') {
      const detail = result.reason.cause?.code || result.reason.message;
      const message = `${boards[index].company} board unavailable (${detail}).`;
      issues.push(message);
      console.error(message);
      continue;
    }
    for (const job of result.value) {
      if (assess(job, profile.search, { scoreIneligible: false }).eligible) jobs.set(job.id, job);
    }
  }
  if (results.every(result => result.status === 'rejected')) throw new Error('No configured boards could be reached.');
  const saved = [];
  const lastSeen = new Date().toISOString();
  for (const job of jobs.values()) {
    const previous = await optional(() => readJson(jobPath(job.id, 'job.json')));
    const record = { ...job, firstSeen: previous?.firstSeen ?? previous?.lastSeen ?? lastSeen, lastSeen };
    await save(job.id, 'job.json', JSON.stringify(record));
    saved.push(await summary(record, profile));
  }
  return rank(saved);
}

async function importJob(values) {
  const { title, company, url, description, location = 'Unspecified', salary, arrangement } = values;
  if (![title, company, url, description, location].every(value => value?.trim())) {
    throw new Error('Provide --title, --company, --url and a --description text file.');
  }
  const sourceUrl = httpsUrl(url);
  const boardPosting = jobBoardPosting(sourceUrl);
  const posting = boardPosting?.url ?? sourceUrl;
  posting.hash = '';
  for (const key of [...posting.searchParams.keys()]) {
    if (key.toLowerCase().startsWith('utm_')) posting.searchParams.delete(key);
  }
  posting.searchParams.sort();
  let text;
  if (description === '-') {
    process.stdin.setEncoding('utf8');
    text = '';
    for await (const chunk of process.stdin) text += chunk;
  } else {
    text = await readFile(description, 'utf8');
  }
  text = text.trim();
  if (!text) throw new Error('The job description file is empty.');
  const id = boardPosting?.id ?? greenhousePosting(posting.href)?.id ??
    `manual-${createHash('sha256').update(posting.href).digest('hex').slice(0, 16)}`;
  const previous = await optional(() => readJson(jobPath(id, 'job.json')));
  const destination = values['apply-url'] === undefined ? previous?.applyUrl : httpsUrl(values['apply-url']).href;
  const applyUrl = destination === posting.href ? undefined : destination;
  const postedAt = values['posted-at'] ? dateInput(values['posted-at']) : previous?.postedAt;
  const lastSeen = new Date().toISOString();
  await save(id, 'job.json', JSON.stringify({ id, title: title.trim(), company: company.trim(),
    location: location.trim(), url: posting.href, applyUrl, description: text, postedAt,
    salary: salary ?? previous?.salary ?? advertisedSalary(text), arrangement: arrangement ?? previous?.arrangement ?? jobArrangement(location),
    firstSeen: previous?.firstSeen ?? previous?.lastSeen ?? lastSeen, lastSeen }));
  return id;
}

async function aiOptions(useAI, { allowCodex = false } = {}) {
  if (!useAI) return undefined;
  if (!process.env.OPENAI_API_KEY) {
    const dotenvPath = join(here, '..', 'ai-server', '.env');
    await optional(() => process.loadEnvFile(dotenvPath));
  }
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey && !allowCodex) throw new Error('Set OPENAI_API_KEY or configure it in ai-server/.env to use --ai.');
  return { apiKey, model: process.env.JOB_AGENT_MODEL || 'gpt-4o-mini' };
}

async function saveDraft(job, profile, options, file = 'draft.md') {
  const path = jobPath(job.id, file);
  if (!(await optional(() => stat(path)))) {
    const draft = await buildDraft(job, profile, options);
    try {
      await save(job.id, file, draft, { replace: false });
      console.log(`Draft saved at ${path}`);
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  console.log(`Existing draft at ${path}`);
}

function cvDraftFile(job, cv) {
  return join(relative(jobPath(job.id, ''), dirname(cv.docx)), 'draft.md');
}

async function writeStatus(id, status, resume) {
  const previous = await optional(() => readJson(jobPath(id, 'status.json')));
  const updatedAt = new Date().toISOString();
  const interviewAt = ['interview', 'offer'].includes(status) ? previous?.interviewAt ?? updatedAt : previous?.interviewAt;
  const dateApplied = status === 'applied' ? previous?.dateApplied ?? updatedAt : previous?.dateApplied;
  await save(id, 'status.json', JSON.stringify({ status, updatedAt, dateApplied, interviewAt, resumeUsed: resume ?? previous?.resumeUsed }));
}

async function applyJobs(ids, values) {
  if (values['cover-letter'] && ids.length !== 1) throw new Error('--cover-letter requires a single job ID.');
  if (values.auto && values['cover-letter']) throw new Error('Review and send custom cover letters interactively.');
  const applicantPath = values.applicant ?? join(here, 'applicant.local.json');
  const rawApplicant = await optional(() => readJson(applicantPath));
  const standing = await standingAnswers();
  const jobs = new Map();
  for (const id of new Set(ids)) {
    const job = await optional(() => readJson(jobPath(id, 'job.json')));
    if (!job) {
      console.error(`${id}: job was not found. Continuing with the rest of the batch.`);
      continue;
    }
    const { status, attempted } = await applicationState(job);
    if (status !== 'shortlisted' || attempted) {
      console.log(`${id}: skipped (${status === 'shortlisted' ? 'submission unconfirmed' : status}).`);
      continue;
    }
    const duplicates = (await savedJobs()).filter(other => other.id !== job.id &&
      (duplicateKey(other) === duplicateKey(job) || (normalize(other.company) === normalize(job.company) && normalize(other.title) === normalize(job.title))));
    let alreadyApplied = false;
    for (const other of duplicates) {
      const state = await applicationState(other);
      if (state.attempted || state.dateApplied) alreadyApplied = true;
    }
    if (alreadyApplied) { await flagInput(job, ['An application or submission attempt exists through another source.']); continue; }
    const destination = job.applyUrl ?? job.url;
    const posting = greenhousePosting(destination);
    if (!posting) {
      const site = jobBoardName(httpsUrl(destination)) ?? 'the employer site';
      console.log(`${id}: complete the application on ${site}: ${destination}`);
      console.log(`After submitting, run status ${id} applied.`);
      if (values.auto) await flagInput(job, [`Complete the application on ${site}.`]);
      continue;
    }
    if(posting.provider && posting.provider!=='lever'){
      await flagInput(job,['Complete '+posting.provider+' at '+destination+' using the prepared PDF and answers.']);
      continue;
    }
    const cv = await optional(() => readJson(jobPath(id, 'cv.json')));
    if (!await validCV(job, cv)) {
      await flagInput(job, ['Create a verified, tailored PDF with the cv command before applying.']);
      continue;
    }
    if (values.auto && !suitable(job, values.profileData)) {
      await flagInput(job, ['Review the role’s suitability before submission.']);
      continue;
    }
    let packet;
    try {
      packet = await prepareReview(job, cv, rawApplicant, standing);
    } catch (error) {
      await flagInput(job, [error.message]);
      if (values.auto) continue;
    }
    if (values.auto && (packet?.reasons.length || !await approved(job, packet))) {
      console.log(`${id}: awaiting input or recipient approval.`);
      continue;
    }
    if (!jobs.has(posting.id)) jobs.set(posting.id, { job, posting, resume: cv.pdf, answers: packet?.answers, approval: packet?.fingerprint });
  }
  if (!jobs.size) return;
  const prepare = [...jobs.values()];
  const applicant = await loadApplicant(applicantPath, prepare[0].resume, values['cover-letter']);
  await reviewApplications(jobs.values(), applicant, {
    automatic: values.auto,
    needsInput: flagInput,
    async recordAttempt(job, posting, fingerprint) {
      if ((await applicationState(job)).status !== 'shortlisted') throw new Error('This job is no longer shortlisted. Skip to continue.');
      if (values.auto) {
        const [packet, cv, currentAnswers, currentApplicant] = await Promise.all([
          optional(() => readJson(jobPath(job.id, 'review.json'))), optional(() => readJson(jobPath(job.id, 'cv.json'))),
          standingAnswers(), readJson(applicantPath),
        ]);
        if (packet?.fingerprint !== fingerprint || !await approved(job, packet) || cv?.pdfHash !== packet.pdfHash ||
            !await validCV(job, cv) || JSON.stringify(packet.standing) !== JSON.stringify(currentAnswers) ||
            JSON.stringify(packet.contact) !== JSON.stringify(contactDetails(currentApplicant))) {
          throw new Error('Recipient approval no longer matches this application.');
        }
      }
      try {
        await save(posting.id, 'submission-attempt.json', JSON.stringify({ attemptedAt: new Date().toISOString() }), { replace: false });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        throw new Error('A submission was already attempted for this job. Skip to continue.');
      }
    },
    recordSuccess: async (posting, resume) => {
      await save(posting.id, 'confirmation.json', JSON.stringify({confirmedAt: new Date().toISOString(), url: posting.provider==='lever' ? posting.url : posting.url + '/confirmation', resume}));
      await writeStatus(posting.id, 'applied', resume);
    },
  });
}

function dateInput(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) {
    throw new Error('Use a real date in YYYY-MM-DD format.');
  }
  return day;
}

async function savedJobs() {
  const entries = (await optional(() => readdir(store, { withFileTypes: true }))) ?? [];
  const jobs = await Promise.all(entries.filter(entry => entry.isDirectory() && /^[a-z\d][\w-]*$/i.test(entry.name))
    .map(entry => optional(() => readJson(jobPath(entry.name, 'job.json')))));
  return jobs.filter(Boolean);
}

function postingHash(job) {
  return createHash('sha256').update(JSON.stringify([job.title, job.company, job.location, job.description])).digest('hex');
}

function suitable(job, profile) {
  const rating = assess(job, profile.search);
  return rating.eligible && rating.score >= 28 && rating.skills.length >= 2 && Boolean(job.description.trim()) &&
    ![job.title, job.company, job.location, job.description].some(hasAiInstructions);
}

async function validCV(job, cv, requireReview = true) {
  if (!cv || cv.postingHash !== postingHash(job) || ![1, 2].includes(cv.pages) || !cv.pdf ||
      (requireReview && (!cv.review || !await optional(() => stat(cv.review))))) return false;
  const review = cv.review && await optional(() => readJson(cv.review));
  if (!hasCurrentRoleAlignment(job, review)) return false;
  const bytes = await optional(() => readFile(cv.pdf));
  if(cv.docxHash){const word=await optional(()=>readFile(cv.docx));if(!word||createHash('sha256').update(word).digest('hex')!==cv.docxHash)return false;}
  return Boolean(bytes && createHash('sha256').update(bytes).digest('hex') === cv.pdfHash);
}

async function makeCV(job, profile, source = masterCV, ai) {
  const master = await optional(() => readFile(source));
  if (!master) throw new Error('Add Esse_Ogbaran_Master_CV_Updated.docx or specify --master with the path to your verified Word CV.');
  const generators = await Promise.all(['cv.mjs', 'cv-analysis.mjs', 'ats-bullets.mjs', 'cv_editor.py', 'resume_coach.py', 'tailor-cv.py', 'render-pdf.js', 'Esse Ogbaran - Design Systems Practice CV Revised.docx'].map(file => readFile(join(here, file))));
  const hash = createHash('sha256').update(master);
  for (const generator of generators) hash.update(generator);
  const inputFingerprint = hash.update(postingHash(job)).update(JSON.stringify([job.url, profile.name, profile.rightToWork, profile.search.skills])).digest('hex');
  const fingerprint = createHash('sha256').update(JSON.stringify([inputFingerprint, ai?.model])).digest('hex');
  const earlier = await optional(() => readJson(jobPath(job.id, 'cv.json')));
  const sameInput = earlier?.inputFingerprint === inputFingerprint;
  if (sameInput && (!ai || earlier.model === ai.model) && await validCV(job, earlier) && await optional(() => stat(earlier.docx))) return earlier;
  const directory = jobPath(job.id, join('cv', fingerprint.slice(0, 12)));
  const cv = await tailorCV(job, profile, source, directory, ai);
  const pdfHash = createHash('sha256').update(await readFile(cv.pdf)).digest('hex');
  const docxHash = createHash('sha256').update(await readFile(cv.docx)).digest('hex');
  const record = { ...cv, createdAt: new Date().toISOString(), postingHash: postingHash(job), inputFingerprint, fingerprint, model: ai?.model, pdfHash, docxHash };
  await save(job.id, 'cv.json', JSON.stringify(record));
  return record;
}

async function flagInput(job, reasons) {
  await save(job.id, 'input.json', JSON.stringify({ reasons, updatedAt: new Date().toISOString() }));
  console.log(`${job.id}: needs input.`);
}

async function standingAnswers() {
  const record = await optional(() => readJson(jobPath('approved-answers', 'profile.json')));
  const answers = Object.fromEntries(answerKeys.filter(key => typeof record?.[key] === 'string')
    .map(key => [key, answerValue(key, record[key])]));
  if (Array.isArray(record?.employerAnswers)) answers.employerAnswers = record.employerAnswers.filter(item =>
    typeof item?.employer === 'string' && typeof item?.question === 'string' && typeof item?.value === 'string');
  return answers;
}

function contactDetails(source) {
  const keys = ['firstName', 'lastName', 'email', 'phone', 'preferredName', 'linkedIn', 'portfolio', 'github'];
  return Object.fromEntries(keys.filter(key => typeof source?.[key] === 'string' && source[key].trim())
    .map(key => [key, source[key].trim()]));
}

async function prepareReview(job, cv, applicant, standing) {
  const destination = job.applyUrl ?? job.url;
  const posting = greenhousePosting(destination);
  const contact = contactDetails(applicant);
  const { answers, reasons } = posting ? await applicationPlan(posting, contact, standing, job.company) :
    { answers: [], reasons: [`Open the employer application at ${destination} to review its questions.`] };
  if (!contact.firstName || !contact.lastName || !contact.email) reasons.push('Add the verified applicant name and email.');
  const active = await resilientFetch(destination, {signal: AbortSignal.timeout(12000)});
  if (!active.ok) throw new Error('Vacancy link could not be verified (HTTP ' + active.status + ').');
  if (!londonLocation(job)) throw new Error('The job is outside the London and UK-remote search.');
  const cvRecord = JSON.parse(await readFile(cv.review));
  if (cvRecord.employer !== job.company || cvRecord.role !== job.title) throw new Error('CV role or employer mismatch.');
  const core = { job: job.id, employer: job.company, role: job.title, location: job.location, destination,
    pdf: cv.pdf, pdfHash: cv.pdfHash, contact, answers, reasons, supported: Boolean(posting && (!posting.provider || posting.provider==='lever')) };
  const fingerprint = createHash('sha256').update(JSON.stringify(core)).digest('hex');
  const packet = { ...core, standingAnswers: standing, word: cv.docx, cvReview: cv.review, fingerprint, standing, preparedAt: new Date().toISOString() };
  await save(job.id, 'review.json', JSON.stringify(packet));
  await save(job.id, 'input.json', JSON.stringify({ reasons, updatedAt: packet.preparedAt }));
  return packet;
}

async function approved(job, packet) {
  if (!packet?.fingerprint) return false;
  const approval = await optional(() => readJson(jobPath(job.id, 'approval.json')));
  return approval?.fingerprint === packet.fingerprint;
}

async function writeReviewQueue(profile) {
  const search = (profile ?? await loadProfile()).search;
  const packets = [];
  for (const job of await savedJobs()) {
    if (!assess(job, search, { scoreIneligible: false }).eligible) continue;
    const state = await applicationState(job);
    if (state.status !== 'shortlisted' || state.attempted) continue;
    const packet = await optional(() => readJson(jobPath(job.id, 'review.json')));
    if (!packet) continue;
    const [input, cv] = await Promise.all(['input.json', 'cv.json'].map(file => optional(() => readJson(jobPath(job.id, file)))));
    const reasons = [...(input?.reasons ?? packet.reasons)];
    if (!cv || !await validCV(job, cv, false)) continue;
    if (cv.pdfHash !== packet.pdfHash || !cv.review) reasons.push('Refresh this packet before approval to use the current CV and writing review.');
    packets.push({ ...packet, reasons, approved: await approved(job, packet) });
  }
  const lines = ['# Application review queue', '', `Applications awaiting a decision: ${packets.length}.`, ''];
  for (const packet of packets) {
    lines.push(`## ${packet.employer} — ${packet.role}`, '',
      `Job ID ${packet.job} · ${packet.location}`, '',
      `[Employer application](<${packet.destination}>) · [Tailored PDF](<${packet.pdf}>) · [Editable Word CV](<${packet.word}>)`, '',
      ...(packet.cvReview ? [`[CV analysis and evidence](<${packet.cvReview}>)`, ''] : []),
      packet.reasons.length ? '**Needs input**' : packet.approved ? '**Approved**' : '**Ready for recipient approval**', '',
      '**Contact details to use**', '', ...Object.entries(packet.contact).map(([key, value]) => `- ${key} — ${value}`), '',
      '**Proposed screening answers**', '',
      ...(packet.answers.length ? packet.answers.map(answer => `- ${answer.label} — ${answer.value}`) : ['- No screening answers could be prepared for this form.']), '');
    if (packet.reasons.length) lines.push('**Review or answer**', '', ...packet.reasons.map(reason => `- ${reason}`), '');
  }
  await save('review', 'queue.md', lines.join('\n'));
  await save('review', 'queue.json', JSON.stringify(packets, null, 2));
  return jobPath('review', 'queue.md');
}

async function approvePackets(ids) {
  const standing = await standingAnswers();
  for (const id of new Set(ids)) {
    const job = await optional(() => readJson(jobPath(id, 'job.json')));
    if (!job) {
      console.error(`${id}: job was not found.`);
      continue;
    }
    const state = await applicationState(job);
    const [packet, cv, input] = await Promise.all(['review.json', 'cv.json', 'input.json'].map(file => optional(() => readJson(jobPath(id, file)))));
    if (state.status !== 'shortlisted' || state.attempted || !packet?.supported || packet.reasons.length || input?.reasons?.length ||
        JSON.stringify(packet.standing) !== JSON.stringify(standing) || cv?.pdfHash !== packet.pdfHash || !await validCV(job, cv)) {
      console.error(`${id}: approval needs a current, complete application packet.`);
      continue;
    }
    await save(id, 'approval.json', JSON.stringify({ fingerprint: packet.fingerprint, approvedAt: new Date().toISOString() }));
    console.log(`${id}: recipient approval recorded.`);
  }
  console.log(await writeReviewQueue());
}

async function refreshReview(ids, applicantPath = join(here, 'applicant.local.json')) {
  const [applicant, standing] = await Promise.all([
    optional(() => readJson(applicantPath)), standingAnswers(),
  ]);
  for (const id of new Set(ids)) {
    try {
      const job = await savedJob(id);
      const cv = await optional(() => readJson(jobPath(id, 'cv.json')));
      if (!await validCV(job, cv)) throw new Error('A current, verified PDF is required.');
      await prepareReview(job, cv, applicant, standing);
    } catch (error) {
      console.error(`${id}: ${error.message}`);
    }
  }
  console.log(await writeReviewQueue());
}

async function tracker(profile) {
  const jobs = rank(await Promise.all((await savedJobs()).map(job => summary(job, profile))));
  return Promise.all(jobs.map(async ({ job, eligible, score, status, attempted, dateApplied, resumeUsed, interviewAt }) => {
    const [cv, notes, input] = await Promise.all(['cv.json', 'notes.json', 'input.json'].map(file => optional(() => readJson(jobPath(job.id, file)))));
    return { id: job.id, applicationId: applicationId(job), company: job.company, title: job.title, url: job.url, applicationUrl: job.applyUrl ?? job.url,
      location: job.location, arrangement: job.arrangement ?? jobArrangement(job.location) ?? null,
      salary: job.salary ?? null, postedAt: job.postedAt ?? null, dateApplied: dateApplied ?? null,
      firstSeen: job.firstSeen ?? job.lastSeen, lastSeen: job.lastSeen, cvVersion: cv?.docx ?? null, cvPdf: cv?.pdf ?? null,
      cvCreatedAt: cv?.createdAt ?? null, cvUsed: resumeUsed ?? null, score, targetMatch: eligible, interviewAt, source: job.id.split('-')[0],
      industry: (await optional(() => readJson(cv?.review ?? '/nonexistent')))?.contexts?.map(item => item.name) ?? [],
      technology: assess(job, profile.search).skills, positioning: cv?.focus ?? 'Unknown', seniority: /senior|staff|principal|junior/i.exec(job.title)?.[0] ?? 'mid or unspecified',
      status: status === 'shortlisted' && attempted ? 'submission unconfirmed' : status,
      recruiter: notes?.recruiter ?? null, followUp: notes?.followUp ?? null, notes: notes?.notes ?? null,
      requiredActions: status === 'shortlisted' ? input?.reasons ?? [] : [],
    };
  }));
}

const reportDay = date => new Intl.DateTimeFormat('sv-SE', { timeZone: process.env.JOB_AGENT_TIME_ZONE || 'America/Toronto' }).format(new Date(date));

async function daily(profile, values, limit) {
  const issues = [];
  console.log('Checking configured employer sources…');
  try { await validateRegistry({limit:12}); } catch(error) { issues.push('Registry validation: '+error.message); }
  const date = reportDay(Date.now());
  let scanned = [];
  try {
    console.log('Searching job boards…');
    scanned = await scan(profile, issues);
  } catch (error) {
    issues.push(error.message);
  }
  const source = values.master ?? masterCV;
  const candidates = new Map(scanned.map(item => [item.job.id, item]));
  for (const job of await savedJobs()) {
    if (/^(greenhouse|lever|ashby)-/.test(job.id) || candidates.has(job.id)) continue;
    if (Date.now() - Date.parse(job.lastSeen) > 7 * 86_400_000) continue;
    const item = await summary(job, profile);
    if (item.eligible) candidates.set(job.id, item);
  }
  const pending = rank([...candidates.values()]).filter(item => item.status === 'shortlisted' && !item.attempted && suitable(item.job, profile));
  const queued = [];
  if (!await optional(() => stat(source))) {
    issues.push('The verified master Word CV is missing. Add Esse_Ogbaran_Master_CV_Updated.docx or use --master.');
  } else {
    const ai = await aiOptions(values.ai || values['ai-cv'], { allowCodex: true }).catch(error => { issues.push(error.message); return undefined; });
    if (values.ai && !ai?.apiKey) issues.push('Cover letter drafting uses local templates because OPENAI_API_KEY is missing.');
    const localApplicant = await optional(() => readJson(values.applicant ?? join(here, 'applicant.local.json'))).catch(error => {
      issues.push(`Applicant settings could not be read: ${error.message}`);
      return undefined;
    });
    const draftingProfile = await withMasterEvidence(profile, source, issues).catch(error => {
      issues.push(error.message);
      return { ...profile, evidence: [] };
    });
    const standing = await standingAnswers();
    const fresh = [];
    const recheck = [];
    for (const { job } of pending) {
      const packet = await optional(() => readJson(jobPath(job.id, 'review.json')));
      const cv = packet && await optional(() => readJson(jobPath(job.id, 'cv.json')));
      if (!packet) fresh.push(job);
      else if (!cv?.review || (values['ai-cv'] && !cv.model) ||
          JSON.stringify(packet.standing) !== JSON.stringify(standing) ||
          Date.now() - Date.parse(packet.preparedAt) >= 86_400_000 ||
          (values.submit && await approved(job, packet))) recheck.push(job);
    }
    let prepared = 0;
    for (const job of [...fresh, ...recheck]) {
      if (prepared >= limit || (values['ai-cv'] && !ai)) break;
      try {
        console.log(`Preparing ${job.title} at ${job.company} (${prepared}/${limit} complete)…`);
        const cv = await makeCV(job, profile, source, ai);
        if (draftingProfile.evidence.length) await saveDraft(job, draftingProfile, values.ai && ai?.apiKey && !ai.apiUnavailable ? ai : undefined, cvDraftFile(job, cv));
        const packet = await prepareReview(job, cv, localApplicant, standing);
        prepared++;
        if (!packet.reasons.length && await approved(job, packet)) queued.push(job.id);
      } catch (error) {
        issues.push(`${job.id}: ${error.message}`);
        await flagInput(job, [error.message]);
        if (error.providerUnavailable || (ai && [401, 403, 429].includes(error.status))) break;
      }
    }
  }
  if (values.submit && queued.length) {
    try {
      const appliedToday = new Set((await tracker(profile)).filter(row => row.dateApplied && reportDay(row.dateApplied) === date)
        .map(row => row.applicationId));
      await applyJobs(queued.slice(0, Math.max(0, limit - appliedToday.size)), { ...values, auto: true, profileData: profile });
    } catch (error) {
      issues.push(error.message);
    }
  }
  const records = await tracker(profile);
  const today = field => records.filter(row => row[field] && reportDay(row[field]) === date);
  const submitted = new Set(today('dateApplied').map(row => row.applicationId));
  const produced = today('cvCreatedAt');
  const outstanding = records.filter(row => row.targetMatch && ['shortlisted', 'submission unconfirmed'].includes(row.status));
  const needsInput = outstanding.filter(row => row.requiredActions.length || row.status === 'submission unconfirmed');
  const reviewPath = await writeReviewQueue(profile);
  await dashboard(profile);
  const lines = [`# Job search for ${date}`, '',
    `- New relevant roles discovered: ${today('firstSeen').filter(row => row.targetMatch).length}.`,
    `- Confirmed submissions: ${submitted.size}.`,
    `- Tailored Word CVs created: ${produced.length}.`,
    `- Outstanding applications: ${outstanding.length}.`,
    `- Applications requiring input: ${needsInput.length}.`,
    `- Applications awaiting recipient approval: ${(await optional(() => readJson(jobPath('review','queue.json'))) ?? []).filter(row => !row.approved && !row.reasons.length).length}.`, '', '[Combined application review](../review/queue.md)', '', '## Promising opportunities', '',
    ...pending.slice(0, 5).map(({ job, score }) => `- ${job.title} at ${job.company} (${job.location}, score ${score}) · ${job.url}`),
    '', '## Input needed', '', ...needsInput.map(row => `- ${row.id} ${row.title} at ${row.company}. ${row.requiredActions.join(' ') || row.status}`),
    '', '## Blockers', '', ...issues.map(issue => `- ${issue}`), ''];
  const file = `${date}.md`;
  await save('reports', file, lines.join('\n'));
  console.log(lines.join('\n'));
  console.log(`Report saved at ${jobPath('reports', file)}`);
  console.log(`Review saved at ${reviewPath}`);
}

async function dashboard(profile) {
  const rows = await tracker(profile);
  const counts = {};
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
  const followups = rows.filter(row => row.status === 'applied' && row.dateApplied &&
    Date.now() - Date.parse(row.dateApplied) >= 7 * 86400000);
  const outreach = [];
  for (const row of rows.filter(row => row.recruiter && row.targetMatch)) {
    const job = await savedJob(row.id);
    const cv = await optional(() => readJson(jobPath(row.id, 'cv.json')));
    const review = cv?.review ? await optional(() => readJson(cv.review)) : undefined;
    const example = review?.evidence?.[0]?.final;
    if (example) outreach.push({employer: row.company, role: row.title, contact: row.recruiter,
      message: 'Hello, I’m interested in the ' + row.title + ' role at ' + row.company + '. ' + example +
        ' I’d welcome a conversation about the team.', approvalRequired: true});
  }
  const messages = followups.map(row => ({job: row.id, employer: row.company,
    overdue: Date.now() - Date.parse(row.dateApplied) > 14 * 86400000,
    message: 'Hello, I applied for the ' + row.title + ' role at ' + row.company +
      ' on ' + row.dateApplied.slice(0,10) + '. I’m checking whether there is an update on the application. Thank you for your time.',
    approvalRequired: true}));
  const data = {generatedAt: new Date().toISOString(), discovered: rows.length,
    shortlisted: rows.filter(row => row.targetMatch && row.status === 'shortlisted').length,
    cvsPrepared: rows.filter(row => row.cvPdf).length, statuses: counts,
    awaitingInput: rows.filter(row => row.requiredActions.length).length,
    followups: messages, outreach, conversion: conversionReport(rows)};
  await save('reports', 'dashboard.json', JSON.stringify(data, null, 2));
  const lines = ['# Application dashboard', '', 'Discovered jobs ' + data.discovered,
    'Relevant shortlisted jobs ' + data.shortlisted, 'CVs prepared ' + data.cvsPrepared, '',
    ...Object.entries(counts).map(([key,value]) => '- ' + key + ' — ' + value), '',
    '## Follow-ups awaiting approval', '', ...messages.map(row => '- ' + row.employer + ' — ' + row.message),
    '', '## Outreach awaiting approval', '', ...outreach.map(row => '- ' + row.employer + ' — ' + row.message),
    '', '[Review applications](../review/queue.md)', ''];
  await save('reports', 'dashboard.md', lines.join('\n'));
  return jobPath('reports', 'dashboard.md');
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || command === 'help') {
    console.log(help);
    return;
  }
  const commandOptions = {
    scan: [], run: ['limit', 'ai'], list: [], import: ['title', 'company', 'url', 'description', 'location', 'apply-url', 'posted-at', 'salary', 'arrangement'],
    draft: ['ai', 'master'], apply: ['applicant', 'cover-letter', 'auto'], status: [], cv: ['master', 'ai'],
    tracker: [], annotate: ['notes', 'recruiter', 'follow-up'], daily: ['master', 'limit', 'submit', 'ai', 'ai-cv', 'applicant'],
    dashboard: [], discover: [], 'refresh-cvs': ['master'], review: ['applicant'], approve: [], answers: [], answer: [], 'answer-question': [], sources: [],
  };
  if (!Object.hasOwn(commandOptions, command)) throw new Error(`Unknown command ${command}. Run --help for usage.`);
  const options = Object.fromEntries(['profile', ...commandOptions[command]].map(key =>
    [key, { type: ['ai', 'ai-cv', 'auto', 'submit', 'pdf'].includes(key) ? 'boolean' : 'string' }]));
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
  const expected = command === 'answer-question' ? 3 : ['status', 'answer'].includes(command) ? 2 : Number(['draft', 'cv', 'annotate'].includes(command));
  if (command !== 'review' && (['apply', 'approve'].includes(command) ? !positionals.length : positionals.length !== expected)) {
    throw new Error(`Invalid arguments for ${command}. Run --help for usage.`);
  }
  const [id, status] = positionals;

  switch (command) {
    case 'import':
      console.log(`Saved ${await importJob(values)}`);
      break;
    case 'status':
      if (!statuses.includes(status)) throw new Error(`Choose a status from ${statuses.join(', ')}.`);
      await writeStatus(applicationId(await savedJob(id)), status);
      console.log(`${id} is now ${status}.`);
      break;
    case 'draft': {
      const profile = await withMasterEvidence(await loadProfile(values.profile), values.master ?? masterCV);
      const job = await savedJob(id);
      const cv = await optional(() => readJson(jobPath(id, 'cv.json')));
      await saveDraft(job, profile, await aiOptions(values.ai), cv && await validCV(job, cv) ? cvDraftFile(job, cv) : undefined);
      break;
    }
    case 'refresh-cvs': {
      const profile = await loadProfile(values.profile);
      const [applicant, standing] = await Promise.all([
        optional(() => readJson(join(here, 'applicant.local.json'))), standingAnswers(),
      ]);
      let refreshed = 0;
      const failures = [];
      for (const job of await savedJobs()) {
        const state = await applicationState(job);
        const oldCV = await optional(() => readJson(jobPath(job.id, 'cv.json')));
        if (!oldCV || state.status !== 'shortlisted' || state.attempted || !assess(job, profile.search).eligible) continue;
        try {
          const cv = await makeCV(job, profile, values.master, await aiOptions(Boolean(oldCV.model), { allowCodex: true }));
          refreshed++;
          console.log(job.company + ' · ' + job.title + ' · ' + cv.pages + ' page(s)');
          try { await prepareReview(job, cv, applicant, standing); }
          catch (error) { await flagInput(job, [error.message]); failures.push(job.id + ': ' + error.message); }
        } catch (error) {
          failures.push(job.id + ': ' + error.message);
          await flagInput(job, [error.message]);
        }
      }
      await writeReviewQueue(profile);
      await save('reports', 'cv-refresh.json', JSON.stringify({ refreshed, failures, completedAt: new Date().toISOString() }, null, 2));
      console.log(JSON.stringify({ refreshed, failures }, null, 2));
      break;
    }
    case 'cv': {
      const cv = await makeCV(await savedJob(id), await loadProfile(values.profile), values.master, await aiOptions(values.ai, { allowCodex: true }));
      console.log(`Word CV saved at ${cv.docx}`);
      console.log(`${cv.pages}-page PDF saved at ${cv.pdf}`);
      console.log(`Role and evidence review saved at ${cv.review}`);
      if (cv.claimDraft) console.log(`Review draft with proposed claims saved at ${cv.claimDraft}`);
      break;
    }
    case 'annotate': {
      await savedJob(id);
      const previous = await optional(() => readJson(jobPath(id, 'notes.json')));
      const followUp = values['follow-up'] === undefined ? previous?.followUp : dateInput(values['follow-up']);
      await save(id, 'notes.json', JSON.stringify({ notes: values.notes ?? previous?.notes, recruiter: values.recruiter ?? previous?.recruiter, followUp }));
      break;
    }
    case 'discover': {
      const issues = [];
      const profile = await loadProfile(values.profile);
      const result = await discoverEmployers(profile.search.boards, profile.search.discoverySeeds ?? []);
      await save('discovery', 'boards.json', JSON.stringify(result));
      console.log(JSON.stringify(result, null, 2));
      break;
    }
    case 'dashboard':
      console.log(await dashboard(await loadProfile(values.profile)));
      break;
    case 'tracker':
      console.log(JSON.stringify(await tracker(await loadProfile(values.profile)), null, 2));
      break;
    case 'review':
      await refreshReview(positionals, values.applicant);
      break;
    case 'approve':
      await approvePackets(positionals);
      break;
    case 'answers':
      console.log(JSON.stringify(await standingAnswers(), null, 2));
      break;
    case 'answer': {
      const answer = answerValue(id, status);
      await save('approved-answers', 'profile.json', JSON.stringify({ ...await standingAnswers(), [id]: answer }, null, 2));
      console.log(`Updated ${id}. Run daily to refresh affected applications.`);
      break;
    }
    case 'answer-question': {
      const employer = id.trim();
      const question = questionLabel(status);
      const value = questionLabel(positionals[2]);
      if (!employer || !question || !value) throw new Error('Provide the employer, exact question, and confirmed answer.');
      const standing = await standingAnswers();
      const matching = item => item.employer.toLowerCase() === employer.toLowerCase() && item.question === question;
      const employerAnswers = [...(standing.employerAnswers ?? []).filter(item => !matching(item)), { employer, question, value }];
      await save('approved-answers', 'profile.json', JSON.stringify({ ...standing, employerAnswers }, null, 2));
      console.log('Saved the employer-specific answer. Refresh its review packet before applying.');
      break;
    }
    case 'sources': {
      const profile = await loadProfile(values.profile);
      console.log(`Automatic employer feeds (${profile.search.boards.length})`);
      for (const board of profile.search.boards) console.log(`  ${board.company} · ${board.provider}`);
      console.log('\nOther searches and imports');
      for (const [name, url] of Object.entries(profile.search.manualSources ?? {})) console.log(`  ${name} · ${url}`);
      break;
    }
    case 'apply':
      await applyJobs(positionals, { ...values, profileData: values.auto ? await loadProfile(values.profile) : undefined });
      break;
    case 'daily': {
      const limit = Number(values.limit ?? 15);
      if (!Number.isInteger(limit) || limit < 1 || limit > 15) throw new Error('--limit must be an integer from 1 to 15.');
      await daily(await loadProfile(values.profile), values, limit);
      break;
    }
    case 'list': {
      const profile = await loadProfile(values.profile);
      printJobs(rank(await Promise.all((await savedJobs()).map(job => summary(job, profile)))));
      break;
    }
    case 'run':
    case 'scan': {
      const limit = Number(values.limit ?? 3);
      if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit must be a positive integer.');
      const profile = await loadProfile(values.profile);
      const ai = await aiOptions(values.ai);
      const jobs = await scan(profile);
      printJobs(jobs);
      if (command === 'run') {
        const pending = jobs.filter(job => job.status === 'shortlisted' && !job.attempted && !job.drafted).slice(0, limit);
        const draftingProfile = pending.length ? await withMasterEvidence(profile, masterCV) : profile;
        let failures = 0;
        for (const { job } of pending) {
          try {
            await saveDraft(job, draftingProfile, ai);
          } catch (error) {
            console.error(`${job.id}: ${error.message}`);
            failures++;
          }
        }
        if (failures) throw new Error(`${failures} draft${failures === 1 ? '' : 's'} could not be saved.`);
      }
      break;
    }
  }
}

runLocked(store, main).catch(async error => {
  console.error(error.message);
  await mkdir(store, {recursive:true, mode:0o700});
  await writeFile(join(store, 'last-run-error.json'), JSON.stringify({at:new Date().toISOString(), message:error.message}), {mode:0o600});
  process.exitCode = 1;
});

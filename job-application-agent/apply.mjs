import {externalPosting, leverPlan, fillLever, submitLever, inspectExternal} from './ats.mjs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { httpsUrl } from './jobs.mjs';
import { answerQuestion, questionLabel } from './answers.mjs';

const greenhouseHosts = new Set(['boards.greenhouse.io', 'job-boards.greenhouse.io']);

export function greenhousePosting(jobUrl) {
  const url = httpsUrl(jobUrl);
  const path = url.pathname.replace(/\/$/, '');
  const match = /^\/([\w-]+)\/jobs\/(\d+)$/.exec(path);
  if (!greenhouseHosts.has(url.host) || !match) return externalPosting(jobUrl);
  return { url: url.href, path, id: `greenhouse-${match[1]}-${match[2]}`, board: match[1], number: match[2] };
}

export async function applicationPlan(posting, applicant, standing, employer, request = fetch) {
  if(posting.provider==='lever')return leverPlan(posting);
  if(posting.provider)return inspectExternal(posting);
  const endpoint = `https://boards-api.greenhouse.io/v1/boards/${posting.board}/jobs/${posting.number}?questions=true`;
  const response = await request(endpoint, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`Application questions could not be verified (HTTP ${response.status}).`);
  const job = await response.json();
  if (!Array.isArray(job.questions)) throw new Error('The employer did not provide application questions.');
  const covered = new Set(['first_name', 'last_name', 'email', 'resume', 'resume_text']);
  if (applicant?.phone) covered.add('phone');
  const optionalNames = { 'Preferred Name': 'preferredName', 'LinkedIn Profile': 'linkedIn', GitHub: 'github', Portfolio: 'portfolio' };
  const answers = [];
  const reasons = [];
  for (const question of job.questions) {
    const label = questionLabel(question.label);
    if (!label || question.fields?.some(field => covered.has(field.name)) ||
        (Object.hasOwn(optionalNames, label) && applicant?.[optionalNames[label]])) {
      if (!label && question.required) reasons.push('Review a required question containing untrusted or missing text.');
      continue;
    }
    const proposed = answerQuestion(question, standing, employer);
    if (proposed) answers.push(proposed);
    else if (question.required) reasons.push(label);
  }
  if ((job.location_questions ?? []).some(question => question.required)) reasons.push('Confirm the location in the employer’s location picker.');
  if (Array.isArray(job.data_compliance) && job.data_compliance.some(entry => entry.requires_consent)) {
    reasons.push('Review the employer consent declaration.');
  }
  return { answers, reasons: [...new Set(reasons)] };
}

async function attachment(path, base, description) {
  if (typeof path !== 'string' || !path.trim()) throw new Error(`Set ${description} to a local file.`);
  const absolute = resolve(base, path);
  if (!(await stat(absolute)).isFile()) throw new Error(`${description} must point to a regular file.`);
  return absolute;
}

export async function loadApplicant(path, resumeOverride, coverLetterPath) {
  let source;
  try {
    source = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Create ${path} from applicant.example.json before applying.`);
    throw error;
  }
  const applicant = {};
  for (const key of ['firstName', 'lastName', 'email', 'phone', 'preferredName', 'linkedIn', 'portfolio', 'github']) {
    if (source?.[key] != null && typeof source[key] !== 'string') throw new Error(`${key} must be text.`);
    applicant[key] = source?.[key]?.trim();
  }
  if (!applicant.firstName || !applicant.lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(applicant.email ?? '')) {
    throw new Error('Set firstName, lastName, and a valid email in the applicant file.');
  }
  applicant.resume = await attachment(resumeOverride ?? source.resumePath, resumeOverride ? '.' : dirname(path), 'resumePath');
  if (coverLetterPath) applicant.coverLetter = await attachment(coverLetterPath, '.', '--cover-letter');
  return applicant;
}

function isPostingUrl(url, path) {
  return url.protocol === 'https:' && greenhouseHosts.has(url.host) && url.pathname.replace(/\/$/, '') === path;
}

function confirmedApplication(page, posting) {
  return isPostingUrl(new URL(page.url()), `${posting.path}/confirmation`);
}

export async function fillGreenhouseForm(page, posting, applicant, answers = []) {
  if(posting.provider==='lever'){await fillLever(page,posting,applicant);return [];}
  if(posting.provider)throw Error('Use the prepared handoff for '+posting.provider);
  const response = await page.goto(posting.url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  if (!response?.ok() || !isPostingUrl(new URL(page.url()), posting.path)) {
    throw new Error('Could not open the original Greenhouse posting.');
  }
  const form = page.locator('form#application-form');
  await form.locator('#first_name').waitFor({ state: 'visible', timeout: 10_000 });
  const fields = [
    ['#first_name', applicant.firstName], ['#last_name', applicant.lastName],
    ['#email', applicant.email], ['#phone', applicant.phone],
  ];
  for (const [selector, value] of fields) {
    if (value && await form.locator(selector).count() === 1) await form.locator(selector).fill(value);
  }
  for (const [name, value] of [
    ['Preferred Name', applicant.preferredName], ['LinkedIn Profile', applicant.linkedIn],
    ['Portfolio', applicant.portfolio], ['GitHub', applicant.github],
  ]) {
    const field = form.getByRole('textbox', { name, exact: true });
    if (value && await field.count() === 1 && await field.isEditable()) await field.fill(value);
  }
  await form.locator('input#resume[type=file]').setInputFiles(applicant.resume);
  if (applicant.coverLetter) {
    await form.locator('input#cover_letter[type=file]').setInputFiles(applicant.coverLetter);
  }
  const filled = [];
  for (const answer of answers) {
    if (!/^[\w-]+$/.test(answer.field)) continue;
    const field = form.locator(`[id="${answer.field}"]`);
    if (await field.count() !== 1 || !(await field.isVisible())) continue;
    try {
      const actualLabel = await field.evaluate(input => input.getAttribute('aria-label') ||
        Array.from(input.labels ?? [], label => label.textContent).join(' ') ||
        input.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' '));
      if (questionLabel(actualLabel) !== answer.label) continue;
      const type = await field.evaluate(input => input.tagName === 'SELECT' ? 'select' : input.getAttribute('role') || input.type);
      if (type === 'select') await field.selectOption({ label: answer.value }, { timeout: 2_000 });
      else if (type === 'combobox') {
        await field.click({ timeout: 2_000 });
        await page.getByRole('option', { name: answer.value, exact: true }).click({ timeout: 2_000 });
      } else if (['text', 'textarea'].includes(type)) {
        await field.fill(answer.value, { timeout: 2_000 });
        if (!await field.evaluate(input => input.checkValidity())) {
          await field.clear({ timeout: 2_000 });
          continue;
        }
      }
      else continue;
      filled.push(answer.field);
    } catch {
      // An answer is only counted after the browser accepts it in the reviewed field.
    }
  }
  return filled;
}

export async function submitGreenhouseForm(page, posting, recordAttempt) {
  if(posting.provider==='lever')return submitLever(page,posting,recordAttempt);
  if (!isPostingUrl(new URL(page.url()), posting.path)) throw new Error('Return to the reviewed job posting before submitting.');
  const form = page.locator('form#application-form');
  const submit = form.getByRole('button', { name: 'Submit application', exact: true });
  await submit.click({ trial: true, timeout: 5_000 });
  const incomplete = await form.locator('input[aria-required=true], textarea[aria-required=true], select[aria-required=true], :invalid')
    .evaluateAll(fields => fields.some(field => field.getClientRects().length && !field.disabled &&
      (field.validity?.valid === false || (field.getAttribute('role') !== 'combobox' &&
        ['text', 'email', 'tel', 'url', 'number', 'textarea', 'select-one'].includes(field.type) && !field.value.trim()))));
  if (incomplete) throw new Error('Some fields are empty or invalid. Finish them in the browser and try again.');
  await recordAttempt();
  // Once the click starts, a rejected or timed-out navigation can follow an accepted application.
  try {
    await submit.click({ timeout: 5_000 });
    await page.waitForURL(url => isPostingUrl(url, `${posting.path}/confirmation`), { timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

export async function applicationQuestions(page, filled = [], applicant = {}) {
  return page.locator('form#application-form').evaluate((form, { filled, applicant }) => {
    const standard = new Set(['first_name', 'last_name', 'email', 'phone', 'resume', 'cover_letter', ...filled]);
    const optional = new Set(['LinkedIn Profile', 'Portfolio', 'GitHub']);
    if (applicant.preferredName) optional.add('Preferred Name');
    const questions = Array.from(form.querySelectorAll('input, textarea, select, [role=checkbox], [role=radio], [role=combobox]'))
      .filter(field => (field.required || field.getAttribute('aria-required') === 'true' || field.closest('[aria-required=true]')) &&
        field.type !== 'hidden' && !field.disabled && field.getClientRects().length &&
        !field.closest('[aria-hidden=true]') && !standard.has(field.id))
      .map(field => field.getAttribute('aria-label') || Array.from(field.labels ?? [], label => label.textContent.trim()).join(' ') ||
        field.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent.trim()).join(' ') ||
        'Unrecognised application field')
      .filter(label => !optional.has(label)).filter((label, index, labels) => labels.indexOf(label) === index);
    if (/\b(?:by (?:submitting|clicking|applying)|i (?:certify|declare|consent|agree|acknowledge))\b/i.test(form.innerText)) {
      questions.push('Review the employer declaration or consent language.');
    }
    if (form.querySelector('input#cover_letter[required], input#cover_letter[aria-required=true]')?.files.length === 0) {
      questions.push('A cover letter is required.');
    }
    return questions;
  }, { filled, applicant: { preferredName: Boolean(applicant.preferredName) } });
}

export async function reviewApplications(jobs, applicant, { recordAttempt, recordSuccess, needsInput, automatic = false }) {
  if (!automatic && (!stdin.isTTY || !stdout.isTTY)) throw new Error('Run apply in an interactive terminal to review and submit applications.');
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND') throw new Error('Run npm ci --prefix job-application-agent before applying.');
    throw error;
  }
  const browser = await chromium.launch({ channel: 'chrome', headless: automatic });
  let terminal;
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8_000);
    if (!automatic) terminal = createInterface({ input: stdin, output: stdout });
    for (const { job, posting, resume, coverLetter, answers, approval } of jobs) {
      console.log(`\n${job.title} · ${job.company} · ${job.location}`);
      let filled;
      try {
        filled = await fillGreenhouseForm(page, posting, { ...applicant, resume: resume ?? applicant.resume, coverLetter: coverLetter ?? applicant.coverLetter }, answers);
      } catch {
        // Browser diagnostics can include entered values. Show only the next action here.
        console.error(`${job.id}: could not fill the application form. Open ${posting.url} to check it.`);
        if (automatic) await needsInput(job, ['The application form could not be filled.']);
        continue;
      }
      if (automatic && posting.provider==='lever') { await needsInput(job,['Review the completed Lever form interactively before sending.']); continue; }
      if (automatic) {
        const questions = await applicationQuestions(page, filled, applicant);
        if (questions.length) {
          await needsInput(job, questions);
          continue;
        }
        let confirmed;
        try {
          confirmed = await submitGreenhouseForm(page, posting, () => recordAttempt(job, posting, approval));
        } catch (error) {
          await needsInput(job, [error.name === 'TimeoutError' ? 'The submit button was unavailable.' : error.message]);
          continue;
        }
        if (confirmed) {
          await recordSuccess(posting, resume);
          console.log(`${job.id}: application submitted and marked applied.`);
        } else {
          await needsInput(job, ['Submission unconfirmed. Check the employer receipt before retrying.']);
        }
        continue;
      }
      console.log('Review the form in Chrome and complete any remaining questions.');
      while (true) {
        const choice = (await terminal.question('Type submit to send, skip to move on, or quit to end: ')).trim().toLowerCase();
        if (choice === 'quit') return;
        if (choice === 'skip') break;
        if (choice !== 'submit') continue;
        let confirmed;
        try {
          confirmed = await submitGreenhouseForm(page, posting, () => recordAttempt(job, posting));
        } catch (error) {
          console.error(error.name === 'TimeoutError' ? 'The submit button is unavailable. Check the form in Chrome.' : error.message);
          continue;
        }
        if (!confirmed) {
          console.log('Check Chrome for a verification step or a submission confirmation.');
          await terminal.question('Press Enter after checking the browser: ');
          confirmed = confirmedApplication(page, posting);
        }
        if (confirmed) {
          await recordSuccess(posting, resume ?? applicant.resume);
          console.log(`${job.id}: application submitted and marked applied.`);
        } else {
          console.error(`${job.id}: submission unconfirmed. Check your email for a receipt.`);
        }
        break;
      }
    }
  } finally {
    terminal?.close();
    await browser.close();
  }
}

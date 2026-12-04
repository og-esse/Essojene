import { mentions, normalize } from './jobs.mjs';

export const defaultWeights = { requirements: 25, technical: 20, ownership: 15, impact: 15, ats: 10, readability: 10, formatting: 5 };
const weakOpening = /^(?:worked on|helped with|responsible for|assisted with|utili[sz]ed various|contributed to development)\b/i;
const seniorSignals = /\b(?:Architected|Owned|Led|Designed|decisions?|trade-offs?|technical leadership|mentor\w*|root-cause|incidents?|resilien\w*|distributed systems)\b/i;
const impactSignals = /\b(?:reduc\w*|improv\w*|prevent\w*|kept|enabled|protect\w*|supported|maintained|serving|used across|off the .*critical path)\b/i;
const technicalSignals = /\b(?:contract-first|microservices|distributed|asynchronous|event-driven|accessibility|component API|design tokens|evaluation|state management|caching|retries|security|testing|observability|architecture|deployment|error handling)\b/i;

export function qualityConfig(config = {}) {
  const weights = { ...defaultWeights, ...config.weights };
  if (Object.keys(weights).length !== 7 || Object.values(weights).some(value => !Number.isFinite(value) || value < 0) ||
      Object.values(weights).reduce((total, value) => total + value, 0) !== 100) {
    throw new Error('CV quality weights must be seven non-negative numbers totalling 100.');
  }
  const target = config.target ?? 90;
  if (!Number.isFinite(target) || target < 1 || target > 100) throw new Error('CV quality target must be between 1 and 100.');
  return { weights, target };
}

export function factualFailures(edited, bank, protectedTerms) {
  const approved = new Map(bank.map(record => [record.original, record]));
  return edited.rewrites.flatMap(({ source, support, final, generated }) => {
    const evidence = approved.get(source);
    if (!evidence || evidence.verification !== 'approved') return ['A selected bullet has no approved source.'];
    if (!generated) return [];
    return claimIssues(support ?? evidence.text, final, protectedTerms);
  });
}

export function claimIssues(source, final, protectedTerms) {
  const unsupported = protectedTerms.filter(term => mentions(final, term) && !mentions(source, term));
  const failures = unsupported.length ? [`The rewrite adds technologies without evidence: ${unsupported.join(', ')}.`] : [];
  if (/^(?:Collaborated|Partnered|Contributed|Helped|Supported|Assisted)\b/i.test(source) && /^(?:Led|Owned|Architected|Directed|Solely|Independently)\b/i.test(final)) {
    failures.push('The rewrite upgrades a collaborative contribution to ownership.');
  }
  if (/\b(?:prototype|proof of concept|POC|synthetic|simulated)\b/i.test(source) && /\b(?:in production|production-grade|live customers|production deployment)\b/i.test(final) && !/\b(?:in production|production-grade|live customers|production deployment)\b/i.test(source)) {
    failures.push('The rewrite presents prototype evidence as production work.');
  }
  return failures;
}

export function reviewLayout({ pages, hasText, visual, renderedPageText, edited }) {
  const failures = [];
  if (!hasText || pages < 1 || pages > 2) failures.push(`Expected a searchable CV of one or two pages. Export produced ${pages} page(s).`);
  if (visual.some(page => page.clipped || page.words < 70 || page.usedHeight < 0.27)) failures.push('Fix clipping or a nearly empty page.');
  const text = renderedPageText ?? visual.map(page => page.text);
  if (text.some(page => /^(?:EXPERIENCE|PROFESSIONAL SUMMARY|SKILLS|EDUCATION|PROJECTS)$/mi.test(page.trim().split('\n').at(-1)))) {
    failures.push('Keep the heading with the following content.');
  }
  if (pages === 2) {
    const second = normalize(text[1] ?? '');
    const bullets = edited.rewrites.filter(item => second.includes(normalize(item.final))).length;
    if (bullets < 3) failures.push('A two-page CV must add at least three substantive experience bullets on page two.');
  }
  return failures;
}

export function evaluateQuality({ edited, analysis, coverage, focusTerms, layout, config }) {
  const bullets = edited.rewrites.map(item => item.final);
  const proportion = (items, test) => items.length ? items.filter(test).length / items.length : 0;
  const relevant = text => focusTerms.some(term => mentions(text, term));
  const addressed = proportion(coverage, item => item.status === 'addressed');
  const surfaced = coverage.filter(item => item.status === 'evidence to surface');
  const missing = coverage.filter(item => item.status === 'verify or add evidence');
  const technical = proportion(bullets, bullet => technicalSignals.test(bullet) || focusTerms.filter(term => mentions(bullet, term)).length >= 2);
  const roleRelevant = proportion(bullets, relevant);
  const ownership = proportion(bullets, bullet => seniorSignals.test(bullet));
  const senior = /senior|staff|principal|lead/i.test(analysis.seniority);
  const impacts = proportion(bullets, bullet => impactSignals.test(bullet) || /\d+(?:%|[MK]\+)/.test(bullet));
  const clean = proportion(bullets, bullet => !weakOpening.test(bullet) && bullet.split(/\s+/).length <= 43);
  const ats = edited.atsLayout;
  const standardHeadings = ['PROFESSIONAL SUMMARY', 'SKILLS', 'EXPERIENCE', 'EDUCATION'].every(title => edited.text.split('\n').includes(title));
  const atsPass = Boolean(ats?.singleColumn && !ats.tables && !ats.graphics && !ats.hiddenText && standardHeadings);
  const criteria = { requirements: coverage.length ? addressed : Math.min(0.8, roleRelevant),
    technical: 0.6 * technical + 0.4 * roleRelevant,
    ownership: Math.min(1, ownership * (senior ? 1.5 : 2)) * 0.6 + 0.4 * clean,
    impact: Math.min(1, impacts * 1.35), ats: atsPass ? 1 : 0,
    readability: 0.75 * clean + 0.25 * Number(edited.summary.split(/\s+/).length <= 60),
    formatting: layout.failures.length ? 0 : layout.visual.length ? (layout.visual[0].usedHeight < 0.55 ? 0.7 : 1) : 0.7,
  };
  const scores = Object.fromEntries(Object.entries(criteria).map(([key, value]) => [key, Math.round(value * config.weights[key] * 10) / 10]));
  const score = Math.round(Object.values(scores).reduce((total, value) => total + value, 0));
  const feedback = [
    { reviewer: 'Technical recruiter', findings: [...surfaced.map(item => `Surface approved evidence for ${item.requirement}`), ...missing.map(item => `Confirm or add evidence for ${item.requirement}`)] },
    { reviewer: 'Engineering hiring manager', findings: [...(technical < 0.8 ? ['Lead with implementation details, architectural decisions and reliability trade-offs.'] : []), ...(senior && ownership < 0.6 ? ['Surface stronger examples of ownership, production judgement and technical leadership.'] : [])] },
    { reviewer: 'ATS specialist', findings: [...(!atsPass ? ['Use standard headings and a single-column document with plain, visible text.'] : []), ...(!layout.hasText ? ['Export a PDF with selectable text.'] : [])] },
    { reviewer: 'Critical reviewer', findings: [...(clean < 1 ? ['Rewrite weak openings or shorten bullets beyond 43 words without overstating ownership.'] : []), ...(impacts < 0.6 ? ['Show supported customer, operational or technical outcomes.'] : []), ...(!coverage.length ? ['The posting did not expose a clear list of essential requirements. Check the assessment manually.'] : [])] },
    { reviewer: 'Document quality reviewer', findings: [...layout.failures, ...(!layout.visual.length ? ['Rendered page geometry needs manual inspection on this platform.'] : []), ...(layout.visual[0]?.usedHeight < 0.55 ? ['Check whether relevant experience can use more of the available page.'] : [])] },
  ];
  return { score, target: config.target, scores, weights: config.weights, factualAccuracy: 'pass', estimatedAlignment: coverage.length ? Math.round(addressed * 100) : null,
    manualReview: score < config.target, reviewers: feedback, atsPass, missing, surfaced };
}

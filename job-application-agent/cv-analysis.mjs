import { mentions } from './jobs.mjs';

const industries = {
  'Fintech and banking': ['banking', 'financial services', 'credit', 'lending', 'investments', 'mortgage', 'financial products', 'fraud', 'regulatory'],
  'Commerce and payments': ['commerce', 'checkout', 'payment processing', 'merchant', 'payments', 'conversion', 'marketplace', 'Stripe', 'webhooks'],
  'AI products': ['AI video platform', 'AI platform', 'artificial intelligence', 'generative AI', 'large language models', 'LLM', 'agents', 'MCP', 'machine learning', 'model serving', 'prompt engineering'],
  'Technology and SaaS': ['SaaS', 'software as a service', 'software platform', 'developer tools', 'product engineering', 'developer experience', 'internal tools', 'platform team', 'cloud'],
  'Start-ups and scale-ups': ['start-up', 'startup', 'scale-up', 'early-stage', 'greenfield', 'prototyping', 'ownership'],
  'Enterprise engineering': ['enterprise', 'security', 'accessibility', 'cross-functional', 'reliability', 'compliance', 'maintainability'],
};

const preferred = /\b(?:nice to have|preferred|desirable|bonus points|desirable skills|a plus)\b/i;
const essential = /\b(?:requirements|what you.ll bring|what we.re looking for|qualifications|you have|what you need|essential)\b/i;
const responsibility = /\b(?:build|design|own|maintain|lead|deliver|improve|develop|implement|optimise|optimize|scale|architect|operate)\b/i;
const filler = /\b(?:spearheaded innovative initiatives|leveraged cutting[ -]edge technologies|seamlessly integrated|revolutioni[sz]ed|orchestrated transformative solutions|dynamic and results[ -]driven professional|proven track record of excellence|thrives in fast[ -]paced environments|passionate about driving innovation|robust and scalable solutions|fostered a culture of innovation|played a pivotal role|synergi[sz]ed cross[ -]functional capabilities)\b/i;

export const operationsFocus = ['infrastructure', 'platform', 'devops'];

export function classifyRole(job) {
  const title = job.title;
  for (const [focus, pattern] of [
    ['infrastructure', /\b(?:infrastructure|cloud engineer|cloud systems)\b/i], ['devops', /\b(?:devops|site reliability|sre|build and release)\b/i],
    ['design', /\b(?:design systems?|ui engineers?)\b/i], ['ai', /\b(?:applied ai|ai products?|ai engineers?|ai applications?|machine learning|ml engineer)\b/i],
    ['platform', /\b(?:platform|developer experience|developer productivity)\b/i], ['fullstack', /\b(?:full[ -]stack|product engineer)\b/i],
    ['backend', /\b(?:back[ -]?end|java|event streaming)\b/i], ['react', /\breact\b/i], ['angular', /\bangular\b/i], ['frontend', /\bfront[ -]?end\b/i],
  ]) {
    if (pattern.test(title)) return focus;
  }
  const description = job.description;
  const scores = [
    ['infrastructure', ['infrastructure automation', 'infrastructure management', 'disaster recovery', 'container orchestration', 'provisioning', 'terraform']],
    ['platform', ['developer platform', 'internal platform', 'platform engineering', 'developer tooling', 'developer experience']],
    ['devops', ['ci/cd pipelines', 'release engineering', 'site reliability', 'deployment automation', 'incident response']],
    ['design', ['design tokens', 'component library', 'component libraries', 'design systems', 'storybook']],
    ['ai', ['model serving', 'llm evaluation', 'machine learning', 'generative ai', 'large language models']],
    ['fullstack', ['full stack', 'end to end product', 'frontend and backend']],
    ['backend', ['microservices', 'distributed systems', 'backend services', 'api development', 'event streaming']],
    ['frontend', ['frontend', 'react', 'angular', 'browser', 'user interfaces']],
  ].map(([focus, signals]) => [focus, signals.filter(signal => mentions(description, signal)).length]);
  scores.sort((left, right) => right[1] - left[1]);
  if (!scores[0][1]) return 'software';
  if (scores[0][0] === 'frontend') {
    if (mentions(description, 'React') && !mentions(description, 'Angular')) return 'react';
    if (mentions(description, 'Angular') && !mentions(description, 'React')) return 'angular';
  }
  return scores[0][0];
}

export function validateRoleAlignment(focus, summary) {
  if (!summary?.trim()) throw new Error('The CV must include a professional summary.');
  if ([...operationsFocus, 'backend'].includes(focus) && /\bfront[ -]?end\b.*\b(?:engineer|engineering|developer)\b/i.test(summary)) {
    throw new Error(`The CV summary uses frontend positioning for a ${focus} role.`);
  }
  if (operationsFocus.includes(focus) && !/\b(?:infrastructure|platform|automation|reliability|distributed systems|deployment|observability|ci\/cd)\b/i.test(summary)) {
    throw new Error(`The CV summary needs evidence relevant to ${focus} engineering.`);
  }
}

export function hasCurrentRoleAlignment(job, review) {
  if (review?.selection?.founderIncluded) return false;
  const focus = classifyRole(job);
  if (![...operationsFocus, 'backend'].includes(focus)) return true;
  if (!review?.roleAlignmentChecked || review.focus !== focus) return false;
  try {
    validateRoleAlignment(focus, review.summary);
    return true;
  } catch {
    return false;
  }
}

export function reviewLanguage(edited, description) {
  const normal = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const sentences = text => text.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map(normal);
  const copied = new Set(sentences(description).filter(sentence => sentence.split(' ').length >= 12));
  if (edited.text.includes('—') || filler.test(edited.text)) throw new Error('CV needs a language edit before export.');
  if (sentences(edited.text).some(sentence => copied.has(sentence))) throw new Error('The CV repeats a full sentence from the posting.');
  const experienceBullets = edited.rewrites.map(({ final }) => final);
  const bullets = (experienceBullets.length ? experienceBullets : edited.bullets).map(normal).filter(Boolean);
  if (new Set(bullets).size !== bullets.length) throw new Error('The CV contains a duplicate bullet.');
  const numbers = text => text.match(/\b\d(?:[\d.,]*\d)?(?:%|[MK]\+|\+)?/g) ?? [];
  for (const { source, final } of edited.rewrites) {
    if (numbers(final).some(number => !numbers(source).includes(number))) {
      throw new Error('A rewritten bullet contains a number absent from its source.');
    }
  }
}

export function analyseRole(job, skills, focus) {
  const paragraphs = job.description.split(/\n+/).map(line => line.trim()).filter(Boolean);
  const keywords = [...new Set(skills)].filter(term => mentions(job.description, term) || mentions(job.title, term));
  const contexts = Object.entries(industries).map(([name, signals]) => ({
    name, signals: signals.filter(signal => mentions(job.description, signal) || mentions(job.title, signal)),
    weight: signals.reduce((n, signal) => n + (mentions(job.title, signal) ? 4 : 0) +
      (mentions(job.description.slice(0, 380), signal) ? 5 : mentions(job.description.slice(0, 1800), signal) ? 2 :
        mentions(job.description, signal) ? 1 : 0), 0),
  })).filter(item => item.weight >= 2).sort((a, b) => b.weight - a.weight);
  let section = '';
  const required = new Set(), desirable = new Set(), responsibilities = [];
  const essentialRequirements = [], desirableRequirements = [];
  for (const paragraph of paragraphs) {
    const line = paragraph.replace(/^[-*•]\s*/, '');
    if (preferred.test(line) && line.length < 95) section = 'preferred';
    else if (essential.test(line) && line.length < 95) section = 'essential';
    else if (/^(?:responsibilities|duties|what you.ll do|about (?:us|the role)|benefits|our interview process|perks)[:\s]*$/i.test(line)) section = '';
    else if (section === 'essential') essentialRequirements.push(line);
    else if (section === 'preferred') desirableRequirements.push(line);
    for (const skill of keywords.filter(term => mentions(paragraph, term))) {
      if (section === 'preferred') desirable.add(skill);
      if (section === 'essential') required.add(skill);
    }
    if (responsibility.test(paragraph) && paragraph.length >= 28 && paragraph.length <= 360) responsibilities.push(paragraph);
  }
  const companyContext = paragraphs.find(paragraph => paragraph.length >= 35 && paragraph.length <= 450 &&
    /\b(?:company|customers|business|platform|marketplace|mission|payments|banking|software)\b/i.test(paragraph));
  const theme = /\b(?:helps thousands of employees|internal tools|internal platform)\b/i.test(job.description) ? 'internal tools' : '';
  return { focus, theme, contexts: contexts.slice(0, 2), companyContext,
    seniority: job.title.match(/\b(?:staff|principal|lead|senior|junior|mid-level|engineer [IVX]+)\b/i)?.[0] ?? 'Unspecified',
    essential: [...required], desirable: [...desirable].filter(skill => !required.has(skill)), keywords,
    essentialRequirements, desirableRequirements,
    responsibilities: [...new Set(responsibilities)].slice(0, 8),
  };
}

export function requirementCoverage(analysis, cvText, evidenceText) {
  const groups = [
    [/infrastructure management tooling/i, /(?:python|\bgo\b|golang).*(?:infrastructure management|provisioning|orchestration)|(?:infrastructure management|provisioning|orchestration).*(?:python|\bgo\b|golang)/i],
    [/cloud platforms?/i, /\b(?:AWS|GCP|Google Cloud|Microsoft Azure|Azure (?:Functions|AKS|Storage|VMs)|cloud deployment)\b/i],
    [/degree|computer science.*field/i, /\b(?:Bachelor|Master|PhD)\b/i],
    [/years.*experience/i, /\b\d\+? years\b/i],
    [/observability tools/i, /\b(?:Splunk|Dynatrace|Prometheus|Grafana|OpenTelemetry)\b/i],
  ];
  const requirements = [];
  for (const requirement of analysis.essentialRequirements) {
    if (/^(?:familiarity with )?at least one of the following/i.test(requirement)) {
      requirements.push({ requirement, alternatives: [] });
    } else if (requirements.at(-1)?.alternatives && /\(e\.g\./i.test(requirement) && !/^(?:experience|familiarity|ability|understanding)\b/i.test(requirement)) {
      requirements.at(-1).alternatives.push(requirement);
    } else {
      requirements.push({ requirement });
    }
  }
  const matchesRequirement = (requirement, text) => {
    const keywords = analysis.keywords.filter(term => mentions(requirement, term));
    const rule = groups.find(([label]) => label.test(requirement))?.[1];
    return rule ? rule.test(text) : keywords.some(term => mentions(text, term));
  };
  return requirements.map(({ requirement, alternatives }) => {
    const choices = alternatives?.length ? alternatives : [requirement];
    const found = text => choices.some(choice => matchesRequirement(choice, text));
    return { requirement: alternatives?.length ? `${requirement.replace(/:$/, '')} (${alternatives.join('; ')})` : requirement,
      status: found(cvText) ? 'addressed' : found(evidenceText) ? 'evidence to surface' : 'verify or add evidence' };
  });
}

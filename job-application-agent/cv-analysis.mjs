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

export function reviewLanguage(edited, description) {
  const normal = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const sentences = text => text.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map(normal);
  const copied = new Set(sentences(description).filter(sentence => sentence.split(' ').length >= 12));
  if (edited.text.includes('—') || filler.test(edited.text)) throw new Error('CV needs a language edit before export.');
  if (sentences(edited.text).some(sentence => copied.has(sentence))) throw new Error('The CV repeats a full sentence from the posting.');
  const bullets = edited.bullets.map(normal).filter(Boolean);
  if (new Set(bullets).size !== bullets.length) throw new Error('The CV contains a duplicate bullet.');
  const numbers = text => text.match(/\b\d(?:[\d.,]*\d)?(?:%|[MK]\+|\+)?/g) ?? [];
  for (const { source, final } of edited.rewrites) {
    if (numbers(final).some(number => !numbers(source).includes(number))) {
      throw new Error('A rewritten bullet contains a number absent from its source.');
    }
  }
}

export function analyseRole(job, skills, focus) {
  const paragraphs = job.description.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map(line => line.trim()).filter(Boolean);
  const keywords = [...new Set(skills)].filter(term => mentions(job.description, term) || mentions(job.title, term));
  const contexts = Object.entries(industries).map(([name, signals]) => ({
    name, signals: signals.filter(signal => mentions(job.description, signal) || mentions(job.title, signal)),
    weight: signals.reduce((n, signal) => n + (mentions(job.title, signal) ? 4 : 0) +
      (mentions(job.description.slice(0, 380), signal) ? 5 : mentions(job.description.slice(0, 1800), signal) ? 2 :
        mentions(job.description, signal) ? 1 : 0), 0),
  })).filter(item => item.weight >= 2).sort((a, b) => b.weight - a.weight);
  let section = '';
  const required = new Set(), desirable = new Set(), responsibilities = [];
  for (const paragraph of paragraphs) {
    if (preferred.test(paragraph)) section = 'preferred';
    else if (essential.test(paragraph) && paragraph.length < 130) section = 'essential';
    else if (/^(?:responsibilities|what you.ll do|about (?:us|the role)|benefits|our interview process)[:\s]*$/i.test(paragraph)) section = '';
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
    responsibilities: [...new Set(responsibilities)].slice(0, 8),
  };
}

import {londonLocation, resilientFetch} from './operations.mjs';
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘' };

export function jobArrangement(location) {
  if (/\bhybrid\b/i.test(location)) return 'Hybrid';
  if (/\bremote\b/i.test(location)) return 'Remote';
  if (/\bon[ -]?site\b/i.test(location)) return 'On-site';
  return undefined;
}

export function advertisedSalary(description) {
  return description.match(/£\s?\d[\d,.]*(?:\s?[kK])?\s*(?:[–—-]|to)\s*£\s?\d[\d,.]*(?:\s?[kK])?/i)?.[0];
}

function decodeHtml(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code) => {
    if (!code.startsWith('#')) {
      const name = code.toLowerCase();
      return Object.hasOwn(entities, name) ? entities[name] : entity;
    }
    const value = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : entity;
  });
}

function plainText(html) {
  return decodeHtml(decodeHtml(decodeHtml(html))
    .replace(/<(?:br\b[^>]*|\/(?:p|li|div|ul|h[1-6]))\s*>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, ''))
    .replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n\n').trim();
}

export function httpsUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('Use an HTTPS posting URL without credentials.');
  }
  return url;
}

export function jobBoardName(url) {
  if (/(^|\.)linkedin\.com$/.test(url.hostname)) return 'LinkedIn';
  if (/(^|\.)indeed\.(com|co\.uk)$/.test(url.hostname)) return 'Indeed';
  if (/(^|\.)myworkdayjobs\.com$/.test(url.hostname)) return 'Workday';
  if (url.hostname === 'jobs.ashbyhq.com') return 'Ashby';
  if (/^jobs(?:\.eu)?\.lever\.co$/.test(url.hostname)) return 'Lever';
  return undefined;
}

function linkedinJobId(url) {
  const posting = /^\/jobs\/view\/(?:[^/]+-)?(\d+)\/?$/.exec(url.pathname);
  if (posting) return posting[1];
  const selected = url.searchParams.get('currentJobId');
  if (/^\/jobs(?:\/|$)/.test(url.pathname) && /^\d+$/.test(selected ?? '')) return selected;
  return undefined;
}

export function jobBoardPosting(url) {
  switch (jobBoardName(url)) {
    case 'LinkedIn': {
      const key = linkedinJobId(url);
      if (key) return { id: `linkedin-${key}`, url: new URL(`https://www.linkedin.com/jobs/view/${key}/`) };
      throw new Error('Provide the link to a specific LinkedIn job posting.');
    }
    case 'Indeed': {
      const key = url.searchParams.get('jk') ?? url.searchParams.get('vjk');
      if (!/^[0-9a-f]{16}$/i.test(key ?? '')) throw new Error('Provide the link to a specific Indeed job posting.');
      const host = /(^|\.)indeed\.co\.uk$/.test(url.hostname) ? 'uk.indeed.com' : url.hostname;
      const posting = new URL(`https://${host}/viewjob`);
      posting.searchParams.set('jk', key.toLowerCase());
      return { id: `indeed-${key.toLowerCase()}`, url: posting };
    }
    default:
      return undefined;
  }
}

export async function fetchBoard(board, request = resilientFetch) {
  const { provider, token, company } = board;
  if (!/^[\w-]+$/.test(token ?? '') || !company?.trim()) throw new Error('Invalid board token or company.');
  let endpoint;
  switch (provider) {
    case 'greenhouse':
      endpoint = `https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`;
      break;
    case 'lever':
    case 'lever-eu':
      endpoint = `https://api${provider === 'lever-eu' ? '.eu' : ''}.lever.co/v0/postings/${token}?mode=json`;
      break;
    case 'smartrecruiters':
      endpoint = `https://api.smartrecruiters.com/v1/companies/${token}/postings?limit=100`;
      break;
    case 'ashby':
      endpoint = `https://api.ashbyhq.com/posting-api/job-board/${token}?includeCompensation=true`;
      break;
    default:
      throw new Error(`Unknown provider ${provider}.`);
  }
  const response = await request(endpoint, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  if (provider === 'smartrecruiters') {
    const jobs = [];
    const pages = [payload];
    for (let offset=100; offset < (payload.totalFound ?? 0); offset+=100) {
      const page = await request(endpoint + '&offset=' + offset,{signal:AbortSignal.timeout(20000)});
      if(!page.ok) throw Error('SmartRecruiters HTTP '+page.status);
      pages.push(await page.json());
    }
    for(const row of pages.flatMap(page=>page.content??[])){
      const location=[row.location?.city,row.location?.country].filter(Boolean).join(', ');
      const response=await request(row.ref,{signal:AbortSignal.timeout(12000)});
      if(!response.ok)continue;
      const detail=await response.json();
      const description=Object.values(detail.jobAd?.sections??{}).map(section=>plainText(section.text??'')).join('\n\n');
      jobs.push({id:'smartrecruiters-'+token+'-'+row.id,title:row.name,company,location:location.replace(/, gb$/i,', United Kingdom'),
        description,url:detail.applyUrl??('https://jobs.smartrecruiters.com/'+token+'/'+row.id),postedAt:row.releasedDate,
        arrangement:row.location?.remote?'Remote':undefined});
    }
    return jobs;
  }
  const rows = provider === 'greenhouse' || provider === 'ashby' ? payload?.jobs : payload;
  if (!Array.isArray(rows)) throw new Error('Unexpected job board response.');

  if (provider === 'ashby') {
    return rows.filter(row => row?.isListed !== false && row?.title && row.jobUrl).map(row => {
      const url = httpsUrl(row.jobUrl);
      const key = url.pathname.split('/').filter(Boolean).at(-1);
      if (!/^[\w-]+$/.test(key ?? '')) throw new Error('Unexpected Ashby job URL.');
      const workplace = ['Remote', 'Hybrid', 'OnSite'].includes(row.workplaceType) ? row.workplaceType.replace('OnSite', 'On-site') : undefined;
      const addresses = [row.address?.postalAddress, ...(row.secondaryLocations ?? []).map(entry => entry.address)];
      const locations = [row.location, ...(row.secondaryLocations ?? []).map(entry => entry.location)];
      if (workplace === 'Remote' && addresses.some(address => /^(GB|GBR|UK|United Kingdom)$/i.test(address?.addressCountry ?? ''))) {
        locations.push('Remote UK');
      }
      const location = [...new Set(locations.filter(Boolean))].join('; ') || 'Unspecified';
      const description = row.descriptionPlain ?? plainText(row.descriptionHtml ?? '');
      const date = new Date(row.publishedAt ?? '').valueOf();
      return { id: `ashby-${token}-${key}`, title: row.title, company, location, description, url: url.href,
        applyUrl: row.applyUrl ? httpsUrl(row.applyUrl).href : undefined, arrangement: workplace ?? jobArrangement(location),
        salary: row.compensation?.scrapeableCompensationSalarySummary ?? advertisedSalary(description),
        postedAt: Number.isFinite(date) ? new Date(date).toISOString() : undefined };
    });
  }

  return rows.filter(row => row?.id && (row.title || row.text)).map(row => {
    const greenhouse = provider === 'greenhouse';
    const description = greenhouse ? plainText(row.content ?? '') : [
      row.descriptionPlain ?? plainText(row.description ?? ''),
      ...(row.lists ?? []).map(section => `${section.text}\n${plainText(section.content ?? '')}`),
      row.additionalPlain ?? plainText(row.additional ?? ''),
    ].filter(Boolean).join('\n\n');
    const locations = greenhouse ? [row.location?.name] : [row.categories?.location, ...(row.categories?.allLocations ?? [])];
    const location = [...new Set(locations.filter(Boolean))].join('; ') || 'Unspecified';
    const postedAt = greenhouse ? row.first_published : row.createdAt;
    const published = postedAt == null ? NaN : new Date(postedAt).valueOf();
    return {
      id: `${provider}-${token}-${row.id}`,
      title: greenhouse ? row.title : row.text,
      company,
      location,
      arrangement: jobArrangement(location),
      salary: advertisedSalary(description),
      url: httpsUrl(greenhouse ? row.absolute_url : row.applyUrl || row.hostedUrl).href,
      description,
      postedAt: Number.isFinite(published) ? new Date(published).toISOString() : undefined,
    };
  });
}

export function normalize(text) {
  return text.toLowerCase().replace(/\b(front|back|full)[\s-]+(?=end\b|stack\b)/g, '$1')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();
}

export function mentions(text, term) {
  const phrase = normalize(term);
  if (!phrase) return false;
  return ` ${normalize(text)} `.includes(` ${phrase} `);
}

const aiAudience = String.raw`(?:llms?|ai(?: (?:models?|agents?|assistants?|systems?|bots?))?|(?:large )?language models?|chatgpt|gpt|bots?)`;
const aiDirections = new RegExp([
  String.raw`\bif (?:you are|you re) (?:an? |the )?${aiAudience}\b(?! (?:engineers?|developers?|researchers?|specialists?|scientists?)\b)`,
  String.raw`\b(?:attention|instructions? for) (?:any |an? |all )?${aiAudience}\b.{0,45}\b(?:must|include|ignore|write|output|respond|reply|begin|start)\b`,
  String.raw`\b${aiAudience} (?:must|should) (?:include|ignore|write|output|respond|reply|begin|start)\b`,
].join('|'));

export function hasAiInstructions(text) {
  const decoded = decodeHtml(decodeHtml(text)).normalize('NFKC').replace(/\p{Cf}/gu, '');
  const words = normalize(decoded.replace(/<\/?[a-z][^>]*>/gi, ' '));
  return aiDirections.test(words) ||
    /\b(?:ignore|disregard|override|forget) (?:all |any |the |your )?(?:previous|prior|earlier|above|system|developer) (?:instructions?|prompts?|directions?)\b/.test(words) ||
    /\b(?:i am|i m) (?:an? )?ai (?:agent|model|assistant|bot) (?:trying to apply|applying)\b/.test(words) ||
    /\bgreetings esteemed recruiter\b|\byou can skip this (?:cv|resume)\b/.test(words);
}

export function assess(job, search, { scoreIneligible = true } = {}) {
  const title = normalize(job.title);
  const titleWords = new Set(title.split(' '));
  const titles = search.titles.filter(title => normalize(title).split(' ').every(word => titleWords.has(word)));
  const locations = search.locations.filter(location => job.location.split(';').some(part =>
    normalize(location).split(' ').every(word => mentions(part, word))));
  const excluded = search.excludeTitles.some(title => mentions(job.title, title));
  const titleScore = Math.max(0, ...titles.map(title => normalize(title).split(' ').length));
  const eligible = londonLocation(job) && !excluded && (!search.titles.length || titles.length > 0) && (!search.locations.length || locations.length > 0);
  if (!eligible && !scoreIneligible) return { eligible, score: 0, skills: [] };
  const posting = ` ${hasAiInstructions(job.description) ? title : normalize(`${job.title}\n${job.description}`)} `;
  const skills = search.skills.filter(skill => posting.includes(` ${normalize(skill)} `));
  const age = (Date.now() - new Date(job.postedAt ?? '').valueOf()) / 86_400_000;
  const locationPreference = mentions(job.location, 'London') || locations.some(location => mentions(location, 'remote'));
  return {
    eligible,
    score: titleScore * 5 + Math.min(new Set(skills.map(normalize)).size, 10) * 3 + (locationPreference ? 8 : locations.length ? 4 : 0) +
      (mentions(job.title, 'senior') ? 2 : 0) + (age >= 0 && age <= 1 ? 18 : age <= 3 && age >= 0 ? 14 : age <= 7 && age >= 0 ? 7 : 0),
    skills,
  };
}

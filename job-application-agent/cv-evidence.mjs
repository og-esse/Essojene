import { createHash } from 'node:crypto';
import { mentions } from './jobs.mjs';

const categories = {
  backend: ['Java', 'Spring Boot', 'Kafka', 'REST API', 'GraphQL', 'microservices', 'MongoDB', 'resilience'],
  frontend: ['Angular', 'React', 'TypeScript', 'accessibility', 'Lighthouse', 'responsive'],
  design: ['Storybook', 'design system', 'design tokens', 'component library', 'ARIA'],
  platform: ['CI/CD', 'Docker', 'observability', 'Dynatrace', 'Splunk', 'incident', 'tooling'],
  ai: ['LLM', 'MCP', 'evaluation', 'model serving', 'generative AI', 'agent workflows'],
  product: ['customer', 'onboarding', 'conversion', 'experimentation', 'mortgage', 'recommendations'],
  fintech: ['banking', 'investment', 'mortgage', 'tax savings', 'credit', 'payments', 'risk'],
};

export const evidenceTerms = [...new Set(Object.values(categories).flat().concat([
  'Python', 'FastAPI', 'Pydantic', 'PostgreSQL', 'SQL', 'Mockito', 'WireMock', 'JaCoCo', 'GitHub Actions',
  'Kubernetes', 'Go', 'Cassandra', 'AWS', 'Azure', 'GCP', 'Grafana', 'OpenTelemetry', 'Terraform', 'Jenkins',
  'OAuth2', 'JWT', 'HashiCorp Vault', 'RxJS', 'NgRx', 'Jest', 'Cypress', 'Figma', 'Stripe',
]))];

function extractClause(text, signal) {
  return text.split(/(?<=[.!?])\s+|;\s+/).find(clause => signal.test(clause)) ?? null;
}

export function buildExperienceBank(records, profile) {
  const approved = (profile.approvedExperience ?? []).filter(record => record?.verification === 'approved');
  const employments = new Set(records.map(record => record.employment).filter(Boolean));
  const supplements = approved.map(record => {
    if (!employments.has(record.employment) || typeof record.text !== 'string' || record.text.trim().length < 20 ||
        typeof record.evidenceSource !== 'string' || !record.evidenceSource.trim() || /[\r\n]/.test(record.text)) {
      throw new Error('Approved experience needs an existing master employment heading, a single-line accomplishment and an evidence source.');
    }
    return { ...record, text: record.text.trim(), role: record.project || record.employment, supplementary: true };
  });
  const items = [...records, ...supplements].map(record => {
    const { text, role, employment } = record;
    const stableId = createHash('sha256').update(JSON.stringify([employment, role, record.original ?? text])).digest('hex').slice(0, 16);
    const ownership = /^(?:Led|Owned|Architected|Directed)\b/i.test(text) ? 'led' :
      /^(?:Collaborated|Partnered|Contributed|Helped|Supported|Assisted)\b/i.test(text) ? 'collaborated' : 'individual contribution';
    const scope = `${record.project ?? role}\n${text}`;
    return { id: `evidence-${stableId}`, role, employment, employer: employment?.match(/,\s*(.+?)(?=[A-Z][a-z]{2}\s+\d{4}|$)/)?.[1] ?? null,
      project: record.project ?? role, text, original: record.original ?? text, problem: record.problem ?? extractClause(text, /\b(?:problem|failures?|timeouts?|bottleneck|invalid|manual|risk)\b/i),
      individualContribution: text, ownership,
      technologies: [...new Set([...profile.search.skills, ...evidenceTerms])].filter(term => mentions(scope, term)),
      architecturalDecisions: record.architecturalDecisions ?? extractClause(text, /\b(?:contract-first|asynchronous|architect|resilien|cache|modular|schema|critical path)/i),
      businessOutcomes: record.businessOutcomes ?? extractClause(text, /\b(?:customers?|processing time|conversion|onboarding|business|adoption)\b/i),
      technicalOutcomes: record.technicalOutcomes ?? extractClause(text, /\b(?:reduc|improv|maintain|supported|off the critical path|coverage)/i),
      verifiedMetrics: text.match(/\b\d[\d,.]*(?:%|[KM]\+|\+ users| developers?| days?)\b|\b\d[\d,.]*%/g) ?? [],
      roleCategories: Object.entries(categories).filter(([, terms]) => terms.some(term => mentions(scope, term))).map(([category]) => category),
      evidenceSource: record.evidenceSource ?? 'master CV', verification: 'approved', supplementary: Boolean(record.supplementary),
    };
  });
  return [...new Map(items.map(record => [record.id, record])).values()];
}

import re

from cv_editor import rewrite, verified_recipe


# Each alternative uses facts from the verified recipe for the same source bullet.
ROLE_BULLETS = {
    'Led frontend delivery of scalable investment applications': (
        (('spring boot', 'microservices', 'full stack', 'infrastructure'),
         'Integrated Java/Spring Boot services across three enterprise microservices while leading delivery of investment applications.'),
    ),
    'Owned customer-facing financial calculators': (
        (('accessibility', 'onboarding', 'customer journeys'),
         'Translated complex investment requirements into accessible, responsive customer journeys, owning financial calculators, recommendations, projections and onboarding.'),
    ),
    'Contributed to Angular 20 upgrades': (
        (('reliability', 'performance', 'maintainability'),
         'Contributed to investment application reliability and maintainability by tuning performance, improving error handling and upgrading Angular 20 applications with reusable components and modular reactive state.'),
    ),
    'Implemented downstream resilience patterns': (
        (('graphql', 'retries', 'fault tolerance'),
         'Implemented GraphQL retries, exponential backoff for transient database timeouts and centralised exception handling to improve service resilience during partial failures.'),
    ),
    'Designed reusable event builders': (
        (('event driven', 'kafka', 'event streaming'),
         'Kept discovery and consent event publishing off the customer-facing critical path by designing reusable event builders and environment-specific topic and schema configuration.'),
    ),
    'Developed Splunk observability dashboards': (
        (('observability', 'incident response', 'monitoring'),
         'Built Splunk dashboards and anomaly detection to monitor APIs and support root-cause analysis, and used Dynatrace for application monitoring.'),
    ),
    'Led migration of a core repository': (
        (('developer experience', 'developer productivity', 'coding agents', 'ai assisted'),
         'Led adoption of AI-assisted development with Cursor and LLM-assisted code generation, adding automated test scaffolding and CI evaluation gates to the workflow.'),
    ),
    'Prototyped an MCP interface': (
        (('coding agents', 'developer tooling', 'model context protocol', 'mcp'),
         'Prototyped a Model Context Protocol (MCP) interface that exposed approved design-system components, props and usage guidance through machine-readable metadata and JSON schemas.'),
    ),
    'Designed and maintained 20+ reusable React': (
        (('react', 'component library', 'design system', 'design systems'),
         'Built and maintained reusable React and Angular design-system components used within an enterprise ecosystem of 7,000+ developers.'),
    ),
    'Embedded accessibility using semantic HTML': (
        (('accessibility', 'wcag', 'aria'),
         'Built accessible components with semantic HTML, ARIA, keyboard navigation and focus management. Tested with screen readers and explored axe-core automation against WCAG AA.'),
    ),
    'Optimised GraphQL integrations, caching': (
        (('lighthouse', 'frontend performance', 'web performance', 'frontend engineer'),
         'Improved Lighthouse performance by 15% and reduced API response times by 40% through GraphQL integration improvements, caching and code splitting.'),
    ),
    'Designed relational database schemas': (
        (('payments', 'webhooks', 'commerce'),
         'Designed payment processing, webhooks and order fulfilment alongside relational schemas, REST integrations and authentication for end-to-end commerce operations.'),
    ),
}

OPERATIONS_SIGNAL = re.compile(
    r'\b(?:Kafka|Splunk|Dynatrace|Docker|Kubernetes|CI/CD|microservices|monitoring|observability|resilien\w*|incident|'
    r'orchestration|rollouts?|deploy\w*|health checks|Vault|retries|Mockito|WireMock|infrastructure|Terraform|Jenkins|'
    r'GitHub Actions|Azure DevOps|production support|disaster recovery|backups?)\b', re.I)
NON_UI_AUTOMATION = re.compile(r'\b(?:Blue Prism|automated (?:deployments?|pipelines?|workflows?)|engineering automation)\b', re.I)


def search_text(text):
    return ' ' + re.sub(r'[^\w+#]+', ' ', text.casefold()).strip() + ' '


def matches(text, terms):
    searchable = search_text(text)
    return sum(weight for term, weight in terms.items() if term in searchable)


def coach_bullets(posting, sources, limit, terms, generated_bullets=None):
    """Choose bullets and return their wording, source index and authoring method."""
    generated_bullets = generated_bullets or {}
    context = search_text(' '.join([posting.get('title', ''), posting.get('description', '')]))
    ranked = []
    for index, (source, project_context) in enumerate(sources):
        if source.startswith(('Improved the customer journey, increasing engagement',
                              'Designed and shipped interactive applications and games')):
            continue
        recipe = verified_recipe(source)
        alternatives = ROLE_BULLETS.get(recipe[0], ()) if recipe else ()
        alternative = next((text for signals, text in alternatives
                            if any(search_text(signal) in context for signal in signals)), None)
        verified = rewrite(source.lstrip('•▪◦ '))
        generated = generated_bullets.get(verified)
        final = (generated or alternative or verified).replace('—', '–')
        if (posting.get('focus') in {'infrastructure', 'platform', 'devops'} and
                not (OPERATIONS_SIGNAL.search(verified) or NON_UI_AUTOMATION.search(verified))):
            continue
        score = max(matches(source, terms), matches(final, terms)) + 0.25 * matches(project_context, terms)
        if generated or alternative:
            score += 2
        if not score:
            continue
        if re.search(r'\d+(?:%|[KM]\+)|ahead of schedule', final):
            score += 0.8
        ranked.append((score, index, final, bool(generated)))

    selected = []
    word_sets = []
    for _, index, final, generated in sorted(ranked, key=lambda item: -item[0]):
        words = set(search_text(final).split())
        if any(len(words & existing) / max(1, len(words | existing)) > 0.6 for existing in word_sets):
            continue
        selected.append((index, final, generated))
        word_sets.append(words)
        if len(selected) == limit:
            break
    return selected

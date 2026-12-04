from hashlib import sha256
import re


# Each rewrite is tied to the original accomplishment, including its implementation and outcome.
REWRITES = [
    ('Led frontend delivery of scalable investment applications', 'Led delivery of investment applications in Angular 20, TypeScript, RxJS and NgRx, integrating Java/Spring Boot services across three enterprise microservices.'),
    ('Architected an end-to-end guided investment account discovery application', 'Architected a guided investment-account discovery journey, consolidating questionnaire logic, layouts, validation and error handling into reusable patterns; delivered two months ahead of schedule.'),
    ('Owned customer-facing financial calculators', 'Owned financial calculators, recommendations, projections and onboarding, translating complex investment requirements into accessible, responsive customer journeys.'),
    ('Contributed to Angular 20 upgrades', 'Contributed to the maintainability and reliability of investment applications through Angular 20 upgrades, reusable component architecture, modular reactive state, performance tuning and error handling.'),
    ('Designed and deployed Java/Spring Boot REST APIs', 'Designed and deployed contract-first Java/Spring Boot REST APIs for RRSP/TFSA tax savings and returning-user state, supporting investment recommendations, projections and onboarding.'),
    ('Built an enterprise middleware and orchestration layer', 'Built middleware to bridge internal tax projections and a third-party calculation engine, transforming requests and mapping results to internal DTOs and MongoDB documents.'),
    ('Implemented downstream resilience patterns', 'Improved service resilience during partial failures with exponential-backoff retries for transient database timeouts, centralised exception handling and GraphQL retries.'),
    ('Secured service endpoints with OAuth2', 'Secured APIs with OAuth2 resource-server authentication and JWTs, moved secrets to HashiCorp Vault and supported dependency remediation and secure SDLC practices.'),
    ('Maintained an 80% JaCoCo test-coverage threshold', 'Maintained an 80% JaCoCo coverage threshold across services through Mockito unit tests and WireMock integration tests that validated downstream behaviour.'),
    ('Built asynchronous Apache Kafka integrations', 'Built asynchronous Apache Kafka integrations for analytics, fraud and risk systems on a platform supporting 1.5M+ concurrent users and processing 500K+ events daily.'),
    ('Designed reusable event builders', 'Designed reusable event builders and environment-specific topic and schema configuration for discovery and consent events, keeping publishing off the customer-facing critical path.'),
    ('Developed Splunk observability dashboards', 'Reduced manual triage time by 60% by building Splunk dashboards and anomaly detection for API monitoring and root-cause analysis; monitored applications with Dynatrace.'),
    ('Led migration of a core repository', 'Led adoption of an AI-assisted development lifecycle across 40 engineers, integrating Cursor, LLM-assisted code generation, automated test scaffolding and CI evaluation gates; reduced development cycle time by 40%.'),
    ('Created reusable agent skills', 'Built reusable agent skills and repository-level context that steer coding agents towards approved libraries and architecture, including repeatable Kafka event creation.'),
    ('Accelerated feature delivery by approximately 30 days', 'Accelerated feature delivery by approximately 30 days through reusable components, AI-assisted planning and code generation, automated testing and developer tooling.'),
    ('Evaluated early GitHub Copilot', 'Evaluated early GitHub Copilot and Amazon CodeWhisperer for output accuracy and usability, reporting issues and testing additional coding-agent workflows with Devin, Claude and Codex.'),
    ('Built chatbot and self-service interfaces', 'Built chatbot and self-service interfaces backed by REST and GraphQL APIs and applied generative AI to debugging, code-quality analysis and test automation.'),
    ('Prototyped an MCP interface', 'Prototyped an MCP interface for design-system discovery, exposing approved components, props and usage guidance through machine-readable metadata and JSON schemas.'),
    ('Developed and optimised an Angular', 'Built and optimised an Angular, TypeScript, RxJS and NgRx mortgage-renewal application serving 50,000+ users across rate selection, payment changes, electronic signatures and related workflows.'),
    ('Optimised GraphQL integrations, caching', 'Reduced API response times by 40% and improved Lighthouse performance by 15% through GraphQL integration improvements, caching and code splitting.'),
    ('Implemented automated regression and component tests', 'Helped reduce production defects by 75% by expanding regression and component coverage with Jest, Cypress and RxJS marble tests.'),
    ('Designed and maintained 20+ reusable React', 'Designed and maintained 20+ reusable React and Angular components for an enterprise design system used across a 7,000+ developer ecosystem, reducing UI development time by 40%.'),
    ('Built composable UI primitives', 'Built composable form controls, modals and selection components with strict TypeScript APIs, discriminated unions and controlled variants to constrain invalid UI states.'),
    ('Created Storybook documentation', 'Improved component discoverability and cross-team adoption with interactive Storybook examples, documented states and implementation and migration guidance.'),
    ('Implemented design tokens', 'Standardised typography, colour and spacing across applications with design tokens and CSS custom properties, enabling consistent theming and reusable styles.'),
    ('Embedded accessibility using semantic HTML', 'Built accessibility into components through semantic HTML, ARIA, keyboard navigation, focus management and screen-reader testing; explored axe-core automation against WCAG AA.'),
    ('Partnered with designers to translate Figma', 'Partnered with designers to turn Figma specifications into responsive components, using CSS logical properties and localisation-friendly layouts for international audiences.'),
    ('Independently architected, designed and launched', 'Took two commerce platforms from concept to production, owning product and architecture decisions and delivering with Angular, TypeScript, Node.js, Supabase and Stripe.'),
    ('Designed relational database schemas', 'Designed relational schemas, REST integrations and authentication alongside payment processing, webhooks and order fulfilment for end-to-end commerce operations.'),
    ('Integrated Codex into rapid prototyping', 'Reduced development time by approximately 80% by integrating Codex into prototyping, implementation, automated testing and documentation.'),
    ('Trained a churn-risk model', 'Trained a churn-risk model and exposed predictions through a versioned FastAPI endpoint with typed Pydantic contracts, API-key authentication, health checks and pytest coverage.'),
    ('Exposed the same scoring logic', 'Exposed churn-risk scoring to AI agents through an MCP tool backed by a portable JSON model artefact, and documented a route for serving Databricks-trained exports.'),
]

# Guard the whole source statement, not just its distinctive opening.
SOURCE_HASHES = {'Led frontend delivery of scalable investment applications': 'e9c67e875776738e51465cccfe4b97056b312136c89b76b76f77130f1fd757f9',
 'Architected an end-to-end guided investment account discovery application': '96bd75e9b12a2b5ffa551aaa64ca3df1cfec02d3bbcb19a31fcdd0a9aff60e70',
 'Owned customer-facing financial calculators': '0ee1cc8694da13fe8dad08731650185f499f1f94f089483c505d77e9e103dc1a',
 'Contributed to Angular 20 upgrades': '7c703f1387a58ada30b5d0a5be5e3ea8753da99134396e3c7c3323d39e70f94c',
 'Designed and deployed Java/Spring Boot REST APIs': 'a1f1b0b5320ad852ad21f6c13c6edcd579e1cdd9679e4faa3705027e30a8b912',
 'Built an enterprise middleware and orchestration layer': '4e820fb36cfcd7eb3a2dac43ccf6b9ce3978616d8d934ff9187f144b1080c3b6',
 'Implemented downstream resilience patterns': '6776edd32210ce5593730fe377de5f485e0db00db2ccc0c0b55e0e374b540e55',
 'Secured service endpoints with OAuth2': 'e11ee3ff83db88553a043e02883c91749af561c31792dd54714eb1eff3f705fb',
 'Maintained an 80% JaCoCo test-coverage threshold': '9487c61a5b19fb79507fdf768ae0a4f18239bfd6e6a8d1c52f07db060c2b8f22',
 'Built asynchronous Apache Kafka integrations': '8251d458d4714003cd0840c5f6c1c9d5433163a6e684e89a7eca1f2f9daac7c9',
 'Designed reusable event builders': 'eb88b04a00ac9fb3690719daf4ccbd838cc3ca60dfe1d117a1e43559c343801d',
 'Developed Splunk observability dashboards': '3fbe6f6dae272814d2215bbe26348979843c08a180071e08c05bc353363c6875',
 'Led migration of a core repository': 'a044fd1dcb7ade7c840a126e9f6cff08c873fc93c2ebece54aff2a1735f29cfe',
 'Created reusable agent skills': '4f10b1273b343545abcae6b2037f60b8c6792587842315e57719bf82225c414c',
 'Accelerated feature delivery by approximately 30 days': 'b47d33349a8c8219962a017c705b065016dfb2c49f63dd7cb4add06517e31cd3',
 'Evaluated early GitHub Copilot': '4eabadd2cac95c5e575b957fffb6268246571f2604ed22c2dad82ecc8ad539eb',
 'Built chatbot and self-service interfaces': 'a17ce775f0bf91f8115f668e5c8b2551f467f8fc546ad400caff912b2585a1fc',
 'Prototyped an MCP interface': '0dc1ac9ccd7adb684432e7422ad65c27dda481a000575e8f64c0d1ceb9929a50',
 'Developed and optimised an Angular': '6525630351bbb151eb6794e8a43ae8916e0e3197fac40559f03741afa8ada796',
 'Optimised GraphQL integrations, caching': '71add230eb2f0b423175528e4db7d012254d5e36aad24f460c8aafd39ed39127',
 'Implemented automated regression and component tests': '40913777f09991ae5d4f5b5cc754870e42221d3057e570fc0974aa57f3168453',
 'Designed and maintained 20+ reusable React': '35a992b2d7bd30a618f22486810754575d93105511118e06f45180c10561c46f',
 'Built composable UI primitives': '2d25bb5876806667d1b27b18bbf35a403428dc2180c84b37a83e5c0fab6d4657',
 'Created Storybook documentation': '1fe86aa937a670136b34a36554498fa9d1f326561ea1bba7528d39d17d8d6d43',
 'Implemented design tokens': '55ca9d64c176e81d4976c706ab6d9c4a6e5c1015618febcca3a9f43e0e3e1fd1',
 'Embedded accessibility using semantic HTML': '38f917ffc31aa98bd43bd6fd20faeff292c081f0f3de93ca2513fbcdb76d5989',
 'Partnered with designers to translate Figma': '5760d6bdb54e2cb26c48755d54fdbc425832cc7d504060b3ce8e1d21c4f40d16',
 'Independently architected, designed and launched': 'e556983b22e0bf98df77fae1af5d4a62ad22e3b61f8efa11abb0072c776af536',
 'Designed relational database schemas': '2656beddc79ba1bdbdb09520b25a7811a6236d67bd3cd6c5f2c049ca127f67d9',
 'Integrated Codex into rapid prototyping': '18c1e422d98a0821287a5bd80ef7b35bb435a15bba8f126309f4a50513a3625e',
 'Trained a churn-risk model': '8e59f72e6639a1f141e064e760c06b20e03c0da4fb89bd6c684092ce8126fd45',
 'Exposed the same scoring logic': '381e8a1ed35062fa499328b9636164c7ccecd2511ae6f8dde44a7eb582f9e06d'}


MEASUREMENTS_AWAITING_CONFIRMATION = {'Accelerated feature delivery by approximately 30 days': 'Improved feature delivery through reusable components, AI-assisted '
                                                          'planning and code generation, automated testing and developer '
                                                          'tooling.',
 'Architected an end-to-end guided investment account discovery application': 'Architected a guided investment-account discovery '
                                                                              'journey with reusable questionnaire logic, '
                                                                              'layouts, validation and error handling.',
 'Built asynchronous Apache Kafka integrations': 'Built asynchronous Apache Kafka integrations to supply downstream analytics, '
                                                 'fraud and risk systems.',
 'Designed and maintained 20+ reusable React': 'Designed and maintained reusable React and Angular components for an enterprise '
                                               'design system used within a 7,000+ developer ecosystem.',
 'Developed Splunk observability dashboards': 'Built Splunk dashboards and anomaly detection for API monitoring and root-cause '
                                              'analysis, and used Dynatrace for application monitoring.',
 'Implemented automated regression and component tests': 'Expanded regression and component coverage with Jest, Cypress and RxJS '
                                                         'marble testing.',
 'Integrated Codex into rapid prototyping': 'Integrated Codex into prototyping, implementation, automated testing and '
                                            'documentation workflows.',
 'Led migration of a core repository': 'Led adoption of an AI-assisted development lifecycle, integrating Cursor, LLM-assisted '
                                       'code generation, automated test scaffolding and CI evaluation gates.'}

UPDATED_SOURCE_HASHES = {'Accelerated feature delivery by approximately 30 days': 'b47d33349a8c8219962a017c705b065016dfb2c49f63dd7cb4add06517e31cd3',
 'Architected an end-to-end guided investment account discovery application': '96bd75e9b12a2b5ffa551aaa64ca3df1cfec02d3bbcb19a31fcdd0a9aff60e70',
 'Built an enterprise middleware and orchestration layer': '2a412062c8908479ed09f5e66f1ee87877174da26369f878f020a962bdc7d114',
 'Built asynchronous Apache Kafka integrations': '8251d458d4714003cd0840c5f6c1c9d5433163a6e684e89a7eca1f2f9daac7c9',
 'Built chatbot and self-service interfaces': 'a17ce775f0bf91f8115f668e5c8b2551f467f8fc546ad400caff912b2585a1fc',
 'Built composable UI primitives': '2d25bb5876806667d1b27b18bbf35a403428dc2180c84b37a83e5c0fab6d4657',
 'Contributed to Angular 20 upgrades': '7c703f1387a58ada30b5d0a5be5e3ea8753da99134396e3c7c3323d39e70f94c',
 'Created Storybook documentation': '1fe86aa937a670136b34a36554498fa9d1f326561ea1bba7528d39d17d8d6d43',
 'Created reusable agent skills': '4f10b1273b343545abcae6b2037f60b8c6792587842315e57719bf82225c414c',
 'Designed and deployed Java/Spring Boot REST APIs': 'a1f1b0b5320ad852ad21f6c13c6edcd579e1cdd9679e4faa3705027e30a8b912',
 'Designed and maintained 20+ reusable React': '6ca33a2d9c382911e5fe9ab3e9ebe61d3ddac7d43ad99bb7e024ec1b38e805e7',
 'Designed relational database schemas': '2656beddc79ba1bdbdb09520b25a7811a6236d67bd3cd6c5f2c049ca127f67d9',
 'Designed reusable event builders': 'eb88b04a00ac9fb3690719daf4ccbd838cc3ca60dfe1d117a1e43559c343801d',
 'Developed Splunk observability dashboards': '3fbe6f6dae272814d2215bbe26348979843c08a180071e08c05bc353363c6875',
 'Developed and optimised an Angular': '6525630351bbb151eb6794e8a43ae8916e0e3197fac40559f03741afa8ada796',
 'Embedded accessibility using semantic HTML': '38f917ffc31aa98bd43bd6fd20faeff292c081f0f3de93ca2513fbcdb76d5989',
 'Evaluated early GitHub Copilot': '4eabadd2cac95c5e575b957fffb6268246571f2604ed22c2dad82ecc8ad539eb',
 'Exposed the same scoring logic': '381e8a1ed35062fa499328b9636164c7ccecd2511ae6f8dde44a7eb582f9e06d',
 'Implemented automated regression and component tests': '40913777f09991ae5d4f5b5cc754870e42221d3057e570fc0974aa57f3168453',
 'Implemented design tokens': '55ca9d64c176e81d4976c706ab6d9c4a6e5c1015618febcca3a9f43e0e3e1fd1',
 'Implemented downstream resilience patterns': '6776edd32210ce5593730fe377de5f485e0db00db2ccc0c0b55e0e374b540e55',
 'Independently architected, designed and launched': 'e556983b22e0bf98df77fae1af5d4a62ad22e3b61f8efa11abb0072c776af536',
 'Integrated Codex into rapid prototyping': '18c1e422d98a0821287a5bd80ef7b35bb435a15bba8f126309f4a50513a3625e',
 'Led frontend delivery of scalable investment applications': 'e9c67e875776738e51465cccfe4b97056b312136c89b76b76f77130f1fd757f9',
 'Led migration of a core repository': 'a044fd1dcb7ade7c840a126e9f6cff08c873fc93c2ebece54aff2a1735f29cfe',
 'Maintained an 80% JaCoCo test-coverage threshold': '9487c61a5b19fb79507fdf768ae0a4f18239bfd6e6a8d1c52f07db060c2b8f22',
 'Optimised GraphQL integrations, caching': '71add230eb2f0b423175528e4db7d012254d5e36aad24f460c8aafd39ed39127',
 'Owned customer-facing financial calculators': '0ee1cc8694da13fe8dad08731650185f499f1f94f089483c505d77e9e103dc1a',
 'Partnered with designers to translate Figma': '5760d6bdb54e2cb26c48755d54fdbc425832cc7d504060b3ce8e1d21c4f40d16',
 'Prototyped an MCP interface': '0dc1ac9ccd7adb684432e7422ad65c27dda481a000575e8f64c0d1ceb9929a50',
 'Secured service endpoints with OAuth2': 'e11ee3ff83db88553a043e02883c91749af561c31792dd54714eb1eff3f705fb',
 'Trained a churn-risk model': '8e59f72e6639a1f141e064e760c06b20e03c0da4fb89bd6c684092ce8126fd45'}


def verified_recipe(text):
    digest = sha256(text.encode()).hexdigest()
    for prefix, revised in REWRITES:
        if text.startswith(prefix) and digest in {SOURCE_HASHES.get(prefix), UPDATED_SOURCE_HASHES.get(prefix)}:
            return prefix, MEASUREMENTS_AWAITING_CONFIRMATION.get(prefix, revised)


def rewrite(text):
    recipe = verified_recipe(text)
    if recipe:
        return re.sub(r'; ([a-z])', lambda match: '. ' + match[1].upper(), recipe[1])
    return text

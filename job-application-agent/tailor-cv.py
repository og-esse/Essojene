import copy
import json
import re
import sys
from datetime import datetime
from xml.dom import minidom
from zipfile import ZipFile
from cv_editor import rewrite
from resume_coach import coach_bullets, matches, search_text


WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'


def elements(node, name):
    return list(node.getElementsByTagNameNS(WORD, name))


def paragraph_text(paragraph):
    return ''.join(child.data for node in elements(paragraph, 't')
                   for child in node.childNodes if child.nodeType == child.TEXT_NODE)


def source_texts(paragraphs):
    return [paragraph_text(paragraph).strip() for paragraph in paragraphs]


def is_bullet(paragraph, bullet_ids):
    styles = elements(paragraph, 'pStyle')
    style = styles[0].getAttributeNS(WORD, 'val') if styles else ''
    numbers = elements(paragraph, 'numId')
    number = numbers[0].getAttributeNS(WORD, 'val') if numbers else ''
    return ('bullet' in style.lower() or number in bullet_ids or
            paragraph_text(paragraph).lstrip().startswith(('•', '▪', '◦')))


def bullet_numbers(archive):
    if 'word/numbering.xml' not in archive.namelist():
        return set()
    numbering = minidom.parseString(archive.read('word/numbering.xml'))
    bullet_templates = {node.getAttributeNS(WORD, 'abstractNumId') for node in elements(numbering, 'abstractNum')
                        if elements(node, 'numFmt') and all(level.getAttributeNS(WORD, 'val') == 'bullet'
                                                           for level in elements(node, 'numFmt'))}
    return {node.getAttributeNS(WORD, 'numId') for node in elements(numbering, 'num')
            if any(parent.getAttributeNS(WORD, 'val') in bullet_templates for parent in elements(node, 'abstractNumId'))}


def add_paragraph(doc, before, text, bold=False):
    prefix = before.prefix
    paragraph, run, value = [doc.createElementNS(WORD, f'{prefix}:{name}' if prefix else name) for name in ('p', 'r', 't')]
    if bold:
        properties, weight = [doc.createElementNS(WORD, f'{prefix}:{name}' if prefix else name) for name in ('rPr', 'b')]
        properties.appendChild(weight)
        run.appendChild(properties)
    value.appendChild(doc.createTextNode(text))
    run.appendChild(value)
    paragraph.appendChild(run)
    before.parentNode.insertBefore(paragraph, before)


def heading_level(paragraph):
    styles = elements(paragraph, 'pStyle')
    if not styles:
        return 0
    value = styles[0].getAttributeNS(WORD, 'val').lower().replace(' ', '')
    match = re.fullmatch(r'heading([1-6])', value)
    return int(match.group(1)) if match else 0


def write_runs(paragraph, fragments):
    runs = [run for run in elements(paragraph, 'r') if run.parentNode is paragraph]
    if not runs or elements(paragraph, 'hyperlink') or not all(elements(run, 't') for run in runs):
        return
    template = min(runs, key=lambda run: bool(elements(run, 'b') and
        elements(run, 'b')[0].getAttributeNS(WORD, 'val') not in {'0', 'false', 'off'}))
    for run in runs:
        paragraph.removeChild(run)
    for fragment, bold in fragments:
        if not fragment:
            continue
        run = template.cloneNode(deep=True)
        for child in list(run.childNodes):
            if child.localName != 'rPr':
                run.removeChild(child)
        prefix = run.prefix
        create = lambda name: paragraph.ownerDocument.createElementNS(WORD, f'{prefix}:{name}' if prefix else name)
        properties = elements(run, 'rPr')
        props = properties[0] if properties else run.appendChild(create('rPr'))
        for existing in elements(props, 'b'):
            props.removeChild(existing)
        weight = props.appendChild(create('b'))
        weight.setAttributeNS(WORD, f'{prefix}:val' if prefix else 'val', '1' if bold else '0')
        value = run.appendChild(create('t'))
        value.setAttribute('xml:space', 'preserve')
        value.appendChild(paragraph.ownerDocument.createTextNode(fragment))
        paragraph.appendChild(run)


def emphasise(text, terms):
    highlights = [match.group() for match in re.finditer(r'\b\d[\d.,]*(?:%|[MK]\+|\+(?=\s))', text)]
    highlights += [term.strip() for term, weight in sorted(terms.items(), key=lambda pair: -pair[1])
                   if weight >= 3 and term.strip() and re.search(r'(?<!\w)' + re.escape(term.strip()) + r'(?!\w)', text, re.I)]
    if not highlights:
        return [(text, False)]
    pattern = re.compile('(' + '|'.join(re.escape(value) for value in highlights[:2]) + ')', re.I)
    return [(part, index % 2 == 1) for index, part in enumerate(pattern.split(text))]


def rewrite_summary(paragraph, settings, full_text, evidence, terms, employment):
    focus = settings['focus']
    if settings.get('operational') or focus in {'software', 'backend'}:
        experience = ' '.join(evidence)
        months = set()
        for role in employment:
            if not re.match(r'^(?:Senior )?Software Engineer, Royal Bank of Canada', role):
                continue
            for start, end in re.findall(r'([A-Za-z]{3} \d{4})\s*[–-]\s*([A-Za-z]{3} \d{4}|Present)', role):
                dates = [datetime.strptime(value, '%b %Y') if value != 'Present' else datetime.now() for value in [start, end]]
                first, last = [12 * date.year + date.month for date in dates]
                months.update(range(first, last + 1))
        years = len(months) // 12
        years_text = f'{years}+ years of ' if years else ''
        domain = 'enterprise banking ' if 'royal bank of canada' in full_text.casefold() else ''
        strengths = []
        for signal, label in [(r'Kafka|microservices', 'event-driven and distributed systems'),
                              (r'Splunk|Dynatrace|monitoring|observability', 'production monitoring'),
                              (r'CI/CD|automati|tooling', 'engineering automation'),
                              (r'resilience|retries|root.cause|incident', 'service reliability')]:
            if re.search(signal, experience, re.I):
                strengths.append(label)
        sentence = f' with {years_text}experience building and supporting {domain}software.'
        if strengths:
            sentence += ' Experience spans ' + ', '.join(strengths[:-1]) + (' and ' if len(strengths) > 1 else '') + strengths[-1] + '.'
        write_runs(paragraph, [('Software engineer', True), (sentence, False)])
        return
    focus_lines = {
        'react': ('frontend engineering', 'React and TypeScript', 'reusable components and accessible design systems'),
        'angular': ('frontend engineering', 'Angular, TypeScript, RxJS and NgRx', 'accessible enterprise applications and reactive state management'),
        'design': ('frontend engineering and design systems', 'React, Angular and Storybook', 'reusable components, accessibility and consistent theming'),
        'fullstack': ('frontend and full-stack engineering', 'TypeScript, Java and Spring Boot', 'customer-facing applications, API integrations and backend services'),
        'backend': ('backend and full-stack engineering', 'Java, Spring Boot and Node.js', 'service integrations and resilience'),
        'ai': ('AI software engineering', 'Python, FastAPI and MCP', 'model serving and workflow automation'),
        'frontend': ('frontend engineering', 'React, Angular and TypeScript', 'accessible applications, reusable architecture and automated testing'),
    }
    if not all(term in full_text.casefold() for term in ['senior software engineer', 'frontend', 'accessible']):
        return
    specialism, stack, delivery = focus_lines[focus]
    technologies = re.split(r', | and ', stack)
    if not all(term.casefold() in full_text.casefold() for term in technologies):
        return
    examples = [
        ('tax savings and returning-user state', 'Recent work includes contract-first APIs for investment tax savings and returning-user state.'),
        ('a third-party calculation engine', 'Bridged investment tax projections and a third-party calculation engine through middleware and explicit data contracts.'),
        ('1.5M+ concurrent users', 'Built Kafka integrations on a financial platform supporting 1.5M+ concurrent users.'),
        ('40 engineers', 'Led AI-assisted engineering adoption across 40 engineers, cutting development cycle time by 40%.'),
        ('MCP interface for design-system discovery', 'Prototyped an MCP interface that makes approved UI components discoverable to coding agents.'),
        ('50,000+ users', 'Built and optimised mortgage-renewal workflows serving 50,000+ users.'),
        ('improved Lighthouse performance by 15%', 'Improved mortgage-platform performance through GraphQL, caching and code splitting, reducing API response times by 40%.'),
        ('20+ reusable React and Angular', 'Reduced UI development time by 40% through reusable React and Angular components for an enterprise design system.'),
        ('interactive Storybook examples', 'Supported design-system adoption through interactive Storybook examples and migration guidance.'),
        ('two commerce platforms from concept', 'Owned end-to-end delivery of two commerce platforms with payment integrations.'),
        ('versioned FastAPI endpoint', 'Built a model-serving proof of concept with a versioned FastAPI endpoint for churn-risk predictions.'),
        ('two months ahead of schedule', 'Delivered a guided investment-account discovery journey two months ahead of schedule.'),
    ]
    candidates = [(matches(item, terms) + (8 if settings.get('theme') == 'internal tools' and trigger == '40 engineers' else 0), summary)
                  for item in evidence for trigger, summary in examples if trigger in item]
    achievement = max(candidates, default=(0, ''), key=lambda candidate: candidate[0])[1]
    identity = {'react': 'Frontend engineer', 'angular': 'Angular engineer', 'design': 'Design systems engineer',
                'backend': 'Backend engineer', 'fullstack': 'Full-stack engineer', 'ai': 'Software engineer',
                'frontend': 'Frontend engineer'}[focus]
    write_runs(paragraph, [(identity, True), (' with experience in ', False), (stack, True),
                           ('. ', False), *emphasise(achievement, terms)])


def infrastructure_skills(skills, evidence, compact):
    groups = {
        'Engineering & delivery': ['Python', 'Go', 'Java', 'Spring Boot', 'Docker', 'Kubernetes', 'Jenkins', 'GitHub Actions', 'Azure DevOps', 'CI/CD', 'AWS', 'GCP', 'Terraform'],
        'Distributed systems & data': ['Apache Kafka', 'microservices', 'REST', 'PostgreSQL', 'MongoDB', 'MySQL', 'HashiCorp Vault'],
        'Observability & testing': ['Splunk', 'Dynatrace', 'Prometheus', 'OpenTelemetry', 'Grafana', 'Mockito', 'WireMock', 'JaCoCo', 'pytest'],
    }
    available = search_text(' '.join(skills + evidence))
    return [(category, [item for item in candidates if search_text(item) in available][:(8 if compact < 2 else 6)])
            for category, candidates in groups.items()]



def heading_marker(paragraph):
    value = paragraph_text(paragraph).strip().casefold()
    if value.startswith('professional experience'):
        return 'experience'
    if value in {'technical skills', 'skills', 'core skills'}:
        return 'skills'
    if value.startswith('education'):
        return 'education'
    if value.startswith('selected technical projects') or value == 'projects':
        return 'projects'
    if value.startswith('independent product'):
        return 'product'
    return ''


def clean_paragraph(paragraph):
    for tag in ['pageBreakBefore', 'lastRenderedPageBreak', 'keepNext']:
        for item in elements(paragraph, tag):
            item.parentNode.removeChild(item)
    for item in elements(paragraph, 'br'):
        if item.getAttributeNS(WORD, 'type') == 'page':
            item.parentNode.removeChild(item)


def build_concise_cv(doc, body, paragraphs, bullet_ids, settings, terms):
    headings = {}
    employment = {}
    skills = []
    projects = {}
    degree = None
    section = ''
    owner = None
    context = ''
    summary = None
    for paragraph in paragraphs:
        text = paragraph_text(paragraph).strip()
        level = heading_level(paragraph)
        if level == 1:
            section = heading_marker(paragraph)
            if section:
                headings.setdefault(section, paragraph)
            if text.casefold().startswith('professional summary') or text.casefold() in {'summary', 'profile'}:
                section = 'summary'
                headings['summary'] = paragraph
            continue
        if section == 'summary' and text and summary is None:
            summary = paragraph
        if section == 'skills' and is_bullet(paragraph, bullet_ids):
            skills.append(paragraph)
        if section == 'education' and level == 2 and text.casefold().startswith('bachelor'):
            degree = paragraph
        if section in {'experience', 'product'} and level == 2:
            owner = text
            employment.setdefault(owner, {'heading': paragraph, 'records': []})
            context = text
        if section in {'experience', 'product'} and level == 3:
            context = text
        if section in {'experience', 'product'} and owner and is_bullet(paragraph, bullet_ids):
            employment[owner]['records'].append({'node': paragraph, 'text': text, 'context': context, 'owner': owner})
        if section == 'projects' and level in {2, 3}:
            owner = text
            projects[owner] = {'heading': paragraph, 'records': []}
        if section == 'projects' and owner in projects and is_bullet(paragraph, bullet_ids):
            projects[owner]['records'].append({'node': paragraph, 'text': text, 'context': owner, 'owner': owner})

    if not summary or not degree or not employment or not skills:
        raise ValueError('The master CV needs summary, technical skills, employment and degree sections for concise tailoring.')
    for record in settings.get('supplementary', []):
        role = employment.get(record['employment'])
        if role is None or not role['records']:
            continue
        role['records'].append({'node': role['records'][0]['node'], 'text': record['text'],
                                'context': record.get('project') or record['employment'], 'owner': record['employment']})
    compact = settings['compact']
    extra = settings.get('extra', 0)
    focus = settings['focus']
    operational = settings.get('operational', False)
    project_relevant = focus == 'ai' or settings.get('quantitative', False) or (operational and compact < 2)

    def prepare_bullets(records, count):
        evidence = [(record['text'], record['context']) for record in records]
        return [(records[index], final, generated) for index, final, generated in
                coach_bullets(settings.get('posting', {}), evidence, count, terms, settings.get('generatedBullets'))]

    selected_jobs = []
    for key, job in employment.items():
        if key.startswith('Senior Software Engineer'):
            count = (5, 4, 3)[compact] + (extra + 1) // 2
        elif key.startswith('Software Engineer'):
            count = (3, 3, 2)[compact] + extra // 2
        elif operational and extra >= 3 and key.startswith(('Automations Analyst', 'Technical Systems Analyst')):
            count = 1
        else:
            continue
        if operational:
            count = min(count, 6 if key.startswith('Senior Software Engineer') else 3)
        bullets = prepare_bullets(job['records'], count)
        if bullets:
            selected_jobs.append((job['heading'], bullets))
    selected_projects = []
    if project_relevant:
        ranked = sorted(projects.values(), key=lambda project: -matches(paragraph_text(project['heading']), terms))
        for project in ranked if operational else ranked[:1]:
            bullets = prepare_bullets(project['records'], 1 if operational else (2, 1, 1)[compact] + extra // 5)
            if bullets:
                selected_projects.append((project['heading'], bullets))
                break

    skill_groups = []
    for paragraph in skills:
        text = paragraph_text(paragraph)
        category, separator, content = text.partition(':')
        if not separator:
            continue
        # Preserve technology names and parenthetical qualifiers from the master.
        candidates = re.split(r',\s*(?![^()]*\))|;\s*', content.strip().rstrip('.'))
        relevant = [(matches(item, terms), item) for item in candidates if matches(item, terms) > 0]
        relevant.sort(key=lambda pair: -pair[0])
        if relevant:
            skill_groups.append((sum(score for score, _ in relevant), paragraph, category,
                                 [item for _, item in relevant[:(5 if compact == 0 else 4) + extra // 3]]))
    skill_groups.sort(key=lambda group: -group[0])
    source_skills = source_texts(skills)
    if operational:
        evidence = [rewrite(record['text']) for owner, job in employment.items() if not owner.startswith('Founding')
                    for record in job['records']]
        skill_groups = [(0, skills[0], category, items) for category, items in infrastructure_skills(source_skills, evidence, compact) if items]
    else:
        skill_groups = skill_groups[:3]

    full_text = ' '.join(source_texts(paragraphs))
    original_nodes = list(body.childNodes)
    section_properties = next((node for node in original_nodes if node.nodeType == node.ELEMENT_NODE and node.localName == 'sectPr'), None)
    for node in original_nodes:
        body.removeChild(node)
    def append(paragraph):
        node = paragraph.cloneNode(deep=True)
        clean_paragraph(node)
        body.appendChild(node)
        return node
    # Keep the contact and right-to-work lines, including original hyperlink runs.
    for paragraph in paragraphs:
        if heading_level(paragraph):
            break
        text = paragraph_text(paragraph).strip()
        if not text:
            continue
        if text.startswith('Senior Software Engineer'):
            continue
        append(paragraph)
    if settings['rightToWork'] and not re.search(r'\bright to work\b', full_text, re.I):
        anchor = append(headings['summary'])
        add_paragraph(doc, anchor, settings['rightToWork'])
        body.removeChild(anchor)

    append(headings['summary'])
    summary_node = append(summary)
    append(headings['skills'])
    for _, paragraph, category, values in skill_groups:
        node = append(paragraph)
        write_runs(node, [(category + ': ', True), (', '.join(values), False)])
    append(headings['experience'])
    rewrites = []
    selections = []

    def append_bullets(bullets):
        for record, final, generated in bullets:
            node = append(record['node'])
            write_runs(node, emphasise(final, terms))
            rewrites.append({'source': record['text'], 'support': rewrite(record['text'].lstrip('•▪◦ ')),
                             'final': paragraph_text(node).strip(), 'generated': generated})
            selections.append({'employment': record['owner'], 'context': record['context'], 'source': record['text']})

    for heading, bullets in selected_jobs:
        append(heading)
        append_bullets(bullets)
    education = append(headings['education'])
    write_runs(education, [('EDUCATION', False)])
    append(degree)
    if selected_projects:
        project_heading = append(headings['projects'])
        write_runs(project_heading, [('PROJECTS', False)])
        for heading, bullets in selected_projects:
            node = append(heading)
            # Project titles are ordinary paragraphs, with no nested section hierarchy.
            for style in elements(node, 'pStyle'):
                style.setAttributeNS(WORD, 'w:val', 'Normal')
            append_bullets(bullets)
    rewrite_summary(summary_node, settings, full_text, [rewrite(item['source']) for item in rewrites], terms, employment)
    if section_properties:
        for footer in elements(section_properties, 'footerReference'):
            section_properties.removeChild(footer)
        body.appendChild(section_properties)
    # Leave font sizes and margins as defined by the original template.
    # Keep employment headings with their first bullet, but allow long entries to flow.
    for paragraph in elements(body, 'p'):
        if heading_level(paragraph):
            properties = elements(paragraph, 'pPr')
            props = properties[0] if properties else paragraph.insertBefore(doc.createElementNS(WORD, 'w:pPr'), paragraph.firstChild)
            props.appendChild(doc.createElementNS(WORD, 'w:keepNext'))
    return {'rewrites': rewrites, 'selections': selections, 'skills': [category for _, _, category, _ in skill_groups],
            'summary': paragraph_text(summary_node).strip(), 'sourceSkills': source_skills,
            'founderIncluded': any(paragraph_text(heading).startswith('Founding') for heading, _ in selected_jobs),
            'projectsIncluded': bool(selected_projects), 'compact': compact,
            'secondPageEvidence': ['Relevant technical proof of concept'] * bool(selected_projects and not operational)}


def remove_private_material(document):
    body = elements(document, 'body')[0]
    private = False
    for node in list(body.childNodes):
        if node.nodeType != node.ELEMENT_NODE:
            continue
        if node.localName == 'p' and paragraph_text(node).strip().upper().startswith('PRIVATE VERIFICATION APPENDIX'):
            private = True
        styles = elements(node, 'pStyle')
        private_note = any(style.getAttributeNS(WORD, 'val') == 'PrivateNote' for style in styles)
        if private or private_note:
            if node.localName != 'sectPr':
                body.removeChild(node)


def extract_evidence(source, experience_only=False):
    with ZipFile(source) as master:
        document = minidom.parseString(master.read('word/document.xml'))
        remove_private_material(document)
        bullet_ids = bullet_numbers(master)
        preceding = ''
        section = ''
        employment = ''
        records = []
        for paragraph in elements(document, 'p'):
            text = paragraph_text(paragraph).strip()
            if not text:
                continue
            if experience_only:
                level = heading_level(paragraph)
                if level == 1:
                    section = heading_marker(paragraph)
                    preceding = ''
                    employment = ''
                if section not in {'experience', 'projects'}:
                    continue
                if section == 'experience' and level == 2:
                    employment = text
            if is_bullet(paragraph, bullet_ids):
                bullet = text.lstrip('•▪◦ ')
                if bullet.startswith(('Improved the customer journey, increasing engagement', 'Designed and shipped interactive applications and games')):
                    continue
                if len(bullet.split()) >= 6 and not re.search(r'@|https?://', bullet):
                    role = preceding if preceding and len(preceding) <= 150 and not re.search(r'@|https?://', preceding) else 'Master CV'
                    record = {'role': role, 'text': rewrite(bullet)}
                    if experience_only:
                        record.update({'employment': employment, 'project': preceding, 'original': bullet})
                    records.append(record)
            elif not experience_only or level in {2, 3}:
                preceding = text
        return records


def apply_format_template(content_document, template):
    formatted = minidom.parseString(template.read('word/document.xml'))
    target = elements(formatted, 'body')[0]
    patterns = [node for node in target.childNodes if node.nodeType == node.ELEMENT_NODE and node.localName == 'p']
    text = paragraph_text
    def find(value):
        return next(node for node in patterns if text(node).strip() == value)
    summary_heading = find('PROFESSIONAL SUMMARY')
    skills_heading = find('SKILLS')
    experience_heading = find('EXPERIENCE')
    education_heading = find('EDUCATION')
    summary_pattern = patterns[patterns.index(summary_heading) + 1]
    skill_pattern = patterns[patterns.index(skills_heading) + 1]
    role_pattern = patterns[patterns.index(experience_heading) + 1]
    bullet_pattern = patterns[patterns.index(experience_heading) + 2]
    degree_pattern = patterns[patterns.index(education_heading) + 1]
    section_properties = next(node for node in target.childNodes if node.nodeType == node.ELEMENT_NODE and node.localName == 'sectPr')
    for node in list(target.childNodes):
        target.removeChild(node)
    # The example owns all document formatting, page settings and contact hyperlinks.
    for node in patterns[:patterns.index(summary_heading)]:
        target.appendChild(node.cloneNode(deep=True))
    section = None
    source = elements(content_document, 'body')[0]
    for node in list(source.childNodes):
        if node.nodeType != node.ELEMENT_NODE or node.localName != 'p':
            continue
        value = text(node).strip()
        level = heading_level(node)
        if level == 1:
            section = heading_marker(node)
            if value.upper().startswith('PROFESSIONAL SUMMARY'):
                section = 'summary'
            pattern = {'summary': summary_heading, 'skills': skills_heading,
                       'experience': experience_heading, 'education': education_heading,
                       'projects': education_heading}.get(section)
            if pattern:
                clone = pattern.cloneNode(deep=True)
                if section == 'projects':
                    values = elements(clone, 't')
                    values[0].firstChild.data = 'PROJECTS'
                target.appendChild(clone)
            continue
        if not section or not value:
            continue
        if section in {'experience', 'education'} and level == 2:
            # Use the example's role, employer and date runs, preserving its tab stops.
            clone = (degree_pattern if section == 'education' else role_pattern).cloneNode(deep=True)
            date = re.search(r'(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}\s*[–-]\s*(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}|Present)', value)
            if not date:
                raise ValueError('An employment or education date could not be read from the master.')
            title, separator, organisation = value[:date.start()].rstrip().partition(', ')
            nodes = elements(clone, 't')
            replacements = [title + separator, organisation, date.group()]
            nodes[0].firstChild.data = replacements[0]
            nodes[1].firstChild.data = replacements[1]
            for entry in nodes[2:-1]:
                if entry.firstChild:
                    entry.firstChild.data = ''
            nodes[-1].firstChild.data = replacements[2]
        else:
            pattern = summary_pattern if section == 'summary' else skill_pattern if section == 'skills' else bullet_pattern
            clone = pattern.cloneNode(deep=True)
            fragments = []
            for run in elements(node, 'r'):
                content = ''.join(t.firstChild.data if t.firstChild else '' for t in elements(run, 't'))
                bold = any(weight.getAttributeNS(WORD, 'val') not in {'0', 'false', 'off'} for weight in elements(run, 'b'))
                if content:
                    fragments.append((content, bold))
            write_runs(clone, fragments or [(value, False)])
            if section == 'projects' and not is_bullet(node, bullet_numbers(template)):
                for number in elements(clone, 'numPr'):
                    number.parentNode.removeChild(number)
        target.appendChild(clone)
    # Remove redundant line breaks in the name paragraph without changing its typography.
    header = elements(target, 'p')[0]
    breaks = elements(header, 'br')
    for item in breaks[1:]:
        item.parentNode.removeChild(item)
    width = int(elements(section_properties, 'pgSz')[0].getAttributeNS(WORD, 'w'))
    margins = elements(section_properties, 'pgMar')[0]
    usable = width - int(margins.getAttributeNS(WORD, 'left')) - int(margins.getAttributeNS(WORD, 'right'))
    for paragraph in elements(target, 'p'):
        for tab in elements(paragraph, 'tabs'):
            stops = elements(tab, 'tab')
            for stop in stops[:-1]:
                tab.removeChild(stop)
            if stops:
                stops[-1].setAttributeNS(WORD, 'w:pos', str(usable))
    target.appendChild(section_properties)
    return formatted


def tailor(source, output, settings):
    with ZipFile(source) as master:
        doc = minidom.parseString(master.read('word/document.xml'))
        remove_private_material(doc)
        body = elements(doc, 'body')[0]
        paragraphs = [node for node in body.childNodes if node.nodeType == node.ELEMENT_NODE and
                      node.namespaceURI == WORD and node.localName == 'p']
        all_text = ' '.join(source_texts(elements(body, 'p')))
        nonempty = [node for node in paragraphs if paragraph_text(node).strip()]
        if not all_text.strip() or len(nonempty) < 2:
            raise ValueError('The master CV needs editable text and a standard Word document body.')
        terms = {search_text(term): weight for term, weight in settings['terms'].items()}
        bullet_ids = bullet_numbers(master)
        selection = build_concise_cv(doc, body, paragraphs, bullet_ids, settings, terms)
        rewrites = selection['rewrites']
        for value in elements(body, 't'):
            for child in value.childNodes:
                if child.nodeType == child.TEXT_NODE:
                    child.data = child.data.replace('—', '–')
        with ZipFile(settings['formatTemplate']) as template:
            doc = apply_format_template(doc, template)
            body = elements(doc, 'body')[0]
            bullet_ids = bullet_numbers(template)
            with ZipFile(output, 'w') as result:
                for member in template.infolist():
                    content = doc.toxml(encoding='utf-8') if member.filename == 'word/document.xml' else template.read(member)
                    result.writestr(copy.copy(member), content)
            relationships = minidom.parseString(template.read('word/_rels/document.xml.rels'))
        used_links = {node.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
                      for node in elements(body, 'hyperlink')}
        hyperlinks = [item.getAttribute('Target') for item in relationships.getElementsByTagName('Relationship')
                      if item.getAttribute('Id') in used_links and item.getAttribute('TargetMode') == 'External']
        final_text = '\n'.join(source_texts(elements(body, 'p')))
        if not re.search(r'[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}', final_text):
            raise ValueError('The tailored CV is missing an email contact.')
        exported_paragraphs = set(final_text.splitlines())
        if any(item['final'].replace('—', '–') not in exported_paragraphs for item in rewrites):
            raise ValueError('A selected resume bullet is missing from the formatted Word document.')
        ats_layout = {'singleColumn': all(p.getAttributeNS(WORD, 'num') in {'', '1'} for p in elements(body, 'cols')),
                      'tables': len(elements(body, 'tbl')), 'graphics': len(elements(body, 'drawing')) + len(elements(body, 'pict')),
                      'hiddenText': len(elements(body, 'vanish')), 'font': 'Sylfaen' if 'Sylfaen' in doc.toxml() else ''}
        print(json.dumps({**selection, 'hyperlinks': hyperlinks, 'rewrites': rewrites, 'text': final_text, 'atsLayout': ats_layout,
                          'bullets': source_texts([node for node in elements(body, 'p') if is_bullet(node, bullet_ids)])}))


if __name__ == '__main__':
    try:
        if sys.argv[1] == '--extract':
            print(json.dumps(extract_evidence(sys.argv[2], '--experience-only' in sys.argv[3:])))
        else:
            tailor(sys.argv[1], sys.argv[2], json.load(sys.stdin))
    except (OSError, ValueError, KeyError, IndexError) as error:
        sys.exit(str(error))

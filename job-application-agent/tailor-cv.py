import copy
import json
import re
import sys
from xml.dom import minidom
from zipfile import ZipFile
from cv_editor import rewrite


WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'


def elements(node, name):
    return list(node.getElementsByTagNameNS(WORD, name))


def paragraph_text(paragraph):
    return ''.join(child.data for node in elements(paragraph, 't')
                   for child in node.childNodes if child.nodeType == child.TEXT_NODE)


def search_text(text):
    return ' ' + re.sub(r'[^\w+#]+', ' ', text.casefold()).strip() + ' '


def matches(text, terms):
    return sum(weight for term, weight in terms.items() if term in search_text(text))


def source_texts(paragraphs):
    return [paragraph_text(paragraph).strip() for paragraph in paragraphs]


def reorder(group, terms):
    ordered = sorted(group, key=lambda paragraph: -matches(paragraph_text(paragraph), terms))
    markers = [node.ownerDocument.createComment('cv') for node in group]
    for node, marker in zip(group, markers):
        node.parentNode.replaceChild(marker, node)
    for node, marker in zip(ordered, markers):
        marker.parentNode.replaceChild(node, marker)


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


def reorder_skills(paragraph, terms):
    nodes = elements(paragraph, 't')
    if len(nodes) == 2 and nodes[0].firstChild.data.endswith(':'):
        nodes = nodes[1:]
    if len(nodes) != 1 or len(nodes[0].childNodes) != 1:
        return
    value = nodes[0].firstChild
    leading = value.data[:len(value.data) - len(value.data.lstrip())]
    text = value.data.strip()
    period = '.' if text.endswith('.') else ''
    if period:
        text = text[:-1]
    heading, separator, details = text.partition(': ')
    parts = re.split(r',\s+(?![^()]*\))', details if separator else text)
    prefix = heading + separator if separator else ''
    if len(parts) > 1:
        value.data = leading + prefix + ', '.join(sorted(parts, key=lambda part: -matches(part, terms))) + period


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
    pattern = re.compile('(' + '|'.join(re.escape(value) for value in highlights[:3]) + ')', re.I)
    return [(part, index % 2 == 1) for index, part in enumerate(pattern.split(text))]


def rewrite_summary(paragraph, settings, full_text, evidence, terms):
    focus = settings['focus']
    focus_lines = {
        'react': ('frontend engineering', 'React and TypeScript', 'reusable components and accessible design systems'),
        'angular': ('frontend engineering', 'Angular, TypeScript, RxJS and NgRx', 'accessible enterprise applications and reactive state management'),
        'design': ('frontend engineering and design systems', 'React, Angular and Storybook', 'reusable components, accessibility and consistent theming'),
        'fullstack': ('frontend and full-stack engineering', 'TypeScript, Java and Spring Boot', 'customer-facing applications, API integrations and backend services'),
        'backend': ('backend and full-stack engineering', 'Java, Spring Boot and Node.js', 'service integrations and resilience'),
        'ai': ('frontend and full-stack engineering', 'AI-assisted engineering', 'workflow automation and delivery of customer-facing applications'),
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
    write_runs(paragraph, [('Senior Software Engineer', True),
        (f' specialising in {specialism}, with experience in ', False), (stack, True),
        (f' and a focus on {delivery}. ', False), *emphasise(achievement, terms)])


def heading_marker(paragraph):
    value = paragraph_text(paragraph).strip().casefold()
    if value.startswith('professional experience'):
        return 'experience'
    if value in {'technical skills', 'skills', 'core skills'}:
        return 'skills'
    if value.startswith('education'):
        return 'education'
    if value.startswith('selected technical projects'):
        return 'projects'
    if value.startswith('independent product'):
        return 'product'
    return ''


def choose_content(paragraphs, bullet_ids, terms, compact):
    buckets = {}
    section = ''
    group = None
    for paragraph in paragraphs:
        level = heading_level(paragraph)
        if level == 1:
            section = heading_marker(paragraph)
            group = None
            continue
        if level in {2, 3}:
            group = paragraph
        if section in {'experience', 'skills', 'education', 'product', 'projects'} and is_bullet(paragraph, bullet_ids):
            buckets.setdefault((section, group), []).append(paragraph)
    bounds = {'skills': (5, 3, 3), 'experience': (14, 11, 8), 'education': (2, 1, 0),
              'product': (3, 2, 1), 'projects': (3, 2, 0)}
    for section, options in bounds.items():
        entries = [(heading, bullet) for (category, heading), bullets in buckets.items() if category == section for bullet in bullets]
        if not entries:
            continue
        ordered = sorted(entries, key=lambda pair: -(matches(paragraph_text(pair[1]), terms) +
                         (0.7 if re.search(r'\d+%|\d+[KM]?\+', paragraph_text(pair[1])) else 0) +
                         (matches(paragraph_text(pair[0]), terms) * 0.35 if pair[0] else 0)))
        selected = []
        if section == 'experience':
            leaders = []
            for heading, bullet in ordered:
                if heading and heading not in leaders and len(leaders) < 3:
                    leaders.append(heading)
                    selected.append(bullet)
        selected.extend(bullet for _, bullet in ordered if bullet not in selected)
        kept = set(selected[:options[compact]])
        for _, bullet in entries:
            if bullet not in kept:
                bullet.parentNode.removeChild(bullet)


def trim_structure(body):
    children = [node for node in body.childNodes if node.nodeType == node.ELEMENT_NODE and node.localName == 'p']
    previous_experience = ''
    for paragraph in children:
        text = paragraph_text(paragraph).strip()
        if not text and not elements(paragraph, 'drawing'):
            paragraph.parentNode.removeChild(paragraph)
        elif heading_level(paragraph) == 1 and text.casefold() == 'professional experience (continued)':
            paragraph.parentNode.removeChild(paragraph)
        elif heading_level(paragraph) == 2 and 'Royal Bank of Canada' in text:
            if text == previous_experience:
                paragraph.parentNode.removeChild(paragraph)
            else:
                previous_experience = text
        for tag in ['pageBreakBefore', 'lastRenderedPageBreak', 'br']:
            for item in elements(paragraph, tag):
                if tag != 'br' or item.getAttributeNS(WORD, 'type') == 'page':
                    item.parentNode.removeChild(item)
    children = [node for node in body.childNodes if node.nodeType == node.ELEMENT_NODE and node.localName == 'p']
    next_level = 1
    for paragraph in reversed(children):
        level = heading_level(paragraph)
        if not level:
            next_level = 0
        elif next_level >= 0 and next_level <= level and next_level != 0:
            if not paragraph_text(paragraph).casefold().startswith('bachelor of'):
                paragraph.parentNode.removeChild(paragraph)
                continue
            next_level = level
        else:
            next_level = level


def extract_evidence(source):
    with ZipFile(source) as master:
        document = minidom.parseString(master.read('word/document.xml'))
        bullet_ids = bullet_numbers(master)
        preceding = ''
        records = []
        for paragraph in elements(document, 'p'):
            text = paragraph_text(paragraph).strip()
            if not text:
                continue
            if is_bullet(paragraph, bullet_ids):
                bullet = text.lstrip('•▪◦ ')
                if len(bullet.split()) >= 6 and not re.search(r'@|https?://', bullet):
                    role = preceding if preceding and len(preceding) <= 150 and not re.search(r'@|https?://', preceding) else 'Master CV'
                    records.append({'role': role, 'text': bullet})
            else:
                preceding = text
        return records


def tailor(source, output, settings):
    with ZipFile(source) as master:
        doc = minidom.parseString(master.read('word/document.xml'))
        body = elements(doc, 'body')[0]
        paragraphs = [node for node in body.childNodes if node.nodeType == node.ELEMENT_NODE and
                      node.namespaceURI == WORD and node.localName == 'p']
        all_text = ' '.join(source_texts(elements(body, 'p')))
        nonempty = [node for node in paragraphs if paragraph_text(node).strip()]
        if not all_text.strip() or len(nonempty) < 2:
            raise ValueError('The master CV needs editable text and a standard Word document body.')
        terms = {search_text(term): weight for term, weight in settings['terms'].items()}
        bullet_ids = bullet_numbers(master)
        choose_content(paragraphs, bullet_ids, terms, settings['compact'])
        trim_structure(body)
        paragraphs = [node for node in paragraphs if node.parentNode is body]
        rewrites = []
        for node in paragraphs:
            original = paragraph_text(node).strip()
            revised = rewrite(original)
            if original != revised and is_bullet(node, bullet_ids):
                write_runs(node, emphasise(revised, terms))
                if paragraph_text(node).strip() == revised:
                    rewrites.append({'source': original, 'final': revised})
        evidence = [item['final'] for item in rewrites]
        group = []
        section = ''
        for node in [*body.childNodes, None]:
            if node is not None and node.nodeType != node.ELEMENT_NODE:
                continue
            if node in paragraphs and is_bullet(node, bullet_ids):
                if section == 'skills':
                    reorder_skills(node, terms)
                group.append(node)
                continue
            if len(group) > 1:
                reorder(group, terms)
            group = []
            if node in paragraphs:
                title = paragraph_text(node).strip().casefold().rstrip(':')
                if title in {'profile', 'professional summary', 'summary', 'technical skills', 'skills', 'core skills'}:
                    section = 'skills' if 'skills' in title else 'summary'
                elif title and section:
                    if section == 'summary':
                        rewrite_summary(node, settings, all_text, evidence, terms)
                    else:
                        reorder_skills(node, terms)
                    section = ''
        anchor = next((node for node in paragraphs if heading_level(node) == 1), nonempty[1])
        if settings['rightToWork'] and not re.search(r'\bright to work\b', all_text, re.I):
            add_paragraph(doc, anchor, settings['rightToWork'])
        # Keep short accomplishment groups with their heading across page boundaries.
        group = []
        def keep_group(nodes):
            if len(nodes) < 2 or len(nodes) > 7:
                return
            for paragraph in nodes[:-1]:
                properties = elements(paragraph, 'pPr')
                props = properties[0] if properties else paragraph.insertBefore(
                    doc.createElementNS(WORD, 'w:pPr'), paragraph.firstChild)
                if not elements(props, 'keepNext'):
                    props.appendChild(doc.createElementNS(WORD, 'w:keepNext'))
        for node in list(body.childNodes):
            if node.nodeType != node.ELEMENT_NODE or node.localName != 'p':
                continue
            if heading_level(node):
                keep_group(group)
                group = [node]
            elif group and is_bullet(node, bullet_ids):
                group.append(node)
            else:
                keep_group(group)
                group = []
        keep_group(group)
        for value in elements(body, 't'):
            for child in value.childNodes:
                if child.nodeType == child.TEXT_NODE:
                    child.data = child.data.replace('—', '–')
        with ZipFile(output, 'w') as result:
            for member in master.infolist():
                content = doc.toxml(encoding='utf-8') if member.filename == 'word/document.xml' else master.read(member)
                result.writestr(copy.copy(member), content)
        relationships = minidom.parseString(master.read('word/_rels/document.xml.rels'))
        hyperlinks = [item.getAttribute('Target') for item in relationships.getElementsByTagName('Relationship')
                      if item.getAttribute('Type').endswith('/hyperlink') and item.getAttribute('TargetMode') == 'External']
        final_text = '\n'.join(source_texts(elements(body, 'p')))
        if not re.search(r'[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}', final_text):
            raise ValueError('The tailored CV is missing an email contact.')
        print(json.dumps({'hyperlinks': hyperlinks, 'rewrites': rewrites, 'text': '\n'.join(source_texts(elements(body, 'p'))),
                          'bullets': source_texts([node for node in elements(body, 'p') if is_bullet(node, bullet_ids)])}))


if __name__ == '__main__':
    try:
        if sys.argv[1] == '--extract':
            print(json.dumps(extract_evidence(sys.argv[2])))
        else:
            tailor(sys.argv[1], sys.argv[2], json.load(sys.stdin))
    except (OSError, ValueError, KeyError, IndexError) as error:
        sys.exit(str(error))

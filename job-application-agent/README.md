# Job application agent

The agent searches configured company boards, ranks matching roles, tailors the master CV, and tracks application outcomes. It can submit standard Greenhouse forms and hand off applications requiring your input.

## Find and draft applications

Use Node.js 20.12 or later. Run these commands from the repository root.

```sh
node job-application-agent/agent.mjs scan
node job-application-agent/agent.mjs run --limit 3
node job-application-agent/agent.mjs list
```

`scan` saves matching postings. `run` scans again and saves resume bullets and a cover letter for up to three shortlisted jobs without a draft. Ranking uses title, location, and skills found in the posting. The shortlist, draft files, and application statuses are stored under `job-application-agent/.applications/`, which Git ignores. Use `JOB_AGENT_DIR` to pick a different storage directory.

```sh
node job-application-agent/agent.mjs draft YOUR_JOB_ID
node job-application-agent/agent.mjs status YOUR_JOB_ID applied
```

Use the job ID from `scan`, `list`, or `import`. The `draft` command prints the path of the editable Markdown file. Repeated runs preserve existing drafts. To regenerate a draft, move the existing file before running `draft` again. Update the status after submitting or receiving an update. Run `--help` to see the available statuses.

## Tailor the master CV

The agent uses `Esse_Ogbaran_Master_CV_Updated.docx` as the verified source. It keeps the Word template, contact links and formatting, selects and reorders relevant experience, and updates the summary from supported facts. Every application copy gets a matching PDF with selectable text and a verified maximum of two pages. Only that PDF is eligible for agent submission. The master and generated copies are ignored by Git.

During CV generation, the ATS resume coach uses the saved posting and eligible master CV evidence to select accomplishments and write the bullets. The application agent inserts the bullets into the Word CV and handles summary, formatting and PDF export. **Prepare CV** and **Update CV** send the posting and extracted experience to the configured OpenAI API to write original, role-specific bullets. If the API key is missing or the API returns HTTP 429, the coach uses the existing signed-in Codex session. From the CLI, add `--ai` to `cv` for the same mode.

A pre-export check flags em dashes, listed filler phrases, duplicate bullets, and copied sentences from the posting. The private `cv-review.json` records the posting link, role analysis, keyword coverage and the coach's original-to-final bullet comparisons.

The coach classifies the role before writing and prioritises essential requirements. Infrastructure, platform and DevOps CVs lead with relevant operations, reliability and distributed-systems evidence. **CV changes** shows the essential requirements against the final CV. When the coach suggests stronger claims that need your confirmation, **Download editable review draft** includes those suggestions and what to verify. The dashboard uses the evidence-linked PDF for submissions.

```sh
node job-application-agent/agent.mjs cv YOUR_JOB_ID
```

Word tailoring uses Python 3 and PDF export uses local LibreOffice. On macOS the agent checks the PDF through PDFKit. Set `JOB_AGENT_SOFFICE` if LibreOffice is installed somewhere other than the standard application directory or `PATH`.

## Daily search and tracker

```sh
node job-application-agent/agent.mjs daily --limit 15
node job-application-agent/agent.mjs tracker
node job-application-agent/agent.mjs review
node job-application-agent/agent.mjs annotate YOUR_JOB_ID --follow-up YYYY-MM-DD --notes 'Follow up with recruiter'
```

The run prioritises relevant postings from the past seven days across engineering levels. It processes new roles first while existing packets await input or approval. Add `--ai` for AI-assisted cover letters and screening drafts. The macOS schedule on this machine runs preparation at 8:00 a.m. and 5:00 p.m. Toronto time. Reports are written under `.applications/reports/`. `tracker` exports the shortlist, confirmed application dates, CV versions, salary and working arrangement when known, and follow-up fields. For imported jobs you can supply `--posted-at YYYY-MM-DD`, `--salary`, and `--arrangement`.

The private review queue is at `.applications/review/queue.md`. Each packet includes the employer, role, destination, tailored PDF, proposed answers and open questions. `approve JOB_ID ...` records approval for the exact recipients, PDFs and answers in complete packets. An approval records a decision locally. A changed PDF, destination, contact detail or answer requires a fresh approval before headless submission. Applications that require personal declarations or other unsupported input can be reviewed interactively.

`answers` shows the private standing profile. Use `answer KEY VALUE` to update it and `answer-question COMPANY QUESTION VALUE` to remember a confirmed response to an exact employer question. `review JOB_ID ...` refreshes those packets. The agent leaves numeric-only salary questions and UK-only residency choices open when the verified response does not fit the form.

## Apply through Chrome

Install Google Chrome and the browser dependency, then create your private applicant file.

```sh
npm ci --prefix job-application-agent
cp job-application-agent/applicant.example.json job-application-agent/applicant.local.json
```

Fill in your name and email in `applicant.local.json`. Add your phone, preferred name, and links for autofill when applicable. Git ignores the applicant file. The agent uses the verified PDF for each role as the attachment.

```sh
node job-application-agent/agent.mjs apply YOUR_JOB_ID ANOTHER_JOB_ID
```

For each supported posting, the agent opens the form, fills recognised fields, and attaches that job’s verified PDF. In the interactive workflow, complete any employer questions and type `submit` to send it. Use `skip` to continue or `quit` to stop. `--auto` processes eligible standard forms with matching recipient approvals. Questions, declarations and verification that need your input are recorded in the tracker. Use `--cover-letter FILE` to attach a reviewed PDF or plain-text cover letter for a single job.

The agent records `applied` when the posting opens Greenhouse’s confirmation page. A `submission unconfirmed` status blocks automatic retries. If you receive a receipt, record it with `status YOUR_JOB_ID applied`. If you verify the employer received nothing and want to retry, close any running `apply` session and remove `submission-attempt.json` from the job’s Greenhouse ID folder in `.applications/` before starting again.

## Use jobs found on LinkedIn

Copy the job link and save the description as a text file. Import the posting to rank it alongside your other jobs and prepare a draft. On macOS, you can also copy the description to the clipboard and pipe `pbpaste` into `import` with `--description -`.

```sh
node job-application-agent/agent.mjs import \
  --title 'Senior Frontend Engineer' --company 'Example Company' \
  --location 'Manchester, UK' --url 'LINKEDIN_JOB_URL' \
  --description /path/to/posting.txt
```

For a posting with **Apply**, open the employer form from LinkedIn and copy the direct employer URL. Add `--apply-url 'EMPLOYER_JOB_URL'` when importing. If it is a Greenhouse posting, `apply` uses the Chrome review and submission workflow. The same Greenhouse posting shares its application status across sources.

For **Easy Apply**, use the saved link to finish on LinkedIn, then record `status JOB_ID applied`. LinkedIn provides its own autofill and prohibits unauthorized third-party automation on its site. [LinkedIn application instructions](https://www.linkedin.com/help/linkedin/answer/a512388/applying-for-jobs-on-linkedin) · [LinkedIn policy](https://www.linkedin.com/help/linkedin/answer/a1341387/prohibited-software-and-extensions)

## Use jobs found on Indeed

Import an Indeed posting using its job link and the copied description, just as with LinkedIn. The agent recognizes Indeed UK links and uses the Indeed job ID to keep repeat imports together. Use `draft JOB_ID` to prepare application materials.

For **Apply on company site**, open the employer form and pass its direct URL with `--apply-url`. The agent can fill and submit Greenhouse forms after your review. For applications hosted on Indeed, `apply JOB_ID` shows the saved link so you can finish there and then record `status JOB_ID applied`. Indeed restricts third-party automation of Indeed Apply. [Indeed Terms of Service](https://www.indeed.com/legal?hl=en)

## Customize the search

The starting profile uses evidence from the portfolio and targets frontend and full-stack engineering roles in London, Manchester, and roles listed as UK remote. Copy `profile.json` to `profile.local.json` to edit those defaults privately. Set `--profile PATH` to use another profile. Review the evidence against your current resume before applying.

Run `sources` to list the configured employer feeds and additional search sites. Add an employer under `search.boards` with its display `company`, the board `token` from the employer’s jobs URL, and the `provider` (`greenhouse`, `lever`, `lever-eu`, or `ashby`). Workday career pages can be searched in a browser and imported. [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html#list-jobs) · [Lever Postings API](https://github.com/lever/postings-api) · [Ashby Job Postings API](https://developers.ashbyhq.com/docs/public-job-posting-api)

For a posting from another source, save its description as a text file and import it. You can draft for any imported posting even if it falls outside your search filters.

```sh
node job-application-agent/agent.mjs import \
  --title 'Senior Frontend Engineer' --company 'Example Company' \
  --location 'London, UK' --url 'https://example.com/careers/engineering' \
  --description /path/to/posting.txt
```

This import also works for Cord and Welcome to the Jungle (formerly Otta). Include the direct employer URL with `--apply-url` when there is one. Imported roles stay in the same tracker as jobs discovered on employer feeds.

## Use AI to draft

```sh
node job-application-agent/agent.mjs run --limit 3 --ai
node job-application-agent/agent.mjs draft YOUR_JOB_ID --ai
```

`--ai` sends the posting text and the extracted work-history evidence to OpenAI. It uses `OPENAI_API_KEY` from your environment or the existing `ai-server/.env`. `JOB_AGENT_MODEL` overrides the default model. Without `--ai`, the agent picks relevant CV bullets and builds a local template. Review the cover letter and screening drafts before use.

If the agent detects instructions aimed at AI in a job description, it skips that description for ranking and drafting. It uses a local draft based on your profile and the job title and adds a note for review. The agent also falls back to a local draft if AI-generated text contains a detected instruction or bait phrase.

## Operational audit

London and Greater London roles and explicitly UK-remote roles pass the location filter. Manchester and other cities require a fully remote UK option. Unknown remote eligibility stays outside the automatic shortlist. New postings receive the strongest recency weighting in the first 24 hours, followed by 72 hours.

The daily scan revisits configured career and portfolio pages, extracts supported ATS board links, and persists newly found feeds under discovery/boards.json. Extend search.discoverySeeds to add public employer or investor portfolio pages. This is bounded seed-based discovery. JavaScript-only links, restricted pages and unsupported ATS feeds require a browser search or import. The first live discovery test retained 29 boards and recorded 403 and 429 failures.

The workflow holds a process lock, recovers a lock whose owner process has exited, retries temporary public fetch errors, and retains uncertain submission attempts. A confirmed browser submission writes confirmation.json. A name and role match across sources also blocks an existing application or attempt. Distinct job titles and employer aliases still require review for semantic duplicates.

Run dashboard to refresh reports/dashboard.md and dashboard.json. These include statuses, CV counts, questions, follow-up drafts after seven days and conversion groups by employer, title, source, stack, industry, seniority and CV positioning. Outcomes retain interview history even after rejection. Conversion data is reported for judgement. Automatic outcome-driven strategy changes require sufficient recorded outcomes and are not implemented.

Recruiter drafts use an explicitly recorded recruiter contact and verified CV evidence. Public recruiter identification is currently manual. Messages and follow-ups are queued locally for approval.

Existing PDF page-count, searchable-text, master-evidence mapping and writing checks remain in place. Role and employer are checked against the CV review before preparation. Vacancy HTTP availability is rechecked during packet preparation. A 200 response alone cannot establish that a generic employer page still accepts applications. Contact and portfolio link availability, visual whitespace/overflow inspection, arbitrary claim validation, non-Greenhouse submission and automatic recruiter discovery require further implementation or manual review.

Verification covered strict location cases, canonical ATS identities, simultaneous and stale locks, temporary retry handling, feed-link discovery with a simulated page, interview-history conversion, and dashboard/review generation against existing local records. Live public discovery completed with recorded restrictions. No real applications were submitted during this upgrade.

## Local review and scaled employer registry

Start the private review interface with Node.

```sh
npm --prefix job-application-agent run review
```

Open http://127.0.0.1:4317. The interface lists current London or UK-remote jobs and the latest live batch. It shows prepared and standing answers, questions and employer links. After reviewing a supported application, click **Approve recipient**, then **Submit application** when you are ready to send. Use **Open employer form** when the site requires manual submission.

Click **Find and prepare jobs** to search the configured sources and prepare model-written CVs for up to 15 matching roles per run. For an individual saved role, open **Review** and click **Prepare CV** or **Update CV**. Use **CV preview** to view the PDF or download the Word file, and **CV changes** to compare the original and tailored bullets. **Fictional classroom bullets** in that tab show illustrative accomplishments for the role. The application files use the evidence-linked bullets.

The target list is employers.json. The live validation results are in .applications/discovery/employers.json. Run registry.mjs to validate due targets. Daily runs validate up to twelve due employers and retain discovered supported feeds. A reachable public page does not establish a London engineering team. Each record separately identifies live London vacancy evidence. Validation stops on 403 or 429 responses.

The first expanded live validation checked 262 targets, found 222 reachable public career or employer pages and persisted 50 feeds. Current London/UK-remote vacancies established hiring evidence for 38 employers. Verification of London teams at 200 employers remains incomplete.

Greenhouse submission support is retained. Lever adds live form inspection, contact and resume filling and interactive submission with confirmation detection. Lever submission logic passed an intercepted form test, while the Spotify live form exposed unanswered location, current employer and previous-employment questions. No employer received a test application. Ashby, Workday and SmartRecruiters currently provide inspection/handoff support, with a direct link, tailored files and standing answers. They require manual form completion and submission. SmartRecruiters discovery support is implemented but was not exercised by a successful live feed in this run.

Final CV generation now renders PNG previews, checks PDF text bounds, flags almost-empty pages, preserves short bullet groups, verifies email contact and checks hyperlink HTTP status where accessible. Word content is rendered through LibreOffice into the final PDF. Both file hashes are checked before sending. Visual checks cannot establish perfect layout for every document. The Synthesia sample was visually inspected and corrected. Full automated indentation and bold-consistency judgement remains incomplete.

The latest live batch is recorded in .applications/live-batch.json. Ten Word/PDF pairs passed two-page and rendered text-bounds checks. Their employer forms still have questions or handoff steps. No submission was confirmed during this upgrade.

The React and TypeScript review interface includes actual stage counts, bulk recipient review, PDF preview, question editing and submission of approved supported Greenhouse applications. Submission runs asynchronously through the existing CLI. The UI counts only recorded employer confirmations as submitted. Lever and other unsupported dashboard submissions use the employer-form handoff or existing interactive CLI.


## Concise application CVs

CV generation now starts with a clean outline using evidence from the master. One page is the default. It retains two RBC roles, approximately five and three selected bullets, three short skill categories and the degree. Founder work and projects are conditional on role relevance. Employment dates, linked contact information, font sizes and margins come from the original Word template. Page numbers and RBC project subheadings are removed.

If the initial output needs another page, the generator removes lower-ranked content and renders it again. It permits a second page only after reduction when relevant founder or technical-project evidence remains. Each private CV review records the selected source statements and content decisions.

Run the following to regenerate existing pending application CVs and refresh their review packets. It continues after individual failures and records the result under .applications/reports/cv-refresh.json.

```sh
node job-application-agent/agent.mjs refresh-cvs
```

Existing recipient approvals apply to their original CV and answers. A refreshed application requires review of the new files before submission.


## Formatting reference

Career facts come from Esse_Ogbaran_Master_CV_Updated.docx. The document Esse Ogbaran - Design Systems Practice CV Revised.docx supplies the fixed presentation. Generated copies retain its package styles, fonts, section borders, paragraph spacing, numbering, page settings, contact header and hyperlinks. Only the selected career content and its emphasis are changed. The formatting reference is private and ignored by Git. Its bytes are part of the generation fingerprint so saved edits produce new application versions.

CV rendering now measures page content height within the template's usable area. It starts with the strongest relevant evidence and restores further ranked accomplishments and skills while substantial whitespace remains, targeting approximately 85–90% utilisation. Each candidate is rendered again, with the previous one-page version retained if the next selection overflows. Iterations are recorded in cv-review.json. The template's redundant name-header line breaks are reduced, date tabs are aligned to the usable right edge, and skill category labels have colons. Font sizes and paragraph spacing are preserved.


The updated master is the active experience bank. PrivateNote paragraphs and the private verification appendix are removed before content selection or evidence extraction for cover letters. Skills awaiting confirmation stay excluded. Measurements flagged by the appendix are omitted or replaced with supported qualitative descriptions. The master and the separate formatting reference are read-only inputs to generation. Existing Word styling continues to come from the Design Systems Practice CV Revised example.

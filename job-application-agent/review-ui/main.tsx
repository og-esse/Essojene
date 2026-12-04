import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Application, Data, Stage } from './types';

function stage(row: Application): Stage {
  if (row.confirmation) return 'Submitted';
  if (row.status === 'applied' || row.attempted) return 'Unconfirmed';
  const statuses: Record<string, Stage> = { rejected: 'Rejected', interview: 'Interview', offer: 'Offer', skipped: 'Skipped', failed: 'Failed' };
  if (statuses[row.status]) return statuses[row.status];
  if (row.input.length) return 'Needs input';
  if (row.approved) return 'Approved';
  return row.cv ? 'Awaiting review' : 'Discovered';
}
function submissionBlocker(row: Application): string {
  if (row.canSubmit) return 'Ready to submit through the agent';
  if (row.confirmation) return 'Employer confirmation recorded';
  if (row.attempted) return 'Check the previous submission before retrying';
  if (!row.cv) return 'A tailored CV needs to be prepared';
  if (!row.currentFiles) return 'Refresh this packet to use the current CV';
  if (!row.supported) return 'Complete this form on the employer’s site';
  if (row.input.length) return 'Complete the outstanding employer questions';
  return 'Review the CV and answers, then approve this recipient';
}

function Dashboard() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All applications');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [tab, setTab] = useState('Review');
  const [pendingSend, setPendingSend] = useState<Application[] | null>(null);
  const [requesting, setRequesting] = useState(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  async function load() {
    const response = await fetch('/api/jobs');
    if (!response.ok) throw new Error('The application store could not be loaded.');
    setData(await response.json());
  }
  useEffect(() => {
    void load().catch(e => setError(e.message));
    const timer = window.setInterval(() => { void load().catch(e => setError(e.message)); }, 2500);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const heading = reviewHeading.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);
  const rows = data?.rows ?? [];
  const running = data?.operations.find(operation => operation.status === 'running');
  const batchProgress = running?.action === 'prepare'
    ? running.output.split('\n').findLast(line => /^(Checking configured employer sources|Searching job boards|Preparing )/.test(line))
    : undefined;
  const busy = requesting || Boolean(running);
  const picked = rows.filter(row => selected.includes(row.job.id));
  const visible = rows.filter(row => {
    const matchesText = `${row.job.company} ${row.job.title}`.toLowerCase().includes(query.toLowerCase());
    if (!matchesText) return false;
    if (filter === 'Latest batch') return data?.batch.some(job => job.id === row.job.id);
    if (filter === 'Ready to submit') return row.canSubmit;
    if (filter === 'Awaiting review') return ['Awaiting review', 'Needs input'].includes(stage(row));
    return filter === 'All applications' || stage(row) === filter;
  }).sort((a, b) => b.assessment.score - a.assessment.score);

  async function action(name: string, ids: string[], extra: Record<string, string> = {}) {
    if (!data) return;
    setError(''); setRequesting(true);
    try {
      const response = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Review-Token': data.token }, body: JSON.stringify({ action: name, ids, ...extra }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'The operation could not start.');
      setPendingSend(null);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'The operation failed.'); }
    finally { setRequesting(false); }
  }
  function toggle(id: string) { setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]); }
  function closeReview() {
    setActiveId(null);
    reviewTrigger.current?.focus();
  }
  function toggleReview(id: string, trigger: HTMLButtonElement) {
    reviewTrigger.current = trigger;
    if (id === activeId) {
      closeReview();
      return;
    }
    setActiveId(id);
    setTab('Review');
  }
  if (!data) return <main className="loading"><h1>Job Application Agent</h1><p role="status">{error || 'Loading your applications…'}</p></main>;

  return <div className="shell">
    <aside className="navigation"><a className="brand" href="/">JA<span>Job Agent</span></a><div className="nav-heading">WORKSPACE</div>
      {['All applications', 'Latest batch', 'Ready to submit', 'Needs input', 'Submitted'].map(label => <button key={label} className={filter === label ? 'nav-link current' : 'nav-link'} onClick={() => { setFilter(label); setActiveId(null); }}>{label}</button>)}
      <div className="local-note"><span className="connection"/>Local workspace<p>London and UK remote</p></div>
    </aside>
    <main className="workspace"><header className="page-header"><div><p className="eyebrow">YOUR JOB SEARCH</p><h1>Job Application Agent</h1><p>Find matching jobs, prepare tailored CVs, and review applications.</p></div><button className="primary" disabled={busy} onClick={() => void action('prepare', [])}>{running?.action === 'prepare' ? 'Finding and preparing jobs…' : 'Find and prepare jobs'}</button></header>
      <div className="stats">
        {[
          { label: 'Discovered', value: rows.length, detail: 'London and UK-remote roles', filter: 'All applications' },
          { label: 'Awaiting review', value: rows.filter(row => ['Awaiting review', 'Needs input'].includes(stage(row))).length, detail: 'CVs prepared for your review', filter: 'Awaiting review' },
          { label: 'Ready to submit', value: rows.filter(row => row.canSubmit).length, detail: 'Approved, complete applications', filter: 'Ready to submit' },
          { label: 'Submitted', value: rows.filter(row => row.confirmation).length, detail: 'Employer confirmation recorded', filter: 'Submitted' },
        ].map(item => <button key={item.label} className="stat" onClick={() => setFilter(item.filter)}><span>{item.label}</span><strong>{item.value}</strong><small>{item.detail}</small></button>)}
      </div>
      {error && <div className="alert" role="alert">{error}</div>}
      {data.operations.length > 0 && <div className="operation" role="status"><strong>{batchProgress ?? (running ? (running.action === 'prepare-cv' ? 'ATS coach is preparing your CV…' : `Agent running · ${running.action}`) : `Last operation · ${data.operations.at(-1)?.status}`)}</strong><details><summary>View agent activity</summary><pre>{(running ?? data.operations.at(-1))?.output || 'Starting…'}</pre></details></div>}
      <section className="queue"><div className="queue-heading"><div><h2>Application review queue</h2><span>{visible.length} applications</span></div><div className="toolbar"><input aria-label="Search applications" placeholder="Search company or role" value={query} onChange={event => setQuery(event.target.value)}/><select aria-label="Application stage" value={filter} onChange={event => setFilter(event.target.value)}>{['All applications', 'Latest batch', 'Ready to submit', 'Discovered', 'Awaiting review', 'Needs input', 'Approved', 'Submitted', 'Unconfirmed', 'Rejected', 'Interview', 'Offer', 'Skipped', 'Failed'].map(value => <option key={value}>{value}</option>)}</select></div></div>
        {selected.length > 0 && <div className="bulk"><span>{selected.length} selected</span><button disabled={busy} onClick={() => void action('approve', selected)}>Approve recipients</button><button className="primary" disabled={busy || !picked.length || picked.some(row => !row.canSubmit)} onClick={() => setPendingSend(picked)}>Submit selected</button><button disabled={busy} onClick={() => void action('refresh', selected)}>Refresh</button><button className="text-button" onClick={() => setSelected([])}>Clear</button></div>}
        <div className="table-scroll"><table><thead><tr><th><input type="checkbox" aria-label="Select visible applications" checked={visible.length > 0 && visible.every(row => selected.includes(row.job.id))} onChange={event => setSelected(event.target.checked ? visible.map(row => row.job.id) : [])}/></th><th>Company & role</th><th>Location</th><th>Technical alignment</th><th>Status</th><th/></tr></thead><tbody>
          {visible.map(active => {
            const { job, assessment } = active;
            const expanded = job.id === activeId;
            const panelId = `review-${job.id}`;
            const headingId = `${panelId}-heading`;
            const cvOperation = expanded ? data.operations.findLast(operation => operation.action === 'prepare-cv' && operation.ids.includes(job.id)) : undefined;
            const reviewButton = {
              'aria-expanded': expanded,
              'aria-controls': expanded ? panelId : undefined,
              onClick: (event: React.MouseEvent<HTMLButtonElement>) => toggleReview(job.id, event.currentTarget),
            };
            return <React.Fragment key={job.id}>
              <tr className={expanded ? 'selected-row' : ''}>
                <td><input type="checkbox" aria-label={`Select ${job.company} ${job.title}`} checked={selected.includes(job.id)} onChange={() => toggle(job.id)}/></td>
                <td><button className="company-cell" {...reviewButton}><span className="avatar">{job.company.slice(0, 2).toUpperCase()}</span><span><strong>{job.company}</strong><small>{job.title}</small></span></button></td>
                <td className="location">{job.location}</td>
                <td><span className="skill-count">{assessment.skills.length} matching skills</span><small className="secondary">{assessment.skills.slice(0, 3).join(', ') || 'Review transferable experience'}</small></td>
                <td><span className={`status ${stage(active).toLowerCase().replaceAll(' ', '-')}`}>{stage(active)}</span></td>
                <td><button className="review-button" {...reviewButton}>{expanded ? 'Hide review' : 'Review'}</button></td>
              </tr>
              {expanded && <tr className="review-row"><td colSpan={6}>
                <section className="application-detail" id={panelId} aria-labelledby={headingId}><header><div><p className="eyebrow">APPLICATION REVIEW</p><h2 id={headingId} ref={reviewHeading} tabIndex={-1}>{active.job.company}</h2><p>{active.job.title} · {active.job.location}</p><p className="secondary">{active.job.salary ?? 'Salary not advertised'}</p></div><button className="text-button" onClick={closeReview}>Close review</button></header><p className="submission-note">{submissionBlocker(active)}</p>
                  {cvOperation?.status === 'running' && <p role="status">The ATS coach is writing your CV bullets…</p>}
                  {cvOperation?.status === 'failed' && <div className="alert" role="alert">{cvOperation.output}</div>}
                  <div className="detail-actions"><button className={active.cv ? undefined : 'primary'} disabled={busy} onClick={() => void action('prepare-cv', [active.job.id])}>{active.cv ? 'Update CV' : 'Prepare CV'}</button><button className="primary" disabled={busy || !active.canSubmit} onClick={() => setPendingSend([active])}>Submit application</button><button disabled={busy || !active.currentFiles || active.input.length > 0 || !active.supported} onClick={() => void action('approve', [active.job.id])}>Approve recipient</button><button disabled={busy || !active.cv} onClick={() => void action('refresh', [active.job.id])}>Refresh answers</button><button disabled={busy} onClick={() => void action('reject', [active.job.id])}>Skip role</button><a href={active.job.applyUrl ?? active.job.url} target="_blank" rel="noreferrer">Open employer form</a></div>
                  <div className="tabs">{['Review', 'CV preview', 'CV changes', 'Job description'].map(label => <button key={label} className={tab === label ? 'active' : ''} onClick={() => setTab(label)}>{label}</button>)}</div>
                  {tab === 'Review' && <div className="review-grid"><section><h3>Application answers</h3>{active.packet?.answers.length ? active.packet.answers.map(answer => <div className="answer" key={answer.label}><strong>{answer.label}</strong><p>{answer.value}</p></div>) : <p className="secondary">No employer-specific answers have been prepared.</p>}
                    <h3>Outstanding questions</h3>{active.input.length ? active.input.map(question => <AnswerEditor key={question} question={question} busy={busy} save={value => action('answer', [active.job.id], { question, value })}/>) : <p>No outstanding questions recorded.</p>}</section><section><h3>CV and contact details</h3><p>{active.cv ? `${active.cv.pages}-page tailored PDF` : 'A tailored CV has not been prepared.'}</p>{active.packet && Object.entries(active.packet.contact).map(([key, value]) => <p key={key}><span className="secondary">{key}</span><br/>{value}</p>)}<details><summary>Standing application answers</summary>{Object.entries(active.packet?.standingAnswers ?? {}).filter(([, value]) => typeof value === 'string').map(([key, value]) => <p key={key}>{key}<br/>{String(value)}</p>)}</details>
                    {active.confirmation && <div className="confirmation"><h3>Submission confirmed</h3><p>{new Date(active.confirmation.confirmedAt).toLocaleString()}</p><a href={active.confirmation.url} target="_blank" rel="noreferrer">Employer confirmation</a></div>}</section></div>}
                  {tab === 'CV preview' && (active.cv ? <><a href={`/file?kind=word&id=${encodeURIComponent(active.job.id)}`}>Download editable Word CV</a><iframe key={active.cv.pdfHash} title={`Tailored CV for ${active.job.company}`} src={`/file?id=${encodeURIComponent(active.job.id)}`}/></> : <p>Prepare a tailored CV to preview it here.</p>)}
                  {tab === 'CV changes' && <><p>Positioning · {active.review?.focus ?? 'Pending'}</p>{active.review?.summary && <p>{active.review.summary}</p>}
                    {!!active.review?.requirementCoverage?.length && <details><summary>Essential requirements</summary><ul>{active.review.requirementCoverage.map(item => <li key={item.requirement}><strong>{item.status}</strong> · {item.requirement}</li>)}</ul></details>}
                    {!!active.review?.proposedClaims?.length && <details open><summary>Proposed bullets to confirm</summary>{active.cv?.claimDraft && <p><a href={`/file?kind=draft&id=${encodeURIComponent(active.job.id)}`}>Download editable review draft</a></p>}<ul>{active.review.proposedClaims.map(claim => <li key={claim.text}><p>{claim.text}</p><p><strong>Confirm</strong> · {claim.verify}</p></li>)}</ul></details>}
                    <p>Keywords to review · {active.review?.keywordsToReview.join(', ') || 'None recorded'}</p>{active.review?.evidence.map((change, index) => <div className="change" key={index}><div><span className="eyebrow">MASTER CV</span><p>{change.source}</p></div><div><span className="eyebrow">{change.generated ? 'ATS COACH' : 'TAILORED CV'}</span><p>{change.final}</p></div></div>)}
                    {!!active.review?.classroomExamples?.length && <details><summary>Fictional classroom bullets</summary><p>For training. Use real, defensible outcomes and figures in applications.</p><ul>{active.review.classroomExamples.map(example => <li key={example}>{example}</li>)}</ul></details>}
                  </>}
                  {tab === 'Job description' && <p className="description">{active.job.description}</p>}
                </section>
              </td></tr>}
            </React.Fragment>;
          })}
        </tbody></table>{!visible.length && <div className="empty"><h3>No applications in this view</h3><p>Choose another stage or prepare a new batch.</p></div>}</div>
      </section>
    </main>
    {pendingSend && <div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="send-title"><h2 id="send-title">Submit {pendingSend.length === 1 ? 'this application' : 'these applications'}?</h2><p>The agent will send the reviewed CV and answers to each employer below. Employer confirmation will update the submitted count.</p>{pendingSend.map(row => <div className="recipient" key={row.job.id}><strong>{row.job.company}</strong><p>{row.job.title}</p><a href={`/file?id=${encodeURIComponent(row.job.id)}`} target="_blank" rel="noreferrer">Review the PDF being sent</a><p className="secondary">{row.packet?.answers.length ?? 0} prepared screening answers · {row.packet?.contact.email}</p></div>)}<div className="detail-actions"><button disabled={busy} onClick={() => setPendingSend(null)}>Cancel</button><button className="primary" disabled={busy} onClick={() => void action('submit', pendingSend.map(row => row.job.id))}>Send {pendingSend.length === 1 ? 'application' : 'applications'}</button></div></section></div>}
  </div>;
}
function AnswerEditor({ question, busy, save }: { question: string; busy: boolean; save: (value: string) => Promise<void> }) {
  const [value, setValue] = useState('');
  return <div className="answer-editor"><label>{question}<textarea value={value} onChange={event => setValue(event.target.value)} /></label><button disabled={busy || !value.trim()} onClick={() => void save(value)}>Save answer and refresh</button></div>;
}
createRoot(document.getElementById('root')!).render(<Dashboard/>);

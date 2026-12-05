import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './dialogs.css';

const allowed = new Set(['txt', 'md', 'csv', 'json', 'pdf']);
const maxFiles = 20;
const readableSize = bytes => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const fileKey = file => `${file.name}:${file.size}:${file.lastModified}`;

function useModal(open, close, dialog) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const prior = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = 'hidden';
    const keydown = event => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); }
      if (event.key !== 'Tab') return;
      const focusable = [...(dialog.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled)') || [])].filter(element => element.getClientRects().length && element.tabIndex >= 0);
      if (!focusable.length) return;
      if (!focusable.includes(document.activeElement)) { event.preventDefault(); (event.shiftKey ? focusable.at(-1) : focusable[0]).focus(); }
      else if (event.shiftKey && document.activeElement === focusable[0]) { event.preventDefault(); focusable.at(-1).focus(); }
      else if (!event.shiftKey && document.activeElement === focusable.at(-1)) { event.preventDefault(); focusable[0].focus(); }
    };
    document.addEventListener('keydown', keydown);
    return () => { document.body.style.overflow = prior; document.removeEventListener('keydown', keydown); previousFocus?.focus?.(); };
  }, [open, dialog]);
}

export function UploadDialog({ open, close, onUpload }) {
  const [tab, setTab] = useState('files');
  const [files, setFiles] = useState([]);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);
  const depth = useRef(0);
  const title = useRef(null);
  const dialog = useRef(null);

  useModal(open, () => { if (!busy) close(); }, dialog);
  useEffect(() => { if (open) { setTab('files'); setFiles([]); setError(''); setBusy(false); depth.current = 0; setActive(false); requestAnimationFrame(() => title.current?.focus()); } }, [open]);

  function addFiles(incoming) {
    if (busy) return;
    const picked = Array.from(incoming || []);
    const rejected = picked.filter(file => !allowed.has(file.name.split('.').pop().toLowerCase()));
    const seen = new Set(files.map(fileKey));
    const accepted = picked.filter(file => {
      if (!allowed.has(file.name.split('.').pop().toLowerCase()) || seen.has(fileKey(file))) return false;
      seen.add(fileKey(file));
      return true;
    });
    const combined = [...files, ...accepted];
    if (rejected.length) setError(`Unsupported file${rejected.length === 1 ? '' : 's'}: ${rejected.map(file => file.name).join(', ')}. Use TXT, MD, CSV, JSON, or PDF.`);
    else if (combined.length > maxFiles) setError(`Choose up to ${maxFiles} files at a time.`);
    else setError('');
    setFiles(combined.slice(0, maxFiles));
  }
  function onDragEnter(event) { event.preventDefault(); event.stopPropagation(); depth.current += 1; setActive(true); }
  function onDragLeave(event) { event.preventDefault(); event.stopPropagation(); depth.current -= 1; if (depth.current <= 0) { depth.current = 0; setActive(false); } }
  function onDrop(event) { event.preventDefault(); event.stopPropagation(); depth.current = 0; setActive(false); addFiles(event.dataTransfer.files); }
  async function submit(event) {
    event.preventDefault(); setError('');
    if (tab === 'files' && !files.length) { setError('Choose or drop at least one file.'); return; }
    const fields = Object.fromEntries(new FormData(event.currentTarget).entries());
    setBusy(true);
    try { await onUpload({ mode: tab, files, fields }); }
    catch (uploadError) { setError(uploadError.message || 'Upload failed. Please try again.'); }
    finally { setBusy(false); }
  }
  if (!open) return null;
  return createPortal(<div className="echo-overlay" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (tab === 'files') addFiles(event.dataTransfer.files); }} onMouseDown={event => { if (event.target === event.currentTarget && !busy) close(); }}>
    <section ref={dialog} className="echo-modal" role="dialog" aria-modal="true" aria-labelledby="echo-upload-title" aria-describedby="echo-upload-description">
      <header className="echo-modal-header"><div><span className="echo-modal-kicker">DOCUMENTS</span><h2 id="echo-upload-title" tabIndex={-1} ref={title}>Add a document</h2><p id="echo-upload-description">Upload a file or paste a note. KNOT will analyze it and keep the original text available.</p></div><button type="button" className="echo-close" onClick={close} disabled={busy} aria-label="Close dialog">×</button></header>
      <form onSubmit={submit} className="echo-modal-form"><div className="echo-modal-tabs" role="tablist" aria-label="Upload method"><button type="button" role="tab" aria-selected={tab === 'files'} className={tab === 'files' ? 'selected' : ''} onClick={() => { setTab('files'); setError(''); }} disabled={busy}>Upload files</button><button type="button" role="tab" aria-selected={tab === 'paste'} className={tab === 'paste' ? 'selected' : ''} onClick={() => { setTab('paste'); setError(''); }} disabled={busy}>Paste text</button></div>
        <div className="echo-modal-body">{tab === 'files' ? <><div className={`echo-dropzone ${active ? 'dragging' : ''}`} onDragEnter={onDragEnter} onDragOver={event => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; }} onDragLeave={onDragLeave} onDrop={onDrop}><div className="echo-drop-icon">⇧</div><strong><span className="desktop-copy">Drag files here</span><span className="mobile-copy">Choose files to upload</span></strong><p>or choose files from your computer</p><button type="button" className="echo-browse" onClick={() => input.current?.click()} disabled={busy}>Browse files</button><input ref={input} className="echo-visually-hidden" type="file" multiple accept=".txt,.md,.csv,.json,.pdf,text/plain,text/markdown,application/pdf" onChange={event => { addFiles(event.target.files); event.target.value = ''; }} tabIndex={-1}/><small>TXT, MD, CSV, JSON, or text-based PDF · Up to {maxFiles} files</small></div>
          {files.length > 0 && <div className="echo-file-list"><div className="echo-list-title"><strong>{files.length} file{files.length === 1 ? '' : 's'} ready</strong><button type="button" onClick={() => setFiles([])} disabled={busy}>Clear all</button></div><div className="echo-file-scroll">{files.map(file => <div className="echo-file" key={fileKey(file)}><span className="echo-file-icon">▤</span><span className="echo-file-name" title={file.name}>{file.name}<small>{readableSize(file.size)}</small></span><button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles(previous => previous.filter(item => fileKey(item) !== fileKey(file)))} disabled={busy}>×</button></div>)}</div></div>}
          <label className="echo-field" htmlFor="echo-default-project"><span>Default project <em>optional</em></span><input id="echo-default-project" name="fileProject" defaultValue="General" disabled={busy}/><small>Sample files include their own project and date, which take priority.</small></label></> : <div className="echo-fields"><label className="echo-field" htmlFor="echo-note-title"><span>Title</span><input id="echo-note-title" name="title" placeholder="e.g. Architecture meeting notes" required disabled={busy}/></label><div className="echo-field-row"><label className="echo-field" htmlFor="echo-note-project"><span>Project</span><input id="echo-note-project" name="project" defaultValue="General" disabled={busy}/></label><label className="echo-field" htmlFor="echo-note-date"><span>Document date</span><input id="echo-note-date" name="date" type="date" defaultValue={new Date().toISOString().slice(0, 10)} disabled={busy}/></label></div><label className="echo-field" htmlFor="echo-note-text"><span>Content</span><textarea id="echo-note-text" name="text" rows="7" placeholder="Paste a report, transcript, or decision here..." required disabled={busy}/></label></div>}
          {error && <p className="echo-form-error" role="alert">{error}</p>}
        </div><footer className="echo-modal-footer"><span>Documents are saved in your workspace.</span><div><button type="button" className="echo-cancel" onClick={close} disabled={busy}>Cancel</button><button type="submit" className="echo-submit" disabled={busy || (tab === 'files' && files.length === 0)}>{busy ? 'Adding sources…' : tab === 'files' ? `Add ${files.length || ''} file${files.length === 1 ? '' : 's'}` : 'Add note'}</button></div></footer></form>
    </section>
  </div>, document.body);
}

export function ConfirmDialog({ title, description, confirmLabel = 'Remove', open, close, onConfirm }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef(null);
  const cancel = useRef(null);
  useModal(open, () => { if (!busy) close(); }, dialog);
  useEffect(() => { if (open) { setError(''); requestAnimationFrame(() => cancel.current?.focus()); } }, [open]);
  if (!open) return null;
  return createPortal(<div className="echo-overlay" onMouseDown={event => { if (event.target === event.currentTarget && !busy) close(); }}><section ref={dialog} className="echo-modal echo-confirm" role="alertdialog" aria-modal="true" aria-labelledby="echo-confirm-title" aria-describedby="echo-confirm-description"><header className="echo-modal-header"><div><span className="echo-modal-kicker">CONFIRM ACTION</span><h2 id="echo-confirm-title">{title}</h2><p id="echo-confirm-description">{description}</p></div><button type="button" className="echo-close" onClick={close} disabled={busy} aria-label="Close dialog">×</button></header>{error && <p className="echo-form-error" role="alert">{error}</p>}<footer className="echo-modal-footer"><span></span><div><button ref={cancel} className="echo-cancel" type="button" onClick={close} disabled={busy}>Cancel</button><button className="echo-danger" type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } catch (issue) { setError(issue.message || 'Action failed.'); } finally { setBusy(false); } }}>{busy ? 'Removing…' : confirmLabel}</button></div></footer></section></div>, document.body);
}

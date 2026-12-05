import React, { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import './drive.css';

const typeLabel = file => {
  if (file.folder) return 'Folder';
  const mime = file.mimeType || '';
  if (mime.endsWith('.document')) return 'Google Doc';
  if (mime.endsWith('.spreadsheet')) return 'Google Sheet';
  if (mime.endsWith('.presentation')) return 'Google Slides';
  if (mime === 'application/pdf' || file.name?.toLowerCase().endsWith('.pdf')) return 'PDF';
  return 'File';
};

export default function DriveView({ google, sources, onImported }) {
  const [trail, setTrail] = useState([{ id: 'root', name: 'My Drive' }]);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [files, setFiles] = useState([]);
  const [nextPage, setNextPage] = useState(null);
  const [selected, setSelected] = useState({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const folder = trail.at(-1);
  const imported = useMemo(() => new Set(sources.flatMap(source => [source.externalId, source.driveExternalId].filter(Boolean))), [sources]);
  const chosen = Object.values(selected);

  useEffect(() => {
    if (!google?.connected || !google.fullDriveAccess) return;
    const controller = new AbortController();
    setFiles([]); setNextPage(null); setLoading(true); setError('');
    const params = new URLSearchParams({ folder: folder.id, ...(query ? { search: query } : {}) });
    api(`/google/drive/files?${params}`, { signal: controller.signal })
      .then(result => { setFiles(result.files); setNextPage(result.nextPageToken); })
      .catch(issue => { if (!controller.signal.aborted) setError(issue.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [google?.connected, google?.fullDriveAccess, folder.id, query]);

  async function more() {
    if (!nextPage || loading) return;
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ folder: folder.id, pageToken: nextPage, ...(query ? { search: query } : {}) });
      const result = await api(`/google/drive/files?${params}`);
      setFiles(previous => [...previous, ...result.files]); setNextPage(result.nextPageToken);
    } catch (issue) { setError(issue.message); }
    finally { setLoading(false); }
  }

  function openFolder(file) { setTrail(previous => [...previous, { id: file.id, name: file.name }]); setSearch(''); setQuery(''); setNotice(''); }
  function goBack(index) { setTrail(previous => previous.slice(0, index + 1)); setSearch(''); setQuery(''); setNotice(''); }
  function toggle(file) {
    setSelected(previous => {
      const next = { ...previous };
      if (next[file.id]) delete next[file.id];
      else if (Object.keys(next).length < 10) next[file.id] = file;
      return next;
    });
  }
  async function importSelected() {
    if (!chosen.length) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api('/google/drive/import', { method: 'POST', body: JSON.stringify({ fileIds: chosen.map(file => file.id) }) });
      await onImported();
      setSelected({});
      const parts = [`${result.imported} added to Documents`];
      if (result.alreadyImported) parts.push(`${result.alreadyImported} already there`);
      if (result.failed.length) parts.push(`${result.failed.length} could not be imported`);
      setNotice(parts.join(' · '));
      if (result.failed.length) setError(result.failed.map(item => `${chosen.find(file => file.id === item.id)?.name || item.id}: ${item.error}`).join(' '));
    } catch (issue) { setError(issue.message); }
    finally { setBusy(false); }
  }

  return <>
    <div className="page-heading"><div><div className="eyebrow">GOOGLE WORKSPACE</div><h1>Google Drive</h1><p>Browse your Drive and choose files to add to your team’s Documents.</p></div></div>
    {!google?.connected || !google.fullDriveAccess ? <section className="panel drive-connect"><div className="drive-connect-icon">G</div><h2>{google?.connected ? 'Enable Drive access' : 'Connect your Google account'}</h2><p>Use one Google connection for Drive and Meet. KNOT reads Drive files only when you browse or select them; meeting notes can sync automatically.</p><button className="button button-primary" disabled={!google?.configured} onClick={() => { window.location.href = '/api/google/connect?from=drive'; }}>{google?.connected ? 'Reconnect Google' : 'Connect Google'}</button></section> : <>
      <div className="drive-locations"><button className={trail[0].id === 'root' ? 'active' : ''} onClick={() => { setTrail([{ id: 'root', name: 'My Drive' }]); setSearch(''); setQuery(''); }}>My Drive</button><button className={trail[0].id === 'shared' ? 'active' : ''} onClick={() => { setTrail([{ id: 'shared', name: 'Shared with me' }]); setSearch(''); setQuery(''); }}>Shared with me</button></div>
      <div className="drive-toolbar"><form onSubmit={event => { event.preventDefault(); setQuery(search.trim()); }}><input value={search} onChange={event => setSearch(event.target.value)} aria-label="Search this folder" placeholder="Search this folder"/><button className="button button-outline" type="submit">Search</button></form><span>{chosen.length} of 10 selected</span></div>
      <div className="drive-trail" aria-label="Drive folder path">{trail.map((item, index) => <React.Fragment key={item.id}>{index > 0 && <span aria-hidden="true">/</span>}<button type="button" onClick={() => goBack(index)} disabled={index === trail.length - 1}>{item.name}</button></React.Fragment>)}</div>
      <section className="panel drive-panel"><div className="panel-header"><div><h2>{folder.name}</h2><p>Folders and files in your connected Google account</p></div></div>
        {loading && !files.length ? <div className="drive-empty">Loading files…</div> : files.length ? <div className="drive-list">{files.map(file => {
          const inWorkspace = imported.has(`drive:${file.id}`);
          const disabled = !file.supported || inWorkspace || busy;
          return <div className="drive-row" key={file.id}><div className={`drive-file-icon ${file.folder ? 'folder' : ''}`} aria-hidden="true">{file.folder ? '▣' : '▤'}</div><div className="drive-file-info"><strong>{file.name}</strong><small>{typeLabel(file)}{file.modifiedTime ? ` · Updated ${new Date(file.modifiedTime).toLocaleDateString()}` : ''}</small></div>{file.folder ? <button type="button" className="drive-open" onClick={() => openFolder(file)}>Open</button> : <><span className="drive-file-state">{inWorkspace ? 'In Documents' : file.supported ? '' : 'Unsupported type'}</span><label className="drive-select"><input type="checkbox" checked={Boolean(selected[file.id])} onChange={() => toggle(file)} disabled={disabled || (!selected[file.id] && chosen.length >= 10)}/><span className="sr-only">Select {file.name}</span></label></>}</div>;
        })}</div> : <div className="drive-empty">{query ? 'No files match this search in the current folder.' : 'This folder is empty.'}</div>}
        {nextPage && <div className="drive-more"><button className="button button-outline" onClick={more} disabled={loading}>{loading ? 'Loading…' : 'Load more files'}</button></div>}
      </section>
      {(notice || error) && <div className={`drive-feedback ${error ? 'error' : ''}`} role="status">{notice && <strong>{notice}</strong>}{error && <span>{error}</span>}</div>}
      <div className="drive-actions"><p>Only selected files are copied into the shared workspace. Google Sheets import their first sheet.</p><button className="button button-primary" onClick={importSelected} disabled={!chosen.length || busy}>{busy ? 'Adding files…' : `Add ${chosen.length || ''} file${chosen.length === 1 ? '' : 's'} to Documents`}</button></div>
    </>}
  </>;
}

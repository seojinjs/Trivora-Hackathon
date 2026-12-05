import React from 'react';
import './integrations.css';

export default function IntegrationsView({ aiConnected, meet, syncResult, busy, error, onSync, onDisconnect }) {
  const connected = Boolean(meet?.connected);
  const connect = full => { window.location.href = full ? '/api/google/connect?scope=full' : '/api/google/connect'; };
  return <>
    <div className="page-heading"><div><div className="eyebrow">SETTINGS</div><h1>Connected apps</h1><p>Manage AI answers and automatic Google Meet notes.</p></div></div>
    <div className="section-grid"><div>
      <section className="panel"><div className="panel-header"><div><h2>AI analysis</h2></div></div>
        <div className="integration-card"><div className="integration-icon">✦</div><div><strong>Adaption AI</strong><p>Analyzes documents and answers questions with cited evidence.</p></div><span className={`integration-status ${aiConnected ? 'ready' : ''}`}>{aiConnected ? 'Connected' : 'Unavailable'}</span></div>
      </section>
      <section className="panel meet-card"><div className="meet-card-heading"><div><h3>Google Meet</h3><p>Connect your account once. KNOT checks for new meeting output every five minutes.</p></div><span className={`meet-status ${connected ? '' : 'inactive'}`}>{connected ? 'Connected' : 'Not connected'}</span></div>
        {meet?.connectedCount > 0 && <p className="meet-detail">{meet.connectedCount} staff Google account{meet.connectedCount === 1 ? '' : 's'} connected</p>}
        {meet?.lastSyncAt && <p className="meet-detail">Last checked {new Date(meet.lastSyncAt).toLocaleString()}</p>}
        {syncResult && !syncResult.running && <div className="meet-sync-result" role="status"><strong>{syncResult.imported} new meeting source{syncResult.imported === 1 ? '' : 's'}</strong><span>{syncResult.conferences} meetings · {syncResult.meetTranscripts} transcripts · {syncResult.smartNotes || 0} smart notes · {syncResult.driveNeedsReconnect ? 'Drive access needs reconnection' : `${syncResult.driveDocuments} Meet documents`}{syncResult.alreadyImported ? ` · ${syncResult.alreadyImported} already added` : ''}{syncResult.failedExports ? ` · ${syncResult.failedExports} could not be opened` : ''}</span></div>}
        {meet?.needsReconnect && <p className="workspace-message error">Reconnect Google to refresh access to meeting documents.</p>}
        {meet?.lastError && <p className="workspace-message error">{meet.lastError}</p>}
        {error && <p className="workspace-message error">{error}</p>}
        <div className="meet-actions">{connected ? <><button className="button button-primary" onClick={onSync} disabled={busy}>{busy ? 'Checking…' : 'Check now'}</button>{meet?.needsReconnect && <button className="button button-outline" onClick={() => connect(false)}>Reconnect Google</button>}{!meet?.fullDriveAccess && <button className="button button-outline" onClick={() => connect(true)}>Grant full Drive read access</button>}<button className="button button-outline" onClick={onDisconnect}>Disconnect</button></> : <button className="button button-primary" onClick={() => connect(false)} disabled={!meet?.configured}>Connect Google Meet</button>}</div>
        {connected && !meet?.fullDriveAccess && <p className="meet-permission-note">For Meet documents Google refuses to open, you can grant read-only access to Drive. Google asks permission to read all files; KNOT imports only Meet output.</p>}
      </section>
    </div><aside className="info-box meet-explainer"><strong>About meeting notes</strong>When Google creates a meeting transcript or notes document, KNOT adds it to Documents automatically.</aside></div>
  </>;
}

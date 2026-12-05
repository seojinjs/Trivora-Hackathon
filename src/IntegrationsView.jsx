import React from 'react';
import WhatsAppView from './WhatsAppView.jsx';
import './integrations.css';

export default function IntegrationsView({ aiConnected, meet, syncResult, busy, error, onSync, onDisconnect, onBrowse, isAdmin }) {
  const connected = Boolean(meet?.connected);
  const driveReady = connected && meet.fullDriveAccess;
  const connect = () => { window.location.href = '/api/google/connect'; };
  return <>
    <div className="page-heading"><div><div className="eyebrow">SETTINGS</div><h1>Connected apps</h1><p>Manage AI analysis and your Google account.</p></div></div>
    <div className="section-grid"><div>
      <section className="panel"><div className="panel-header"><div><h2>AI analysis</h2></div></div>
        <div className="integration-card"><div className="integration-icon">✦</div><div><strong>Adaption AI</strong><p>Analyzes documents and answers questions with cited evidence.</p></div><span className={`integration-status ${aiConnected ? 'ready' : ''}`}>{aiConnected ? 'Connected' : 'Unavailable'}</span></div>
      </section>
      <section className="panel meet-card"><div className="meet-card-heading"><div><h3>Google account</h3><p>One connection for browsing Drive files and importing Google Meet notes.</p></div><span className={`meet-status ${connected ? '' : 'inactive'}`}>{connected ? 'Connected' : 'Not connected'}</span></div>
        {meet?.connectedCount > 0 && <p className="meet-detail">{meet.connectedCount} staff Google account{meet.connectedCount === 1 ? '' : 's'} connected</p>}
        <div className="google-capabilities"><div><strong>Google Drive</strong><span>{driveReady ? 'Browse and choose files to add to Documents' : 'Reconnect to enable Drive browsing'}</span></div><div><strong>Google Meet</strong><span>New transcripts and notes are checked every five minutes</span></div></div>
        {(meet?.needsReconnect || (connected && !driveReady)) && <p className="workspace-message error">Reconnect Google to allow Drive browsing and Meet notes through one account.</p>}
        {meet?.lastError && <p className="workspace-message error">{meet.lastError}</p>}
        {error && <p className="workspace-message error">{error}</p>}
        <div className="meet-actions">{connected ? <><button className="button button-primary" onClick={driveReady ? onBrowse : connect}>{driveReady ? 'Browse Google Drive' : 'Reconnect Google'}</button><button className="button button-outline" onClick={onSync} disabled={busy}>{busy ? 'Checking…' : 'Check Meet now'}</button><button className="button button-outline" onClick={onDisconnect}>Disconnect</button></> : <button className="button button-primary" onClick={connect} disabled={!meet?.configured}>Connect Google</button>}</div>
        {meet?.lastSyncAt && <p className="meet-detail">Meet last checked {new Date(meet.lastSyncAt).toLocaleString()}</p>}
        {syncResult && !syncResult.running && <div className="meet-sync-result" role="status"><strong>{syncResult.imported} new meeting document{syncResult.imported === 1 ? '' : 's'}</strong><span>{syncResult.conferences} meetings · {syncResult.meetTranscripts} transcripts · {syncResult.smartNotes || 0} smart notes · {syncResult.driveDocuments} Meet documents{syncResult.alreadyImported ? ` · ${syncResult.alreadyImported} already added` : ''}{syncResult.failedExports ? ` · ${syncResult.failedExports} could not be opened` : ''}</span></div>}
      </section>
      <WhatsAppView isAdmin={isAdmin}/>
    </div><aside className="info-box meet-explainer"><strong>What Google can access</strong>Google grants read-only access to your Drive. KNOT shows your files, then copies only the ones you select into the shared workspace. Google Meet transcripts and notes can be added automatically.</aside></div>
  </>;
}

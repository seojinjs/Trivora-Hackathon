import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import './whatsapp.css';

export default function WhatsAppView() {
  const [status, setStatus] = useState(null);
  const [linkCode, setLinkCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const linkedAtBeforeRequest = useRef(null);

  useEffect(() => {
    api('/whatsapp/status').then(setStatus).catch(issue => setError(issue.message));
  }, []);
  useEffect(() => {
    if (!status?.connected) return;
    const timer = setInterval(() => {
      api('/whatsapp/status').then(next => {
        setStatus(next);
        if (next.linked && linkCode && next.linkedAt !== linkedAtBeforeRequest.current) {
          setLinkCode('');
          setNotice('Your WhatsApp number is linked to your KNOT account.');
        }
      }).catch(() => {});
    }, linkCode ? 5000 : 15000);
    return () => clearInterval(timer);
  }, [linkCode, status?.connected]);

  async function linkNumber() {
    linkedAtBeforeRequest.current = status?.linkedAt || null;
    const chatTab = window.open('about:blank', '_blank');
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api('/whatsapp/link-code', { method: 'POST' });
      setLinkCode(result.code);
      setNotice('WhatsApp will open with your link message ready. Tap Send there to finish linking.');
      if (chatTab) {
        chatTab.opener = null;
        chatTab.location.replace(result.url);
      } else {
        window.location.assign(result.url);
      }
    } catch (issue) {
      chatTab?.close();
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel whatsapp-card">
    <header className="whatsapp-heading"><div className="whatsapp-mark" aria-hidden="true">W</div><div><h3>WhatsApp</h3><p>Ask questions and add files from your own chat.</p></div><span className={`meet-status ${status?.connected ? '' : 'inactive'}`}>{status?.linked ? 'Linked' : status?.connected ? 'Ready' : 'Unavailable'}</span></header>
    {status?.connected && <div className="whatsapp-content">
      {status.linked && <div className="whatsapp-connection"><div><span className="whatsapp-kicker">YOUR LINKED ACCOUNT</span><strong>{status.linkedName || 'Personal WhatsApp'}</strong><small>{status.linkedNumber || 'Linked to this staff account'}</small></div><span className="whatsapp-connection-state">{status.linkedAt ? `Linked ${new Date(status.linkedAt).toLocaleDateString()}` : 'Connected'}</span></div>}
      <p className="whatsapp-description">{status.linked ? 'Messages from your linked number can search your workspace. Files you send appear in Documents under your name.' : 'Open WhatsApp and send the prepared message to link your number to this staff account.'}</p>
      <button className="button button-primary whatsapp-main-action" type="button" disabled={busy || !status.chatReady} onClick={linkNumber}>{busy ? 'Opening WhatsApp...' : status.linked ? 'Link a different number' : 'Link my WhatsApp'}</button>
      {linkCode && <div className="whatsapp-link" role="status"><span>Tap Send in WhatsApp to finish linking</span><code>LINK {linkCode}</code><small>The code works once and expires in 10 minutes.</small></div>}
      <div className="whatsapp-guide"><strong>In your chat</strong><p>Send a question normally, or attach a file up to 10 MB. Use a slash command for quick actions.</p><div className="whatsapp-commands"><span><code>/recent</code> Latest documents</span><span><code>/decisions</code> Recorded decisions</span><span><code>/status</code> Your connection</span><span><code>/help</code> All commands</span></div></div>
    </div>}
    {status && !status.configured && <p className="workspace-message error">WhatsApp is unavailable for this workspace. Ask your workspace admin.</p>}
    {notice && <p className="workspace-message" role="status">{notice}</p>}
    {error && <p className="workspace-message error" role="alert">{error}</p>}
  </section>;
}

import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import './whatsapp.css';

export default function WhatsAppView({ isAdmin }) {
  const [status, setStatus] = useState(null);
  const [linkCode, setLinkCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => { api('/whatsapp/status').then(setStatus).catch(issue => setError(issue.message)); }, []);
  useEffect(() => {
    if (!linkCode || !status?.connected) return;
    const timer = setInterval(() => {
      api('/whatsapp/status').then(next => {
        setStatus(next);
        if (next.linked) {
          setLinkCode('');
          setNotice('Your personal WhatsApp chat is linked. You can ask questions there now.');
        }
      }).catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [linkCode, status?.connected]);
  async function connect() {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api('/whatsapp/connect', { method: 'POST' });
      setStatus(result); setLinkCode(''); setNotice('Business number connected. Create a link code for your personal WhatsApp chat.');
    } catch (issue) { setError(issue.message); }
    finally { setBusy(false); }
  }
  async function generateCode() {
    setBusy(true); setError(''); setNotice('');
    try { const result = await api('/whatsapp/link-code', { method: 'POST' }); setLinkCode(result.code); setNotice('Send this code from your personal WhatsApp number within 10 minutes.'); }
    catch (issue) { setError(issue.message); }
    finally { setBusy(false); }
  }
  async function disconnect() {
    setBusy(true); setError(''); setNotice('');
    try { await api('/whatsapp/disconnect', { method: 'POST' }); setStatus(await api('/whatsapp/status')); setLinkCode(''); setNotice('WhatsApp disconnected.'); }
    catch (issue) { setError(issue.message); }
    finally { setBusy(false); }
  }

  return <section className="panel whatsapp-card">
    <div className="meet-card-heading"><div><h3>WhatsApp</h3><p>One team Business number, with a private chat link for each staff account.</p></div><span className={`meet-status ${status?.connected ? '' : 'inactive'}`}>{status?.connected ? 'Connected' : 'Not connected'}</span></div>
    {status?.connected ? <>
      <div className="whatsapp-number"><strong>{status.verifiedName || 'WhatsApp Business'}</strong><span>{status.displayPhoneNumber || `Phone Number ID ${status.phoneNumberId}`}</span><small>{status.linked ? 'Your personal chat is linked' : 'No personal chat linked yet'}</small></div>
      <div className="meet-actions"><button className="button button-primary" type="button" disabled={busy} onClick={generateCode}>{busy ? 'Working…' : status.linked ? 'Link a different chat' : 'Create my link code'}</button>{isAdmin && <button className="button button-outline" type="button" disabled={busy} onClick={disconnect}>Disconnect team number</button>}</div>
      {linkCode && <div className="whatsapp-link" role="status"><span>Send this message to the connected Business number</span><code>LINK {linkCode}</code><small>The code expires in 10 minutes and works once. This chat can then ask questions, send RECENT or DECISIONS, or send UNLINK.</small></div>}
    </> : isAdmin ? <>
      <p className="whatsapp-intro">Connect the WhatsApp Business number configured on your server. Each staff member can then link their own personal chat.</p>
      <button className="button button-primary" type="button" onClick={connect} disabled={busy || !status?.configured}>{busy ? 'Connecting…' : 'Connect WhatsApp'}</button>
      {status && !status.configured && <p className="workspace-message error">An administrator must configure the WhatsApp server environment before connecting.</p>}
    </> : <p className="whatsapp-intro">A workspace admin needs to connect the team Business number before you can link your personal WhatsApp chat.</p>}
    {notice && <p className="workspace-message" role="status">{notice}</p>}
    {error && <p className="workspace-message error" role="alert">{error}</p>}
  </section>;
}

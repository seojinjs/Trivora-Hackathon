import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import './whatsapp.css';

export default function WhatsAppView() {
  const [status, setStatus] = useState(null);
  const [linkCode, setLinkCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    api('/whatsapp/status').then(setStatus).catch(issue => setError(issue.message));
  }, []);
  useEffect(() => {
    if (!linkCode || !status?.connected) return;
    const timer = setInterval(() => {
      api('/whatsapp/status').then(next => {
        setStatus(next);
        if (next.linked) {
          setLinkCode('');
          setNotice('Your WhatsApp number is linked to your KNOT account.');
        }
      }).catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [linkCode, status?.connected]);

  async function linkNumber() {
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
    <div className="meet-card-heading"><div><h3>WhatsApp</h3><p>Link your own number to ask KNOT about your team's documents in chat.</p></div><span className={`meet-status ${status?.connected ? '' : 'inactive'}`}>{status?.connected ? 'Ready' : 'Unavailable'}</span></div>
    {status?.connected && <>
      <div className="whatsapp-number"><strong>{status.verifiedName || 'KNOT on WhatsApp'}</strong><span>{status.displayPhoneNumber}</span><small>{status.linked ? 'Your number is linked' : 'Your number is not linked yet'}</small></div>
      <div className="meet-actions"><button className="button button-primary" type="button" disabled={busy || !status.chatReady} onClick={linkNumber}>{busy ? 'Opening WhatsApp...' : status.linked ? 'Link a different number' : 'Link my WhatsApp'}</button></div>
      {linkCode && !status.linked && <div className="whatsapp-link" role="status"><span>Message prepared for WhatsApp</span><code>LINK {linkCode}</code><small>Tap Send in WhatsApp. This code expires in 10 minutes and works once.</small></div>}
    </>}
    {status && !status.configured && <p className="workspace-message error">WhatsApp has not been configured for this workspace on the server.</p>}
    {notice && <p className="workspace-message" role="status">{notice}</p>}
    {error && <p className="workspace-message error" role="alert">{error}</p>}
  </section>;
}

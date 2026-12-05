import React, { useState } from 'react';
import { api } from './api.js';

export default function PasswordForm({ onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { await api('/password', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); onChanged(); }
    catch (issue) { setError(issue.message); }
    finally { setBusy(false); }
  }
  return <section className="panel workspace-panel" style={{ marginTop: 19 }}><div className="workspace-info"><strong>Change password</strong>After changing it, sign in again with the new password.</div><form className="workspace-form" onSubmit={submit}><label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required/></label><label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength="10" required/></label>{error && <p className="workspace-message error" role="alert">{error}</p>}<button disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button></form></section>;
}

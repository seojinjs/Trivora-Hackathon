import React, { useState } from 'react';
import { api } from './api.js';
import ThemeToggle from './ThemeToggle.jsx';
import KnotLogo from './KnotLogo.jsx';
import './workspace.css';

export default function AuthScreen({ onSignedIn, theme, onToggleTheme }) {
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      onSignedIn(await api(mode === 'login' ? '/login' : '/register', { method: 'POST', body: JSON.stringify(fields) }));
    } catch (issue) { setError(issue.message); }
    finally { setBusy(false); }
  }
  return <main className="auth-page"><div className="auth-aside"><KnotLogo variant="auth"/><div><span className="auth-kicker">TEAM KNOWLEDGE, CONNECTED</span><h1>Find answers in your team’s documents.</h1><p>Your team can add reports and meeting notes, review decisions, and ask questions in one workspace.</p><div className="auth-points"><span>✦ Answers with evidence</span><span>◎ Recorded decisions</span><span>◫ Google Drive &amp; Meet</span></div></div><small>KNOT · Team knowledge workspace</small></div><div className="auth-content"><div className="auth-theme-toggle"><ThemeToggle theme={theme} onToggle={onToggleTheme}/></div><div className="auth-card"><div className="auth-card-top"><span className="auth-mini-logo">✦</span><span>Secure workspace access</span></div><h2>{mode === 'login' ? 'Welcome back' : 'Create your workspace'}</h2><p>{mode === 'login' ? 'Sign in with your staff account.' : 'The first account becomes the workspace admin.'}</p><form onSubmit={submit}>{mode === 'register' && <><label>Organization name<input name="organization" required minLength="2" placeholder="e.g. Northstar Labs"/></label><label>Your name<input name="name" required minLength="2" placeholder="e.g. Alex Morgan"/></label></>}<label>Work email<input name="email" type="email" required autoComplete="email" placeholder="you@organization.com"/></label><label>Password<input name="password" type="password" required minLength={mode === 'register' ? 10 : undefined} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder={mode === 'register' ? 'At least 10 characters' : 'Your password'}/></label>{error && <div className="auth-error" role="alert">{error}</div>}<button type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create workspace'}</button></form><div className="auth-switch">{mode === 'login' ? 'Starting a new organization?' : 'Already have an account?'} <button type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>{mode === 'login' ? 'Create workspace' : 'Sign in'}</button></div></div></div></main>;
}

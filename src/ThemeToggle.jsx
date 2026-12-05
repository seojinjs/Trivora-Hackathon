import React from 'react';

export default function ThemeToggle({ theme, onToggle }) {
  const dark = theme === 'dark';
  return <button type="button" className="theme-toggle" onClick={onToggle} aria-label={`Switch to ${dark ? 'light' : 'dark'} mode`} title={`Switch to ${dark ? 'light' : 'dark'} mode`} aria-pressed={dark}>
    <span aria-hidden="true">{dark ? '☀' : '☾'}</span>
  </button>;
}

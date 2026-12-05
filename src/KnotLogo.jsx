import React from 'react';
import './knot-logo.css';

export default function KnotLogo({ variant = 'sidebar' }) {
  return <div className={`knot-logo knot-logo--${variant}`} aria-label="KNOT">
    <svg className="knot-logo-mark" width="48" height="48" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <rect width="48" height="48" rx="14" fill="#83dfbd"/>
      <rect x="8" y="15" width="23" height="14" rx="7" transform="rotate(-35 19.5 22)" fill="none" stroke="#123a38" strokeWidth="4.5"/>
      <rect x="17" y="19" width="23" height="14" rx="7" transform="rotate(-35 28.5 26)" fill="none" stroke="#123a38" strokeWidth="4.5"/>
      <path d="m19 26 6-4" stroke="#83dfbd" strokeWidth="5" strokeLinecap="round"/>
      <path d="m20 25 6-4" stroke="#123a38" strokeWidth="3" strokeLinecap="round"/>
    </svg>
    <span className="knot-logo-type"><strong>KN<span>O</span>T</strong><small>TEAM KNOWLEDGE</small></span>
  </div>;
}

"use client";
import type {ReactNode} from 'react';
export default function SiteGate({ title, message, english, href, action, loading = false, children }: {title: string; message: string; english?: string; href?: string; action?: string; loading?: boolean; children?: ReactNode}) {
  return <main className="site-gate" aria-busy={loading}><section className="site-gate-card"><div className="site-gate-brand"><img className="qs-gate-logo" src="/assets/quotation-studio/horizontal.webp" alt="OPTIMA Quotation Studio" width={1788} height={928}/></div><h1>{title}</h1><p role={loading ? "status" : undefined}>{message}</p>{english && <p lang="en">{english}</p>}{href && <a className="button primary" href={href} target="_top" onClick={(event) => { if (typeof window !== "undefined" && window.self !== window.top) { event.preventDefault(); window.location.assign(href); } }}>{action}</a>}{children}</section></main>;
}

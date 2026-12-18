import type { ResourcePage } from "../domain/resources";

// The three illustrations share an isometric grid and inherit the page accent.
export function ResourceGraphic({ page }: { page: ResourcePage }) {
  return <svg className="resource-art" aria-hidden="true" viewBox="0 0 240 112"
    fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round">
    <defs>
      <linearGradient id="sl-face" x2="1" y2="1">
        <stop stopColor="currentColor" stopOpacity=".64"/>
        <stop offset="1" stopColor="currentColor" stopOpacity=".16"/>
      </linearGradient>
    </defs>
    <g opacity=".27" strokeDasharray="3 4">
      <path d="M0 16l192 96M48 0l192 96M0 96L192 0M48 112L240 16"/>
      <path d="M0 56l120 60 120-60L120-4Z"/>
    </g>
    {page === "Images" && [36,18,0].map(y =>
      <g key={y} transform={`translate(120 ${33+y})`}>
        <path d="M-44 0v9L0 31 44 9V0" fill="#152837"/>
        <path d="M-44 0v9L0 31v-9" fill="currentColor" fillOpacity=".22"/>
        <path d="M-44 0L0-22 44 0 0 22Z" fill="#152837"/>
        <path d="M-44 0L0-22 44 0 0 22Z" fill="url(#sl-face)"/>
        <path d="M33 10l5-2.5" strokeWidth="2"/>
      </g>)}
    {page === "Volumes" && [72,50,28].map(y =>
      <g key={y} transform={`translate(120 ${y})`}>
        <path d="M-36 0v17a36 13 0 0 0 72 0V0" fill="#192539"/>
        <path d="M-36 0v17a36 13 0 0 0 72 0V0" fill="url(#sl-face)" fillOpacity=".48"/>
        <ellipse rx="36" ry="13" fill="#192539"/>
        <ellipse rx="36" ry="13" fill="url(#sl-face)"/>
        <path d="M-26 18l9 2.5" strokeLinecap="round"/>
        <circle cx="23" cy="17" r="1.6" fill="currentColor"/>
      </g>)}
    {page === "Networks" && <>
      <path d="M58 82l124-62M58 20l124 62" strokeWidth="2"/>
      {[[58,20],[58,82],[182,20],[182,82],[120,51]].map(([x,y],i) =>
        <g key={i} transform={`translate(${x} ${y}) scale(${i === 4 ? 1.55 : 1})`}>
          <path d="M-16 0V12L0 20 16 12V0L0-8Z" fill="#153237"/>
          <path d="M-16 0V12L0 20V8" fill="currentColor" fillOpacity=".28"/>
          <path d="M-16 0L0-8 16 0 0 8Z" fill="url(#sl-face)"/>
        </g>)}
    </>}
  </svg>;
}

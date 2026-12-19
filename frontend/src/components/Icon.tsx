const paths = {
  edit:"M4 16 16 4l4 4L8 20H4zM13 7l4 4",
  variable:"M8 3H6v6l-3 3 3 3v6h2M16 3h2v6l3 3-3 3v6h-2M10 12h4",
  chevron:"m9 6 6 6-6 6",
  more:"M5 12h.5M12 12h.5M19 12h.5",
  save:"M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-8h9v8",
  folderPlus:"M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v10H3zM12 10v6M9 13h6",
  importFile:"M12 16V3m-5 8 5 5 5-5M4 16v5h16v-5",
  collapseSide:"M3 4h18v16H3zM9 4v16m8-11-3 3 3 3",
  expandSide:"M3 4h18v16H3zM9 4v16m5-11 3 3-3 3",
  sidebar:"M3 4h18v16H3zM9 4v16",
  send: "M21 3 3 10l7 3 3 8zM10 13 21 3",
  history: "M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2",
  split: "M3 4h18v16H3zM12 4v16",
  copy: "M9 9h12v12H9zM15 6V3H3v12h3",

  cube: "m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5",
  stacks: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
  compose: "M8 3h8v6H8zM2 15h7v6H2zM15 15h7v6h-7zM12 9v3m-6.5 3v-3h13v3",
  volume: "M4 6a8 3.5 0 1 0 16 0 8 3.5 0 1 0-16 0M4 6v12a8 3.5 0 0 0 16 0V6M4 12a8 3.5 0 0 0 16 0",
  network: "M9 2h6v6H9zM2 16h6v6H2zM16 16h6v6h-6zM12 8v8M3 12h18M5 12v4m14-4v4",
  api: "m7 7-5 5 5 5m10-10 5 5-5 5M15 3 9 21",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v6m0-10v.4",
  switch: "m8 9 4-4 4 4M8 15l4 4 4-4",
  refresh: "M20 10a8.2 8.2 0 0 0-14-4L3 9m0-6v6h6m-5 5a8.2 8.2 0 0 0 14 4l3-3m0 6v-6h-6",
  plus: "M12 5v14M5 12h14",
  compact: "M4 5h16M4 10h16M4 15h16M4 20h16",
  comfortable: "M4 4h16v5H4zM4 15h16v5H4z",
  close: "m6 6 12 12M6 18 18 6",
  files: "M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18",
  logs: "M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3",
  metrics: "M2 12h5l3-8 4 16 3-8h5",
  server: "M3 3h18v7H3zM3 14h18v7H3zM7 6v1m0 10v1",
  sort: "M8 20V4L4 8m12-4v16l4-4",
  asc: "M12 20V4m-6 6 6-6 6 6",
  desc: "M12 4v16m-6-6 6 6 6-6",
};
export function Icon({name, size = 18, className}: {name: keyof typeof paths; size?: number; className?: string}) {
  return <svg width={size} height={size} className={className} aria-hidden="true"
    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>;
}

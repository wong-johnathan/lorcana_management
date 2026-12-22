const paths = {
  rotate: "M21 3v6h-6M21 9a9 9 0 1 0 0 6",
  camera: "M4 6.5h3l2-3h6l2 3h3a2 2 0 012 2V19a2 2 0 01-2 2H4a2 2 0 01-2-2V8.5a2 2 0 012-2ZM16 13a4 4 0 11-8 0 4 4 0 118 0Z",
  upload: "M12 16V3m-5 5 5-5 5 5M3 15v4a2 2 0 002 2h14a2 2 0 002-2v-4",
  next: "M4 12h16m-6-6 6 6-6 6",
  back: "M20 12H4m6-6-6 6 6 6",
  check: "m4 12 5 5L20 6",
  close: "m6 6 12 12M6 18 18 6",
  add: "M12 4v16M4 12h16",
  download: "M12 3v13m-5-5 5 5 5-5M3 16v3a2 2 0 002 2h14a2 2 0 002-2v-3",
  photo: "M4 3h16a1 1 0 011 1v16a1 1 0 01-1 1H4a1 1 0 01-1-1V4a1 1 0 011-1ZM3 18l5-5 3 3 5-6 5 6M9 8a1 1 0 11-2 0 1 1 0 012 0Z",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 018 0v3M12 14v3",
  scan: "M3 8V5a2 2 0 012-2h3m8 0h3a2 2 0 012 2v3M3 16v3a2 2 0 002 2h3m8 0h3a2 2 0 002-2v-3M2 12h20",
  delete: "M3 6h18m-12 0V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7",
  search: "M17 10a7 7 0 11-14 0 7 7 0 0114 0Zm-2 5 6 6",
  edit: "m4 15 12-12 5 5L9 20l-6 1 1-6ZM13 6l5 5",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function Brand() {
  return <div className="ink-brand">
    <svg viewBox="0 0 38 38" width="36" height="36" aria-hidden="true">
      <rect width="38" height="38" rx="11" fill="#5144d6" />
      <g transform="rotate(-12 19 19)" stroke="white" strokeWidth="1.8" fill="none">
        <rect x="10" y="7" width="18" height="24" rx="3" />
        <path fill="white" stroke="none" d="M19 11q1 7 7 8-6 1-7 8-1-7-7-8 6-1 7-8" />
      </g>
    </svg>Ink Lab
  </div>;
}

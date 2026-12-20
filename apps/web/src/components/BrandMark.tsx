/** Đường chân trời và dòng sông. */
export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 40 40" style={{ color: 'var(--ioc-color-primary)', flexShrink: 0 }}>
      <rect width="40" height="40" rx="12" fill="currentColor" />
      <path fill="white" d="M9 22V16l5-3v7zm8-3V11l6-3v12zm9 2v-7l5 3v6z"/>
      <path d="M8 26c11-8 15 4 24-2M10 31c8-6 14 3 20-2" fill="none" stroke="white" strokeWidth="2.3" strokeLinecap="round"/>
    </svg>
  );
}

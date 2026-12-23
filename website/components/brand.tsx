/** The product's name, from the Danish opklare: to solve a case, to clear something up. */
export const NAME = 'Opklar'

/** Three lights, placed as ∵, the sign for "because". The same three every window carries. */
export function Mark({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <circle cx="6.1" cy="7" r="5.1" fill="#ff5f57" />
      <circle cx="17.9" cy="7" r="5.1" fill="#febc2e" />
      <circle cx="12" cy="17.2" r="5.1" fill="#28c840" />
    </svg>
  )
}

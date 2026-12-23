/** One icon from public/icons.svg (Phosphor, MIT). */
export const Icon = ({ name }: { name: string }) => (
  <svg className="i" aria-hidden="true"><use href={`/icons.svg#${name}`} /></svg>
)

/** The three lights of a window. A picture of them: nothing on the page closes. */
export const Lights = () => <span className="lights" aria-hidden="true"><i /><i /><i /></span>

/** What a feature does, each with a check mark. */
export const Points = ({ of }: { of: string[] }) => <ul className="points">{of.map((p) => <li key={p}><Icon name="check-bold" />{p}</li>)}</ul>

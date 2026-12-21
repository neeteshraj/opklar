import { Footer, Nav } from './chrome'
import { Reveals } from './interactive'

/** Every page: the bar, the content, the footer. The home page puts its scene above the content. */
export function Site({ children, scene }: { children: React.ReactNode; scene?: React.ReactNode }) {
  return (
    <>
      <a className="skip" href="#content">Skip to content</a>
      <Nav />
      {scene}
      <main id="content" className={scene ? undefined : 'sub'}>
        {children}
      </main>
      <Footer />
      <Reveals />
    </>
  )
}

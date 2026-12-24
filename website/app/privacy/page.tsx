import type { Metadata } from 'next'
import { NAME } from '@/components/brand'
import { LegalPage } from '@/components/site'

export const metadata: Metadata = {
  title: `Privacy policy · ${NAME}`,
  description: `How the ${NAME} website and the self-hosted ${NAME} software handle personal data. The website sets no cookies and runs no analytics; the software sends nothing to the project.`,
}

const TOC: [string, string][] = [
  ['who', 'Who this covers'],
  ['site', 'This website'],
  ['hosting', 'Hosting and server logs'],
  ['links', 'Links to other sites'],
  ['software', `The ${NAME} software`],
  ['operators', `If you run ${NAME}`],
  ['downloads', 'Downloads and installation'],
  ['community', 'Issues and contributions'],
  ['rights', 'Your rights'],
  ['children', 'Children'],
  ['transfers', 'International visitors'],
  ['security', 'Security'],
  ['changes', 'Changes to this policy'],
  ['contact', 'Contact'],
]

export default function Privacy() {
  return (
    <LegalPage title="Privacy policy" updated="23 December 2026" toc={TOC}>
      <div className="summary">
      <h2>The short version</h2>
      <ul>
      <li>This website sets no cookies, runs no analytics, loads nothing from third parties, and has no forms. We do not collect personal data through it.</li>
      <li>The home page plays your own visit back to you, to show what session replay does. The recording stays in the memory of your browser tab. It is not sent or saved, and it is gone when you leave the page.</li>
      <li>Like every website, it is served by a hosting provider, which processes technical request data (such as IP addresses) to deliver and protect the site.</li>
      <li>{NAME} is software you run on your own infrastructure. It sends nothing to the {NAME} project: no usage data, crash reports, update checks or licence checks.</li>
      <li>There is no {NAME} hosted service. The project never receives, stores or processes the telemetry you collect with {NAME}.</li>
      <li>If you run {NAME}, you are responsible for the personal data it stores, as described in section 6.</li>
      </ul>
      </div>
      <h2 id="who">1. Who this covers</h2>
      <p>This policy explains how personal data is handled in connection with the {NAME} open-source project (“{NAME}”, “the project”, “we”, “us”). {NAME} is maintained by its contributors and published at <a href="https://github.com/neeteshraj/opklar" rel="noopener">github.com/neeteshraj/opklar</a>. It covers two things:</p>
      <ul>
      <li>this website and its pages (the “website”); and</li>
      <li>the {NAME} software, to the extent of explaining what data it does and does not send to the project.</li>
      </ul>
      <p>The project does not sell anything, does not run a hosted or managed version of {NAME}, and has no customer accounts. Nobody needs to give us personal data to use the website or the software.</p>
      <h2 id="site">2. This website</h2>
      <h3>What we collect</h3>
      <p>Nothing directly. Every page of the website is built ahead of time and served as a static file. Specifically, it:</p>
      <ul>
      <li>sets no cookies and uses no local storage, session storage or similar technologies;</li>
      <li>includes no analytics, advertising, tracking pixels or fingerprinting, and sends no recording of your visit to anyone;</li>
      <li>loads no resources from third parties: its fonts, images, styles and scripts are served from the same domain;</li>
      <li>has no sign-up, newsletter, contact or comment forms.</li>
      </ul>
      <h3>What runs in your browser</h3>
      <p>The pages run small scripts, served from this website. They open tabs and menus, draw animations, show an invented stream of log lines, and copy a command to your clipboard when you press “Copy”. They never read from your clipboard. The only requests they make are for other pages and files of this website.</p>
      <h3 id="replay">The replay of your visit</h3>
      <p>The home page shows what session replay does by replaying your own visit. While that page is open, a script notes what the page shows, where your pointer goes, how you scroll and what you press on it, and plays this back to you in the window called “Your visit”. It cannot see other tabs, other websites or anything outside the page.</p>
      <p>The recording is kept only in the memory of that browser tab. It is not saved to your device, not sent to us or to anyone else, and it is deleted when you leave, reload or close the page. Nobody but you can watch it.</p>
      <h3>Do Not Track and Global Privacy Control</h3>
      <p>Because the website does not track visitors, there is nothing for these signals to switch off. We honour them by default.</p>
      <h2 id="hosting">3. Hosting and server logs</h2>
      <p>The website is hosted by Vercel Inc. When your browser requests a page, Vercel necessarily processes technical information to deliver it and to protect its network from abuse. That information typically includes your IP address, the page requested, the date and time, your browser’s user agent, and the referring page. Vercel may keep this information in server logs for a limited time.</p>
      <p>Vercel processes this information under its own privacy policy, available at <a href="https://vercel.com/legal/privacy-policy" rel="noopener">vercel.com/legal/privacy-policy</a>. The maintainers may be able to view limited request logs and aggregate request counts in the hosting dashboard. We use them only to keep the website working and secure, for example to investigate errors or abuse. We do not combine them with other data, use them for profiling or marketing, or share them with anyone, except where the law requires it.</p>
      <p>The legal basis for this processing, where the GDPR or similar laws apply, is our legitimate interest in operating a working and secure website.</p>
      <h2 id="links">4. Links to other sites</h2>
      <p>The website links to GitHub, where the source code, issues and releases live, and to a few other sites. When you follow a link, you leave this website and the other site’s privacy policy applies. For GitHub, that is the <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement" rel="noopener">GitHub General Privacy Statement</a>.</p>
      <h2 id="software">5. The {NAME} software</h2>
      <p>{NAME} is self-hosted software. When you install it, it runs entirely on infrastructure that you or your organisation control.</p>
      <ul>
      <li><b>No telemetry to the project.</b> {NAME} does not send usage statistics, analytics, crash reports, feature usage, hardware details or any other information to the project or to anyone acting for it.</li>
      <li><b>No update or licence checks.</b> {NAME} does not contact any server to check for updates, validate a licence or register an installation.</li>
      <li><b>No access by the project.</b> The maintainers have no access to your installation, your accounts or your data, and no way to obtain it.</li>
      <li><b>Outbound connections are yours.</b> The only outbound connections {NAME} makes are those you configure, such as sending alert notifications to your email server, a Slack workspace or a webhook you choose. Those messages go directly from your installation to the destination you set.</li>
      </ul>
      <p>Because the project never receives the data that passes through your installation, we are not a controller or processor of that data.</p>
      <h2 id="operators">6. If you run {NAME}</h2>
      <p>If you operate an installation of {NAME}, you decide what data it collects and how it is used. Under data-protection laws such as the GDPR, you (or your organisation) are generally the controller of personal data stored in it. Some practical points:</p>
      <ul>
      <li><b>Telemetry can contain personal data.</b> Traces, logs and exceptions often hold IP addresses, user identifiers, email addresses, URLs with query strings, or request payloads. Review what your instrumentation sends, and remove or mask what you do not need before it leaves your services.</li>
      <li><b>Product analytics are about people.</b> Product events, funnels and retention describe what your users did. Depending on where you and your users are, you may need to inform them, obtain consent, or offer them a way to opt out.</li>
      <li><b>Retention.</b> By default, {NAME} keeps traces, logs and exceptions for 15 days, metrics for 30 days and alert history for 90 days. Product events are kept until you delete them. Set retention to match your own policies.</li>
      <li><b>Access.</b> {NAME} has user accounts with roles. Invite only people who need access, and remove accounts that no longer need it.</li>
      <li><b>Accounts on your installation.</b> When people sign up on your installation, their name, email address and a password hash are stored in your database. The project never sees them.</li>
      <li><b>Security.</b> Put {NAME} behind TLS, keep its secrets secret, keep it up to date, and restrict network access to its data stores. See the README for recommended settings.</li>
      <li><b>Requests from individuals.</b> If someone asks you to access or delete their data, you handle it in your installation. The project cannot do so for you.</li>
      </ul>
      <p>This section is general information, not legal advice. Ask a qualified adviser about your obligations.</p>
      <h2 id="downloads">7. Downloads and installation</h2>
      <p>The install script, the source code and the container images are downloaded from GitHub (including <code>raw.githubusercontent.com</code> and the GitHub Container Registry, <code>ghcr.io</code>). Those requests go to GitHub, not to the project, and are subject to GitHub’s privacy statement. The project does not receive information about who downloads {NAME} beyond the aggregate counts GitHub may display publicly, such as stars or release download totals.</p>
      <p>The install script runs on your machine. It checks your Docker setup and ports, writes configuration to a local <code>.env</code> file, generates secrets locally, and starts the containers. It does not send that configuration or those secrets anywhere.</p>
      <h2 id="community">8. Issues and contributions</h2>
      <p>If you open an issue, start a discussion, comment, or submit a pull request on GitHub, what you write and your GitHub username are public, and GitHub processes them under its own terms. Contributions also become part of the project’s public history, which may include the name and email address in your commits. Do not post secrets, credentials or personal data in issues or logs you share. If you do so by accident, tell us and we will try to remove it, although copies may persist elsewhere.</p>
      <h2 id="rights">9. Your rights</h2>
      <p>Depending on where you live, you may have the right to access, correct, delete, restrict or object to the processing of your personal data, to data portability, and to complain to a data-protection authority.</p>
      <p>Because the website collects no personal data and the project receives none from the software, we generally hold no personal data about you to act on. Requests about server logs held by our hosting provider can be made to Vercel directly, or to us and we will help as far as we are able. Requests about data in someone’s {NAME} installation should go to whoever runs that installation.</p>
      <h2 id="children">10. Children</h2>
      <p>The website is for software developers and operators and is not directed at children. We do not knowingly collect personal data from anyone, including children.</p>
      <h2 id="transfers">11. International visitors</h2>
      <p>Our hosting provider operates a global network, so request data may be processed in countries other than yours, including the United States. Vercel describes the safeguards it uses for such transfers in its privacy policy.</p>
      <h2 id="security">12. Security</h2>
      <p>The website is served only over HTTPS and sends security headers that restrict what the page may load. It has no back end and no database, so there is nothing on it to breach that holds visitor data. To report a security problem in the {NAME} software, see section 14.</p>
      <h2 id="changes">13. Changes to this policy</h2>
      <p>If this policy changes, we will update the date at the top of this page. The full history of the policy is public in the project’s Git repository. If a change materially affects how personal data is handled, we will say so on the home page for a reasonable period.</p>
      <h2 id="contact">14. Contact</h2>
      <p>The project has no sales or support desk. For questions about this policy, open an issue at <a href="https://github.com/neeteshraj/opklar/issues" rel="noopener">github.com/neeteshraj/opklar/issues</a>. If your question involves something you would rather not post publicly, open an issue saying so, without the details, and a maintainer will arrange a private channel. To report a security vulnerability, do not open a public issue; use the repository’s private vulnerability reporting under the Security tab, or follow the same private-channel route.</p>
    </LegalPage>
  )
}

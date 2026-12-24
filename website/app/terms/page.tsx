import type { Metadata } from 'next'
import Link from 'next/link'
import { NAME } from '@/components/brand'
import { LegalPage } from '@/components/site'

export const metadata: Metadata = {
  title: `Terms of service · ${NAME}`,
  description: `Terms for using the ${NAME} website and the open-source, self-hosted ${NAME} software. ${NAME} is MIT licensed and offered without a hosted service, warranty or support obligation.`,
}

const TOC: [string, string][] = [
  ['about', 'About these terms'],
  ['no-service', 'No hosted service'],
  ['licence', 'The software licence'],
  ['website', 'Using this website'],
  ['operating', `Running ${NAME}`],
  ['third-party', 'Third-party software'],
  ['support', 'Support and updates'],
  ['contributions', 'Contributions'],
  ['marks', 'Name and logo'],
  ['security', 'Security reports'],
  ['warranty', 'No warranty'],
  ['liability', 'Limitation of liability'],
  ['indemnity', 'Indemnity'],
  ['export', 'Export and sanctions'],
  ['changes', 'Changes'],
  ['general', 'General'],
  ['contact', 'Contact'],
]

export default function Terms() {
  return (
    <LegalPage title="Terms of service" updated="23 December 2026" toc={TOC}>
      <div className="summary">
      <h2>The short version</h2>
      <ul>
      <li>{NAME} is free, open-source software under the MIT licence. The licence, not these terms, governs what you may do with the code.</li>
      <li>The project provides software only. There is no hosted {NAME}, no account with us, no paid plan and no service-level commitment.</li>
      <li>You run {NAME} on your own infrastructure and are responsible for it: its security, its backups, and the data it collects.</li>
      <li>The software and this website come “as is”, without warranty, and the project’s liability is limited as far as the law allows.</li>
      </ul>
      </div>
      <h2 id="about">1. About these terms</h2>
      <p>These terms apply to your use of this website (the “website”) and to the materials the {NAME} open-source project (“{NAME}”, “the project”, “we”, “us”) publishes, including documentation, install scripts, Helm charts and container images (together, the “materials”). The project is maintained by its contributors at <a href="https://github.com/neeteshraj/opklar" rel="noopener">github.com/neeteshraj/opklar</a>.</p>
      <p>By using the website or the materials, you agree to these terms. If you use them on behalf of an organisation, you confirm that you may accept these terms for it. If you do not agree, do not use the website or the materials. The title says “service” because that is where people look for these terms; as section 2 explains, the project does not provide a service.</p>
      <h2 id="no-service">2. No hosted service</h2>
      <p>The project publishes software for you to run yourself. It does not:</p>
      <ul>
      <li>operate a hosted, managed or cloud version of {NAME};</li>
      <li>create accounts for you, or store, process or have access to your telemetry or any data in your installation;</li>
      <li>sell subscriptions, licences, support contracts or anything else;</li>
      <li>authorise anyone to offer a service in the project’s name.</li>
      </ul>
      <p>If a third party offers to host {NAME} for you, that arrangement is solely between you and them. The project is not a party to it and is not responsible for it.</p>
      <h2 id="licence">3. The software licence</h2>
      <p>The {NAME} source code is licensed under the <a href="https://github.com/neeteshraj/opklar/blob/main/LICENSE" rel="noopener">MIT licence</a>. It allows you to use, copy, modify, merge, publish, distribute, sublicense and sell copies of the software, provided the copyright notice and licence text are included with all copies or substantial portions of it.</p>
      <p>Nothing in these terms limits the rights the MIT licence gives you. If these terms and the licence differ about the software, the licence prevails. These terms add to the licence only for the website and for matters the licence does not address.</p>
      <h2 id="website">4. Using this website</h2>
      <p>You may read, link to and share the website. Its text and images are published by the project; you may quote them, with a link back, to discuss or describe {NAME}. When using the website, you agree not to:</p>
      <ul>
      <li>attempt to disrupt, overload or gain unauthorised access to the website or the systems that host it;</li>
      <li>use automated means to request it at a volume that degrades it for others;</li>
      <li>copy the website in a way that suggests you are the {NAME} project or that a service you offer is operated or endorsed by it;</li>
      <li>use it in breach of any applicable law.</li>
      </ul>
      <p>We may change, suspend or take down the website at any time without notice. The source code remains available under its licence regardless.</p>
      <h2 id="operating">5. Running {NAME}</h2>
      <p>When you install {NAME}, you, not the project, operate it. You are responsible for:</p>
      <ul>
      <li><b>Your infrastructure.</b> Choosing, securing, sizing, monitoring and paying for the machines, clusters and networks it runs on.</li>
      <li><b>Security.</b> Configuring TLS, protecting secrets and keys, restricting network access, managing user accounts and keeping the software up to date.</li>
      <li><b>Your data.</b> Deciding what telemetry and events your systems send, how long they are kept, who can see them, and keeping backups. Read the <Link href="/privacy#operators">privacy policy</Link> for points to consider when that data includes personal data.</li>
      <li><b>Compliance.</b> Meeting the laws and contractual obligations that apply to you and your users, including data-protection, consumer-protection, sector-specific and employment laws, and providing any notices or obtaining any consents they require.</li>
      <li><b>Evaluation.</b> Deciding whether {NAME} is suitable for your purpose, testing it in your environment, and not relying on it as your only safeguard for systems where a failure could cause death, injury or severe damage.</li>
      </ul>
      <p>Benchmarks and figures on the website describe results measured in the stated conditions. Your results will depend on your hardware, configuration and workload.</p>
      <h2 id="third-party">6. Third-party software</h2>
      <p>{NAME} depends on and is distributed alongside software made by others, including ClickHouse, Redpanda or Apache Kafka, Redis, Node.js and many open-source libraries. Each is provided under its own licence and terms, which may differ from the MIT licence and may include restrictions. You are responsible for reviewing and complying with them. The project does not grant any rights in third-party software and is not responsible for it.</p>
      <h2 id="support">7. Support and updates</h2>
      <p>The project provides no support obligation, response time, maintenance commitment or service level. Help is offered by the community, in public, through GitHub issues and discussions, as and when contributors are able to. The project may release updates, change features or stop development at any time, without notice. Releases already published remain available under their licence.</p>
      <h2 id="contributions">8. Contributions</h2>
      <p>If you submit a contribution (code, documentation, design, translation or anything else) to the project, you agree that:</p>
      <ul>
      <li>it is licensed to the project and to everyone under the MIT licence, the same licence as the project;</li>
      <li>you have the right to submit it under that licence, and, if your employer or anyone else has rights in it, you have their permission;</li>
      <li>it is your original work, or you have clearly identified the parts that are not and their licences;</li>
      <li>it is provided “as is”, without warranty;</li>
      <li>the maintainers may accept, change or decline it at their discretion.</li>
      </ul>
      <p>Participation in project spaces is public. Be respectful, and do not post anyone’s personal data, credentials or confidential information.</p>
      <h2 id="marks">9. Name and logo</h2>
      <p>The MIT licence covers the code, not the {NAME} name or logo. You may use the name and logo to refer truthfully to the project, for example to say that your product works with {NAME}, that you run {NAME}, or in articles and talks about it. You may not use them:</p>
      <ul>
      <li>to suggest that the project offers, operates, sponsors or endorses your product, service or fork when it does not;</li>
      <li>as the name or main branding of a hosted service, or of a modified version distributed to others, in a way that could be confused with the project;</li>
      <li>in a way that is misleading or disparaging.</li>
      </ul>
      <p>If you distribute a modified version, give it a name that makes clear it is not the original project, while keeping the MIT licence notice as the licence requires.</p>
      <h2 id="security">10. Security reports</h2>
      <p>If you find a vulnerability in {NAME}, report it privately through the repository’s private vulnerability reporting under the Security tab, or by opening an issue asking for a private channel without describing the problem. Give the maintainers reasonable time to address it before disclosing it publicly. Do not test against installations that you do not own or have permission to test, and do not access, change or delete other people’s data.</p>
      <h2 id="warranty">11. No warranty</h2>
      <p>The website, the materials and the software are provided “as is” and “as available”, without warranty of any kind, express or implied, including the implied warranties of merchantability, fitness for a particular purpose, title, non-infringement, accuracy, and that they will be uninterrupted, secure or free of errors or harmful components. Any use is at your own risk.</p>
      <p>Some jurisdictions do not allow certain warranties to be excluded. In those places, the exclusions above apply to the fullest extent the law permits.</p>
      <h2 id="liability">12. Limitation of liability</h2>
      <p>To the fullest extent permitted by law, in no event shall the project, its maintainers or its contributors be liable for any claim, damages or other liability, whether in contract, tort or otherwise, arising from, out of or in connection with the website, the materials or the software, or their use or other dealings in them. This includes any indirect, incidental, special, consequential, exemplary or punitive damages, and any loss of data, profits, revenue, business, goodwill or availability, even if advised of the possibility of such damages.</p>
      <p>Nothing in these terms excludes or limits liability that cannot be excluded or limited by law, such as liability for fraud, or for death or personal injury caused by negligence where the law forbids excluding it.</p>
      <h2 id="indemnity">13. Indemnity</h2>
      <p>To the extent permitted by law, you agree to indemnify the project’s maintainers and contributors against claims by third parties arising from your installation or use of {NAME}, the data you collect with it, or your breach of these terms or of the law. This does not apply to claims caused by the maintainers’ own wilful misconduct.</p>
      <h2 id="export">14. Export and sanctions</h2>
      <p>You are responsible for complying with export-control and sanctions laws that apply to you when you download, use or distribute {NAME}.</p>
      <h2 id="changes">15. Changes</h2>
      <p>We may update these terms. We will change the date at the top of this page when we do, and the full history is public in the project’s Git repository. Changes apply from the date shown; continuing to use the website or the materials after that means you accept them. Changes to these terms never reduce the rights you already have under the MIT licence for software you have received.</p>
      <h2 id="general">16. General</h2>
      <ul>
      <li><b>Entire agreement.</b> These terms, the MIT licence and the <Link href="/privacy">privacy policy</Link> are the whole agreement between you and the project about the website and the materials.</li>
      <li><b>Severability.</b> If any part of these terms is found unenforceable, the rest remains in effect, and that part is enforced to the fullest extent possible.</li>
      <li><b>No waiver.</b> Not enforcing a provision is not a waiver of it.</li>
      <li><b>No relationship.</b> These terms create no partnership, employment, agency or customer relationship.</li>
      <li><b>Assignment.</b> You may not transfer your obligations under these terms without our agreement; the project may transfer them to a successor maintainer.</li>
      <li><b>Consumers.</b> If you are a consumer, you keep any rights the mandatory laws of your country of residence give you, and nothing in these terms overrides them.</li>
      <li><b>Language.</b> These terms are written in English. If they are translated, the English version prevails.</li>
      </ul>
      <h2 id="contact">17. Contact</h2>
      <p>The project has no sales or support desk. For questions about these terms, open an issue at <a href="https://github.com/neeteshraj/opklar/issues" rel="noopener">github.com/neeteshraj/opklar/issues</a>. If the matter is private, open an issue saying so, without the details, and a maintainer will arrange a private channel.</p>
    </LegalPage>
  )
}

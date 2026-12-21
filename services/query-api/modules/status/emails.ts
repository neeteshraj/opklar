// The emails a status page sends its subscribers: the confirmation, and each incident or maintenance post.
// Plain text first, the same as simple HTML; every value people typed is escaped in the HTML.

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const LABEL: Record<string, string> = { investigating: 'Investigating', identified: 'Identified', monitoring: 'Monitoring', resolved: 'Resolved' }

type Mail = { subject: string; text: string; html: string }

function page(paragraphs: string[], footer: string) {
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px">${p}</p>`).join('')
  return `<div style="font:15px/1.55 -apple-system,'Segoe UI',sans-serif;color:#17181c;max-width:560px">${body}<p style="margin:24px 0 0;font-size:12.5px;color:#6b6e78">${footer}</p></div>`
}

export function confirmation(title: string, confirm: string): Mail {
  return {
    subject: `Confirm your subscription to ${title}`,
    text: `Someone, probably you, asked to be told about incidents and maintenance on ${title}.\n\nConfirm: ${confirm}\n\nIf it was not you, ignore this email: nothing is sent until the link is opened.`,
    html: page(
      [`Someone, probably you, asked to be told about incidents and maintenance on <strong>${esc(title)}</strong>.`, `<a href="${esc(confirm)}" style="color:#5b4bdb;font-weight:600">Confirm the subscription</a>`],
      'If it was not you, ignore this email: nothing is sent until the link is opened.',
    ),
  }
}

export type Post = { kind: 'incident' | 'maintenance'; title: string; status?: string; message: string; starts_at?: string; ends_at?: string; components: string[] }

/** One update on the page: a new incident, its next status, or a planned window. */
export function update(pageTitle: string, post: Post, links: { page: string; unsubscribe: string }): Mail {
  const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
  const state = post.kind === 'maintenance' ? 'Planned maintenance' : (LABEL[post.status ?? ''] ?? 'Update')
  const window = post.kind === 'maintenance' && post.starts_at && post.ends_at ? `${when(post.starts_at)} to ${when(post.ends_at)}` : ''
  const affects = post.components.length ? `Affects ${post.components.join(', ')}` : ''
  return {
    subject: `[${pageTitle}] ${state}: ${post.title}`,
    text: [`${state}: ${post.title}`, window, affects, '', post.message, '', `Status page: ${links.page}`, `Unsubscribe: ${links.unsubscribe}`].filter((l, i, all) => l || all[i - 1]).join('\n'),
    html: page(
      [
        `<strong>${esc(state)}: ${esc(post.title)}</strong>${window ? `<br><span style="color:#6b6e78">${esc(window)}</span>` : ''}${affects ? `<br><span style="color:#6b6e78">${esc(affects)}</span>` : ''}`,
        esc(post.message).replace(/\n/g, '<br>'),
        `<a href="${esc(links.page)}" style="color:#5b4bdb">See the status page</a>`,
      ],
      `You subscribed to ${esc(pageTitle)}. <a href="${esc(links.unsubscribe)}" style="color:#6b6e78">Unsubscribe</a>`,
    ),
  }
}

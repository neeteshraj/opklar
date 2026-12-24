// The emails a status page sends its subscribers: the confirmation, and each incident or maintenance post.
// Plain text first, the same as simple HTML; every value people typed is escaped in the HTML.

import { between, esc, letter, QUIET } from '../../lib/letter.ts'

const LABEL: Record<string, string> = { investigating: 'Investigating', identified: 'Identified', monitoring: 'Monitoring', resolved: 'Resolved' }

type Mail = { subject: string; text: string; html: string }

export function confirmation(title: string, confirm: string): Mail {
  return {
    subject: `Confirm your subscription to ${title}`,
    text: `Someone, probably you, asked to be told about incidents and maintenance on ${title}.\n\nConfirm: ${confirm}\n\nIf it was not you, ignore this email: nothing is sent until the link is opened.`,
    html: letter({
      title: 'Confirm your subscription',
      body: [`Someone, probably you, asked to be told about incidents and maintenance on <b>${esc(title)}</b>.`],
      button: { label: 'Confirm the subscription', to: confirm },
      foot: 'If it was not you, ignore this email: nothing is sent until the link is opened.',
    }),
  }
}

export type Post = { kind: 'incident' | 'maintenance'; title: string; impact?: 'minor' | 'major'; status?: string; message: string; starts_at?: string; ends_at?: string; components: string[] }

/** One update on the page: a new incident, its next status, or a planned window. */
export function update(pageTitle: string, post: Post, links: { page: string; unsubscribe: string }): Mail {
  const state = post.kind === 'maintenance' ? 'Planned maintenance' : (LABEL[post.status ?? ''] ?? 'Update')
  const window = post.kind === 'maintenance' && post.starts_at && post.ends_at ? between(post.starts_at, post.ends_at) : ''
  const affects = post.components.length ? `Affects ${post.components.join(', ')}` : ''
  return {
    subject: `[${pageTitle}] ${state}: ${post.title}`,
    text: [`${state}: ${post.title}`, window, affects, '', post.message, '', `Status page: ${links.page}`, `Unsubscribe: ${links.unsubscribe}`].filter((l, i, all) => l || all[i - 1]).join('\n'),
    html: letter({
      title: post.title,
      light: post.kind === 'maintenance' ? undefined : post.status === 'resolved' ? 'green' : post.impact === 'major' ? 'red' : 'amber',
      body: [`<span style="${QUIET}">${[state, window, affects].filter(Boolean).map(esc).join('<br>')}</span>`, esc(post.message).replace(/\n/g, '<br>')],
      button: { label: 'See the status page', to: links.page },
      foot: `You subscribed to ${esc(pageTitle)}. <a href="${esc(links.unsubscribe)}" style="${QUIET}">Unsubscribe</a>`,
    }),
  }
}

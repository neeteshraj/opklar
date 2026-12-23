'use client'

import { useState } from 'react'

import { Icon } from './mac'

/** Copies a snippet, and says so. */
export function Copy({ text }: { text: string }) {
  const [said, setSaid] = useState('Copy')
  const copy = async () => {
    setSaid(await navigator.clipboard.writeText(text).then(() => 'Copied', () => 'Select and copy'))
    setTimeout(() => setSaid('Copy'), 1600)
  }
  return (
    <button type="button" className="copy" onClick={copy}>
      <Icon name={said === 'Copied' ? 'check' : 'copy'} /><span aria-live="polite">{said}</span>
    </button>
  )
}

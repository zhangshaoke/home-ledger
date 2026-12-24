import { useEffect, useRef, useState } from 'react'
import type { ChatEvent, ChatFailure, ChatMessage } from '@ledger/shared'
import { ApiError, ask } from './api'

export interface Turn {
  question: string
  answer: string
  looked: { label: string; href: string }[]
  unverified: string[]
  cut: boolean
  /** a known failure, or the message of the server */
  state: 'running' | 'done' | 'stopped' | 'offline' | ChatFailure | (string & {})
}

const key = 'ledger:chat'
/** The same limits as on the server. */
const limits = { messages: 20, characters: 24_000 }
export const maxQuestion = 1000

/** What goes along with a question: the newest answered turns that fit. */
export function outgoing(turns: Turn[], question: string): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: 'user', content: question }]
  let size = question.length
  for (const turn of turns.filter(turn => turn.answer.trim()).reverse()) {
    size += turn.question.length + turn.answer.length
    if (size > limits.characters || messages.length + 2 > limits.messages) break
    messages.unshift({ role: 'user', content: turn.question }, { role: 'assistant', content: turn.answer })
  }
  return messages
}

export function advance(turn: Turn, event: ChatEvent): Turn {
  switch (event.type) {
    case 'text': return { ...turn, answer: turn.answer + event.text }
    case 'restart': return { ...turn, answer: '' }
    case 'call': {
      const { label, href } = event
      return href && !turn.looked.some(item => item.label === label && item.href === href) ? { ...turn, looked: [...turn.looked, { label, href }] } : turn
    }
    case 'done': return { ...turn, state: 'done', unverified: event.unverified, cut: event.cut }
    case 'error': return { ...turn, state: event.code }
  }
}

function stored(): Turn[] {
  try {
    const turns = JSON.parse(sessionStorage.getItem(key) ?? '[]') as Turn[]
    // A reload ended the answer that was still running.
    return turns.map(turn => turn.state === 'running' ? { ...turn, state: 'stopped' } : turn)
  } catch { return [] }
}

/** The conversation stays in this browser tab. */
export function useConversation() {
  const [turns, setTurns] = useState(stored)
  const running = useRef<AbortController>()
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(turns)) } catch { /* Without storage the conversation lasts until a reload. */ }
  }, [turns])
  // Closing the panel ends the request too. The stored turn then counts as stopped.
  useEffect(() => () => running.current?.abort(), [])

  async function start(before: Turn[], question: string) {
    const controller = new AbortController()
    running.current = controller
    let turn: Turn = { question, answer: '', looked: [], unverified: [], cut: false, state: 'running' }
    const show = (next: Turn) => {
      turn = next
      if (running.current === controller) setTurns([...before, next])
    }
    show(turn)
    try {
      await ask(outgoing(before, question), controller.signal, event => show(advance(turn, event)))
      if (turn.state === 'running') show({ ...turn, state: 'broken' })
    } catch (error) {
      if (!controller.signal.aborted) show({ ...turn, state: error instanceof ApiError ? error.message : turn.answer ? 'broken' : 'offline' })
    }
  }
  return {
    turns, running: turns.at(-1)?.state === 'running',
    send: (question: string) => void start(turns, question),
    retry: () => void start(turns.slice(0, -1), turns.at(-1)!.question),
    stop: () => {
      running.current?.abort()
      setTurns(turns.map(turn => turn.state === 'running' ? { ...turn, state: 'stopped' } : turn))
    },
    clear: () => {
      running.current?.abort()
      running.current = undefined
      setTurns([])
    },
  }
}

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Answer } from './answer'
import { api, message } from './api'
import { Button } from './components'
import { maxQuestion, useConversation, type Turn } from './conversation'
import { ReadState } from './display'
import { Link } from './router'
import styles from './styles/ui.module.css'

export const chatNotice = '提问时，会把问题和查到的金额、商户、账户名发给 DeepSeek'
const examples = ['我的钱现在都放在哪', '上个月花最多的是什么', '和上个月比，哪里花多了', '证券亏了多少']
const settingsLink = '/settings/ai'

const problems: Record<string, ReactNode> = {
  stopped: '已停止。',
  offline: '连不上账本，请检查网络后重试。',
  off: <>「问账本」已关闭，可在<Link href={settingsLink}>设置</Link>里开启。</>,
  no_key: <>还没有设置 DeepSeek API key。<Link href={settingsLink}>去设置</Link></>,
  wrong_key: <>DeepSeek 不接受现在的 key。<Link href={settingsLink}>更换 key</Link></>,
  no_balance: 'DeepSeek 账户余额不足，充值后再试。',
  busy: '另一个回答还没结束，等它结束或停止后再问。',
  too_many_requests: '请求太多，请过一会儿再试。',
  timeout: '等了太久还没有答完，请重试。',
  down: '连不上 DeepSeek，请稍后重试。',
  broken: '回答中断了，请重试。',
  refused: 'DeepSeek 没有回答这个问题，请换个问法。',
  too_many_rounds: '这个问题要查的内容太多，请问得具体一些。',
}

export function TurnView({ turn, retry }: { turn: Turn; retry?: () => void }) {
  const { question, answer, looked, unverified, cut, state } = turn
  const failed = state !== 'running' && state !== 'done'
  return <article className={styles.turn}>
    <p className={styles.question}>{question}</p>
    {answer && <Answer text={answer} />}
    {state === 'running' && !answer && <p role="status" className={styles.muted}>正在查账本…</p>}
    {unverified.length > 0 && <p className={styles.error}>这些数字不是从账本查到的，请自己核对：{unverified.join('、')}</p>}
    {cut && <p className={styles.muted}>回答太长，后面的部分没有显示。</p>}
    {looked.length > 0 && <small>查了：{looked.map(({ label, href }, i) => <span key={label + href}>{i > 0 && '、'}<Link href={href}>{label}</Link></span>)}</small>}
    {failed && <p role={state === 'stopped' ? 'status' : 'alert'} className={state === 'stopped' ? styles.muted : styles.error}>{problems[state] ?? state}{answer && '上面的回答没有写完，金额也没有核对。'}</p>}
    {failed && retry && <Button type="button" secondary onClick={retry}>重试</Button>}
  </article>
}

export function Consent() {
  const cache = useQueryClient()
  const agree = useMutation({ mutationFn: () => api.saveSettings({ chatEnabled: true }), onSuccess: settings => { cache.setQueryData(['settings'], settings) } })
  return <div className={styles.turn}>
    <p>{chatNotice}。</p>
    <Button type="button" disabled={agree.isPending} onClick={() => agree.mutate()}>知道了，开始</Button>
    {agree.error && <p role="alert" className={styles.error}>{message(agree.error)}</p>}
  </div>
}

export function ChatPanel({ close }: { close: () => void }) {
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings })
  const { turns, running, send, retry, stop, clear } = useConversation()
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const panel = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const ready = Boolean(settings.data?.aiConfigured && settings.data.chatEnabled)

  useEffect(() => {
    const previous = document.activeElement
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus() }
  }, [])
  useEffect(() => { if (ready) input.current?.focus() }, [ready])
  // The buttons for sending, stopping and trying again disappear with a click. The keyboard stays in the panel.
  useEffect(() => { if (document.activeElement === document.body) panel.current?.focus() }, [running, turns.length])
  useEffect(() => { if (follow.current) list.current?.scrollTo(0, list.current.scrollHeight) }, [turns, ready])

  // The key or the switch changed elsewhere, so the panel has to ask again.
  const cache = useQueryClient()
  const last = turns.at(-1)?.state
  useEffect(() => { if (last === 'off' || last === 'no_key') void cache.invalidateQueries({ queryKey: ['settings'] }) }, [cache, last])

  const submit = (question: string) => {
    if (!question.trim() || running) return
    follow.current = true
    send(question.trim())
    setDraft('')
  }
  return <aside ref={panel} tabIndex={-1} className={styles.chat} aria-label="问账本" onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) close() }}>
    <div className={styles.chatHead}><h2>问账本</h2><div className={styles.actions}>
      {turns.length > 0 && <Button type="button" secondary onClick={clear}>新对话</Button>}
      <Button type="button" secondary onClick={close}>关闭</Button></div></div>
    <div ref={list} className={styles.chatList} onScroll={event => {
      const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
      follow.current = scrollHeight - scrollTop - clientHeight < 40
    }} onClick={event => {
      // On a phone the panel covers the page that a link opens.
      if ((event.target as HTMLElement).closest('a') && matchMedia('(width < 960px)').matches) close()
    }}>
      <ReadState query={settings}>{!settings.data?.aiConfigured ? <p>{problems.no_key}</p> : !ready ? <Consent /> : <>
        {!turns.length && <div className={styles.turn}><p className={styles.muted}>可以这样问</p>
          {examples.map(example => <button key={example} type="button" className={styles.textButton} onClick={() => submit(example)}>{example}</button>)}</div>}
        {turns.map((turn, i) => <TurnView key={i} turn={turn} retry={i === turns.length - 1 ? retry : undefined} />)}
      </>}</ReadState>
    </div>
    {ready && <form className={styles.chatForm} onSubmit={event => { event.preventDefault(); submit(draft) }}>
      <textarea ref={input} className={styles.input} aria-label="问题" placeholder="问问你的账本" rows={2} maxLength={maxQuestion} value={draft} onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          // Enter also confirms a word in a Chinese input method. Safari reports that only through the key code.
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          submit(draft)
        }} />
      {running ? <Button type="button" secondary onClick={stop}>停止</Button> : <Button type="submit" disabled={!draft.trim()}>发送</Button>}
    </form>}
    <small className={styles.chatFoot}>仅供参考，不构成投资建议</small>
  </aside>
}

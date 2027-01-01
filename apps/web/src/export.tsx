import { api } from './api'
import { SaveForm } from './forms'
import styles from './styles/ui.module.css'

/** Hands the file to the browser, which asks where to or puts it with the other downloads. */
export async function download() {
  const { name, content } = await api.exportBooks()
  const url = URL.createObjectURL(content)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  // The browser may still read it after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function ExportSettings() {
  return <SaveForm secondary label="下载文件" save={download}>
    <p className={styles.note}>把全部账目存成一个文件，以后不用这个账本，也能用 Beancount、Fava 这类记账软件打开。里面的名字、金额和说明都没有加密，拿到文件的人都能看到，请放在安全的地方。</p>
    <p className={styles.muted}>它不能代替备份，也不能再导回账本。</p>
  </SaveForm>
}

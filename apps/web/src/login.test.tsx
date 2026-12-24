import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Entrance, newPassword } from './pages/login'

const render = (needed: boolean) => {
  const client = new QueryClient()
  client.setQueryData(['setup'], { needed })
  return renderToStaticMarkup(<QueryClientProvider client={client}><Entrance complete={async () => {}} /></QueryClientProvider>)
}
const form = (password: string, repeated: string) => {
  const data = new FormData()
  data.set('password', password)
  data.set('repeated', repeated)
  return data
}

it('asks for a new password only until there is one', () => {
  expect(render(true)).toMatch(/设置登录密码.*name="password".*name="repeated".*所在省份（可以不选）/s)
  expect(render(false)).not.toMatch(/设置登录密码|name="repeated"/)
})

it('takes two equal passwords of eight characters and keeps their spaces', () => {
  expect(newPassword(form(' long pass ', ' long pass '))).toBe(' long pass ')
  expect(() => newPassword(form('sieben7', 'sieben7'))).toThrow('至少需要 8 个字符')
  expect(() => newPassword(form('long password', 'long passwort'))).toThrow('不一样')
})

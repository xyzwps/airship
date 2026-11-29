import { useEffect, useState, type JSX } from 'react'
import type { AppApi } from '@airship/contract'
import './app.css'

type Item = { id: number; text: string; done: boolean }

/** Collapse an invoke failure into the plain-language sentence: the error the backend replies with is meant for the user as-is */
function reasonOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * The frontend half: renders state and issues calls only — never touches disk.
 *
 * Every `api.backend.invoke(method, payload)` is one request/reply round trip:
 * the awaited value is the backend handler's return; a backend failure rejects with that same plain-language sentence.
 */
export default function App({ api }: { api: AppApi }): JSX.Element {
  const [items, setItems] = useState<Item[]>([])
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function refresh() {
    try {
      setItems(await api.backend.invoke<Item[]>('list'))
      setError(null)
    } catch (e) {
      setError(reasonOf(e))
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  async function add() {
    const t = text.trim()
    if (t === '') return
    try {
      await api.backend.invoke('add', { text: t })
      setText('')
      await refresh()
    } catch (e) {
      setError(reasonOf(e))
    }
  }

  async function toggle(id: number) {
    try {
      const item = await api.backend.invoke<Item>('toggle', { id })
      setItems((old) => old.map((t) => (t.id === item.id ? item : t)))
      setError(null)
    } catch (e) {
      setError(reasonOf(e))
    }
  }

  async function remove(id: number) {
    try {
      await api.backend.invoke('remove', { id })
      setItems((old) => old.filter((t) => t.id !== id))
      setError(null)
    } catch (e) {
      setError(reasonOf(e))
    }
  }

  return (
    <div className="app">
      <h2>__APP_NAME__</h2>
      <form
        className="add"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <input
          value={text}
          placeholder="What needs doing?"
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit">Add</button>
      </form>
      {error && <p className="error">{error}</p>}
      <ul className="list">
        {items.map((item) => (
          <li key={item.id} className={item.done ? 'done' : ''}>
            <label>
              <input type="checkbox" checked={item.done} onChange={() => void toggle(item.id)} />
              <span>{item.text}</span>
            </label>
            <button type="button" className="del" onClick={() => void remove(item.id)}>
              Delete
            </button>
          </li>
        ))}
        {items.length === 0 && <li className="empty">No todos yet — add one.</li>}
      </ul>
    </div>
  )
}

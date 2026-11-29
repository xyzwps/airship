import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * LG-001 ~ LG-005: the log's line shape and "a failed write must not take the app down".
 *
 * It really writes to disk: the whole judgment for logging is what that line
 * looks like in the file.
 */

const ROOT = join(__dirname, '.tmp', 'logs-home')
const AIRSHIP = join(ROOT, '.airship')

vi.mock('electron', async () => {
  const { join: p } = await import('node:path')
  return { app: { getPath: () => p(__dirname, '.tmp', 'logs-home') } }
})

const { log } = await import('../main/services/logging')
const { logDir } = await import('../main/services/paths')

function todayFile(): string {
  const d = new Date()
  const name = `airship-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.log`
  return join(logDir(), name)
}

function lastLine(): string {
  const text = readFileSync(todayFile(), 'utf8')
  return text.trimEnd().split(/\r?\n/).pop() ?? ''
}

describe('one file per day, fixed line shape', () => {
  beforeEach(() => {
    rmSync(ROOT, { recursive: true, force: true })
    mkdirSync(ROOT, { recursive: true })
    // paths() caches the directories; just rebuild them
    mkdirSync(AIRSHIP, { recursive: true })
    mkdirSync(join(AIRSHIP, 'logs'), { recursive: true })
  })

  it('LG-001 logs land in a per-day file, created when missing', () => {
    rmSync(join(AIRSHIP, 'logs'), { recursive: true, force: true })
    log.info('shell', '按天落盘')
    expect(existsSync(todayFile())).toBe(true)
    expect(todayFile()).toMatch(/logs[\\/]airship-\d{4}-\d{2}-\d{2}\.log$/)
  })

  it('LG-002 one line is "time level [source] message detail"', () => {
    log.info('airship-ffmpeg', '启动子进程', { jobId: 'j1', code: 0 })
    const line = lastLine()
    expect(line).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z INFO\s+\[airship-ffmpeg\] 启动子进程 /)
    expect(line).toContain('"jobId":"j1"')
  })

  it('LG-003 newlines in the detail fold into ⏎, overlong is truncated, unserializable still lands', () => {
    log.warn('airship-reader', '多行详情', '第一行\n第二行')
    const line = lastLine()
    expect(line).toContain('第一行 ⏎ 第二行')
    expect(line.split(/\r?\n/).length).toBe(1)

    log.info('airship-reader', '超长详情', '字'.repeat(5000))
    expect(lastLine().length).toBeLessThan(5200)

    const cyclic: Record<string, unknown> = {}
    cyclic['self'] = cyclic
    expect(() => log.info('airship-reader', '没法序列化', cyclic)).not.toThrow()
    expect(lastLine()).toContain('[unserializable detail]')
  })

  it('LG-004 the level decides the console outlet', () => {
    const spy = { log: vi.spyOn(console, 'log').mockImplementation(() => undefined), warn: vi.spyOn(console, 'warn').mockImplementation(() => undefined), error: vi.spyOn(console, 'error').mockImplementation(() => undefined) }
    log.info('shell', '一条 info')
    log.warn('shell', '一条 warn')
    log.error('shell', '一条 error')
    expect(spy.log).toHaveBeenCalled()
    expect(spy.warn).toHaveBeenCalled()
    expect(spy.error).toHaveBeenCalled()
    expect(readFileSync(todayFile(), 'utf8')).toContain('一条 error')
    spy.log.mockRestore()
    spy.warn.mockRestore()
    spy.error.mockRestore()
  })

  it('LG-005 a log that cannot be written must not take the app down', () => {
    const dir = logDir()
    rmSync(dir, { recursive: true, force: true })
    writeFileSync(dir, '这是个占位的文件，不是目录', 'utf8')
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    expect(() => log.info('shell', '写不进去的一条')).not.toThrow()
    // The disk write fails, but the console copy still has to be there
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })
})

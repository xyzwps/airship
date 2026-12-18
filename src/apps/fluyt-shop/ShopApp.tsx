import type { AppApi } from '@fluyt/app-kit'
import { IconButton, useDict } from '@fluyt/app-kit'
import { AppShell } from '@fluyt/app-kit/shell'
import {
  compareVersions,
  platformIdOf,
  runtimeAssetFor,
  type PlatformId,
  type TapAppEntry,
  type TapRuntimeEntry
} from '@fluyt/contract'
import { Button, Input, SettingsGroup, Spinner, Tabs, TabsList, TabsTrigger } from '@fluyt/components'
import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { STR } from './lang'
import './fluyt-shop.css'

/**
 * Shop: browse the tap (a git repository), install/upgrade/uninstall/launch apps through the
 * tap's release assets, and upgrade Fluyt Runtime.
 */

const DEFAULT_TAP_SOURCE = 'git@github.com:xyzwps/fluyt-tap.git'

type Page = 'store' | 'installed'

interface InstalledApp {
  id: string
  name: string
  version: string
}

interface Inventory {
  apps: InstalledApp[]
  runtimeVersion: string | null
}

interface TapData {
  apps: TapAppEntry[]
  runtime: TapRuntimeEntry | null
  icons: Record<string, string>
  warnings: string[]
}

interface InstallResult {
  id: string
  name: string
  version: string
  restarting: boolean
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export default function ShopApp({ api }: { api: AppApi }): JSX.Element {
  const { t } = useDict(STR)

  const [page, setPage] = useState<Page>('store')
  const [query, setQuery] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)

  const [source, setSource] = useState(DEFAULT_TAP_SOURCE)
  const [sourceDraft, setSourceDraft] = useState(DEFAULT_TAP_SOURCE)
  const [sourceError, setSourceError] = useState<string | null>(null)
  const [savingSource, setSavingSource] = useState(false)

  const [tap, setTap] = useState<TapData | null>(null)
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [platform, setPlatform] = useState<PlatformId | 'unknown'>('windows')

  const requestRef = useRef(0)
  const noticeTimerRef = useRef<number | null>(null)

  function showNotice(text: string): void {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    setNotice(text)
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null
      setNotice(null)
    }, 4500)
  }

  async function refresh(target: string): Promise<void> {
    const seq = ++requestRef.current
    setLoading(true)
    setError(null)
    try {
      const [tapData, inv] = await Promise.all([
        api.backend.invoke<TapData>('tap:load', { source: target }),
        api.backend.invoke<Inventory>('inventory:list')
      ])
      if (seq !== requestRef.current) return
      setTap(tapData)
      setInventory(inv)
    } catch (e) {
      if (seq !== requestRef.current) return
      setError(errorMessage(e))
    } finally {
      if (seq === requestRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    let alive = true
    void api.paths()
      .then((paths) => {
        if (alive) setPlatform(platformIdOf(paths.platform))
      })
      .catch(() => undefined)
    void api.settings
      .get<string>('tapSource', DEFAULT_TAP_SOURCE)
      .then((stored) => {
        if (!alive) return
        const value = typeof stored === 'string' && stored.trim() !== '' ? stored.trim() : DEFAULT_TAP_SOURCE
        setSource(value)
        setSourceDraft(value)
        void refresh(value)
      })
      .catch(() => {
        if (alive) void refresh(DEFAULT_TAP_SOURCE)
      })
    return () => {
      alive = false
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    }
  }, [api])

  async function saveSource(): Promise<void> {
    const next = sourceDraft.trim()
    if (next === '') {
      setSourceError(t('source.empty'))
      return
    }
    setSavingSource(true)
    setSourceError(null)
    try {
      await api.settings.set('tapSource', next)
      setSource(next)
      setSourceDraft(next)
      await refresh(next)
    } catch (e) {
      setSourceError(errorMessage(e))
    } finally {
      setSavingSource(false)
    }
  }

  async function installFromTap(entry: TapAppEntry, upgrading: boolean): Promise<void> {
    if (busy !== null) return
    setBusy(`${upgrading ? 'upgrade' : 'install'}:${entry.id}`)
    setError(null)
    setNotice(null)
    try {
      const result = await api.backend.invoke<InstallResult>('app:install', { source, id: entry.id })
      if (result.restarting) {
        showNotice(t('notice.selfRestarting', { version: result.version }))
        window.setTimeout(() => {
          void api.window.close()
        }, 1000)
        return
      }
      showNotice(
        upgrading
          ? t('notice.upgraded', { name: result.name, version: result.version })
          : t('notice.installed', { name: result.name, version: result.version })
      )
      await refresh(source)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  async function launchInstalled(app: InstalledApp): Promise<void> {
    if (busy !== null) return
    setBusy(`launch:${app.id}`)
    setError(null)
    try {
      await api.backend.invoke('app:launch', { id: app.id })
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  async function uninstallInstalled(app: InstalledApp): Promise<void> {
    if (busy !== null) return
    if (!window.confirm(t('confirm.uninstall', { name: app.name, id: app.id }))) return
    setBusy(`uninstall:${app.id}`)
    setError(null)
    setNotice(null)
    try {
      await api.backend.invoke('app:uninstall', { id: app.id })
      showNotice(t('notice.uninstalled', { name: app.name }))
      await refresh(source)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  async function upgradeRuntime(target: TapRuntimeEntry): Promise<void> {
    if (busy !== null) return
    if (!window.confirm(t('confirm.runtime', { from: runtimeInstalled ?? '?', to: target.version }))) return
    setBusy('runtime')
    setError(null)
    setNotice(null)
    try {
      const result = await api.backend.invoke<{ version: string }>('runtime:upgrade', { source })
      showNotice(t('notice.runtimeRestarting', { version: result.version }))
      window.setTimeout(() => {
        void api.window.close()
      }, 1200)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const installedMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const app of inventory?.apps ?? []) map.set(app.id, app.version)
    return map
  }, [inventory])

  const tapById = useMemo(() => {
    const map = new Map<string, TapAppEntry>()
    for (const entry of tap?.apps ?? []) map.set(entry.id, entry)
    return map
  }, [tap])

  const shownApps = useMemo(() => {
    const q = query.trim().toLowerCase()
    return [...(tap?.apps ?? [])]
      .filter(
        (a) =>
          q === '' ||
          a.id.toLowerCase().includes(q) ||
          a.name.toLowerCase().includes(q) ||
          (a.description ?? '').toLowerCase().includes(q)
      )
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [tap, query])

  const runtimeInstalled = inventory?.runtimeVersion ?? null
  const tapRuntime =
    tap?.runtime != null && platform !== 'unknown' && runtimeAssetFor(tap.runtime, platform) !== null
      ? tap.runtime
      : null
  const runtimeCmp =
    runtimeInstalled !== null && tapRuntime !== null ? compareVersions(tapRuntime.version, runtimeInstalled) : null
  const runtimeUpgradable = tapRuntime !== null && (runtimeInstalled === null || (runtimeCmp !== null && runtimeCmp > 0))

  return (
    <AppShell
      settingsOpen={settingsOpen}
      onSettingsOpenChange={setSettingsOpen}
      settingsExtra={
        <SettingsGroup>
          <div className="shop-settings__source">
            <div className="shop-settings__source-head">
              <div>
                <div className="shop-settings__title">{t('source.title')}</div>
                <div className="shop-settings__desc">{t('source.description')}</div>
              </div>
              <Button
                type="button"
                data-test="source-save"
                disabled={savingSource || sourceDraft.trim() === source}
                onClick={() => void saveSource()}
              >
                {t('source.save')}
              </Button>
            </div>
            <Input
              data-test="source-input"
              className="shop-settings__input"
              value={sourceDraft}
              spellCheck={false}
              onChange={(e) => setSourceDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveSource()
              }}
            />
            {sourceError !== null && <div className="shop-settings__error">{sourceError}</div>}
          </div>
        </SettingsGroup>
      }
    >
      <div className="shop">
        <div className="shop__bar">
          <Tabs value={page} onValueChange={(next) => setPage(next as Page)}>
            <TabsList>
              <TabsTrigger value="store">{t('nav.store')}</TabsTrigger>
              <TabsTrigger value="installed">{t('nav.installed')}</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="shop__bar-end">
            {page === 'store' && (
              <Input
                className="shop__search"
                data-test="shop-search"
                placeholder={t('search.placeholder')}
                value={query}
                spellCheck={false}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            <IconButton
              icon="refresh"
              label={t('action.refresh')}
              testId="shop-refresh"
              disabled={loading || busy !== null}
              onClick={() => void refresh(source)}
            />
          </div>
        </div>

        <div className="shop__body">
          {notice !== null && (
            <div className="shop__banner shop__banner--ok" data-test="shop-notice">
              {notice}
            </div>
          )}
          {error !== null && (
            <div className="shop__banner shop__banner--error" data-test="shop-error">
              {error}
            </div>
          )}
          {(tap?.warnings ?? []).map((warning, i) => (
            <div key={i} className="shop__banner shop__banner--warn">
              {warning}
            </div>
          ))}

          {loading && tap === null && error === null && (
            <div className="placeholder">
              <Spinner label={t('state.loading')} />
              <span>{t('state.loading')}</span>
            </div>
          )}

          {page === 'store' && tap !== null && (
            <ul className="shop__list">
              {shownApps.length === 0 && (
                <li className="shop__empty">{tap.apps.length === 0 ? t('state.emptyStore') : t('state.emptySearch')}</li>
              )}
              {shownApps.map((entry) => {
                const installedVersion = installedMap.get(entry.id) ?? null
                const cmp = installedVersion !== null ? compareVersions(entry.version, installedVersion) : null
                const upgradable = cmp !== null && cmp > 0
                const mismatch =
                  entry.platforms !== undefined &&
                  entry.platforms.length > 0 &&
                  !entry.platforms.includes(platform as PlatformId)
                const icon = tap.icons[entry.id]
                const installing = busy === `install:${entry.id}`
                const upgrading = busy === `upgrade:${entry.id}`
                return (
                  <li key={entry.id} className="shop__item" data-test={`store-${entry.id}`}>
                    <div className="shop__item-icon">
                      {icon ? <img src={icon} alt="" draggable={false} /> : <span>{(entry.name || entry.id).slice(0, 1).toUpperCase()}</span>}
                    </div>
                    <div className="shop__item-main">
                      <div className="shop__item-head">
                        <span className="shop__item-name">{entry.name}</span>
                        <span className="shop__item-id">{entry.id}</span>
                        {mismatch && <span className="shop__tag shop__tag--dim">{t('badge.otherPlatform')}</span>}
                      </div>
                      {entry.description && <div className="shop__item-desc">{entry.description}</div>}
                    </div>
                    <div className="shop__item-side">
                      <span className="shop__item-version">{entry.version}</span>
                      {installedVersion === null ? (
                        <span className="shop__tag shop__tag--dim">{t('badge.notInstalled')}</span>
                      ) : upgradable ? (
                        <span className="shop__tag shop__tag--accent">
                          {t('badge.upgradable', { from: installedVersion, to: entry.version })}
                        </span>
                      ) : (
                        <span className="shop__tag shop__tag--ok">{t('badge.installed')}</span>
                      )}
                      {!mismatch && installedVersion === null && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          data-test={`install-${entry.id}`}
                          disabled={busy !== null}
                          onClick={() => void installFromTap(entry, false)}
                        >
                          {installing ? t('action.installing') : t('action.install')}
                        </Button>
                      )}
                      {!mismatch && installedVersion !== null && upgradable && (
                        <Button
                          type="button"
                          size="sm"
                          data-test={`upgrade-${entry.id}`}
                          disabled={busy !== null}
                          onClick={() => void installFromTap(entry, true)}
                        >
                          {upgrading ? t('action.upgrading') : t('action.upgrade')}
                        </Button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {page === 'installed' && (
            <>
              <div className="shop__section">
                <div className="shop__section-title">{t('section.runtime')}</div>
                <div className="shop__item" data-test="installed-runtime">
                  <div className="shop__item-main">
                    <div className="shop__item-head">
                      <span className="shop__item-name">{t('runtime.name')}</span>
                    </div>
                    <div className="shop__item-desc">
                      {runtimeInstalled !== null
                        ? t('installed.version', { version: runtimeInstalled })
                        : t('state.noRuntime')}
                    </div>
                  </div>
                  <div className="shop__item-side">
                    {tapRuntime !== null && <span className="shop__item-version">{tapRuntime.version}</span>}
                    {runtimeCmp !== null &&
                      tapRuntime !== null &&
                      (runtimeCmp > 0 ? (
                        <span className="shop__tag shop__tag--accent">
                          {t('badge.runtimeUpgradable', { from: runtimeInstalled ?? '', to: tapRuntime.version })}
                        </span>
                      ) : (
                        <span className="shop__tag shop__tag--ok">{t('badge.runtimeLatest')}</span>
                      ))}
                    {tapRuntime !== null && runtimeUpgradable && (
                      <Button
                        type="button"
                        size="sm"
                        data-test="runtime-upgrade"
                        disabled={busy !== null}
                        onClick={() => void upgradeRuntime(tapRuntime)}
                      >
                        {busy === 'runtime' ? t('action.upgradingRuntime') : t('action.upgradeRuntime')}
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div className="shop__section">
                <div className="shop__section-title">
                  {t('section.apps', { count: inventory?.apps.length ?? 0 })}
                </div>
                {(inventory?.apps.length ?? 0) === 0 ? (
                  <div className="shop__empty">{t('state.emptyInstalled')}</div>
                ) : (
                  <ul className="shop__list">
                    {(inventory?.apps ?? []).map((app) => {
                      const tapEntry = tapById.get(app.id) ?? null
                      const cmp = tapEntry !== null ? compareVersions(tapEntry.version, app.version) : null
                      const upgradable = cmp !== null && cmp > 0
                      return (
                        <li key={app.id} className="shop__item" data-test={`installed-${app.id}`}>
                          <div className="shop__item-main">
                            <div className="shop__item-head">
                              <span className="shop__item-name">{app.name}</span>
                              <span className="shop__item-id">{app.id}</span>
                            </div>
                          </div>
                          <div className="shop__item-side">
                            <span className="shop__item-version">{app.version}</span>
                            <div className="shop__item-actions">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                data-test={`launch-${app.id}`}
                                disabled={busy !== null}
                                onClick={() => void launchInstalled(app)}
                              >
                                {busy === `launch:${app.id}` ? t('action.launching') : t('action.launch')}
                              </Button>
                              {tapEntry !== null && upgradable && (
                                <Button
                                  type="button"
                                  size="sm"
                                  data-test={`installed-upgrade-${app.id}`}
                                  disabled={busy !== null}
                                  onClick={() => void installFromTap(tapEntry, true)}
                                >
                                  {busy === `upgrade:${app.id}` ? t('action.upgrading') : t('action.upgrade')}
                                </Button>
                              )}
                              {app.id !== 'fluyt-shop' && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="shop__danger"
                                  data-test={`uninstall-${app.id}`}
                                  disabled={busy !== null}
                                  onClick={() => void uninstallInstalled(app)}
                                >
                                  {busy === `uninstall:${app.id}` ? t('action.uninstalling') : t('action.uninstall')}
                                </Button>
                              )}
                            </div>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </AppShell>
  )
}

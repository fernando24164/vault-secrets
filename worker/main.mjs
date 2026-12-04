// Vault Secrets worker: vault CRUD, reference resolution, private hand-offs,
// and env injection into agent launches (the agent.launch.before hook).
import { chmod, mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'

const INDEX_KEY = 'vault.index'
const HANDOFFS_KEY = 'vault.handoffs'
const HANDOFF_TTL_MS = 24 * 60 * 60 * 1000
const REF_CACHE_TTL_MS = 5 * 60 * 1000
const HOOK_BUDGET_MS = 1500
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const ENV_REF_RE = /^(\$\{env:[A-Za-z_][A-Za-z0-9_]*\}|\$\{[A-Za-z_][A-Za-z0-9_]*\}|env:[A-Za-z_][A-Za-z0-9_]*)$/

function bad(message) {
  const err = new Error(message)
  err.code = 'invalid_params'
  return err
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('resolution budget exceeded')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/**
 * @param {import('orca/worker').OrcaWorkerApi} orca
 */
export default async function activate(orca) {
  /** @type {Map<string, { value: string, at: number, ref: string }>} */
  const refCache = new Map()
  /** @type {string | null} */
  let handoffDir = null

  // ---------- stores ----------

  async function loadSetting(key, fallback) {
    try {
      const result = await orca.host.call('settings.get')
      const settings = result && result.settings ? result.settings : {}
      const value = settings[key]
      return value === undefined || value === null ? fallback : value
    } catch {
      return fallback
    }
  }

  async function readJson(key, fallback) {
    try {
      const result = await orca.host.call('storage.get', { key })
      if (result && result.value !== null && result.value !== undefined) return result.value
    } catch {
      // fall through to the default
    }
    return fallback
  }

  async function readIndex() {
    const value = await readJson(INDEX_KEY, [])
    return Array.isArray(value) ? value : []
  }

  async function writeIndex(entries) {
    await orca.host.call('storage.set', { key: INDEX_KEY, value: entries })
  }

  async function readHandoffs() {
    const value = await readJson(HANDOFFS_KEY, [])
    return Array.isArray(value) ? value : []
  }

  async function writeHandoffs(list) {
    await orca.host.call('storage.set', { key: HANDOFFS_KEY, value: list })
  }

  async function getStoredValue(key) {
    const result = await orca.host.call('secrets.get', { key: `v:${key}` })
    return result ? result.value : null
  }

  // ---------- reference resolution ----------

  async function resolveReference(ref) {
    const trimmed = String(ref).trim()
    const match = trimmed.match(/^\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/) ||
      trimmed.match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/) ||
      trimmed.match(/^env:([A-Za-z_][A-Za-z0-9_]*)$/)
    if (match) {
      const value = process.env[match[1]]
      if (value === undefined || value === '') throw new Error(`environment variable ${match[1]} is not set`)
      return value
    }
    throw new Error('unsupported reference — use ${env:NAME}')
  }

  async function resolveEntryValue(entry) {
    if (entry.source === 'value') {
      const value = await getStoredValue(entry.key)
      if (value === null || value === undefined) throw new Error(`no stored value for ${entry.key}`)
      return value
    }
    const ref = entry.ref
    if (!ref) throw new Error(`no reference stored for ${entry.key}`)
    const cached = refCache.get(entry.key)
    if (cached && cached.ref === ref && Date.now() - cached.at < REF_CACHE_TTL_MS) return cached.value
    const value = await resolveReference(ref)
    refCache.set(entry.key, { value, at: Date.now(), ref })
    return value
  }

  // ---------- hand-offs (private temp file) ----------

  function handoffDirPath() {
    if (!handoffDir) {
      const base = process.env.ORCA_USER_DATA_PATH || tmpdir()
      handoffDir = join(base, 'vault-secrets-handoffs')
    }
    return handoffDir
  }

  async function purgeExpiredHandoffs() {
    const now = Date.now()
    const list = await readHandoffs()
    const keep = []
    let removed = 0
    for (const handoff of list) {
      const expired = !handoff || typeof handoff.path !== 'string' || !handoff.expiresAt || handoff.expiresAt <= now
      if (expired) {
        removed++
        if (handoff && typeof handoff.path === 'string') {
          try {
            await unlink(handoff.path)
          } catch {
            // already gone
          }
        }
        continue
      }
      try {
        await stat(handoff.path)
        keep.push(handoff)
      } catch {
        // The file is already gone (deleted by hand or by the panel); drop the record.
        removed++
      }
    }
    try {
      const dir = handoffDirPath()
      const names = await readdir(dir)
      for (const name of names) {
        if (!name.endsWith('.txt')) continue
        const path = join(dir, name)
        if (keep.some((handoff) => handoff.path === path)) continue
        try {
          const info = await stat(path)
          if (now - info.mtimeMs > HANDOFF_TTL_MS) {
            await unlink(path)
            removed++
          }
        } catch {
          // raced with another cleanup
        }
      }
    } catch {
      // directory does not exist yet
    }
    if (keep.length !== list.length) await writeHandoffs(keep)
    return removed
  }

  // ---------- status bar ----------

  async function updateStatusBar() {
    try {
      const entries = await readIndex()
      const protection = await orca.host.call('secrets.protection')
      const unavailable = !protection || protection.status === 'unavailable'
      await orca.host.call('statusBar.update', {
        id: 'vault',
        text: unavailable ? 'secrets: no keyring' : `${entries.length} secret${entries.length === 1 ? '' : 's'}`,
        tone: unavailable ? 'warning' : 'neutral',
        tooltip: unavailable
          ? 'Vault Secrets: the OS keystore is unavailable, secrets cannot be stored'
          : 'Vault Secrets vault',
        visible: true,
      })
    } catch (error) {
      orca.log(`status bar update failed: ${error && error.message ? error.message : error}`)
    }
  }

  // ---------- panel handlers ----------

  orca.panels.handle('vault.list', async () => {
    const [entries, handoffs, protection] = await Promise.all([
      readIndex(),
      readHandoffs(),
      orca.host.call('secrets.protection'),
    ])
    const injectByDefault = await loadSetting('injectByDefault', false)
    return {
      entries: entries.slice().sort((a, b) => String(a.key).localeCompare(String(b.key))),
      handoffs,
      protection: protection ? protection.status : 'unknown',
      defaults: { injectByDefault: Boolean(injectByDefault) },
    }
  })

  orca.panels.handle('vault.save', async (input) => {
    const key = input && typeof input.key === 'string' ? input.key.trim() : ''
    if (!KEY_RE.test(key)) throw bad('key must look like an environment variable (letters, digits, underscore)')
    const source = input && input.source === 'reference' ? 'reference' : 'value'
    const inject = Boolean(input && input.inject)
    const scope = input && input.scope === 'workspace' ? 'workspace' : 'global'
    const workspaceId = scope === 'workspace' && input && typeof input.workspaceId === 'string' ? input.workspaceId.trim() : ''
    if (scope === 'workspace' && !workspaceId) throw bad('workspace scope needs a workspace id')
    const note = input && typeof input.note === 'string' ? input.note.slice(0, 500) : ''
    const ref = source === 'reference' && input && input.ref ? String(input.ref).trim() : ''
    const value = source === 'value' && input && input.value !== undefined && input.value !== null ? String(input.value) : ''
    if (source === 'reference') {
      if (!ref) throw bad('a reference is required (for example ${env:NAME})')
      if (!ENV_REF_RE.test(ref)) {
        throw bad('reference must be ${env:NAME}, ${NAME} or env:NAME')
      }
    }
    if (source === 'value' && !value) throw bad('a value is required')

    const originalKey = input && typeof input.originalKey === 'string' ? input.originalKey.trim() : ''
    const entries = await readIndex()
    const existing = entries.find((entry) => entry.key === key)
    if (existing && key !== originalKey) throw bad(`a secret named ${key} already exists`)

    // Persist the new secret material first so a failed write never loses the old one.
    if (source === 'value') await orca.host.call('secrets.set', { key: `v:${key}`, value })

    const now = Date.now()
    let entry = existing
    if (!entry) {
      entry = { key, createdAt: now, updatedAt: now }
      entries.push(entry)
    }
    entry.source = source
    entry.inject = inject
    entry.scope = scope
    if (scope === 'workspace') entry.workspaceId = workspaceId
    else delete entry.workspaceId
    if (note) entry.note = note
    else delete entry.note
    entry.updatedAt = now
    if (source === 'reference') entry.ref = ref
    else delete entry.ref

    // A rename or a source switch leaves stale material behind; drop it last.
    if (originalKey && originalKey !== key) {
      const index = entries.findIndex((entry_) => entry_.key === originalKey)
      if (index >= 0) entries.splice(index, 1)
      try {
        await orca.host.call('secrets.delete', { key: `v:${originalKey}` })
      } catch {
        // nothing stored under the old key
      }
      refCache.delete(originalKey)
    }
    if (source === 'reference') {
      try {
        await orca.host.call('secrets.delete', { key: `v:${key}` })
      } catch {
        // nothing stored under this key
      }
    }
    refCache.delete(key)

    await writeIndex(entries)
    await updateStatusBar()
    orca.panels.post('vault.changed', { key })
    return { ok: true, key }
  })

  orca.panels.handle('vault.remove', async (input) => {
    const key = input && typeof input.key === 'string' ? input.key.trim() : ''
    if (!KEY_RE.test(key)) throw bad('key must look like an environment variable')
    const entries = await readIndex()
    const next = entries.filter((entry) => entry.key !== key)
    if (next.length === entries.length) return { ok: true, key, existed: false }
    await writeIndex(next)
    try {
      await orca.host.call('secrets.delete', { key: `v:${key}` })
    } catch {
      // nothing stored
    }
    refCache.delete(key)

    // A removed secret must not leave live hand-off files behind.
    const handoffs = await readHandoffs()
    const kept = handoffs.filter((handoff) => !(handoff && handoff.key === key))
    if (kept.length !== handoffs.length) {
      for (const handoff of handoffs) {
        if (handoff && handoff.key === key && typeof handoff.path === 'string') {
          try {
            await unlink(handoff.path)
          } catch {
            // already gone
          }
        }
      }
      await writeHandoffs(kept)
    }

    await updateStatusBar()
    orca.panels.post('vault.changed', { key })
    return { ok: true, key, existed: true }
  })

  orca.panels.handle('vault.reveal', async (input) => {
    const key = input && typeof input.key === 'string' ? input.key.trim() : ''
    const entries = await readIndex()
    const entry = entries.find((candidate) => candidate.key === key)
    if (!entry) throw bad(`unknown secret ${key}`)
    const value = await resolveEntryValue(entry)
    return { key, value }
  })

  orca.panels.handle('vault.verify', async (input) => {
    const ref = input && input.ref ? String(input.ref).trim() : ''
    if (!ref) throw bad('a reference is required')
    try {
      const value = await resolveReference(ref)
      return { ok: true, length: value.length }
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : String(error) }
    }
  })

  orca.panels.handle('vault.handoff', async (input) => {
    const key = input && typeof input.key === 'string' ? input.key.trim() : ''
    const entries = await readIndex()
    const entry = entries.find((candidate) => candidate.key === key)
    if (!entry) throw bad(`unknown secret ${key}`)
    const value = await resolveEntryValue(entry)

    await purgeExpiredHandoffs()
    const dir = handoffDirPath()
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const path = join(dir, `${key}-${randomBytes(6).toString('hex')}.txt`)
    await writeFile(path, value, { mode: 0o600 })
    await chmod(path, 0o600)

    const expiresAt = Date.now() + HANDOFF_TTL_MS
    const list = await readHandoffs()
    list.push({ key, path, expiresAt, createdAt: Date.now() })
    await writeHandoffs(list)

    const message = `The ${key} secret was written to a private file. Read it without printing it:\n  cat "${path}"\nIt expires in about 24 hours. Never paste its contents into the conversation.`
    return { key, path, expiresAt, message }
  })

  orca.panels.handle('vault.purgeHandoffs', async () => {
    const removed = await purgeExpiredHandoffs()
    return { removed }
  })

  orca.panels.handle('vault.dropHandoff', async (input) => {
    const path = input && typeof input.path === 'string' ? input.path : ''
    if (!path) throw bad('a hand-off path is required')
    const list = await readHandoffs()
    const record = list.find((handoff) => handoff && handoff.path === path)
    if (!record) throw bad('no active hand-off with that path')
    try {
      await unlink(path)
    } catch {
      // already gone
    }
    await writeHandoffs(list.filter((handoff) => handoff !== record))
    orca.panels.post('vault.changed', {})
    return { ok: true, key: record.key, path }
  })

  // ---------- commands ----------

  orca.commands.register('vaultsecrets.status', async () => {
    const entries = await readIndex()
    const handoffs = await readHandoffs()
    const protection = await orca.host.call('secrets.protection')
    const injected = entries.filter((entry) => entry.inject).length
    const status = protection ? protection.status : 'unknown'
    const line = `${entries.length} secret${entries.length === 1 ? '' : 's'} · ${injected} injected into agent launches · ${handoffs.length} active hand-off${handoffs.length === 1 ? '' : 's'} · protection: ${status}`
    await orca.host.call('notifications.show', { title: 'Vault Secrets', body: line })
    await updateStatusBar()
    return line
  })

  orca.commands.register('vaultsecrets.cleanup', async () => {
    const removed = await purgeExpiredHandoffs()
    await updateStatusBar()
    return removed === 0
      ? 'No expired hand-offs to clean up.'
      : `Removed ${removed} expired hand-off file${removed === 1 ? '' : 's'}.`
  })

  // ---------- agent launch injection ----------

  orca.hooks.on('agent.launch.before', async (event, next) => {
    let entries
    try {
      entries = await readIndex()
    } catch {
      return next(event)
    }
    const injectable = entries.filter(
      (entry) =>
        entry &&
        entry.inject &&
        (entry.scope !== 'workspace' || (event.workspaceId && entry.workspaceId === event.workspaceId))
    )
    if (!injectable.length) return next(event)

    const deadline = Date.now() + HOOK_BUDGET_MS
    const env = { ...event.env }
    let added = 0
    for (const entry of injectable) {
      if (Date.now() >= deadline) break
      if (env[entry.key] !== undefined) continue
      try {
        const remaining = Math.max(50, deadline - Date.now())
        const value = await withTimeout(resolveEntryValue(entry), remaining)
        if (typeof value === 'string' && value !== '') {
          env[entry.key] = value
          added++
        }
      } catch (error) {
        orca.log(`inject ${entry.key} skipped: ${error && error.message ? error.message : error}`)
      }
    }
    if (!added) return next(event)
    orca.log(`injecting ${added} secret${added === 1 ? '' : 's'} into agent launch`)
    return next({ ...event, env })
  })

  // ---------- startup ----------

  purgeExpiredHandoffs().catch(() => {})
  updateStatusBar().catch(() => {})
}

export async function deactivate() {
  // Nothing to flush: the index, secrets and hand-off records live in Orca's stores.
}

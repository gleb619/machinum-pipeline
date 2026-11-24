import { randomBytes } from 'node:crypto'
import type { KeyRecord, Keyring } from './crypto.js'

const KID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

export function checkKid(kid: string): string {
  const id = kid.trim()
  if (!KID_PATTERN.test(id)) {
    throw new Error(
      `Invalid encryption key id "${id}": use 1-64 letters, digits, "." "_" or "-", starting with a letter or digit`,
    )
  }
  return id
}

export function activeKid(keyring: Keyring): string {
  for (const [kid, record] of Object.entries(keyring.keys)) {
    if (record.status === 'active') return kid
  }
  throw new Error(
    'Embedded store has no active encryption key (run `mt vault embed-keyring use <kid>`)',
  )
}

export function nextKid(keyring: Keyring): string {
  for (let i = 1; ; i++) {
    if (!Object.hasOwn(keyring.keys, `k${i}`)) return `k${i}`
  }
}

function newKeyRecord(
  material: Buffer,
  status: 'active' | 'retired',
  note?: string,
): KeyRecord {
  const record: KeyRecord = {
    key: material.toString('base64'),
    createdAt: new Date().toISOString(),
    status,
  }
  if (note !== undefined && note !== '') record.note = note
  return record
}

/** Insert a key into a (cloned) keyring; an activated key demotes the previous active one. */
export function withKey(
  keyring: Keyring,
  kid: string,
  material: Buffer,
  activate: boolean,
  note: string | undefined,
  path: string,
): Keyring {
  if (Object.hasOwn(keyring.keys, kid)) {
    throw new Error(`Encryption key "${kid}" already exists in ${path}`)
  }
  const makeActive = activate || Object.keys(keyring.keys).length === 0
  const keys: Record<string, KeyRecord> = {}
  for (const [id, record] of Object.entries(keyring.keys)) {
    keys[id] = makeActive ? { ...record, status: 'retired' } : record
  }
  keys[kid] = newKeyRecord(material, makeActive ? 'active' : 'retired', note)
  return { keys }
}

export function requireKey(keyring: Keyring, kid: string, path: string): KeyRecord {
  const record = Object.hasOwn(keyring.keys, kid) ? keyring.keys[kid] : undefined
  if (record === undefined) {
    throw new Error(
      `Encryption key "${kid}" not found in ${path} (see \`mt vault embed-keyring list\`)`,
    )
  }
  return record
}

/** A fresh random 256-bit key record for a new active key. */
export function freshKeyMaterial(): Buffer {
  return randomBytes(32)
}

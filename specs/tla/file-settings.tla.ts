// Two loaded files. Each may be edited once while a prior worker reply is pending.
type FileSlot = 'a' | 'b'
let active: FileSlot = 'a'
let changed = { a: false, b: false }
let timer = { a: false, b: false }
let worker = { a: false, b: false }
let stale = { a: true, b: true }
let current = { a: false, b: false }
let download = { a: true, b: true }

// Settings watcher and file tabs.
export function edit() {
  if (changed[active]) return
  changed[active] = true
  download[active] = false
  timer[active] = true
}

export function switchTab() {
  active = active === 'a' ? 'b' : 'a'
}

export function start(id: FileSlot) {
  if (!timer[id]) return
  timer[id] = false
  worker[id] = true
}

export function oldReply(id: FileSlot) {
  if (!stale[id]) return
  stale[id] = false
  if (!changed[id]) download[id] = true
}

export function finish(id: FileSlot) {
  if (!worker[id]) return
  worker[id] = false
  current[id] = true
  download[id] = true
}

export const noStaleDownload = () => !changed[active] || current[active] || !download[active]
export const noLostEdit = () =>
  (!changed.a || timer.a || worker.a || current.a) &&
  (!changed.b || timer.b || worker.b || current.b)

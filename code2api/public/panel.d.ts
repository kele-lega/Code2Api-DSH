/** Public snapshot of the account dialog. Secrets and credential forms stay outside the React tree. */
export interface AccountSnapshot {
  checked: boolean
  title: string
  detail: string
  tip: string
  initial: string
  heading: string
  settings: string
  hub: { url: string, label: string, title: string }
  start: string
  manage: string
  advanced: string
  chooseModel: string
  signIn: string
  quick: {
    manageGroups: string, group: string, model: string, effort: string, auto: string, failed: string, confirm: string,
    change: string, cancel: string, unknown: string, changed: string, alias: string, loading: string
  }
  routes: readonly string[]
}

export interface Selection {
  provider: string
  model: string
}

/** Mount a single isolated account dialog, shared across all windows of the current client. */
export function mountPanel(locale: string, setLocale: (value: 'en' | 'zh') => void): {
  store: {
    getSnapshot(): AccountSnapshot
    subscribe(notify: () => void): () => void
  }
  language(locale: string): void
  refresh(): void
  open(): void
  groups(): void
  advanced(selection?: Selection): void
  dispose(): void
}

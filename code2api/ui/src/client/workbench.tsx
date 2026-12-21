import type { Context } from '@deepseek-ai/cordis'
import { useLayoutEffect } from 'react'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { IconGlobeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { mountPanel, type AccountSnapshot, type Selection } from '../../../public/panel.js'
import { registerBackgroundSettings } from './BackgroundSettings.tsx'
import { QuickModel } from './QuickModel.tsx'
import styles from './workbench.module.css'

export const inject = ['slots','modelDirectories','conversation','locale','remote']

type UseSnapshot<T> = <R>(select: (snapshot: T) => R) => R
interface Controls {
  useAccount: UseSnapshot<AccountSnapshot>
  open(): void
  advanced(selection?: Selection): void
}
type ModelControls = Controls & { useCatalog: UseSnapshot<ModelDirectoryState> }

function Mark({ size }: { size: number }) {
  return <span aria-hidden="true" className={styles.mark} style={{ width: size, height: size }} />
}

function Brand() {
  return <span className={styles.name}>Code2Api</span>
}

function Heading({ useAccount }: Controls) {
  const title = useAccount(state => state.heading)
  return <span className={styles.heading}>{title}</span>
}

function Account({ wide, useAccount, open }: Controls & { wide: boolean }) {
  const state = useAccount(s => s)
  const account = <button type="button" className={styles.account} data-code2api-account="" data-wide={wide}
    title={state.tip} aria-label={state.title + ' · ' + state.detail} onClick={open}>
    <span className={styles.avatar} data-verified={state.checked} aria-hidden="true">{state.initial ||
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round">
        <circle cx="12" cy="8" r="3.6" /><path d="M5 20a7 7 0 0 1 14 0" />
      </svg>}</span>
    {wide && <><span className={styles.lines}>
      <span className={styles.title}>{state.title}</span>
      <span className={styles.detail}>{state.detail}</span>
    </span><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="m8 9 4-4 4 4m-8 6 4 4 4-4" />
    </svg></>}
  </button>
  return <div className={styles.memberActions}>
    {account}
    <a className={styles.hub} data-code2api-hub="" data-wide={wide}
      href={state.hub.url} target="_blank" rel="noopener noreferrer" title={state.hub.title} aria-label={state.hub.label}>
      <IconGlobeOutlineRegular size={16} />
      {wide && <><span>{state.hub.label}</span><span aria-hidden="true">↗</span></>}
    </a>
  </div>
}

// Only the empty catalog hides its neighboring selector. Keep other composers independent.
function markEmptySlot(button: HTMLButtonElement | null) {
  const slot = button?.closest('[data-slot="conversation.input.right"]')
  if (!slot) return
  slot.setAttribute('data-code2api-empty', '')
  return () => slot.removeAttribute('data-code2api-empty')
}

function Start({ useAccount, useCatalog, open, block }: ModelControls & { block(reason: string): () => void }) {
  const state = useAccount(s => s)
  const available = useCatalog(s => {
    const choice = s.current
    if (!s.routable || !choice?.reasoningEffort || !state.routes.includes(choice.provider)) return s.routable
    const model = s.groups.find(g => g.id === choice.provider)?.models.find(m => m.id === choice.model)
    return !!model?.reasoning?.efforts.some(e => e.id === choice.reasoningEffort)
  })
  const empty = useCatalog(s => s.status === 'ready' && !s.failures.length && !s.groups.some(g => g.models.length))
  const action = available === true ? '' : state.start
  const reason = empty && action && !state.routes.length ? state.signIn : state.chooseModel
  // The native composer applies this to keyboard, click, queued input and attachments together.
  useLayoutEffect(() => {
    if (available === false) return block(reason)
    return undefined
  }, [available, block, reason])
  if (!action) return null
  return <button type="button" data-code2api-start="" data-empty={empty}
    ref={empty ? markEmptySlot : undefined} className={styles.start} onClick={open}>{action}</button>
}

function ModelSettings({ dismiss, locked, useAccount, useCatalog, advanced }:
  ModelControls & Pick<PropsRuntime<'conversation.input.model.options'>, 'dismiss' | 'locked'>) {
  const state = useAccount(s => s)
  const current = useCatalog(s => s.current)
  if (!current || !state.routes.includes(current.provider)) return null
  return <button type="button" role="menuitem" className={styles.menu} disabled={locked}
    data-code2api-advanced="" onClick={() => { dismiss(); advanced(current) }}>
    {state.advanced}<span aria-hidden="true">›</span>
  </button>
}

function Settings({ useAccount, open, advanced }: Controls) {
  const state = useAccount(s => s)
  return <div className={styles.section}>
    <h2>{state.settings}</h2>
    <button type="button" className={styles.row} onClick={open}><span>{state.title}</span><span>{state.detail}</span></button>
    <button type="button" className={styles.row} onClick={() => advanced()}>{state.manage}<span aria-hidden="true">›</span></button>
  </div>
}

/** Register the desktop account in the same slot tree as the conversation, including the collapsed sidebar. */
export function apply(ctx: Context) {
  const panel = mountPanel(ctx.locale.getLocale().active, value => ctx.locale.setLocale(value))
  ctx.on('locale/change', snapshot => panel.language(snapshot.active))
  ctx.remote.$on('llm/adapters-updated', () => panel.refresh())
  ctx.effect(() => panel.dispose)
  registerBackgroundSettings(ctx)
  const inject = () => ({ hooks: { account: panel.store }, open: panel.open, advanced: panel.advanced })
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark' }, Mark))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name' }, Brand))
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({ name: 'conversation.hero.brand.mark' }, Mark))
  ctx.slots.inject('conversation.hero.headline', () => ctx.slots.register({
    name: 'conversation.hero.headline', id: 'code2api-heading', inject,
  }, Heading))
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action', id: 'code2api-account', order: 90, inject,
  }, Account))
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'code2api-quick', order: 90,
    inject: sessionId => {
      const directory = ctx.modelDirectories.directoryFor(sessionId)
      return {
        hooks: { account: panel.store, catalog: directory.store },
        manageGroups: panel.groups,
        choose: async (choice: NonNullable<ModelDirectoryState['current']>) => (await directory.select(choice)).ok,
      }
    },
  }, QuickModel))
  ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right', id: 'code2api-start', order: 100,
    inject: sessionId => ({
      ...inject(),
      hooks: { account: panel.store, catalog: ctx.modelDirectories.directoryFor(sessionId).store },
      block(reason: string) {
        const blocks = ctx.conversation.blocks
        const store = blocks.storeFor(sessionId)
        if (store.getSnapshot() === undefined) blocks.set(sessionId, { reason })
        return () => {
          if (store.getSnapshot()?.reason === reason) blocks.set(sessionId, undefined)
        }
      },
    }),
  }, Start))
  ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register({
    name: 'conversation.input.model.options', id: 'code2api-advanced', order: 80,
    inject: sessionId => ({
      ...inject(),
      hooks: { account: panel.store, catalog: ctx.modelDirectories.directoryFor(sessionId).store },
    }),
  }, ModelSettings))
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'code2api', order: -10, label: () => panel.store.getSnapshot().settings, inject,
  }, Settings))
}

import { useMemo, useState } from 'react'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountSnapshot } from '../../../public/panel.js'
import styles from './workbench.module.css'

type Choice = NonNullable<ModelDirectoryState['current']>
type Model = ModelDirectoryState['groups'][number]['models'][number]
type Group = { key: string, name: string, provider: string, prefix: string, models: Model[] }
type Props = PropsRuntime<'conversation.input.dock'> & {
  useAccount: <R>(select: (state: AccountSnapshot) => R) => R
  useCatalog: <R>(select: (state: ModelDirectoryState) => R) => R
  manageGroups: () => void
  choose: (selection: Choice) => Promise<boolean>
}

function grouped(groups: ModelDirectoryState['groups'], routes: readonly string[]) {
  const buckets = new Map<string, Group>()
  for (const group of groups) {
    if (!routes.includes(group.id)) continue
    for (const model of group.models) {
      const slash = model.id.indexOf('/')
      const prefix = slash > 0 ? model.id.slice(0, slash) : ''
      const key = JSON.stringify([group.id, prefix])
      let row = buckets.get(key)
      if (!row) {
        const name = prefix ? group.name + ' · ' + prefix : group.name
        row = { key, name, provider: group.id, prefix, models: [] }
        buckets.set(key, row)
      }
      row.models.push(model)
    }
  }
  return Array.from(buckets.values())
}

function leaf(id: string) {
  return id.slice(id.indexOf('/') + 1)
}

/** Share the Host selection and pending operation with the native menu and /model. */
export function QuickModel({ useAccount, useCatalog, choose, manageGroups, session, input }: Props) {
  const labels = useAccount(s => s.quick)
  const routes = useAccount(s => s.routes)
  const state = useCatalog(s => s)
  const groups = useMemo(() => grouped(state.groups, routes), [state.groups, routes])
  const [proposal, setProposal] = useState<{ from: string, key: string, id: string }>()
  const [failed, setFailed] = useState(false)
  const current = state.current
  const active = groups.find(g => g.provider === current?.provider && g.models.some(m => m.id === current.model))
  const model = active?.models.find(m => m.id === current?.model)
  if (!active || !current || !model || session.removed || (session.subagent && session.subagent.address.mode !== 'continuable')) return null
  const level = current.reasoningEffort ?? model.reasoning?.defaultEffort
  const choices = model.reasoning?.efforts ?? []
  const locked = state.pending !== null || state.status === 'loading' || session.running
    || ['adjudicating', 'submitting', 'sending'].includes(input.phase)
  const from = JSON.stringify([active.key, current.model, level])
  const target = proposal?.from === from ? groups.find(g => g.key === proposal.key) : undefined
  const next = target?.models.find(m => m.id === proposal?.id)
  const compatible = (item: Model) => level === undefined || item.reasoning?.efforts.some(e => e.id === level)
  const submit = async (group: Group, item: Model, effort: string | undefined) => {
    if (locked) return
    setProposal(undefined)
    setFailed(false)
    try {
      const ok = await choose({ provider: group.provider, model: item.id, ...effort ? { reasoningEffort: effort } : {} })
      setFailed(!ok)
    } catch { setFailed(true) }
  }
  const switchTo = (group: Group, item: Model) => {
    setFailed(false)
    if (group.key !== active.key || !compatible(item)) {
      setProposal({ from, key: group.key, id: item.id })
      return
    }
    void submit(group, item, level ?? item.reasoning?.defaultEffort)
  }
  const nextLevel = next && compatible(next) ? level ?? next.reasoning?.defaultEffort : next?.reasoning?.defaultEffort
  const alias = /^(auto|newapi-28-codex)$/.test(active.prefix)
  return <div className={styles.quick} data-code2api-quick="">
    <div className={styles.switches}>
      <label title={active.name}><span>{labels.group}</span>
        <select aria-label={labels.group} data-c2a-group="" disabled={locked || (groups.length < 2 && !labels.manageGroups)} value={active.key}
          onChange={event => {
            if (event.target.value === "manage") return manageGroups()
            const group = groups.find(g => g.key === event.target.value)
            if (!group) return
            const item = group.models.find(m => leaf(m.id) === leaf(current.model)) ?? group.models[0]
            if (item) switchTo(group, item)
          }}>
          {groups.map(g => <option key={g.key} value={g.key}>{g.name}</option>)}
          {labels.manageGroups && <option value="manage">{labels.manageGroups}</option>}
        </select>
      </label>
      <label title={current.model}><span>{labels.model}</span>
        <select aria-label={labels.model} data-c2a-model="" value={current.model} disabled={locked || active.models.length < 2}
          onChange={event => {
            const item = active.models.find(m => m.id === event.target.value)
            if (item) switchTo(active, item)
          }}>
          {active.models.map(m => <option key={m.id} value={m.id}>{leaf(m.id)}</option>)}
        </select>
      </label>
      <label><span>{labels.effort}</span>
        <select aria-label={labels.effort} data-c2a-effort="" value={level ?? ''} disabled={locked || !choices.length}
          onChange={event => { void submit(active, model, event.target.value || undefined) }}>
          {!model.reasoning?.defaultEffort && <option value="">{choices.length ? labels.auto : labels.unknown}</option>}
          {level && !choices.some(e => e.id === level) && <option value={level} disabled>{level}</option>}
          {choices.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      </label>
    </div>
    {alias && <span className={styles.warning}>{labels.alias} · {current.model}</span>}
    {target && next && <div className={styles.confirm} role="group" aria-label={labels.change}>
      <span>{target.key !== active.key && labels.confirm} {!compatible(next) && labels.changed}
        <strong>{target.name} / {next.id} · {nextLevel ?? labels.auto}</strong>
      </span>
      <button type="button" onClick={() => setProposal(undefined)}>{labels.cancel}</button>
      <button type="button" disabled={locked} data-c2a-confirm=""
        onClick={() => { void submit(target, next, nextLevel) }}>{labels.change}</button>
    </div>}
    {state.pending && <span role="status">{labels.loading}</span>}
    {failed && <span role="alert" className={styles.warning}>{labels.failed}</span>}
  </div>
}

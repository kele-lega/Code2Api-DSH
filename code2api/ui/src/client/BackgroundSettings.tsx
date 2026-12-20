import type { Context } from '@deepseek-ai/cordis'
import { useEffect, useRef, useState } from 'react'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { IconLayersOutlineMedium, IconUploadOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { acquireImage, createBackground, displayCopy, type Wallpaper } from './background.ts'
import styles from './background.module.css'

const zh = {
  title: '工作台背景', choose: '选择图片', replace: '更换图片', reset: '恢复默认', save: '保存背景',
  hint: '支持 JPG、PNG、WebP，最大 16 MB。图片仅保存在本机。',
  transparency: '透明度', fit: '显示方式', cover: '铺满裁切', contain: '完整显示',
  position: '对齐位置', center: '居中', top: '顶部', bottom: '底部', left: '左侧', right: '右侧',
  chats: '对话中也显示', legibility: '为方便阅读，对话中的图片透明度至少为 80%。',
  saved: '背景已保存', restored: '已恢复默认水墨背景', processing: '正在处理图片…', saving: '正在保存…',
  failed: '保存失败，请检查本机存储空间后重试。', unreadable: '无法读取已保存的背景，请更换图片或恢复默认。',
  invalid: '无法使用这张图片，请选择 16 MB 以内、4000 万像素以下的 JPG、PNG 或 WebP 静态图片。',
}
const en: typeof zh = {
  title: 'Workspace background', choose: 'Choose image', replace: 'Change image', reset: 'Restore default', save: 'Save background',
  hint: 'JPG, PNG or WebP up to 16 MB. Images stay on this device.',
  transparency: 'Transparency', fit: 'Sizing', cover: 'Fill and crop', contain: 'Fit entire image',
  position: 'Alignment', center: 'Center', top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right',
  chats: 'Show in conversations too', legibility: 'Transparency in conversations is at least 80% for readability.',
  saved: 'Background saved', restored: 'Default landscape restored', processing: 'Processing image…', saving: 'Saving…',
  failed: 'Could not save. Check local storage and try again.', unreadable: 'Could not load the background. Replace it or restore the default.',
  invalid: 'Choose a valid JPG, PNG or WebP still image up to 16 MB and 40 megapixels.',
}
type Owner = ReturnType<typeof createBackground>
type Snapshot = ReturnType<Owner['store']['getSnapshot']>
interface Controls {
  useBackground<T>(select: (snapshot: Snapshot) => T): T
  useLanguage<T>(select: (snapshot: { active: string }) => T): T
  save: Owner['save']
}

function Preview({ value }: { value: Wallpaper | undefined }) {
  const image = value?.image
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!image || !ref.current) return
    const source = acquireImage(image)
    ref.current.src = source.url
    return source.release
  }, [image])
  return <div className={styles.preview} aria-hidden="true" data-default={!value}>
    {value && <img ref={ref} alt="" style={{
      opacity: 1 - value.transparency / 100, objectFit: value.fit, objectPosition: value.position,
    }} />}
  </div>
}

function BackgroundSettings({ useBackground, useLanguage, save }: Controls) {
  const t = useLanguage(language => language.active === 'zh') ? zh : en
  const { value, status } = useBackground(s => s)
  const [draft, setDraft] = useState<Wallpaper>()
  const [processing, setProcessing] = useState(false)
  const [notice, setNotice] = useState<'saved' | 'restored' | 'failed' | 'invalid'>()
  const file = useRef<HTMLInputElement>(null)
  const current = draft ?? value
  const busy = processing || status === 'loading' || status === 'saving'
  const update = (change: Partial<Wallpaper>) => {
    if (current) setDraft({ ...current, ...change })
    setNotice(undefined)
  }
  async function choose(source: File) {
    setProcessing(true)
    setNotice(undefined)
    try {
      const image = await displayCopy(source)
      setDraft({ transparency: 55, fit: 'cover', position: 'center', chats: false, ...current, image })
    } catch { setNotice('invalid') }
    finally { setProcessing(false) }
  }
  async function commit(next?: Wallpaper) {
    setNotice(undefined)
    if (await save(next)) {
      setDraft(undefined)
      setNotice(next ? 'saved' : 'restored')
    } else setNotice('failed')
  }
  let message = notice ? t[notice] : ''
  if (!draft && !notice && status === 'error') message = t.unreadable
  if (processing || status === 'loading') message = t.processing
  if (status === 'saving') message = t.saving
  return <section className={styles.page} data-code2api-background-settings="">
    <h2>{t.title}</h2>
    <Preview value={current} />
    <div className={styles.files}>
      <input hidden ref={file} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
        aria-label={t.choose} onChange={event => {
          const source = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (source) void choose(source)
        }} />
      <button type="button" disabled={busy} onClick={() => file.current?.click()}>
        <IconUploadOutlineRegular size={16} />{current ? t.replace : t.choose}
      </button>
      <span>{t.hint}</span>
    </div>
    <fieldset disabled={busy || !current}>
      <label className={styles.range}>{t.transparency}
        <input type="range" min="0" max="100" step="1" value={current?.transparency ?? 55}
          onChange={event => update({ transparency: event.currentTarget.valueAsNumber })} />
        <output>{current?.transparency ?? 55}%</output>
      </label>
      <div className={styles.grid}>
        <label>{t.fit}
          <select value={current?.fit ?? 'cover'} onChange={event => update({ fit: event.target.value === 'cover' ? 'cover' : 'contain' })}>
            <option value="cover">{t.cover}</option><option value="contain">{t.contain}</option>
          </select>
        </label>
        <label>{t.position}
          <select value={current?.position ?? 'center'} onChange={event => {
            const position = event.target.value
            if (position === 'top' || position === 'bottom' || position === 'center'
              || position === 'left' || position === 'right') update({ position })
          }}>
            <option value="center">{t.center}</option><option value="top">{t.top}</option><option value="bottom">{t.bottom}</option>
            <option value="left">{t.left}</option><option value="right">{t.right}</option>
          </select>
        </label>
      </div>
      <label className={styles.check}>
        <input type="checkbox" checked={current?.chats ?? false} onChange={event => update({ chats: event.target.checked })} />
        {t.chats}
      </label>
      {current?.chats && <p>{t.legibility}</p>}
    </fieldset>
    <div className={styles.actions}>
      <button type="button" disabled={busy || (!current && status !== 'error')} onClick={() => void commit()}>{t.reset}</button>
      <button className={styles.save} type="button" disabled={busy || !draft} onClick={() => void commit(draft)}>{t.save}</button>
    </div>
    <p role="status" data-error={notice === 'invalid' || notice === 'failed' || status === 'error'}>{message}</p>
  </section>
}

/** Register an independent preferences page without subscribing the composer to slider changes.
 * @param ctx - Desktop client plugin scope.
 */
export function registerBackgroundSettings(ctx: Context) {
  const owner = createBackground()
  ctx.effect(() => owner.dispose)
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon', id: 'code2api-background',
  }, IconLayersOutlineMedium))
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'code2api-background', order: -5,
    label: () => ctx.locale.resolveText({ zh: zh.title, en: en.title }),
    inject: () => ({ hooks: { background: owner.store, language: ctx.locale }, save: owner.save }),
  }, BackgroundSettings))
}

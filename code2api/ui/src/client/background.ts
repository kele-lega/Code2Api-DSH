/** A display copy is independent of the original local file and the chat attachment list. */
export interface Wallpaper {
  image: Blob
  transparency: number
  fit: 'cover' | 'contain'
  position: 'center' | 'top' | 'bottom' | 'left' | 'right'
  chats: boolean
}

type State = { value?: Wallpaper; status: 'loading' | 'ready' | 'saving' | 'error' }
const endpoint = '/code2api/background'
const headers = { 'x-code2api': '1' }

const sources = new WeakMap<Blob, { url: string; users: number }>()

/** Share the same image resource between preview, decode check and live background.
 * @param image - The locally converted display copy.
 * @returns An object URL and the release callback for this consumer.
 */
export function acquireImage(image: Blob) {
  const source = sources.get(image) ?? { url: URL.createObjectURL(image), users: 0 }
  if (source.users++ === 0) sources.set(image, source)
  return {
    url: source.url,
    release() {
      if (--source.users === 0) {
        URL.revokeObjectURL(source.url)
        sources.delete(image)
      }
    },
  }
}

/** Only decode user-selected raster images. Flatten the first frame and discard metadata.
 * @param file - Local file from the settings picker.
 * @returns A bounded WebP display copy.
 */
export async function displayCopy(file: File): Promise<Blob> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 16 * 1024 * 1024) {
    throw Error('Unsupported image')
  }
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const signature = String.fromCharCode(...bytes)
  if (!signature.startsWith('\x89PNG\r\n\x1a\n') && !signature.startsWith('\xff\xd8\xff')
    && !(signature.startsWith('RIFF') && signature.endsWith('WEBP'))) throw Error('Unsupported image')
  const source = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(Error('Invalid image'))
      image.src = source
    })
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height || width * height > 40000000) throw Error('Invalid dimensions')
    const scale = Math.min(1, 2560 / Math.max(width, height))
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw Error('No image context')
    const bitmap = await createImageBitmap(file, {
      resizeWidth: canvas.width, resizeHeight: canvas.height, resizeQuality: 'high',
    })
    try {
      context.fillStyle = '#f4f1ea'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(bitmap, 0, 0)
    } finally { bitmap.close() }
    try {
      const result = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 })
      if (result.type !== 'image/webp' || result.size > 4 * 1024 * 1024) throw Error('Display copy too large')
      return result
    } finally {
      // Drop the full-size backing store before returning to the workspace.
      canvas.width = 0
    }
  } finally { URL.revokeObjectURL(source) }
}

/** Own the applied image URL across settings mounts. The settings page keeps edits private until save.
 * @returns The settings store, write action and plugin disposer.
 */
export function createBackground() {
  const listeners = new Set<() => void>()
  const controller = new AbortController()
  const { signal } = controller
  let state: State = { status: 'ready' }
  let applied: ReturnType<typeof acquireImage> | undefined
  function publish(next: State) {
    state = next
    for (const notify of listeners) notify()
  }
  function apply(value?: Wallpaper) {
    const root = document.body
    if (applied && (!value || value.image !== state.value?.image)) {
      applied.release()
      applied = undefined
    }
    if (!value) {
      delete root.dataset.code2apiBackground
      for (const key of ['image', 'veil', 'fit', 'position']) root.style.removeProperty('--wall-' + key)
      publish({ status: 'ready' })
      return
    }
    applied ??= acquireImage(value.image)
    root.style.setProperty('--wall-image', 'url("' + applied.url + '")')
    root.style.setProperty('--wall-veil', value.transparency + '%')
    root.style.setProperty('--wall-fit', value.fit)
    root.style.setProperty('--wall-position', value.position)
    root.dataset.code2apiBackground = value.chats ? 'all' : 'home'
    publish({ value, status: 'ready' })
  }
  async function restore() {
    publish({ status: 'loading' })
    try {
      const response = await fetch(endpoint, { headers, signal, redirect: 'error' })
      if (response.status === 204) { if (!signal.aborted) apply(); return }
      if (!response.ok) throw Error('Read failed')
      const options = JSON.parse(response.headers.get('x-background') ?? '{}')
      const image = await response.blob()
      const check = new Image()
      const source = acquireImage(image)
      try {
        check.src = source.url
        await check.decode()
        if (!signal.aborted) apply({ ...options, image })
      } finally {
        source.release()
      }
    } catch {
      if (!signal.aborted) publish({ status: 'error' })
    }
  }
  if (document.querySelector('meta[name="code2api-background"]')) void restore()
  return {
    store: {
      getSnapshot: () => state,
      subscribe(notify: () => void) {
        listeners.add(notify)
        return () => { listeners.delete(notify) }
      },
    },
    async save(value?: Wallpaper) {
      const previous = state
      if (previous.status === 'loading' || previous.status === 'saving') return false
      publish({ ...previous, status: 'saving' })
      try {
        const init: RequestInit = { method: 'DELETE', headers, signal, redirect: 'error' }
        if (value) {
          const { image, ...options } = value
          init.method = 'POST'
          init.body = image
          init.headers = { ...headers, 'x-background': JSON.stringify(options) }
        }
        const result = await fetch(endpoint, init)
        if (!result.ok || signal.aborted) throw Error('Save failed')
        apply(value)
        return true
      } catch {
        if (!signal.aborted) publish(previous)
        return false
      }
    },
    dispose() {
      controller.abort()
      listeners.clear()
      if (applied) apply()
    },
  }
}

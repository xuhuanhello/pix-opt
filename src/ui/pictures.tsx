import { useEffect, useState } from 'react'
import { rpc, url } from './bridge'

// Pictures never change under a key, so each one is fetched once.
const cache = new Map<string, Promise<string>>()
const LIMIT = 160
let active = 0
const line: (() => void)[] = []
async function fetchOne(key: string) {
  if (active >= 3) await new Promise<void>((ok) => line.push(ok))
  active++
  try {
    return url((await rpc({ op: 'image', key })).data)
  } finally {
    active--
    line.shift()?.()
  }
}
export function picture(key: string) {
  let entry = cache.get(key)
  if (!entry) {
    entry = fetchOne(key)
    entry.catch(() => cache.delete(key))
  }
  cache.delete(key)
  cache.set(key, entry)
  if (cache.size > LIMIT) cache.delete(cache.keys().next().value!)
  return entry
}
export const remember = (key: string, data: string) => void cache.set(key, Promise.resolve(url(data)))
/** Keeps showing the previous picture until the next one has arrived. */
export function usePicture(key?: string) {
  const [shown, show] = useState<{ key: string; src: string }>()
  useEffect(() => {
    if (!key) {
      show(undefined)
      return
    }
    let current = true
    picture(key).then(
      (src) => current && show({ key, src }),
      () => {},
    )
    return () => {
      current = false
    }
  }, [key])
  return key ? shown?.src : undefined
}
/** Sharp for sprites, smooth for a large source that is shown reduced. */
export function Picture({ of, width = 0, alt = '' }: { of?: string; width?: number; alt?: string }) {
  const src = usePicture(of)
  return src ? <img className={width <= 256 ? 'sharp' : ''} src={src} alt={alt} draggable={false} /> : null
}

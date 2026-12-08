import { useState } from 'react'
import { classOf } from '../lib/classes'

// Uses /classes/<id>.svg custom RO class portrait, falling back to emoji icon if unavailable.
export default function ClassArt({ id, className = '', size }) {
  const [failedId, setFailedId] = useState(null)
  const c = classOf(id)
  if (!c) return null
  const failed = failedId === id
  const style = size ? { width: size, height: size } : undefined

  return failed ? (
    <span className={`class-art-fallback ${className}`} aria-hidden="true">{c.icon}</span>
  ) : (
    <img
      className={`class-art ${className}`}
      src={`/classes/${id}.svg`}
      alt={c.name}
      style={style}
      draggable={false}
      onError={() => setFailedId(id)}
    />
  )
}

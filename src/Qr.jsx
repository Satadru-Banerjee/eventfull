import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import jsQR from 'jsqr'
import { sb } from './lib.js'

// Attendee's ticket: a QR of their private check-in code for this event
export function Ticket({ ev, me, onClose }) {
  const [src, setSrc] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    sb.rpc('my_ticket', { e: ev.id }).then(async ({ data, error }) => {
      if (error || !data) return setErr('No active ticket for this event.')
      setSrc(await QRCode.toDataURL('EF1:' + data, { width: 560, margin: 1, errorCorrectionLevel: 'M' }))
    })
  }, [ev.id])
  return (
    <div className="sheet" onClick={onClose}>
      <div className="sheet-card ticket" onClick={e => e.stopPropagation()}>
        <div className="tiny muted">CHECK-IN TICKET</div>
        <h3 style={{ margin: '4px 0 2px' }}>{ev.title}</h3>
        <div className="tiny muted">{me.name}</div>
        {src ? <img src={src} alt="Your check-in QR code" className="qr" /> : <div className="empty">{err || 'Loading…'}</div>}
        <div className="tiny muted">Show this at the door. It's unique to you and works once.</div>
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  )
}

// Organiser's scanner: camera → jsQR → checkin_by_code
export function Scanner({ ev, onClose, onDone }) {
  const video = useRef(null), canvas = useRef(null), busy = useRef(false), last = useRef('')
  const [msg, setMsg] = useState({ t: 'Point the camera at an attendee\'s ticket', k: '' })
  const [count, setCount] = useState(0)
  useEffect(() => {
    let stream, raf, alive = true
    const tick = async () => {
      if (!alive) return
      const v = video.current, c = canvas.current
      if (v && v.readyState === 4 && !busy.current) {
        c.width = v.videoWidth; c.height = v.videoHeight
        const ctx = c.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(v, 0, 0)
        const img = ctx.getImageData(0, 0, c.width, c.height)
        const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data
        if (code && code !== last.current) {
          busy.current = true; last.current = code
          const { data, error } = await sb.rpc('checkin_by_code', { e: ev.id, code })
          if (error) setMsg({ t: error.message, k: 'warn' })
          else if (data.already) setMsg({ t: `${data.name} is already checked in`, k: '' })
          else { setMsg({ t: `✓ ${data.name} checked in`, k: 'ok' }); setCount(n => n + 1); navigator.vibrate?.(80); onDone() }
          setTimeout(() => { busy.current = false; last.current = '' }, 1800)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(s => { stream = s; if (!alive) return s.getTracks().forEach(t => t.stop()); video.current.srcObject = s; video.current.play(); tick() })
      .catch(() => setMsg({ t: 'Camera blocked. Allow camera access in your browser settings, or tick names in the list instead.', k: 'warn' }))
    return () => { alive = false; cancelAnimationFrame(raf); stream?.getTracks().forEach(t => t.stop()) }
  }, [ev.id])
  return (
    <div className="sheet">
      <div className="sheet-card">
        <div className="row" style={{ alignItems: 'center' }}><h3 style={{ margin: 0 }}>Scan tickets</h3><button onClick={onClose}>Done</button></div>
        <div className="cam"><video ref={video} playsInline muted /><i /></div>
        <canvas ref={canvas} hidden />
        <div className={`note ${msg.k}`} style={{ marginTop: 10 }}>{msg.t}</div>
        <div className="tiny muted" style={{ marginTop: 6 }}>{count} checked in this session · {ev.title}</div>
      </div>
    </div>
  )
}

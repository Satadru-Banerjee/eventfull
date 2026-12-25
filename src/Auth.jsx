import { useEffect, useState } from 'react'
import { sb, isIsb } from './lib.js'

const DEMO = ['admin.eventfull@isb.edu', 'kabir.eventfull@isb.edu', 'ananya.eventfull@isb.edu']
const urlError = () => {
  const p = new URLSearchParams(location.hash.slice(1) + '&' + location.search.slice(1))
  const e = p.get('error_description')
  if (e) history.replaceState(null, '', location.pathname)
  return e && /database error|isb/i.test(e) ? 'Only isb.edu accounts can sign in to EventFull.' : e
}

export default function Gate({ title, children }) {
  const [session, setSession] = useState(undefined)
  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: { subscription } } = sb.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => subscription.unsubscribe()
  }, [])
  const th = new URLSearchParams(location.search).get('token_hash')
  if (th && !session) return <ConfirmLink th={th} title={title} />
  if (session && th) history.replaceState(null, '', location.pathname)
  if (session === undefined) return <div className="empty">Loading…</div>
  if (session && !isIsb(session.user.email)) { sb.auth.signOut(); return null }
  return session ? children(session) : <Login title={title} />
}

function ConfirmLink({ th, title }) {
  const [err, setErr] = useState('')
  const go = async () => {
    const { error } = await sb.auth.verifyOtp({ token_hash: th, type: new URLSearchParams(location.search).get('type') || 'email' })
    if (error) setErr('This link has expired. Go back and request a new code.')
    history.replaceState(null, '', location.pathname)
  }
  return (
    <div className="login">
      <div className="brand big">{title}</div>
      <button className="primary" onClick={go}>Confirm sign-in</button>
      {err && <><div className="note warn">{err}</div><a className="link" href={location.pathname}>Back to sign in</a></>}
    </div>
  )
}

function Login({ title }) {
  const [email, setEmail] = useState('')
  const [err, setErr] = useState(urlError)
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const verify = async () => {
    setBusy(true); setErr('')
    const em = email.trim().toLowerCase()
    let error
    if (DEMO.includes(em)) {
      const { data, error: fe } = await sb.functions.invoke('test-login', { body: { email: em, code: code.trim() } })
      error = fe || !data?.token_hash
      if (!error) ({ error } = await sb.auth.verifyOtp({ token_hash: data.token_hash, type: 'email' }))
    } else ({ error } = await sb.auth.verifyOtp({ email: em, token: code.trim(), type: 'email' }))
    setBusy(false)
    if (error) setErr('That code didn\'t work. Check it, or request a new one.')
  }
  const redirectTo = location.origin + location.pathname

  const sendLink = async () => {
    const e = email.trim().toLowerCase()
    if (!isIsb(e)) return setErr('Use your @isb.edu email address.')
    if (DEMO.includes(e)) return setSent(true)
    setBusy(true); setErr('')
    const { error } = await sb.auth.signInWithOtp({ email: e, options: { emailRedirectTo: redirectTo } })
    setBusy(false)
    if (error) setErr(/database error/i.test(error.message) ? 'Only isb.edu accounts can sign in.' : error.message)
    else setSent(true)
  }

  return (
    <div className="login">
      <div className="brand big">{title}</div>
      <p className="muted">Reliable RSVPs for ISB clubs. Sign in with your @isb.edu email. We'll email you a sign-in code.</p>
      {sent ? <>
        <div className="note ok" style={{ marginTop: 0 }}>{DEMO.includes(email.trim().toLowerCase()) ? <>Demo account: enter the shared demo code.</> : <>We sent a code to <b>{email}</b>. Check Junk/Quarantine if it isn't in your inbox.</>}</div>
        <input autoFocus type="text" inputMode="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="one-time-code" placeholder="Enter code" value={code} onChange={e => setCode(e.target.value.trim())} onKeyDown={e => e.key === 'Enter' && verify()} />
        <button className="primary" disabled={busy || code.length < 6} onClick={verify}>{busy ? 'Checking…' : 'Sign in'}</button>
        <button className="link" onClick={() => { setSent(false); setCode('') }}>Use a different email / resend</button>
      </> : <>
        <input type="email" placeholder="you@isb.edu" value={email} onChange={e => setEmail(e.target.value)} onKeyDown={e => e.key === 'Enter' && sendLink()} />
        <button className="primary" disabled={busy} onClick={sendLink}>{busy ? 'Sending…' : 'Email me a sign-in code'}</button>
      </>}
      {err && <div className="note warn">{err}</div>}
      <p className="tiny muted">Only @isb.edu accounts are allowed.</p>
    </div>
  )
}

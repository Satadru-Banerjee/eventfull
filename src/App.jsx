import { useEffect, useMemo, useState, useCallback } from 'react'
import { sb, fmt, ago } from './lib.js'
import { Ticket, Scanner } from './Qr.jsx'

const POINTS = 10
const store = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch {} } }

export default function App({ session }) {
  const uid = session.user.id
  const [me, setMe] = useState(null)
  const [role, setRole] = useState(() => store.get('ef_role') || 'member')
  const [tab, setTab] = useState('events')
  const [d, setD] = useState({ clubs: [], members: [], events: [], rsvps: [], updates: [], notes: [] })
  const [openId, setOpenId] = useState(null)
  const [toast, setToast] = useState('')

  const load = useCallback(async () => {
    const [c, m, e, r, u, n] = await Promise.all([
      sb.from('clubs').select('*').order('name'),
      sb.from('members').select('id,name,onboarded,role'),
      sb.from('events').select('*').order('starts_at'),
      sb.from('rsvps').select('id,event_id,member_id,status,confirmed_at,offered_at,checked_in_at,created_at,updated_at').order('created_at'),
      sb.from('updates').select('*').order('created_at', { ascending: false }),
      sb.from('notifications').select('*').eq('member_id', uid).order('created_at', { ascending: false }).limit(50),
    ])
    setMe((m.data || []).find(x => x.id === uid) || null)
    setD({ clubs: c.data || [], members: m.data || [], events: e.data || [], rsvps: r.data || [], updates: u.data || [], notes: n.data || [] })
  }, [uid])

  useEffect(() => { load() }, [load])
  useEffect(() => { const k = 'ef_login_' + uid; try { if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, '1') } catch {} sb.rpc('log_login') }, [uid])
  useEffect(() => {
    const ch = sb.channel('all').on('postgres_changes', { event: '*', schema: 'public' }, () => load()).subscribe()
    return () => { sb.removeChannel(ch) }
  }, [load])

  const flash = t => { setToast(t); setTimeout(() => setToast(''), 2600) }
  const call = async (fn, args, ok) => { const { data, error } = await sb.rpc(fn, args); if (error) flash(error.message); else { ok && flash(typeof ok === 'function' ? ok(data) : ok); load() } return data }

  if (!me) return <div className="empty">Loading…</div>
  if (!me.onboarded) return <Onboard me={me} done={load} />

  const canOrg = me.role === 'organiser'
  const view = canOrg ? role : 'member'
  const club = id => d.clubs.find(c => c.id === id) || {}
  const name = id => d.members.find(m => m.id === id)?.name || 'Someone'
  const mine = eid => d.rsvps.find(r => r.event_id === eid && r.member_id === me.id)
  const counts = eid => { const rs = d.rsvps.filter(r => r.event_id === eid); return { going: rs.filter(r => r.status === 'going' || r.status === 'offered').length, wait: rs.filter(r => r.status === 'waitlist').length } }
  const unread = d.notes.filter(n => !n.read).length
  const openEv = d.events.find(e => e.id === openId)
  const ctx = { me, role: view, club, name, mine, counts, call, d, flash, load }

  const tabs = [['events', 'Events'], ['passport', 'Passport'], ['inbox', `Inbox${unread ? ` · ${unread}` : ''}`]]
  if (view === 'organiser') tabs.splice(1, 0, ['create', 'New event'])

  return (
    <div className="app">
      <header>
        <div className="brand">EventFull</div>
        <div className="who">
          {canOrg && <div className="seg">
            {['member', 'organiser'].map(r => <button key={r} className={role === r ? 'on' : ''} onClick={() => { setRole(r); store.set('ef_role', r); if (r === 'member' && tab === 'create') setTab('events') }}>{r === 'member' ? 'Member' : 'Organiser'}</button>)}
          </div>}
          <button className="link" onClick={() => sb.auth.signOut()} title={session.user.email}>{me.name} · Sign out</button>
        </div>
      </header>
      <nav>{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setOpenId(null) }}>{l}</button>)}</nav>
      <main>
        {openEv ? <EventDetail ev={openEv} {...ctx} onBack={() => setOpenId(null)} />
          : tab === 'events' ? <Feed {...ctx} onOpen={setOpenId} />
          : tab === 'create' && view === 'organiser' ? <Create {...ctx} onCreated={id => { setTab('events'); setOpenId(id) }} />
          : tab === 'passport' ? <Passport {...ctx} />
          : <Inbox {...ctx} onOpen={id => { setTab('events'); setOpenId(id) }} />}
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}

function Onboard({ me, done }) {
  const [n, setN] = useState(me.name || '')
  const save = async () => { if (!n.trim()) return; await sb.from('members').update({ name: n.trim(), onboarded: true }).eq('id', me.id); done() }
  return (
    <div className="login">
      <div className="brand big">Welcome 👋</div>
      <p className="muted">What should organisers and the leaderboard call you?</p>
      <input autoFocus value={n} onChange={e => setN(e.target.value)} onKeyDown={e => e.key === 'Enter' && save()} />
      <button className="primary" disabled={!n.trim()} onClick={save}>Continue</button>
    </div>
  )
}

function StatusPill({ r }) {
  if (!r || ['cancelled', 'released', 'declined'].includes(r.status)) return null
  const map = { going: r.confirmed_at ? ['Confirmed', 'ok'] : ['Going · confirm', 'warn'], offered: ['Spot offered', 'hot'], waitlist: ['Waitlisted', 'mute'] }
  const [t, c] = map[r.status]; return <span className={`pill ${c}`}>{r.checked_in_at ? 'Checked in ✓' : t}</span>
}

function Feed({ d, club, counts, mine, role, me, onOpen }) {
  const [f, setF] = useState('upcoming')
  const now = Date.now()
  const list = d.events.filter(e => f === 'upcoming' ? new Date(e.starts_at) > now - 3 * 3600e3 : f === 'mine' ? (role === 'organiser' ? e.organiser_id === me.id : mine(e.id) && !['cancelled', 'released', 'declined'].includes(mine(e.id).status)) : new Date(e.starts_at) <= now)
  const shown = f === 'past' ? [...list].reverse() : list
  return (
    <>
      <div className="chips">{[['upcoming', 'Upcoming'], ['mine', role === 'organiser' ? 'My events' : 'My RSVPs'], ['past', 'Past']].map(([k, l]) => <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{l}</button>)}</div>
      {!shown.length && <Empty text={role === 'organiser' ? 'No events here yet. Create one from "New event".' : 'Nothing here yet.'} />}
      {shown.map(e => {
        const c = club(e.club_id), k = counts(e.id), full = k.going >= e.capacity
        return (
          <button key={e.id} className={`card ev ${e.status === 'cancelled' ? 'dim' : ''}`} onClick={() => onOpen(e.id)} style={{ '--c': c.color }}>
            <div className="evtop"><span className="club">{c.emoji} {c.name}</span><StatusPill r={mine(e.id)} /></div>
            <div className="evtitle">{e.title}{e.status === 'cancelled' && <span className="pill bad">Cancelled</span>}</div>
            <div className="muted small">{fmt(e.starts_at)}{e.venue && ` · ${e.venue}`}</div>
            <div className="bar"><i style={{ width: `${Math.min(100, (k.going / e.capacity) * 100)}%` }} /></div>
            <div className="tiny muted">{k.going}/{e.capacity} spots{full ? ' · Full' : ''}{k.wait ? ` · ${k.wait} waitlisted` : ''}</div>
          </button>
        )
      })}
    </>
  )
}

function EventDetail({ ev, d, club, counts, mine, role, me, name, call, onBack }) {
  const c = club(ev.club_id), k = counts(ev.id), r = mine(ev.id)
  const isOrg = role === 'organiser' && ev.organiser_id === me.id
  const rs = d.rsvps.filter(x => x.event_id === ev.id)
  const ups = d.updates.filter(u => u.event_id === ev.id)
  const [msg, setMsg] = useState('')
  const [showTicket, setShowTicket] = useState(false)
  const started = new Date(ev.starts_at) < Date.now()
  const live = ev.status === 'scheduled'
  const a = { e: ev.id }
  const hrsLeft = (new Date(ev.starts_at) - Date.now()) / 3600e3
  const active = r && ['going', 'offered', 'waitlist'].includes(r.status)
  const wlPos = r?.status === 'waitlist' ? rs.filter(x => x.status === 'waitlist').findIndex(x => x.id === r.id) + 1 : 0

  return (
    <>
      <button className="link back" onClick={onBack}>← Back</button>
      <div className="card" style={{ '--c': c.color }}>
        <span className="club">{c.emoji} {c.name}</span>
        <h2>{ev.title} {ev.status === 'cancelled' && <span className="pill bad">Cancelled</span>}</h2>
        <div className="muted">{fmt(ev.starts_at)}{ev.venue && ` · ${ev.venue}`}</div>
        {ev.description && <p>{ev.description}</p>}
        <div className="bar"><i style={{ width: `${Math.min(100, (k.going / ev.capacity) * 100)}%` }} /></div>
        <div className="tiny muted">{k.going}/{ev.capacity} spots taken{k.wait ? ` · ${k.wait} on waitlist` : ''} · Organised by {name(ev.organiser_id)}</div>

        {!isOrg && live && !started && (
          <div className="actions">
            {!active && <button className="primary" onClick={() => call('rsvp', a, s => s === 'going' ? 'You\'re in! Confirm closer to the day.' : 'Event is full. You\'re on the waitlist.')}>{k.going >= ev.capacity ? 'Join waitlist' : 'RSVP'}</button>}
            {r?.status === 'going' && !r.confirmed_at && <>
              <div className="note warn">Confirm you're still coming. Unconfirmed spots go to the waitlist {hrsLeft > 2 ? '2 hours before the start' : 'any moment now'}.</div>
              <button className="primary" onClick={() => call('confirm_rsvp', a, 'Confirmed. See you there!')}>Yes, I'm coming</button>
            </>}
            {r?.status === 'going' && r.confirmed_at && <div className="note ok">You're confirmed. You'll earn a Passport emoji when the organiser checks you in.</div>}
            {r?.status === 'going' && !r.checked_in_at && <button className="primary" onClick={() => setShowTicket(true)}>Show my QR ticket</button>}
            {r?.status === 'offered' && <>
              <div className="note hot">A spot opened up for you!</div>
              <button className="primary" onClick={() => call('accept_offer', a, 'Spot locked in.')}>Accept spot</button>
              <button onClick={() => call('decline_offer', a, 'Passed. Offered to the next person.')}>Pass</button>
            </>}
            {r?.status === 'waitlist' && <div className="note">You're #{wlPos} on the waitlist. We'll notify you if a spot opens.</div>}
            {active && r.status !== 'offered' && <button className="ghost" onClick={() => call('cancel_rsvp', a, 'RSVP cancelled. Thanks for freeing the spot.')}>Can't make it</button>}
          </div>
        )}
        {!isOrg && r?.checked_in_at && <div className="note ok">Checked in. {c.emoji} +{POINTS} points added to your Passport.</div>}
      </div>

      {(ups.length > 0 || (isOrg && live)) && (
        <div className="card">
          <h3>Updates</h3>
          {isOrg && live && <div className="row"><input placeholder="e.g. Venue moved to AC4 LT2" value={msg} onChange={e => setMsg(e.target.value)} /><button className="primary" disabled={!msg.trim()} onClick={() => { call('post_update', { e: ev.id, msg: msg.trim() }, 'Update sent to everyone RSVP\'d'); setMsg('') }}>Send</button></div>}
          {ups.map(u => <div key={u.id} className="upd"><span>{u.message}</span><span className="tiny muted">{ago(u.created_at)}</span></div>)}
          {!ups.length && <div className="tiny muted">No updates yet.</div>}
        </div>
      )}

      {isOrg && <OrgPanel ev={ev} rs={rs} name={name} call={call} live={live} />}
      {showTicket && <Ticket ev={ev} me={me} onClose={() => setShowTicket(false)} />}
    </>
  )
}

function OrgPanel({ ev, rs, name, call, live }) {
  const [scan, setScan] = useState(false)
  const going = rs.filter(r => r.status === 'going'), offered = rs.filter(r => r.status === 'offered'), wait = rs.filter(r => r.status === 'waitlist')
  const conf = going.filter(r => r.confirmed_at).length, inn = going.filter(r => r.checked_in_at).length, unconf = going.length - conf
  return (
    <div className="card">
      <h3>Organiser view</h3>
      <div className="stats">
        <div><b>{going.length}</b><span>Going</span></div>
        <div><b>{conf}</b><span>Confirmed</span></div>
        <div><b>{inn}</b><span>Checked in</span></div>
        <div><b>{wait.length + offered.length}</b><span>Waitlist</span></div>
      </div>
      {live && <div className="actions">
        <button className="primary" onClick={() => setScan(true)}>Scan QR check-in</button>
        <button disabled={!unconf} onClick={() => call('remind_unconfirmed', { e: ev.id }, n => `Reminder sent to ${n} unconfirmed`)}>Remind unconfirmed ({unconf})</button>
        <button disabled={!unconf} onClick={() => call('release_unconfirmed', { e: ev.id }, n => `Released ${n} spot${n === 1 ? '' : 's'} to the waitlist`)}>Release unconfirmed now</button>
        <button className="ghost danger" onClick={() => { if (window.confirm('Cancel this event and notify everyone?')) call('cancel_event', { e: ev.id }, 'Event cancelled, attendees notified') }}>Cancel event</button>
      </div>}
      <div className="tiny muted" style={{ margin: '8px 0' }}>Automatic: unconfirmed attendees get a second confirm prompt 6 hours before the start, and their spots go to the waitlist 2 hours before.</div>
      {scan && <Scanner ev={ev} onClose={() => setScan(false)} onDone={() => call('my_ticket', { e: ev.id })} />}
      <h4>Attendees · scan their QR, or tick to check in manually</h4>
      {!going.length && <div className="tiny muted">No RSVPs yet.</div>}
      {going.map(r => (
        <label key={r.id} className="att">
          <input type="checkbox" checked={!!r.checked_in_at} onChange={e => call('check_in', { e: ev.id, m: r.member_id, undo: !e.target.checked })} />
          <span>{name(r.member_id)}</span>
          <span className={`pill ${r.confirmed_at ? 'ok' : 'warn'}`}>{r.confirmed_at ? 'Confirmed' : 'Unconfirmed'}</span>
        </label>
      ))}
      {(offered.length > 0 || wait.length > 0) && <h4>Waitlist</h4>}
      {offered.map(r => <div key={r.id} className="att"><span /> <span>{name(r.member_id)}</span><span className="pill hot">Offered</span></div>)}
      {wait.map((r, i) => <div key={r.id} className="att"><span className="tiny muted">#{i + 1}</span><span>{name(r.member_id)}</span><span className="pill mute">Waiting</span></div>)}
    </div>
  )
}

function Create({ d, me, flash, onCreated }) {
  const tom = new Date(Date.now() + 864e5); tom.setHours(18, 0, 0, 0)
  const local = new Date(tom - tom.getTimezoneOffset() * 6e4).toISOString().slice(0, 16)
  const [f, setF] = useState({ club_id: '', title: '', venue: '', starts_at: local, capacity: 30, description: '' })
  const s = k => e => setF({ ...f, [k]: e.target.value })
  const ok = f.club_id && f.title.trim() && f.starts_at && +f.capacity > 0
  const save = async () => {
    const { data, error } = await sb.from('events').insert({ ...f, title: f.title.trim(), capacity: +f.capacity, starts_at: new Date(f.starts_at).toISOString(), organiser_id: me.id }).select().single()
    if (error) return flash(error.message)
    flash('Event published'); onCreated(data.id)
  }
  return (
    <div className="card form">
      <h2>New event</h2>
      <label>Club<select value={f.club_id} onChange={s('club_id')}><option value="">Choose a club</option>{d.clubs.map(c => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}</select></label>
      <label>Title<input value={f.title} onChange={s('title')} placeholder="Sunrise 5K run" /></label>
      <div className="row">
        <label>Starts<input type="datetime-local" value={f.starts_at} onChange={s('starts_at')} /></label>
        <label>Capacity<input type="number" min="1" value={f.capacity} onChange={s('capacity')} /></label>
      </div>
      <label>Venue<input value={f.venue} onChange={s('venue')} placeholder="Main gate" /></label>
      <label>Details<textarea rows="3" value={f.description} onChange={s('description')} placeholder="What to bring, dress code…" /></label>
      <button className="primary" disabled={!ok} onClick={save}>Publish event</button>
    </div>
  )
}

function Passport({ d, me, club, name }) {
  const [pick, setPick] = useState(null)
  const evs = Object.fromEntries(d.events.map(e => [e.id, e]))
  const ins = d.rsvps.filter(r => r.checked_in_at && evs[r.event_id])
  const myStamps = ins.filter(r => r.member_id === me.id).sort((a, b) => new Date(b.checked_in_at) - new Date(a.checked_in_at))
  const board = useMemo(() => {
    const t = {}; ins.forEach(r => { t[r.member_id] = (t[r.member_id] || 0) + POINTS })
    return Object.entries(t).sort((a, b) => b[1] - a[1]).slice(0, 10)
  }, [ins])
  const clubsVisited = new Set(myStamps.map(r => evs[r.event_id].club_id)).size
  return (
    <>
      <div className="card passport">
        <div className="tiny muted">EVENT PASSPORT</div>
        <h2>{me.name}</h2>
        <div className="stats">
          <div><b>{myStamps.length * POINTS}</b><span>Points</span></div>
          <div><b>{myStamps.length}</b><span>Check-ins</span></div>
          <div><b>{clubsVisited}</b><span>Clubs</span></div>
        </div>
        <div className="emojis">
          {myStamps.map(r => { const e = evs[r.event_id], c = club(e.club_id), when = new Date(e.starts_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); return (
            <span key={r.id} title={`${e.title} · ${c.name} · ${when}`} onClick={() => setPick(pick === r.id ? null : r.id)} className={pick === r.id ? 'on' : ''}>{c.emoji}</span>
          ) })}
          {!myStamps.length && <div className="tiny muted">Get checked in at an event to earn your first emoji.</div>}
        </div>
        {pick && (() => { const r = myStamps.find(x => x.id === pick); if (!r) return null; const e = evs[r.event_id], c = club(e.club_id); return <div className="tiny muted" style={{ marginTop: 6 }}>{c.emoji} {e.title} · {c.name} · {new Date(e.starts_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div> })()}
      </div>
      <div className="card">
        <h3>Campus leaderboard</h3>
        {!board.length && <div className="tiny muted">No check-ins yet.</div>}
        {board.map(([id, p], i) => <div key={id} className={`lb ${id === me.id ? 'me' : ''}`}><span>{i + 1}</span><span>{name(id)}</span><b>{p}</b></div>)}
      </div>
    </>
  )
}

function Inbox({ d, onOpen, load }) {
  useEffect(() => { const ids = d.notes.filter(n => !n.read).map(n => n.id); if (ids.length) sb.from('notifications').update({ read: true }).in('id', ids).then(load) }, [])
  return (
    <>
      <div className="tiny muted" style={{ marginBottom: 10 }}>In the pilot these go out on WhatsApp. Here they show up in your inbox.</div>
      {!d.notes.length && <Empty text="No messages yet." />}
      {d.notes.map(n => <button key={n.id} className={`card note-item ${n.read ? '' : 'unread'}`} onClick={() => onOpen(n.event_id)}><span>{n.message}</span><span className="tiny muted">{ago(n.created_at)}</span></button>)}
    </>
  )
}

const Empty = ({ text }) => <div className="empty">{text}</div>

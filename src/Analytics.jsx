import { useEffect, useState, useCallback, useMemo } from 'react'
import { sb, ago, fmt } from './lib.js'

const KIND = { login: 'Signed in', event_created: 'Created event', rsvp_going: 'RSVP’d', rsvp_waitlist: 'Joined waitlist', rsvp_offered: 'Offered a spot', rsvp_cancelled: 'Cancelled RSVP', rsvp_released: 'Spot released (unconfirmed)', rsvp_declined: 'Passed on spot', rsvp_confirmed: 'Confirmed', checked_in: 'Checked in', role_changed: 'Role changed' }
const csv = (rows, name) => {
  if (!rows.length) return
  const keys = Object.keys(rows[0]), esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
  const blob = new Blob([[keys.join(','), ...rows.map(r => keys.map(k => esc(r[k])).join(','))].join('\n')], { type: 'text/csv' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click()
}

export default function Analytics({ session }) {
  const [days, setDays] = useState(30)
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState('users')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState(['last_seen', -1])

  const load = useCallback(async () => {
    const { data, error } = await sb.rpc('analytics', { days })
    if (error) setErr(error.message); else { setErr(''); setD(data) }
  }, [days])
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t) }, [load])

  const users = useMemo(() => {
    if (!d) return []
    const f = d.users.filter(u => !q || (u.name + u.email + u.id).toLowerCase().includes(q.toLowerCase()))
    const [k, dir] = sort
    return [...f].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * dir)
  }, [d, q, sort])

  const head = (
    <header>
      <div className="brand">EventFull <span className="muted" style={{ fontWeight: 500 }}>Analytics</span></div>
      <div className="who"><a className="link" href="/">Open app</a><button className="link" onClick={() => sb.auth.signOut()}>{session.user.email} · Sign out</button></div>
    </header>
  )
  if (err) return <div className="app wide">{head}<div className="empty">{err === 'Admins only' ? `${session.user.email} doesn't have admin access. Ask an admin to add you.` : err}</div></div>
  if (!d) return <div className="app wide">{head}<div className="empty">Loading…</div></div>

  const t = d.totals
  const max = Math.max(1, ...d.daily.flatMap(x => [x.logins, x.rsvps, x.events]))
  const th = (k, l) => <th onClick={() => setSort([k, sort[0] === k ? -sort[1] : -1])} className="sortable">{l}{sort[0] === k ? (sort[1] > 0 ? ' ↑' : ' ↓') : ''}</th>

  return (
    <div className="app wide">
      {head}
      <div className="chips">{[7, 30, 90].map(n => <button key={n} className={days === n ? 'on' : ''} onClick={() => setDays(n)}>Last {n} days</button>)}<button onClick={load}>Refresh</button></div>
      <div className="stats six">
        <div><b>{t.users}</b><span>Users (all time)</span></div>
        <div><b>{t.active_7d}</b><span>Active in last 7 days</span></div>
        <div><b>{t.logins}</b><span>Logins</span></div>
        <div><b>{t.events}</b><span>Events created</span></div>
        <div><b>{t.rsvps}</b><span>RSVPs</span></div>
        <div><b>{t.checkins}</b><span>Check-ins</span></div>
      </div>
      <div className="card">
        <h3>Daily activity</h3>
        <div className="legend"><i className="s1" />Logins <i className="s2" />RSVPs <i className="s3" />Events created</div>
        <div className="chart">
          {d.daily.map(x => (
            <div key={x.day} className="col" title={`${x.day}: ${x.logins} logins, ${x.rsvps} RSVPs, ${x.events} events`}>
              <div className="bars"><i className="s1" style={{ height: `${x.logins / max * 100}%` }} /><i className="s2" style={{ height: `${x.rsvps / max * 100}%` }} /><i className="s3" style={{ height: `${x.events / max * 100}%` }} /></div>
            </div>
          ))}
        </div>
        <div className="axis"><span>{d.daily[0]?.day}</span><span>{d.daily.at(-1)?.day}</span></div>
      </div>
      <nav>{[['users', 'By user'], ['events', 'By event'], ['recent', 'Activity log']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</nav>

      {tab === 'users' && <div className="card">
        <div className="row"><input placeholder="Search name, email or user ID" value={q} onChange={e => setQ(e.target.value)} /><button onClick={() => csv(users, 'eventfull-users.csv')}>Export CSV</button></div>
        <div className="tbl"><table>
          <thead><tr>{th('name', 'User')}{th('role', 'Role')}{th('logins', 'Logins')}{th('last_seen', 'Last seen')}{th('events_created', 'Events')}{th('rsvps', 'RSVPs')}{th('confirmed', 'Confirmed')}{th('checkins', 'Check-ins')}{th('no_shows', 'No-shows')}{th('released', 'Released')}</tr></thead>
          <tbody>{users.map(u => <tr key={u.id}>
            <td><div>{u.name}</div><div className="tiny muted">{u.email}</div><div className="tiny muted mono" title="User ID">{u.id}</div></td>
            <td><select className="role" value={u.role} onChange={async e => { const { error } = await sb.rpc('set_role', { u: u.id, r: e.target.value }); if (error) alert(error.message); load() }}><option value="student">Student</option><option value="organiser">Organiser</option></select></td>
            <td>{u.logins}</td><td className="tiny">{u.last_seen ? ago(u.last_seen) : '—'}</td><td>{u.events_created}</td><td>{u.rsvps}</td><td>{u.confirmed}</td><td>{u.checkins}</td><td>{u.no_shows}</td><td>{u.released}</td>
          </tr>)}</tbody>
        </table></div>
        {!users.length && <div className="tiny muted">No users yet.</div>}
      </div>}

      {tab === 'events' && <div className="card">
        <div className="row"><span /><button onClick={() => csv(d.events, 'eventfull-events.csv')}>Export CSV</button></div>
        <div className="tbl"><table>
          <thead><tr><th>Event</th><th>When</th><th>Organiser</th><th>Capacity</th><th>Going</th><th>Confirmed</th><th>Checked in</th><th>Waitlist</th><th>Released</th><th>Show-up rate</th></tr></thead>
          <tbody>{d.events.map(e => <tr key={e.id} className={e.status === 'cancelled' ? 'dim' : ''}>
            <td><div>{e.title}</div><div className="tiny muted">{e.club}{e.status === 'cancelled' ? ' · Cancelled' : ''}</div></td>
            <td className="tiny">{fmt(e.starts_at)}</td><td>{e.organiser}</td><td>{e.capacity}</td><td>{e.going}</td><td>{e.confirmed}</td><td>{e.checked_in}</td><td>{e.waitlist}</td><td>{e.released}</td>
            <td>{new Date(e.starts_at) < Date.now() && e.going ? `${Math.round(e.checked_in / e.going * 100)}%` : '—'}</td>
          </tr>)}</tbody>
        </table></div>
        {!d.events.length && <div className="tiny muted">No events yet.</div>}
      </div>}

      {tab === 'recent' && <div className="card">
        <div className="row"><span className="tiny muted">Latest 100 actions</span><button onClick={() => csv(d.recent, 'eventfull-activity.csv')}>Export CSV</button></div>
        {d.recent.map((a, i) => <div key={i} className="upd"><span><b>{a.name || 'Deleted user'}</b> {KIND[a.kind] || a.kind}{a.event ? <> · <span className="muted">{a.event}</span></> : ''}<div className="tiny muted mono">{a.user_id}</div></span><span className="tiny muted">{ago(a.at)}</span></div>)}
        {!d.recent.length && <div className="tiny muted">No activity yet.</div>}
      </div>}
    </div>
  )
}

import { createClient } from '@supabase/supabase-js'
export const sb = createClient('https://qhucovnjlgjovixtahco.supabase.co', 'sb_publishable_qW57wQ_SJqBqUN9-OsKQ8g_SypaVj90')
export const isIsb = e => /(@|\.)isb\.edu$/i.test((e || '').trim())
export const fmt = d => new Date(d).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
export const ago = d => { const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago` }

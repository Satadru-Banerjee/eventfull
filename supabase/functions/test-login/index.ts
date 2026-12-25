import { createClient } from 'npm:@supabase/supabase-js@2.45.0'

// Fixed sign-in code for the shared demo accounts only. Real users always get an emailed code.
// The code is read from the DEMO_LOGIN_CODE secret, so it is never committed to this repo.
const TEST = ['admin.eventfull@isb.edu', 'kabir.eventfull@isb.edu', 'ananya.eventfull@isb.edu']
const CODE = (Deno.env.get('DEMO_LOGIN_CODE') || '').trim().toLowerCase()
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Content-Type': 'application/json' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: cors })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const { email, code } = await req.json().catch(() => ({}))
  const e = String(email || '').trim().toLowerCase()
  if (!CODE || !TEST.includes(e) || String(code || '').trim().toLowerCase() !== CODE) return json({ error: 'invalid' }, 401)
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: e })
  if (error) return json({ error: error.message }, 500)
  return json({ token_hash: data.properties.hashed_token })
})

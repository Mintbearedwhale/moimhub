import { getDatabase } from '@netlify/database';
import { createHmac, createHash, timingSafeEqual, randomUUID } from 'node:crypto';
export const config = { path: '/api/*' };

const env = k => process.env[k] || '';
const sign = v => createHmac('sha256', env('SESSION_SECRET')).update(v).digest('base64url');
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
const cookie = (n, v, age) => `${n}=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const read = (req, n) => (req.headers.get('cookie') || '').split('; ').find(c => c.startsWith(n + '='))?.slice(n.length + 1) || '';
const session = req => {
  const [body, mac] = read(req, 's').split('.');
  if (!mac || !env('SESSION_SECRET') || !same(mac, sign(body))) return null;
  const s = JSON.parse(Buffer.from(body, 'base64url'));
  return s.exp > Date.now() ? s : null;
};
const login = s => {
  const body = Buffer.from(JSON.stringify({ ...s, exp: Date.now() + 7 * 864e5 })).toString('base64url');
  return cookie('s', `${body}.${sign(body)}`, 7 * 86400);
};
const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers });
const redirect = (to, ...cookies) => {
  const h = new Headers({ Location: to });
  cookies.forEach(c => h.append('Set-Cookie', c));
  return new Response(null, { status: 302, headers: h });
};

// 주최자가 아닌 사람은 본인과 본인 게스트의 참석 정보만 바꿀 수 있음
function mergeOwn(old, next, name) {
  const myId = list => list.find(a => a.type === 'member' && a.name === name)?.id;
  const mine = (a, id) => a.type === 'member' ? a.name === name : !!id && a.guestOf === id;
  const before = old.attendees.filter(a => mine(a, myId(old.attendees)));
  const others = old.attendees.filter(a => !before.includes(a));
  const own = next.attendees.filter(a => mine(a, myId(next.attendees)) && !others.some(o => o.id === a.id))
    .map(a => ({ ...a, checkedIn: before.find(b => b.id === a.id)?.checkedIn || false }));
  if (own.filter(a => a.type === 'member').length > 1) return null;
  if (own.length > before.length) {
    if (old.deadline && new Date(`${old.deadline}+09:00`) < new Date()) return null;
    if (others.length + own.length > old.capacity) return null;
  }
  const attendees = [...others, ...own], ids = new Set(attendees.map(a => a.id));
  const tables = (old.tables || []).map(t => ({ ...t, chairs: t.chairs.map(c => ids.has(c.attendeeId) ? c : { ...c, attendeeId: null }) }));
  const log = next.changeLog?.[0], changeLog = [...(old.changeLog || [])];
  if (log && log.text !== changeLog[0]?.text) changeLog.unshift(log);
  return { ...old, attendees, tables, changeLog };
}

async function query(s, { t, op, val, f = {} }) {
  const db = getDatabase();
  if (t === 'admins') return s.admin ? [{ uid: s.id }] : [];
  if (t === 'options') {
    if (op === 'select') return db.sql`SELECT data FROM options WHERE id = 1`;
    if (!s.admin) throw 403;
    const data = JSON.stringify(val.data);
    return db.sql`INSERT INTO options(id, data) VALUES (1, ${data}::jsonb) ON CONFLICT (id) DO UPDATE SET data = ${data}::jsonb RETURNING id`;
  }
  if (t === 'profiles') {
    if (op === 'select') return db.sql`SELECT id, name, links FROM profiles`;
    if (op === 'insert') {
      if (!String(val.name).startsWith(s.nick)) throw 403;
      return db.sql`INSERT INTO profiles(id, name) VALUES (${s.id}, ${String(val.name).slice(0, 24)}) RETURNING id`;
    }
    return db.sql`UPDATE profiles SET links = ${JSON.stringify(val.links || {})}::jsonb WHERE id = ${s.id} RETURNING id`;
  }
  if (t !== 'meetups') throw 400;
  if (op === 'select') return db.sql`SELECT id, v, data FROM meetups`;
  const [me] = await db.sql`SELECT name FROM profiles WHERE id = ${s.id}`;
  if (!me) throw 403;
  if (op === 'insert') {
    const data = JSON.stringify({ ...val.data, id: val.id, hostName: me.name });
    return db.sql`INSERT INTO meetups(id, host, data) VALUES (${val.id}, ${s.id}, ${data}::jsonb) RETURNING id`;
  }
  const [row] = await db.sql`SELECT host, data FROM meetups WHERE id = ${f.id}`;
  if (!row) return [];
  const manage = s.admin || row.host === s.id;
  if (op === 'delete') {
    if (!manage) return [];
    return db.sql`DELETE FROM meetups WHERE id = ${f.id} RETURNING id`;
  }
  const next = manage ? { ...val.data, id: f.id, hostName: row.data.hostName } : mergeOwn(row.data, val.data, me.name);
  if (!next) return [];
  return db.sql`UPDATE meetups SET data = ${JSON.stringify(next)}::jsonb, v = v + 1 WHERE id = ${f.id} AND v = ${f.v} RETURNING id`;
}

export default async req => {
  const url = new URL(req.url), route = url.pathname.replace('/api/', '');
  const callback = `${url.origin}/api/auth/callback`;
  try {
    if (!env('SESSION_SECRET')) return json({ error: 'SESSION_SECRET 환경 변수가 없습니다.' }, 500);
    if (req.method === 'POST' && req.headers.get('origin') !== url.origin) return json({ error: 'origin' }, 403);
    if (route === 'auth/kakao') {
      const state = randomUUID();
      return redirect('https://kauth.kakao.com/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: env('KAKAO_REST_KEY'), redirect_uri: callback, state }), cookie('st', state, 600));
    }
    if (route === 'auth/callback') {
      const code = url.searchParams.get('code');
      if (!code || !read(req, 'st') || url.searchParams.get('state') !== read(req, 'st')) return redirect('/?error=login');
      const token = await (await fetch('https://kauth.kakao.com/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: env('KAKAO_REST_KEY'), client_secret: env('KAKAO_CLIENT_SECRET'), redirect_uri: callback, code }) })).json();
      if (!token.access_token) return redirect('/?error=token');
      const u = await (await fetch('https://kapi.kakao.com/v2/user/me', { headers: { Authorization: `Bearer ${token.access_token}` } })).json();
      if (!u.id) return redirect('/?error=user');
      const p = u.kakao_account?.profile || {};
      const nick = (p.nickname || u.properties?.nickname || '카카오 사용자').replace(/[<>"'`\\]/g, '').slice(0, 16);
      return redirect('/', login({ id: `${u.id}`, nick, avatar: p.thumbnail_image_url || u.properties?.thumbnail_image || '' }), cookie('st', '', 0));
    }
    if (route === 'auth/me') return json({ user: session(req) });
    if (req.method !== 'POST') return json({ error: 'method' }, 405);
    if (route === 'auth/logout') return json({}, 200, { 'Set-Cookie': cookie('s', '', 0) });
    const body = await req.json();
    if (route === 'auth/admin') {
      const ok = env('ADMIN_PASSWORD') && same(String(body.email), env('ADMIN_EMAIL')) & same(String(body.password), env('ADMIN_PASSWORD'));
      if (!ok) { await new Promise(r => setTimeout(r, 1500)); return json({ error: 'login' }, 401); }
      const user = { id: 'admin', nick: '관리자', avatar: '', admin: true };
      return json({ user }, 200, { 'Set-Cookie': login(user) });
    }
    const s = session(req);
    if (!s) return json({ error: 'login' }, 401);
    return json({ data: await query(s, body) });
  } catch (e) {
    if (typeof e === 'number') return json({ error: 'denied' }, e);
    console.error(e);
    return json({ error: 'server' }, 500);
  }
};

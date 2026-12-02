const crypto = require('crypto');
const failedAttemptsMap = new Map();
const MAX_ATTEMPTS = 4;
const LOCKOUT_MS = 120 * 1000;

function getSessionSecret() {
  return process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || 'fallback-dev-secret-change-in-vercel';
}

function signToken(payloadObj) {
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payloadB64, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(payloadB64).digest('base64url');
  if (sig !== expectedSig) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const list = {};
  if (!cookieHeader) return list;
  cookieHeader.split(';').forEach((c) => {
    const parts = c.split('=');
    const key = parts.shift()?.trim();
    if (key) list[key] = decodeURIComponent(parts.join('='));
  });
  return list;
}

function verifyScryptPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derivedKey = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(keyHex, 'hex'), Buffer.from(derivedKey, 'hex'));
}

module.exports = async function handler(req, res) {
  const cookies = parseCookies(req.headers.cookie);

  if (req.method === 'GET') {
    const session = verifyToken(cookies.qal_session);
    if (!session) return res.status(401).json({ authenticated: false });
    return res.status(200).json({ authenticated: true, admin: session.admin });
  }

  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', 'qal_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
    return res.status(200).json({ loggedOut: true });
  }

  if (req.method === 'PUT') {
    const session = verifyToken(cookies.qal_session);
    if (!session) return res.status(401).json({ error: 'Ruxsat yo‘q' });
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const newPwd = String(body?.newPassword || '').trim();
    if (newPwd.length < 8) return res.status(400).json({ error: 'Parol kamida 8 ta belgi bo‘lishi shart' });

    const supaUrl = process.env.SUPABASE_URL;
    const supaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supaUrl || !supaKey) {
      return res.status(400).json({ error: 'Parolni yangilash uchun Vercel Environment Variables da ADMIN_PASSWORD ni yangilang yoki SUPABASE_URL ulang.' });
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = `${salt}:${crypto.scryptSync(newPwd, salt, 64).toString('hex')}`;
    await fetch(`${supaUrl}/rest/v1/qal_kv_store`, {
      method: 'POST',
      headers: {
        apikey: supaKey,
        Authorization: `Bearer ${supaKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates'
      },
      body: JSON.stringify({
        key: `admin_pwd_${session.admin.login}`,
        value: { hash, role: session.admin.role, fullName: session.admin.fullName }
      })
    });
    return res.status(200).json({ updated: true });
  }

  if (req.method === 'POST') {
    const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const login = String(body?.login || '').trim().toLowerCase();
    const password = String(body?.password || '').trim();
    const bucketKey = `${ip}::${login}`;

    const record = failedAttemptsMap.get(bucketKey);
    if (record && record.lockUntil && Date.now() < record.lockUntil) {
      const waitSec = Math.ceil((record.lockUntil - Date.now()) / 1000);
      return res.status(429).json({ error: `Xavfsizlik blokirovkasi: ${waitSec} soniyadan keyin urinib ko‘ring.` });
    }

    let matchedAdmin = null;
    const envAdminLogin = String(process.env.ADMIN_LOGIN || 'm.muxiddinov').toLowerCase();
    const envAdminPwd = process.env.ADMIN_PASSWORD;

    if (envAdminPwd && login === envAdminLogin && password === envAdminPwd) {
      matchedAdmin = { id: 'ADM-01', fullName: 'Muxiddinov Muhammadxo‘ja', login, role: 'Super Admin' };
    }

    const supaUrl = process.env.SUPABASE_URL;
    const supaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!matchedAdmin && supaUrl && supaKey) {
      try {
        const dbRes = await fetch(`${supaUrl}/rest/v1/qal_kv_store?key=eq.admin_pwd_${encodeURIComponent(login)}`, {
          headers: { apikey: supaKey, Authorization: `Bearer ${supaKey}` }
        });
        const rows = await dbRes.json();
        if (Array.isArray(rows) && rows[0]?.value?.hash && verifyScryptPassword(password, rows[0].value.hash)) {
          matchedAdmin = {
            id: 'ADM-' + login.toUpperCase(),
            fullName: rows[0].value.fullName || login,
            login,
            role: rows[0].value.role || 'Bo‘lim Koordinatori'
          };
        }
      } catch (e) {}
    }

    if (!matchedAdmin) {
      const count = (record?.count || 0) + 1;
      const lockUntil = count >= MAX_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0;
      failedAttemptsMap.set(bucketKey, { count: lockUntil ? 0 : count, lockUntil });
      return res.status(401).json({ authorized: false, error: 'Login yoki maxfiy parol noto‘g‘ri!' });
    }

    failedAttemptsMap.delete(bucketKey);
    const token = signToken({ admin: matchedAdmin, exp: Date.now() + 8 * 60 * 60 * 1000 });
    const isProd = process.env.NODE_ENV === 'production';
    res.setHeader(
      'Set-Cookie',
      `qal_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${isProd ? '; Secure' : ''}`
    );
    return res.status(200).json({ authorized: true, admin: matchedAdmin });
  }

  return res.status(405).json({ error: 'Method Not Allowed' });
};

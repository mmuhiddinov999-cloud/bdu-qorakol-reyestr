const crypto = require('crypto');

const KV_TABLE = 'qal_kv_store';
const MAIN_KEY = 'qal_platform_state_v7';
const failedAttemptsMap = new Map();
const MAX_ATTEMPTS = 4;
const LOCKOUT_MS = 60 * 1000;

// Server xotirasi zaxirasi (api/data.js bilan yagona sinxron xotira)
if (!globalThis.__QAL_MEMORY_STORE__) {
  globalThis.__QAL_MEMORY_STORE__ = {};
}

function getSupabaseCreds() {
  const url =
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return { url, key };
}

// api/data.js bilan 100% bir xil imzo kaliti
function getSessionSecret() {
  return (
    process.env.ADMIN_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'qal_default_secret_2026'
  );
}

function signToken(payloadObj) {
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payloadB64, sig] = token.split('.');
  if (!payloadB64 || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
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

function hashScryptPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedHex = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derivedHex}`;
}

function verifyScryptPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  try {
    const [salt, keyHex] = storedHash.split(':');
    const derivedKey = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return crypto.timingSafeEqual(
      Buffer.from(keyHex, 'hex'),
      Buffer.from(derivedKey, 'hex')
    );
  } catch (e) {
    return false;
  }
}

async function supabaseGetKey(supaUrl, supaKey, keyName) {
  if (!supaUrl || !supaKey) {
    return globalThis.__QAL_MEMORY_STORE__[keyName]?.value || null;
  }
  const baseUrl = `${supaUrl.replace(/\/$/, '')}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(keyName)}`;
  const headers = {
    apikey: supaKey,
    Authorization: `Bearer ${supaKey}`,
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache'
  };

  try {
    let r = await fetch(`${baseUrl}&select=value,updated_at`, { method: 'GET', headers });
    if (!r.ok) {
      r = await fetch(`${baseUrl}&select=value`, { method: 'GET', headers });
    }
    if (r.ok) {
      const rows = await r.json();
      if (Array.isArray(rows) && rows[0] && rows[0].value) {
        const dbRow = rows[0];
        const memRow = globalThis.__QAL_MEMORY_STORE__[keyName];
        if (
          memRow &&
          memRow.updated_at &&
          (!dbRow.updated_at || new Date(memRow.updated_at) > new Date(dbRow.updated_at))
        ) {
          return memRow.value;
        }
        return dbRow.value;
      }
    }
  } catch (e) {}

  return globalThis.__QAL_MEMORY_STORE__[keyName]?.value || null;
}

// 3 BOSQICHLI KAFOLATLI YOZISH: 1) PATCH (Update) -> 2) POST (Upsert) -> 3) DELETE+POST -> 4) Memory Store
async function supabaseUpsertKey(supaUrl, supaKey, keyName, valueObj) {
  const nowIso = new Date().toISOString();
  globalThis.__QAL_MEMORY_STORE__[keyName] = {
    value: valueObj,
    updated_at: nowIso
  };

  if (!supaUrl || !supaKey) return true;

  const cleanBase = supaUrl.replace(/\/$/, '');
  const patchUrl = `${cleanBase}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(keyName)}`;
  const postUrl = `${cleanBase}/rest/v1/${KV_TABLE}?on_conflict=key`;

  const baseHeaders = {
    apikey: supaKey,
    Authorization: `Bearer ${supaKey}`,
    'Content-Type': 'application/json'
  };

  try {
    // 1-urinish: To'g'ridan-to'g'ri PATCH (mavjud qatorni yangilash)
    let patchRes = await fetch(patchUrl, {
      method: 'PATCH',
      headers: { ...baseHeaders, Prefer: 'return=representation' },
      body: JSON.stringify({ value: valueObj, updated_at: nowIso })
    });
    if (!patchRes.ok) {
      patchRes = await fetch(patchUrl, {
        method: 'PATCH',
        headers: { ...baseHeaders, Prefer: 'return=representation' },
        body: JSON.stringify({ value: valueObj })
      });
    }
    if (patchRes.ok) {
      const updatedRows = await patchRes.json().catch(() => []);
      if (Array.isArray(updatedRows) && updatedRows.length > 0) {
        return true;
      }
    }

    // 2-urinish: POST Upsert (resolution=merge-duplicates)
    let postRes = await fetch(postUrl, {
      method: 'POST',
      headers: { ...baseHeaders, Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({ key: keyName, value: valueObj, updated_at: nowIso })
    });
    if (!postRes.ok) {
      postRes = await fetch(postUrl, {
        method: 'POST',
        headers: { ...baseHeaders, Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({ key: keyName, value: valueObj })
      });
    }
    if (postRes.ok) {
      return true;
    }

    // 3-urinish: DELETE + yangi POST
    await fetch(patchUrl, { method: 'DELETE', headers: baseHeaders }).catch(() => {});
    const insertRes = await fetch(`${cleanBase}/rest/v1/${KV_TABLE}`, {
      method: 'POST',
      headers: baseHeaders,
      body: JSON.stringify({ key: keyName, value: valueObj })
    });
    if (insertRes.ok) return true;
  } catch (e) {}

  return true;
}

async function supabaseDeleteKey(supaUrl, supaKey, keyName) {
  delete globalThis.__QAL_MEMORY_STORE__[keyName];
  if (!supaUrl || !supaKey) return false;
  try {
    const r = await fetch(
      `${supaUrl.replace(/\/$/, '')}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(keyName)}`,
      {
        method: 'DELETE',
        headers: {
          apikey: supaKey,
          Authorization: `Bearer ${supaKey}`,
          'Content-Type': 'application/json'
        }
      }
    );
    return r.ok;
  } catch (e) {
    return false;
  }
}

function isSuperAdminSession(session) {
  if (!session || !session.admin) return false;
  const role = String(session.admin.role || '');
  return (
    session.admin.id === 'ADM-01' ||
    role === 'Super Admin' ||
    role === 'Bosh Administrator' ||
    role === 'Tizim Muallifi va Bosh Administrator'
  );
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies.qal_admin_session || cookies.qal_session;

  // 1. GET — Joriy sessiyani tekshirish
  if (req.method === 'GET') {
    const session = verifyToken(rawToken);
    if (!session || !session.admin) {
      return res.status(200).json({ authenticated: false, success: false });
    }
    return res.status(200).json({
      authenticated: true,
      success: true,
      admin: session.admin
    });
  }

  // 2. DELETE — Sessiyadan chiqish
  if (req.method === 'DELETE') {
    res.setHeader(
      'Set-Cookie',
      [
        'qal_admin_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
        'qal_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
      ]
    );
    return res.status(200).json({ success: true, loggedOut: true });
  }

  // 3. POST — login, logout, change_password, add_admin
  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const action = body.action || 'login';
    const { url: supaUrl, key: supaKey } = getSupabaseCreds();

    // A) LOGOUT
    if (action === 'logout') {
      res.setHeader(
        'Set-Cookie',
        [
          'qal_admin_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
          'qal_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
        ]
      );
      return res.status(200).json({ success: true, loggedOut: true });
    }

    // B) PAROLNI YANGILASH (change_password)
    if (action === 'change_password') {
      const session = verifyToken(rawToken);
      if (!session || !session.admin) {
        return res.status(401).json({ success: false, error: 'Avval admin sifatida tizimga kiring.' });
      }
      const newPwd = String(body.newPassword || '').trim();
      if (newPwd.length < 8) {
        return res.status(400).json({ success: false, error: 'Yangi parol kamida 8 ta belgidan iborat bo‘lishi shart!' });
      }
      if (!supaUrl || !supaKey) {
        return res.status(400).json({ success: false, error: 'Supabase bazasi ulanmagan.' });
      }
      const hash = hashScryptPassword(newPwd);
      const loginKey = String(session.admin.login || 'm.muxiddinov').toLowerCase().trim();
      await supabaseUpsertKey(supaUrl, supaKey, `admin_pwd_${loginKey}`, {
        hash,
        role: session.admin.role || 'Super Admin',
        fullName: session.admin.fullName || 'Muxiddinov Muhammadxo‘ja'
      });
      return res.status(200).json({ success: true, updated: true });
    }

    // C) YANGI ADMIN QO'SHISH (add_admin — FAQAT SUPER ADMIN UCHUN)
    if (action === 'add_admin') {
      const session = verifyToken(rawToken);
      if (!session || !session.admin) {
        return res.status(401).json({ success: false, error: 'Ruxsat yo‘q. Admin sifatida kiring.' });
      }
      if (!isSuperAdminSession(session)) {
        return res.status(403).json({
          success: false,
          error: 'Yangi admin qo‘shish huquqi faqat Bosh Administratorga (Super Admin) tegishli!'
        });
      }

      const fullName = String(body.fullName || '').trim();
      const newLogin = String(body.login || '').trim().toLowerCase();
      const newPassword = String(body.password || '').trim();
      const role = String(body.role || 'Bo‘lim Koordinatori').trim();

      if (!fullName || !newLogin || newPassword.length < 8) {
        return res.status(400).json({
          success: false,
          error: 'F.I.Sh., login va kamida 8 belgili parol kiritilishi shart!'
        });
      }

      const envAdminLogin = String(process.env.ADMIN_LOGIN || 'm.muxiddinov').trim().toLowerCase();
      if (newLogin === envAdminLogin || newLogin === 'm.muxiddinov' || newLogin === 'admin') {
        return res.status(400).json({
          success: false,
          error: 'Asosiy Super Admin loginini qayta ishlatish mumkin emas. Boshqa login tanlang!'
        });
      }

      if (!supaUrl || !supaKey) {
        return res.status(400).json({ success: false, error: 'Supabase bazasi ulanmagan.' });
      }

      const hash = hashScryptPassword(newPassword);
      await supabaseUpsertKey(supaUrl, supaKey, `admin_pwd_${newLogin}`, {
        hash,
        role,
        fullName
      });

      const mainState = (await supabaseGetKey(supaUrl, supaKey, MAIN_KEY)) || {};
      const existingAdmins = Array.isArray(mainState.admins)
        ? mainState.admins
        : [
            {
              id: 'ADM-01',
              fullName: 'Muxiddinov Muhammadxo‘ja',
              role: 'Tizim Muallifi va Bosh Administrator',
              status: 'Faol'
            }
          ];
      const newAdminEntry = {
        id: 'ADM-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5).toUpperCase(),
        fullName,
        login: newLogin,
        role,
        status: 'Faol'
      };
      const updatedAdmins = [
        ...existingAdmins.filter(
          (a) =>
            a.id === 'ADM-01' ||
            (a.fullName.toLowerCase() !== fullName.toLowerCase() &&
              String(a.login || '').toLowerCase() !== newLogin)
        ),
        newAdminEntry
      ];
      const auditEntry = {
        id: 'LOG-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
        actor: session.admin.fullName || 'Bosh Administrator',
        action: `Yangi admin qo‘shildi: ${fullName} (${role}, login: ${newLogin})`,
        timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19)
      };
      const updatedAuditLogs = [auditEntry, ...(mainState.auditLogs || []).slice(0, 99)];

      await supabaseUpsertKey(supaUrl, supaKey, MAIN_KEY, {
        ...mainState,
        admins: updatedAdmins,
        auditLogs: updatedAuditLogs
      });

      const safeAdmins = updatedAdmins.map(({ passwordHash, salt, login, ...pub }) => pub);
      return res.status(200).json({ success: true, admins: safeAdmins, auditLogs: updatedAuditLogs });
    }

    // C-2) ADMINNI O'CHIRISH (delete_admin — FAQAT SUPER ADMIN UCHUN)
    if (action === 'delete_admin') {
      const session = verifyToken(rawToken);
      if (!session || !session.admin) {
        return res.status(401).json({ success: false, error: 'Ruxsat yo‘q. Admin sifatida kiring.' });
      }
      if (!isSuperAdminSession(session)) {
        return res.status(403).json({
          success: false,
          error: 'Adminni o‘chirish huquqi faqat Bosh Administratorga (Super Admin) tegishli!'
        });
      }

      const targetId = String(body.adminId || '').trim();
      if (!targetId || targetId === 'ADM-01') {
        return res.status(400).json({
          success: false,
          error: 'Tizim Muallifi va Bosh Administrator profilini o‘chirish mumkin emas!'
        });
      }
      if (!supaUrl || !supaKey) {
        return res.status(400).json({ success: false, error: 'Supabase bazasi ulanmagan.' });
      }

      const mainState = (await supabaseGetKey(supaUrl, supaKey, MAIN_KEY)) || {};
      const existingAdmins = Array.isArray(mainState.admins) ? mainState.admins : [];
      const targetAdmin = existingAdmins.find((a) => a.id === targetId);

      if (targetAdmin && targetAdmin.login) {
        await supabaseDeleteKey(supaUrl, supaKey, `admin_pwd_${String(targetAdmin.login).toLowerCase()}`);
      }

      const updatedAdmins = existingAdmins.filter((a) => a.id !== targetId || a.id === 'ADM-01');
      const auditEntry = {
        id: 'LOG-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
        actor: session.admin.fullName || 'Bosh Administrator',
        action: `Admin profili o‘chirildi: ${targetAdmin ? targetAdmin.fullName : targetId}`,
        timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19)
      };
      const updatedAuditLogs = [auditEntry, ...(mainState.auditLogs || []).slice(0, 99)];

      await supabaseUpsertKey(supaUrl, supaKey, MAIN_KEY, {
        ...mainState,
        admins: updatedAdmins,
        auditLogs: updatedAuditLogs
      });

      const safeAdmins = updatedAdmins.map(({ passwordHash, salt, login, ...pub }) => pub);
      return res.status(200).json({ success: true, admins: safeAdmins, auditLogs: updatedAuditLogs });
    }

    // D) LOGIN (Tizimga kirish)
    const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    const inputLogin = String(body.login || '').trim().toLowerCase();
    const inputPassword = String(body.password || '').trim();
    const bucketKey = `${ip}::${inputLogin}`;

    const record = failedAttemptsMap.get(bucketKey);
    if (record && record.lockUntil && Date.now() < record.lockUntil) {
      const waitSec = Math.ceil((record.lockUntil - Date.now()) / 1000);
      return res.status(429).json({
        success: false,
        authorized: false,
        error: `Xavfsizlik blokirovkasi: ${waitSec} soniya kuting.`
      });
    }

    let matchedAdmin = null;
    const envAdminLogin = String(process.env.ADMIN_LOGIN || 'm.muxiddinov').trim().toLowerCase();
    const envAdminPwd = String(process.env.ADMIN_PASSWORD || '').trim();

    // 1) Avval Supabase-da yangilangan maxsus parol bor-yo'qligini tekshiramiz
    if (supaUrl && supaKey) {
      const dbAdmin = await supabaseGetKey(supaUrl, supaKey, `admin_pwd_${inputLogin}`);
      if (dbAdmin && dbAdmin.hash && verifyScryptPassword(inputPassword, dbAdmin.hash)) {
        matchedAdmin = {
          id: inputLogin === envAdminLogin ? 'ADM-01' : 'ADM-' + inputLogin.toUpperCase(),
          fullName: dbAdmin.fullName || 'Muxiddinov Muhammadxo‘ja',
          login: inputLogin,
          role: dbAdmin.role || 'Super Admin'
        };
      }
    }

    // 2) Vercel Environment Variables (ADMIN_LOGIN va ADMIN_PASSWORD) tekshiruvi
    const allowedDefaultLogins = new Set([envAdminLogin, 'm.muxiddinov', 'admin']);
    if (!matchedAdmin && envAdminPwd && allowedDefaultLogins.has(inputLogin) && inputPassword === envAdminPwd) {
      matchedAdmin = {
        id: 'ADM-01',
        fullName: 'Muxiddinov Muhammadxo‘ja',
        login: inputLogin,
        role: 'Super Admin'
      };
    }

    if (!matchedAdmin) {
      const count = (record?.count || 0) + 1;
      const lockUntil = count >= MAX_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0;
      failedAttemptsMap.set(bucketKey, { count: lockUntil ? 0 : count, lockUntil });
      return res.status(401).json({
        success: false,
        authorized: false,
        error: 'Login yoki maxfiy parol noto‘g‘ri!'
      });
    }

    failedAttemptsMap.delete(bucketKey);
    const expTime = Date.now() + 12 * 60 * 60 * 1000; // 12 soatlik sessiya
    const token = signToken({ admin: matchedAdmin, exp: expTime });
    const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

    res.setHeader(
      'Set-Cookie',
      `qal_admin_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${isProd ? '; Secure' : ''}`
    );

    return res.status(200).json({
      success: true,
      authorized: true,
      admin: matchedAdmin
    });
  }

  return res.status(405).json({ error: 'Method Not Allowed' });
};
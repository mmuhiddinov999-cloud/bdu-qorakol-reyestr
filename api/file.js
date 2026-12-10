import crypto from 'crypto';

const KV_TABLE = 'qal_kv_store';
const MAIN_KEY = 'qal_platform_state_v7';
const CERT_BUCKET = 'qal-certificates';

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

function verifySessionCookie(req) {
  const cookieHeader = req.headers?.cookie || '';
  const match = cookieHeader.match(/(?:^|;\s*)qal_admin_session=([^;]+)/);
  if (!match) return null;
  try {
    const rawToken = decodeURIComponent(match[1]);
    const [payloadB64, sig] = rawToken.split('.');
    if (!payloadB64 || !sig) return null;
    const secret =
      process.env.ADMIN_SESSION_SECRET ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      'qal_default_secret_2026';
    const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
    if (sig !== expectedSig) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

async function kvGetValue(supabaseUrl, serviceKey, keyName) {
  const baseUrl = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(keyName)}`;
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache'
  };
  try {
    const r = await fetch(`${baseUrl}&select=value`, { method: 'GET', headers });
    if (r.ok) {
      const rows = await r.json();
      if (Array.isArray(rows) && rows[0] && rows[0].value) {
        return rows[0].value;
      }
    }
  } catch (e) {}
  return null;
}

function guessMimeFromPath(filePath) {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const { url: supabaseUrl, key: serviceKey } = getSupabaseCreds();
  if (!supabaseUrl || !serviceKey) {
    return res.status(500).json({ error: 'Baza sozlanmagan.' });
  }

  const rawPath = String(req.query?.path || '').trim();
  const isStoragePath = /^certs\/[0-9]{4}\/[a-zA-Z0-9._-]{6,100}$/.test(rawPath);
  const isKvPath = /^qal_certfile_[a-zA-Z0-9_-]{6,64}$/.test(rawPath);

  if (!isStoragePath && !isKvPath) {
    return res.status(400).json({ error: 'Noto‘g‘ri fayl manzili.' });
  }

  // Maxfiylik tekshiruvi: Faqat Admin vs Hamma
  const adminSession = verifySessionCookie(req);
  if (!adminSession) {
    const mainState = await kvGetValue(supabaseUrl, serviceKey, MAIN_KEY);
    const privacyMode = mainState && mainState.certPrivacyMode === 'public' ? 'public' : 'admin_only';
    if (privacyMode !== 'public') {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(403).json({
        error: 'Sertifikat nusxasini ko‘rish faqat ma’muriyat (Admin) uchun ruxsat etilgan.'
      });
    }
  }

  const cleanBase = supabaseUrl.replace(/\/$/, '');
  const requestedName = String(req.query?.name || '').replace(/[^a-zA-Z0-9._\-\s]/g, '').trim().slice(0, 100);
  const isDownload = req.query?.dl === '1';

  // A) KV zaxira fayl
  if (isKvPath) {
    const item = await kvGetValue(supabaseUrl, serviceKey, rawPath);
    if (!item || !item.base64) {
      return res.status(404).json({ error: 'Sertifikat fayli topilmadi.' });
    }
    const buf = Buffer.from(item.base64, 'base64');
    const mime = item.mimeType || 'application/pdf';
    const fname = requestedName || item.fileName || 'sertifikat';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Disposition', `${isDownload ? 'attachment' : 'inline'}; filename="${fname}"`);
    return res.status(200).send(buf);
  }

  // B) Supabase Storage (qal-certificates)
  try {
    const storageUrl = `${cleanBase}/storage/v1/object/${CERT_BUCKET}/${rawPath}`;
    const stRes = await fetch(storageUrl, {
      method: 'GET',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`
      }
    });
    if (!stRes.ok) {
      return res.status(404).json({ error: 'Sertifikat fayli ombordan topilmadi.' });
    }
    const arrBuf = await stRes.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    const mime = stRes.headers.get('content-type') || guessMimeFromPath(rawPath);
    const fallbackName = rawPath.split('/').pop() || 'sertifikat';
    const fname = requestedName || fallbackName;
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Disposition', `${isDownload ? 'attachment' : 'inline'}; filename="${fname}"`);
    return res.status(200).send(buf);
  } catch (e) {
    return res.status(500).json({ error: 'Faylni yuklab olishda server xatoligi yuz berdi.' });
  }
}
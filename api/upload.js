import crypto from 'crypto';

const KV_TABLE = 'qal_kv_store';
const MEDIA_BUCKET = 'qal-media';
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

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

async function kvGetMedia(supabaseUrl, serviceKey, keyName) {
  const baseUrl = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(keyName)}`;
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json'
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

async function kvSaveMedia(supabaseUrl, serviceKey, keyName, valueObj) {
  const cleanBase = supabaseUrl.replace(/\/$/, '');
  const postUrl = `${cleanBase}/rest/v1/${KV_TABLE}?on_conflict=key`;
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates,return=representation'
  };
  try {
    const res = await fetch(postUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ key: keyName, value: valueObj })
    });
    return res.ok;
  } catch (e) {
    return false;
  }
}

export default async function handler(req, res) {
  const { url: supabaseUrl, key: serviceKey } = getSupabaseCreds();

  // 1. GET ?media=qal_media_... (Faqat media kalitlarini xavfsiz uzatish)
  if (req.method === 'GET') {
    const mediaKey = String(req.query?.media || '').trim();
    if (!/^qal_media_[a-zA-Z0-9_-]{6,64}$/.test(mediaKey)) {
      return res.status(400).json({ error: 'Noto‘g‘ri media kaliti.' });
    }
    if (!supabaseUrl || !serviceKey) {
      return res.status(404).json({ error: 'Media bazasi sozlanmagan.' });
    }
    const item = await kvGetMedia(supabaseUrl, serviceKey, mediaKey);
    if (!item || !item.base64) {
      return res.status(404).json({ error: 'Rasm topilmadi.' });
    }
    const buf = Buffer.from(item.base64, 'base64');
    res.setHeader('Content-Type', item.mimeType || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.status(200).send(buf);
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  // 2. POST — 189.0 Ball Sohibi rasmini yuklash (Faqat Admin)
  if (req.method === 'POST') {
    const adminSession = verifySessionCookie(req);
    if (!adminSession) {
      return res.status(401).json({ error: 'Ruxsat yo‘q. Admin sifatida tizimga kiring.' });
    }

    if (!supabaseUrl || !serviceKey) {
      return res.status(500).json({ error: 'Supabase ulanishi topilmadi.' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const kind = String(body.kind || 'champion_photo');
    if (kind !== 'champion_photo') {
      return res.status(400).json({ error: 'Qo‘llab-quvvatlanmaydigan yuklash turi.' });
    }

    const rawDataUrl = String(body.dataUrl || '').trim();
    const match = rawDataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return res.status(400).json({ error: 'Faqat JPG, PNG yoki WEBP rasm yuklash mumkin.' });
    }

    const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
    const ext = ALLOWED_IMAGE_MIME[mimeType] || 'jpg';
    const base64Body = match[2];
    const fileBuffer = Buffer.from(base64Body, 'base64');

    if (!fileBuffer.length || fileBuffer.length > MAX_IMAGE_BYTES) {
      return res.status(400).json({ error: 'Rasm hajmi 2 MB dan oshmasligi kerak.' });
    }

    const rand = crypto.randomBytes(6).toString('hex');
    const storagePath = `champions/${Date.now()}-${rand}.${ext}`;
    const cleanBase = supabaseUrl.replace(/\/$/, '');

    // A) Asosiy oqim: Supabase Storage (qal-media) ga yuklash
    try {
      const uploadUrl = `${cleanBase}/storage/v1/object/${MEDIA_BUCKET}/${storagePath}`;
      const upRes = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': mimeType,
          'x-upsert': 'true'
        },
        body: fileBuffer
      });

      if (upRes.ok) {
        const publicUrl = `${cleanBase}/storage/v1/object/public/${MEDIA_BUCKET}/${storagePath}`;
        return res.status(200).json({
          ok: true,
          storage: 'supabase_storage',
          bucket: MEDIA_BUCKET,
          storagePath,
          url: publicUrl,
          sizeBytes: fileBuffer.length
        });
      }
    } catch (e) {}

    // B) Zaxira oqim: siqilgan kichik rasmni alohida qal_media_ kalitida saqlash (asosiy baza og'irlashmaydi)
    if (fileBuffer.length <= 350 * 1024) {
      const mediaKey = `qal_media_${Date.now()}_${rand}`;
      const saved = await kvSaveMedia(supabaseUrl, serviceKey, mediaKey, {
        mimeType,
        base64: base64Body,
        createdAt: new Date().toISOString()
      });
      if (saved) {
        return res.status(200).json({
          ok: true,
          storage: 'kv_media',
          bucket: 'qal_kv_store',
          storagePath: mediaKey,
          url: `/api/upload?media=${encodeURIComponent(mediaKey)}`,
          sizeBytes: fileBuffer.length
        });
      }
    }

    return res.status(500).json({
      error: 'Rasmni saqlashda xatolik yuz berdi. Supabase qal-media omborini tekshiring.'
    });
  }

  return res.status(405).json({ error: 'Method Not Allowed' });
}
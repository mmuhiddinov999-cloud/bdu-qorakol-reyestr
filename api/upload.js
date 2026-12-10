import crypto from 'crypto';

const KV_TABLE = 'qal_kv_store';
const MEDIA_BUCKET = 'qal-media';
const CERT_BUCKET = 'qal-certificates';
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_CERT_BYTES = Math.floor(3.5 * 1024 * 1024);

const ALLOWED_IMAGE_MIME = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

const ALLOWED_CERT_MIME = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

if (!globalThis.__QAL_UPLOAD_RL__) {
  globalThis.__QAL_UPLOAD_RL__ = new Map();
}

function checkGuestRateLimit(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const maxUploads = 25;
  const arr = (globalThis.__QAL_UPLOAD_RL__.get(ip) || []).filter((t) => now - t < windowMs);
  if (arr.length >= maxUploads) return false;
  arr.push(now);
  globalThis.__QAL_UPLOAD_RL__.set(ip, arr);
  return true;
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

  // 1. GET ?media=qal_media_... (189.0 galereya rasmlari uchun ochiq media uzatish)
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

  if (req.method === 'POST') {
    if (!supabaseUrl || !serviceKey) {
      return res.status(500).json({ error: 'Supabase ulanishi topilmadi.' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const kind = String(body.kind || 'champion_photo');
    const adminSession = verifySessionCookie(req);
    const cleanBase = supabaseUrl.replace(/\/$/, '');

    // A) 189.0 Ball Sohibi rasmini yuklash (Faqat Admin)
    if (kind === 'champion_photo') {
      if (!adminSession) {
        return res.status(401).json({ error: 'Ruxsat yo‘q. Admin sifatida tizimga kiring.' });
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

    // B) Sertifikat PDF yoki Rasm nusxasini yuklash (Admin ham, Moderatsiya uchun mehmon ham)
    if (kind === 'certificate_file') {
      if (!adminSession && !checkGuestRateLimit(req)) {
        return res.status(429).json({
          error: 'Juda ko‘p fayl yuklandi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.'
        });
      }

      const rawDataUrl = String(body.dataUrl || '').trim();
      const match = rawDataUrl.match(
        /^data:(application\/pdf|image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/
      );
      if (!match) {
        return res.status(400).json({
          error: 'Faqat PDF, JPG, PNG yoki WEBP formatidagi sertifikat fayli yuklanadi.'
        });
      }

      const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
      const ext = ALLOWED_CERT_MIME[mimeType] || 'pdf';
      const base64Body = match[2];
      const fileBuffer = Buffer.from(base64Body, 'base64');

      if (!fileBuffer.length || fileBuffer.length > MAX_CERT_BYTES) {
        return res.status(400).json({
          error: 'Sertifikat fayli hajmi 3.5 MB dan oshmasligi kerak.'
        });
      }

      const rawName = String(body.fileName || `sertifikat.${ext}`).trim();
      const safeOriginalName = rawName.replace(/[^a-zA-Z0-9._\-\s]/g, '').slice(0, 120) || `sertifikat.${ext}`;
      const yearFolder = new Date().getUTCFullYear();
      const rand = crypto.randomBytes(6).toString('hex');
      const storagePath = `certs/${yearFolder}/${Date.now()}-${rand}.${ext}`;

      // 1-oqim: Supabase Storage (qal-certificates)
      try {
        const uploadUrl = `${cleanBase}/storage/v1/object/${CERT_BUCKET}/${storagePath}`;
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
          return res.status(200).json({
            ok: true,
            storage: 'supabase_storage',
            bucket: CERT_BUCKET,
            filePath: storagePath,
            fileName: safeOriginalName,
            fileMime: mimeType,
            fileSize: fileBuffer.length,
            url: `/api/file?path=${encodeURIComponent(storagePath)}`
          });
        }
      } catch (e) {}

      // 2-oqim: Zaxira saqlash (700 KB gacha alohida KV kalitda — asosiy baza og'irlashmaydi)
      if (fileBuffer.length <= 700 * 1024) {
        const certKey = `qal_certfile_${Date.now()}_${rand}`;
        const saved = await kvSaveMedia(supabaseUrl, serviceKey, certKey, {
          mimeType,
          fileName: safeOriginalName,
          base64: base64Body,
          createdAt: new Date().toISOString()
        });
        if (saved) {
          return res.status(200).json({
            ok: true,
            storage: 'kv_cert',
            bucket: 'qal_kv_store',
            filePath: certKey,
            fileName: safeOriginalName,
            fileMime: mimeType,
            fileSize: fileBuffer.length,
            url: `/api/file?path=${encodeURIComponent(certKey)}`
          });
        }
      }

      return res.status(500).json({
        error: 'Sertifikat faylini saqlashda xatolik yuz berdi. Supabase qal-certificates omborini tekshiring.'
      });
    }

    return res.status(400).json({ error: 'Qo‘llab-quvvatlanmaydigan yuklash turi.' });
  }

  return res.status(405).json({ error: 'Method Not Allowed' });
}
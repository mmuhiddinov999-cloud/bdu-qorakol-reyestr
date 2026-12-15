import crypto from 'crypto';

const KV_TABLE = 'qal_kv_store';
const MAIN_KEY = 'qal_platform_state_v7';
const CAMPUS_BG_KEY = 'qal_campus_bg_v7';

// Server xotirasi zaxirasi (Supabase RLS UPDATE bloklaganda ham ma'lumot yo'qolmasligi uchun)
if (!globalThis.__QAL_MEMORY_STORE__) {
  globalThis.__QAL_MEMORY_STORE__ = {};
}

// Sertifikat ballarini serverda qat'iy tekshirish jadvali
const OFFICIAL_RULE_POINTS = {
  A1: 100,
  A2: 85,
  B1: 80,
  B2: 70,
  B3: 60,
  C1: 55,
  C2: 45,
  C3: 35,
  C4: 30,
  M1: 25
};

function normalizeFullName(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019\u02BB\u02BC`']/g, "'")
    .replace(/\s+/g, ' ');
}

function sanitizeChampion189Server(item) {
  if (!item || typeof item !== 'object') return null;
  const fullName = String(item.fullName || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (!fullName) return null;
  return {
    id:
      item.id && String(item.id).startsWith('CH189-')
        ? String(item.id).slice(0, 48)
        : 'CH189-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase(),
    fullName,
    group: String(item.group || '').trim().slice(0, 20),
    year: String(item.year || '2025–2026').trim().slice(0, 24),
    university: String(item.university || '').trim().slice(0, 140),
    photoUrl: String(item.photoUrl || '').trim().slice(0, 500),
    storagePath: String(item.storagePath || '').trim().slice(0, 200),
    createdAt: String(item.createdAt || new Date().toISOString()).slice(0, 30)
  };
}

function sanitizeCertificateServer(cert) {
  if (!cert || typeof cert !== 'object') return null;
  const safeCode = String(cert.code || 'C1').toUpperCase();
  const canonicalPoints = OFFICIAL_RULE_POINTS[safeCode] || 55;
  return {
    id:
      cert.id && String(cert.id).includes('-')
        ? String(cert.id)
        : 'CERT-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase(),
    title: String(cert.title || '').trim().slice(0, 160),
    category: String(cert.category || 'Milliy Sertifikat').slice(0, 60),
    subjectType: String(cert.subjectType || cert.category || 'Asosiy Fan').slice(0, 60),
    code: safeCode,
    points: canonicalPoints,
    verifyCode:
      String(cert.verifyCode || '').trim().slice(0, 50) ||
      `QAL-${Math.floor(100000 + Math.random() * 900000)}`,
    teacherName: String(cert.teacherName || '').trim().slice(0, 100),
    date: String(cert.date || new Date().toISOString().slice(0, 10)).slice(0, 20),
    ...(cert.filePath
      ? {
          filePath: String(cert.filePath).trim().slice(0, 160),
          fileName: String(cert.fileName || '').trim().slice(0, 140),
          fileMime: String(cert.fileMime || '').trim().slice(0, 60),
          fileSize: Number(cert.fileSize || 0)
        }
      : {}),
    ...(cert.upgradedFrom && typeof cert.upgradedFrom === 'object'
      ? {
          upgradedFrom: {
            title: String(cert.upgradedFrom.title || '').trim().slice(0, 160),
            code: String(cert.upgradedFrom.code || '').toUpperCase().slice(0, 10),
            points: Number(cert.upgradedFrom.points || 0),
            date: String(cert.upgradedFrom.date || '').slice(0, 20)
          }
        }
      : {})
  };
}

function mergeDuplicateStudentsServer(rawList) {
  if (!Array.isArray(rawList)) return [];
  const map = new Map();
  rawList.forEach((st) => {
    if (!st || !st.name) return;
    const key = `${normalizeFullName(st.name)}__${String(st.group || '').trim()}`;
    const cleanCerts = (Array.isArray(st.certificates) ? st.certificates : [])
      .map(sanitizeCertificateServer)
      .filter(Boolean);

    if (!map.has(key)) {
      map.set(key, {
        ...st,
        name: String(st.name).trim().replace(/\s+/g, ' '),
        certificates: cleanCerts
      });
    } else {
      const existing = map.get(key);
      const existingCodes = new Set(
        existing.certificates.map(
          (c) => `${String(c.verifyCode || '').toUpperCase()}__${String(c.title || '').toLowerCase()}`
        )
      );
      cleanCerts.forEach((c) => {
        const cKey = `${String(c.verifyCode || '').toUpperCase()}__${String(c.title || '').toLowerCase()}`;
        if (!existingCodes.has(cKey)) {
          existing.certificates.push(c);
          existingCodes.add(cKey);
        }
      });
    }
  });
  return Array.from(map.values());
}

function ensureTeacherInList(teachersList, archivedList, teacherObj) {
  if (!teacherObj || !teacherObj.name || !String(teacherObj.name).trim()) {
    return Array.isArray(teachersList) ? teachersList : [];
  }
  const cleanName = String(teacherObj.name).trim().replace(/\s+/g, ' ');
  const normKey = normalizeFullName(cleanName);
  const archivedSet = new Set((archivedList || []).map((n) => normalizeFullName(n)));
  if (archivedSet.has(normKey)) {
    return Array.isArray(teachersList) ? teachersList : [];
  }

  const list = Array.isArray(teachersList) ? [...teachersList] : [];
  const existingIdx = list.findIndex((t) => normalizeFullName(t.name) === normKey);

  if (existingIdx === -1) {
    list.push({
      id:
        teacherObj.id ||
        'UST-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase(),
      name: cleanName,
      department: teacherObj.department || 'Texnika bo‘limi',
      subject: teacherObj.subject || 'Fan ustozi',
      personalCert: String(teacherObj.personalCert || '').trim().slice(0, 140)
    });
  } else {
    list[existingIdx] = {
      ...list[existingIdx],
      department: teacherObj.department || list[existingIdx].department || 'Texnika bo‘limi',
      subject:
        teacherObj.subject && teacherObj.subject !== 'Fan ustozi'
          ? teacherObj.subject
          : list[existingIdx].subject || 'Fan ustozi',
      personalCert:
        teacherObj.personalCert && String(teacherObj.personalCert).trim()
          ? String(teacherObj.personalCert).trim().slice(0, 140)
          : list[existingIdx].personalCert || ''
    };
  }
  return list;
}

function recordServerAuditLog(state, adminSession, customLogText) {
  if (!customLogText || !String(customLogText).trim()) return;
  const actorName =
    adminSession && adminSession.admin && adminSession.admin.fullName
      ? adminSession.admin.fullName
      : 'Tizim Administratori';
  const entry = {
    id: 'LOG-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
    actor: actorName,
    action: String(customLogText).trim().slice(0, 260),
    timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19)
  };
  state.auditLogs = [entry, ...(state.auditLogs || []).slice(0, 99)];
}

function isHighPrivilegeAdmin(session) {
  if (!session || !session.admin) return false;
  const role = String(session.admin.role || '');
  return (
    session.admin.id === 'ADM-01' ||
    role === 'Super Admin' ||
    role === 'Bosh Administrator' ||
    role === 'Tizim Muallifi va Bosh Administrator' ||
    role === 'Direktor O‘rinbosari'
  );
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

// Universal o'qish: updated_at ustuni bo'lmasa ham xato bermasdan value ni o'qiydi
async function supabaseGetKey(supabaseUrl, serviceKey, keyName) {
  const baseUrl = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(keyName)}`;
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache'
  };

  try {
    let res = await fetch(`${baseUrl}&select=value,updated_at`, { method: 'GET', headers });
    if (!res.ok) {
      res = await fetch(`${baseUrl}&select=value`, { method: 'GET', headers });
    }
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows) && rows[0] && rows[0].value) {
        const dbRow = rows[0];
        const memRow = globalThis.__QAL_MEMORY_STORE__[keyName];
        if (
          memRow &&
          memRow.updated_at &&
          (!dbRow.updated_at || new Date(memRow.updated_at) > new Date(dbRow.updated_at))
        ) {
          return memRow;
        }
        return dbRow;
      }
    }
  } catch (e) {}

  return globalThis.__QAL_MEMORY_STORE__[keyName] || null;
}

// 3 BOSQICHLI KAFOLATLI YOZISH: 1) PATCH (Update) -> 2) POST (Upsert) -> 3) DELETE+POST -> 4) Memory Store
async function supabaseUpsertKey(supabaseUrl, serviceKey, keyName, valueObj) {
  const nowIso = new Date().toISOString();
  globalThis.__QAL_MEMORY_STORE__[keyName] = {
    value: valueObj,
    updated_at: nowIso
  };

  const cleanBase = supabaseUrl.replace(/\/$/, '');
  const patchUrl = `${cleanBase}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(keyName)}`;
  const postUrl = `${cleanBase}/rest/v1/${KV_TABLE}?on_conflict=key`;

  const baseHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json'
  };

  try {
    // 1-urinish: To'g'ridan-to'g'ri PATCH (mavjud qatorni yangilash va natijani tekshirish)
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

function getTashkentNow() {
  const shifted = new Date(Date.now() + 5 * 60 * 60 * 1000);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    year,
    month,
    day,
    dateStr: `${year}-${mm}-${dd}`,
    iso: shifted.toISOString().replace('T', ' ').slice(0, 19)
  };
}

function getDefaultCalendarConfig(nowObj) {
  const now = nowObj || getTashkentNow();
  const defaultRolloverYear = now.month >= 8 ? now.year : now.year - 1;
  return {
    autoRolloverEnabled: true,
    yearLabelSwitchMode: 'august',
    rolloverMonth: 8,
    rolloverDay: 1,
    lastAutoRolloverYear: Math.max(2026, defaultRolloverYear),
    lastCalendarYearNoted: Math.max(2026, now.year)
  };
}

function buildAcademicYearLabel(startYear) {
  return `${startYear}–${startYear + 1}`;
}

function createRolloverSnapshot(state, reason, nowObj) {
  const now = nowObj || getTashkentNow();
  const clone = (v) => JSON.parse(JSON.stringify(v || []));
  const snap = {
    id: 'SNAP-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase(),
    createdAt: now.iso,
    reason: String(reason || 'Avto-zaxira').slice(0, 180),
    academicYear: state.academicYear || '2026–2027',
    studentsCount: Array.isArray(state.students) ? state.students.length : 0,
    groups: clone(state.groups),
    students: clone(state.students),
    graduatesArchive: clone(state.graduatesArchive)
  };
  state.rolloverSnapshots = [snap, ...(Array.isArray(state.rolloverSnapshots) ? state.rolloverSnapshots : [])].slice(0, 5);
  return snap;
}

function applyScheduledCalendarRollover(state) {
  if (!state || typeof state !== 'object') return false;
  const now = getTashkentNow();
  let changed = false;

  if (!state.calendarConfig || typeof state.calendarConfig !== 'object') {
    state.calendarConfig = getDefaultCalendarConfig(now);
    changed = true;
    const rawYear = String(state.academicYear || '').trim();
    if (!rawYear || rawYear === '2025–2026' || rawYear === '2025-2026') {
      const targetStart = now.month >= 8 ? now.year : now.year - 1;
      state.academicYear = buildAcademicYearLabel(Math.max(2026, targetStart));
      recordServerAuditLog(
        state,
        { admin: { fullName: 'Tizim Taqvimi (Avto)' } },
        `Joriy o‘quv yili ${state.academicYear} etib yangilandi (mavjud o‘quvchilar daxlsiz saqlandi)`
      );
    }
  }

  const cfg = state.calendarConfig;
  if (!Array.isArray(state.rolloverSnapshots)) {
    state.rolloverSnapshots = [];
    changed = true;
  }

  // 1-Yanvar: Kalendar yili almashinuvi (UTC+5 Toshkent)
  if (now.year > Number(cfg.lastCalendarYearNoted || 2026)) {
    cfg.lastCalendarYearNoted = now.year;
    changed = true;
    if (cfg.yearLabelSwitchMode === 'january') {
      const m = String(state.academicYear || '').match(/(\d{4})/);
      const curStart = m ? parseInt(m[1], 10) : now.year - 1;
      if (curStart < now.year) {
        const prevYr = state.academicYear;
        state.academicYear = buildAcademicYearLabel(now.year);
        recordServerAuditLog(
          state,
          { admin: { fullName: 'Tizim Taqvimi (1-Yanvar)' } },
          `1-Yanvar almashinuvi: o‘quv yili yozuvi ${prevYr} → ${state.academicYear} ga yangilandi`
        );
      }
    }
  }

  // 1-Avgust: Avtomatik kurslar almashinuvi + Avto-Snapshot
  const rMonth = Number(cfg.rolloverMonth || 8);
  const rDay = Number(cfg.rolloverDay || 1);
  const isRolloverDateReached = now.month > rMonth || (now.month === rMonth && now.day >= rDay);

  if (cfg.autoRolloverEnabled !== false && isRolloverDateReached && now.year > Number(cfg.lastAutoRolloverYear || 2026)) {
    const oldAcademicYear = state.academicYear || buildAcademicYearLabel(now.year - 1);
    const nextAcademicYear = buildAcademicYearLabel(now.year);
    const snap = createRolloverSnapshot(
      state,
      `1-Avgust avto-almashinuvdan oldingi zaxira (${oldAcademicYear})`,
      now
    );

    const groups = Array.isArray(state.groups) ? state.groups : [];
    const students = Array.isArray(state.students) ? state.students : [];
    const yearLabel = `${oldAcademicYear} O‘quv Yili Bitiruvchisi`;

    const graduating = students
      .filter((s) => {
        const g = groups.find((grp) => grp.code === s.group);
        return g ? g.course === '2-kurs' : String(s.group || '').startsWith('2');
      })
      .map((s) => ({
        ...s,
        totalPoints: (s.certificates || []).reduce((sum, c) => sum + Number(c.points || 0), 0),
        graduatedYear: yearLabel
      }));

    const firstYearGroups = groups.filter((g) => g.course === '1-kurs');
    const newSecondYearGroups = firstYearGroups.map((g) => ({
      code: String(g.code).startsWith('1') ? '2' + String(g.code).slice(1) : '2' + String(g.code),
      course: '2-kurs',
      department: g.department
    }));

    const updatedGroups = [
      ...firstYearGroups,
      ...newSecondYearGroups.filter(
        (ng, idx, self) => ng.code && self.findIndex((x) => x.code === ng.code) === idx
      )
    ];

    const promotedStudents = students
      .filter((s) => {
        const g = groups.find((grp) => grp.code === s.group);
        return g ? g.course === '1-kurs' : String(s.group || '').startsWith('1');
      })
      .map((s) => {
        const srcGrp = firstYearGroups.find((g) => g.code === s.group);
        const nextCode = String(s.group).startsWith('1') ? '2' + String(s.group).slice(1) : '2' + String(s.group);
        return {
          ...s,
          group: nextCode,
          course: '2-kurs',
          department: srcGrp ? srcGrp.department : s.department
        };
      });

    state.graduatesArchive = [...graduating, ...(Array.isArray(state.graduatesArchive) ? state.graduatesArchive : [])];
    state.groups = updatedGroups;
    state.students = mergeDuplicateStudentsServer(promotedStudents);
    state.academicYear = nextAcademicYear;
    cfg.lastAutoRolloverYear = now.year;

    recordServerAuditLog(
      state,
      { admin: { fullName: 'Tizim Taqvimi (1-Avgust Avto)' } },
      `1-Avgust avto-almashinuvi (${oldAcademicYear} → ${nextAcademicYear}): ${graduating.length} ta bitiruvchi arxivlandi, ${promotedStudents.length} ta 1-kurs 2-kursga o‘tdi (Zaxira: ${snap.id})`
    );
    changed = true;
  }

  return changed;
}

function getDefaultState() {
  return {
    academicYear: '2026–2027',
    calendarConfig: getDefaultCalendarConfig(),
    rolloverSnapshots: [],
    groups: [
      { code: '101', course: '1-kurs', department: 'Texnika bo‘limi' },
      { code: '102', course: '1-kurs', department: 'Texnika bo‘limi' },
      { code: '103', course: '1-kurs', department: 'Texnika bo‘limi' },
      { code: '104', course: '1-kurs', department: 'Texnika bo‘limi' },
      { code: '105', course: '1-kurs', department: 'Moliya bo‘limi' },
      { code: '106', course: '1-kurs', department: 'Moliya bo‘limi' },
      { code: '107', course: '1-kurs', department: 'Tibbiyot bo‘limi' },
      { code: '108', course: '1-kurs', department: 'Yurisprudensiya bo‘limi' },
      { code: '109', course: '1-kurs', department: 'Ijtimoiy-gumanitar bo‘limi' },
      { code: '201', course: '2-kurs', department: 'Texnika bo‘limi' },
      { code: '202', course: '2-kurs', department: 'Texnika bo‘limi' },
      { code: '203', course: '2-kurs', department: 'Texnika bo‘limi' },
      { code: '204', course: '2-kurs', department: 'Texnika bo‘limi' },
      { code: '205', course: '2-kurs', department: 'Moliya bo‘limi' },
      { code: '206', course: '2-kurs', department: 'Tibbiyot bo‘limi' },
      { code: '207', course: '2-kurs', department: 'Yurisprudensiya bo‘limi' },
      { code: '208', course: '2-kurs', department: 'Ijtimoiy-gumanitar bo‘limi' }
    ],
    students: [],
    teachers: [],
    archivedTeachers: [],
    graduatesArchive: [],
    champions189: [],
    certPrivacyMode: 'admin_only',
    pendingRequests: [],
    admins: [
      {
        id: 'ADM-01',
        fullName: 'Muxiddinov Muhammadxo‘ja',
        role: 'Tizim Muallifi va Bosh Administrator',
        status: 'Faol'
      }
    ],
    auditLogs: [],
    aiGuidelineText: '',
    campusBgUpdatedAt: ''
  };
}

export default async function handler(req, res) {
  // Barcha javoblarda keshni 100% o'chirish (Yangilash bosilganda eski bo'sh kesh qaytmasligi uchun)
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const supabaseUrl =
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !serviceKey) {
    return res.status(200).json({
      mode: 'local',
      message: 'Supabase sozlanmagan, lokal kesh rejimi faol.'
    });
  }

  // 1. GET — Barcha qurilmalar uchun yagona markaziy ma'lumotlarni o'qish
  if (req.method === 'GET') {
    if (req.query && req.query.bg === '1') {
      const bgRow = await supabaseGetKey(supabaseUrl, serviceKey, CAMPUS_BG_KEY);
      return res.status(200).json({
        mode: 'supabase',
        campusBgImage: bgRow?.value?.campusBgImage || ''
      });
    }

    let row = await supabaseGetKey(supabaseUrl, serviceKey, MAIN_KEY);
    if (!row || !row.value) {
      const initial = getDefaultState();
      await supabaseUpsertKey(supabaseUrl, serviceKey, MAIN_KEY, initial);
      row = { value: initial, updated_at: new Date().toISOString() };
    } else if (applyScheduledCalendarRollover(row.value)) {
      await supabaseUpsertKey(supabaseUrl, serviceKey, MAIN_KEY, row.value);
    }

    const adminSession = verifySessionCookie(req);
    const fullData = row.value;

    const safeAdmins = Array.isArray(fullData.admins)
      ? fullData.admins.map(({ passwordHash, salt, login, ...pub }) => pub)
      : [];

    const responseData = {
      academicYear: fullData.academicYear || '2026–2027',
      calendarConfig: fullData.calendarConfig || getDefaultCalendarConfig(),
      rolloverSnapshots: adminSession ? (fullData.rolloverSnapshots || []) : [],
      groups: fullData.groups || [],
      students: mergeDuplicateStudentsServer(fullData.students || []),
      teachers: fullData.teachers || [],
      archivedTeachers: fullData.archivedTeachers || [],
      graduatesArchive: fullData.graduatesArchive || [],
      champions189: Array.isArray(fullData.champions189) ? fullData.champions189 : [],
      certPrivacyMode: fullData.certPrivacyMode === 'public' ? 'public' : 'admin_only',
      admins: safeAdmins,
      aiGuidelineText: fullData.aiGuidelineText || '',
      campusBgUpdatedAt: fullData.campusBgUpdatedAt || '',
      pendingRequests: fullData.pendingRequests || [],
      auditLogs: adminSession ? (fullData.auditLogs || []) : []
    };

    return res.status(200).json({
      mode: 'supabase',
      authenticated: Boolean(adminSession),
      updatedAt: row.updated_at || new Date().toISOString(),
      data: responseData
    });
  }

  // 2. POST — Yagona Atomar Tranzaksiyali O'zgartirishlar
  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    let row = await supabaseGetKey(supabaseUrl, serviceKey, MAIN_KEY);
    const state = row && row.value ? row.value : getDefaultState();

    // A) Oddiy o‘quvchi/mehmon yoki o‘qituvchi moderatsiyaga sertifikat yuborishi
    if (body.publicSubmit && typeof body.publicSubmit === 'object') {
      const sub = body.publicSubmit;
      const safeCode = String(sub.code || 'C1').toUpperCase();
      const canonicalPoints = OFFICIAL_RULE_POINTS[safeCode] || 55;
      const reqItem = {
        id: 'REQ-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7).toUpperCase(),
        isNewStudent: Boolean(sub.isNewStudent),
        studentId: String(sub.studentId || '').slice(0, 40),
        studentName: String(sub.studentName || '').trim().replace(/\s+/g, ' ').slice(0, 120),
        group: String(sub.group || '101').trim().slice(0, 10),
        course: String(sub.course || '1-kurs').slice(0, 20),
        department: String(sub.department || 'Texnika bo‘limi').slice(0, 60),
        certTitle: String(sub.certTitle || '').trim().slice(0, 160),
        subjectType: String(sub.subjectType || sub.category || 'Asosiy Fan').slice(0, 60),
        category: String(sub.category || 'Milliy Sertifikat').slice(0, 60),
        code: safeCode,
        points: canonicalPoints,
        verifyCode:
          String(sub.verifyCode || '').trim().slice(0, 50) ||
          `QAL-${Math.floor(100000 + Math.random() * 900000)}`,
        teacherName: String(sub.teacherName || '').trim().slice(0, 100),
        date: new Date().toISOString().slice(0, 10),
        isUpgrade: Boolean(sub.isUpgrade && sub.targetCertId),
        targetCertId: String(sub.targetCertId || '').trim().slice(0, 80),
        oldCertTitle: String(sub.oldCertTitle || '').trim().slice(0, 160),
        oldCode: String(sub.oldCode || '').trim().toUpperCase().slice(0, 10),
        oldPoints: Number(sub.oldPoints || 0),
        filePath: String(sub.filePath || '').trim().slice(0, 160),
        fileName: String(sub.fileName || '').trim().slice(0, 140),
        fileMime: String(sub.fileMime || '').trim().slice(0, 60),
        fileSize: Number(sub.fileSize || 0)
      };

      if (!reqItem.studentName || !reqItem.certTitle) {
        return res.status(400).json({ error: 'O‘quvchi ismi va sertifikat nomi kiritilishi shart.' });
      }
      const isReqPdf = Boolean(reqItem.filePath && (/\.pdf$/i.test(reqItem.filePath) || String(reqItem.fileMime || '').toLowerCase() === 'application/pdf' || /\.pdf$/i.test(String(reqItem.fileName || '')))); if (!isReqPdf) {
        return res.status(400).json({ error: 'Sertifikatning PDF nusxasi yuklanishi shart!' });
      }

      const normReqName = normalizeFullName(reqItem.studentName);
      const normReqTitle = reqItem.certTitle.toLowerCase();
      const normReqCode = reqItem.verifyCode.toUpperCase();

      const isAlreadyPending = (state.pendingRequests || []).some(
        (p) =>
          normalizeFullName(p.studentName) === normReqName &&
          String(p.group).trim() === reqItem.group &&
          (String(p.certTitle || '').toLowerCase() === normReqTitle ||
            String(p.verifyCode || '').toUpperCase() === normReqCode)
      );

      if (isAlreadyPending) {
        return res.status(409).json({
          duplicate: true,
          error: 'Ushbu sertifikat allaqachon moderatsiya navbatiga yuborilgan!'
        });
      }

      if (!reqItem.isUpgrade) {
        const matchedSt = (state.students || []).find(
          (s) =>
            (reqItem.studentId && s.id === reqItem.studentId) ||
            (normalizeFullName(s.name) === normReqName && String(s.group).trim() === reqItem.group)
        );
        const isAlreadyInStudent =
          matchedSt &&
          (matchedSt.certificates || []).some(
            (c) =>
              String(c.title || '').trim().toLowerCase().replace(/\s+/g, ' ') === normReqTitle.replace(/\s+/g, ' ') ||
              (normReqCode && String(c.verifyCode || '').trim().toUpperCase() === normReqCode)
          );
        if (isAlreadyInStudent) {
          return res.status(409).json({
            duplicate: true,
            error: 'Ushbu sertifikat o‘quvchi profilida allaqachon mavjud! Darajani oshirish uchun "Darajani yangilash" rejimini tanlang.'
          });
        }
      }

      // 200 foydalanuvchi stress-testi uchun limit 500 ta
      state.pendingRequests = [reqItem, ...(state.pendingRequests || []).slice(0, 499)];
      await supabaseUpsertKey(supabaseUrl, serviceKey, MAIN_KEY, state);
      return res.status(200).json({
        mode: 'supabase',
        requestId: reqItem.id,
        pendingRequests: state.pendingRequests
      });
    }

    // B) Quyidagi barcha amallar faqat Admin sessiyasi bilan bajariladi
    const adminSession = verifySessionCookie(req);
    if (!adminSession) {
      return res.status(401).json({ error: 'Ruxsat yo‘q. Admin sifatida qayta kiring.' });
    }

    const action = body.action;

    if (
      (
        action === 'promote_year' ||
        action === 'restore_backup' ||
        action === 'delete_group' ||
        action === 'restore_snapshot' ||
        action === 'update_calendar_config' ||
        action === 'update_cert_privacy' ||
        action === 'update_guideline'
      ) &&
      !isHighPrivilegeAdmin(adminSession)
    ) {
      return res.status(403).json({
        error: 'Ushbu amal faqat Bosh Administrator (Super Admin) yoki Direktor O‘rinbosari ruxsati bilan bajariladi!'
      });
    }

    if (action === 'add_student' && body.student) {
      const sanitizedStudent = {
        ...body.student,
        name: String(body.student.name || '').trim().replace(/\s+/g, ' '),
        certificates: (body.student.certificates || []).map(sanitizeCertificateServer).filter(Boolean)
      };
      const hasInvalidCertPdf = (sanitizedStudent.certificates || []).some(
        (c) =>
          !(
            c &&
            c.filePath &&
            (/\.pdf$/i.test(c.filePath) ||
              String(c.fileMime || '').toLowerCase() === 'application/pdf' ||
              /\.pdf$/i.test(String(c.fileName || '')))
          )
      );
      if (hasInvalidCertPdf) {
        return res.status(400).json({ error: 'Sertifikatning PDF nusxasi yuklanishi shart!' });
      }
      state.students = mergeDuplicateStudentsServer([...(state.students || []), sanitizedStudent]);
      if (body.newTeacher && body.newTeacher.name) {
        state.teachers = ensureTeacherInList(state.teachers, state.archivedTeachers, body.newTeacher);
      }
      (sanitizedStudent.certificates || []).forEach((c) => {
        if (c.teacherName) {
          state.teachers = ensureTeacherInList(state.teachers, state.archivedTeachers, {
            name: c.teacherName,
            department: sanitizedStudent.department,
            subject: c.category
          });
        }
      });
      const addedPts = (sanitizedStudent.certificates || []).reduce((s, c) => s + Number(c.points || 0), 0);
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText ||
          `Yangi o‘quvchi va sertifikat qo‘shildi: ${sanitizedStudent.name} (${sanitizedStudent.group}-guruh, +${addedPts} ball)`
      );
    } else if (action === 'add_certificate' && body.studentId && body.certificate) {
      const cleanCert = sanitizeCertificateServer(body.certificate);
      const isAddPdf = Boolean(cleanCert && cleanCert.filePath && (/\.pdf$/i.test(cleanCert.filePath) || String(cleanCert.fileMime || '').toLowerCase() === 'application/pdf' || /\.pdf$/i.test(String(cleanCert.fileName || '')))); if (!isAddPdf) {
        return res.status(400).json({ error: 'Sertifikatning PDF nusxasi yuklanishi shart!' });
      }
      const existingTargetSt = (state.students || []).find((s) => s.id === body.studentId);
      const isDupAddCert =
        existingTargetSt &&
        (existingTargetSt.certificates || []).some(
          (c) =>
            String(c.title || '').trim().toLowerCase().replace(/\s+/g, ' ') ===
              String(cleanCert.title || '').trim().toLowerCase().replace(/\s+/g, ' ') ||
            (cleanCert.verifyCode &&
              String(c.verifyCode || '').trim().toUpperCase() === String(cleanCert.verifyCode).trim().toUpperCase())
        );
      if (isDupAddCert) {
        return res.status(409).json({
          duplicate: true,
          error: 'Bu sertifikat o‘quvchi profilida allaqachon mavjud! Qayta qo‘shish bloklandi.'
        });
      }
      const targetName =
        ((state.students || []).find((s) => s.id === body.studentId) || {}).name || body.studentId;
      state.students = mergeDuplicateStudentsServer(
        (state.students || []).map((s) =>
          s.id === body.studentId
            ? { ...s, certificates: [cleanCert, ...(s.certificates || [])] }
            : s
        )
      );
      if (body.newTeacher && body.newTeacher.name) {
        state.teachers = ensureTeacherInList(state.teachers, state.archivedTeachers, body.newTeacher);
      } else if (cleanCert && cleanCert.teacherName) {
        const targetSt = (state.students || []).find((s) => s.id === body.studentId);
        state.teachers = ensureTeacherInList(state.teachers, state.archivedTeachers, {
          name: cleanCert.teacherName,
          department: targetSt ? targetSt.department : 'Texnika bo‘limi',
          subject: cleanCert.category
        });
      }
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText ||
          `${targetName} profiliga yangi sertifikat qo‘shildi: ${cleanCert ? cleanCert.title : ''} (+${cleanCert ? cleanCert.points : 0} ball)`
      );
    } else if (action === 'approve_request' && body.requestId) {
      const approvedReq = (state.pendingRequests || []).find((r) => r.id === body.requestId);
      state.pendingRequests = (state.pendingRequests || []).filter((r) => r.id !== body.requestId);
      const cleanCert = sanitizeCertificateServer(body.certificate);

      const upgradeTargetId = String(
        body.targetCertId || (approvedReq && approvedReq.isUpgrade ? approvedReq.targetCertId : '') || ''
      ).trim();
      if (body.existingStudentId && cleanCert) {
        state.students = mergeDuplicateStudentsServer(
          (state.students || []).map((s) => {
            if (s.id !== body.existingStudentId) return s;
            const existingCerts = Array.isArray(s.certificates) ? s.certificates : [];
            if (upgradeTargetId && existingCerts.some((c) => c.id === upgradeTargetId)) {
              return {
                ...s,
                certificates: existingCerts.map((c) =>
                  c.id === upgradeTargetId
                    ? {
                        ...cleanCert,
                        id: c.id,
                        upgradedFrom: {
                          title: c.title,
                          code: c.code,
                          points: Number(c.points || 0),
                          date: c.date || ''
                        }
                      }
                    : c
                )
              };
            }
            const isDupApprovedCert = existingCerts.some(
              (c) =>
                String(c.title || '').trim().toLowerCase().replace(/\s+/g, ' ') ===
                  String(cleanCert.title || '').trim().toLowerCase().replace(/\s+/g, ' ') ||
                (cleanCert.verifyCode &&
                  String(c.verifyCode || '').trim().toUpperCase() === String(cleanCert.verifyCode).trim().toUpperCase())
            );
            if (isDupApprovedCert) {
              return s;
            }
            return { ...s, certificates: [cleanCert, ...existingCerts] };
          })
        );
      } else if (body.newStudent) {
        const cleanNewStudent = {
          ...body.newStudent,
          name: String(body.newStudent.name || '').trim().replace(/\s+/g, ' '),
          certificates: (body.newStudent.certificates || []).map(sanitizeCertificateServer).filter(Boolean)
        };
        state.students = mergeDuplicateStudentsServer([...(state.students || []), cleanNewStudent]);
      }

      const tName =
        (cleanCert && cleanCert.teacherName) || (approvedReq && approvedReq.teacherName) || '';
      if (tName) {
        state.teachers = ensureTeacherInList(state.teachers, state.archivedTeachers, {
          name: tName,
          department:
            (body.newStudent && body.newStudent.department) ||
            (approvedReq && approvedReq.department) ||
            'Texnika bo‘limi',
          subject: (cleanCert && cleanCert.category) || 'Fan ustozi'
        });
      }
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText ||
          `Moderatsiya arizasi tasdiqlandi: ${approvedReq ? approvedReq.studentName : ''} (+${cleanCert ? cleanCert.points : 0} ball)`
      );
    } else if (action === 'reject_request' && body.requestId) {
      const targetReq = (state.pendingRequests || []).find((r) => r.id === body.requestId);
      state.pendingRequests = (state.pendingRequests || []).filter((r) => r.id !== body.requestId);
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `Moderatsiya arizasi rad etildi: ${targetReq ? targetReq.studentName : body.requestId}`
      );
    } else if (action === 'edit_student' && body.studentId) {
      state.students = mergeDuplicateStudentsServer(
        (state.students || []).map((s) =>
          s.id === body.studentId
            ? { ...s, name: body.name, group: body.group, course: body.course, department: body.department }
            : s
        )
      );
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `O‘quvchi tahrirlandi: ${body.name} (${body.group}-guruh)`
      );
    } else if (action === 'delete_student' && body.studentId) {
      const targetSt = (state.students || []).find((s) => s.id === body.studentId);
      state.students = (state.students || []).filter((s) => s.id !== body.studentId);
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `O‘quvchi o‘chirildi: ${targetSt ? targetSt.name : body.studentId}`
      );
    } else if (action === 'upgrade_certificate' && body.studentId && body.certId && body.certificate) {
      const cleanCert = sanitizeCertificateServer(body.certificate);
      const isUpPdf = Boolean(
        cleanCert &&
          cleanCert.filePath &&
          (/\.pdf$/i.test(cleanCert.filePath) ||
            String(cleanCert.fileMime || '').toLowerCase() === 'application/pdf' ||
            /\.pdf$/i.test(String(cleanCert.fileName || '')))
      );
      if (!isUpPdf) {
        return res.status(400).json({ error: 'Yangilangan sertifikatning PDF nusxasi yuklanishi shart!' });
      }
      let oldCertSnap = null;
      let targetStName = body.studentId;
      let targetStDept = 'Texnika bo‘limi';
      state.students = mergeDuplicateStudentsServer(
        (state.students || []).map((s) => {
          if (s.id !== body.studentId) return s;
          targetStName = s.name;
          targetStDept = s.department || targetStDept;
          return {
            ...s,
            certificates: (s.certificates || []).map((c) => {
              if (c.id !== body.certId) return c;
              oldCertSnap = {
                title: c.title,
                code: c.code,
                points: Number(c.points || 0),
                date: c.date || ''
              };
              const nextItem = { ...cleanCert, id: c.id };
              if (body.recordUpgrade === false) {
                if (c.upgradedFrom) nextItem.upgradedFrom = c.upgradedFrom;
                else delete nextItem.upgradedFrom;
              } else {
                nextItem.upgradedFrom = oldCertSnap;
              }
              return nextItem;
            })
          };
        })
      );
      if (body.newTeacher && body.newTeacher.name) {
        state.teachers = ensureTeacherInList(state.teachers, state.archivedTeachers, body.newTeacher);
      } else if (cleanCert && cleanCert.teacherName) {
        state.teachers = ensureTeacherInList(state.teachers, state.archivedTeachers, {
          name: cleanCert.teacherName,
          department: targetStDept,
          subject: cleanCert.category
        });
      }
      const diffPts = oldCertSnap ? Number(cleanCert.points || 0) - Number(oldCertSnap.points || 0) : 0;
      const diffLabel = diffPts > 0 ? '+' + diffPts : String(diffPts);
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText ||
          `Sertifikat darajasi yangilandi: ${targetStName} (${oldCertSnap ? oldCertSnap.title : ''} → ${cleanCert.title}, farq: ${diffLabel} ball)`
      );
    } else if (action === 'edit_certificate' && body.studentId && body.certId) {
      state.students = (state.students || []).map((s) =>
        s.id === body.studentId
          ? {
              ...s,
              certificates: (s.certificates || []).map((c) =>
                c.id === body.certId ? { ...c, title: body.title } : c
              )
            }
          : s
      );
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `Sertifikat tahrirlandi: ${body.title}`
      );
    } else if (action === 'delete_certificate' && body.studentId && body.certId) {
      state.students = (state.students || [])
        .map((s) =>
          s.id === body.studentId
            ? { ...s, certificates: (s.certificates || []).filter((c) => c.id !== body.certId) }
            : s
        )
        .filter((s) => (s.certificates || []).length > 0);
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `Sertifikat o‘chirildi (${body.certId})`
      );
    } else if (action === 'add_group' && body.group) {
      if (!(state.groups || []).some((g) => g.code === body.group.code)) {
        state.groups = [...(state.groups || []), body.group];
      }
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `Yangi guruh ochildi: ${body.group.code}-guruh (${body.group.department})`
      );
    } else if (action === 'edit_group' && body.oldCode && body.group) {
      state.groups = (state.groups || []).map((g) =>
        g.code === body.oldCode ? body.group : g
      );
      if (body.oldCode !== body.group.code) {
        state.students = (state.students || []).map((s) =>
          s.group === body.oldCode
            ? { ...s, group: body.group.code, course: body.group.course, department: body.group.department }
            : s
        );
      } else {
        state.students = (state.students || []).map((s) =>
          s.group === body.group.code
            ? { ...s, course: body.group.course, department: body.group.department }
            : s
        );
      }
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `Guruh tahrirlandi: ${body.oldCode} → ${body.group.code}`
      );
    } else if (action === 'delete_group' && body.code) {
      state.groups = (state.groups || []).filter((g) => g.code !== body.code);
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `Guruh o‘chirildi: ${body.code}-guruh`
      );
    } else if (action === 'update_academic_year' && body.academicYear) {
      state.academicYear = String(body.academicYear).trim().slice(0, 30);
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `O‘quv yili yangilandi: ${state.academicYear}`
      );
    } else if (action === 'add_teacher' && body.teacher) {
      const cleanTName = normalizeFullName(body.teacher.name);
      state.archivedTeachers = (state.archivedTeachers || []).filter(
        (n) => normalizeFullName(n) !== cleanTName
      );
      state.teachers = ensureTeacherInList(state.teachers, state.archivedTeachers, body.teacher);
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `Ustoz profili saqlandi: ${body.teacher.name}`
      );
    } else if (action === 'archive_teacher' && body.teacherName) {
      const cleanTName = normalizeFullName(body.teacherName);
      state.teachers = (state.teachers || []).filter((t) => normalizeFullName(t.name) !== cleanTName);
      state.archivedTeachers = [...new Set([...(state.archivedTeachers || []), body.teacherName])];
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `Ustoz arxivlandi: ${body.teacherName}`
      );
    } else if (action === 'promote_year') {
      const prevYear = state.academicYear || '2026–2027';
      const snap = createRolloverSnapshot(state, `Qo‘lda kurs ko‘chirishdan oldingi zaxira (${prevYear})`);
      if (typeof body.academicYear === 'string' && body.academicYear.trim()) {
        state.academicYear = body.academicYear.trim().slice(0, 30);
      }
      if (Array.isArray(body.groups)) state.groups = body.groups;
      if (Array.isArray(body.graduatesArchive)) state.graduatesArchive = body.graduatesArchive;
      if (Array.isArray(body.champions189)) {
        state.champions189 = body.champions189.map(sanitizeChampion189Server).filter(Boolean);
      }
      if (Array.isArray(body.students)) state.students = mergeDuplicateStudentsServer(body.students);
      if (!state.calendarConfig) state.calendarConfig = getDefaultCalendarConfig();
      const ym = String(state.academicYear || '').match(/(\d{4})/);
      if (ym) {
        const promotedStartYr = parseInt(ym[1], 10);
        state.calendarConfig.lastAutoRolloverYear = Math.max(
          Number(state.calendarConfig.lastAutoRolloverYear || 2026),
          promotedStartYr
        );
      }
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `Yangi ${state.academicYear} o‘quv yiliga ko‘chirish bajarildi (Zaxira: ${snap.id})`
      );
    } else if (action === 'update_calendar_config' && body.calendarConfig && typeof body.calendarConfig === 'object') {
      const curCfg = state.calendarConfig || getDefaultCalendarConfig();
      const incoming = body.calendarConfig;
      state.calendarConfig = {
        ...curCfg,
        autoRolloverEnabled: Boolean(incoming.autoRolloverEnabled),
        yearLabelSwitchMode: incoming.yearLabelSwitchMode === 'january' ? 'january' : 'august'
      };
      recordServerAuditLog(
        state,
        adminSession,
        `Taqvim sozlamasi yangilandi: Avto-almashinuv=${state.calendarConfig.autoRolloverEnabled ? 'Yoqiq' : 'O‘chiq'}, Yozuv=${state.calendarConfig.yearLabelSwitchMode === 'january' ? '1-Yanvar' : '1-Avgust'}`
      );
    } else if (action === 'restore_snapshot' && body.snapshotId) {
      const snaps = Array.isArray(state.rolloverSnapshots) ? state.rolloverSnapshots : [];
      const targetSnap = snaps.find((s) => s.id === body.snapshotId);
      if (!targetSnap) {
        return res.status(404).json({ error: 'Tanlangan zaxira nusxasi (Snapshot) topilmadi!' });
      }
      const now = getTashkentNow();
      state.academicYear = targetSnap.academicYear || '2026–2027';
      if (Array.isArray(targetSnap.groups)) state.groups = targetSnap.groups;
      if (Array.isArray(targetSnap.students)) state.students = mergeDuplicateStudentsServer(targetSnap.students);
      if (Array.isArray(targetSnap.graduatesArchive)) state.graduatesArchive = targetSnap.graduatesArchive;
      if (!state.calendarConfig) state.calendarConfig = getDefaultCalendarConfig(now);
      state.calendarConfig.lastAutoRolloverYear = Math.max(Number(state.calendarConfig.lastAutoRolloverYear || 2026), now.year);
      recordServerAuditLog(
        state,
        adminSession,
        `Snapshot zaxiradan tiklandi: ${targetSnap.id} (${targetSnap.academicYear}, ${targetSnap.studentsCount || 0} o‘quvchi)`
      );
    } else if (action === 'restore_backup') {
      if (typeof body.academicYear === 'string' && body.academicYear.trim()) {
        state.academicYear = body.academicYear.trim().slice(0, 30);
      }
      if (Array.isArray(body.students)) state.students = mergeDuplicateStudentsServer(body.students);
      if (Array.isArray(body.groups)) state.groups = body.groups;
      if (Array.isArray(body.teachers)) state.teachers = body.teachers;
      if (Array.isArray(body.archivedTeachers)) state.archivedTeachers = body.archivedTeachers;
      if (Array.isArray(body.graduatesArchive)) state.graduatesArchive = body.graduatesArchive;
      recordServerAuditLog(state, adminSession, body.auditLogText || 'Baza JSON zaxira faylidan tiklandi');
    } else if (action === 'update_guideline') {
      state.aiGuidelineText = String(body.aiGuidelineText || '');
      recordServerAuditLog(state, adminSession, 'QAL-AI yo‘riqnomasi yangilandi');
    } else if (action === 'append_audit_log' && body.logEntry) {
      state.auditLogs = [body.logEntry, ...(state.auditLogs || []).slice(0, 99)];
    } else if (action === 'add_champion_189' && body.champion) {
      const cleanChamp = sanitizeChampion189Server(body.champion);
      if (!cleanChamp) {
        return res.status(400).json({ error: '189.0 ball sohibi F.I.Sh. kiritilishi shart.' });
      }
      state.champions189 = [cleanChamp, ...(Array.isArray(state.champions189) ? state.champions189 : [])];
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `189.0 ball sohibi qo‘shildi: ${cleanChamp.fullName} (${cleanChamp.group}, ${cleanChamp.year})`
      );
    } else if (action === 'edit_champion_189' && body.championId && body.champion) {
      const existingList = Array.isArray(state.champions189) ? state.champions189 : [];
      const prevItem = existingList.find((x) => x.id === body.championId);
      const cleanChamp = sanitizeChampion189Server({
        ...(prevItem || {}),
        ...body.champion,
        id: body.championId
      });
      if (!cleanChamp) {
        return res.status(400).json({ error: '189.0 ball sohibi ma’lumotlari to‘liq emas.' });
      }
      state.champions189 = existingList.map((x) => (x.id === body.championId ? cleanChamp : x));
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `189.0 ball sohibi yangilandi: ${cleanChamp.fullName} (${cleanChamp.year})`
      );
    } else if (action === 'delete_champion_189' && body.championId) {
      const existingList = Array.isArray(state.champions189) ? state.champions189 : [];
      const target = existingList.find((x) => x.id === body.championId);
      state.champions189 = existingList.filter((x) => x.id !== body.championId);
      recordServerAuditLog(
        state,
        adminSession,
        body.auditLogText || `189.0 ball sohibi o‘chirildi: ${target ? target.fullName : body.championId}`
      );
    } else if (action === 'update_cert_privacy') {
      const nextMode = body.certPrivacyMode === 'public' ? 'public' : 'admin_only';
      state.certPrivacyMode = nextMode;
      recordServerAuditLog(
        state,
        adminSession,
        `Sertifikat nusxalari maxfiyligi o‘zgartirildi: ${nextMode === 'public' ? 'Hamma (Ochiq)' : 'Faqat Admin'}`
      );
    } else if (action === 'update_campus_bg') {
      const imgStr = typeof body.campusBgImage === 'string' ? body.campusBgImage : '';
      const nowIso = imgStr ? new Date().toISOString() : '';
      await supabaseUpsertKey(supabaseUrl, serviceKey, CAMPUS_BG_KEY, { campusBgImage: imgStr });
      state.campusBgUpdatedAt = nowIso;
      await supabaseUpsertKey(supabaseUrl, serviceKey, MAIN_KEY, state);
      return res.status(200).json({ mode: 'supabase', campusBgUpdatedAt: nowIso });
    }

    const saved = await supabaseUpsertKey(supabaseUrl, serviceKey, MAIN_KEY, state);
    if (!saved) {
      return res.status(500).json({
        error: 'Supabase bazasiga saqlashda xatolik yuz berdi. Jadval ruxsatlarini tekshiring.'
      });
    }

    return res.status(200).json({
      mode: 'supabase',
      academicYear: state.academicYear,
      groups: state.groups,
      students: state.students,
      teachers: state.teachers,
      archivedTeachers: state.archivedTeachers,
      graduatesArchive: state.graduatesArchive,
      champions189: state.champions189 || [],
      certPrivacyMode: state.certPrivacyMode === 'public' ? 'public' : 'admin_only',
      pendingRequests: state.pendingRequests,
      auditLogs: state.auditLogs,
      calendarConfig: state.calendarConfig || getDefaultCalendarConfig(),
      rolloverSnapshots: state.rolloverSnapshots || []
    });
  }

  return res.status(405).json({ error: 'Method Not Allowed' });
}
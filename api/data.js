import crypto from 'crypto';

const KV_TABLE = 'qal_kv_store';
const MAIN_KEY = 'qal_platform_state_v7';
const CAMPUS_BG_KEY = 'qal_campus_bg_v7';

// Sertifikat ballarini serverda qat'iy tekshirish jadvali
const OFFICIAL_RULE_POINTS = {
  A1: 100,
  A2: 85,
  B1: 80,
  B2: 70,
  C1: 55,
  C2: 45,
  C3: 35,
  M1: 25
};

function verifySessionCookie(req) {
  const cookieHeader = req.headers?.cookie || '';
  const match = cookieHeader.match(/(?:^|;\s*)qal_admin_session=([^;]+)/);
  if (!match) return null;
  try {
    const rawToken = decodeURIComponent(match[1]);
    const [payloadB64, sig] = rawToken.split('.');
    if (!payloadB64 || !sig) return null;
    const secret = process.env.ADMIN_SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || 'qal_default_secret_2026';
    const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
    if (sig !== expectedSig) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

async function supabaseGetKey(supabaseUrl, serviceKey, keyName) {
  const url = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(keyName)}&select=value,updated_at`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json'
    }
  });
  if (!res.ok) return null;
  const rows = await res.json();
  return rows && rows[0] ? rows[0] : null;
}

async function supabaseUpsertKey(supabaseUrl, serviceKey, keyName, valueObj) {
  const url = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/${KV_TABLE}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation'
    },
    body: JSON.stringify({
      key: keyName,
      value: valueObj,
      updated_at: new Date().toISOString()
    })
  });
  return res.ok;
}

function getDefaultState() {
  return {
    academicYear: '2025–2026',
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
    pendingRequests: [],
    admins: [
      {
        id: 'ADM-01',
        fullName: 'Muxiddinov Muhammadxo‘ja',
        role: 'Bosh Administrator',
        status: 'Faol'
      }
    ],
    auditLogs: [],
    aiGuidelineText: '',
    campusBgUpdatedAt: ''
  };
}

export default async function handler(req, res) {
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
      missingUrl: !supabaseUrl,
      missingKey: !serviceKey,
      message: 'Supabase sozlanmagan, lokal kesh rejimi faol.'
    });
  }

  // 1. GET — Barcha foydalanuvchilar uchun markaziy bazani o‘qish
  if (req.method === 'GET') {
    if (req.query?.resource === 'campus_bg') {
      const bgRow = await supabaseGetKey(supabaseUrl, serviceKey, CAMPUS_BG_KEY);
      const imgData = bgRow?.value?.campusBgImage || '';
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      return res.status(200).json({ campusBgImage: imgData, updatedAt: bgRow?.updated_at || '' });
    }

    const row = await supabaseGetKey(supabaseUrl, serviceKey, MAIN_KEY);
    const state = { ...getDefaultState(), ...(row?.value || {}) };
    const adminSession = verifySessionCookie(req);

    // Oddiy mehmonlarga moderatsiya navbati va audit loglarni yubormaslik
    const safeAdmins = (state.admins || []).map(({ passwordHash, salt, login, ...pub }) => pub);
    const responseData = {
      academicYear: state.academicYear || '2025–2026',
      groups: state.groups,
      students: state.students,
      teachers: state.teachers,
      archivedTeachers: state.archivedTeachers,
      graduatesArchive: state.graduatesArchive,
      admins: safeAdmins,
      aiGuidelineText: state.aiGuidelineText,
      campusBgUpdatedAt: state.campusBgUpdatedAt || '',
      pendingRequests: adminSession ? state.pendingRequests : [],
      auditLogs: adminSession ? state.auditLogs : []
    };

    return res.status(200).json({ mode: 'supabase', data: responseData });
  }

  // 2. POST — Yangi ma'lumot qo‘shish yoki tahrirlash
  if (req.method === 'POST') {
    const body = req.body || {};
    const row = await supabaseGetKey(supabaseUrl, serviceKey, MAIN_KEY);
    const state = { ...getDefaultState(), ...(row?.value || {}) };

    // A) Oddiy o‘quvchi/mehmon moderatsiyaga sertifikat yuborishi
    if (body.publicSubmit && typeof body.publicSubmit === 'object') {
      const sub = body.publicSubmit;
      const safeCode = String(sub.code || 'C1').toUpperCase();
      const canonicalPoints = OFFICIAL_RULE_POINTS[safeCode] || 55;
      const reqItem = {
        id: 'REQ-' + Date.now() + '-' + Math.random().toString(36).substring(2, 5).toUpperCase(),
        isNewStudent: Boolean(sub.isNewStudent),
        studentId: String(sub.studentId || '').slice(0, 40),
        studentName: String(sub.studentName || '').trim().slice(0, 120),
        group: String(sub.group || '101').trim().slice(0, 10),
        course: String(sub.course || '1-kurs').slice(0, 20),
        department: String(sub.department || 'Texnika bo‘limi').slice(0, 60),
        certTitle: String(sub.certTitle || '').trim().slice(0, 160),
        category: String(sub.category || 'Milliy Sertifikat').slice(0, 60),
        code: safeCode,
        points: canonicalPoints,
        verifyCode: String(sub.verifyCode || '').trim().slice(0, 50),
        teacherName: String(sub.teacherName || '').trim().slice(0, 100),
        date: new Date().toISOString().slice(0, 10)
      };

      if (!reqItem.studentName || !reqItem.certTitle) {
        return res.status(400).json({ error: 'O‘quvchi ismi va sertifikat nomi kiritilishi shart.' });
      }

      state.pendingRequests = [reqItem, ...(state.pendingRequests || []).slice(0, 199)];
      await supabaseUpsertKey(supabaseUrl, serviceKey, MAIN_KEY, state);
      return res.status(200).json({ mode: 'supabase', requestId: reqItem.id });
    }

    // B) Quyidagi barcha amallar faqat Admin sessiyasi bilan bajariladi
    const adminSession = verifySessionCookie(req);
    if (!adminSession) {
      return res.status(401).json({ error: 'Ruxsat yo‘q. Admin sifatida qayta kiring.' });
    }

    const action = body.action;

    if (action === 'add_student' && body.student) {
      state.students = [...(state.students || []), body.student];
      if (body.newTeacher && body.newTeacher.name) {
        state.teachers = [...(state.teachers || []), body.newTeacher];
      }
    } else if (action === 'add_certificate' && body.studentId && body.certificate) {
      state.students = (state.students || []).map((s) =>
        s.id === body.studentId
          ? { ...s, certificates: [body.certificate, ...(s.certificates || [])] }
          : s
      );
      if (body.newTeacher && body.newTeacher.name) {
        state.teachers = [...(state.teachers || []), body.newTeacher];
      }
    } else if (action === 'approve_request' && body.requestId) {
      state.pendingRequests = (state.pendingRequests || []).filter((r) => r.id !== body.requestId);
      if (body.existingStudentId && body.certificate) {
        state.students = (state.students || []).map((s) =>
          s.id === body.existingStudentId
            ? { ...s, certificates: [body.certificate, ...(s.certificates || [])] }
            : s
        );
      } else if (body.newStudent) {
        state.students = [...(state.students || []), body.newStudent];
      }
    } else if (action === 'reject_request' && body.requestId) {
      state.pendingRequests = (state.pendingRequests || []).filter((r) => r.id !== body.requestId);
    } else if (action === 'edit_student' && body.studentId) {
      state.students = (state.students || []).map((s) =>
        s.id === body.studentId
          ? { ...s, name: body.name, group: body.group, course: body.course, department: body.department }
          : s
      );
    } else if (action === 'delete_student' && body.studentId) {
      state.students = (state.students || []).filter((s) => s.id !== body.studentId);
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
    } else if (action === 'delete_certificate' && body.studentId && body.certId) {
      state.students = (state.students || []).map((s) =>
        s.id === body.studentId
          ? { ...s, certificates: (s.certificates || []).filter((c) => c.id !== body.certId) }
          : s
      );
    } else if (action === 'add_group' && body.group) {
      if (!(state.groups || []).some((g) => g.code === body.group.code)) {
        state.groups = [...(state.groups || []), body.group];
      }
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
    } else if (action === 'delete_group' && body.code) {
      state.groups = (state.groups || []).filter((g) => g.code !== body.code);
    } else if (action === 'update_academic_year' && body.academicYear) {
      state.academicYear = String(body.academicYear).trim().slice(0, 30);
    } else if (action === 'add_teacher' && body.teacher) {
      state.teachers = [...(state.teachers || []), body.teacher];
    } else if (action === 'archive_teacher' && body.teacherName) {
      state.archivedTeachers = [...new Set([...(state.archivedTeachers || []), body.teacherName])];
    } else if (action === 'promote_year') {
      if (typeof body.academicYear === 'string' && body.academicYear.trim()) {
        state.academicYear = body.academicYear.trim().slice(0, 30);
      }
      if (Array.isArray(body.groups)) state.groups = body.groups;
      if (Array.isArray(body.graduatesArchive)) state.graduatesArchive = body.graduatesArchive;
      if (Array.isArray(body.students)) state.students = body.students;
    } else if (action === 'restore_backup') {
      if (typeof body.academicYear === 'string' && body.academicYear.trim()) {
        state.academicYear = body.academicYear.trim().slice(0, 30);
      }
      if (Array.isArray(body.students)) state.students = body.students;
      if (Array.isArray(body.groups)) state.groups = body.groups;
      if (Array.isArray(body.teachers)) state.teachers = body.teachers;
      if (Array.isArray(body.archivedTeachers)) state.archivedTeachers = body.archivedTeachers;
      if (Array.isArray(body.graduatesArchive)) state.graduatesArchive = body.graduatesArchive;
    } else if (action === 'update_guideline') {
      state.aiGuidelineText = String(body.aiGuidelineText || '');
    } else if (action === 'append_audit_log' && body.logEntry) {
      state.auditLogs = [body.logEntry, ...(state.auditLogs || []).slice(0, 49)];
    } else if (action === 'update_campus_bg') {
      const imgStr = typeof body.campusBgImage === 'string' ? body.campusBgImage : '';
      const nowIso = imgStr ? new Date().toISOString() : '';
      await supabaseUpsertKey(supabaseUrl, serviceKey, CAMPUS_BG_KEY, { campusBgImage: imgStr });
      state.campusBgUpdatedAt = nowIso;
      await supabaseUpsertKey(supabaseUrl, serviceKey, MAIN_KEY, state);
      return res.status(200).json({ mode: 'supabase', campusBgUpdatedAt: nowIso });
    }

    await supabaseUpsertKey(supabaseUrl, serviceKey, MAIN_KEY, state);
    return res.status(200).json({
      mode: 'supabase',
      academicYear: state.academicYear,
      groups: state.groups,
      students: state.students,
      pendingRequests: state.pendingRequests
    });
  }

  return res.status(405).json({ error: 'Method Not Allowed' });
}
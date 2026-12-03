const crypto = require('crypto');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const KV_TABLE = 'qal_kv_store';
const MAIN_KEY = 'qal_platform_state_v7';

const ROLE_PERMISSIONS = {
  'Super Admin': { canManageAdmins: true, canPromoteYear: true, canDelete: true, canEditGuideline: true, canApprove: true, canAdd: true },
  'Tizim Muallifi va Bosh Administrator': { canManageAdmins: true, canPromoteYear: true, canDelete: true, canEditGuideline: true, canApprove: true, canAdd: true },
  'Rahbariyat': { canManageAdmins: false, canPromoteYear: true, canDelete: true, canEditGuideline: true, canApprove: true, canAdd: true },
  'O‘quv Bo‘limi': { canManageAdmins: false, canPromoteYear: false, canDelete: true, canEditGuideline: false, canApprove: true, canAdd: true },
  'Bo‘lim Koordinatori': { canManageAdmins: false, canPromoteYear: false, canDelete: false, canEditGuideline: false, canApprove: true, canAdd: true }
};

function getSessionSecret() {
  const base = process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD || process.env.SUPABASE_SERVICE_ROLE_KEY || 'qal_default_secret_2026';
  return crypto.createHash('sha256').update(String(base)).digest('hex');
}

function parseCookies(cookieHeader) {
  const list = {};
  if (!cookieHeader) return list;
  cookieHeader.split(';').forEach((cookie) => {
    const parts = cookie.split('=');
    const key = parts.shift().trim();
    const val = decodeURIComponent(parts.join('='));
    if (key) list[key] = val;
  });
  return list;
}

function verifyAdminSessionCookie(req) {
  try {
    const cookies = parseCookies(req.headers.cookie || '');
    const token = cookies.qal_admin_session;
    if (!token) return null;

    const [payloadB64, sig] = token.split('.');
    if (!payloadB64 || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(payloadB64)
      .digest('base64url');

    if (sig !== expectedSig) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || !payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

function hashPasswordScrypt(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

async function fetchSupabaseState() {
  if (!SUPABASE_URL || !SUPABASE_KEY) return null;
  const url = `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(MAIN_KEY)}&select=value`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json'
    }
  });
  if (!res.ok) return null;
  const rows = await res.json();
  if (Array.isArray(rows) && rows.length > 0 && rows[0].value) {
    return rows[0].value;
  }
  return {};
}

async function saveSupabaseState(newState) {
  if (!SUPABASE_URL || !SUPABASE_KEY) return false;
  const url = `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/${KV_TABLE}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates'
    },
    body: JSON.stringify({
      key: MAIN_KEY,
      value: newState,
      updated_at: new Date().toISOString()
    })
  });
  return res.ok;
}

function sanitizePublicState(rawState) {
  const safe = rawState && typeof rawState === 'object' ? rawState : {};
  const rawAdmins = Array.isArray(safe.admins) && safe.admins.length > 0
    ? safe.admins
    : [{ id: 'ADM-01', fullName: 'Muxiddinov Muhammadxo‘ja', role: 'Super Admin', status: 'Online' }];

  const publicAdmins = rawAdmins.map((a) => ({
    id: a.id,
    fullName: a.fullName,
    role: a.role,
    status: a.status || 'Online'
  }));

  return {
    groups: Array.isArray(safe.groups) ? safe.groups : [],
    students: Array.isArray(safe.students) ? safe.students : [],
    teachers: Array.isArray(safe.teachers) ? safe.teachers : [],
    archivedTeachers: Array.isArray(safe.archivedTeachers) ? safe.archivedTeachers : [],
    graduatesArchive: Array.isArray(safe.graduatesArchive) ? safe.graduatesArchive : [],
    pendingRequests: Array.isArray(safe.pendingRequests) ? safe.pendingRequests : [],
    admins: publicAdmins,
    auditLogs: Array.isArray(safe.auditLogs) ? safe.auditLogs.slice(0, 50) : [],
    aiGuidelineText: typeof safe.aiGuidelineText === 'string' ? safe.aiGuidelineText : '',
    campusBgImage: typeof safe.campusBgImage === 'string' ? safe.campusBgImage : ''
  };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return res.status(200).json({ mode: 'local', message: 'Supabase ulanmagan, lokal rejim faol.' });
  }

  try {
    if (req.method === 'GET') {
      const state = await fetchSupabaseState();
      if (!state) {
        return res.status(200).json({ mode: 'local' });
      }
      return res.status(200).json({
        mode: 'supabase',
        data: sanitizePublicState(state)
      });
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const currentState = (await fetchSupabaseState()) || {};

      const students = Array.isArray(currentState.students) ? [...currentState.students] : [];
      const groups = Array.isArray(currentState.groups) ? [...currentState.groups] : [];
      const teachers = Array.isArray(currentState.teachers) ? [...currentState.teachers] : [];
      const archivedTeachers = Array.isArray(currentState.archivedTeachers) ? [...currentState.archivedTeachers] : [];
      const graduatesArchive = Array.isArray(currentState.graduatesArchive) ? [...currentState.graduatesArchive] : [];
      const pendingRequests = Array.isArray(currentState.pendingRequests) ? [...currentState.pendingRequests] : [];
      const admins = Array.isArray(currentState.admins) && currentState.admins.length > 0
        ? [...currentState.admins]
        : [{ id: 'ADM-01', fullName: 'Muxiddinov Muhammadxo‘ja', role: 'Super Admin', status: 'Online' }];
      const auditLogs = Array.isArray(currentState.auditLogs) ? [...currentState.auditLogs] : [];

      // 1. OCHIQ ENDPOINT: O‘quvchi/mehmon tomonidan moderatsiyaga sertifikat yuborish
      if (body.publicSubmit && typeof body.publicSubmit === 'object') {
        const reqItem = body.publicSubmit;
        if (!reqItem.studentName || !reqItem.certTitle) {
          return res.status(400).json({ error: 'Ma’lumotlar to‘liq emas' });
        }
        const nextPending = [reqItem, ...pendingRequests].slice(0, 200);
        const updatedState = {
          ...currentState,
          pendingRequests: nextPending
        };
        await saveSupabaseState(updatedState);
        return res.status(200).json({ mode: 'supabase', ok: true, pendingRequests: nextPending });
      }

      // 2. QOLGAN BARCHA AMALLAR UCHUN ADMIN SESSIYA TEKSHIRUVI SHART
      const adminSession = verifyAdminSessionCookie(req);
      if (!adminSession) {
        return res.status(401).json({ error: 'Admin sessiyasi tasdiqlanmadi yoki muddati tugagan.' });
      }

      const perms = ROLE_PERMISSIONS[adminSession.role] || ROLE_PERMISSIONS['Bo‘lim Koordinatori'];
      const action = body.action;

      let nextStudents = students;
      let nextGroups = groups;
      let nextTeachers = teachers;
      let nextArchivedTeachers = archivedTeachers;
      let nextGraduates = graduatesArchive;
      let nextPending = pendingRequests;
      let nextAdmins = admins;
      let nextAuditLogs = auditLogs;
      let nextGuideline = currentState.aiGuidelineText || '';
      let nextCampusBgImage = typeof currentState.campusBgImage === 'string' ? currentState.campusBgImage : '';

      if (action === 'update_campus_bg') {
        if (!perms.canAdd) return res.status(403).json({ error: 'Ruxsat yo‘q' });
        const rawImg = typeof body.campusBgImage === 'string' ? body.campusBgImage.trim() : '';
        if (rawImg.length > 1500000) {
          return res.status(400).json({ error: 'Rasm hajmi juda katta (maksimum 1.5 MB)' });
        }
        nextCampusBgImage = rawImg;
      } else if (action === 'append_audit_log' && body.logEntry) {
        nextAuditLogs = [body.logEntry, ...auditLogs].slice(0, 50);
      } else if (action === 'add_student' && body.student) {
        if (!perms.canAdd) return res.status(403).json({ error: 'Ruxsat yo‘q' });
        nextStudents = [...students, body.student];
        if (body.newTeacher && !teachers.some((t) => t.name.toLowerCase() === body.newTeacher.name.toLowerCase())) {
          nextTeachers = [...teachers, body.newTeacher];
        }
      } else if (action === 'add_certificate' && body.studentId && body.certificate) {
        if (!perms.canAdd) return res.status(403).json({ error: 'Ruxsat yo‘q' });
        nextStudents = students.map((s) =>
          s.id === body.studentId
            ? { ...s, certificates: [body.certificate, ...(s.certificates || [])] }
            : s
        );
        if (body.newTeacher && !teachers.some((t) => t.name.toLowerCase() === body.newTeacher.name.toLowerCase())) {
          nextTeachers = [...teachers, body.newTeacher];
        }
      } else if (action === 'edit_student' && body.studentId) {
        if (!perms.canAdd) return res.status(403).json({ error: 'Ruxsat yo‘q' });
        nextStudents = students.map((s) =>
          s.id === body.studentId
            ? {
                ...s,
                name: body.name || s.name,
                group: body.group || s.group,
                course: body.course || s.course,
                department: body.department || s.department
              }
            : s
        );
      } else if (action === 'edit_certificate' && body.studentId && body.certId) {
        if (!perms.canAdd) return res.status(403).json({ error: 'Ruxsat yo‘q' });
        nextStudents = students.map((s) =>
          s.id === body.studentId
            ? {
                ...s,
                certificates: (s.certificates || []).map((c) =>
                  c.id === body.certId ? { ...c, title: body.title || c.title } : c
                )
              }
            : s
        );
      } else if (action === 'delete_certificate' && body.studentId && body.certId) {
        if (!perms.canDelete) return res.status(403).json({ error: 'O‘chirish huquqi yo‘q' });
        nextStudents = students.map((s) =>
          s.id === body.studentId
            ? { ...s, certificates: (s.certificates || []).filter((c) => c.id !== body.certId) }
            : s
        );
      } else if (action === 'delete_student' && body.studentId) {
        if (!perms.canDelete) return res.status(403).json({ error: 'O‘chirish huquqi yo‘q' });
        nextStudents = students.filter((s) => s.id !== body.studentId);
      } else if (action === 'approve_request' && body.requestId) {
        if (!perms.canApprove) return res.status(403).json({ error: 'Tasdiqlash huquqi yo‘q' });
        nextPending = pendingRequests.filter((r) => r.id !== body.requestId);
        if (body.existingStudentId && body.certificate) {
          nextStudents = students.map((s) =>
            s.id === body.existingStudentId
              ? { ...s, certificates: [body.certificate, ...(s.certificates || [])] }
              : s
          );
        } else if (body.newStudent) {
          nextStudents = [...students, body.newStudent];
        }
      } else if (action === 'reject_request' && body.requestId) {
        if (!perms.canApprove) return res.status(403).json({ error: 'Ruxsat yo‘q' });
        nextPending = pendingRequests.filter((r) => r.id !== body.requestId);
      } else if (action === 'add_teacher' && body.teacher) {
        if (!perms.canAdd) return res.status(403).json({ error: 'Ruxsat yo‘q' });
        if (!teachers.some((t) => t.name.toLowerCase() === body.teacher.name.toLowerCase())) {
          nextTeachers = [...teachers, body.teacher];
        }
        nextArchivedTeachers = archivedTeachers.filter((n) => n.toLowerCase() !== body.teacher.name.toLowerCase());
      } else if (action === 'archive_teacher' && body.teacherName) {
        if (!perms.canDelete) return res.status(403).json({ error: 'Ruxsat yo‘q' });
        nextTeachers = teachers.filter((t) => t.name.toLowerCase() !== body.teacherName.toLowerCase());
        if (!archivedTeachers.some((n) => n.toLowerCase() === body.teacherName.toLowerCase())) {
          nextArchivedTeachers = [...archivedTeachers, body.teacherName];
        }
      } else if (action === 'add_group' && body.group) {
        if (!perms.canAdd) return res.status(403).json({ error: 'Ruxsat yo‘q' });
        if (!groups.some((g) => g.code === body.group.code)) {
          nextGroups = [...groups, body.group];
        }
      } else if (action === 'promote_year') {
        if (!perms.canPromoteYear) return res.status(403).json({ error: 'O‘quv yilini ko‘chirish huquqi yo‘q' });
        if (Array.isArray(body.groups)) nextGroups = body.groups;
        if (Array.isArray(body.graduatesArchive)) nextGraduates = body.graduatesArchive;
        if (Array.isArray(body.students)) nextStudents = body.students;
      } else if (action === 'restore_backup') {
        if (!perms.canDelete) return res.status(403).json({ error: 'Bazani tiklash huquqi yo‘q' });
        if (Array.isArray(body.students)) nextStudents = body.students;
        if (Array.isArray(body.groups)) nextGroups = body.groups;
        if (Array.isArray(body.teachers)) nextTeachers = body.teachers;
        if (Array.isArray(body.archivedTeachers)) nextArchivedTeachers = body.archivedTeachers;
        if (Array.isArray(body.graduatesArchive)) nextGraduates = body.graduatesArchive;
      } else if (action === 'update_guideline' && typeof body.aiGuidelineText === 'string') {
        if (!perms.canEditGuideline) return res.status(403).json({ error: 'Ruxsat yo‘q' });
        nextGuideline = body.aiGuidelineText;
      } else if (action === 'create_admin' && body.adminData) {
        if (!perms.canManageAdmins) return res.status(403).json({ error: 'Faqat Super Admin admin qo‘sha oladi' });
        const { fullName, login, password, role } = body.adminData;
        if (!fullName || !login || !password || String(password).length < 8) {
          return res.status(400).json({ error: 'Admin ma’lumotlari to‘liq emas' });
        }
        const cleanLogin = String(login).trim().toLowerCase();
        if (admins.some((a) => String(a.login || '').toLowerCase() === cleanLogin)) {
          return res.status(400).json({ error: 'Ushbu login band' });
        }
        const newAdm = {
          id: 'ADM-' + Date.now().toString(36).toUpperCase(),
          fullName: String(fullName).trim(),
          login: cleanLogin,
          passwordHash: hashPasswordScrypt(password),
          role: role || 'Bo‘lim Koordinatori',
          status: 'Online'
        };
        nextAdmins = [...admins, newAdm];
      } else if (action === 'delete_admin' && body.adminId) {
        if (!perms.canManageAdmins || body.adminId === 'ADM-01') {
          return res.status(403).json({ error: 'Ruxsat yo‘q' });
        }
        nextAdmins = admins.filter((a) => a.id !== body.adminId);
      }

      const updatedState = {
        ...currentState,
        students: nextStudents,
        groups: nextGroups,
        teachers: nextTeachers,
        archivedTeachers: nextArchivedTeachers,
        graduatesArchive: nextGraduates,
        pendingRequests: nextPending,
        admins: nextAdmins,
        auditLogs: nextAuditLogs,
        aiGuidelineText: nextGuideline,
        campusBgImage: nextCampusBgImage
      };

      const saved = await saveSupabaseState(updatedState);
      if (!saved) {
        return res.status(500).json({ error: 'Supabase bazasiga yozishda xatolik' });
      }

      const sanitized = sanitizePublicState(updatedState);
      return res.status(200).json({
        mode: 'supabase',
        ok: true,
        students: sanitized.students,
        admins: sanitized.admins,
        campusBgImage: sanitized.campusBgImage
      });
    }

    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    return res.status(500).json({ error: 'Server xatoligi: ' + (err.message || 'Noma’lum xato') });
  }
};
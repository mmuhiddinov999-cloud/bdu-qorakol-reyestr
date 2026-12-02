const crypto = require('crypto');

function getSessionSecret() {
  return process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || 'fallback-dev-secret-change-in-vercel';
}

function verifySessionCookie(cookieHeader) {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(/(?:^|;\s*)qal_session=([^;]+)/);
  if (!match) return null;
  const token = decodeURIComponent(match[1]);
  const [payloadB64, sig] = token.split('.');
  if (!payloadB64 || !sig) return null;
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(payloadB64).digest('base64url');
  if (sig !== expected) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed.admin;
  } catch (e) {
    return null;
  }
}

module.exports = async function handler(req, res) {
  const supaUrl = process.env.SUPABASE_URL;
  const supaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supaUrl || !supaKey) {
    return res.status(200).json({ mode: 'local', data: null });
  }

  const headers = {
    apikey: supaKey,
    Authorization: `Bearer ${supaKey}`,
    'Content-Type': 'application/json'
  };

  if (req.method === 'GET') {
    try {
      const r = await fetch(`${supaUrl}/rest/v1/qal_kv_store?key=eq.main_state`, { headers });
      const rows = await r.json();
      const stateVal = Array.isArray(rows) && rows[0] ? rows[0].value : {};
      return res.status(200).json({ mode: 'supabase', data: stateVal });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const admin = verifySessionCookie(req.headers.cookie);

    if (!admin && !body?.publicSubmit) {
      return res.status(401).json({ error: 'Admin avtorizatsiyasi talab qilinadi' });
    }

    const r = await fetch(`${supaUrl}/rest/v1/qal_kv_store?key=eq.main_state`, { headers });
    const rows = await r.json();
    const current = (Array.isArray(rows) && rows[0] && rows[0].value) || {};
    let updated = { ...current };

    const saveMainState = async (nextState) => {
      await fetch(`${supaUrl}/rest/v1/qal_kv_store`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ key: 'main_state', value: nextState })
      });
    };

    if (!admin && body?.publicSubmit) {
      updated.pendingRequests = [body.publicSubmit, ...(current.pendingRequests || [])].slice(0, 200);
      await saveMainState(updated);
      return res.status(200).json({ mode: 'supabase', submitted: true });
    }

    const act = body?.action;
    const studentsList = Array.isArray(current.students) ? [...current.students] : [];
    const teachersList = Array.isArray(current.teachers) ? [...current.teachers] : [];

    if (body?.newTeacher && !teachersList.some((t) => t.name.toLowerCase() === body.newTeacher.name.toLowerCase())) {
      teachersList.push(body.newTeacher);
      updated.teachers = teachersList;
    }

    if (act === 'add_student' && body.student) {
      updated.students = [...studentsList, body.student];
    } else if (act === 'add_certificate' && body.studentId && body.certificate) {
      updated.students = studentsList.map((s) =>
        s.id === body.studentId ? { ...s, certificates: [body.certificate, ...(s.certificates || [])] } : s
      );
    } else if (act === 'edit_certificate' && body.studentId && body.certId) {
      updated.students = studentsList.map((s) =>
        s.id === body.studentId
          ? { ...s, certificates: (s.certificates || []).map((c) => (c.id === body.certId ? { ...c, title: body.title } : c)) }
          : s
      );
    } else if (act === 'delete_certificate' && body.studentId && body.certId) {
      updated.students = studentsList.map((s) =>
        s.id === body.studentId
          ? { ...s, certificates: (s.certificates || []).filter((c) => c.id !== body.certId) }
          : s
      );
    } else if (act === 'delete_student' && body.studentId) {
      updated.students = studentsList.filter((s) => s.id !== body.studentId);
    } else if (act === 'edit_student' && body.studentId) {
      updated.students = studentsList.map((s) =>
        s.id === body.studentId
          ? { ...s, name: body.name, group: body.group, course: body.course, department: body.department }
          : s
      );
    } else if (act === 'approve_request' && body.requestId) {
      updated.pendingRequests = (current.pendingRequests || []).filter((req) => req.id !== body.requestId);
      if (body.existingStudentId && body.certificate) {
        updated.students = studentsList.map((s) =>
          s.id === body.existingStudentId ? { ...s, certificates: [body.certificate, ...(s.certificates || [])] } : s
        );
      } else if (body.newStudent) {
        updated.students = [...studentsList, body.newStudent];
      }
    } else if (act === 'reject_request' && body.requestId) {
      updated.pendingRequests = (current.pendingRequests || []).filter((req) => req.id !== body.requestId);
    } else if (act === 'add_group' && body.group) {
      const grpList = Array.isArray(current.groups) ? current.groups : [];
      if (!grpList.some((g) => g.code === body.group.code)) {
        updated.groups = [...grpList, body.group];
      }
    } else if (act === 'add_teacher' && body.teacher) {
      updated.teachers = teachersList;
    } else if (act === 'archive_teacher' && body.teacherName) {
      updated.teachers = teachersList.filter((t) => t.name.toLowerCase() !== body.teacherName.toLowerCase());
      updated.archivedTeachers = [...new Set([...(current.archivedTeachers || []), body.teacherName])];
    } else if (act === 'update_guideline') {
      updated.aiGuidelineText = body.aiGuidelineText;
    } else if (act === 'append_audit_log' && body.logEntry) {
      updated.auditLogs = [body.logEntry, ...(current.auditLogs || []).slice(0, 49)];
    } else if (act === 'create_admin') {
      if (admin.role !== 'Super Admin') return res.status(403).json({ error: 'Faqat Super Admin' });
      const { fullName, login, password, role } = body.adminData || {};
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = `${salt}:${crypto.scryptSync(String(password), salt, 64).toString('hex')}`;
      await fetch(`${supaUrl}/rest/v1/qal_kv_store`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ key: `admin_pwd_${login.toLowerCase()}`, value: { hash, role, fullName } })
      });
      updated.admins = [...(current.admins || []), { id: 'ADM-' + Date.now(), fullName, role, status: 'Online' }];
    } else if (act === 'delete_admin' && body.adminId) {
      if (admin.role !== 'Super Admin') return res.status(403).json({ error: 'Faqat Super Admin' });
      updated.admins = (current.admins || []).filter((a) => a.id !== body.adminId && a.id !== 'ADM-01');
    } else if (act === 'promote_year' || act === 'restore_backup') {
      const { action, ...restPatch } = body;
      updated = { ...updated, ...restPatch };
    }

    await saveMainState(updated);
    return res.status(200).json({ mode: 'supabase', saved: true, students: updated.students, admins: updated.admins });
  }

  return res.status(405).json({ error: 'Method Not Allowed' });
};

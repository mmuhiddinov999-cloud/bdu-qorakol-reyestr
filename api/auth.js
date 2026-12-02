module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Faqat POST' });
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { login, password } = body || {};
    const serverSecret = process.env.ADMIN_PASSWORD;
    if (!serverSecret) {
      return res.status(200).json({ authorized: false, mode: 'local_sha256' });
    }
    const validLogins = ['m.muxiddinov', 'director', 'admin'];
    if (validLogins.includes(String(login).toLowerCase()) && password === serverSecret) {
      return res.status(200).json({ authorized: true });
    }
    return res.status(401).json({ authorized: false });
  } catch (err) {
    return res.status(500).json({ authorized: false });
  }
};

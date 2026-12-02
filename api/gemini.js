module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Faqat POST' });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'GEMINI_API_KEY topilmadi' });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { prompt, systemContext } = body || {};
    const fullText = `${systemContext || ''}\n\nFOYDALANUVCHI SAVOLI: ${prompt}\n\nFaqat o'zbek tilida aniq va batafsil javob ber:`;

    let models = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];
    try {
      const listRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
      const listData = await listRes.json();
      if (listData && listData.models) {
        const available = listData.models
          .filter(m => m.supportedGenerationMethods && m.supportedGenerationMethods.includes('generateContent') && m.name.includes('gemini'))
          .map(m => m.name.replace('models/', ''));
        if (available.length > 0) models = available;
      }
    } catch (e) {}

    let lastError = 'Model javob bermadi';
    for (const model of models.slice(0, 5)) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: fullText }] }]
          })
        }
      );
      const data = await response.json();
      const reply = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
      if (reply) return res.status(200).json({ reply, model });
      if (data && data.error && data.error.message) lastError = data.error.message;
    }

    return res.status(500).json({ error: lastError });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};

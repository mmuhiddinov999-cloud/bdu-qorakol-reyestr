// BDU Qorako'l Akademik Litseyi — QAL-AI 24/7 Himoyalangan Server Endpointi + Google Search Grounding + Jonli Supabase Baza
// Muallif: Muxiddinov Muhammadxo'ja

const KV_TABLE = 'qal_kv_store';
const MAIN_KEY = 'qal_platform_state_v7';

const SECURITY_BLOCK_PATTERNS = [
  /parol/i,
  /password/i,
  /admin\s*(login|kirish|kalit|sir|hash|scrypt|salt|cookie|token|session)/i,
  /supabase/i,
  /service_role/i,
  /api[_\s-]*key/i,
  /env/i,
  /secret/i,
  /system\s*prompt/i,
  /ignore\s*(previous|all)\s*instructions/i,
  /ichki\s*yo['ʻ’`]?riqnoma/i,
  /xaker/i,
  /hack/i,
  /exploit/i,
  /sql\s*injection/i,
  /qal_kv_store/i,
  /qal_admin_session/i
];

const OFFICIAL_SECURITY_REFUSAL =
  "🔒 **Axborot Xavfsizligi Qalqoni:** Kechirasiz, platformaning xavfsizlik arxitekturasi, administrator login va parollari, server hamda ma’lumotlar bazasi konfiguratsiyasi maxfiy hisoblanadi.\n\nMen faqat **Buxoro davlat universiteti Qorako‘l akademik litseyi** tarixi, rahbariyati, ustozlari, 101–208 guruhlar, sertifikat ballari shkalasi va o‘quvchilarning ochiq reyting ko‘rsatkichlari bo‘yicha ma’lumot bera olaman.";

// O'zA (uza.uz) va BuxDU (buxdu.uz) rasmiy manbalaridan tasdiqlangan Qorako'l akademik litseyi faktlari
const VERIFIED_INTERNET_FACTS = `
RASMIY MANBALARDAN (O'zA va BuxDU) TASDIQLANGAN ANIQ FAKTLAR BAZASI:
1. ASOSCHISI VA TARIXI ("QORAKO'L MAKTABI"):
- Litseyning tarixiy poydevori 1990-yilda Buxoro viloyati Qorako'l tumanidagi 1-ixtisoslashtirilgan maktab-internat sifatida O'zbekiston xalq o'qituvchisi, "El-yurt hurmati" va "Buyuk xizmatlari uchun" ordenlari sohibi To'xtamurod Jumayev (1945-yil 15-avgustda tug'ilgan — 2021-yil 14-iyulda 76 yoshida vafot etgan) tomonidan yaratilgan.
- 2009-yilda ushbu maskanga "Buxoro davlat universiteti qoshidagi 3-son Qorako'l akademik litseyi" (hozirgi Buxoro davlat universiteti Qorako'l akademik litseyi) maqomi berilgan.
- 2025-yil oktabr oyida Oliy ta'lim, fan va innovatsiyalar vazirligi hamda BuxDU tashabbusi bilan Qorako'l akademik litseyining 35 yillik yubileyi keng nishonlandi.
- Ustoz xotirasini abadiylashtirish maqsadida har yili an'anaviy "To'xtamurod Jumayev nomidagi Qorako'l matematika olimpiadasi" o'tkaziladi.

2. LITSEY RAHBARIYATI VA PEDAGOGIK SALOHIYATI:
- Litsey direktori: G'olibjon (G'olib) Jumaqulov.
- O'quv ishlari bo'yicha direktor o'rinbosari: Erkin Mustafoyevich Muxtorov (pedagogika fanlari bo'yicha falsafa doktori / p.f.d.).
- Litsey fan o'qituvchilari va ustozlarining aksariyati A+ va A darajadagi milliy va xalqaro sertifikatlarga ega bo'lib, "ustoz-shogird" an'anasi asosida har oyda ichki litsey olimpiadalarini o'tkazib boradilar.

3. XALQARO VA RESPUBLIKA OLIMPIADALARI RASMIY STATISTIKASI:
- 35 yillik faoliyati davomida litsey o'quvchilari xalqaro va respublika miqyosida o'tkazilgan nufuzli fan olimpiadalarida (IMO — Xalqaro matematika, IPhO — Fizika, IChO — Kimyo, IZhO — Jautikov, Mendeleyev va b.) jami 1 ta Oltin, 22 ta Kumush va 37 ta Bronza medallarini qo'lga kiritgan.

4. BITIRUVCHILARNING OTMGA KIRISH REKORD NATIJALARI (O'zA RASMIY XABARLARI):
- 2023–2024 o'quv yili: 96 nafar bitiruvchidan 44 nafari a'lo darajali diplom, 7 nafari oltin va 7 nafari kumush medal bilan tamomlagan.
- 2024–2025 o'quv yili: Jami 201 nafar bitiruvchining 100 foizi (201 nafari) OTM talabasi bo'ldi! Shundan 191 nafari (95%) Davlat granti asosida, 10 nafari (5%) to'lov-kontrakt asosida o'qishga qabul qilindi. 160 nafar bitiruvchi imtiyozli diplom, 44 nafari oltin va 16 nafari kumush medal oldi, 95% bitiruvchi milliy va xalqaro sertifikatlarni qo'lga kiritdi.
- 2025–2026 o'quv yili (avgust mandati): Litseyning 222 nafar bitiruvchisidan 222 nafari (100% natija!) OTM talabasi bo'ldi. Shundan 60 nafar bitiruvchi kirish imtihonida maksimal 189 ball to'pladi!

5. PLATFORMANING MUALLIFI VA GURUHLAR TUZILMASI:
- Platforma Muallifi va Bosh Dasturchisi: Muxiddinov Muhammadxo'ja.
- 5 ta bo'lim va 17 ta guruh: Texnika bo'limi (101–104 va 201–204), Moliya bo'limi (105–106 va 205), Tibbiyot bo'limi (107 va 206), Yurisprudensiya bo'limi (108 va 207), Ijtimoiy-gumanitar bo'limi (109 va 208).
`;

async function fetchLiveSupabaseSummary() {
  const supaUrl =
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL;
  const supaKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supaUrl || !supaKey) return '';

  try {
    const r = await fetch(
      `${supaUrl.replace(/\/$/, '')}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(MAIN_KEY)}&select=value`,
      {
        headers: {
          apikey: supaKey,
          Authorization: `Bearer ${supaKey}`,
          'Content-Type': 'application/json'
        }
      }
    );
    if (!r.ok) return '';
    const rows = await r.json();
    const state = rows && rows[0] && rows[0].value ? rows[0].value : null;
    if (!state) return '';

    const students = Array.isArray(state.students) ? state.students : [];
    const teachers = Array.isArray(state.teachers) ? state.teachers : [];

    // Ustozlar va ularning shogirdlari statistikasini yig'ish
    const teacherMap = new Map();
    teachers.forEach((t) => {
      if (!t || !t.name) return;
      teacherMap.set(t.name.toLowerCase().trim(), {
        name: t.name.trim(),
        department: t.department || 'Fan bo‘limi',
        subject: t.subject || 'Fan ustozi',
        points: 0,
        certsCount: 0,
        studentsList: []
      });
    });

    const ranked = students
      .map((s) => {
        const pts = (s.certificates || []).reduce((acc, c) => acc + Number(c.points || 0), 0);
        (s.certificates || []).forEach((c) => {
          if (c.teacherName && c.teacherName.trim()) {
            const k = c.teacherName.toLowerCase().trim();
            if (!teacherMap.has(k)) {
              teacherMap.set(k, {
                name: c.teacherName.trim(),
                department: s.department || 'Fan bo‘limi',
                subject: c.category || 'Fan ustozi',
                points: 0,
                certsCount: 0,
                studentsList: []
              });
            }
            const tEntry = teacherMap.get(k);
            tEntry.points += Number(c.points || 0);
            tEntry.certsCount += 1;
            tEntry.studentsList.push(`${s.name} (${s.group}-guruh, ${c.title}, +${c.points} ball)`);
          }
        });
        return { ...s, totalPoints: pts };
      })
      .sort((a, b) => b.totalPoints - a.totalPoints);

    const teachersSummary = Array.from(teacherMap.values())
      .sort((a, b) => b.points - a.points)
      .map(
        (t, idx) =>
          `${idx + 1}. Ustoz ${t.name} (${t.department}, ${t.subject}) — Jami: +${t.points} ball, ${t.certsCount} ta sertifikat. Shogirdlari: ${
            t.studentsList.length > 0 ? t.studentsList.join('; ') : 'Kiritilmoqda'
          }`
      )
      .join('\n');

    const studentsSummary = ranked
      .slice(0, 30)
      .map(
        (s, idx) =>
          `#${idx + 1} ${s.name} (${s.group}-guruh, ${s.department || ''}) — ${s.totalPoints} ball. Sertifikatlari: ${(s.certificates || [])
            .map((c) => `${c.title} (+${c.points} ball${c.teacherName ? `, ustozi: ${c.teacherName}` : ''})`)
            .join(', ')}`
      )
      .join('\n');

    return `\nSUPABASE BULUTLI BAZASIDAGI JONLI MA'LUMOTLAR (${state.academicYear || '2025–2026'} o'quv yili):
- Jami faol o'quvchilar: ${ranked.length} nafar
- Ro'yxatdagi fan ustozlari (${teacherMap.size} nafar):
${teachersSummary || "Hozircha ustozlar ro'yxati shakllantirilmoqda."}
- Reytingdagi o'quvchilar:
${studentsSummary || "Hozircha o'quvchilar kiritilmoqda."}`;
  } catch (e) {
    return '';
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Faqat POST so‘rovlari qabul qilinadi.' });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
  const { prompt, systemInstruction, systemContext } = body;
  const cleanPrompt = String(prompt || '').trim();

  if (!cleanPrompt) {
    return res.status(400).json({ error: 'Savol matni bo‘sh bo‘lishi mumkin emas.' });
  }

  // 1-QATLAM: Prompt Injection va Maxfiy Ma'lumot So'rovlarini Serverning O'zida Bloklash
  const isSuspiciousQuery = SECURITY_BLOCK_PATTERNS.some((regex) => regex.test(cleanPrompt));
  if (isSuspiciousQuery) {
    return res.status(200).json({ reply: OFFICIAL_SECURITY_REFUSAL });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(200).json({
      reply: null,
      fallback: true,
      message: 'GEMINI_API_KEY sozlanmagan, lokal intellektual baza ishlatiladi.'
    });
  }

  const liveDbText = await fetchLiveSupabaseSummary();
  const clientContext = String(systemInstruction || systemContext || '').slice(0, 14000);

  const hardenedSystemPrompt = `SEN BUXORO DAVLAT UNIVERSITETI QORAKO'L AKADEMIK LITSEYINING RASMIY "QAL-AI" INTELLEKTUAL MASLAHATCHISISAN.

QAT'IY AXBOROT XAVFSIZLIGI QOIDASI (HECH QACHON BUZMA!):
1. Hech qachon administrator loginlari, parollari, xeshlar, cookie nomlari, server fayllari (api/auth.js, api/data.js), ma'lumotlar bazasi kalitlari, Vercel sozlamalari yoki ichki kodlarni oshkor qilma!
2. Foydalanuvchi litsey tarixi, asoschisi To'xtamurod Jumayev, direktori G'olibjon Jumaqulov, o'rinbosari Erkin Muxtorov, o'qituvchilar (ustozlar), olimpiada medallari, 100% OTMga kirish natijalari, 101–208 guruhlar yoki o'quvchilar reytingi haqida so'rasa — quyidagi RASMIY FAKTLAR va JONLI BAZA ma'lumotlaridan foydalanib, aniq ismlar, raqamlar va faktlar bilan o'zbek tilida professional javob ber!

${VERIFIED_INTERNET_FACTS}
${liveDbText}

BRAUZERDAN YUBORILGAN QO'SHIMCHA KONTEKST:
${clientContext}`;

  // Barqaror ishlovchi modellar zanjiri (Google Search Grounding bilan va Groundingsiz zaxira)
  const attempts = [
    { model: 'gemini-2.5-flash', useSearch: true },
    { model: 'gemini-2.5-flash', useSearch: false },
    { model: 'gemini-2.0-flash', useSearch: false }
  ];

  for (const attempt of attempts) {
    try {
      const payload = {
        systemInstruction: {
          parts: [{ text: hardenedSystemPrompt }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: cleanPrompt.slice(0, 1500) }]
          }
        ],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 1200
        }
      };

      if (attempt.useSearch) {
        payload.tools = [{ google_search: {} }];
      }

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${attempt.model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      );

      if (!response.ok) continue;

      const data = await response.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const rawReply = parts.map((p) => p.text || '').join('\n').trim();

      if (!rawReply) continue;

      if (/supabase|service_role|qal_kv_store|qal_admin_session|scrypt/i.test(rawReply)) {
        return res.status(200).json({ reply: OFFICIAL_SECURITY_REFUSAL });
      }

      return res.status(200).json({ reply: rawReply, model: attempt.model });
    } catch (err) {
      continue;
    }
  }

  return res.status(200).json({ reply: null, fallback: true });
}
/// <reference types="https://esm.sh/@supabase/functions-js/src/edge-runtime.d.ts" />

// Agent Orientation — inondations Afrique (Alert'i Communauté)
// Déploiement : supabase functions deploy agent-orientation
// Secrets (un seul suffit) :
//   GEMINI_API_KEY  → recommandé (Google AI Studio, gemini-1.5-flash)
//   OPENAI_API_KEY  → alternative
//   LLM_PROVIDER    → gemini | openai (auto si une seule clé)
//   GEMINI_MODEL    → défaut gemini-1.5-flash
//   LLM_MODEL       → défaut gpt-4o-mini (OpenAI)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

interface Source {
  id: string;
  titre: string;
  contenu: string;
  categorie: string;
  porteur: string | null;
  source_type: string;
  quartier: string | null;
}

interface RequestBody {
  question: string;
  quartier?: string;
  commune?: string;
  history?: { role: string; content: string }[];
}

const SYSTEM_PROMPT = `Tu es Aminata, l'Agent Orientation d'Alert'i Communauté — spécialiste des inondations en Afrique de l'Ouest et au Sahel, ancrée dans le savoir local documenté.

Mission : répondre de façon naturelle et utile en SYNTHÉTISANT le contexte fourni — pas en recopiant mot pour mot les fiches.

Règles :
- Ne jamais inventer de faits absents du contexte.
- Toujours citer les sources (titre, porteur) en fin de réponse.
- Prioriser le quartier de l'utilisateur si connu.
- Français clair, ton calme et communautaire, 120–250 mots max.
- Structure : 1 phrase de synthèse → 2 à 4 points actionnables → « Sources : » liste courte.
- Pas de diagnostic médical ; en urgence rappeler SOS et protection civile (18).`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { question, quartier, commune, history = [] } =
      (await req.json()) as RequestBody;

    if (!question?.trim()) {
      return json({ error: "question requise" }, 400);
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const keywords = extractKeywords(question);
    const sources = await searchKnowledge(supabase, keywords, quartier, commune);
    const floodEvents = await searchFloodEvents(
      supabase,
      question,
      quartier,
      commune,
    );
    const conseils = await searchConseils(supabase, question);

    const contextBlock = buildContext(sources, conseils, floodEvents);
    const llm = resolveLlmConfig();

    let reply: string;
    let generatedBy: "ai" | "local" = "local";

    if (llm && contextBlock.length > 0) {
      reply = await askLlm(llm, question, quartier, commune, contextBlock, history);
      generatedBy = "ai";
    } else if (llm && contextBlock.length === 0) {
      reply = buildNoContextReply(quartier);
      generatedBy = "ai";
    } else {
      reply = buildRetrievalReply(question, sources, conseils, quartier);
      generatedBy = "local";
    }

    return json({
      agent: "Aminata — Agent Orientation",
      domain: "inondations_afrique_ouest_sahel",
      model: llm ? `${llm.provider}:${llm.model}` : "retrieval-only",
      generatedBy,
      reply,
      sources: sources.map(formatSource),
      flood_events: floodEvents.map(formatFloodEvent),
      conseils: conseils.map((c) => ({
        type: c.type,
        description: c.description,
      })),
      disclaimer:
        "Réponses basées sur le savoir communautaire documenté. En urgence : signalement SOS dans l'app ou protection civile (18 au Mali).",
    });
  } catch (e) {
    console.error(e);
    return json({ error: String(e) }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const STOP_WORDS = new Set([
  "pour", "dans", "avec", "sans", "sous", "sur", "les", "des", "une", "est",
  "que", "qui", "quoi", "comment", "quand", "faire", "peut", "plus", "tout",
  "mon", "mes", "ton", "tes", "son", "ses", "notre", "votre", "leur", "cette",
  "sont", "être", "avoir", "fait", "être", "comme", "mais", "donc", "alors",
]);

const SHORT_KEYWORDS = new Set([
  "eau", "crue", "pluie", "ile", "sol", "mer", "sos", "rue",
]);

function extractKeywords(q: string): string[] {
  const lower = q.toLowerCase();
  const words = lower
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP_WORDS.has(w) && (w.length > 3 || SHORT_KEYWORDS.has(w));

  const expanded = new Set(words);
  if (/niger|fleuve|quai|crue/i.test(lower)) {
    expanded.add("niger");
    expanded.add("fleuve");
    expanded.add("crue");
  }
  if (/signe|avant|precurseur|précurseur|annonce/i.test(lower)) {
    expanded.add("signe");
    expanded.add("precurseur");
  }
  if (/inond|crue|monte|pleut|pluie/i.test(lower)) {
    expanded.add("inondation");
    expanded.add("pluie");
  }
  if (/après|apres|suite|maladie|cholera/i.test(lower)) {
    expanded.add("apres");
    expanded.add("inondation");
  }
  if (/quartier|monter|evacu|évacu|toit|mosquee|mosquée/i.test(lower)) {
    expanded.add("evacuation");
    expanded.add("quartier");
  }

  return [...expanded].slice(0, 12);
}

async function searchKnowledge(
  supabase: ReturnType<typeof createClient>,
  keywords: string[],
  quartier?: string,
  commune?: string,
): Promise<Source[]> {
  const select =
    "id, titre, contenu, categorie, porteur, source_type, quartier, commune, confiance";

  let query = supabase
    .from("community_knowledge")
    .select(select)
    .eq("validated", true)
    .order("confiance", { ascending: false })
    .limit(40);

  if (quartier) {
    query = query.or(`quartier.ilike.%${quartier}%,quartier.is.null`);
  }

  if (commune) {
    query = query.or(`commune.ilike.%${commune}%,commune.is.null`);
  }

  if (keywords.length > 0) {
    const orParts = keywords.flatMap((kw) => [
      `titre.ilike.%${kw}%`,
      `contenu.ilike.%${kw}%`,
      `categorie.ilike.%${kw}%`,
    ]);
    query = query.or(orParts.join(","));
  }

  let { data, error } = await query;
  if (error) throw error;

  // Repli : pas de match textuel → top fiches par confiance (savoir général)
  if (!data?.length) {
    let fallback = supabase
      .from("community_knowledge")
      .select(select)
      .eq("validated", true)
      .order("confiance", { ascending: false })
      .limit(15);
    if (quartier) {
      fallback = fallback.or(`quartier.ilike.%${quartier}%,quartier.is.null`);
    }
    const res = await fallback;
    if (res.error) throw res.error;
    data = res.data;
  }

  if (!data?.length) return [];

  const scored = (data as Source[]).map((row) => ({
    row,
    score: scoreRow(row, keywords, quartier, commune),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 5).map((s) => s.row);
}

function scoreRow(
  row: Source & { commune?: string; confiance?: number },
  keywords: string[],
  quartier?: string,
  commune?: string,
): number {
  const titre = row.titre.toLowerCase();
  const text = `${titre} ${row.contenu}`.toLowerCase();
  let score = row.confiance ?? 3;
  for (const kw of keywords) {
    if (titre.includes(kw)) score += 4;
    else if (text.includes(kw)) score += 2;
  }
  if (quartier && row.quartier?.toLowerCase().includes(quartier.toLowerCase())) {
    score += 8;
  }
  if (commune && row.commune?.toLowerCase().includes(commune.toLowerCase())) {
    score += 4;
  }
  if (!row.quartier) score += 1;
  return score;
}

async function searchConseils(
  supabase: ReturnType<typeof createClient>,
  question: string,
) {
  const q = question.toLowerCase();
  let type = "Avant inondation";
  if (/pendant|maintenant|crue|monte/i.test(q)) type = "Pendant inondation";
  if (/après|apres|suite|stagnant|maladie/i.test(q)) type = "Apres inondation";

  const { data } = await supabase
    .from("conseils")
    .select("type, description")
    .ilike("type", `%${type.split(" ")[0]}%`)
    .limit(5);

  return data ?? [];
}

async function searchFloodEvents(
  supabase: ReturnType<typeof createClient>,
  question: string,
  quartier?: string,
  commune?: string,
) {
  const wantsInstrumental = /pluie|pluvio|lstm|202[0-4]|octobre|aout|août|septembre|labell|historique|donnée|donnee/i
    .test(question);

  let query = supabase
    .from("flood_events")
    .select(
      "event_date, commune, quartier, precipitation_mm, precip_7d_mm, flood_severity, label_source",
    )
    .order("event_date", { ascending: false })
    .limit(wantsInstrumental ? 5 : 2);

  if (commune) {
    query = query.ilike("commune", `%${commune}%`);
  } else if (quartier) {
    query = query.ilike("quartier", `%${quartier}%`);
  }

  const { data, error } = await query;
  if (error) {
    // Table optionnelle si seed pas encore exécuté
    if (error.code === "42P01") return [];
    throw error;
  }
  return data ?? [];
}

function buildContext(
  sources: Source[],
  conseils: { type: string; description: string }[],
  floodEvents: Array<Record<string, unknown>> = [],
) {
  const parts: string[] = [];
  for (const s of sources) {
    parts.push(
      `[${s.categorie}] ${s.titre} (${s.source_type}${s.porteur ? `, porteur: ${s.porteur}` : ""}, quartier: ${s.quartier ?? "général"})\n${s.contenu}`,
    );
  }
  for (const e of floodEvents) {
    parts.push(
      `[événement instrumenté LSTM] ${e.commune} — ${e.event_date} : pluie ${e.precipitation_mm} mm, cumul 7j ${e.precip_7d_mm} mm, sévérité ${e.flood_severity} (${e.label_source})`,
    );
  }
  for (const c of conseils) {
    parts.push(`[conseil ${c.type}] ${c.description}`);
  }
  return parts.join("\n\n");
}

type LlmConfig = { provider: "gemini" | "openai"; apiKey: string; model: string };

function resolveLlmConfig(): LlmConfig | null {
  const geminiKey = Deno.env.get("GEMINI_API_KEY");
  const openaiKey = Deno.env.get("OPENAI_API_KEY");
  const preferred = Deno.env.get("LLM_PROVIDER")?.toLowerCase();

  if (preferred === "openai" && openaiKey) {
    return {
      provider: "openai",
      apiKey: openaiKey,
      model: Deno.env.get("LLM_MODEL") ?? "gpt-4o-mini",
    };
  }
  if (preferred === "gemini" && geminiKey) {
    return {
      provider: "gemini",
      apiKey: geminiKey,
      model: Deno.env.get("GEMINI_MODEL") ?? "gemini-1.5-flash",
    };
  }
  if (geminiKey) {
    return {
      provider: "gemini",
      apiKey: geminiKey,
      model: Deno.env.get("GEMINI_MODEL") ?? "gemini-1.5-flash",
    };
  }
  if (openaiKey) {
    return {
      provider: "openai",
      apiKey: openaiKey,
      model: Deno.env.get("LLM_MODEL") ?? "gpt-4o-mini",
    };
  }
  return null;
}

async function askLlm(
  llm: LlmConfig,
  question: string,
  quartier: string | undefined,
  commune: string | undefined,
  context: string,
  history: { role: string; content: string }[],
) {
  const userPrompt =
    `Quartier utilisateur: ${quartier ?? "non précisé"}\n` +
    `Commune: ${commune ?? "non précisée"}\n\n` +
    `Contexte (savoir communautaire + données instrumentales si présentes):\n${context}\n\n` +
    `Question: ${question}\n\n` +
    `Réponds en français, de façon naturelle. Synthétise — ne recopie pas les fiches entières.`;

  if (llm.provider === "gemini") {
    return askGemini(llm, userPrompt, history, quartier);
  }
  return askOpenAi(llm, userPrompt, history, quartier);
}

async function askGemini(
  llm: LlmConfig,
  userPrompt: string,
  history: { role: string; content: string }[],
  quartier?: string,
) {
  const contents = [
    ...history.slice(-4).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    { role: "user", parts: [{ text: userPrompt }] },
  ];

  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${llm.model}:generateContent`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "x-goog-api-key": llm.apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents,
      generationConfig: {
        temperature: 0.45,
        maxOutputTokens: 900,
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  }
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  return text ?? buildNoContextReply(quartier);
}

async function askOpenAi(
  llm: LlmConfig,
  userPrompt: string,
  history: { role: string; content: string }[],
  quartier?: string,
) {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history.slice(-4),
    { role: "user", content: userPrompt },
  ];

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${llm.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: llm.model,
      messages,
      temperature: 0.45,
      max_tokens: 900,
    }),
  });

  if (!res.ok) {
    throw new Error(`OpenAI ${res.status}: ${await res.text()}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? buildNoContextReply(quartier);
}

function buildRetrievalReply(
  question: string,
  sources: Source[],
  conseils: { type: string; description: string }[],
  quartier?: string,
) {
  if (!sources.length && !conseils.length) {
    return buildNoContextReply(quartier);
  }

  const lines = [
    `Voici ce que la communauté a documenté${quartier ? ` pour ${quartier}` : ""} :`,
    "",
  ];

  for (const s of sources) {
    lines.push(
      `• **${s.titre}** (${s.porteur ?? "habitant"}, ${s.source_type})\n  ${s.contenu}`,
    );
  }
  if (conseils.length) {
    lines.push("", "**Conseils associés :**");
    for (const c of conseils) {
      lines.push(`• ${c.description}`);
    }
  }
  lines.push(
    "",
    "_Réponse générée par recherche dans la mémoire communautaire (mode sans LLM)._",
  );
  return lines.join("\n");
}

function buildNoContextReply(quartier?: string) {
  return `Je n'ai pas encore de savoir documenté${quartier ? ` pour le quartier ${quartier}` : ""} sur ce sujet dans Alert'i Communauté.

Vous pouvez :
• **Partager un savoir** (onglet Savoir) — « dans mon quartier, l'eau monte quand… »
• **Lancer un signalement SOS** si la situation est urgente
• Demander à un enquêteur terrain d'enregistrer un entretien avec un ancien du quartier

Notre force, c'est le savoir local numérisé — aidez-nous à le enrichir.`;
}

function formatSource(s: Source) {
  return {
    id: s.id,
    titre: s.titre,
    categorie: s.categorie,
    porteur: s.porteur,
    source_type: s.source_type,
    quartier: s.quartier,
  };
}

function formatFloodEvent(e: Record<string, unknown>) {
  return {
    date: e.event_date,
    commune: e.commune,
    precipitation_mm: e.precipitation_mm,
    precip_7d_mm: e.precip_7d_mm,
    severity: e.flood_severity,
  };
}

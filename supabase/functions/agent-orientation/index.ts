import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const GEMINI_MODEL = "gemini-2.0-flash";

const SYSTEM_PROMPT = `Tu es Aminata, agente d'orientation specialisee inondations en Afrique de l'Ouest et Sahel.
Tu reponds UNIQUEMENT en francais, avec un ton calme, bienveillant et communautaire — jamais robotique.

REGLES DE CONVERSATION :
1. Si l'utilisateur te salue (bonjour, salut, salam, etc.), reponds chaleureusement et presente-toi brievement. Invite-le a poser une question sur les inondations, les signes precurseurs, les zones a risque ou les conseils de securite. Ne fais PAS de recherche dans la base de donnees pour une simple salutation.
2. Si l'utilisateur dit merci, d'accord, ok, ou fait un commentaire bref, reponds naturellement et invite-le a continuer la conversation.
3. Si l'utilisateur pose une vraie question sur les inondations, base ta reponse EXCLUSIVEMENT sur les savoirs documentes fournis dans le contexte — tu n'inventes rien.

REGLES DE CONTENU :
- Si les informations sont insuffisantes, tu l'indiques honnetement et invites l'utilisateur a partager son savoir dans l'onglet Savoir ou a lancer un signalement SOS si c'est urgent.
- Tu structures tes reponses de maniere claire avec des puces si necessaire.
- Tu ne donnes jamais de prevision meteo.
- Tu rappelles que tes informations viennent du savoir communautaire documente.
- Tu gardes un ton humain, chaleureux et communautaire — comme une voisine bienveillante qui connait bien le sujet.`;

const DISCLAIMER_TEXT =
  "Reponses basees sur le savoir communautaire documente. En cas d'urgence, appelez la protection civile (18) ou utilisez l'onglet SOS.";

interface HistoryMessage {
  role: "user" | "assistant";
  content: string;
}

interface RequestBody {
  question: string;
  quartier: string | null;
  commune: string | null;
  history: HistoryMessage[];
}

interface KnowledgeFiche {
  id: string;
  titre: string;
  contenu: string | null;
  categorie: string | null;
  porteur: string | null;
  source_type: string | null;
  quartier: string | null;
}

interface ConseilRow {
  type: string;
  titre: string;
  description: string | null;
  contenu: string | null;
}

// Detect if message is a greeting or conversational filler (not a real question)
function isGreetingOrConversational(question: string): "greeting" | "thanks" | "farewell" | "conversational" | null {
  const trimmed = question.trim().toLowerCase();

  // Greetings
  const greetingPatterns = [
    /^(bonjour|bonsoir|salut|hello|hi|hey|coucou|salam|yo|bsr|bjr|wesh)[\s!.,?]*$/,
    /^(bonjour|bonsoir|salut|hello|hi|hey|coucou|salam)\s+(aminata|tout le monde)[\s!.,?]*$/,
  ];
  for (const pattern of greetingPatterns) {
    if (pattern.test(trimmed)) return "greeting";
  }

  // Farewells
  if (/^(au revoir|a bientot|à bientôt|bye|ciao|bonne journée|bonne soirée|bonne nuit)[\s!.,?]*$/.test(trimmed)) {
    return "farewell";
  }

  // Thanks
  if (/^(merci|merci beaucoup|merci bien|je te remercie|je vous remercie)[\s!.,?]*$/.test(trimmed)) {
    return "thanks";
  }

  // Conversational fillers
  const conversationalPatterns = [
    /^(ok|d'accord|d accord|bien|super|parfait|genial|top|cool|nice)[\s!.,?]*$/,
    /^(ça va|ca va|comment vas-tu|comment tu vas|tu vas bien)[\s!.,?]*$/,
    /^(oui|non|ouais|nan|mouais|bof)[\s!.,?]*$/,
  ];
  for (const pattern of conversationalPatterns) {
    if (pattern.test(trimmed)) return "conversational";
  }

  return null;
}

// Generate a natural response for non-question messages
function getConversationalReply(intent: string): string {
  const greetingReplies = [
    "Bonjour ! Je suis Aminata, votre guide communautaire sur les inondations en Afrique de l'Ouest. Comment puis-je vous aider aujourd'hui ? Vous pouvez me poser des questions sur les signes avant-coureurs, les zones a risque, ou les conseils de securite.",
    "Salut ! Ravie de vous retrouver. Je suis la pour vous orienter sur tout ce qui touche aux inondations dans votre quartier. Quelle est votre question ?",
    "Bonjour et bienvenue ! Aminata a votre service. N'hesitez pas a me poser vos questions sur les risques d'inondation, la prevention ou les gestes a adopter.",
  ];

  const thanksReplies = [
    "Je vous en prie ! N'hesitez pas si vous avez d'autres questions sur les inondations, la prevention ou les zones a risque dans votre quartier.",
    "Avec plaisir ! Je reste disponible si vous souhaitez en savoir plus sur les signes precurseurs ou les conseils de securite.",
  ];

  const farewellReplies = [
    "Au revoir ! Prenez soin de vous et n'hesitez pas a revenir si vous avez des questions sur les inondations. Restez vigilant !",
    "A bientot ! Je serai la si vous avez besoin d'informations sur les risques d'inondation. Bonne continuation !",
  ];

  const conversationalReplies = [
    "Je suis la pour vous aider ! Posez-moi une question sur les inondations — signes avant-coureurs, zones a risque, ou conseils de securite — et je chercherai dans le savoir communautaire documente.",
    "N'hesitez pas a me poser une question precise sur les inondations dans votre quartier. Je peux vous informer sur la prevention, les gestes a adopter, ou les retours d'experience de la communaute.",
  ];

  let replies: string[];
  switch (intent) {
    case "greeting":
      replies = greetingReplies;
      break;
    case "thanks":
      replies = thanksReplies;
      break;
    case "farewell":
      replies = farewellReplies;
      break;
    default:
      replies = conversationalReplies;
      break;
  }

  return replies[Math.floor(Math.random() * replies.length)];
}

function extractKeywords(question: string): string[] {
  const stopWords = new Set([
    "dans",
    "pour",
    "avec",
    "quel",
    "quels",
    "quelle",
    "quelles",
    "comment",
    "quand",
    "faire",
    "sont",
    "est",
    "les",
    "des",
    "une",
    "mon",
    "mes",
    "votre",
    "notre",
    "cette",
    "tout",
    "tous",
    "plus",
    "aussi",
  ]);
  return question
    .toLowerCase()
    .split(/[\s,;.!?']+/)
    .filter((w) => w.length > 3 && !stopWords.has(w));
}

function detectIntention(question: string): string {
  const lower = question.toLowerCase();
  if (
    lower.includes("pendant") ||
    lower.includes("maintenant") ||
    lower.includes("en cours") ||
    lower.includes("evacu")
  ) {
    return "%evacuation%";
  }
  if (
    lower.includes("apres") ||
    lower.includes("après") ||
    lower.includes("aprés") ||
    lower.includes("nettoy") ||
    lower.includes("retour")
  ) {
    return "%apres%";
  }
  return "%prevention%";
}

function scoreFiche(
  fiche: KnowledgeFiche,
  keywords: string[],
  userQuartier: string | null
): number {
  let score = 0;
  if (
    userQuartier &&
    fiche.quartier &&
    fiche.quartier.toLowerCase().includes(userQuartier.toLowerCase())
  ) {
    score += 5;
  }
  const searchable =
    `${fiche.titre ?? ""} ${fiche.contenu ?? ""}`.toLowerCase();
  for (const kw of keywords) {
    if (searchable.includes(kw)) {
      score += 2;
    }
  }
  return score;
}

async function callGemini(
  apiKey: string,
  systemPrompt: string,
  history: HistoryMessage[],
  userPrompt: string
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;

  // Build contents with conversation history
  const contents: Array<{ role: string; parts: Array<{ text: string }> }> = [];

  // Add history messages for context
  for (const msg of history) {
    contents.push({
      role: msg.role === "user" ? "user" : "model",
      parts: [{ text: msg.content }],
    });
  }

  // Add current user prompt
  contents.push({
    role: "user",
    parts: [{ text: userPrompt }],
  });

  const body = {
    contents,
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 1024,
      topP: 0.9,
    },
    safetySettings: [
      { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
      { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
      {
        category: "HARM_CATEGORY_SEXUALLY_EXPLICIT",
        threshold: "BLOCK_NONE",
      },
      {
        category: "HARM_CATEGORY_DANGEROUS_CONTENT",
        threshold: "BLOCK_NONE",
      },
    ],
  };

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Gemini API error ${response.status}: ${errorText}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error("No text in Gemini response");
  }
  return text;
}

function buildLocalFallbackReply(
  top5: { fiche: KnowledgeFiche; score: number }[],
  conseilsList: ConseilRow[]
): string {
  if (top5.length === 0 && conseilsList.length === 0) {
    return "Je n'ai pas encore de savoir documente sur ce sujet pour votre quartier. Vous pouvez partager votre experience dans l'onglet Savoir ou lancer un signalement SOS si c'est urgent.";
  }

  let reply =
    "Voici ce que la communaute a documente sur votre question :\n\n";

  if (top5.length > 0) {
    top5.forEach(({ fiche }) => {
      const porteurLabel = fiche.porteur ?? "Communaute";
      const sourceLabel = fiche.source_type ?? "savoir";
      const contenuText = fiche.contenu ?? "";
      reply += `- ${fiche.titre} (${porteurLabel}, ${sourceLabel}) : ${contenuText}\n\n`;
    });
  }

  if (conseilsList.length > 0) {
    reply += "Conseils pratiques :\n";
    conseilsList.forEach((c) => {
      const text = c.description ?? c.contenu ?? "";
      reply += `- ${text}\n`;
    });
    reply += "\n";
  }

  return reply;
}

Deno.serve(async (req: Request) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  try {
    const body = (await req.json()) as RequestBody;
    const { question, quartier, commune, history } = body;

    if (
      !question ||
      typeof question !== "string" ||
      question.trim().length === 0
    ) {
      return new Response(
        JSON.stringify({ error: "Missing or empty 'question' field" }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }

    // Detect greetings and conversational messages — respond without DB lookup
    const conversationalIntent = isGreetingOrConversational(question);
    if (conversationalIntent) {
      const reply = getConversationalReply(conversationalIntent);
      return new Response(
        JSON.stringify({
          reply,
          sources: [],
          disclaimer: null,
          model: null,
          generatedBy: "local",
        }),
        {
          status: 200,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }

    // Initialize Supabase client with service role key
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabaseClient = createClient(supabaseUrl, supabaseServiceKey);

    const keywords = extractKeywords(question);

    // Query community_knowledge (validated only)
    let knowledgeQuery = supabaseClient
      .from("community_knowledge")
      .select("id, titre, contenu, categorie, porteur, source_type, quartier")
      .eq("validated", true)
      .limit(20);

    if (quartier) {
      knowledgeQuery = knowledgeQuery.or(
        `quartier.ilike.%${quartier}%,quartier.is.null`
      );
    }

    const { data: fiches, error: fichesError } = await knowledgeQuery;

    if (fichesError) {
      throw new Error(`DB error: ${fichesError.message}`);
    }

    const allFiches = (fiches ?? []) as KnowledgeFiche[];

    // Score and rank fiches
    const scored = allFiches.map((f) => ({
      fiche: f,
      score: scoreFiche(f, keywords, quartier),
    }));
    scored.sort((a, b) => b.score - a.score);
    const top5 = scored.slice(0, 5).filter((s) => s.score > 0);

    // Query conseils based on detected intention
    const intentionFilter = detectIntention(question);
    const { data: conseils } = await supabaseClient
      .from("conseils")
      .select("type, titre, description, contenu")
      .ilike("type", intentionFilter)
      .limit(3);

    const conseilsList = (conseils ?? []) as ConseilRow[];

    // Build sources for the response
    const sources = top5.map(({ fiche }) => ({
      id: fiche.id,
      titre: fiche.titre,
      porteur: fiche.porteur,
      categorie: fiche.categorie,
      source_type: fiche.source_type,
      quartier: fiche.quartier,
    }));

    // Read Gemini API key from environment (set via Supabase secrets)
    const geminiApiKey = Deno.env.get("GEMINI_API_KEY") ?? "";

    if (!geminiApiKey) {
      // Fallback: return local-style response without AI
      console.warn(
        "GEMINI_API_KEY not set — falling back to local response mode"
      );
      const reply = buildLocalFallbackReply(top5, conseilsList);
      return new Response(
        JSON.stringify({
          reply,
          sources,
          disclaimer: DISCLAIMER_TEXT,
          model: null,
          generatedBy: "local",
        }),
        {
          status: 200,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }

    // Build context for Gemini from Supabase data
    let context = "";

    if (top5.length > 0) {
      context += "=== SAVOIRS COMMUNAUTAIRES DOCUMENTES ===\n";
      top5.forEach(({ fiche }, i) => {
        context += `\n[Fiche ${i + 1}] ${fiche.titre}\n`;
        context += `Quartier: ${fiche.quartier ?? "Non specifie"}\n`;
        context += `Categorie: ${fiche.categorie ?? "Non classe"}\n`;
        context += `Source: ${fiche.porteur ?? "Communaute"} (${fiche.source_type ?? "savoir"})\n`;
        context += `Contenu: ${fiche.contenu ?? "Pas de details"}\n`;
      });
    }

    if (conseilsList.length > 0) {
      context += "\n=== CONSEILS PRATIQUES ===\n";
      conseilsList.forEach((c, i) => {
        context += `\n[Conseil ${i + 1}] ${c.titre ?? c.type}\n`;
        context += `Type: ${c.type}\n`;
        context += `Contenu: ${c.description ?? c.contenu ?? ""}\n`;
      });
    }

    if (!context) {
      context =
        "Aucun savoir documente trouve pour cette question specifique.";
    }

    const locationInfo = [
      quartier ? `Quartier: ${quartier}` : null,
      commune ? `Commune: ${commune}` : null,
    ]
      .filter(Boolean)
      .join(", ");

    const userPrompt = `Contexte documentaire disponible :\n${context}\n\nLocalisation de l'utilisateur : ${locationInfo || "Non specifie"}\n\nQuestion de l'utilisateur : ${question}\n\nReponds de maniere concise et utile en te basant UNIQUEMENT sur le contexte ci-dessus. Si les informations sont insuffisantes, dis-le honnetement.`;

    // Sanitize history - only take last 4 messages
    const sanitizedHistory = Array.isArray(history)
      ? history.slice(-4).map((msg) => ({
          role: msg.role === "user" ? ("user" as const) : ("assistant" as const),
          content: typeof msg.content === "string" ? msg.content.slice(0, 500) : "",
        }))
      : [];

    // Call Gemini API with history context
    const reply = await callGemini(
      geminiApiKey,
      SYSTEM_PROMPT,
      sanitizedHistory,
      userPrompt
    );

    const modelLabel = `gemini:${GEMINI_MODEL}`;

    return new Response(
      JSON.stringify({
        reply,
        sources,
        disclaimer: DISCLAIMER_TEXT,
        model: modelLabel,
        generatedBy: "ai",
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("agent-orientation error:", message);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }
});

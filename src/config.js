// Configuration lue dans les variables d'environnement.
// Les secrets (clés API, secret du webhook) ne sont jamais écrits dans le code :
// ils se saisissent dans le tableau de bord de l'hébergeur (Render ou Railway).

function bool(value, fallback) {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "oui"].includes(String(value).trim().toLowerCase());
}

function int(value, fallback) {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) ? n : fallback;
}

function list(value) {
  return String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// La clé Bird indique sa région (bk_us1_... ou bk_eu1_...), qui choisit l'hôte de l'API.
export function birdBaseUrl(apiKey, override) {
  if (override) return override.replace(/\/+$/, "");
  const match = /^b[km]_([a-z]{2}[0-9]+)_/.exec(apiKey ?? "");
  const region = match ? match[1] : "us1";
  return `https://${region}.platform.bird.com`;
}

export function loadConfig(env = process.env) {
  const config = {
    port: int(env.PORT, 3000),
    birdApiKey: env.BIRD_API_KEY ?? "",
    birdWebhookSecret: env.BIRD_WEBHOOK_SECRET ?? "",
    anthropicApiKey: env.ANTHROPIC_API_KEY ?? "",
    businessNumber: env.BUSINESS_NUMBER ?? "+237659939340",
    ownerWhatsapp: env.OWNER_WHATSAPP ?? "",
    model: env.CLAUDE_MODEL || "claude-opus-5-5",
    effort: env.CLAUDE_EFFORT || "low",
    // Par sécurité, le bot démarre en mode test : il écrit ses réponses dans les logs sans rien envoyer.
    dryRun: bool(env.DRY_RUN, true),
    // Si rempli, le bot ne répond qu'à ces numéros (utile pour tester avec son propre téléphone).
    testOnlyNumbers: list(env.TEST_ONLY_NUMBERS),
    // Délai d'attente pour regrouper plusieurs messages envoyés d'affilée par un client.
    debounceMs: int(env.DEBOUNCE_MS, 3000),
    // Si un humain a répondu depuis l'app WhatsApp Business, le bot se tait pendant ce temps.
    humanPauseMinutes: int(env.HUMAN_PAUSE_MINUTES, 240),
    // Après un passage à un conseiller, le bot se tait pendant ce temps pour ce client.
    handoffPauseHours: int(env.HANDOFF_PAUSE_HOURS, 12),
    historyHours: int(env.HISTORY_HOURS, 24),
  };
  config.birdBaseUrl = birdBaseUrl(config.birdApiKey, env.BIRD_API_BASE_URL);
  return config;
}

export function missingSecrets(config) {
  const missing = [];
  if (!config.birdApiKey) missing.push("BIRD_API_KEY");
  if (!config.birdWebhookSecret) missing.push("BIRD_WEBHOOK_SECRET");
  if (!config.anthropicApiKey) missing.push("ANTHROPIC_API_KEY");
  return missing;
}

// Logique du bot : reçoit les événements whatsapp.received, regroupe les messages
// envoyés d'affilée, vérifie qu'aucun humain n'a repris la conversation, puis répond.

export const SENSITIVE_KEYWORDS = [
  "arnaque", "arnaquer", "arnaqueur", "escroc", "escroquerie", "fraude", "frauduleux",
  "plainte", "porter plainte", "rembourse", "remboursement", "avocat", "police",
  "gendarmerie", "justice", "tribunal", "proces", "huissier", "litige", "voleur", "vole",
  "pirate", "hacke", "menace", "bceao", "scam", "scammer", "fraud", "complaint", "refund",
  "lawyer", "lawsuit", "chargeback", "stolen", "hacked",
];

export const MESSAGES = {
  handoffFr:
    "Merci pour votre message. Je transmets votre demande à un conseiller GOESPAY, qui reprendra cette conversation ici dès que possible. Vous pouvez aussi écrire à support@goespay.io.",
  handoffEn:
    "Thank you for your message. I am passing your request to a GOESPAY advisor, who will continue this conversation here as soon as possible. You can also write to support@goespay.io.",
};

// Minuscules, sans accents, pour comparer les mots-clés.
export function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

export function findSensitiveKeyword(text) {
  const t = ` ${normalize(text).replace(/[^a-z0-9]+/g, " ")} `;
  return SENSITIVE_KEYWORDS.find((k) => t.includes(` ${k} `) || t.includes(` ${k}s `)) ?? null;
}

export function looksEnglish(text) {
  const t = ` ${normalize(text).replace(/[^a-z]+/g, " ")} `;
  const en = [" the ", " hello ", " hi ", " my ", " please ", " how ", " what ", " money ", " i ", " is ", " you "];
  const fr = [" le ", " la ", " les ", " bonjour ", " je ", " mon ", " vous ", " est ", " pour ", " comment "];
  const score = (words) => words.filter((w) => t.includes(w)).length;
  return score(en) > score(fr);
}

// Texte lisible d'un message Bird, pour Claude.
export function describeMessage(m) {
  if (m.text?.body) return m.text.body;
  if (m.interactive_reply) {
    const r = m.interactive_reply.button ?? m.interactive_reply.list;
    return r?.text ?? "[Le client a appuyé sur un bouton]";
  }
  if (m.image) return m.image.caption ? `[Image] ${m.image.caption}` : "[Le client a envoyé une image sans texte]";
  if (m.document)
    return m.document.caption ? `[Document] ${m.document.caption}` : "[Le client a envoyé un document sans texte]";
  if (m.video) return m.video.caption ? `[Vidéo] ${m.video.caption}` : "[Le client a envoyé une vidéo sans texte]";
  if (m.audio) return "[Le client a envoyé une note vocale, que vous ne pouvez pas écouter]";
  if (m.sticker) return "[Autocollant]";
  if (m.location) return "[Le client a partagé une position]";
  if (m.contact_cards) return "[Le client a partagé un contact]";
  if (m.template) return "[Message modèle envoyé par GOESPAY]";
  if (m.interactive?.body_text) return m.interactive.body_text;
  return "[Message d'un type non pris en charge]";
}

const hasTag = (m, name, value) => (m.tags ?? []).some((t) => t.name === name && (!value || t.value === value));

// Convertit l'historique Bird en messages pour l'API Claude (alternance client / GOESPAY).
export function toClaudeMessages(history) {
  const turns = [];
  for (const m of history) {
    const role = m.direction === "inbound" ? "user" : "assistant";
    let text = describeMessage(m);
    if (role === "assistant" && m.origin === "business_app_echo") text = `[Réponse d'un conseiller GOESPAY] ${text}`;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content += `\n${text}`;
    else turns.push({ role, content: text });
  }
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns;
}

// Décide si le bot doit se taire, d'après l'historique.
export function silenceReason(history, now, { humanPauseMinutes, handoffPauseHours }) {
  const humanCutoff = now - humanPauseMinutes * 60_000;
  const handoffCutoff = now - handoffPauseHours * 3_600_000;
  for (const m of history) {
    if (m.direction !== "outbound") continue;
    const at = Date.parse(m.created_at);
    if (m.origin === "business_app_echo" && at >= humanCutoff) return "un conseiller a répondu depuis l'app";
    if (hasTag(m, "bot", "handoff") && at >= handoffCutoff) return "conversation déjà transmise à un conseiller";
  }
  return null;
}

export function createBot({ config, bird, generateReply, logger = console, now = () => Date.now() }) {
  const seenEvents = new Map(); // webhook-id -> expiration
  const pending = new Map(); // contact -> { timer, messages: [] }
  const ownerDigits = config.ownerWhatsapp.replace(/\D/g, "");
  const testOnly = new Set(config.testOnlyNumbers.map((n) => n.replace(/\D/g, "")));

  function alreadySeen(id) {
    const t = now();
    for (const [k, exp] of seenEvents) if (exp < t) seenEvents.delete(k);
    if (seenEvents.has(id)) return true;
    seenEvents.set(id, t + 24 * 3_600_000);
    return false;
  }

  async function send({ to, body, tag, inReplyTo }) {
    if (config.dryRun) {
      logger.info(`[TEST, rien n'est envoyé] à ${to} (${tag}) : ${body}`);
      return;
    }
    await bird.sendText({
      from: config.businessNumber,
      to,
      body,
      tags: [{ name: "bot", value: tag }],
      inReplyTo,
    });
  }

  async function notifyOwner(contact, displayName, reason, lastText) {
    if (!config.ownerWhatsapp) return;
    const body = `Bot GOESPAY : conversation à reprendre avec ${displayName || "un client"} (${contact}). Motif : ${reason}. Dernier message : "${String(lastText).slice(0, 300)}"`;
    try {
      await send({ to: config.ownerWhatsapp, body, tag: "alerte" });
    } catch (err) {
      // WhatsApp refuse un message libre si le propriétaire n'a pas écrit au numéro dans les 24 h.
      logger.warn(`Alerte au propriétaire non envoyée : ${err.message}`);
    }
  }

  async function processContact(contact) {
    const entry = pending.get(contact);
    pending.delete(contact);
    if (!entry) return;
    const latest = entry.messages[entry.messages.length - 1];
    const displayName = latest.from?.display_name ?? "";
    const newText = entry.messages.map(describeMessage).join("\n");

    const since = new Date(now() - config.historyHours * 3_600_000).toISOString();
    let history = [];
    try {
      history = await bird.conversationWith(contact, since);
    } catch (err) {
      logger.warn(`Historique indisponible pour ${contact} : ${err.message}`);
    }
    // S'assure que les nouveaux messages figurent dans l'historique.
    const known = new Set(history.map((m) => m.id));
    for (const m of entry.messages) {
      if (!known.has(m.whatsapp_id)) history.push({ ...m, id: m.whatsapp_id, created_at: new Date(now()).toISOString() });
    }

    const quiet = silenceReason(history, now(), config);
    if (quiet) {
      logger.info(`Pas de réponse à ${contact} : ${quiet}.`);
      return;
    }

    const english = looksEnglish(newText);
    const keyword = findSensitiveKeyword(newText);
    if (keyword) {
      logger.info(`Mot sensible "${keyword}" chez ${contact} : passage à un conseiller.`);
      await send({ to: contact, body: english ? MESSAGES.handoffEn : MESSAGES.handoffFr, tag: "handoff", inReplyTo: latest.whatsapp_id });
      await notifyOwner(contact, displayName, `mot sensible "${keyword}"`, newText);
      return;
    }

    let result;
    try {
      result = await generateReply(toClaudeMessages(history));
    } catch (err) {
      logger.error(`Erreur Claude pour ${contact} : ${err.message}`);
      result = { reply: "", handoff: true, reason: "erreur technique du bot" };
    }

    const reply = (result.reply || (english ? MESSAGES.handoffEn : MESSAGES.handoffFr)).replace(/\s*\u2014\s*/g, ", ").slice(0, 1500);
    await send({ to: contact, body: reply, tag: result.handoff ? "handoff" : "auto" });
    if (result.handoff) await notifyOwner(contact, displayName, result.reason || "demande transmise", newText);
  }

  // Point d'entrée : un événement webhook Bird déjà vérifié.
  function handleEvent(event, webhookId) {
    if (webhookId && alreadySeen(webhookId)) return "doublon";
    if (event?.type !== "whatsapp.received") return "ignoré";
    const data = event.data ?? {};
    if (data.direction !== "inbound" || data.to?.group_id) return "ignoré";
    if (data.to?.phone_number && data.to.phone_number !== config.businessNumber) return "autre numéro";

    const contact = data.from?.phone_number || data.from?.bsuid;
    if (!contact) return "sans contact";
    const digits = contact.replace(/\D/g, "");
    if (ownerDigits && digits === ownerDigits) return "propriétaire";
    if (testOnly.size && !testOnly.has(digits)) return "hors liste de test";

    const entry = pending.get(contact) ?? { messages: [] };
    clearTimeout(entry.timer);
    entry.messages.push(data);
    entry.timer = setTimeout(() => {
      processContact(contact).catch((err) => logger.error(`Échec du traitement pour ${contact} : ${err.message}`));
    }, config.debounceMs);
    pending.set(contact, entry);
    return "en file";
  }

  return { handleEvent, processContact };
}

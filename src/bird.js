// Appels à l'API Bird (WhatsApp).
// Envoi : POST /v1/whatsapp/messages  (https://bird.com/docs/api/reference/create-whatsapp-message)
// Lecture : GET /v1/whatsapp/messages (https://bird.com/docs/api/reference/list-whatsapp-messages)
// Authentification : en-tête "Authorization: Bearer bk_..." (https://bird.com/docs/api/authentication)

export class BirdError extends Error {
  constructor(status, body) {
    super(`Bird API ${status}: ${typeof body === "string" ? body : JSON.stringify(body)}`);
    this.status = status;
    this.body = body;
  }
}

export function createBirdClient({ apiKey, baseUrl, fetchImpl = fetch }) {
  async function request(method, path, { query, body, idempotencyKey } = {}) {
    const url = new URL(path, baseUrl);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v === undefined || v === null || v === "") continue;
      for (const item of Array.isArray(v) ? v : [v]) url.searchParams.append(k, String(item));
    }
    const headers = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

    const res = await fetchImpl(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let parsed = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // réponse non JSON : on garde le texte
    }
    if (!res.ok) throw new BirdError(res.status, parsed);
    return parsed;
  }

  return {
    // Envoie un texte libre. Possible seulement dans la fenêtre de 24 h ouverte par le client.
    sendText({ from, to, body, tags, inReplyTo, idempotencyKey }) {
      const payload = { from, to, text: { body } };
      if (tags?.length) payload.tags = tags;
      if (inReplyTo) payload.in_reply_to_message_id = inReplyTo;
      return request("POST", "/v1/whatsapp/messages", { body: payload, idempotencyKey });
    },

    // Messages récents échangés avec un contact, dans les deux sens, du plus ancien au plus récent.
    async conversationWith(contactId, sinceIso, limit = 30) {
      const [inbound, outbound] = await Promise.all([
        request("GET", "/v1/whatsapp/messages", {
          query: { direction: "inbound", from: contactId, created_after: sinceIso, limit },
        }),
        request("GET", "/v1/whatsapp/messages", {
          query: { direction: "outbound", to: contactId, created_after: sinceIso, limit },
        }),
      ]);
      const all = [...(inbound?.data ?? []), ...(outbound?.data ?? [])].filter(
        (m) => !m.to?.group_id,
      );
      all.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
      return all;
    },
  };
}

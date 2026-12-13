// Génération de la réponse avec l'API Claude (SDK officiel @anthropic-ai/sdk).
// - Modèle par défaut : claude-opus-5-5, effort "low" pour répondre vite.
// - Sortie structurée JSON : { reply, handoff, reason }.
// - Repli côté serveur si le modèle décline une demande (fallbacks: "default").

import Anthropic from "@anthropic-ai/sdk";

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string" },
    handoff: { type: "boolean" },
    reason: { type: "string" },
  },
  required: ["reply", "handoff", "reason"],
  additionalProperties: false,
};

export function createResponder({ apiKey, model, effort, systemPrompt, client }) {
  const anthropic = client ?? new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 });

  return async function generateReply(messages) {
    const response = await anthropic.beta.messages.create({
      model,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      // Consignes stables en premier, mises en cache pour réduire le coût et le délai.
      system: [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }],
      output_config: {
        effort,
        format: { type: "json_schema", schema: OUTPUT_SCHEMA },
      },
      messages,
    });

    if (response.stop_reason === "refusal") {
      return { reply: "", handoff: true, reason: "Le modèle a décliné la demande." };
    }
    if (response.stop_reason === "max_tokens") {
      return { reply: "", handoff: true, reason: "Réponse du modèle tronquée." };
    }

    const text = response.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");
    try {
      const parsed = JSON.parse(text);
      return {
        reply: String(parsed.reply ?? "").trim(),
        handoff: Boolean(parsed.handoff),
        reason: String(parsed.reason ?? ""),
      };
    } catch {
      return { reply: "", handoff: true, reason: "Réponse du modèle illisible." };
    }
  };
}

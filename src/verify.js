// Vérification de la signature des webhooks Bird (norme Standard Webhooks).
// Source : https://bird.com/docs/guides/webhooks#verify-signatures
// Signature = HMAC-SHA256 de "{webhook-id}.{webhook-timestamp}.{corps brut}",
// avec pour clé le secret sans le préfixe "whsec_", décodé en base64.

import { createHmac, timingSafeEqual } from "node:crypto";

const TOLERANCE_SECONDS = 300; // Bird recommande de refuser au-delà de 5 minutes.

export function verifyBirdSignature(rawBody, headers, secret, nowSeconds = Date.now() / 1000) {
  const id = headers["webhook-id"];
  const timestamp = headers["webhook-timestamp"];
  const signatureHeader = headers["webhook-signature"];
  if (!id || !timestamp || !signatureHeader || !secret) return false;

  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > TOLERANCE_SECONDS) return false;

  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  const expected = createHmac("sha256", key)
    .update(`${id}.${timestamp}.`)
    .update(rawBody)
    .digest();

  // Pendant une rotation du secret, l'en-tête peut contenir plusieurs signatures.
  return String(signatureHeader)
    .split(" ")
    .some((part) => {
      const [version, value] = part.split(",");
      if (version !== "v1" || !value) return false;
      const given = Buffer.from(value, "base64");
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
}

// Serveur HTTP : reçoit les webhooks Bird sur POST /webhooks/bird.
// Bird attend une réponse 2xx en moins de 15 secondes : on accuse réception tout de suite,
// puis le bot traite le message en arrière-plan.

import http from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadConfig, missingSecrets } from "./config.js";
import { verifyBirdSignature } from "./verify.js";
import { createBirdClient } from "./bird.js";
import { createResponder } from "./claude.js";
import { createBot } from "./bot.js";

const MAX_BODY_BYTES = 1_000_000;

export function createServer({ config, bot, logger = console }) {
  return http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, mode: config.dryRun ? "test (aucun envoi)" : "production" }));
      return;
    }

    if (req.method !== "POST" || url.pathname !== "/webhooks/bird") {
      res.writeHead(404).end();
      return;
    }

    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) req.destroy();
      else chunks.push(chunk);
    });
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks);
      if (!verifyBirdSignature(rawBody, req.headers, config.birdWebhookSecret)) {
        // Un 400 fait réessayer Bird plus tard, ce qui laisse le temps de corriger un secret.
        logger.warn("Webhook refusé : signature invalide ou trop ancienne.");
        res.writeHead(400).end("invalid signature");
        return;
      }
      let event;
      try {
        event = JSON.parse(rawBody.toString("utf8"));
      } catch {
        res.writeHead(400).end("invalid json");
        return;
      }
      res.writeHead(200).end("ok");
      try {
        const outcome = bot.handleEvent(event, req.headers["webhook-id"]);
        logger.info(`Webhook ${event?.type ?? "?"} : ${outcome}`);
      } catch (err) {
        logger.error(`Erreur de traitement : ${err.message}`);
      }
    });
  });
}

function main() {
  const config = loadConfig();
  const missing = missingSecrets(config);
  if (missing.length) {
    // Sans clés, le service reste en ligne mais ne traite aucun message, en attendant la configuration.
    console.error(`Variables manquantes : ${missing.join(", ")}. Ajoutez-les dans l'hébergeur : le service redémarrera seul.`);
    http
      .createServer((req, res) => {
        const status = req.method === "GET" ? 200 : 503;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, mode: "en attente de configuration", variables_manquantes: missing }));
      })
      .listen(config.port, () => console.info(`Bot GOESPAY en attente de configuration sur le port ${config.port}.`));
    return;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const systemPrompt = readFileSync(path.join(here, "..", "prompts", "consignes-et-faq.md"), "utf8");

  const bird = createBirdClient({ apiKey: config.birdApiKey, baseUrl: config.birdBaseUrl });
  const generateReply = createResponder({
    apiKey: config.anthropicApiKey,
    model: config.model,
    effort: config.effort,
    systemPrompt,
  });
  const bot = createBot({ config, bird, generateReply });
  createServer({ config, bot }).listen(config.port, () => {
    console.info(
      `Bot GOESPAY à l'écoute sur le port ${config.port}, modèle ${config.model}, ` +
        `${config.dryRun ? "mode TEST (aucun message envoyé)" : "mode PRODUCTION"}.`,
    );
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();

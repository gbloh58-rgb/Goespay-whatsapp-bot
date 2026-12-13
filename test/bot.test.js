import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyBirdSignature } from "../src/verify.js";
import { birdBaseUrl, loadConfig } from "../src/config.js";
import { createBot, findSensitiveKeyword, toClaudeMessages, silenceReason } from "../src/bot.js";
import { createServer } from "../src/server.js";

const SECRET = "whsec_" + Buffer.from("secret-de-test-1234567890").toString("base64");

function sign(body, id = "msg_1", ts = Math.floor(Date.now() / 1000)) {
  const key = Buffer.from(SECRET.slice(6), "base64");
  const sig = createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
  return { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${sig}` };
}

const quietLogger = { info() {}, warn() {}, error() {} };

function inbound(text, from = "+22990000001", id = "wam_in1") {
  return {
    type: "whatsapp.received",
    timestamp: new Date().toISOString(),
    data: {
      whatsapp_id: id,
      direction: "inbound",
      from: { phone_number: from, display_name: "Client Test" },
      to: { phone_number: "+237659939340" },
      text: { body: text },
    },
  };
}

function makeBot(overrides = {}, history = []) {
  const config = { ...loadConfig({ DRY_RUN: "false", DEBOUNCE_MS: "1" }), ...overrides };
  const sent = [];
  const bird = {
    async sendText(p) { sent.push(p); return { id: "wam_out" }; },
    async conversationWith() { return history; },
  };
  const calls = [];
  const generateReply = async (messages) => {
    calls.push(messages);
    return { reply: "Bonjour, voici la réponse.", handoff: false, reason: "" };
  };
  const bot = createBot({ config, bird, generateReply, logger: quietLogger });
  return { bot, sent, calls, config };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("signature valide acceptée, signature fausse ou ancienne refusée", () => {
  const body = JSON.stringify({ a: 1 });
  assert.equal(verifyBirdSignature(Buffer.from(body), sign(body), SECRET), true);
  assert.equal(verifyBirdSignature(Buffer.from(body + " "), sign(body), SECRET), false);
  const old = sign(body, "msg_1", Math.floor(Date.now() / 1000) - 600);
  assert.equal(verifyBirdSignature(Buffer.from(body), old, SECRET), false);
});

test("la région de l'API vient du préfixe de la clé", () => {
  assert.equal(birdBaseUrl("bk_eu1_abc"), "https://eu1.platform.bird.com");
  assert.equal(birdBaseUrl("bk_us1_abc"), "https://us1.platform.bird.com");
});

test("mode test par défaut", () => {
  assert.equal(loadConfig({}).dryRun, true);
});

test("mots sensibles détectés malgré accents et majuscules", () => {
  assert.equal(findSensitiveKeyword("C'est une ARNAQUE !"), "arnaque");
  assert.equal(findSensitiveKeyword("Je veux être remboursé"), "rembourse");
  assert.equal(findSensitiveKeyword("Je vais porter plainte"), "plainte");
  assert.equal(findSensitiveKeyword("Comment créer la carte ?"), null);
});

test("réponse normale envoyée au client avec le tag bot=auto", async () => {
  const { bot, sent, calls } = makeBot();
  assert.equal(bot.handleEvent(inbound("Bonjour, comment créer la carte ?"), "w1"), "en file");
  await wait(30);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "+22990000001");
  assert.equal(sent[0].from, "+237659939340");
  assert.deepEqual(sent[0].tags, [{ name: "bot", value: "auto" }]);
  assert.equal(calls[0].at(-1).role, "user");
});

test("même webhook reçu deux fois : une seule réponse", async () => {
  const { bot, sent } = makeBot();
  bot.handleEvent(inbound("Bonjour"), "dup");
  assert.equal(bot.handleEvent(inbound("Bonjour"), "dup"), "doublon");
  await wait(30);
  assert.equal(sent.length, 1);
});

test("mot sensible : passage à un conseiller sans appeler Claude, alerte au propriétaire", async () => {
  const { bot, sent, calls } = makeBot({ ownerWhatsapp: "+22997000000" });
  bot.handleEvent(inbound("Vous êtes des escrocs, je vais porter plainte"), "w2");
  await wait(30);
  assert.equal(calls.length, 0);
  assert.equal(sent[0].tags[0].value, "handoff");
  assert.equal(sent[1].to, "+22997000000");
});

test("silence si un conseiller a répondu depuis l'app récemment", async () => {
  const history = [
    { id: "a", direction: "outbound", origin: "business_app_echo", created_at: new Date().toISOString(), text: { body: "Je regarde" } },
  ];
  const { bot, sent } = makeBot({}, history);
  bot.handleEvent(inbound("Merci"), "w3");
  await wait(30);
  assert.equal(sent.length, 0);
});

test("silence après un passage à un conseiller", () => {
  const history = [{ direction: "outbound", tags: [{ name: "bot", value: "handoff" }], created_at: new Date().toISOString() }];
  assert.ok(silenceReason(history, Date.now(), { humanPauseMinutes: 240, handoffPauseHours: 12 }));
});

test("plusieurs messages d'affilée : une seule réponse", async () => {
  const { bot, sent } = makeBot({ debounceMs: 20 });
  bot.handleEvent(inbound("Bonjour", "+22990000001", "m1"), "a1");
  bot.handleEvent(inbound("Je veux la carte", "+22990000001", "m2"), "a2");
  await wait(80);
  assert.equal(sent.length, 1);
});

test("liste de test : les autres numéros sont ignorés", () => {
  const { bot } = makeBot({ testOnlyNumbers: ["+22991111111"] });
  assert.equal(bot.handleEvent(inbound("Bonjour"), "t1"), "hors liste de test");
});

test("historique converti en tours alternés qui commencent par le client", () => {
  const msgs = toClaudeMessages([
    { direction: "outbound", text: { body: "Ancien message" } },
    { direction: "inbound", text: { body: "Bonjour" } },
    { direction: "inbound", text: { body: "Vous êtes là ?" } },
    { direction: "outbound", origin: "business_app_echo", text: { body: "Oui" } },
    { direction: "inbound", audio: {} },
  ]);
  assert.deepEqual(msgs.map((m) => m.role), ["user", "assistant", "user"]);
  assert.match(msgs[0].content, /Vous êtes là/);
  assert.match(msgs[1].content, /conseiller GOESPAY/);
});

test("serveur : 400 sur signature invalide, 200 sur signature valide", async () => {
  const { bot } = makeBot();
  const config = { ...loadConfig({}), birdWebhookSecret: SECRET };
  const server = createServer({ config, bot, logger: quietLogger }).listen(0);
  const port = server.address().port;
  const body = JSON.stringify(inbound("Bonjour"));
  const bad = await fetch(`http://localhost:${port}/webhooks/bird`, { method: "POST", body, headers: { "webhook-id": "x", "webhook-timestamp": "1", "webhook-signature": "v1,AAA" } });
  assert.equal(bad.status, 400);
  const good = await fetch(`http://localhost:${port}/webhooks/bird`, { method: "POST", body, headers: sign(body, "srv1") });
  assert.equal(good.status, 200);
  server.close();
  await wait(30);
});

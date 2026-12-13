---
title: "Bot WhatsApp GOESPAY : guide de mise en ligne"
subtitle: "SUPPORT GOESPAY (+237 659 939 340), Bird et Claude"
date: "13 décembre 2026"
---

# 1. Ce que fait le bot

- Chaque message reçu sur le numéro SUPPORT GOESPAY arrive chez Bird, qui le transmet au bot en quelques secondes.
- Le bot attend 3 secondes pour regrouper les messages envoyés d'affilée, relit la conversation des dernières 24 heures, puis répond avec Claude, en français (vouvoiement) ou en anglais si le client écrit en anglais.
- Il répond uniquement avec les informations de la FAQ GOESPAY (fichier `prompts/consignes-et-faq.md`). Il ne parle jamais de crypto et n'invente ni frais, ni taux, ni promesse.
- Il passe la main à un conseiller quand :
    - le message contient un mot sensible (arnaque, fraude, plainte, remboursement, avocat, police, etc.) : réponse d'attente immédiate, sans passer par Claude ;
    - Claude juge que la demande dépasse la FAQ (transaction précise, compte bloqué, réclamation, demande d'un humain, image ou note vocale sans texte).
- Après un passage à un conseiller, le bot se tait 12 heures pour ce client.
- Si vous ou un membre de l'équipe répondez depuis l'application WhatsApp Business, le bot se tait 4 heures pour ce client. Vous gardez donc la main à tout moment, sans réglage.
- Si `OWNER_WHATSAPP` est rempli, le bot vous envoie une alerte WhatsApp à chaque passage à un conseiller.

# 2. Ce qu'il vous faut

1. Un compte GitHub (pour héberger le code de façon privée).
2. Un compte Render (render.com) ou Railway (railway.app).
3. Une clé API Claude (Console Anthropic).
4. Une clé API Bird et le secret du webhook Bird.

Vous saisissez vous-même les clés et le secret. Ne les envoyez à personne, ni par WhatsApp ni par e-mail.

# 3. Les secrets à créer vous-même

## 3.1 Clé API Claude (ANTHROPIC_API_KEY)

1. Ouvrez console.anthropic.com et connectez-vous (compte distinct de claude.ai).
2. Ajoutez un moyen de paiement dans Billing si ce n'est pas déjà fait.
3. Allez dans **API Keys**, puis **Create Key**. Nommez-la "Bot WhatsApp GOESPAY".
4. Copiez la clé (elle commence par `sk-ant-`). Elle ne s'affiche qu'une fois.

## 3.2 Clé API Bird (BIRD_API_KEY)

1. Dans le tableau de bord Bird, ouvrez **Platform tools** > **API keys**.
2. Créez une clé nommée "Bot WhatsApp GOESPAY" avec la permission **whatsapp** au niveau **write** (elle couvre l'envoi et la lecture des messages). Ne cochez rien d'autre.
3. Copiez la clé (elle commence par `bk_us1_` ou `bk_eu1_`). Elle ne s'affiche qu'une fois. Le bot choisit seul le bon serveur Bird d'après ce préfixe.

## 3.3 Secret du webhook Bird (BIRD_WEBHOOK_SECRET)

Il se crée à l'étape 5, une fois le bot en ligne, car Bird a besoin de son adresse.

# 4. Mettre le bot en ligne sur Render

1. Créez un dépôt GitHub **privé** (par exemple `goespay-whatsapp-bot`) et envoyez-y le contenu du dossier `goespay-whatsapp-bot` (sans dossier `node_modules`). Je peux le faire pour vous si vous me le demandez et connectez GitHub.
2. Sur Render : **New** > **Web Service**, puis choisissez ce dépôt.
3. Réglages :
    - Runtime : **Node**
    - Build Command : `npm install`
    - Start Command : `npm start`
    - Plan : un plan payant (Starter ou plus). Le plan gratuit met le service en veille après une période sans trafic, et le premier message après la veille attendrait près d'une minute.
4. Dans **Environment**, ajoutez ces variables :

| Variable | Valeur |
|---|---|
| ANTHROPIC_API_KEY | votre clé `sk-ant-...` |
| BIRD_API_KEY | votre clé `bk_...` |
| BIRD_WEBHOOK_SECRET | provisoirement `whsec_YQ==` (remplacée à l'étape 5) |
| BUSINESS_NUMBER | `+237659939340` |
| OWNER_WHATSAPP | vide pour l'instant (rempli à l'étape C) |
| DRY_RUN | `true` |
| TEST_ONLY_NUMBERS | votre numéro personnel |

5. Lancez le déploiement. Quand il est terminé, ouvrez `https://<nom-du-service>.onrender.com/health`. Vous devez voir `"ok":true` et `"mode":"test (aucun envoi)"`.

**Sur Railway** : **New Project** > **Deploy from GitHub repo**, même dépôt. Railway détecte Node et lance `npm start`. Ajoutez les mêmes variables dans **Variables**, puis dans **Settings** > **Networking**, cliquez **Generate Domain** pour obtenir l'adresse publique.

# 5. Brancher Bird sur le bot

1. Dans Bird : **Platform tools** > **Webhooks** > créer un endpoint.
2. URL : `https://<nom-du-service>.onrender.com/webhooks/bird`
3. Événement : cochez uniquement **whatsapp.received**.
4. Description : "Bot WhatsApp GOESPAY".
5. À la création, Bird affiche le **secret de signature** (il commence par `whsec_`) **une seule fois**. Copiez-le.
6. Sur Render, remplacez `BIRD_WEBHOOK_SECRET` par ce secret, puis enregistrez (Render redéploie seul).
7. Dans Bird, utilisez le bouton de test de l'endpoint. Le résultat doit indiquer une livraison acceptée.

# 6. Tester avant d'ouvrir aux clients

**Étape A, aucun envoi (DRY_RUN=true).** Depuis votre téléphone personnel, écrivez au numéro SUPPORT GOESPAY, par exemple "Bonjour, combien coûte la carte virtuelle ?". Dans Render, onglet **Logs**, vous devez voir une ligne `[TEST, rien n'est envoyé] ...` avec la réponse prévue. Aucun client ne reçoit rien.

Remarque : quand `OWNER_WHATSAPP` contient votre numéro, le bot ignore vos propres messages. C'est pourquoi il reste vide pendant les tests.

**Étape B, envoi réel à vous seul.** Passez `DRY_RUN` à `false` en gardant `TEST_ONLY_NUMBERS` avec votre numéro. Écrivez de nouveau : vous recevez la vraie réponse sur WhatsApp. Essayez aussi une phrase avec "arnaque" ou "remboursement" pour voir le passage à un conseiller.

**Étape C, ouverture à tous les clients.** Videz `TEST_ONLY_NUMBERS`, laissez `DRY_RUN=false`, et mettez votre numéro personnel (format `+229...`) dans `OWNER_WHATSAPP`. Le bot répond désormais à tous les clients, 24 h/24.

Pour couper le bot à tout moment : remettez `DRY_RUN=true`, ou mettez l'endpoint Bird en pause.

# 7. Les alertes "conversation à reprendre"

- WhatsApp n'autorise un message libre vers votre numéro personnel que si vous avez écrit au numéro SUPPORT GOESPAY dans les dernières 24 heures. Sinon l'alerte n'est pas envoyée, et elle reste visible dans les logs Render.
- Dans tous les cas, le message du client est visible dans l'application WhatsApp Business et dans **Conversations** chez Bird.

# 8. Modifier les réponses du bot

Toutes les consignes et la FAQ sont dans `prompts/consignes-et-faq.md`. Modifiez ce fichier sur GitHub : Render redéploie et le bot applique la nouvelle version.

Informations à confirmer avant l'ouverture aux clients (elles viennent de vos réponses rapides WhatsApp et ne figurent pas sur goespay.io) :

- bonus de bienvenue de 5 000 XOF, conditions dans la section Affiliation ;
- carte virtuelle : 2 USD à la création, aucun frais d'achat ni de tenue mensuels, 1 USD par rechargement, non disponible au Togo ;
- lien de vérification d'identité `app.goespay.io/kyc` ;
- e-mail `support@goespay.io`.

Repris de goespay.io le 13 décembre 2026 : frais à partir de 1,5 %, 47 pays sur 4 continents, la plupart des transferts en moins de 5 minutes et jusqu'à 24 heures selon le pays, service 24 h/24, liens Google Play, App Store et version web.

# 9. Réglages facultatifs

| Variable | Par défaut | Rôle |
|---|---|---|
| CLAUDE_MODEL | `claude-opus-5-5` | modèle Claude utilisé |
| CLAUDE_EFFORT | `low` | profondeur de réflexion ; `low` répond plus vite |
| DEBOUNCE_MS | `3000` | attente pour regrouper les messages d'un client |
| HUMAN_PAUSE_MINUTES | `240` | silence du bot après une réponse depuis l'app |
| HANDOFF_PAUSE_HOURS | `12` | silence du bot après un passage à un conseiller |

# 10. Coûts à prévoir

- Hébergement Render ou Railway, selon le plan choisi.
- API Claude : facturée à l'usage par Anthropic (quelques milliers de jetons par réponse).
- Bird : chaque message envoyé par le bot suit les tarifs WhatsApp de Bird. Il faut un solde suffisant sur le portefeuille Bird, sinon l'envoi échoue.

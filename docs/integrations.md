# Intégrations : ce que Settings affiche, et comment chaque service s'active

La page **Settings → Integrations** liste **chaque** intégration du serveur, avec un statut **calculé côté serveur** à partir de sa vraie
configuration (`GET /api/settings/integrations`, `services/integrations_status.py`, pur et testé). Rien n'est codé en dur dans l'interface :
une clé absente, un paquet manquant ou un drapeau coupé s'affichent comme tels, avec la raison et le **nom exact des variables** à poser.
La page se relit seule toutes les 30 s (onglet visible) : après un redéploiement, les statuts se mettent à jour sans recharger.

## Statuts
| Statut | Sens |
|---|---|
| `ready` | fonctionne tel que configuré (ou : le test a réussi, affiché `VERIFIED · n ms`) |
| `unchecked` | rien ne manque, mais seul un test réel peut le prouver : bouton **TEST NOW** |
| `partial` | fonctionne avec une limite, ou posé mais inutilisable tel quel (ex. `TWILIO_ACCOUNT_SID` qui ne commence pas par `AC`) |
| `missing` | non configuré : le produit refuse d'agir et dit quoi configurer (aucun envoi simulé, aucun texte tout fait) |
| `blocked` | arrêt de sécurité ou configuration qui fait échouer envois ou liens (kill switch, live sans SMTP, URL publique locale en production) |
| `off` | désactivé volontairement (drapeau, dry-run) ou pas encore utile (signature d'un webhook dont le fournisseur n'est pas configuré) |

## Les clés ne se saisissent jamais dans l'application
Aucun champ de la page ne reçoit un secret, et l'API ne renvoie que des **noms** de variables, jamais une valeur. Pour activer un service :
1. hébergeur (Render → votre service API → *Environment*) : ajoutez les variables indiquées dans l'encadré jaune de la carte (bouton « copy the names ») ;
2. redéployez ; 3. revenez sur Settings : le statut a changé, lancez **TEST NOW**.

## Tests réels (`POST /api/settings/integrations/{id}/test`, propriétaire/admin, 10 par minute et par organisation)
Tous en lecture seule : **aucun message n'est envoyé à une personne**. Un test sur un service non configuré répond `skipped` (jamais un faux succès).
| Id | Ce que fait le test |
|---|---|
| `database` | un aller-retour `SELECT 1`, latence mesurée |
| `osm` | une requête d'état par serveur Overpass, l'un après l'autre (jamais en rafale) |
| `registry` | une requête d'exemple au registre des entreprises ; ignoré si `FEATURE_EXTERNAL_SOURCES` est coupé |
| `resend` | lecture des domaines du compte (`GET /domains`), **sans envoi** : seul l'état du domaine de `OUTREACH_SENDER_EMAIL` est renvoyé (vérifié, en attente, absent), jamais les autres domaines ; une clé « envoi seul » est reconnue mais ne permet pas cette lecture (le domaine reste à vérifier dans Resend) |
| `brevo` | lecture du compte (`GET /v3/account`), **sans envoi** ; la réponse (société, e-mail, offre) n'est jamais renvoyée |
| `smtp` | connexion TLS + authentification, **sans envoi** (pas de `MAIL FROM`) |
| `imap` | connexion TLS + ouverture du dossier **en lecture seule** ; aucun message lu, marqué ou modifié |
| `sendgrid` | lecture des permissions de la clé |
| `twilio` | lecture de la fiche du compte (SID + jeton) |
| `geocoder` | exécuté **dans votre navigateur** (c'est lui qui appelle ce service), un seul appel |

L'IA n'a pas de test : appeler un modèle est facturé par son fournisseur, rien n'en appelle tant qu'aucune clé n'est posée.
Les erreurs renvoyées ne contiennent ni identifiant ni mot de passe : seulement l'étape atteinte et la classe d'erreur.

## Fiches

<a id="database"></a>
### Base de données
`DATABASE_URL`. Affiche le type d'hôte (Supabase session pooler, direct, Render…), le port et la latence mesurée. L'hôte direct Supabase est
IPv6 seulement : un hébergeur sans IPv6 (Render) ne l'atteint pas, utilisez le **Session pooler** (port 5432), voir `docs/supabase.md`.

<a id="public_url"></a>
### URL publique
`PUBLIC_BASE_URL`, `APP_ENV`. Base du lien de désinscription de chaque e-mail : en production, une adresse locale ou absente rend ce lien
inutilisable (statut `blocked`) ; `http://` non chiffré = `partial`.

<a id="osm"></a>
### OpenStreetMap (Overpass)
Sans clé. `OVERPASS_ENDPOINTS` (facultatif) remplace les serveurs publics par une instance à vous. Les serveurs en pause (après des échecs) sont listés.
Si aucun serveur ne répond depuis l'hébergeur, la recherche sur carte bascule explicitement sur le navigateur (`docs/map-search.md`).

<a id="geocoder"></a>
### Recherche de villes (geo.api.gouv.fr, repli api-adresse.data.gouv.fr)
Sans clé, appelée depuis le navigateur : seul le texte tapé quitte la page. Liste officielle des communes d'abord (classée par population, recherche
par nom ou code postal), service d'adresses en repli ; si aucun ne répond, la carte le dit et n'affiche que les villes de vos leads.
Le nombre de leads chauds par ville vient de ce serveur (`GET /api/map/cities`), voir `docs/map-search.md`.

<a id="registry"></a>
### Registre des entreprises (France)
Sans clé. Source réseau : demande `FEATURE_EXTERNAL_SOURCES=true` (voir `docs/sources.md`).

<a id="sender"></a>
### Identité d'expéditeur
`OUTREACH_SENDER_NAME`, `OUTREACH_SENDER_COMPANY`, `OUTREACH_SENDER_ADDRESS`, `OUTREACH_SENDER_EMAIL` : requis dans chaque e-mail (conformité).

<a id="sending_mode"></a>
### Mode d'envoi
`FEATURE_LIVE_SENDING`, `SEND_KILL_SWITCH`, `OUTREACH_SANDBOX`, `OUTREACH_LIVE_ALLOWLIST`, `OUTREACH_LIVE_PHONES`. Dry-run par défaut ; `RÉEL · BAC À SABLE` n'atteint que la liste
autorisée ; le kill switch arrête tout. Procédure : `docs/go-live-email.md`.

<a id="smtp"></a>
### SMTP
`SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD` (+ `SMTP_SECURITY`, `SMTP_PORT`). Le canal réel pour les prospects. Posé mais invalide
(sécurité inconnue, port hors plage) : `partial`.

<a id="imap"></a>
### IMAP
`IMAP_HOST`, `IMAP_USERNAME`, `IMAP_PASSWORD` (+ `IMAP_PORT`, `IMAP_FOLDER`). Lit réponses, rebonds et STOP dans la boîte d'envoi ; sans lui, tout se traite à la main.

<a id="resend"></a>
### Resend (API HTTPS, recommandé)
`RESEND_API_KEY` (Resend › API Keys). Envoie l'e-mail par l'API de Resend (`POST /emails`, port 443) **en premier** quand la clé
est posée et `FEATURE_LIVE_SENDING` actif (avant Brevo, puis SMTP) : c'est le canal réel là où les ports SMTP sortants sont fermés
(une instance Render gratuite bloque 25, 465 et 587). L'expéditeur est `OUTREACH_SENDER_EMAIL`, sur un domaine **ajouté et
vérifié dans Resend** (Resend › Domains : enregistrements DNS SPF + DKIM, MX de retour) ; sinon Resend refuse (HTTP 403/422,
raison affichée). Le test de la carte lit la liste des domaines et dit si celui de l'expéditeur est vérifié ; il n'envoie rien.
Une clé « Sending access » suffit pour envoyer, mais ne peut pas lire les domaines : le test la reconnaît et vous laisse vérifier
le domaine dans Resend (une clé « Full access » permet le contrôle complet).
Mêmes règles que SMTP : un destinataire par message, sans copie, en-têtes `List-Unsubscribe`, bac à sable, kill switch, limites ;
une connexion perdue après l'envoi est une issue inconnue, jamais renvoyée. « Accepté par Resend » ne veut pas dire « livré ».
L'offre gratuite a un plafond quotidien et des conditions d'usage : un quota disponible ne vaut pas autorisation d'envoyer.

**Rebonds et plaintes (`RESEND_WEBHOOK_SECRET`)** — sous Resend, l'avis de rebond revient à Resend, pas à la boîte IMAP. Dans
Resend › Webhooks, ajoutez l'URL `https://<API>/api/webhooks/resend` avec les événements `email.bounced` et `email.complained`,
puis posez son secret de signature (`whsec_…`) dans `RESEND_WEBHOOK_SECRET`. La signature (schéma Svix, 5 min de tolérance) est
vérifiée avant toute lecture de la base ; sans secret, la production refuse. Effets (`services/resend_webhook.py`) : un rebond
**permanent** passe le message en `bounced` et supprime l'adresse ; une plainte vaut opposition du prospect. Un rebond temporaire,
un destinataire différent ou un événement déjà reçu ne changent rien ; « livré » n'est jamais enregistré. Ces événements comptent
dans les arrêts du mandat (taux de rebonds, taux d'oppositions). La carte dit si le webhook est configuré, pas qu'il a reçu un
événement.

<a id="brevo"></a>
### Brevo (API HTTPS, facultatif)
`BREVO_API_KEY` (Brevo › SMTP & API › API Keys). Envoie l'e-mail par l'API transactionnelle de Brevo (`POST /v3/smtp/email`,
port 443) **après Resend et avant** SMTP quand la clé est posée et `FEATURE_LIVE_SENDING` actif : c'est le canal réel là où les ports SMTP
sortants sont fermés (une instance Render gratuite bloque 25, 465 et 587). L'expéditeur est `OUTREACH_SENDER_EMAIL`, qui doit
être **vérifié dans Brevo** (idéalement le domaine, SPF + DKIM), sinon Brevo refuse (HTTP 400/403, raison affichée).
Mêmes règles que SMTP : un destinataire par message, en-têtes `List-Unsubscribe`, bac à sable, kill switch, limites ;
une connexion perdue après l'envoi est une issue inconnue, jamais renvoyée. La politique fournisseur le classe « non vérifié » :
lisez ses conditions avant toute prospection (base légale, désinscription, volume) ; un quota disponible ne vaut pas autorisation.

<a id="sendgrid"></a>
### SendGrid (facultatif)
`SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL`. Alternative à SMTP pour les messages CRM et les campagnes (SMTP passe en premier quand il est complet). Sans clé : refus explicite, rien n'est envoyé ni enregistré comme envoyé.

<a id="twilio"></a>
### Twilio WhatsApp (facultatif)
`TWILIO_ACCOUNT_SID` (commence par `AC`), `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`. Opt-in explicite requis pour chaque contact ; pendant le sandbox, seuls les numéros de `OUTREACH_LIVE_PHONES` reçoivent un message. Test : page *Sending* → « Send test WhatsApp ».

<a id="twilio_webhook"></a>
### Signature des webhooks Twilio
`TWILIO_AUTH_TOKEN` + `TWILIO_WEBHOOK_URL` (l'URL publique exacte configurée dans la console Twilio, requise derrière un proxy). En production, un appel non signé est refusé.

<a id="sendgrid_webhook"></a>
### Signature des webhooks SendGrid
`SENDGRID_WEBHOOK_PUBLIC_KEY`. Même règle : échec fermé en production.
Les deux signatures sont `off` (« NOT NEEDED YET ») tant que leur fournisseur n'est pas configuré, puis `partial` s'il manque la clé ou l'URL.

<a id="ai"></a>
### Compositeur IA
`AI_PROVIDER` (`groq`, `gemini`, `mistral` ou `custom`, sans valeur par défaut) et `AI_API_KEY` ; `AI_MODEL` remplace le modèle par défaut ;
`AI_BASE_URL` (https) ne sert qu'avec `custom` (Ollama local en `http://localhost`, OpenRouter, une instance à vous…). Aucun paquet à installer :
l'appel est une requête HTTPS au format OpenAI. Tant que le fournisseur et la clé ne sont pas valides, le compositeur **refuse** (HTTP 503,
aucun texte tout fait qui ferait semblant d'être un message) et la page affiche `DÉSACTIVÉ · RIEN N'EST GÉNÉRÉ` avec la raison.

- **Ce qui part chez le fournisseur** : le nom du destinataire, sa société, l'offre, l'objectif, le ton, la langue. Jamais l'adresse e-mail ni le
  téléphone. Le prompt interdit d'inventer un fait sur le destinataire. Le fournisseur est donc un sous-traitant de ces données : lisez ses
  conditions (les offres gratuites de Gemini peuvent servir à améliorer les produits de Google ; à éviter pour des noms de personnes).
- **Limites** : une offre gratuite a un quota par minute et par jour ; l'API répond alors 429 `ai_rate_limited` avec le délai. Côté serveur,
  30 appels par minute et par organisation au maximum (les 3 variantes comptent pour 3).
- **Test** : « TEST NOW » demande au fournisseur la liste de ses modèles avec la clé : prouve la clé, l'adresse et le modèle, sans rien générer ni
  envoyer. Un modèle absent de la liste donne `failed` avec « set AI_MODEL ». Le test vérifie aussi le modèle léger : s'il manque, le test
  reste `passed` (les messages courts passent alors par `AI_MODEL`) et propose les modèles disponibles pour `AI_MODEL_LIGHT`.
- **Modèle léger** : `AI_MODEL_LIGHT` (facultatif) est un modèle plus léger **du même fournisseur, avec la même clé**, utilisé pour le modèle
  d'écriture « Plantiers Rapide ». Groq a une valeur par défaut (`openai/gpt-oss-20b`) ; ailleurs, sans elle, tout passe par `AI_MODEL`.
  Un modèle léger inconnu ou retiré (HTTP 400/404) : une seule nouvelle demande au modèle principal, jamais l'inverse ; une limite (429) n'est
  jamais contournée. La carte l'affiche sur la ligne `model.light`.
- **Usage réel** : chaque brouillon enregistre, avec ses crédits, le modèle qui l'a vraiment écrit et les tokens rapportés par le fournisseur.
  `GET /api/usage/credits` en donne le total du jour (Europe/Paris) par modèle (`ai_usage`) ; sans chiffre du fournisseur, rien n'est estimé.
- **Mise en route gratuite** : créer une clé sur Groq (console.groq.com) ou Mistral (console.mistral.ai), puis dans Render poser `AI_PROVIDER` et
  `AI_API_KEY`.

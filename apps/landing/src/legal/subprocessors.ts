import { known } from "./model";

const MISSING_TRANSFER = {
  fr: "aucun accord trouvé",
  en: "no agreement found",
} as const;

interface Subprocessor {
  data: { en: string; fr: string };
  entity: string;
  name: string;
  place: { en: string; fr: string };
  transfer: { en: string; fr: string } | null;
}

const SCC = {
  fr: "Clauses contractuelles types",
  en: "Standard contractual clauses",
};
const DPF_SCC = {
  fr: "Cadre UE–États-Unis, clauses contractuelles types",
  en: "EU–US Data Privacy Framework, standard contractual clauses",
};
const NONE = { fr: "Aucun", en: "None" };

export const SUBPROCESSORS: readonly Subprocessor[] = [
  {
    name: "Hetzner",
    entity: "Hetzner Online GmbH",
    data: {
      fr: "Le serveur qui fait tourner Rechop : tout ce que le service traite",
      en: "The server that runs Rechop: everything the service processes",
    },
    place: { fr: "Allemagne", en: "Germany" },
    transfer: NONE,
  },
  {
    name: "Neon",
    entity: "Databricks, Inc.",
    data: {
      fr: "La base de données : toutes les données",
      en: "The database: all data",
    },
    place: { fr: "Francfort, Allemagne", en: "Frankfurt, Germany" },
    transfer: DPF_SCC,
  },
  {
    name: "Cloudflare",
    entity: "Cloudflare, Inc.",
    data: {
      fr: "Le réseau par lequel passe tout le trafic, la copie temporaire des pages publiques, les sauvegardes chiffrées",
      en: "The network all traffic goes through, the temporary copy of public pages, the encrypted backups",
    },
    place: {
      fr: "Réseau mondial ; sauvegardes dans l’Union européenne",
      en: "Global network; backups in the European Union",
    },
    transfer: DPF_SCC,
  },
  {
    name: "Stripe",
    entity: "Stripe Payments Europe, Limited",
    data: {
      fr: "Les paiements des commandes et des abonnements : montants, email de l’acheteur",
      en: "Payments of orders and plans: amounts, the buyer’s email",
    },
    place: {
      fr: "Irlande, et États-Unis",
      en: "Ireland, and the United States",
    },
    transfer: DPF_SCC,
  },
  {
    name: "Resend",
    entity: "Plus Five Five, Inc.",
    data: {
      fr: "L’envoi des emails : commandes, codes de connexion, rétractations, invitations",
      en: "Sending emails: orders, sign-in codes, withdrawals, invitations",
    },
    place: { fr: "États-Unis", en: "United States" },
    transfer: DPF_SCC,
  },
  {
    name: "Axiom",
    entity: "Axiom, Inc.",
    data: {
      fr: "Les journaux techniques, emails, téléphones, adresses IP et adresses de livraison masqués, 30 jours",
      en: "Technical logs, with emails, phone numbers, IP addresses and shipping addresses masked, 30 days",
    },
    place: { fr: "États-Unis", en: "United States" },
    transfer: SCC,
  },
  {
    name: "UploadThing",
    entity: "T3 Tools, Inc.",
    data: {
      fr: "Les photos des produits, des catégories et des galeries",
      en: "Photos of products, categories and galleries",
    },
    place: { fr: "États-Unis", en: "United States" },
    transfer: {
      fr: "Aucune garantie contractuelle : des photos de produits, de catégories et de galeries seulement",
      en: "No contractual safeguard: photos of products, categories and galleries only",
    },
  },
  {
    name: "OpenCode",
    entity: "Anomaly Innovations, Inc.",
    data: {
      fr: "L’assistant du tableau de bord : les messages, photos et fichiers que l’équipe lui envoie, et ses recherches sur le web. Jamais les données des clients lues par Rechop",
      en: "The dashboard assistant: the messages, photos and files the team sends it, and its web searches. Never the customer data Rechop reads",
    },
    place: {
      fr: "États-Unis ; le modèle, hors de l’Union européenne et des États-Unis",
      en: "United States; the model, outside the European Union and the United States",
    },
    transfer: {
      fr: "Aucune garantie contractuelle ; rien n’est conservé après la réponse (politique zéro rétention)",
      en: "No contractual safeguard; nothing is kept after the answer (zero-retention policy)",
    },
  },
  {
    name: "GitHub",
    entity: "GitHub, Inc.",
    data: {
      fr: "La copie de sauvegarde de chaque nuit, le temps de la chiffrer",
      en: "Each night’s backup copy, while it is encrypted",
    },
    place: { fr: "États-Unis", en: "United States" },
    transfer: DPF_SCC,
  },
];

const CONTROLLERS = {
  fr: `## Responsables de leurs propres traitements

Ces services reçoivent des données pour fournir le service, mais en décident aussi l’usage pour leur propre compte : ils sont responsables de ces traitements.

- **Google** (Google Ireland Limited) : la connexion avec Google, quand un client ou un membre de l’équipe la choisit ; les suggestions et la vérification des adresses, que notre serveur lui envoie sans nom ni email.
- **Stripe** : la lutte contre la fraude et les obligations de connaissance du client, pour les paiements.`,
  en: `## Controllers of their own processing

These services receive data to provide the service, but also decide how they use it for themselves: they are controllers of that processing.

- **Google** (Google Ireland Limited): signing in with Google, when a customer or a team member chooses it; suggesting and checking addresses, which our server sends without a name or an email.
- **Stripe**: fraud prevention and know-your-customer duties, for payments.`,
};

const tableOf = (locale: "en" | "fr") => {
  const head =
    locale === "fr"
      ? "| Service | Société | Ce qu’il reçoit | Où | Transferts |"
      : "| Service | Company | What it receives | Where | Transfers |";
  const rows = SUBPROCESSORS.map(
    ({ data, entity, name, place, transfer }) =>
      `| ${name} | ${entity} | ${data[locale]} | ${place[locale]} | ${transfer?.[locale] ?? known(null, MISSING_TRANSFER[locale])} |`,
  );
  return [head, "| --- | --- | --- | --- | --- |", ...rows].join("\n");
};

export const subprocessorsFr = `${tableOf("fr")}\n\n${CONTROLLERS.fr}`;
export const subprocessorsEn = `${tableOf("en")}\n\n${CONTROLLERS.en}`;

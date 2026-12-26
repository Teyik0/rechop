import type { Content } from "./model";

export const fr: Content = {
  meta: {
    title: "Rechop : toutes vos boutiques en ligne, un seul back-office",
    description:
      "Créez un produit une fois et vendez-le dans toutes vos boutiques. Rechop réunit catalogue, stock, prix, promotions et commandes, sans survente.",
  },
  nav: {
    label: "Navigation principale",
    skip: "Aller au contenu",
    film: "Le film",
    product: "Produits",
    stock: "Stock",
    stores: "Boutiques",
    pricing: "Tarifs",
    signIn: "Se connecter",
    signUp: "Ouvrir ma boutique",
  },
  hero: {
    title: ["Une boutique aujourd’hui.", "Cinq demain."],
    text: "Rechop réunit vos produits, vos stocks, vos prix et vos commandes. Créez un produit une fois, vendez-le dans toutes vos boutiques en ligne.",
    watch: "Voir le film",
    network: "Des boutiques reliées entre elles, qui partagent leur stock",
    steps: [
      "Ouvrir une quatrième boutique",
      "Ouvrir la cinquième",
      "Ajouter un entrepôt",
    ],
    done: "À vous : ouvrir la vôtre",
  },
  film: {
    title: ["Tout Rechop", "en 78 secondes."],
    text: "Un produit, cinq boutiques, un entrepôt et 200 clients qui paient au même instant.",
    play: "Lancer le film, avec le son",
    captions: "Français",
  },
  product: {
    title: ["Créez-le", "une fois."],
    text: "Nom, photos, variantes, prix : une seule fiche, avec un texte par langue. Vous corrigez à un endroit, toutes vos boutiques suivent.",
    languages: "Langue de l’étiquette",
    variants: [
      ["50 g, sachet", 6.9],
      ["50 g, pot", 8.9],
      ["100 g, sachet", 11.9],
      ["100 g, pot", 14.9],
    ],
  },
  packs: {
    title: ["Composez", "des packs."],
    text: "Un pack puise dans le stock de ses produits. Rechop calcule combien vous pouvez en assembler.",
    basil: "Basilic par coffret",
    zaatar: "Zaatar par coffret",
    fewer: "Retirer un basilic",
    more: "Ajouter un basilic",
    ready: "coffrets à assembler maintenant",
  },
  stock: {
    title: ["Le stock", "s’adapte à vous."],
    text: "Cinq façons de compter, à choisir pour chaque produit.",
    crates: { pouches: "Sachets", jars: "Pots" },
    modes: [
      {
        id: "variant",
        name: "Par variante",
        text: "Chaque variante a son propre stock.",
      },
      {
        id: "packaging",
        name: "Par emballage",
        text: "Les sachets d’un côté, les pots de l’autre, quel que soit le poids.",
      },
      {
        id: "shared",
        name: "Partagé",
        text: "Toutes les variantes puisent dans un même stock.",
      },
      {
        id: "custom",
        name: "Sur mesure",
        text: "Une variante peut aussi puiser dans le stock d’un autre produit.",
      },
      {
        id: "untracked",
        name: "Sans suivi",
        text: "Rien à compter : le produit reste toujours disponible.",
      },
    ],
  },
  stores: {
    title: ["À chaque boutique", "ses règles."],
    text: "Le catalogue est commun. Le reste se décide boutique par boutique.",
    features: [
      {
        title: "Ses prix",
        text: "Un tarif pro d’un côté, un tarif public de l’autre, pour le même produit.",
      },
      {
        title: "Ses promos",
        text: "Un code ou une remise automatique, dans une boutique ou dans toutes.",
      },
      {
        title: "Son catalogue",
        text: "Toute la gamme ici, une sélection là.",
      },
    ],
  },
  rush: {
    figures: [
      ["200", "paniers"],
      ["50", "unités"],
      ["0", "survente"],
    ],
    text: "Quatre boutiques vendent le même stock au même instant. 50 commandes passent, les 150 autres sont refusées avant le paiement.",
    replay: "Relancer la ruée",
    note: "Test de charge local, décembre 2026 : 200 commandes simultanées traitées en 1,3 s, avec un paiement simulé.",
  },
  assistant: {
    title: ["Demandez.", "Validez."],
    text: "L’assistant lit vos commandes et vos stocks, puis prépare le changement. Rien ne bouge sans votre accord.",
    question: "Déplace 20 zaatars de Principal vers Lyon",
    answer: "Voici le transfert. Je l’enregistre dès que vous validez.",
    change: "1 changement à valider",
    details: [
      ["Quantité", "20"],
      ["De", "Principal"],
      ["Vers", "Lyon"],
    ],
    approve: "Valider",
    approved: "Validé",
    approvedText: "Principal passe de 138 à 118, Lyon de 80 à 100.",
    reset: "Recommencer",
  },
  extras: {
    title: ["Et tout ce qu’il faut", "pour vendre."],
    features: [
      {
        title: "Commandes et colis",
        text: "Du paiement à l’expédition, colis par colis.",
      },
      {
        title: "Lieux de stock",
        text: "Entrepôts et boutiques, avec des transferts entre eux.",
      },
      {
        title: "Collections",
        text: "Rangez vos produits et mettez-les en avant.",
      },
      { title: "Clients", text: "La fiche et les commandes de chacun." },
      { title: "Livraison", text: "Vos tarifs et vos seuils de gratuité." },
      { title: "Domaines", text: "Une adresse propre à chaque boutique." },
      { title: "Équipe", text: "Invitez vos collègues, avec leur rôle." },
      {
        title: "Applications d’IA",
        text: "Connectez Claude à votre back-office.",
      },
    ],
  },
  pricing: {
    title: ["Des prix simples,", "sans engagement."],
    plans: [
      {
        name: "Free",
        price: "0 €",
        period: "par mois",
        features: ["2 % par vente", "1 boutique", "100 produits"],
      },
      {
        name: "Pro",
        price: "19 €",
        period: "par mois",
        features: ["0,5 % par vente", "1 boutique", "Produits illimités"],
      },
      {
        name: "Max",
        price: "39 €",
        period: "par mois",
        features: [
          "0 % par vente",
          "Jusqu’à 50 boutiques",
          "Produits illimités",
        ],
      },
    ],
    note: "Prix hors taxes. Stripe prélève en plus ses frais sur chaque paiement.",
    site: {
      title: "Et votre site de vente ?",
      agent: {
        title: "Créé avec votre agent IA",
        text: "Il part de notre modèle, relié à votre catalogue, et l’adapte à votre marque.",
        link: "Voir le modèle",
      },
      install: {
        title: "Installé par nous",
        text: "Le site, le catalogue et le paiement, prêts à vendre. À partir de 490 €, une seule fois.",
        link: "Parler de mon projet",
        subject: "Mon projet de boutique",
      },
    },
  },
  final: {
    title: ["Tout votre commerce,", "une seule plateforme."],
    text: "Un compte, un nom de boutique, et vous pouvez créer votre premier produit.",
  },
  footer: {
    contact: "Nous écrire",
    tagline: "Le back-office de toutes vos boutiques.",
    language: "Langue",
  },
};

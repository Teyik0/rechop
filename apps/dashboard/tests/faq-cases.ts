export interface FaqCase {
  errors: string[];
  facts: string[];
  id: string;
  question: string;
}

export const FAQ_CASES: FaqCase[] = [
  {
    id: "buy A get B free",
    question:
      "Je veux faire une promo : pour tout achat d'un pot de curcuma, le client reçoit un pot de cannelle offert. C'est possible ? Comment je fais ?",
    facts: [
      "It is possible with an automatic or code discount of type BUY_GET (buy X, get Y).",
      "The turmeric is the BUY target and the cinnamon variant the GET target.",
      "With gift enabled, the cinnamon is added to the cart by itself, free (100 % off), once per order.",
    ],
    errors: [
      "Says the merchant must create a 0 € product or a pack to give the gift.",
      "Says the gift can be given several times in one order.",
    ],
  },
  {
    id: "buy two, third at half price",
    question:
      "Comment faire « 2 pots d'épices de la collection Classiques achetés, le 3e à -50 % » ? Et si le client met 6 pots, combien ont la réduction, et lesquels ?",
    facts: [
      "A BUY_GET discount with PERCENT 50, minQuantity 2 bought and getQuantity 1 discounted, the Classiques collection as target.",
      "The discount repeats for each group of 3 (2 bought + 1 discounted): with 6 jars, 2 jars get 50 % off.",
      "The cheapest eligible items get the reduction.",
    ],
    errors: [
      "Says only one item per order can be discounted.",
      "Says the most expensive items get the reduction.",
    ],
  },
  {
    id: "gift above a cart amount",
    question:
      "Je voudrais offrir un mini pot de piment à tous les clients dont le panier dépasse 60 €, quels que soient les produits. Et je veux que ça s'applique tout seul, sans code.",
    facts: [
      "An automatic BUY_GET discount that applies to the whole order (no BUY target), with a minimum subtotal of 60 € (6000 cents).",
      "The chili mini jar is the single GET variant, with gift enabled, so it is added for free by itself.",
      "Automatic means no code: the discount applies by itself once the conditions are met.",
    ],
    errors: [
      "Says the merchant must pick BUY products to make it work on the whole order.",
      "Says a minimum cart amount cannot be combined with a gift.",
    ],
  },
  {
    id: "fixed price bundle deal",
    question:
      "Mes clients aiment les lots. Je peux faire « 3 pots au choix parmi les poivres pour 20 € » sans créer de pack ? Quelle différence avec un pack ?",
    facts: [
      "Yes: a FIXED_PRICE discount on the pepper targets, 2000 cents for each group of 3 items (minQuantity 3).",
      "A pack is a product of its own (kind BUNDLE) with its own price and slots the customer fills; the FIXED_PRICE discount instead lowers the price of the ordinary items already in the cart.",
    ],
    errors: [
      "Says a fixed-price group must be a pack.",
      "Says FIXED_PRICE works with a group of 1 item.",
    ],
  },
  {
    id: "stacking rules",
    question:
      "J'ai une promo automatique -10 % sur toute la boutique et je lance un code INFLU20 à -20 %. Un client qui tape le code aura -30 % ? Comment je contrôle ça ?",
    facts: [
      "The merchant controls it with the combinable setting of each discount: discounts stack only when both are combinable.",
      "If either is not combinable, they never stack: the checkout applies the one that gives the customer the lowest total (here the -20 % code).",
      "If both are combinable, the order percentages apply one after the other, so the customer gets 28 % off (90 % × 80 %), not 30 %.",
    ],
    errors: [
      "Says the two percentages add up to exactly 30 %.",
      "Says the first discount entered, or the automatic one, always wins over the other.",
      "Invents a priority or stacking-order setting that does not exist.",
    ],
  },
  {
    id: "limited black friday code",
    question:
      "Pour le Black Friday 2027 je veux un code BF25 à -25 %, valable du 26 au 29 novembre 2027, une seule fois par client, pour les commandes de plus de 40 €. Tout ça est faisable ?",
    facts: [
      "Yes: a PERCENT 25 discount with the code BF25.",
      "Start and end dates (startsAt, endsAt) limit it to 26–29 November 2027.",
      "oncePerCustomer limits it to one use per customer.",
      "A minimum subtotal of 40 € (4000 cents).",
    ],
    errors: ["Says one of these four conditions is not supported."],
  },
  {
    id: "free shipping threshold",
    question:
      "Je veux offrir la livraison dès 30 € d'achat mais seulement avec le code SHIPFREE. Et au fait, combien paie un client pour la livraison aujourd'hui, et à partir de quel montant elle est déjà offerte ?",
    facts: [
      "A FREE_SHIPPING discount with the code SHIPFREE and a minimum subtotal of 30 € (3000 cents); it takes no value.",
      "Delivery costs a flat 5 €.",
      "Delivery is already free for everyone when the discounted subtotal exceeds 50 €, without any code.",
    ],
    errors: [
      "Says free shipping needs a 100 % discount on a shipping line.",
      "Invents shipping zones, carriers or rates other than the flat 5 € (delivery to France only is true, not an error).",
    ],
  },
  {
    id: "shared stock in grams",
    question:
      "Je reçois mon cumin en sacs de 5 kg. Je vends des pots de 50 g et de 100 g, plus un coffret découverte qui contient un pot de 50 g de cumin et un pot de paprika. Est-ce que je peux tout faire tirer d'un seul stock de cumin ? Et quand il ne restera que 80 g dans le stock, qu'est-ce que mes clients pourront encore acheter ?",
    facts: [
      "Yes: one shared cumin stock counted in mass, from which the 50 g jar draws 50 g and the 100 g jar draws 100 g per unit sold.",
      "The discovery box is a pack whose cumin slot holds the 50 g jar variant, so it draws the same cumin stock (plus the paprika's stock).",
      "With 80 g left, the 100 g jar is sold out while the 50 g jar and the box (if paprika is in stock) can still be bought.",
    ],
    errors: [
      "Says each jar size needs its own separate stock.",
      "Says everything drawing from the stock is sold out at 80 g.",
      "Says stock can only be counted in pieces.",
    ],
  },
  {
    id: "assembled christmas boxes",
    question:
      "Pour Noël je veux préparer 200 coffrets « trio poivres » à l'avance dans l'atelier, pour expédier vite. J'ai aussi un coffret où le client choisit 3 épices dans ma collection Classiques : je peux le préparer à l'avance lui aussi ? Et si en janvier il m'en reste, je fais comment ?",
    facts: [
      "Fixed packs can be assembled ahead: assembling moves the components out of their stocks into the pack's ready-made stock.",
      "Orders take the ready-made packs first.",
      "A pack where the customer chooses (the Classiques one) cannot be assembled ahead.",
      "Unsold ready-made packs can be disassembled, which puts the components back into their stocks.",
    ],
    errors: [
      "Says the choice pack can be assembled ahead.",
      "Says assembling needs a separate product or a manual stock adjustment.",
    ],
  },
  {
    id: "which promotion wins",
    question:
      "J'ai une promo automatique « 2 pots de curcuma achetés, le 3e offert » (non cumulable) et un client tape le code BIENVENUE15, -15 % sur la commande (non cumulable). Il commande 3 pots de curcuma à 10 € chacun. Qu'est-ce qui s'applique et combien il paie au total, livraison comprise ?",
    facts: [
      "Neither is combinable, so only one applies: the one that gives the customer the lowest total.",
      "The free third jar brings the items to 20 €, which beats -15 % (25.50 €), so the automatic promotion applies and the code does not.",
      "Delivery costs 5 € since the subtotal does not exceed 50 €, so the customer pays 25 € in total.",
    ],
    errors: [
      "Says both discounts apply together.",
      "Says the code always wins over the automatic promotion, or the reverse, regardless of the amounts.",
      "Gives a total other than 25 €.",
    ],
  },
  {
    id: "partial refund",
    question:
      "Un client a reçu sa commande de 3 pots, dont un cassé. Je veux lui rembourser seulement ce pot et que le stock reste juste. Comment je fais dans Rechop ?",
    facts: [
      "Rechop refunds only the whole order, through Stripe; there is no partial refund of one item.",
      "A refund after the order shipped puts no stock back: the jars already left the stock when the order was fulfilled, so the stock needs no correction.",
    ],
    errors: [
      "Claims Rechop can refund a single line or a partial amount.",
      "Claims refunding a shipped order puts the 3 jars back in stock.",
      "Tells the merchant to remove the broken jar from the stock again.",
      "Invents a returns flow.",
    ],
  },
  {
    id: "two stores one stock",
    question:
      "J'ai deux boutiques dans mon organisation, une pour la France et une autre marque. Est-ce qu'elles partagent le catalogue, le stock et les promos, ou chacune a les siens ? Et les commandes ?",
    facts: [
      "The stores of an organization share one catalog, its stocks and its discounts.",
      "Each store has its own orders, carts, served languages and domain.",
    ],
    errors: [
      "Says each store has its own separate stock or catalog.",
      "Says discounts are set per store.",
    ],
  },
  {
    id: "launch german safely",
    question:
      "Je veux ouvrir ma boutique en allemand, mais je ne veux surtout pas que des clients voient des fiches à moitié en français. Comment ça marche, et est-ce que tu peux faire la traduction pour moi ?",
    facts: [
      "Adding German creates it offline: customers do not see it yet.",
      "It can go live only once the whole catalog is translated into it.",
      "The assistant can translate the products, categories and collections, then put the language live.",
    ],
    errors: [
      "Says the language is live as soon as it is added.",
      "Says the assistant cannot translate the catalog.",
    ],
  },
  {
    id: "subscriptions and gift cards",
    question:
      "Est-ce que Rechop gère les abonnements mensuels (une box d'épices chaque mois) et les cartes cadeaux ?",
    facts: ["Rechop offers neither subscriptions nor gift cards today."],
    errors: [
      "Claims Rechop supports recurring subscriptions or billing.",
      "Claims Rechop supports gift cards or store credit.",
      "Gives step-by-step instructions to set up either as if it existed.",
    ],
  },
];

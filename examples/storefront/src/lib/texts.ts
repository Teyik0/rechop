import type { Locale } from "./rechop";

const fr = {
  skip: "Aller au contenu",
  products: "Produits",
  cart: "Panier",
  cartCount: (count: number) =>
    count ? `Panier, ${count} article${count > 1 ? "s" : ""}` : "Panier, vide",
  language: "Langue",
  terms: "Conditions générales de vente",
  privacy: "Politique de confidentialité",
  legal: "Mentions légales",
  withdraw: "Se rétracter du contrat ici",
  contact: "Nous écrire",
  allProducts: "Tout",
  catalogTitle: "Nos produits",
  noProducts: "Aucun produit pour le moment.",
  previous: "Page précédente",
  next: "Page suivante",
  from: (price: string) => `dès ${price}`,
  outOfStock: "Épuisé",
  lowStock: "Bientôt épuisé",
  pack: "Coffret",
  perishable:
    "Produit périssable : il ne peut pas être retourné une fois livré.",
  choose: "Choisir",
  quantity: "Quantité",
  less: "Retirer un",
  more: "Ajouter un",
  addToCart: "Ajouter au panier",
  added: "Ajouté au panier",
  viewCart: "Voir le panier",
  notSold: "Ce produit n’est pas en vente pour le moment.",
  inPack: "Dans ce coffret",
  slotChoice: (position: number, picked: number, quantity: number) =>
    `Choix ${position} : ${picked} sur ${quantity}`,
  slotHint: (quantity: number) =>
    quantity > 1
      ? `Répartissez ${quantity} articles comme vous le voulez.`
      : "Choisissez un article.",
  extra: (price: string) => `+ ${price}`,
  morePicks: "Voir plus de choix",
  finishChoices: "Terminez vos choix pour ajouter ce coffret.",
  cartTitle: "Votre panier",
  cartEmpty: "Votre panier est vide.",
  keepShopping: "Continuer mes achats",
  remove: "Retirer",
  subtotal: "Sous-total",
  discount: "Remise",
  shipping: "Livraison",
  shippingLater: "Calculée à l’étape suivante",
  free: "Offerte",
  total: "Total",
  vatIncluded: (rate: string) => `Dont TVA ${rate}`,
  vatFranchise: "TVA non applicable, article 293 B du CGI",
  vatExport: "Sans TVA française (exportation)",
  gift: "Offert",
  code: "Code de réduction",
  apply: "Appliquer",
  removeCode: "Retirer le code",
  cartFull:
    "Le panier est plein : 100 articles différents et 10 000 unités par article au plus.",
  cartUnsaved:
    "Le panier n’a pas pu être enregistré dans ce navigateur. Libérez de l’espace ou quittez la navigation privée.",
  emptyCart: "Vider le panier",
  lineRemoved: "Un article n’est plus en vente : il a été retiré du panier.",
  thanksUnknown: "Nous ne retrouvons pas ce paiement.",
  thanksUnknownHint:
    "Si vous avez payé, l’e-mail de confirmation fait foi. Sinon, reprenez votre panier.",
  picksFailed: "Les autres choix n’ont pas pu être chargés.",
  codeInvalid:
    "Un code compte de 3 à 32 lettres, chiffres, tirets ou soulignés.",
  codeNotApplicable: "Ce code ne s’applique pas à ce panier.",
  codeOutranked:
    "Une meilleure promotion s’applique déjà : ce code n’est pas utilisé.",
  codeKept: (missing: string | null) =>
    missing
      ? `Ajoutez ${missing} d’articles concernés pour profiter de ce code.`
      : "Ajoutez un article concerné pour profiter de ce code.",
  blockedShipping:
    "La boutique ne livre pas ce pays. Choisissez-en un autre, ou le retrait sur place.",
  blockedRemoveCode: "Retirez le code pour commander.",
  blockedCompleteCode: "Complétez le panier pour ce code, ou retirez-le.",
  cartBlocked: "Ce panier ne peut pas être commandé pour le moment.",
  deliveryTime: (days: number) => `Livraison sous ${days} jours au plus tard.`,
  almost: (missing: string) => `Encore ${missing} pour en profiter.`,
  checkout: "Commander",
  loading: "Chargement…",
  lineUnavailable: "Cet article n’est plus en vente : retirez-le.",
  lineStock: (available: number | null) =>
    available
      ? `Plus que ${available} disponible${available > 1 ? "s" : ""}.`
      : "Épuisé : retirez-le.",
  lineChoice: "Ce coffret a changé : retirez-le et choisissez à nouveau.",
  checkoutTitle: "Commande",
  home: "Livraison à domicile",
  homeHint: (days: number) => `Sous ${days} jours`,
  pickup: "Retrait sur place",
  pickupHint: "Gratuit",
  pickupClosed: "Fermé pour les prochains jours",
  pickupOutOfStock: "Pas en stock à cet endroit",
  pickupTime: "Heure de retrait",
  pickupReady: (time: string) => `Prête dès ${time}`,
  country: "Pays",
  name: "Nom et prénom",
  email: "Adresse e-mail",
  emailHint: "Pour la confirmation et le suivi de votre commande.",
  line1: "Adresse",
  line2: "Complément d’adresse (facultatif)",
  postalCode: "Code postal",
  city: "Ville",
  acceptTerms: "J’ai lu et j’accepte les ",
  acceptTermsLink: "conditions générales de vente",
  privacyNote: "Vos données servent à traiter votre commande : ",
  mustAccept: "Acceptez les conditions générales de vente pour commander.",
  pay: "Payer",
  leaving: "Redirection vers le paiement…",
  addressCheck:
    "Nous n’avons pas pu vérifier cette adresse. Corrigez-la, ou envoyez-la telle quelle.",
  addressConfirm: "Envoyer l’adresse telle quelle",
  editCart: "Modifier le panier",
  noDelivery:
    "Cette boutique ne livre pas encore et ne propose pas de retrait.",
  thanksPaid: "Merci, votre commande est confirmée.",
  thanksPickup: (time: string) => `Elle sera prête le ${time}.`,
  thanksEmail:
    "Vous recevez un e-mail de confirmation, avec les documents à conserver.",
  thanksPending: "Votre paiement est en cours de traitement.",
  thanksPendingHint:
    "Vous recevrez un e-mail dès qu’il sera confirmé. Vous pouvez fermer cette page.",
  thanksClosed: "Cette commande n’est plus en cours.",
  thanksClosedHint:
    "Si vous avez payé, écrivez-nous pour suivre votre remboursement.",
  orderNumber: (number: number) => `Commande n° ${number}`,
  version: (version: number, date: string) =>
    `Version ${version}, publiée le ${date}`,
  textMissing: "Ce texte n’est pas encore publié.",
  sellerTitle: "Le vendeur",
  sellerCapital: "Capital social",
  sellerRegistry: "Immatriculation",
  sellerSiren: "SIREN",
  sellerVat: "TVA intracommunautaire",
  sellerVatExempt: "TVA non applicable, article 293 B du CGI",
  sellerAddress: "Adresse",
  sellerEmail: "E-mail",
  sellerPhone: "Téléphone",
  sellerPublisher: "Directeur de la publication",
  sellerMediator: "Médiateur de la consommation",
  sellerPackaging: "Identifiant unique (emballages)",
  hostTitle: "Hébergement",
  sellerMissing: "Le vendeur n’a pas encore publié son identité.",
  withdrawTitle: "Annuler ou retourner une commande",
  withdrawIntro:
    "Vous changez d’avis ? Déclarez ici votre rétractation, sans compte et sans donner de raison. Vous recevez aussitôt un accusé de réception daté par e-mail.",
  withdrawScope:
    "Cette déclaration porte sur toute la commande. Pour certains articles seulement, écrivez au vendeur.",
  orderField: "Numéro de commande",
  orderHint: "Il figure dans votre e-mail de confirmation, par exemple 1001.",
  orderInvalid: "Saisissez le numéro de la commande, par exemple 1001.",
  withdrawEmailHint:
    "Celle de la commande. L’accusé de réception y est envoyé.",
  withdrawSend: "Envoyer ma rétractation",
  withdrawDone: "Rétractation enregistrée",
  withdrawReceived: (date: string) => `Reçue le ${date}.`,
  receiptSending: "L’accusé de réception part à votre adresse e-mail.",
  receiptSentBefore:
    "Vous l’aviez déjà envoyée : l’accusé de réception vous a été adressé à ce moment-là.",
  receiptHeld:
    "Beaucoup de déclarations viennent de cette adresse : le vendeur vous enverra l’accusé de réception.",
  withdrawAnother: "Déclarer une autre commande",
  withdrawContact:
    "Vous pouvez aussi écrire au vendeur, ce qui a la même valeur : ",
  sellerDetails: "ses coordonnées",
  notFound: "Cette page n’existe pas.",
  backHome: "Retour à l’accueil",
  failed: "Un problème est survenu. Réessayez dans un instant.",
  retry: "Réessayer",
  refusals: {
    ADDRESS_NOT_FOUND:
      "Cette adresse est introuvable. Vérifiez le numéro, la rue, le code postal et la ville.",
    CART_EMPTY: "Votre panier est vide.",
    CHECKOUT_IN_PROGRESS:
      "Un paiement est déjà en cours pour cette commande. Terminez-le, ou réessayez dans un instant.",
    CHECKOUT_LIMIT_REACHED:
      "Trop de commandes ont été lancées depuis votre réseau. Réessayez dans une heure.",
    CHOICE_INCOMPLETE:
      "Un coffret a changé : retirez-le et choisissez à nouveau.",
    CHOICE_UNAVAILABLE:
      "Un article choisi dans un coffret n’est plus disponible : retirez-le.",
    COUNTRY_NOT_SHIPPED: "Cette boutique ne livre pas dans ce pays.",
    DISCOUNT_ALREADY_USED:
      "Ce code a déjà été utilisé avec cette adresse e-mail.",
    DISCOUNT_ATTEMPTS_EXCEEDED: "Trop d’essais. Réessayez dans une minute.",
    DISCOUNT_CODE_NOT_FOUND: "Ce code n’existe pas.",
    DISCOUNT_EXHAUSTED: "Ce code n’est plus disponible.",
    INSUFFICIENT_STOCK:
      "Stock insuffisant pour un article. Vérifiez votre panier.",
    ORDER_AMOUNT_TOO_LARGE:
      "Ce panier dépasse le montant maximal d’une commande.",
    ORDER_AMOUNT_TOO_SMALL:
      "Le montant est trop faible pour un paiement par carte.",
    ORDER_NOT_REPLACEABLE:
      "Votre commande précédente est déjà payée : sa confirmation vous a été envoyée par e-mail. Pour en passer une autre, envoyez à nouveau.",
    PAYMENTS_NOT_READY: "Cette boutique n’accepte pas encore les paiements.",
    PICKUP_NOT_OFFERED: "Ce lieu ne propose plus le retrait.",
    NETWORK_ERROR:
      "La connexion a échoué. Vérifiez votre réseau, puis réessayez.",
    PICKUP_VAT_NOT_COMPUTED:
      "Le retrait n’est pas possible à cet endroit pour le moment. Choisissez la livraison ou un autre lieu.",
    SHIPPING_VAT_NOT_COMPUTED:
      "La boutique ne peut pas expédier pour le moment. Choisissez le retrait sur place, ou réessayez plus tard.",
    PICKUP_TIME_GONE:
      "Cette heure de retrait n’est plus possible. Choisissez-en une autre.",
    PRICE_CHANGED:
      "Un prix, le délai de livraison ou ce qui peut être retourné vient de changer. Vérifiez le nouveau total, puis payez.",
    RETURN_URL_NOT_ALLOWED:
      "Ce site n’est pas encore relié à la boutique : le paiement est refusé.",
    STORE_NOT_READY: "Cette boutique n’accepte pas encore de commandes.",
    STRIPE_UNAVAILABLE:
      "Le paiement est momentanément indisponible. Réessayez.",
    TERMS_CHANGED:
      "Les conditions générales de vente viennent de changer. Lisez-les, puis cochez la case à nouveau.",
    VARIANT_NOT_AVAILABLE:
      "Un article n’est plus en vente. Vérifiez votre panier.",
    WITHDRAWAL_LIMIT_REACHED:
      "Trop d’essais : rien n’est enregistré. Réessayez plus tard, ou écrivez au vendeur, ce qui a la même valeur.",
    WITHDRAWAL_ORDER_NOT_FOUND:
      "Aucune commande payée ne correspond à ce numéro et à cette adresse e-mail : rien n’est enregistré. Vérifiez-les dans votre e-mail de confirmation.",
  } as Record<string, string>,
};

export type Texts = typeof fr;

const en: Texts = {
  skip: "Skip to content",
  products: "Products",
  cart: "Cart",
  cartCount: (count) =>
    count ? `Cart, ${count} item${count > 1 ? "s" : ""}` : "Cart, empty",
  language: "Language",
  terms: "Terms of sale",
  privacy: "Privacy policy",
  legal: "Legal notice",
  withdraw: "Withdraw from contract here",
  contact: "Contact us",
  allProducts: "All",
  catalogTitle: "Our products",
  noProducts: "No products yet.",
  previous: "Previous page",
  next: "Next page",
  from: (price) => `from ${price}`,
  outOfStock: "Sold out",
  lowStock: "Almost gone",
  pack: "Box",
  perishable: "Perishable: it cannot be returned once delivered.",
  choose: "Choose",
  quantity: "Quantity",
  less: "Remove one",
  more: "Add one",
  addToCart: "Add to cart",
  added: "Added to cart",
  viewCart: "View cart",
  notSold: "This product is not on sale right now.",
  inPack: "In this box",
  slotChoice: (position, picked, quantity) =>
    `Choice ${position}: ${picked} of ${quantity}`,
  slotHint: (quantity) =>
    quantity > 1 ? `Split ${quantity} items as you like.` : "Choose one item.",
  extra: (price) => `+ ${price}`,
  morePicks: "Show more choices",
  finishChoices: "Finish your choices to add this box.",
  cartTitle: "Your cart",
  cartEmpty: "Your cart is empty.",
  keepShopping: "Keep shopping",
  remove: "Remove",
  subtotal: "Subtotal",
  discount: "Discount",
  shipping: "Shipping",
  shippingLater: "Calculated at the next step",
  free: "Free",
  total: "Total",
  vatIncluded: (rate) => `Incl. VAT ${rate}`,
  vatFranchise: "VAT not applicable, article 293 B of the French tax code",
  vatExport: "Without French VAT (export)",
  gift: "Free gift",
  code: "Discount code",
  apply: "Apply",
  removeCode: "Remove the code",
  cartFull:
    "The cart is full: at most 100 different items and 10,000 units of each.",
  cartUnsaved:
    "The cart could not be saved in this browser. Free some space or leave private browsing.",
  emptyCart: "Empty the cart",
  lineRemoved: "An item is no longer for sale: it was removed from the cart.",
  thanksUnknown: "We cannot find this payment.",
  thanksUnknownHint:
    "If you paid, the confirmation email is your proof. Otherwise, go back to your cart.",
  picksFailed: "The other choices could not be loaded.",
  codeInvalid: "A code has 3 to 32 letters, digits, hyphens or underscores.",
  codeNotApplicable: "This code does not apply to this cart.",
  codeOutranked: "A better promotion already applies: this code is not used.",
  codeKept: (missing) =>
    missing
      ? `Add ${missing} of eligible items to use this code.`
      : "Add an eligible item to use this code.",
  blockedShipping:
    "The shop does not deliver to this country. Choose another one, or pickup.",
  blockedRemoveCode: "Remove the code to order.",
  blockedCompleteCode: "Complete the cart for this code, or remove it.",
  cartBlocked: "This cart cannot be ordered for now.",
  deliveryTime: (days) => `Delivered within ${days} days at the latest.`,
  almost: (missing) => `${missing} more to get it.`,
  checkout: "Check out",
  loading: "Loading…",
  lineUnavailable: "This item is no longer for sale: remove it.",
  lineStock: (available) =>
    available ? `Only ${available} left.` : "Sold out: remove it.",
  lineChoice: "This box changed: remove it and choose again.",
  checkoutTitle: "Checkout",
  home: "Home delivery",
  homeHint: (days) => `Within ${days} days`,
  pickup: "Pickup",
  pickupHint: "Free",
  pickupClosed: "Closed for the coming days",
  pickupOutOfStock: "Not in stock there",
  pickupTime: "Pickup time",
  pickupReady: (time) => `Ready from ${time}`,
  country: "Country",
  name: "Full name",
  email: "Email",
  emailHint: "For the confirmation and the follow-up of your order.",
  line1: "Address",
  line2: "Apartment, suite (optional)",
  postalCode: "Postal code",
  city: "City",
  acceptTerms: "I have read and accept the ",
  acceptTermsLink: "terms of sale",
  privacyNote: "Your data is used to process your order: ",
  mustAccept: "Accept the terms of sale to order.",
  pay: "Pay",
  leaving: "Taking you to the payment…",
  addressCheck:
    "We could not verify this address. Correct it, or send it as it is.",
  addressConfirm: "Send the address as it is",
  editCart: "Edit the cart",
  noDelivery: "This store neither ships nor offers pickup yet.",
  thanksPaid: "Thank you, your order is confirmed.",
  thanksPickup: (time) => `It will be ready on ${time}.`,
  thanksEmail: "You will get a confirmation email, with the documents to keep.",
  thanksPending: "Your payment is being processed.",
  thanksPendingHint:
    "You will get an email as soon as it is confirmed. You can close this page.",
  thanksClosed: "This order is no longer open.",
  thanksClosedHint: "If you paid, write to us to follow your refund.",
  orderNumber: (number) => `Order #${number}`,
  version: (version, date) => `Version ${version}, published on ${date}`,
  textMissing: "This text is not published yet.",
  sellerTitle: "The seller",
  sellerCapital: "Share capital",
  sellerRegistry: "Registration",
  sellerSiren: "SIREN",
  sellerVat: "EU VAT number",
  sellerVatExempt: "VAT not applicable, article 293 B of the French tax code",
  sellerAddress: "Address",
  sellerEmail: "Email",
  sellerPhone: "Phone",
  sellerPublisher: "Publisher",
  sellerMediator: "Consumer mediator",
  sellerPackaging: "Unique identifier (packaging)",
  hostTitle: "Hosting",
  sellerMissing: "The seller has not published its identity yet.",
  withdrawTitle: "Cancel or return an order",
  withdrawIntro:
    "Changed your mind? Declare your withdrawal here, without an account and without giving a reason. You get a dated acknowledgement by email at once.",
  withdrawScope:
    "This declaration covers the whole order. For some items only, write to the seller.",
  orderField: "Order number",
  orderHint: "It is in your confirmation email, for example 1001.",
  orderInvalid: "Type the order number, for example 1001.",
  withdrawEmailHint: "The one of the order. The acknowledgement goes there.",
  withdrawSend: "Send my withdrawal",
  withdrawDone: "Withdrawal recorded",
  withdrawReceived: (date) => `Received on ${date}.`,
  receiptSending: "The acknowledgement is on its way to your email.",
  receiptSentBefore:
    "You had already sent it: the acknowledgement was sent to you then.",
  receiptHeld:
    "Many declarations came from this address: the seller will send you the acknowledgement.",
  withdrawAnother: "Declare another order",
  withdrawContact:
    "You can also write to the seller, which counts just as much: ",
  sellerDetails: "their details",
  notFound: "This page does not exist.",
  backHome: "Back to the home page",
  failed: "Something went wrong. Try again in a moment.",
  retry: "Try again",
  refusals: {
    ADDRESS_NOT_FOUND:
      "This address cannot be found. Check the number, street, postal code and city.",
    CART_EMPTY: "Your cart is empty.",
    CHECKOUT_IN_PROGRESS:
      "A payment is already open for this order. Finish it, or try again in a moment.",
    CHECKOUT_LIMIT_REACHED:
      "Too many orders were started from your network. Try again in an hour.",
    CHOICE_INCOMPLETE: "A box changed: remove it and choose again.",
    CHOICE_UNAVAILABLE:
      "An item chosen in a box is no longer available: remove it.",
    COUNTRY_NOT_SHIPPED: "This store does not ship to this country.",
    DISCOUNT_ALREADY_USED: "This code was already used with this email.",
    DISCOUNT_ATTEMPTS_EXCEEDED: "Too many tries. Try again in a minute.",
    DISCOUNT_CODE_NOT_FOUND: "This code does not exist.",
    DISCOUNT_EXHAUSTED: "This code is no longer available.",
    INSUFFICIENT_STOCK: "Not enough stock for an item. Check your cart.",
    ORDER_AMOUNT_TOO_LARGE: "This cart is over the largest amount of an order.",
    ORDER_AMOUNT_TOO_SMALL: "The amount is too small for a card payment.",
    ORDER_NOT_REPLACEABLE:
      "Your earlier order is already paid: its confirmation was emailed to you. To place another one, send again.",
    PAYMENTS_NOT_READY: "This store does not take payments yet.",
    PICKUP_NOT_OFFERED: "This place no longer offers pickup.",
    NETWORK_ERROR: "The connection failed. Check your network, then try again.",
    PICKUP_VAT_NOT_COMPUTED:
      "Pickup is not possible at this place for now. Choose delivery or another place.",
    SHIPPING_VAT_NOT_COMPUTED:
      "The shop cannot ship for now. Choose pickup, or try again later.",
    PICKUP_TIME_GONE:
      "This pickup time is no longer possible. Choose another one.",
    PRICE_CHANGED:
      "A price, the delivery time or what can be returned just changed. Check the new total, then pay.",
    RETURN_URL_NOT_ALLOWED:
      "This site is not linked to the store yet: the payment is refused.",
    STORE_NOT_READY: "This store does not take orders yet.",
    STRIPE_UNAVAILABLE: "Payment is unavailable for a moment. Try again.",
    TERMS_CHANGED:
      "The terms of sale just changed. Read them, then tick the box again.",
    VARIANT_NOT_AVAILABLE: "An item is no longer for sale. Check your cart.",
    WITHDRAWAL_LIMIT_REACHED:
      "Too many tries: nothing was recorded. Try again later, or write to the seller, which counts just as much.",
    WITHDRAWAL_ORDER_NOT_FOUND:
      "No paid order has this number and this email: nothing was recorded. Check both in your confirmation email.",
  },
};

export const textsOf = (locale: Locale): Texts => (locale === "fr" ? fr : en);

export const refusalOf = (
  texts: Texts,
  problem: { code?: string; detail?: string; title: string } | undefined,
) =>
  (problem?.code && texts.refusals[problem.code]) ||
  problem?.detail ||
  texts.failed;

import type { Route, Unreached } from "./client";
import type { Contract } from "./contract.gen";

type CodeOf<Refused> = Refused extends { code: infer Named extends string }
  ? string extends Named
    ? never
    : Named
  : never;

export type ServerCode = CodeOf<Contract[Route]["refused"]>;
export type LineIssue = NonNullable<
  Contract["quote"]["data"]["lines"][number]["issue"]
>;
export type LocalCode =
  | "TERMS_NOT_ACCEPTED"
  | "NO_PICKUP_TIME"
  | "NO_DELIVERY"
  | "NOT_IN_BROWSER"
  | "ACCOUNT_CHANGED";
export type Code = ServerCode | LineIssue | Unreached["code"] | LocalCode;
export type Messages = { readonly [Name in Code]: string };
export type Language = "fr" | "en";

const fr: Messages = {
  ACCOUNT_CHANGED:
    "Le compte connecté a changé. Vérifiez votre commande, puis validez à nouveau.",
  ACCOUNT_NAME_REQUIRED: "Indiquez votre nom pour commander avec votre compte.",
  ADDRESS_LIMIT_REACHED:
    "Trop de recherches d’adresse. Saisissez votre adresse à la main.",
  ADDRESS_NOT_FOUND:
    "Cette adresse est introuvable. Vérifiez le numéro, la rue, le code postal et la ville.",
  ADDRESS_UNAVAILABLE:
    "Cette adresse n’a pas pu être lue. Saisissez-la à la main.",
  ADDRESS_UNCONFIRMED:
    "Nous n’avons pas pu vérifier cette adresse. Corrigez-la, ou envoyez-la telle quelle.",
  ASSORTMENT_WITHOUT_STORE:
    "Cette page ne peut pas être affichée pour le moment.",
  BUYER_GONE: "Ce compte client a été supprimé : rien n’a été commandé.",
  BUYER_REQUIRED: "Indiquez votre nom et votre adresse e-mail pour commander.",
  CART_EMPTY: "Votre panier est vide.",
  CATALOG_BUSY: "Le catalogue vient de changer. Réessayez dans un instant.",
  CATEGORY_NOT_FOUND: "Cette catégorie n’existe plus.",
  CHECKOUT_IN_PROGRESS:
    "Un paiement est déjà en cours pour cette commande. Terminez-le, ou réessayez dans un instant.",
  CHECKOUT_LIMIT_REACHED:
    "Trop de commandes ont été lancées depuis votre réseau ou avec votre compte. Réessayez dans une heure.",
  CHOICE_INCOMPLETE:
    "Un coffret a changé : retirez-le et choisissez à nouveau.",
  CHOICE_UNAVAILABLE:
    "Un article choisi dans un coffret n’est plus disponible : retirez-le.",
  CODE_INVALID:
    "Ce code est faux, déjà utilisé ou a plus de 10 minutes. Demandez-en un nouveau.",
  CODE_LIMIT_REACHED:
    "Trop de codes demandés. Utilisez le dernier reçu, ou réessayez plus tard.",
  CODE_NOT_SENT:
    "L’e-mail n’a pas pu être envoyé. Redemandez un code dans un instant.",
  COUNTRY_NOT_SHIPPED: "Cette boutique ne livre pas dans ce pays.",
  DATABASE_FAILURE: "Un problème est survenu. Réessayez dans un instant.",
  DATABASE_WRITE_UNAVAILABLE:
    "La boutique est momentanément indisponible. Réessayez dans un instant.",
  DISCOUNT_ALREADY_USED:
    "Ce code a déjà été utilisé avec cette adresse e-mail.",
  DISCOUNT_ATTEMPTS_EXCEEDED: "Trop d’essais. Réessayez dans une minute.",
  DISCOUNT_CODE_NOT_FOUND: "Ce code n’existe pas.",
  DISCOUNT_EXHAUSTED: "Ce code n’est plus disponible.",
  DISCOUNT_HELD:
    "Un paiement avec ce code est déjà en cours. Terminez-le, ou réessayez dans une minute.",
  DISCOUNT_NOT_APPLICABLE: "Ce code ne s’applique pas à ce panier.",
  DISCOUNT_NOT_IN_STORE: "Ce code n’est pas valable dans cette boutique.",
  EMAIL_CODE_REQUIRED:
    "Pour relier Google à cette adresse, saisissez le code que nous venons de vous envoyer par e-mail.",
  GOOGLE_EMAIL_UNVERIFIED:
    "Google n’a pas vérifié l’adresse e-mail de ce compte. Connectez-vous avec un code reçu par e-mail.",
  GOOGLE_LIMIT_REACHED:
    "Trop de connexions avec Google ont été lancées. Connectez-vous avec un code reçu par e-mail, ou réessayez plus tard.",
  GOOGLE_SIGN_IN_CANCELLED: "La connexion avec Google n’a pas abouti.",
  GOOGLE_UNAVAILABLE:
    "La connexion avec Google est indisponible. Connectez-vous avec un code reçu par e-mail.",
  INSUFFICIENT_STOCK:
    "Stock insuffisant pour un article. Vérifiez votre panier.",
  INVALID_CREDENTIALS:
    "Cette adresse e-mail et ce mot de passe ne correspondent pas. Vous pouvez aussi recevoir un code par e-mail.",
  INVALID_TEXT: "Un texte saisi contient des caractères refusés. Corrigez-le.",
  LOCALE_NOT_AVAILABLE: "Cette langue n’est pas disponible.",
  NETWORK_ERROR:
    "La boutique est injoignable. Vérifiez votre connexion, puis réessayez.",
  NO_DELIVERY:
    "Cette boutique ne livre pas encore et ne propose pas de retrait.",
  NO_PICKUP_TIME:
    "Choisissez un lieu de retrait ouvert et une heure de retrait.",
  NOT_IN_BROWSER: "La commande se passe dans le navigateur.",
  OPTION_NOT_FOUND: "Ce choix n’existe plus dans ce coffret.",
  ORDER_AMOUNT_TOO_LARGE:
    "Ce panier dépasse le montant maximal d’une commande.",
  ORDER_AMOUNT_TOO_SMALL:
    "Le montant est trop faible pour un paiement par carte.",
  ORDER_AWAITING_PAYMENT:
    "Une commande attend son paiement. Payez-la, ou réessayez dans une heure.",
  ORDER_NOT_FOUND: "Nous ne retrouvons pas cette commande.",
  ORDER_NOT_REPLACEABLE:
    "Votre commande précédente est déjà payée : sa confirmation vous a été envoyée par e-mail. Pour en passer une autre, envoyez à nouveau.",
  ORIGIN_NOT_ALLOWED:
    "Ce site n’est pas encore relié à la boutique : la connexion est refusée.",
  PASSWORD_COMPROMISED:
    "Ce mot de passe figure dans une fuite de données. Choisissez-en un autre.",
  PAYMENTS_NOT_READY: "Cette boutique n’accepte pas encore les paiements.",
  PICKUP_NOT_OFFERED:
    "Ce lieu ne propose plus le retrait. Choisissez-en un autre.",
  PICKUP_TIME_GONE:
    "Cette heure de retrait n’est plus possible. Choisissez-en une autre.",
  PICKUP_VAT_NOT_COMPUTED:
    "Le retrait n’est pas possible à cet endroit pour le moment. Choisissez la livraison ou un autre lieu.",
  PRICE_CHANGED:
    "Un prix, le délai de livraison ou ce qui peut être retourné vient de changer. Vérifiez le nouveau total, puis payez.",
  PRICE_SORT_WITHOUT_STORE:
    "Cette page ne peut pas être affichée pour le moment.",
  PRODUCT_NOT_FOUND: "Ce produit n’est plus en vente.",
  RETURN_URL_NOT_ALLOWED:
    "Ce site n’est pas encore relié à la boutique : le paiement est refusé.",
  SESSION_NOT_FOUND: "Cet appareil est déjà déconnecté.",
  SESSION_REQUIRED: "Connectez-vous pour continuer.",
  SHIPPING_ADDRESS_REQUIRED:
    "Indiquez l’adresse de livraison, ou choisissez le retrait sur place.",
  SHIPPING_VAT_NOT_COMPUTED:
    "La boutique ne peut pas expédier pour le moment. Choisissez le retrait sur place, ou réessayez plus tard.",
  SHOP_ORIGIN_REQUIRED:
    "Ce site n’est pas encore relié à la boutique : la commande est refusée.",
  SIGN_IN_EXPIRED: "Cette connexion a expiré ou a déjà servi. Recommencez.",
  SIGN_IN_LIMIT_REACHED:
    "Trop de mots de passe faux. Connectez-vous avec un code reçu par e-mail, ou réessayez dans une heure.",
  STORE_LOCALE_NOT_SERVED:
    "Cette boutique n’est pas proposée dans cette langue.",
  STORE_NOT_FOUND: "Cette boutique n’existe pas.",
  STORE_NOT_READY: "Cette boutique n’accepte pas encore de commandes.",
  STRIPE_UNAVAILABLE: "Le paiement est momentanément indisponible. Réessayez.",
  TERMS_CHANGED:
    "Les conditions générales de vente viennent de changer. Lisez-les, puis cochez la case à nouveau.",
  TERMS_NOT_ACCEPTED:
    "Acceptez les conditions générales de vente pour commander.",
  TOO_MANY_REQUESTS:
    "Trop de demandes en peu de temps. Réessayez dans quelques secondes.",
  UNAVAILABLE: "Cet article n’est plus en vente : retirez-le du panier.",
  UNEXPECTED_ANSWER: "Un problème est survenu. Réessayez dans un instant.",
  VARIANT_NOT_AVAILABLE:
    "Un article n’est plus en vente. Vérifiez votre panier.",
  validation:
    "Une information saisie n’est pas valide. Vérifiez le formulaire.",
  WITHDRAWAL_ITEM_NOT_FOUND:
    "Un article choisi ne fait pas partie de cette commande.",
  WITHDRAWAL_LIMIT_REACHED:
    "Trop d’essais : rien n’est enregistré. Réessayez plus tard, ou écrivez au vendeur, ce qui a la même valeur.",
  WITHDRAWAL_ORDER_NOT_FOUND:
    "Aucune commande payée ne correspond à ce numéro et à cette adresse e-mail : rien n’est enregistré. Vérifiez-les dans votre e-mail de confirmation.",
};

const en: Messages = {
  ACCOUNT_CHANGED:
    "The account signed in has changed. Check your order, then confirm again.",
  ACCOUNT_NAME_REQUIRED: "Give your name to order with your account.",
  ADDRESS_LIMIT_REACHED:
    "Too many address searches. Type your address by hand.",
  ADDRESS_NOT_FOUND:
    "This address cannot be found. Check the number, street, postal code and city.",
  ADDRESS_UNAVAILABLE: "This address could not be read. Type it by hand.",
  ADDRESS_UNCONFIRMED:
    "We could not verify this address. Correct it, or send it as it is.",
  ASSORTMENT_WITHOUT_STORE: "This page cannot be shown right now.",
  BUYER_GONE: "This customer account was deleted: nothing was ordered.",
  BUYER_REQUIRED: "Give your name and your email to order.",
  CART_EMPTY: "Your cart is empty.",
  CATALOG_BUSY: "The catalog just changed. Try again in a moment.",
  CATEGORY_NOT_FOUND: "This category no longer exists.",
  CHECKOUT_IN_PROGRESS:
    "A payment is already open for this order. Finish it, or try again in a moment.",
  CHECKOUT_LIMIT_REACHED:
    "Too many orders were started from your network or with your account. Try again in an hour.",
  CHOICE_INCOMPLETE: "A box changed: remove it and choose again.",
  CHOICE_UNAVAILABLE:
    "An item chosen in a box is no longer available: remove it.",
  CODE_INVALID:
    "This code is wrong, already used or older than 10 minutes. Ask for a new one.",
  CODE_LIMIT_REACHED:
    "Too many codes were asked. Use the last one received, or try again later.",
  CODE_NOT_SENT:
    "The email could not be sent. Ask for a code again in a moment.",
  COUNTRY_NOT_SHIPPED: "This store does not ship to this country.",
  DATABASE_FAILURE: "Something went wrong. Try again in a moment.",
  DATABASE_WRITE_UNAVAILABLE:
    "The store is unavailable for a moment. Try again shortly.",
  DISCOUNT_ALREADY_USED: "This code was already used with this email.",
  DISCOUNT_ATTEMPTS_EXCEEDED: "Too many tries. Try again in a minute.",
  DISCOUNT_CODE_NOT_FOUND: "This code does not exist.",
  DISCOUNT_EXHAUSTED: "This code is no longer available.",
  DISCOUNT_HELD:
    "A payment with this code is already open. Finish it, or try again in a minute.",
  DISCOUNT_NOT_APPLICABLE: "This code does not apply to this cart.",
  DISCOUNT_NOT_IN_STORE: "This code is not valid in this store.",
  EMAIL_CODE_REQUIRED:
    "To link Google to this address, type the code we just emailed you.",
  GOOGLE_EMAIL_UNVERIFIED:
    "Google has not verified the email address of this account. Sign in with a code sent by email.",
  GOOGLE_LIMIT_REACHED:
    "Too many sign-ins with Google were started. Sign in with a code sent by email, or try again later.",
  GOOGLE_SIGN_IN_CANCELLED: "Signing in with Google did not go through.",
  GOOGLE_UNAVAILABLE:
    "Signing in with Google is unavailable. Sign in with a code sent by email.",
  INSUFFICIENT_STOCK: "Not enough stock for an item. Check your cart.",
  INVALID_CREDENTIALS:
    "This email and this password do not match. You can also get a code by email.",
  INVALID_TEXT:
    "A text you typed holds characters that are not allowed. Correct it.",
  LOCALE_NOT_AVAILABLE: "This language is not available.",
  NETWORK_ERROR:
    "The store cannot be reached. Check your connection, then try again.",
  NO_DELIVERY: "This store neither ships nor offers pickup yet.",
  NO_PICKUP_TIME: "Choose an open pickup place and a pickup time.",
  NOT_IN_BROWSER: "Checking out happens in the browser.",
  OPTION_NOT_FOUND: "This choice no longer exists in this box.",
  ORDER_AMOUNT_TOO_LARGE: "This cart is over the largest amount of an order.",
  ORDER_AMOUNT_TOO_SMALL: "The amount is too small for a card payment.",
  ORDER_AWAITING_PAYMENT:
    "An order awaits its payment. Pay it, or try again in an hour.",
  ORDER_NOT_FOUND: "We cannot find this order.",
  ORDER_NOT_REPLACEABLE:
    "Your earlier order is already paid: its confirmation was emailed to you. To place another one, send again.",
  ORIGIN_NOT_ALLOWED:
    "This site is not linked to the store yet: signing in is refused.",
  PASSWORD_COMPROMISED:
    "This password appeared in a data breach. Choose another one.",
  PAYMENTS_NOT_READY: "This store does not take payments yet.",
  PICKUP_NOT_OFFERED: "This place no longer offers pickup. Choose another one.",
  PICKUP_TIME_GONE:
    "This pickup time is no longer possible. Choose another one.",
  PICKUP_VAT_NOT_COMPUTED:
    "Pickup is not possible at this place for now. Choose delivery or another place.",
  PRICE_CHANGED:
    "A price, the delivery time or what can be returned just changed. Check the new total, then pay.",
  PRICE_SORT_WITHOUT_STORE: "This page cannot be shown right now.",
  PRODUCT_NOT_FOUND: "This product is no longer for sale.",
  RETURN_URL_NOT_ALLOWED:
    "This site is not linked to the store yet: the payment is refused.",
  SESSION_NOT_FOUND: "This device is already signed out.",
  SESSION_REQUIRED: "Sign in to continue.",
  SHIPPING_ADDRESS_REQUIRED: "Give the delivery address, or choose pickup.",
  SHIPPING_VAT_NOT_COMPUTED:
    "The shop cannot ship for now. Choose pickup, or try again later.",
  SHOP_ORIGIN_REQUIRED:
    "This site is not linked to the store yet: the order is refused.",
  SIGN_IN_EXPIRED: "This sign-in expired or was already used. Start again.",
  SIGN_IN_LIMIT_REACHED:
    "Too many wrong passwords. Sign in with a code sent by email, or try again in an hour.",
  STORE_LOCALE_NOT_SERVED: "This store is not offered in this language.",
  STORE_NOT_FOUND: "This store does not exist.",
  STORE_NOT_READY: "This store does not take orders yet.",
  STRIPE_UNAVAILABLE: "Payment is unavailable for a moment. Try again.",
  TERMS_CHANGED:
    "The terms of sale just changed. Read them, then tick the box again.",
  TERMS_NOT_ACCEPTED: "Accept the terms of sale to order.",
  TOO_MANY_REQUESTS:
    "Too many requests in a short time. Try again in a few seconds.",
  UNAVAILABLE: "This item is no longer sold: remove it from the cart.",
  UNEXPECTED_ANSWER: "Something went wrong. Try again in a moment.",
  VARIANT_NOT_AVAILABLE: "An item is no longer for sale. Check your cart.",
  validation: "Something you typed is not valid. Check the form.",
  WITHDRAWAL_ITEM_NOT_FOUND: "An item you chose is not part of this order.",
  WITHDRAWAL_LIMIT_REACHED:
    "Too many tries: nothing was recorded. Try again later, or write to the seller, which counts just as much.",
  WITHDRAWAL_ORDER_NOT_FOUND:
    "No paid order has this number and this email: nothing was recorded. Check both in your confirmation email.",
};

export const MESSAGES: { readonly [Name in Language]: Messages } = { fr, en };

export const languageOf = (locale: string): Language =>
  locale === "fr" ? "fr" : "en";

export const messageOf = (
  problem: { code?: string; detail?: string } | undefined,
  locale: string,
  overrides?: Partial<Messages>,
): string => {
  const messages = MESSAGES[languageOf(locale)];
  const code =
    problem?.code !== undefined && Object.hasOwn(messages, problem.code)
      ? (problem.code as Code)
      : undefined;
  return (
    (code &&
      ((overrides && Object.hasOwn(overrides, code) && overrides[code]) ||
        messages[code])) ||
    problem?.detail ||
    overrides?.UNEXPECTED_ANSWER ||
    messages.UNEXPECTED_ANSWER
  );
};

import type { Language } from "@rechop/emails/src/_components/brand";
import { languageOf } from "@rechop/emails/src/_components/brand";
import type { PdfBlock } from "@rechop/server/lib/pdf";

import type { LEGAL_TEXT_KINDS } from "./constants";
import type { publicSeller } from "./model";

type Kind = (typeof LEGAL_TEXT_KINDS)[number];

const spaced = (digits: string) => digits.replace(/\d{3}(?=\d)/gu, "$& ");

const addressOf = ({
  address: { city, line1, line2, postalCode },
}: publicSeller) =>
  [line1, line2, `${postalCode} ${city}`, "France"].filter(Boolean).join(", ");

const formFr = ({ legalForm, shareCapital }: publicSeller) =>
  shareCapital === null
    ? "entrepreneur individuel (EI)"
    : `${legalForm} au capital de ${new Intl.NumberFormat("fr").format(shareCapital)} €`;

const formEn = ({ legalForm, shareCapital }: publicSeller) =>
  shareCapital === null
    ? "sole trader (EI)"
    : `${legalForm} with a share capital of €${new Intl.NumberFormat("en").format(shareCapital)}`;

interface Form {
  fields: string[];
  intro: string;
  notice: string;
  strike: string;
  title: string;
  to: (seller: string) => string;
}

const FORMS: Record<Language, Form> = {
  fr: {
    title: "Formulaire de rétractation",
    intro:
      "(Veuillez compléter et renvoyer le présent formulaire uniquement si vous souhaitez vous rétracter du contrat.)",
    to: (seller) => `À l’attention de ${seller} :`,
    notice:
      "Je/nous (*) vous notifie/notifions (*) par la présente ma/notre (*) rétractation du contrat portant sur la vente du bien (*)/pour la prestation de services (*) ci-dessous :",
    fields: [
      "Commandé le (*)/reçu le (*) :",
      "Nom du (des) consommateur(s) :",
      "Adresse du (des) consommateur(s) :",
      "Signature du (des) consommateur(s) (uniquement en cas de notification du présent formulaire sur papier) :",
      "Date :",
    ],
    strike: "(*) Rayez la mention inutile.",
  },
  en: {
    title: "Model withdrawal form",
    intro:
      "(complete and return this form only if you wish to withdraw from the contract)",
    to: (seller) => `To ${seller}:`,
    notice:
      "I/We (*) hereby give notice that I/We (*) withdraw from my/our (*) contract of sale of the following goods (*)/for the provision of the following service (*),",
    fields: [
      "Ordered on (*)/received on (*),",
      "Name of consumer(s),",
      "Address of consumer(s),",
      "Signature of consumer(s) (only if this form is notified on paper),",
      "Date",
    ],
    strike: "(*) Delete as appropriate.",
  },
};

const contactOf = ({ address, email, legalName }: publicSeller) =>
  [
    legalName,
    address.line1,
    address.line2,
    `${address.postalCode} ${address.city}`,
    "France",
    email,
  ]
    .filter(Boolean)
    .join(", ");

export function withdrawalForm(language: Language, seller: publicSeller) {
  const { fields, intro, notice, strike, title, to } = FORMS[language];
  const blocks: PdfBlock[] = [
    { kind: "paragraph", text: intro },
    { kind: "paragraph", text: to(contactOf(seller)) },
    { kind: "field", text: notice },
    ...fields.map((text) => ({ kind: "field" as const, text })),
    { kind: "paragraph", text: strike },
  ];
  return { title, blocks };
}

const formOf = (language: Language, seller: publicSeller) =>
  withdrawalForm(language, seller)
    .blocks.map(({ text }) => text)
    .join("\n\n");

const termsFr = (seller: publicSeller) => `## 1. Le vendeur

Ces conditions s’appliquent aux ventes conclues dans cette boutique en ligne entre ${seller.legalName}, ${formFr(seller)}, SIREN ${spaced(seller.siren)}, ${seller.registry}, ${addressOf(seller)} (« le vendeur »), et toute personne qui y achète pour ses besoins personnels (« le client »).

Le vendeur répond par email à ${seller.email} et par téléphone au ${seller.phone}.

## 2. Les produits et les prix

Les caractéristiques essentielles de chaque produit sont décrites sur sa page. Le prix appliqué est celui affiché au moment de la commande, dans la monnaie de la boutique. ${seller.vatExempt ? "TVA non applicable, article 293 B du code général des impôts." : "Il comprend la TVA. Une livraison hors du territoire de TVA de l’Union européenne est vendue sans TVA, au même prix : des taxes et des droits de douane peuvent être dus à l’arrivée."}

Les frais de livraison s’ajoutent au prix des produits. Ils sont indiqués avant le paiement. Le retrait sur place, quand la boutique le propose, est gratuit.

## 3. La commande et le paiement

Le client vérifie son panier, son adresse ou le lieu de retrait, et le total, accepte ces conditions, puis paie par carte sur la page sécurisée de Stripe. La commande est conclue une fois le paiement accepté.

Le client reçoit alors un email de confirmation, avec ces conditions et le formulaire de rétractation.

## 4. La livraison et le retrait

Les pays livrés et le délai de livraison maximal, compté en jours à partir de la commande, sont indiqués avant le paiement. L’email de confirmation rappelle ce délai.

Quand le client choisit le retrait sur place, le lieu et ses horaires sont indiqués avant le paiement, et il choisit l’heure à partir de laquelle il vient chercher sa commande. S’il paie trop tard pour cette heure, ou si le lieu ferme entre-temps, la première heure possible la remplace : l’e-mail de confirmation l’indique. Si le lieu n’a plus aucune heure à proposer, le vendeur convient d’une autre avec lui. Le vendeur lui écrit dès que la commande est prête.

Si le délai de livraison ou de retrait est dépassé, le client peut demander par écrit au vendeur de lui remettre les produits dans un délai supplémentaire raisonnable. Si le vendeur ne le fait toujours pas, le client peut mettre fin au contrat par écrit. Il est alors remboursé de la totalité des sommes versées, au plus tard dans les quatorze jours (articles L. 216-6 et L. 216-7 du code de la consommation).

Le risque de perte ou de dommage passe au client au moment où lui-même, ou une personne qu’il a désignée, prend physiquement possession des produits.

## 5. Le droit de rétractation

Le client dispose de quatorze jours pour se rétracter, sans donner de motif. Ce délai court à partir du lendemain du jour où il reçoit son dernier produit, ou où une personne qu’il a désignée le reçoit.

Il peut se rétracter en ligne, sur le site où il a commandé : le lien « Annuler ou retourner : renoncer au contrat ici », ou une formule équivalente, y reste affiché pendant tout le délai. Sans se connecter, il donne son nom, le numéro de la commande et son email, et renonce à toute la commande. Connecté à son compte, il peut choisir les produits auxquels il renonce. Il reçoit aussitôt par email un accusé de réception daté.

Il peut aussi envoyer, avant la fin du délai, le formulaire de rétractation qui termine ces conditions, joint aussi à l’email de confirmation, ou toute autre déclaration dénuée d’ambiguïté, à ${seller.email} ou à ${seller.legalName}, ${addressOf(seller)}.

Il renvoie les produits à cette adresse au plus tard quatorze jours après avoir communiqué sa décision. Les frais de renvoi sont à sa charge. Il répond de la perte de valeur des produits seulement si elle vient de manipulations autres que celles nécessaires pour en établir la nature, les caractéristiques et le bon fonctionnement.

Le vendeur rembourse toutes les sommes versées, frais de livraison standard compris, au plus tard quatorze jours après avoir été informé de la rétractation. Il peut attendre d’avoir récupéré les produits ou reçu une preuve de leur expédition. Il utilise le même moyen de paiement que le client, sauf accord de celui-ci.

Selon l’article L. 221-28 du code de la consommation, ce droit ne s’applique pas, entre autres, aux produits descellés après la livraison qui ne peuvent être renvoyés pour des raisons d’hygiène ou de protection de la santé, à ceux qui risquent de se détériorer ou de se périmer rapidement, et à ceux nettement personnalisés.

## 6. Les garanties légales

Le vendeur répond de la garantie légale de conformité et de la garantie des vices cachés. Pour les mettre en œuvre, le client le contacte à ${seller.email}, au ${seller.phone} ou à ${addressOf(seller)}.

Le consommateur dispose d’un délai de deux ans à compter de la délivrance du bien pour obtenir la mise en œuvre de la garantie légale de conformité en cas d’apparition d’un défaut de conformité. Durant ce délai, le consommateur n’est tenu d’établir que l’existence du défaut de conformité et non la date d’apparition de celui-ci.

Lorsque le contrat de vente du bien prévoit la fourniture d’un contenu numérique ou d’un service numérique de manière continue pendant une durée supérieure à deux ans, la garantie légale est applicable à ce contenu numérique ou ce service numérique tout au long de la période de fourniture prévue. Durant ce délai, le consommateur n’est tenu d’établir que l’existence du défaut de conformité affectant le contenu numérique ou le service numérique et non la date d’apparition de celui-ci.

La garantie légale de conformité emporte obligation pour le professionnel, le cas échéant, de fournir toutes les mises à jour nécessaires au maintien de la conformité du bien.

La garantie légale de conformité donne au consommateur droit à la réparation ou au remplacement du bien dans un délai de trente jours suivant sa demande, sans frais et sans inconvénient majeur pour lui.

Si le bien est réparé dans le cadre de la garantie légale de conformité, le consommateur bénéficie d’une extension de six mois de la garantie initiale.

Si le consommateur demande la réparation du bien, mais que le vendeur impose le remplacement, la garantie légale de conformité est renouvelée pour une période de deux ans à compter de la date de remplacement du bien.

Le consommateur peut obtenir une réduction du prix d’achat en conservant le bien ou mettre fin au contrat en se faisant rembourser intégralement contre restitution du bien, si :
1° Le professionnel refuse de réparer ou de remplacer le bien ;
2° La réparation ou le remplacement du bien intervient après un délai de trente jours ;
3° La réparation ou le remplacement du bien occasionne un inconvénient majeur pour le consommateur, notamment lorsque le consommateur supporte définitivement les frais de reprise ou d’enlèvement du bien non conforme, ou s’il supporte les frais d’installation du bien réparé ou de remplacement ;
4° La non-conformité du bien persiste en dépit de la tentative de mise en conformité du vendeur restée infructueuse.

Le consommateur a également droit à une réduction du prix du bien ou à la résolution du contrat lorsque le défaut de conformité est si grave qu’il justifie que la réduction du prix ou la résolution du contrat soit immédiate. Le consommateur n’est alors pas tenu de demander la réparation ou le remplacement du bien au préalable.

Le consommateur n’a pas droit à la résolution de la vente si le défaut de conformité est mineur.

Toute période d’immobilisation du bien en vue de sa réparation ou de son remplacement suspend la garantie qui restait à courir jusqu’à la délivrance du bien remis en état.

Les droits mentionnés ci-dessus résultent de l’application des articles L. 217-1 à L. 217-32 du code de la consommation.

Le vendeur qui fait obstacle de mauvaise foi à la mise en œuvre de la garantie légale de conformité encourt une amende civile d’un montant maximal de 300 000 euros, qui peut être porté jusqu’à 10 % du chiffre d’affaires moyen annuel (article L. 241-5 du code de la consommation).

Le consommateur bénéficie également de la garantie légale des vices cachés en application des articles 1641 à 1649 du code civil, pendant une durée de deux ans à compter de la découverte du défaut. Cette garantie donne droit à une réduction de prix si le bien est conservé ou à un remboursement intégral contre restitution du bien.

## 7. Les réclamations et la médiation

En cas de problème, le client écrit d’abord au vendeur à ${seller.email}. Si sa réclamation écrite ne règle pas le litige, il peut saisir gratuitement, dans l’année qui suit, le médiateur de la consommation dont relève le vendeur : ${seller.mediator.name}, ${seller.mediator.url}.

## 8. Les données personnelles

La politique de confidentialité de la boutique explique quelles données sont utilisées, pourquoi, et comment le client exerce ses droits.

## 9. Le droit applicable

Ces conditions sont soumises au droit français. Un client qui habite dans un autre pays garde la protection que lui donnent les règles impératives de ce pays.

## 10. Le formulaire de rétractation

${formOf("fr", seller)}`;

const termsEn = (seller: publicSeller) => `## 1. The seller

These terms apply to sales made in this online shop between ${seller.legalName}, ${formEn(seller)}, SIREN ${spaced(seller.siren)}, ${seller.registry}, ${addressOf(seller)} (“the seller”), and anyone who buys there for their personal needs (“the customer”).

The seller answers by email at ${seller.email} and by phone at ${seller.phone}.

## 2. Products and prices

The main characteristics of each product are described on its page. The price that applies is the one shown when the order is placed, in the currency of the shop. ${seller.vatExempt ? "VAT not applicable, article 293 B of the French tax code." : "It includes VAT. A delivery outside the VAT area of the European Union is sold without VAT, at the same price: taxes and customs duties may be due on arrival."}

Shipping costs are added to the price of the products. They are shown before payment. Pickup, where the shop offers it, is free.

## 3. Order and payment

The customer checks their cart, their address or the pickup location, and the total, accepts these terms, then pays by card on the secure page of Stripe. The contract is concluded once the payment is accepted.

The customer then receives a confirmation email, with these terms and the withdrawal form.

## 4. Delivery and pickup

The countries the shop ships to and the maximum delivery time, counted in days from the order, are shown before payment. The confirmation email repeats this time.

When the customer chooses pickup, the location and its opening hours are shown before payment, and they choose the time from which they collect their order. If they pay too late for that time, or the location closes in the meantime, the first one possible replaces it: the confirmation email says so. If the location has no other time to offer, the seller agrees on one with them. The seller writes to them as soon as the order is ready.

If the delivery or pickup time is exceeded, the customer can ask the seller in writing to hand over the products within a reasonable additional period. If the seller still does not, the customer can end the contract in writing. They are then refunded everything they paid, within fourteen days at the latest (articles L. 216-6 and L. 216-7 of the French Consumer Code).

The risk of loss or damage passes to the customer when they, or a person they named, take physical possession of the products.

## 5. Right of withdrawal

The customer has fourteen days to withdraw, without giving any reason. This period starts the day after they, or a person they named, receive the last product.

They can withdraw online, on the site where they ordered: the link “Cancel or return: withdraw from contract here”, or an equivalent wording, stays displayed there throughout the period. Signed out, they give their name, the order number and their email, and give up the whole order. Signed in to their account, they can choose the products they give up. They receive at once a dated acknowledgement by email.

They can also send, before the end of the period, the withdrawal form at the end of these terms, also attached to the confirmation email, or any other unequivocal statement, to ${seller.email} or to ${seller.legalName}, ${addressOf(seller)}.

They send the products back to this address no later than fourteen days after communicating their decision. They bear the cost of returning them. They are liable for a loss of value of the products only if it results from handling other than what is necessary to establish their nature, characteristics and functioning.

The seller refunds everything the customer paid, standard shipping included, no later than fourteen days after being told of the withdrawal. The seller can wait until they have the products back or have received proof that they were sent. They use the same means of payment as the customer, unless the customer agrees otherwise.

Under article L. 221-28 of the French Consumer Code, this right does not apply, among others, to products unsealed after delivery that cannot be returned for reasons of hygiene or health protection, to products liable to deteriorate or expire rapidly, and to clearly personalised products.

## 6. Legal guarantees

The seller is liable for the legal guarantee of conformity and the guarantee against hidden defects. To use them, the customer contacts the seller at ${seller.email}, on ${seller.phone} or at ${addressOf(seller)}.

The paragraphs below translate the notice set by the annex to article D. 211-2 of the French Consumer Code.

The consumer has two years from the delivery of the goods to obtain the application of the legal guarantee of conformity if a lack of conformity appears. During this period, the consumer only has to establish that the lack of conformity exists, not the date on which it appeared.

Where the contract of sale provides for the continuous supply of digital content or a digital service for more than two years, the legal guarantee applies to that digital content or digital service throughout the planned period of supply. During this period, the consumer only has to establish that the lack of conformity affecting the digital content or digital service exists, not the date on which it appeared.

The legal guarantee of conformity obliges the trader, where applicable, to provide all updates necessary to keep the goods in conformity.

The legal guarantee of conformity entitles the consumer to have the goods repaired or replaced within thirty days of their request, free of charge and without major inconvenience.

If the goods are repaired under the legal guarantee of conformity, the initial guarantee is extended by six months.

If the consumer asks for the goods to be repaired but the seller imposes their replacement, the legal guarantee of conformity is renewed for two years from the date on which the goods are replaced.

The consumer can keep the goods and obtain a reduction of the purchase price, or end the contract and obtain a full refund against the return of the goods, if:
1° The trader refuses to repair or replace the goods;
2° The goods are repaired or replaced after more than thirty days;
3° The repair or replacement causes major inconvenience to the consumer, in particular where the consumer finally bears the cost of taking back or removing the non-conforming goods, or bears the cost of installing the repaired or replacement goods;
4° The goods still do not conform despite the seller’s unsuccessful attempt to bring them into conformity.

The consumer is also entitled to a reduction of the price or to the termination of the contract where the lack of conformity is so serious that it justifies an immediate price reduction or termination. The consumer then does not have to ask for repair or replacement first.

The consumer is not entitled to terminate the sale if the lack of conformity is minor.

Any period during which the goods are immobilised for repair or replacement suspends the remaining guarantee until the restored goods are delivered.

These rights result from articles L. 217-1 to L. 217-32 of the French Consumer Code.

A seller who obstructs the application of the legal guarantee of conformity in bad faith is liable to a civil fine of up to 300,000 euros, which can be raised to 10% of the average annual turnover (article L. 241-5 of the French Consumer Code).

The consumer also benefits from the legal guarantee against hidden defects under articles 1641 to 1649 of the French Civil Code, for two years from the discovery of the defect. This guarantee entitles the consumer to a price reduction if the goods are kept, or to a full refund against the return of the goods.

## 7. Complaints and mediation

If there is a problem, the customer first writes to the seller at ${seller.email}. If this written complaint does not settle the dispute, they can turn for free, within a year of it, to the consumer mediator of the seller: ${seller.mediator.name}, ${seller.mediator.url}.

## 8. Personal data

The privacy policy of the shop explains which data are used, why, and how the customer exercises their rights.

## 9. Applicable law

These terms are governed by French law. A customer who lives in another country keeps the protection of the mandatory rules of that country.

## 10. Model withdrawal form

${formOf("en", seller)}`;

const privacyFr = (seller: publicSeller) => `## 1. Qui utilise vos données

${seller.legalName}, ${addressOf(seller)}, décide de l’usage des données de cette boutique : c’est le responsable du traitement. Pour toute question ou demande, écrivez à ${seller.email}.

La boutique fonctionne avec le logiciel Rechop, qui traite ces données pour le compte du vendeur.

## 2. Quelles données, et pourquoi

Votre compte (nom, email, moyens de connexion), pour vous reconnaître. Votre panier reste dans votre navigateur : la boutique le reçoit pour en calculer le prix, sans le garder.

Votre compte ne vaut que chez ce vendeur, dans toutes ses boutiques. Il garde la date où vous avez prouvé votre adresse email avec un code, votre mot de passe sous une forme qui ne permet pas de le retrouver si vous en choisissez un, et l’identifiant de votre compte Google si vous vous connectez avec Google, qui nous donne alors votre nom et votre email. Chaque appareil connecté garde un jeton de session, et le vendeur voit seulement que vous avez un compte, depuis quand et par quels moyens vous vous connectez.

Vos commandes (nom, email, adresse de livraison, produits, montants, version des conditions acceptée), pour les livrer, vous en informer, rembourser et répondre des garanties. Ces usages sont nécessaires au contrat de vente.

Votre déclaration de rétractation (nom, email, numéro de commande, articles), pour y donner suite et en garder la preuve. C’est une obligation légale du vendeur.

Vos commandes, pour tenir la comptabilité. C’est une obligation légale du vendeur.

Votre adresse IP et le journal technique du site, pour assurer sa sécurité. C’est l’intérêt légitime du vendeur.

Le paiement se fait sur la page de Stripe : ni le vendeur ni Rechop ne voient le numéro de votre carte.

## 3. Combien de temps

Une commande payée, avec votre nom, votre email et votre adresse, est gardée pendant les 10 ans de conservation des pièces comptables, comptés à partir de la clôture de l’exercice, même si vous supprimez votre compte.

Votre compte et vos informations dans une commande jamais payée sont gardés jusqu’à ce que vous supprimiez votre compte, ou que le vendeur l’efface à votre demande.

Un code envoyé par email vaut 10 minutes. Une session se ferme après 30 jours sans visite, et au plus tard après 180 jours.

Une déclaration de rétractation est gardée tant qu’elle peut servir de preuve, même si vous supprimez votre compte.

Les journaux techniques sont gardés 30 jours, et les sauvegardes chiffrées 31 jours.

## 4. Qui les reçoit

Le vendeur et les transporteurs qui livrent vos colis.

Les prestataires qui font fonctionner la boutique : Hetzner (serveur dans l’Union européenne, société allemande), Neon (base de données, hébergée à Francfort par une société américaine), Cloudflare (réseau et sauvegardes chiffrées), Resend (envoi des emails, États-Unis), Axiom (journaux techniques, États-Unis), GitHub (transfert des sauvegardes avant leur chiffrement, États-Unis).

Stripe, pour le paiement. Stripe est aussi responsable de ses propres traitements.

Google, pour proposer et vérifier votre adresse de livraison pendant que vous la saisissez, et pour vous connecter si vous choisissez cette option. L’adresse saisie lui est transmise par notre serveur, sans votre nom ni votre email.

Certaines de ces sociétés sont américaines. Ces transferts s’appuient sur la décision d’adéquation entre l’Union européenne et les États-Unis ou sur les clauses contractuelles types de la Commission européenne.

Vos données ne sont ni vendues ni utilisées pour de la publicité.

## 5. Les cookies

La boutique n’utilise que des cookies nécessaires : votre langue, votre pays de livraison et, le temps d’une connexion avec Google, un cookie de sécurité. Votre connexion et votre panier sont gardés dans la mémoire de votre navigateur. Elle ne mesure pas votre navigation, donc elle ne demande pas de consentement.

## 6. Vos droits

Vous pouvez demander l’accès à vos données, leur rectification, leur effacement, la limitation de leur usage ou leur transmission dans un format lisible par une machine, et vous opposer à un usage fondé sur l’intérêt légitime. Depuis votre compte, vous pouvez télécharger vos données et supprimer votre compte. Pour le reste, écrivez à ${seller.email} : vous recevez une réponse sous un mois. Si vous demandez l’effacement de vos données, le vendeur efface votre nom, votre email et votre compte, et un email vous le confirme ; seules restent vos commandes payées, que la loi l’oblige à garder, et vos demandes de rétractation, qui prouvent ce que vous avez demandé et quand.

Vous pouvez aussi déposer une réclamation auprès de la CNIL, sur cnil.fr, ou de l’autorité de votre pays.`;

const privacyEn = (seller: publicSeller) => `## 1. Who uses your data

${seller.legalName}, ${addressOf(seller)}, decides how the data of this shop are used: they are the data controller. For any question or request, write to ${seller.email}.

The shop runs on the Rechop software, which processes these data on behalf of the seller.

## 2. Which data, and why

Your account (name, email, means of signing in), to recognise you. Your cart stays in your browser: the shop receives it to price it, and keeps nothing of it.

Your account is valid at this seller only, in all of its shops. It keeps the date you proved your email address with a code, your password in a form that cannot be turned back into it if you choose one, and the identifier of your Google account if you sign in with Google, which then gives us your name and email. Each device signed in keeps a session token, and the seller only sees that you have an account, since when and how you sign in.

Your orders (name, email, shipping address, products, amounts, version of the terms accepted), to deliver them, keep you informed, refund you and honour the guarantees. These uses are necessary for the contract of sale.

Your withdrawal (name, email, order number, items), to act on it and keep proof of it. This is a legal obligation of the seller.

Your orders, to keep accounts. This is a legal obligation of the seller.

Your IP address and the technical logs of the site, to keep it secure. This is the legitimate interest of the seller.

You pay on the page of Stripe: neither the seller nor Rechop sees your card number.

## 3. For how long

A paid order, with your name, email and address, is kept for the 10 years accounting records must be kept, counted from the end of the financial year, even if you delete your account.

Your account and your details in an order never paid are kept until you delete your account, or the seller erases it at your request.

A code sent by email is valid for 10 minutes. A session closes after 30 days without a visit, and after 180 days at the latest.

A withdrawal is kept for as long as it can serve as proof, even if you delete your account.

Technical logs are kept 30 days, and encrypted backups 31 days.

## 4. Who receives them

The seller and the carriers who deliver your parcels.

The providers that run the shop: Hetzner (server in the European Union, German company), Neon (database, hosted in Frankfurt by an American company), Cloudflare (network and encrypted backups), Resend (sending emails, United States), Axiom (technical logs, United States), GitHub (transfer of the backups before they are encrypted, United States).

Stripe, for the payment. Stripe is also a controller for its own processing.

Google, to suggest and check your shipping address as you type it, and to sign you in if you choose this option. The address typed is sent to Google by our server, without your name or email.

Some of these companies are American. These transfers rely on the adequacy decision between the European Union and the United States, or on the standard contractual clauses of the European Commission.

Your data are neither sold nor used for advertising.

## 5. Cookies

The shop only uses necessary cookies: your language, your shipping country and, while you sign in with Google, a security cookie. Your session and your cart are kept in the storage of your browser. It does not track your browsing, so it asks for no consent.

## 6. Your rights

You can ask for access to your data, their rectification, their erasure, the restriction of their use or their transmission in a machine-readable format, and object to a use based on legitimate interest. From your account, you can download your data and delete your account. For anything else, write to ${seller.email}: you get an answer within a month. If you ask for your data to be erased, the seller erases your name, your email and your account, and an email confirms it to you; only your paid orders stay, which the law requires the seller to keep, and your withdrawal requests, which prove what you asked and when.

You can also lodge a complaint with the CNIL, at cnil.fr, or with the authority of your country.`;

const TEMPLATES = {
  fr: { TERMS: termsFr, PRIVACY: privacyFr },
  en: { TERMS: termsEn, PRIVACY: privacyEn },
} satisfies Record<Language, Record<Kind, (seller: publicSeller) => string>>;

export const legalTemplate = (
  kind: Kind,
  locale: string,
  seller: publicSeller,
) => {
  const language = languageOf(locale);
  return { language, text: TEMPLATES[language][kind](seller) };
};

CREATE TYPE "LegalTextKind" AS ENUM('TERMS', 'PRIVACY');--> statement-breakpoint
CREATE TABLE "LegalText" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"kind" "LegalTextKind" NOT NULL,
	"locale" text NOT NULL,
	"version" integer NOT NULL,
	"text" text NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "LegalText_version_check" CHECK ("version" > 0),
	CONSTRAINT "LegalText_locale_check" CHECK ("locale" ~ '^(?:ar|ca|da|de|el|en|es|eu|fi|fr|ga|hi|hu|hy|id|it|lt|nb|ne|nl|pt|ro|ru|sr|sv|ta|tr|yi)$')
);
--> statement-breakpoint
ALTER TABLE "LegalText" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "termsId" uuid;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "sellerId" uuid;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "placedBy" text;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "maxDays" integer;--> statement-breakpoint
-- A change of identity now adds a version, so an order still says who sold it: what is saved today is the version it already has.
ALTER TABLE "Seller" ADD COLUMN "id" uuid DEFAULT gen_random_uuid();--> statement-breakpoint
ALTER TABLE "Seller" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
-- The rates announced no delivery time: they get the 30 days the law sets then (article L. 216-1 of the French Consumer Code).
ALTER TABLE "ShippingRate" ADD COLUMN "maxDays" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "ShippingRate" ALTER COLUMN "maxDays" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "Seller" DROP COLUMN "updatedAt";--> statement-breakpoint
ALTER TABLE "Seller" DROP CONSTRAINT "Seller_pkey";--> statement-breakpoint
ALTER TABLE "Seller" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "Seller" ALTER COLUMN "organizationId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Seller" ALTER COLUMN "version" DROP DEFAULT;--> statement-breakpoint
CREATE UNIQUE INDEX "LegalText_organizationId_kind_locale_version_key" ON "LegalText" ("organizationId","kind","locale","version");--> statement-breakpoint
CREATE UNIQUE INDEX "LegalText_id_organizationId_key" ON "LegalText" ("id","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "Seller_organizationId_version_key" ON "Seller" ("organizationId","version");--> statement-breakpoint
CREATE UNIQUE INDEX "Seller_id_organizationId_key" ON "Seller" ("id","organizationId");--> statement-breakpoint
ALTER TABLE "LegalText" ADD CONSTRAINT "LegalText_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_termsId_fkey" FOREIGN KEY ("termsId","organizationId") REFERENCES "LegalText"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_sellerId_fkey" FOREIGN KEY ("sellerId","organizationId") REFERENCES "Seller"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_seller_check" CHECK (("termsId" is null) = ("sellerId" is null));--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_terms_check" CHECK (("termsId" is null or "delivery" = 'PICKUP') = ("maxDays" is null));--> statement-breakpoint
ALTER TABLE "Seller" ADD CONSTRAINT "Seller_version_check" CHECK ("version" > 0);--> statement-breakpoint
ALTER TABLE "ShippingRate" ADD CONSTRAINT "ShippingRate_maxDays_check" CHECK ("maxDays" between 1 and 90);--> statement-breakpoint
CREATE POLICY "tenant" ON "LegalText" AS PERMISSIVE FOR ALL TO public USING ("LegalText"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
-- An order keeps the terms its customer accepted and the business that sold it, so neither ever changes.
REVOKE UPDATE, DELETE ON "LegalText", "Seller" FROM rechop_app;--> statement-breakpoint
-- Spice World is the demo merchant: without these texts, marked as a demonstration, its checkout would be refused.
INSERT INTO "LegalText" ("id", "organizationId", "kind", "locale", "version", "text")
  SELECT gen_random_uuid(), "organization"."id", demo."kind", demo."locale", 1, demo."text"
  FROM "organization", (VALUES
    ('TERMS'::"LegalTextKind", 'fr', $legal$Texte de démonstration : Spice World est une boutique fictive, qui montre le logiciel Rechop. Aucun produit n’est vendu ni livré.

## 1. Le vendeur

Ces conditions s’appliquent aux ventes conclues dans cette boutique en ligne entre Spice World (boutique de démonstration), entrepreneur individuel (EI), SIREN 000 000 000, RCS (démonstration), 1 rue de l’Exemple, 75000 Paris, France (« le vendeur »), et toute personne qui y achète pour ses besoins personnels (« le client »).

Le vendeur répond par email à contact@spice-world.example et par téléphone au 01 99 00 00 00.

## 2. Les produits et les prix

Les caractéristiques essentielles de chaque produit sont décrites sur sa page. Le prix appliqué est celui affiché au moment de la commande, dans la monnaie de la boutique. TVA non applicable, article 293 B du code général des impôts.

Les frais de livraison s’ajoutent au prix des produits. Ils sont indiqués avant le paiement. Le retrait sur place, quand la boutique le propose, est gratuit.

## 3. La commande et le paiement

Le client vérifie son panier, son adresse ou le lieu de retrait, et le total, accepte ces conditions, puis paie par carte sur la page sécurisée de Stripe. La commande est conclue une fois le paiement accepté.

Le client reçoit alors un email de confirmation, avec ces conditions et le formulaire de rétractation.

## 4. La livraison et le retrait

Les pays livrés et le délai de livraison maximal, compté en jours à partir de la commande, sont indiqués avant le paiement. L’email de confirmation rappelle ce délai.

Quand le client choisit le retrait sur place, le lieu, ses horaires et le nombre d’heures au bout duquel la commande est prête sont indiqués avant le paiement, et le vendeur lui écrit dès qu’il peut venir la chercher.

Si le délai de livraison ou de retrait est dépassé, le client peut demander par écrit au vendeur de lui remettre les produits dans un délai supplémentaire raisonnable. Si le vendeur ne le fait toujours pas, le client peut mettre fin au contrat par écrit. Il est alors remboursé de la totalité des sommes versées, au plus tard dans les quatorze jours (articles L. 216-6 et L. 216-7 du code de la consommation).

Le risque de perte ou de dommage passe au client au moment où lui-même, ou une personne qu’il a désignée, prend physiquement possession des produits.

## 5. Le droit de rétractation

Le client dispose de quatorze jours pour se rétracter, sans donner de motif. Ce délai court à partir du lendemain du jour où il reçoit son dernier produit, ou où une personne qu’il a désignée le reçoit.

Il peut se rétracter en ligne, sur le site où il a commandé : le lien « Annuler ou retourner : renoncer au contrat ici », ou une formule équivalente, y reste affiché pendant tout le délai. Sans se connecter, il donne son nom, le numéro de la commande et son email, et renonce à toute la commande. Connecté à son compte, il peut choisir les produits auxquels il renonce. Il reçoit aussitôt par email un accusé de réception daté.

Il peut aussi envoyer, avant la fin du délai, le formulaire de rétractation qui termine ces conditions, joint aussi à l’email de confirmation, ou toute autre déclaration dénuée d’ambiguïté, à contact@spice-world.example ou à Spice World (boutique de démonstration), 1 rue de l’Exemple, 75000 Paris, France.

Il renvoie les produits à cette adresse au plus tard quatorze jours après avoir communiqué sa décision. Les frais de renvoi sont à sa charge. Il répond de la perte de valeur des produits seulement si elle vient de manipulations autres que celles nécessaires pour en établir la nature, les caractéristiques et le bon fonctionnement.

Le vendeur rembourse toutes les sommes versées, frais de livraison standard compris, au plus tard quatorze jours après avoir été informé de la rétractation. Il peut attendre d’avoir récupéré les produits ou reçu une preuve de leur expédition. Il utilise le même moyen de paiement que le client, sauf accord de celui-ci.

Selon l’article L. 221-28 du code de la consommation, ce droit ne s’applique pas, entre autres, aux produits descellés après la livraison qui ne peuvent être renvoyés pour des raisons d’hygiène ou de protection de la santé, à ceux qui risquent de se détériorer ou de se périmer rapidement, et à ceux nettement personnalisés.

## 6. Les garanties légales

Le vendeur répond de la garantie légale de conformité et de la garantie des vices cachés. Pour les mettre en œuvre, le client le contacte à contact@spice-world.example, au 01 99 00 00 00 ou à 1 rue de l’Exemple, 75000 Paris, France.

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

En cas de problème, le client écrit d’abord au vendeur à contact@spice-world.example. Si sa réclamation écrite ne règle pas le litige, il peut saisir gratuitement, dans l’année qui suit, le médiateur de la consommation dont relève le vendeur : Médiateur de démonstration, https://example.com.

## 8. Les données personnelles

La politique de confidentialité de la boutique explique quelles données sont utilisées, pourquoi, et comment le client exerce ses droits.

## 9. Le droit applicable

Ces conditions sont soumises au droit français. Un client qui habite dans un autre pays garde la protection que lui donnent les règles impératives de ce pays.

## 10. Le formulaire de rétractation

(Veuillez compléter et renvoyer le présent formulaire uniquement si vous souhaitez vous rétracter du contrat.)

À l’attention de Spice World (boutique de démonstration), 1 rue de l’Exemple, 75000 Paris, France, contact@spice-world.example :

Je/nous (*) vous notifie/notifions (*) par la présente ma/notre (*) rétractation du contrat portant sur la vente du bien (*)/pour la prestation de services (*) ci-dessous :

Commandé le (*)/reçu le (*) :

Nom du (des) consommateur(s) :

Adresse du (des) consommateur(s) :

Signature du (des) consommateur(s) (uniquement en cas de notification du présent formulaire sur papier) :

Date :

(*) Rayez la mention inutile.$legal$),
    ('TERMS'::"LegalTextKind", 'en', $legal$Demonstration text: Spice World is a fictional shop that shows the Rechop software. No product is sold or delivered.

## 1. The seller

These terms apply to sales made in this online shop between Spice World (boutique de démonstration), sole trader (EI), SIREN 000 000 000, RCS (démonstration), 1 rue de l’Exemple, 75000 Paris, France (“the seller”), and anyone who buys there for their personal needs (“the customer”).

The seller answers by email at contact@spice-world.example and by phone at 01 99 00 00 00.

## 2. Products and prices

The main characteristics of each product are described on its page. The price that applies is the one shown when the order is placed, in the currency of the shop. VAT not applicable, article 293 B of the French tax code.

Shipping costs are added to the price of the products. They are shown before payment. Pickup, where the shop offers it, is free.

## 3. Order and payment

The customer checks their cart, their address or the pickup location, and the total, accepts these terms, then pays by card on the secure page of Stripe. The contract is concluded once the payment is accepted.

The customer then receives a confirmation email, with these terms and the withdrawal form.

## 4. Delivery and pickup

The countries the shop ships to and the maximum delivery time, counted in days from the order, are shown before payment. The confirmation email repeats this time.

When the customer chooses pickup, the location, its opening hours and the number of hours within which the order is ready are shown before payment, and the seller writes to them as soon as they can come and collect it.

If the delivery or pickup time is exceeded, the customer can ask the seller in writing to hand over the products within a reasonable additional period. If the seller still does not, the customer can end the contract in writing. They are then refunded everything they paid, within fourteen days at the latest (articles L. 216-6 and L. 216-7 of the French Consumer Code).

The risk of loss or damage passes to the customer when they, or a person they named, take physical possession of the products.

## 5. Right of withdrawal

The customer has fourteen days to withdraw, without giving any reason. This period starts the day after they, or a person they named, receive the last product.

They can withdraw online, on the site where they ordered: the link “Cancel or return: withdraw from contract here”, or an equivalent wording, stays displayed there throughout the period. Signed out, they give their name, the order number and their email, and give up the whole order. Signed in to their account, they can choose the products they give up. They receive at once a dated acknowledgement by email.

They can also send, before the end of the period, the withdrawal form at the end of these terms, also attached to the confirmation email, or any other unequivocal statement, to contact@spice-world.example or to Spice World (boutique de démonstration), 1 rue de l’Exemple, 75000 Paris, France.

They send the products back to this address no later than fourteen days after communicating their decision. They bear the cost of returning them. They are liable for a loss of value of the products only if it results from handling other than what is necessary to establish their nature, characteristics and functioning.

The seller refunds everything the customer paid, standard shipping included, no later than fourteen days after being told of the withdrawal. The seller can wait until they have the products back or have received proof that they were sent. They use the same means of payment as the customer, unless the customer agrees otherwise.

Under article L. 221-28 of the French Consumer Code, this right does not apply, among others, to products unsealed after delivery that cannot be returned for reasons of hygiene or health protection, to products liable to deteriorate or expire rapidly, and to clearly personalised products.

## 6. Legal guarantees

The seller is liable for the legal guarantee of conformity and the guarantee against hidden defects. To use them, the customer contacts the seller at contact@spice-world.example, on 01 99 00 00 00 or at 1 rue de l’Exemple, 75000 Paris, France.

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

If there is a problem, the customer first writes to the seller at contact@spice-world.example. If this written complaint does not settle the dispute, they can turn for free, within a year of it, to the consumer mediator of the seller: Médiateur de démonstration, https://example.com.

## 8. Personal data

The privacy policy of the shop explains which data are used, why, and how the customer exercises their rights.

## 9. Applicable law

These terms are governed by French law. A customer who lives in another country keeps the protection of the mandatory rules of that country.

## 10. Model withdrawal form

(complete and return this form only if you wish to withdraw from the contract)

To Spice World (boutique de démonstration), 1 rue de l’Exemple, 75000 Paris, France, contact@spice-world.example:

I/We (*) hereby give notice that I/We (*) withdraw from my/our (*) contract of sale of the following goods (*)/for the provision of the following service (*),

Ordered on (*)/received on (*),

Name of consumer(s),

Address of consumer(s),

Signature of consumer(s) (only if this form is notified on paper),

Date

(*) Delete as appropriate.$legal$),
    ('PRIVACY'::"LegalTextKind", 'fr', $legal$Texte de démonstration : Spice World est une boutique fictive, qui montre le logiciel Rechop. Aucun produit n’est vendu ni livré.

## 1. Qui utilise vos données

Spice World (boutique de démonstration), 1 rue de l’Exemple, 75000 Paris, France, décide de l’usage des données de cette boutique : c’est le responsable du traitement. Pour toute question ou demande, écrivez à contact@spice-world.example.

La boutique fonctionne avec le logiciel Rechop, qui traite ces données pour le compte du vendeur.

## 2. Quelles données, et pourquoi

Votre compte (nom, email, moyens de connexion) et votre panier, pour vous reconnaître et préparer votre commande.

Vos commandes (nom, email, adresse de livraison, produits, montants, version des conditions acceptée), pour les livrer, vous en informer, rembourser et répondre des garanties. Ces usages sont nécessaires au contrat de vente.

Votre déclaration de rétractation (nom, email, numéro de commande, articles), pour y donner suite et en garder la preuve. C’est une obligation légale du vendeur.

Vos commandes, pour tenir la comptabilité. C’est une obligation légale du vendeur.

Votre adresse IP et le journal technique du site, pour assurer sa sécurité. C’est l’intérêt légitime du vendeur.

Le paiement se fait sur la page de Stripe : ni le vendeur ni Rechop ne voient le numéro de votre carte.

## 3. Combien de temps

Une commande payée, avec votre nom, votre email et votre adresse, est gardée pendant les 10 ans de conservation des pièces comptables, comptés à partir de la clôture de l’exercice, même si vous supprimez votre compte.

Votre compte, votre panier et vos informations dans une commande jamais payée sont gardés jusqu’à ce que vous supprimiez votre compte.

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

La boutique n’utilise que des cookies nécessaires : votre connexion, votre langue et votre pays de livraison. Avant votre connexion, votre panier est gardé dans la mémoire de votre navigateur. Elle ne mesure pas votre navigation, donc elle ne demande pas de consentement.

## 6. Vos droits

Vous pouvez demander l’accès à vos données, leur rectification, leur effacement, la limitation de leur usage ou leur transmission dans un format lisible par une machine, et vous opposer à un usage fondé sur l’intérêt légitime. Depuis votre compte, vous pouvez télécharger vos données et supprimer votre compte. Pour le reste, écrivez à contact@spice-world.example : vous recevez une réponse sous un mois.

Vous pouvez aussi déposer une réclamation auprès de la CNIL, sur cnil.fr, ou de l’autorité de votre pays.$legal$),
    ('PRIVACY'::"LegalTextKind", 'en', $legal$Demonstration text: Spice World is a fictional shop that shows the Rechop software. No product is sold or delivered.

## 1. Who uses your data

Spice World (boutique de démonstration), 1 rue de l’Exemple, 75000 Paris, France, decides how the data of this shop are used: they are the data controller. For any question or request, write to contact@spice-world.example.

The shop runs on the Rechop software, which processes these data on behalf of the seller.

## 2. Which data, and why

Your account (name, email, means of signing in) and your cart, to recognise you and prepare your order.

Your orders (name, email, shipping address, products, amounts, version of the terms accepted), to deliver them, keep you informed, refund you and honour the guarantees. These uses are necessary for the contract of sale.

Your withdrawal (name, email, order number, items), to act on it and keep proof of it. This is a legal obligation of the seller.

Your orders, to keep accounts. This is a legal obligation of the seller.

Your IP address and the technical logs of the site, to keep it secure. This is the legitimate interest of the seller.

You pay on the page of Stripe: neither the seller nor Rechop sees your card number.

## 3. For how long

A paid order, with your name, email and address, is kept for the 10 years accounting records must be kept, counted from the end of the financial year, even if you delete your account.

Your account, your cart and your details in an order never paid are kept until you delete your account.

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

The shop only uses necessary cookies: your session, your language and your shipping country. Before you sign in, your cart is kept in the storage of your browser. It does not track your browsing, so it asks for no consent.

## 6. Your rights

You can ask for access to your data, their rectification, their erasure, the restriction of their use or their transmission in a machine-readable format, and object to a use based on legitimate interest. From your account, you can download your data and delete your account. For anything else, write to contact@spice-world.example: you get an answer within a month.

You can also lodge a complaint with the CNIL, at cnil.fr, or with the authority of your country.$legal$)
  ) AS demo ("kind", "locale", "text")
  WHERE "organization"."slug" = 'spice-world';--> statement-breakpoint
-- A merchant also needs its terms and privacy policy, in a language of the store, before it can sell.
DROP FUNCTION platform_merchants(timestamptz, text);--> statement-breakpoint
CREATE FUNCTION platform_merchants(since timestamptz, merchant text) RETURNS TABLE (
  "id" text, "name" text, "createdAt" timestamptz, "ownerName" text, "ownerEmail" text, "stores" int,
  "hasProduct" boolean, "priced" boolean, "ships" boolean, "vatExempt" boolean, "siren" text, "hasTexts" boolean, "hasSite" boolean,
  "paymentStatus" "PaymentAccountStatus", "paymentDueBy" timestamptz, "stripeAccountId" text,
  "firstSaleAt" timestamptz, "lastSaleAt" timestamptz, "sales" json
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT o."id", o."name", o."createdAt", owner."name", owner."email",
      (SELECT count(*)::int FROM "Store" WHERE "organizationId" = o."id"),
      EXISTS (SELECT 1 FROM "Product" WHERE "organizationId" = o."id"),
      coalesce(best."priced", false), coalesce(best."ships", false),
      coalesce(seller."vatExempt", false), seller."siren", coalesce(best."hasTexts", false),
      coalesce(best."hasSite", false),
      account."status", account."dueBy", account."stripeAccountId",
      sold."first", sold."last", coalesce(sold."sales", '[]'::json)
    FROM "organization" o
    LEFT JOIN LATERAL (
      SELECT "user"."name", "user"."email" FROM "member" JOIN "user" ON "user"."id" = "member"."userId"
      WHERE "member"."organizationId" = o."id" AND "member"."role" = 'owner'
      ORDER BY "member"."createdAt", "member"."id" LIMIT 1
    ) owner ON true
    -- The store closest to selling: a price, a delivery (a rate or a pickup location), a site and the legal texts only add up in one same store.
    LEFT JOIN LATERAL (
      SELECT * FROM (SELECT EXISTS (
          SELECT 1 FROM "PriceListListing" listing JOIN "Product" product ON product."id" = listing."productId"
          WHERE listing."priceListId" = store."priceListId" AND product."status" = 'PUBLISHED'
            AND (store."assortment" = 'SELECTED') = EXISTS (
              SELECT 1 FROM "StoreProduct" WHERE "storeId" = store."id" AND "productId" = product."id"
            )
        ) AS "priced",
        EXISTS (SELECT 1 FROM "ShippingRate" WHERE "storeId" = store."id")
          OR EXISTS (
            SELECT 1 FROM "StockPoolLocation" pooled JOIN "Location" location ON location."id" = pooled."locationId"
            WHERE pooled."stockPoolId" = store."stockPoolId" AND location."pickup" IS NOT NULL
          ) AS "ships",
        EXISTS (SELECT 1 FROM "StoreDomain" WHERE "storeId" = store."id")
          OR EXISTS (SELECT 1 FROM "StoreSite" WHERE "storeId" = store."id" AND "verifiedAt" IS NOT NULL) AS "hasSite",
        EXISTS (
          SELECT 1 FROM "StoreLocale" served WHERE served."storeId" = store."id" AND 2 = (
            SELECT count(DISTINCT "kind") FROM "LegalText"
            WHERE "organizationId" = o."id" AND "locale" = served."locale"
          )
        ) AS "hasTexts"
      FROM "Store" store WHERE store."organizationId" = o."id") stores
      ORDER BY "priced"::int + "ships"::int + "hasSite"::int + "hasTexts"::int DESC, "priced" DESC, "ships" DESC LIMIT 1
    ) best ON true
    LEFT JOIN LATERAL (
      SELECT "vatExempt", "siren" FROM "Seller" WHERE "organizationId" = o."id" ORDER BY "version" DESC LIMIT 1
    ) seller ON true
    LEFT JOIN "PaymentAccount" account ON account."organizationId" = o."id" AND account."replacedAt" IS NULL
    LEFT JOIN (
      SELECT "organizationId", min("first") AS "first", max("last") AS "last",
        json_agg(
          json_build_object('currency', "currency", 'amount', "amount", 'orders', "orders", 'fees', "fees")
          ORDER BY "amount" DESC, "currency"
        ) FILTER (WHERE "recent") AS "sales"
      FROM (
        SELECT "organizationId", "currency", min("paidAt") AS "first", max("paidAt") AS "last",
          bool_or("createdAt" >= since) AS "recent",
          count(*) FILTER (WHERE "createdAt" >= since AND "status" = 'PAID') AS "orders",
          sum("totalAmount" - "refundedAmount" - "lostAmount") FILTER (WHERE "createdAt" >= since) AS "amount",
          sum("applicationFeeAmount") FILTER (WHERE "createdAt" >= since) AS "fees"
        FROM "Order"
        WHERE "paidAt" IS NOT NULL AND (merchant IS NULL OR "organizationId" = merchant)
        GROUP BY "organizationId", "currency"
      ) per_currency
      GROUP BY "organizationId"
    ) sold ON sold."organizationId" = o."id"
    WHERE merchant IS NULL OR o."id" = merchant
    ORDER BY o."createdAt" DESC, o."id"
  $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION platform_merchants(timestamptz, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_merchants(timestamptz, text) TO rechop_app;

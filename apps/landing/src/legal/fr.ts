import { HOST } from "./company";
import type { LegalTexts } from "./model";
import { known } from "./model";
import { planRows } from "./plans";
import { subprocessorsFr } from "./subprocessors";

export const fr: LegalTexts = {
  missing: "Manque : ",
  effective: "date d’entrée en vigueur",
  nav: "Informations légales",
  updated: (day) => `En vigueur le ${day}`,
  version: (version) => `Version ${version}`,
  documents: {
    "legal-notice": {
      title: "Mentions légales",
      body: (c) => `## Éditeur

Le site rechop.app et le logiciel Rechop sont édités par ${known(c.legalNameWithEI, "nom de l’entrepreneur, suivi de EI")}, entrepreneur individuel, sous le nom commercial ${c.tradeName}.

- SIREN : ${known(c.siren, "SIREN")}, ${known(c.registry, "registre d’immatriculation")}
- Adresse : ${known(c.address, "adresse")}
- Téléphone : ${known(c.phone, "téléphone")}
- Email : [${c.email}](mailto:${c.email})
- TVA non applicable, article 293 B du CGI.

## Directeur de la publication

${known(c.publisher, "directeur de la publication")}

## Hébergement

Le site et le logiciel sont hébergés par ${HOST.name}, ${HOST.address}, téléphone ${HOST.phone}, [hetzner.com](${HOST.url}).

Les visiteurs y accèdent par le réseau de Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, États-Unis, qui protège le site et garde une copie temporaire de ses pages publiques.

## Les boutiques des marchands

Chaque boutique qui fonctionne avec Rechop est éditée par le marchand qui la tient : ses mentions légales, ses conditions de vente et sa politique de confidentialité sont sur la boutique elle-même. Rechop n’est pas le vendeur de ce qu’elle propose.

## Signaler un contenu

Pour signaler un contenu illicite, sur ce site ou dans une boutique hébergée par Rechop, suivez [la procédure de signalement](/fr/report).

## Données personnelles

Voir la [politique de confidentialité](/fr/privacy).

## Propriété intellectuelle

Le nom et le logo Rechop, ce site et ses textes appartiennent à l’éditeur. Le code source de Rechop est consultable publiquement sous la licence PolyForm Noncommercial 1.0.0, qui n’en autorise aucun usage commercial.`,
    },

    terms: {
      title: "Conditions générales",
      body: (
        c,
      ) => `Ces conditions s’appliquent entre ${known(c.legalNameWithEI, "nom de l’entrepreneur, suivi de EI")}, qui exploite Rechop (« Rechop »), et l’entreprise qui ouvre un compte marchand (« le marchand »). Elles valent conditions générales d’utilisation et de vente.

## 1. Les documents du contrat

Le contrat se compose, du plus fort au moins fort :

- d’un devis signé, pour une prestation sur mesure comme l’installation d’un site ; il ne vaut que pour cette prestation ;
- de ces conditions et de l’[accord de traitement des données](/fr/dpa), qui en fait partie ;
- des prix publiés sur [rechop.app](/fr#pricing) le jour de la commande.

Les conditions d’achat du marchand ne s’appliquent pas.

## 2. Qui peut utiliser Rechop

Rechop est réservé aux professionnels : une entreprise ou une association qui vend dans le cadre de son activité. La personne qui ouvre le compte marchand déclare agir au nom de cette entreprise et avoir le pouvoir de l’engager.

Le marchand n’est pas un consommateur : les règles du Code de la consommation qui protègent les consommateurs ne s’appliquent pas à ce contrat.

## 3. Ce que fait Rechop

Rechop est un logiciel en ligne. Il permet au marchand de gérer son catalogue, ses stocks, ses prix, ses boutiques, ses commandes, ses clients et son équipe, depuis le tableau de bord, une API, un serveur MCP et un assistant.

Rechop n’est ni le vendeur, ni une place de marché, ni un prestataire de paiement. Le marchand vend en son nom, à ses conditions, et encaisse sur son propre compte Stripe, ouvert sous un contrat entre le marchand et Stripe. Rechop n’amène pas de clients au marchand : aucun annuaire ni aucune recherche ne réunit les boutiques de plusieurs marchands.

## 4. Le compte et l’équipe

Chaque personne a son propre compte. Le marchand choisit qui rejoint son équipe et avec quel rôle ; chaque membre doit activer la double authentification.

Le marchand répond de ce que font les membres de son équipe, les clés d’API qu’ils créent, les agents qu’ils connectent et les sites qu’ils relient. Il garde ses accès secrets et prévient Rechop sans attendre s’il pense que l’un d’eux a été compromis.

## 5. Les plans

| Plan | Abonnement | Commission par vente |
| --- | --- | --- |
${planRows("fr")}

Les prix sont hors taxes. Tant que Rechop relève de la franchise en base de TVA, il ne facture pas de TVA. Ce que comprend chaque plan (boutiques, produits, messages à l’assistant) est décrit sur la page des prix et dans le tableau de bord.

Un marchand qui dépasse une limite, par exemple après un changement de plan, garde, modifie et vend tout ce qu’il a : seuls les nouveaux ajouts sont refusés.

## 6. La commission par vente

La commission se calcule sur le montant payé par le client, livraison comprise, au taux du plan du marchand au moment de la commande. Stripe la prélève lors du paiement et la verse à Rechop, dans la devise de la vente.

Rechop garde sa commission quand le marchand rembourse une commande ou perd une contestation de paiement. Il la rend seulement quand il rembourse lui-même un paiement arrivé après l’annulation de la commande, ou différent de son montant.

Les frais de Stripe s’ajoutent. Ils relèvent du contrat entre le marchand et Stripe.

## 7. L’abonnement

L’abonnement Pro ou Max se paie par carte, chaque mois et d’avance, sur la page de paiement de Stripe. Il se renouvelle chaque mois, sans engagement : le marchand l’arrête quand il veut depuis Réglages, et il prend fin au terme du mois déjà payé, sans remboursement de ce mois.

Si un paiement échoue, Stripe essaie à nouveau pendant quelques jours, et le plan reste ouvert. Ensuite, le compte repasse au plan Free.

Rechop peut changer ses prix. Il prévient le marchand par email au moins 30 jours avant ; le nouveau prix s’applique au mois qui commence après cette date, et le marchand qui le refuse arrête son abonnement avant.

## 8. Les factures de Rechop

Stripe envoie la facture de chaque mois d’abonnement par email ; elle est aussi dans l’espace de facturation ouvert depuis Réglages. Rechop envoie chaque mois une facture des commissions du mois précédent.

Les factures sont payables à réception. Une somme payée en retard porte, sans rappel, des pénalités au taux de trois fois l’intérêt légal, et une indemnité forfaitaire de 40 € pour frais de recouvrement.

## 9. Le mandat de facturation

Rechop proposera d’établir, au nom et pour le compte du marchand qui le demande, les factures et les avoirs de ses ventes passées par Rechop. Ce service n’est pas encore ouvert ; quand il le sera :

- ce mandat est donné par écrit et avant la première facture, quand le marchand l’active dans le tableau de bord ; le marchand donne ainsi mandat à Rechop pour les établir et les envoyer à ses clients, à partir des commandes et des réglages qu’il a saisis ;
- chaque facture porte la mention « Facture établie par Rechop au nom et pour le compte de » suivie du nom du marchand ;
- le marchand reste responsable de ses factures, de leurs mentions et de la TVA qu’elles portent ; il les vérifie dans le tableau de bord et signale une erreur dans les 15 jours, et Rechop établit alors l’avoir et la facture qui la corrigent ;
- le marchand signale ce mandat par écrit à son service des impôts, comme la loi le demande quand un tiers facture pour lui de façon régulière ;
- le marchand peut retirer ce mandat à tout moment depuis Réglages ou par email ; il cesse pour les commandes suivantes.

## 10. Ce que doit le marchand

Le marchand vend sous sa propre responsabilité. Il lui revient notamment :

- de donner son identité légale exacte et de la tenir à jour ;
- de publier ses propres conditions de vente et sa politique de confidentialité. Rechop en fournit des modèles, qu’aucun juriste n’a relus : le marchand les adapte et en répond ;
- de vendre des produits licites, conformes et bien décrits (composition, allergènes, étiquetage), à des prix exacts ;
- de choisir son régime de TVA et ses taux, que Rechop applique tels quels, et de déclarer sa TVA ;
- de livrer, de répondre à ses clients, de traiter leurs rétractations, leurs remboursements et leurs garanties, et d’adhérer à un médiateur de la consommation ;
- de répondre de ses sites, de ses noms de domaine et de ses contenus, et d’avoir les droits sur ses photos et ses textes ;
- de respecter les conditions de Stripe.

## 11. Ce qui est interdit

Le marchand n’utilise pas Rechop pour :

- vendre ou montrer un produit ou un contenu illicite, contrefait ou trompeur ;
- envoyer des messages non sollicités ;
- contourner une limite, une protection ou la séparation entre marchands, ou tester la sécurité de Rechop sans son accord écrit ;
- surcharger le service, ou revendre son accès à un tiers sans accord écrit.

## 12. L’usage du plan Free

Le plan Free sert à vendre avec Rechop, ou à l’essayer. Il ne sert pas à faire de Rechop le simple catalogue d’un site qui vend ailleurs.

Si les boutiques d’un marchand Free servent surtout de catalogue ou de base de données à un site ou une application qui encaisse ses ventes en dehors de Rechop, ou si leurs appels à l’API sont sans rapport avec leurs ventes, Rechop peut lui demander par email de choisir un plan payant. Le marchand a 30 jours pour le faire ou pour s’expliquer. Passé ce délai, Rechop peut limiter l’accès public à son catalogue (API et serveur MCP de ses boutiques), sans toucher à son tableau de bord ni aux commandes déjà passées.

## 13. L’assistant et les agents

L’assistant du tableau de bord peut se tromper. Chaque modification qu’il propose attend l’accord d’un membre de l’équipe, sauf quand ce membre a choisi de les accepter d’office ; le marchand vérifie ce qu’il accepte.

Ce que le marchand écrit à l’assistant, les photos et les fichiers qu’il lui joint sont envoyés au fournisseur du modèle d’IA pour produire la réponse (voir les [sous-traitants](/fr/subprocessors)). Le marchand n’y joint pas de données personnelles de ses clients.

Les agents d’IA que le marchand connecte au serveur MCP agissent avec les droits qu’il leur donne. Les agents des clients peuvent commander dans ses boutiques par le serveur MCP de chaque boutique, aux mêmes conditions et aux mêmes prix qu’un client sur son site.

## 14. Les contenus

Le marchand reste propriétaire de ses contenus : produits, photos, textes, données. Il autorise Rechop à les héberger, les copier, les afficher et les transmettre, seulement pour fournir le service, pendant le contrat puis le temps de les effacer.

Le logiciel, la marque et la documentation de Rechop restent la propriété de Rechop. Le marchand peut les utiliser pendant le contrat, pour son activité.

## 15. Disponibilité et assistance

Rechop fait ses meilleurs efforts pour que le service soit disponible à tout moment, sans garantie de disponibilité : une maintenance ou une panne d’un prestataire peut l’interrompre. Les données sont sauvegardées chaque nuit, et chaque copie est gardée 31 jours.

L’assistance se fait par email, à [${c.email}](mailto:${c.email}), les jours ouvrés.

## 16. Données personnelles

Pour les données des clients du marchand, Rechop est son sous-traitant : l’[accord de traitement des données](/fr/dpa) s’applique. Pour les comptes de son équipe et la facturation, Rechop est responsable de traitement : voir la [politique de confidentialité](/fr/privacy).

## 17. Confidentialité

Chacun garde confidentielles les informations de l’autre qu’il apprend par le contrat, pendant le contrat et 3 ans après, sauf si la loi oblige à les communiquer.

## 18. Responsabilité

Rechop s’engage à faire de son mieux pour fournir le service (obligation de moyens). Il ne répond ni des ventes du marchand, de ses produits et de ses obligations légales, ni des services de Stripe, des transporteurs ou de Google, ni des dommages indirects, comme une perte de chiffre d’affaires ou de clientèle.

Pour le reste, la responsabilité de Rechop est limitée aux sommes que le marchand lui a payées, abonnements et commissions, pendant les 12 mois qui précèdent le fait qui l’engage. Cette limite ne joue pas en cas de faute lourde ou intentionnelle.

Le marchand garantit Rechop contre toute réclamation d’un tiers liée à ses produits, ses ventes ou ses contenus.

## 19. Signalements et suspension

Toute personne peut signaler un contenu illicite par la [procédure de signalement](/fr/report). Si un contenu est illicite ou contraire à ces conditions, Rechop peut le rendre inaccessible, ou suspendre la boutique ou le compte en cause, en proportion du problème.

Une personne examine chaque cas : aucune de ces décisions n’est automatique. Rechop dit au marchand ce qu’il a fait, pour combien de temps, pourquoi, sur quel fondement, et comment le contester, sauf si la loi le lui interdit. Le marchand conteste en répondant à cet email : une personne réexamine la décision.

## 20. Durée et fin du contrat

Le contrat commence quand le marchand ouvre son compte, pour une durée indéterminée.

Le marchand peut y mettre fin à tout moment en arrêtant son abonnement et en écrivant à [${c.email}](mailto:${c.email}). Rechop peut y mettre fin en prévenant 3 mois avant, ou sans délai si le marchand manque gravement à ces conditions et n’y remédie pas dans les 15 jours d’une mise en demeure par email.

À la fin du contrat, le marchand peut demander une copie de ses données pendant 30 jours. Rechop les efface ensuite, sauf ce que la loi l’oblige à garder ; les sauvegardes s’effacent d’elles-mêmes 31 jours plus tard.

## 21. Changement de ces conditions

Rechop prévient le marchand par email au moins 30 jours avant d’appliquer une nouvelle version, et la lui fait accepter à sa prochaine connexion. Le marchand qui la refuse peut mettre fin au contrat avant. Un changement imposé par la loi peut s’appliquer plus tôt.

## 22. Droit applicable et litiges

Ce contrat est soumis au droit français. En cas de litige, les parties cherchent d’abord un accord amiable par écrit. À défaut, le litige est porté devant le tribunal compétent de ${known(c.courtCity, "ville du tribunal")}.

La version française de ces conditions fait foi.`,
    },

    dpa: {
      title: "Accord de traitement des données",
      body: () => `Cet accord fait partie des [conditions générales](/fr/terms). Il répond à l’article 28 du règlement général sur la protection des données (RGPD) et l’emporte sur elles pour la protection des données.

## 1. Les rôles

Le marchand est responsable des données de ses clients : il décide pourquoi et comment elles sont utilisées. Rechop les traite pour son compte, comme sous-traitant.

Rechop est lui-même responsable des comptes de l’équipe du marchand, de la facturation de Rechop et de la sécurité de son service : sa [politique de confidentialité](/fr/privacy) s’y applique.

## 2. Ce que Rechop traite

- **Pourquoi :** fournir le service décrit dans les conditions générales.
- **Comment :** héberger et conserver les données ; calculer les paniers, les prix et la TVA ; enregistrer les commandes et les colis ; ouvrir et fermer les comptes clients ; envoyer les emails des commandes, des codes et des rétractations ; vérifier les adresses ; transmettre les paiements à Stripe ; exporter et effacer les données à la demande.
- **De qui :** les clients du marchand, avec ou sans compte, les personnes qui déclarent une rétractation, et les visiteurs de ses boutiques.
- **Quelles données :** nom, email, adresses de livraison, contenu et montants des commandes, déclarations de rétractation, moyens de connexion du compte client (mot de passe haché, identifiant Google, sessions et codes à usage unique), adresses IP et journaux techniques. Rechop ne voit jamais les numéros de carte, gardés par Stripe.
- **Combien de temps :** la durée du contrat, puis le délai d’effacement de l’article 10.

## 3. Les instructions du marchand

Rechop traite ces données seulement sur les instructions du marchand : ces conditions, ses réglages et ce qu’il fait dans le tableau de bord, l’API ou le serveur MCP. Si une instruction lui semble contraire au RGPD, Rechop le lui dit. Si la loi l’oblige à traiter une donnée autrement, il prévient d’abord le marchand, sauf si la loi l’interdit.

## 4. Confidentialité

Seules les personnes qui font fonctionner Rechop accèdent à ces données, quand c’est nécessaire, et elles sont tenues au secret. Aujourd’hui, c’est l’éditeur seul.

## 5. Sécurité

Rechop protège ces données par les mesures décrites à l’annexe, et les fait évoluer avec les risques.

## 6. Les sous-traitants de Rechop

Le marchand autorise Rechop à faire appel aux [sous-traitants listés sur cette page](/fr/subprocessors). Rechop leur impose les mêmes obligations de protection et reste responsable envers le marchand de ce qu’ils font.

Avant d’ajouter ou de remplacer un sous-traitant, Rechop prévient les propriétaires du compte par email au moins 30 jours avant. Le marchand peut s’y opposer par écrit pendant ce délai ; faute de solution, il peut mettre fin au contrat sans frais avant le changement.

## 7. Hors de l’Union européenne

Le serveur et la base de données sont dans l’Union européenne. Certains sous-traitants sont établis hors de l’Union, surtout aux États-Unis. La liste indique sur quoi repose chaque transfert : le cadre de protection des données entre l’UE et les États-Unis, ou les clauses contractuelles types de la Commission européenne. Deux n’ont ni l’un ni les autres : l’assistant (OpenCode), qui ne conserve rien de ce qu’on lui envoie après sa réponse, et le stockage des photos (UploadThing), qui ne reçoit que les photos des produits, des catégories et des galeries. Le marchand n’y met aucune photo où une personne est reconnaissable sans son accord, ni aucune donnée de ses clients dans l’assistant.

## 8. Les droits des clients

Le marchand dispose d’outils pour répondre à ses clients : le client télécharge ses données et supprime son compte lui-même, et un propriétaire efface un client depuis le tableau de bord. Si un client écrit à Rechop, Rechop transmet sa demande au marchand sans y répondre lui-même. Pour le reste, Rechop aide le marchand dans la mesure du possible.

## 9. Violation de données

Rechop prévient le marchand sans délai, et au plus tard 48 heures après en avoir eu connaissance, de toute violation qui touche ses données, avec ce qu’il en sait : sa nature, les données et les personnes touchées, ses conséquences probables et les mesures prises. Il l’aide à prévenir la CNIL et les personnes concernées. Il l’aide aussi, si besoin, pour une analyse d’impact ou une consultation de la CNIL.

## 10. À la fin du contrat

Le marchand peut demander une copie de ses données pendant 30 jours après la fin du contrat. Rechop les efface ensuite, et les sauvegardes s’effacent d’elles-mêmes dans les 31 jours. Il ne garde que ce que la loi l’oblige à garder, et le marchand doit, lui, garder ses pièces comptables : il demande sa copie avant.

## 11. Contrôles

Rechop donne au marchand, à sa demande, les informations qui montrent qu’il respecte cet accord. Le marchand peut faire réaliser un audit, une fois par an, en prévenant 30 jours avant, à ses frais, par un auditeur tenu au secret, sans accès aux données des autres marchands.

## Annexe : mesures de sécurité

- Le serveur n’ouvre aucun port sur internet : tout le trafic passe par un tunnel chiffré de Cloudflare, en HTTPS.
- Dans la base de données, chaque ligne appartient à un marchand, et la base refuse à l’application de lire les lignes d’un autre marchand.
- Les mots de passe sont hachés, les sessions des clients ne sont gardées que sous forme d’empreinte, et les codes envoyés par email expirent après 10 minutes et 5 essais.
- La double authentification est obligatoire pour chaque membre d’une équipe et pour l’équipe de Rechop.
- Les essais de connexion, les codes et les commandes sont limités par adresse réseau.
- La base est sauvegardée chaque nuit, chiffrée avant d’être stockée dans l’Union européenne ; chaque copie est gardée 31 jours, et sa restauration a été testée.
- Les journaux techniques masquent les emails, les téléphones, les adresses IP et les adresses de livraison, ne gardent rien de ce que contiennent les requêtes des comptes clients et des rétractations, et sont effacés après 30 jours.`,
    },

    privacy: {
      title: "Politique de confidentialité",
      body: (c) => `## 1. Qui est responsable

${known(c.legalNameWithEI, "nom de l’entrepreneur, suivi de EI")}, qui exploite Rechop, ${known(c.address, "adresse")}. Pour toute question ou demande : [${c.email}](mailto:${c.email}).

Cette politique couvre le site rechop.app, les comptes du tableau de bord de Rechop et la facturation des plans.

Elle ne couvre pas les clients des boutiques : pour eux, chaque marchand est responsable, et Rechop traite leurs données pour son compte. Leur politique de confidentialité est celle de la boutique.

## 2. Quelles données, et pourquoi

**Votre compte**, pour vous connecter et travailler avec votre équipe : nom, email, mot de passe haché ou identifiant de votre compte Google (qui nous donne aussi votre nom, votre email et votre photo), clés d’accès et double authentification, appareils de confiance, sessions avec l’adresse IP et le navigateur, équipe et rôle, invitations, clés d’API, agents et sites que vous connectez. C’est nécessaire au contrat.

**L’assistant**, pour répondre à vos questions : vos messages, et les photos et fichiers que vous joignez, sont envoyés au fournisseur du modèle d’IA avec chaque message. La conversation n’est gardée que dans votre navigateur, et effacée quand vous vous déconnectez ; notre serveur ne garde que le nombre de messages du jour, et une empreinte de chaque question comptée. Une recherche sur le web envoie votre question au même fournisseur. C’est nécessaire au contrat.

**La facturation**, pour encaisser les plans et les commissions : le nom de l’entreprise, l’email du propriétaire et les factures. Votre carte est gardée par Stripe, jamais par nous. C’est nécessaire au contrat, et la loi nous oblige à garder les factures.

**La sécurité**, pour protéger le service et ses utilisateurs : adresses IP et journaux techniques, essais de connexion comptés par adresse réseau, et les actions de l’équipe de Rechop sur un compte, avec leur raison. C’est notre intérêt légitime.

**Vos messages**, quand vous écrivez à ${c.email}, pour vous répondre.

Sans votre nom et votre email, nous ne pouvons pas ouvrir votre compte. Aucune décision ne vous concerne de façon automatisée.

## 3. Combien de temps

- Votre compte, jusqu’à ce que vous le supprimiez, depuis Compte dans le tableau de bord. Pour pouvoir effacer à nouveau un compte après la restauration d’une sauvegarde, son identifiant, sans votre nom ni votre email, est gardé 30 jours dans les journaux.
- Une session se ferme après 7 jours sans visite.
- Les journaux techniques, 30 jours ; les sauvegardes, 31 jours.
- Les factures, 10 ans à partir de la clôture de l’exercice.
- Vos emails, 3 ans après notre dernier échange.

## 4. Qui les reçoit

L’équipe de Rechop, et les [sous-traitants](/fr/subprocessors) qui font fonctionner le service, chacun pour ce qui le concerne. Vos données ne sont ni vendues, ni utilisées pour de la publicité.

Certains sont établis hors de l’Union européenne, surtout aux États-Unis. La liste indique sur quoi repose chaque transfert : le cadre de protection des données entre l’Union européenne et les États-Unis, ou les clauses contractuelles types de la Commission européenne. Deux n’ont ni l’un ni les autres : l’assistant, qui ne conserve rien de ce que vous lui envoyez après sa réponse, et le stockage des photos, qui ne reçoit que les photos que vous ajoutez au catalogue.

## 5. Les cookies

rechop.app ne garde que votre choix de langue, dans un cookie, et ne mesure pas votre visite. Le tableau de bord n’utilise que des cookies nécessaires : votre session, la sécurité de la connexion (double authentification, connexion avec Google), votre langue, et l’état ouvert ou fermé de ses panneaux. Ils ne demandent pas de consentement.

## 6. Vos droits

Vous pouvez demander l’accès à vos données, leur rectification, leur effacement, la limitation de leur usage ou leur transmission dans un format lisible par une machine, et vous opposer à un usage fondé sur notre intérêt légitime. Depuis Compte, dans le tableau de bord, vous téléchargez vos données et supprimez votre compte. Pour le reste, écrivez à [${c.email}](mailto:${c.email}) : vous recevez une réponse sous un mois.

Vous pouvez aussi déposer une réclamation auprès de la CNIL, sur [cnil.fr](https://www.cnil.fr), ou de l’autorité de votre pays.`,
    },

    subprocessors: {
      title: "Sous-traitants",
      body: () => `Les prestataires qui font fonctionner Rechop, ce qu’ils reçoivent et où. Rechop prévient les propriétaires des comptes marchands par email au moins 30 jours avant d’en ajouter ou d’en remplacer un.

${subprocessorsFr}`,
    },

    report: {
      title: "Signaler un contenu",
      body: (
        c,
      ) => `Rechop héberge les boutiques de ses marchands. Cette page est notre point de contact au sens du règlement européen sur les services numériques (DSA), pour les autorités comme pour chacun.

## Signaler un contenu illicite

Écrivez à [${c.email}](mailto:${c.email}?subject=${encodeURIComponent("Signalement d’un contenu")}) en donnant :

- l’adresse exacte du contenu (son lien) ;
- pourquoi vous le pensez illicite ;
- votre nom et votre email, sauf si le contenu concerne l’exploitation sexuelle d’enfants ;
- une phrase qui confirme que vous pensez de bonne foi que ces informations sont exactes et complètes.

Nous accusons réception de votre signalement, l’examinons sans tarder, sans décision automatique, et vous disons ce que nous avons décidé et comment le contester.

## Ce que nous faisons

Si le contenu est illicite ou contraire à nos [conditions générales](/fr/terms), nous le rendons inaccessible, ou suspendons la boutique ou le compte en cause. Nous disons au marchand ce que nous avons fait, pourquoi et comment le contester ; il conteste en répondant à cet email, et une personne réexamine la décision.

Si un contenu laisse penser qu’une infraction menace la vie ou la sécurité de quelqu’un, nous prévenons aussitôt les autorités.

## Les autorités

Les autorités nous écrivent à la même adresse, [${c.email}](mailto:${c.email}), en français ou en anglais.

## Un produit acheté

Pour une commande, un remboursement ou une rétractation, adressez-vous au marchand : ses coordonnées sont dans les mentions légales de sa boutique. Rechop n’est pas le vendeur.

## Une faille de sécurité

Écrivez-nous à la même adresse. Merci de ne pas accéder aux données d’autrui pour la prouver.`,
    },
  },
};

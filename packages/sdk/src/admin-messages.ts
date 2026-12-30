import type { Contract } from "./admin.gen";
import type { Unreached } from "./answer";
import type { Language } from "./phrase";
import { phraseOf } from "./phrase";
import type { SignInCode } from "./sign-in";

type CodeOf<Refused> = Refused extends { code: infer Named extends string }
  ? string extends Named
    ? never
    : Named
  : never;

export type ServerCode = CodeOf<Contract[keyof Contract]["refused"]>;
type SubError = Extract<
  Contract[keyof Contract]["refused"],
  { code: "VARIANTS_VALIDATION_FAILED" }
>["details"]["subErrors"][number]["code"];
export type PatchCode =
  | SubError
  | "BUNDLE_SLOT_NOT_FOUND"
  | "CATEGORY_ATTRIBUTE_NOT_FOUND"
  | "CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND"
  | "EXCEPTION_NOT_FOUND"
  | "EXCEPTION_PAST"
  | "GALLERY_FULL"
  | "INVALID_PHOTO_POSITIONS"
  | "PHOTO_NOT_FOUND"
  | "PRICE_NOT_FOUND"
  | "PRODUCT_IMAGE_NOT_FOUND"
  | "PRODUCT_STOCK_NOT_FOUND"
  | "PRODUCT_VARIANT_NOT_FOUND"
  | "TRANSLATION_NOT_FOUND"
  | "VARIANT_IMAGE_NOT_FOUND"
  | "VARIANT_IMAGE_UNKNOWN";
export type Code =
  | ServerCode
  | PatchCode
  | SignInCode
  | Unreached["code"]
  | "SITE_SIGN_IN_UNAVAILABLE";
export type Messages = { readonly [Name in Code]: string };

const fr: Messages = {
  ACTIVE_ORGANIZATION_REQUIRED:
    "Reconnectez-vous avec Rechop pour choisir votre organisation.",
  ASSORTMENT_WITHOUT_STORE:
    "Choisissez une boutique pour filtrer ce qu’elle vend.",
  ATTRIBUTE_NAME_ALREADY_EXISTS:
    "Un autre attribut de cette catégorie a déjà ce nom.",
  ATTRIBUTE_VALUED_TWICE: "Une variante prend deux valeurs du même attribut.",
  ATTRIBUTE_VALUE_ALREADY_EXISTS: "Cette valeur existe déjà pour cet attribut.",
  ATTRIBUTE_VALUE_IN_USE:
    "Des variantes utilisent cette valeur : modifiez-les avant de la supprimer.",
  ATTRIBUTE_VALUE_LAST_VALUE:
    "Un attribut garde au moins une valeur : supprimez plutôt l’attribut.",
  ATTRIBUTE_VALUE_NOT_IN_CATEGORY:
    "Une variante prend une valeur qui n’est pas dans cette catégorie.",
  BULK_PRODUCTS_REJECTED:
    "Rien n’a été enregistré : certains produits de la liste sont à corriger.",
  BUNDLE_COLLECTION_NOT_FOUND:
    "Un article de ce coffret n’existe plus. Rechargez la page.",
  BUNDLE_COMPONENT_ARCHIVED:
    "Ce coffret contient des produits archivés : désarchivez-les d’abord, ou retirez-les.",
  BUNDLE_COMPONENT_NOT_FOUND:
    "Un article de ce coffret n’existe plus. Rechargez la page.",
  BUNDLE_COMPONENT_UNPUBLISHED:
    "Un coffret publié ne contient que des produits publiés : publiez d’abord ses articles, ou gardez le coffret en brouillon.",
  BUNDLE_IN_BUNDLE: "Un coffret ne peut pas en contenir un autre.",
  BUNDLE_OPTION_DUPLICATE:
    "Un choix propose deux fois le même article : gardez-le une fois.",
  BUNDLE_SLOT_NOT_FOUND:
    "Un article de ce coffret n’existe plus. Rechargez la page.",
  BUNDLE_STOCK_TOO_LARGE: "Une variante de coffret prend trop d’un même stock.",
  BUNDLE_VARIANT_NAME_ALREADY_EXISTS:
    "Une autre variante de ce coffret a ce nom : donnez à chaque variante un nom différent.",
  CATALOG_BUSY: "Le catalogue changeait pendant l’enregistrement. Réessayez.",
  CATEGORY_ATTRIBUTE_NOT_FOUND:
    "Un attribut ou une valeur de cette catégorie n’existe plus. Rechargez la page.",
  CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND:
    "Un attribut ou une valeur de cette catégorie n’existe plus. Rechargez la page.",
  CATEGORY_IN_USE:
    "Des produits utilisent cette catégorie : changez-les de catégorie avant de la supprimer.",
  CATEGORY_NAME_ALREADY_EXISTS: "Une autre catégorie a déjà ce nom.",
  CATEGORY_NOT_FOUND: "Cette catégorie n’existe plus.",
  COLLECTION_FULL: "Une collection contient 100 produits au maximum.",
  COLLECTION_NOT_FOUND: "Cette collection n’existe plus.",
  DATABASE_FAILURE: "Un problème est survenu. Réessayez dans un instant.",
  DATABASE_WRITE_UNAVAILABLE:
    "Le service est occupé. Réessayez dans un instant.",
  DUPLICATE_VARIANT_COMBINATION:
    "Deux variantes ont les mêmes valeurs d’attribut.",
  EXCEPTIONS_OVERLAP:
    "Deux dates spéciales de ce lieu couvrent le même jour : modifiez ou supprimez l’une des deux.",
  EXCEPTION_DATES: "Le dernier jour est avant le premier.",
  EXCEPTION_LIMIT:
    "Ce lieu a trop de dates spéciales : supprimez-en une d’abord.",
  EXCEPTION_NOT_FOUND:
    "Une date spéciale a changé entre-temps. Rechargez la page.",
  EXCEPTION_PAST: "Ces dates sont déjà passées : vérifiez l’année.",
  GALLERY_FULL: "La galerie est pleine : retirez d’abord des photos.",
  HOURS_MISSING:
    "Une date spéciale remplace les horaires de la semaine, et ce lieu n’en a pas : ajoutez-les aussi.",
  IMAGE_URL_LIMIT_REACHED:
    "Trop d’images ont été demandées par adresse web. Réessayez plus tard, ou envoyez les fichiers.",
  IMAGE_URL_UNREACHABLE:
    "Une image n’a pas pu être lue à son adresse web. Envoyez plutôt le fichier.",
  INSUFFICIENT_SCOPE:
    "Ce site n’a pas accès à cette partie de Rechop. Demandez à un propriétaire dans Paramètres › Équipe.",
  INSUFFICIENT_STOCK: "Le stock passerait sous ce que réservent les commandes.",
  INVALID_BUNDLE:
    "Ce coffret ne peut pas être enregistré ainsi : vérifiez ses choix, ses quantités et ses suppléments.",
  INVALID_IMAGE:
    "Une image est illisible : utilisez un JPEG, PNG ou WebP de 50 mégapixels maximum.",
  INVALID_IMAGE_POSITIONS:
    "L’ordre des images a changé entre-temps. Rechargez la page.",
  INVALID_PHOTO_POSITIONS:
    "Une photo de la galerie a changé entre-temps. Rechargez la page.",
  INVALID_STOCK:
    "Les stocks ne correspondent plus aux variantes : liez, supprimez ou rendez partagé chaque stock qu’aucune variante n’utilise, et déliez-en un avant de le supprimer.",
  INVALID_TEXT:
    "Un texte contient un caractère qui ne peut pas être enregistré.",
  INVENTORY_NOT_FOUND: "Ce stock n’existe plus.",
  LAST_STORE_LOCATION:
    "Une boutique ne vend que depuis ce lieu : choisissez-lui d’abord un autre lieu.",
  LOCALE_NOT_AVAILABLE: "Cette langue n’est pas disponible.",
  LOCATION_NAME_TAKEN: "Un autre lieu a déjà ce nom.",
  LOCATION_NOT_FOUND: "Ce lieu n’existe plus. Rechargez la page.",
  MEMBER_REQUIRED:
    "Vous ne faites plus partie de l’équipe de cette organisation.",
  NETWORK_ERROR: "Rechop est injoignable. Réessayez dans un instant.",
  OPTION_NOT_FOUND: "Ce choix du coffret n’existe plus. Rechargez la page.",
  PACK_NOT_ASSEMBLABLE:
    "Seul un coffret fixe, dont les articles ont un stock compté, peut être assemblé à l’avance.",
  PACK_READY_LEFT:
    "Des coffrets déjà assemblés de cette variante sont en stock : vendez-les ou défaites-les avant de changer son contenu ou de la supprimer.",
  PACK_VARIANT_NOT_FOUND:
    "Cette variante de coffret n’existe plus. Rechargez la page.",
  PATCH_REJECTED:
    "Rien n’a été enregistré : certains éléments ont changé ou n’existent plus. Rechargez la page, puis réessayez.",
  PHOTO_NOT_FOUND:
    "Une photo de la galerie a changé entre-temps. Rechargez la page.",
  PICKUP_NEEDS_PLACE:
    "Vos clients ne retirent leurs commandes que dans un lieu qui a une adresse et des horaires.",
  PRICE_ALREADY_EXISTS: "Un prix a changé entre-temps. Rechargez la page.",
  PRICE_NOT_FOUND: "Un prix a changé entre-temps. Rechargez la page.",
  PRICE_SORT_WITHOUT_STORE: "Choisissez une boutique pour trier par prix.",
  PRODUCT_CATEGORY_NOT_FOUND:
    "La catégorie choisie n’existe plus. Rechargez la page.",
  PRODUCT_COLLECTION_NOT_FOUND:
    "Une collection choisie n’existe plus. Rechargez la page.",
  PRODUCT_IMAGE_IN_USE:
    "Une variante affiche encore cette image : retirez-la d’abord de la variante.",
  PRODUCT_IMAGE_NOT_FOUND:
    "Une image de ce produit n’existe plus. Rechargez la page.",
  PRODUCT_IN_BUNDLE:
    "Des coffrets contiennent ce produit : retirez-le d’abord, ou archivez ou dépubliez ces coffrets.",
  PRODUCT_LIMIT:
    "L’offre gratuite comprend un nombre limité de produits ; les coffrets, les brouillons et les produits archivés comptent aussi. Supprimez-en un, ou demandez à un propriétaire de choisir Pro ou Max dans Paramètres › Organisation. Ce qui est déjà là reste en vente.",
  PRODUCT_NAME_ALREADY_EXISTS:
    "Un autre produit a déjà ce nom, ou un nom qui donne la même adresse web : les espaces, apostrophes, points et tirets y comptent tous pour un tiret.",
  PRODUCT_NOT_FOUND: "Ce produit n’existe plus.",
  PRODUCT_RESERVED:
    "Des commandes en attente réservent ce produit : il pourra être supprimé une fois qu’elles seront payées ou annulées.",
  PRODUCT_STOCK_NOT_FOUND:
    "Un stock de ce produit n’existe plus. Rechargez la page.",
  PRODUCT_STOCK_SHARED:
    "Un autre produit puise dans un stock de celui-ci : passez ce stock en stock partagé avant de supprimer le produit.",
  PRODUCT_VARIANT_NOT_FOUND:
    "Une variante de ce produit n’existe plus. Rechargez la page.",
  PUBLISH_IMAGE_REQUIRED:
    "Pour le publier, ajoutez d’abord une image, ou gardez-le en brouillon.",
  PUBLISH_PRICE_REQUIRED:
    "Pour le publier, donnez à une variante un prix supérieur à 0 dans une boutique ou, si ce n’est pas un coffret, mettez-la d’abord dans un coffret.",
  PUBLISH_VARIANTS_INDISTINCT:
    "Pour le publier, distinguez ses variantes par une valeur d’attribut, ou n’en gardez qu’une.",
  READY_STOCK_LINKED:
    "Ce stock contient des coffrets déjà assemblés : seul son coffret y puise.",
  SHARED_PRICE_CONFLICT:
    "Ces boutiques partagent leurs prix : une variante y a un seul prix.",
  SHIPPING_CURRENCY_MISMATCH:
    "Les tarifs de livraison ont changé entre-temps. Rechargez la page, puis réessayez.",
  SHIPPING_RATE_EXISTS:
    "Les tarifs de livraison ont changé entre-temps. Rechargez la page, puis réessayez.",
  SIGN_IN_CANCELLED: "La connexion avec Rechop a été annulée.",
  SIGN_IN_ENDED: "Votre connexion a pris fin. Reconnectez-vous avec Rechop.",
  SIGN_IN_EXPIRED: "Cette connexion a expiré. Recommencez.",
  SIGN_IN_REQUIRED: "Votre connexion a pris fin. Reconnectez-vous avec Rechop.",
  SITE_NOT_ACCEPTED:
    "Rechop ne reconnaît pas ce site. Un propriétaire doit vérifier sa connexion dans Paramètres › Équipe.",
  SITE_SIGN_IN_UNAVAILABLE:
    "Rechop n’a pas pu vérifier votre connexion. Réessayez dans un instant.",
  STOCK_IN_BUNDLE:
    "Un coffret contient ce stock : retirez-le du coffret avant de le supprimer.",
  STOCK_IN_USE:
    "Des variantes puisent dans ce stock : déliez-les avant de le supprimer.",
  STOCK_LIMIT_EXCEEDED: "Cette quantité dépasse ce qu’un stock peut contenir.",
  STOCK_NAME_ALREADY_EXISTS: "Un autre stock a déjà ce nom.",
  STOCK_NOT_FOUND: "Un stock de ce produit n’existe plus. Rechargez la page.",
  STOCK_RESERVED:
    "Des commandes non expédiées réservent ce stock : il pourra être supprimé une fois qu’elles seront expédiées ou annulées.",
  STORE_CURRENCY_MISMATCH:
    "Une boutique vend dans la devise de ses prix : choisissez des prix dans la même devise.",
  STORE_LOCALE_IS_DEFAULT:
    "La langue par défaut d’une boutique ne peut pas être retirée : choisissez-en d’abord une autre.",
  STORE_NOT_FOUND: "Cette boutique n’existe plus. Rechargez la page.",
  STORE_PRICES_SELL_PUBLISHED:
    "Des produits publiés n’ont de prix que dans cette boutique : donnez-leur un prix dans une autre, ou dépubliez-les d’abord.",
  STORE_SITE_LIMIT:
    "Cette boutique a atteint son nombre maximum de sites : retirez-en un d’abord.",
  TAX_RATE_REQUIRED: "Choisissez le taux de TVA de ce produit.",
  TOO_MANY_REQUESTS:
    "Trop de demandes en peu de temps. Réessayez dans quelques secondes.",
  TRANSLATION_ALREADY_EXISTS:
    "Les traductions ont changé entre-temps. Rechargez la page.",
  TRANSLATION_LOCALE_NOT_FOUND:
    "Cette langue n’existe plus. Rechargez la page.",
  TRANSLATION_MISSING:
    "Les traductions ont changé entre-temps. Rechargez la page.",
  TRANSLATION_NOT_FOUND:
    "Les traductions ont changé entre-temps. Rechargez la page.",
  TRANSLATION_REQUIRED:
    "Les traductions ont changé entre-temps. Rechargez la page.",
  TWO_FACTOR_SETUP_REQUIRED:
    "Activez la double authentification dans votre compte Rechop, puis revenez.",
  UNEXPECTED_ANSWER: "Un problème est survenu. Réessayez dans un instant.",
  UPLOAD_FAILED:
    "Les images n’ont pas pu être enregistrées. Réessayez dans un instant.",
  VARIANTS_VALIDATION_FAILED:
    "Les variantes ne vont pas ensemble : vérifiez leurs valeurs d’attribut.",
  VARIANT_ATTRIBUTES_MISMATCH:
    "Toutes les variantes varient par les mêmes attributs.",
  VARIANT_ATTRIBUTE_VALUE_NOT_FOUND:
    "Une valeur d’attribut choisie n’existe plus. Rechargez la page.",
  VARIANT_COUNT_OUT_OF_RANGE:
    "Un produit a au moins une variante, et pas plus que ses valeurs d’attribut ne le permettent.",
  VARIANT_IMAGE_EXISTS:
    "Les images affichées par une variante ont changé entre-temps. Rechargez la page.",
  VARIANT_IMAGE_NOT_FOUND:
    "Les images affichées par une variante ont changé entre-temps. Rechargez la page.",
  VARIANT_IMAGE_UNKNOWN:
    "Une image de ce produit n’existe plus. Rechargez la page.",
  VARIANT_IN_BUNDLE:
    "Un coffret contient cette variante : retirez-la du coffret avant de la supprimer.",
  VARIANT_KIND_MISMATCH:
    "Ces variantes ne correspondent pas au type du produit, simple ou coffret.",
  VARIANT_RESERVED:
    "Des commandes en attente réservent cette variante : elle pourra changer ou être supprimée une fois qu’elles seront payées ou annulées.",
  VARIANT_SKU_ALREADY_EXISTS: "Une autre variante a déjà cette référence.",
  VERSION_CONFLICT:
    "Quelqu’un a modifié cet élément entre-temps. Rechargez la page, puis réessayez.",
  validation: "Une saisie n’est pas valide. Vérifiez le formulaire.",
};

const en: Messages = {
  ACTIVE_ORGANIZATION_REQUIRED:
    "Sign in with Rechop again to choose your organization.",
  ASSORTMENT_WITHOUT_STORE: "Choose a store to filter what it sells.",
  ATTRIBUTE_NAME_ALREADY_EXISTS:
    "Another attribute of this category already has this name.",
  ATTRIBUTE_VALUED_TWICE: "A variant takes two values of the same attribute.",
  ATTRIBUTE_VALUE_ALREADY_EXISTS:
    "This value already exists for this attribute.",
  ATTRIBUTE_VALUE_IN_USE:
    "Variants use this value: change them before deleting it.",
  ATTRIBUTE_VALUE_LAST_VALUE:
    "An attribute keeps at least one value: delete the attribute instead.",
  ATTRIBUTE_VALUE_NOT_IN_CATEGORY:
    "A variant takes a value that is not in this category.",
  BULK_PRODUCTS_REJECTED:
    "Nothing was saved: some products of the list need fixing.",
  BUNDLE_COLLECTION_NOT_FOUND:
    "An item of this pack no longer exists. Reload the page.",
  BUNDLE_COMPONENT_ARCHIVED:
    "This pack holds archived products: unarchive them first, or take them out.",
  BUNDLE_COMPONENT_NOT_FOUND:
    "An item of this pack no longer exists. Reload the page.",
  BUNDLE_COMPONENT_UNPUBLISHED:
    "A published pack holds only published products: publish its items first, or keep the pack as a draft.",
  BUNDLE_IN_BUNDLE: "A pack cannot hold another pack.",
  BUNDLE_OPTION_DUPLICATE: "A slot offers the same item twice: keep it once.",
  BUNDLE_SLOT_NOT_FOUND:
    "An item of this pack no longer exists. Reload the page.",
  BUNDLE_STOCK_TOO_LARGE: "A pack variant takes too much of one stock.",
  BUNDLE_VARIANT_NAME_ALREADY_EXISTS:
    "Another variant of this pack has this name: give each variant its own name.",
  CATALOG_BUSY: "The catalog kept changing while this was saved. Try again.",
  CATEGORY_ATTRIBUTE_NOT_FOUND:
    "An attribute or a value of this category no longer exists. Reload the page.",
  CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND:
    "An attribute or a value of this category no longer exists. Reload the page.",
  CATEGORY_IN_USE:
    "Products use this category: move them to another one before deleting it.",
  CATEGORY_NAME_ALREADY_EXISTS: "Another category already has this name.",
  CATEGORY_NOT_FOUND: "This category no longer exists.",
  COLLECTION_FULL: "A collection holds at most 100 products.",
  COLLECTION_NOT_FOUND: "This collection no longer exists.",
  DATABASE_FAILURE: "Something went wrong. Try again in a moment.",
  DATABASE_WRITE_UNAVAILABLE: "The service is busy. Try again in a moment.",
  DUPLICATE_VARIANT_COMBINATION: "Two variants have the same attribute values.",
  EXCEPTIONS_OVERLAP:
    "Two special dates of this location share a day: change or delete one of them.",
  EXCEPTION_DATES: "The last day comes before the first one.",
  EXCEPTION_LIMIT:
    "This location has too many special dates: delete one first.",
  EXCEPTION_NOT_FOUND:
    "A special date changed in the meantime. Reload the page.",
  EXCEPTION_PAST: "These dates are already over: check the year.",
  GALLERY_FULL: "The gallery is full: remove some photos first.",
  HOURS_MISSING:
    "A special date replaces the weekly hours, and this location has none: add them too.",
  IMAGE_URL_LIMIT_REACHED:
    "Too many images were fetched from the web. Try again later, or send the files.",
  IMAGE_URL_UNREACHABLE:
    "An image could not be read at its web address. Send the file instead.",
  INSUFFICIENT_SCOPE:
    "This site has no access to this part of Rechop. Ask an owner on Settings › Team.",
  INSUFFICIENT_STOCK: "The stock would fall below what orders reserve.",
  INVALID_BUNDLE:
    "This pack cannot be saved this way: check its slots, quantities and surcharges.",
  INVALID_IMAGE:
    "An image cannot be read: use a JPEG, PNG or WebP of up to 50 megapixels.",
  INVALID_IMAGE_POSITIONS:
    "The order of the images changed in the meantime. Reload the page.",
  INVALID_PHOTO_POSITIONS:
    "A photo of the gallery changed in the meantime. Reload the page.",
  INVALID_STOCK:
    "The stocks no longer match the variants: link, delete or release each stock no variant uses, and unlink one before deleting it.",
  INVALID_TEXT: "A text holds a character that cannot be saved.",
  INVENTORY_NOT_FOUND: "This stock no longer exists.",
  LAST_STORE_LOCATION:
    "A store sells from this location alone: pick another location for it first.",
  LOCALE_NOT_AVAILABLE: "This language is not available.",
  LOCATION_NAME_TAKEN: "Another location already has this name.",
  LOCATION_NOT_FOUND: "This location no longer exists. Reload the page.",
  MEMBER_REQUIRED: "You are no longer in the team of this organization.",
  NETWORK_ERROR: "Rechop cannot be reached. Try again in a moment.",
  OPTION_NOT_FOUND:
    "This option of the pack no longer exists. Reload the page.",
  PACK_NOT_ASSEMBLABLE:
    "Only a fixed pack whose items have a counted stock can be assembled ahead.",
  PACK_READY_LEFT:
    "Ready-made packs of this variant are in stock: sell them or take them apart before changing what it holds or deleting it.",
  PACK_VARIANT_NOT_FOUND:
    "This pack variant no longer exists. Reload the page.",
  PATCH_REJECTED:
    "Nothing was saved: some items changed or no longer exist. Reload the page and try again.",
  PHOTO_NOT_FOUND:
    "A photo of the gallery changed in the meantime. Reload the page.",
  PICKUP_NEEDS_PLACE:
    "Customers collect orders only at a location with an address and opening hours.",
  PRICE_ALREADY_EXISTS: "A price changed in the meantime. Reload the page.",
  PRICE_NOT_FOUND: "A price changed in the meantime. Reload the page.",
  PRICE_SORT_WITHOUT_STORE: "Choose a store to sort by price.",
  PRODUCT_CATEGORY_NOT_FOUND:
    "The category picked no longer exists. Reload the page.",
  PRODUCT_COLLECTION_NOT_FOUND:
    "A collection picked no longer exists. Reload the page.",
  PRODUCT_IMAGE_IN_USE:
    "A variant still shows this image: take it off the variant first.",
  PRODUCT_IMAGE_NOT_FOUND:
    "An image of this product no longer exists. Reload the page.",
  PRODUCT_IN_BUNDLE:
    "Packs hold this product: take it out of them, or archive or unpublish them first.",
  PRODUCT_LIMIT:
    "The Free plan includes a limited number of products; packs, drafts and archived products count too. Delete one, or have an owner choose Pro or Max in Settings › Organization. What is already there keeps selling.",
  PRODUCT_NAME_ALREADY_EXISTS:
    "Another product already has this name, or one that gives the same web address: spaces, apostrophes, dots and hyphens all count as one hyphen in it.",
  PRODUCT_NOT_FOUND: "This product no longer exists.",
  PRODUCT_RESERVED:
    "Pending orders reserve this product: it can be deleted once they are paid or cancelled.",
  PRODUCT_STOCK_NOT_FOUND:
    "A stock of this product no longer exists. Reload the page.",
  PRODUCT_STOCK_SHARED:
    "Another product draws from a stock of this one: move that stock to Shared Stocks before deleting the product.",
  PRODUCT_VARIANT_NOT_FOUND:
    "A variant of this product no longer exists. Reload the page.",
  PUBLISH_IMAGE_REQUIRED:
    "To publish it, add an image first, or keep it as a draft.",
  PUBLISH_PRICE_REQUIRED:
    "To publish it, give a variant a price greater than 0 in a store or, if it is not a pack, put it in one first.",
  PUBLISH_VARIANTS_INDISTINCT:
    "To publish it, tell its variants apart by an attribute value, or keep a single variant.",
  READY_STOCK_LINKED:
    "This stock holds ready-made packs: only its own pack sells from it.",
  SHARED_PRICE_CONFLICT:
    "These stores share their prices: a variant has one price in all of them.",
  SHIPPING_CURRENCY_MISMATCH:
    "The shipping rates changed in the meantime. Reload the page and try again.",
  SHIPPING_RATE_EXISTS:
    "The shipping rates changed in the meantime. Reload the page and try again.",
  SIGN_IN_CANCELLED: "The sign-in with Rechop was cancelled.",
  SIGN_IN_ENDED: "Your session has ended. Sign in with Rechop again.",
  SIGN_IN_EXPIRED: "This sign-in expired. Start again.",
  SIGN_IN_REQUIRED: "Your session has ended. Sign in with Rechop again.",
  SITE_NOT_ACCEPTED:
    "Rechop does not accept this site. An owner must check its connection on Settings › Team.",
  SITE_SIGN_IN_UNAVAILABLE:
    "Rechop could not check your session. Try again in a moment.",
  STOCK_IN_BUNDLE:
    "A pack holds this stock: take it out of the pack before deleting it.",
  STOCK_IN_USE:
    "Variants draw from this stock: unlink them before deleting it.",
  STOCK_LIMIT_EXCEEDED: "This quantity is above what a stock can hold.",
  STOCK_NAME_ALREADY_EXISTS: "Another stock already has this name.",
  STOCK_NOT_FOUND: "A stock of this product no longer exists. Reload the page.",
  STOCK_RESERVED:
    "Orders not yet shipped reserve this stock: it can be deleted once they are shipped or cancelled.",
  STORE_CURRENCY_MISMATCH:
    "A store sells in the currency of its prices: pick prices in the same currency.",
  STORE_LOCALE_IS_DEFAULT:
    "The default language of a store cannot be removed: pick another default first.",
  STORE_NOT_FOUND: "This store no longer exists. Reload the page.",
  STORE_PRICES_SELL_PUBLISHED:
    "Some published products are priced in this store alone: price them in another store, or unpublish them first.",
  STORE_SITE_LIMIT:
    "This store has reached its limit of websites: remove one first.",
  TAX_RATE_REQUIRED: "Choose the VAT rate of this product.",
  TOO_MANY_REQUESTS:
    "Too many requests in a short time. Try again in a few seconds.",
  TRANSLATION_ALREADY_EXISTS:
    "The translations changed in the meantime. Reload the page.",
  TRANSLATION_LOCALE_NOT_FOUND:
    "This language no longer exists. Reload the page.",
  TRANSLATION_MISSING:
    "The translations changed in the meantime. Reload the page.",
  TRANSLATION_NOT_FOUND:
    "The translations changed in the meantime. Reload the page.",
  TRANSLATION_REQUIRED:
    "The translations changed in the meantime. Reload the page.",
  TWO_FACTOR_SETUP_REQUIRED:
    "Turn on two-factor authentication in your Rechop account, then come back.",
  UNEXPECTED_ANSWER: "Something went wrong. Try again in a moment.",
  UPLOAD_FAILED: "The images could not be saved. Try again in a moment.",
  VARIANTS_VALIDATION_FAILED:
    "The variants do not fit together: check their attribute values.",
  VARIANT_ATTRIBUTES_MISMATCH: "Every variant varies by the same attributes.",
  VARIANT_ATTRIBUTE_VALUE_NOT_FOUND:
    "An attribute value picked no longer exists. Reload the page.",
  VARIANT_COUNT_OUT_OF_RANGE:
    "A product has at least 1 variant, and no more than its attribute values allow.",
  VARIANT_IMAGE_EXISTS:
    "The images a variant shows have changed since. Reload the page.",
  VARIANT_IMAGE_NOT_FOUND:
    "The images a variant shows have changed since. Reload the page.",
  VARIANT_IMAGE_UNKNOWN:
    "An image of this product no longer exists. Reload the page.",
  VARIANT_IN_BUNDLE:
    "A pack holds this variant: take it out of the pack before deleting it.",
  VARIANT_KIND_MISMATCH:
    "These variants do not match the kind of the product, single or pack.",
  VARIANT_RESERVED:
    "Pending orders reserve this variant: it can change or be deleted once they are paid or cancelled.",
  VARIANT_SKU_ALREADY_EXISTS: "Another variant already has this SKU.",
  VERSION_CONFLICT:
    "Someone changed this in the meantime. Reload the page and try again.",
  validation: "Something you typed is not valid. Check the form.",
};

export const MESSAGES: { readonly [Name in Language]: Messages } = { fr, en };

export const messageOf = (
  problem: { code?: string; detail?: string } | undefined,
  locale: string,
  overrides?: Partial<Messages>,
): string => phraseOf(MESSAGES, problem, locale, overrides);

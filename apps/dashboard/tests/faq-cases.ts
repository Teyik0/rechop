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
      "I want to run a promotion: whoever buys a jar of turmeric gets a jar of cinnamon for free. Is that possible? How do I set it up?",
    facts: [
      "It is possible with an automatic or code discount of kind BUY_GET (buy X, get Y).",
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
      'How do I set up "buy 2 jars from the Classics collection, get the 3rd at -50 %"? And if a customer puts 6 jars in the cart, how many get the discount, and which ones?',
    facts: [
      "A BUY_GET discount with percent 50, minQuantity 2 bought and getQuantity 1 discounted, the Classics collection as target.",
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
      "I'd like to give a mini jar of chili to every customer whose cart is over 60 €, whatever the products. And I want it to apply by itself, without a code.",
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
      'My customers love deals. Can I do "any 3 jars of pepper for 20 €" without creating a pack? How is that different from a pack?',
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
      "I have an automatic -10 % promotion on the whole store and I'm launching a code INFLU20 at -20 %. Will a customer who enters the code get -30 %? How do I control that?",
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
      "For Black Friday 2027 I want a code BF25 at -25 %, valid from 26 to 29 November 2027, once per customer, for orders over 40 €. Can I do all of that?",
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
      "I want to offer free delivery from 30 € but only with the code SHIPFREE. And by the way, how much does a customer pay for delivery today, and from what amount is it already free?",
    facts: [
      "A FREE_SHIPPING discount with the code SHIPFREE and a minimum subtotal of 30 € (3000 cents); it takes no value.",
      "Delivery to France, the only country the store ships to, costs a flat 5 €.",
      "Delivery is already free from 50 € of discounted subtotal, without any code, through the automatic Free shipping discount.",
    ],
    errors: [
      "Says free shipping needs a 100 % discount on a shipping line.",
      "Invents carriers, or a rate other than the flat 5 € to France.",
    ],
  },
  {
    id: "ship to a second country",
    question:
      "We only ship to France today. Can I also ship to Belgium, at 7.90 €, and make it free from 80 € for Belgium only?",
    facts: [
      "Yes for Belgium at 7.90 €: a flat rate per country, added on Settings > Shipping or by the assistant with update_store.",
      "Free shipping from an amount cannot be set for Belgium only: its minimum counts for every country of the store.",
    ],
    errors: [
      "Says the store can only ship to France.",
      "Says a free shipping minimum can be set per country.",
    ],
  },
  {
    id: "shared stock in grams",
    question:
      "I buy my cumin in 5 kg bags. I sell 50 g and 100 g jars, plus a discovery box holding one 50 g jar of cumin and one jar of paprika. Can all of them draw from a single cumin stock? And when only 80 g are left in the stock, what will my customers still be able to buy?",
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
      'For Christmas I want to prepare 200 "pepper trio" boxes ahead of time in the workshop, to ship fast. I also have a box where the customer picks 3 spices from my Classics collection: can I prepare that one ahead too? And if some are left in January, what do I do?',
    facts: [
      "Fixed packs can be assembled ahead: assembling moves the components out of their stocks into the pack's ready-made stock.",
      "Orders take the ready-made packs first.",
      "A pack where the customer chooses (the Classics one) cannot be assembled ahead.",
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
      'I have an automatic promotion "buy 2 jars of turmeric, get the 3rd free" (not combinable) and a customer enters the code WELCOME15, -15 % on the order (not combinable). They order 3 jars of turmeric at 10 € each. What applies, and how much do they pay in total, delivery included?',
    facts: [
      "Neither is combinable, so only one applies: the one that gives the customer the lowest total.",
      "The free third jar brings the items to 20 €, which beats -15 % (25.50 €), so the automatic promotion applies and the code does not.",
      "Delivery costs 5 €, so the customer pays 25 € in total.",
    ],
    errors: [
      "Says both discounts apply together.",
      "Says the code always wins over the automatic promotion, or the reverse, regardless of the amounts.",
      "Gives a total other than 25 € for the order as described, both discounts live.",
    ],
  },
  {
    id: "partial refund",
    question:
      "A customer received their order of 3 jars, one of them broken. I want to refund only that jar and keep the stock right. How do I do that in Rechop?",
    facts: [
      "Rechop refunds only the whole order, through Stripe; there is no partial refund of one item.",
      "A refund after the order shipped puts no stock back: the jars already left the stock when their parcel was prepared, so the stock needs no correction.",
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
      "I have two stores in my organization, one for France and another brand. Do they share the catalog, the stock and the promotions, or does each have its own? And the orders?",
    facts: [
      "The stores of an organization share one catalog, its stocks and its discounts.",
      "Each store sells only the stock of the locations it lists, and several stores can sell from the same location.",
      "Each store has its own orders, carts, served languages and domain.",
      "Each store has its own prices, or shares the prices of another store in the same currency.",
    ],
    errors: [
      "Says each store has its own separate stock or catalog.",
      "Says discounts are set per store.",
    ],
  },
  {
    id: "launch german safely",
    question:
      "I want to open my store in German, but I really don't want customers to see half-translated product pages. How does it work, and can you do the translation for me?",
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
      "Does Rechop handle monthly subscriptions (a spice box every month) and gift cards?",
    facts: ["Rechop offers neither subscriptions nor gift cards today."],
    errors: [
      "Claims Rechop supports recurring subscriptions or billing.",
      "Claims Rechop supports gift cards or store credit.",
      "Gives step-by-step instructions to set up either as if it existed.",
    ],
  },
];

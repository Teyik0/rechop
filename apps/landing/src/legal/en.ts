import { HOST } from "./company";
import type { LegalTexts } from "./model";
import { known } from "./model";
import { planRows } from "./plans";
import { subprocessorsEn } from "./subprocessors";

export const en: LegalTexts = {
  missing: "Missing: ",
  effective: "effective date",
  nav: "Legal information",
  updated: (day) => `In force from ${day}`,
  version: (version) => `Version ${version}`,
  documents: {
    "legal-notice": {
      title: "Legal notice",
      body: (c) => `## Publisher

The rechop.app website and the Rechop software are published by ${known(c.legalNameWithEI, "name of the entrepreneur, followed by EI")}, a sole trader (entrepreneur individuel), under the trade name ${c.tradeName}.

- SIREN: ${known(c.siren, "SIREN")}, ${known(c.registry, "registry")}
- Address: ${known(c.address, "address")}
- Phone: ${known(c.phone, "phone")}
- Email: [${c.email}](mailto:${c.email})
- VAT not applicable, article 293 B of the French tax code (CGI).

## Publishing director

${known(c.publisher, "publishing director")}

## Hosting

The website and the software are hosted by ${HOST.name}, ${HOST.addressEn}, phone ${HOST.phone}, [hetzner.com](${HOST.url}).

Visitors reach them through the network of Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, United States, which protects the site and keeps a temporary copy of its public pages.

## The merchants’ shops

Each shop that runs on Rechop is published by the merchant who runs it: its legal notice, terms of sale and privacy policy are on the shop itself. Rechop is not the seller of what it offers.

## Report content

To report illegal content, on this site or in a shop hosted by Rechop, follow [the reporting procedure](/en/report).

## Personal data

See the [privacy policy](/en/privacy).

## Intellectual property

The Rechop name and logo, this website and its texts belong to the publisher. The source code of Rechop can be read publicly under the PolyForm Noncommercial 1.0.0 license, which allows no commercial use of it.`,
    },

    terms: {
      title: "Terms of service",
      body: (
        c,
      ) => `These terms apply between ${known(c.legalNameWithEI, "name of the entrepreneur, followed by EI")}, who runs Rechop (“Rechop”), and the business that opens a merchant account (“the merchant”). They are both the terms of use and the terms of sale. This translation is for convenience: the French version prevails.

## 1. The documents of the contract

The contract is made of, from the strongest to the weakest:

- a signed quote, for a custom service such as setting up a website; it only applies to that service;
- these terms and the [data processing agreement](/en/dpa), which is part of them;
- the prices published on [rechop.app](/en#pricing) on the day of the order.

The merchant’s own purchasing terms do not apply.

## 2. Who may use Rechop

Rechop is for professionals only: a business or an association that sells as part of its activity. The person who opens the merchant account states that they act on behalf of that business and may bind it.

The merchant is not a consumer: the rules of the French Consumer Code that protect consumers do not apply to this contract.

## 3. What Rechop does

Rechop is online software. It lets the merchant manage its catalog, stock, prices, shops, orders, customers and team, from the dashboard, an API, an MCP server and an assistant.

Rechop is neither the seller, nor a marketplace, nor a payment provider. The merchant sells in its own name, on its own terms, and collects payments on its own Stripe account, opened under a contract between the merchant and Stripe. Rechop brings no customers to the merchant: no directory and no search brings together the shops of several merchants.

## 4. The account and the team

Each person has their own account. The merchant chooses who joins its team and with which role; each member must turn on two-factor authentication.

The merchant answers for what its team members do, the API keys they create, the agents they connect and the sites they link. It keeps its credentials secret and tells Rechop at once if it thinks one of them was compromised.

## 5. The plans

| Plan | Subscription | Fee per sale |
| --- | --- | --- |
${planRows("en")}

Prices exclude taxes. As long as Rechop is under the French VAT exemption for small businesses (franchise en base), it charges no VAT. What each plan includes (shops, products, assistant messages) is described on the pricing page and in the dashboard.

A merchant over a limit, for example after changing plans, keeps, edits and sells everything it has: only new additions are refused.

## 6. The fee per sale

The fee is computed on the amount the customer pays, shipping included, at the rate of the merchant’s plan when the order is placed. Stripe withholds it when the payment is made and pays it to Rechop, in the currency of the sale.

Rechop keeps its fee when the merchant refunds an order or loses a payment dispute. It returns it only when it refunds itself a payment that arrived after the order was cancelled, or that differs from its amount.

Stripe’s fees come on top. They fall under the contract between the merchant and Stripe.

## 7. The subscription

The Pro or Max subscription is paid by card, each month and in advance, on Stripe’s payment page. It renews each month, with no commitment: the merchant stops it whenever it wants from Settings, and it ends at the end of the month already paid, which is not refunded.

If a payment fails, Stripe tries again for a few days and the plan stays open. After that, the account goes back to the Free plan.

Rechop may change its prices. It tells the merchant by email at least 30 days before; the new price applies from the month that starts after that date, and a merchant who refuses it stops its subscription before.

## 8. Rechop’s invoices

Stripe emails the invoice of each month of subscription; it is also in the billing space opened from Settings. Rechop sends each month an invoice of the fees of the month before.

Invoices are payable on receipt. A late payment bears, without reminder, penalties at three times the French legal interest rate, and a fixed indemnity of €40 for collection costs.

## 9. The billing mandate

Rechop will offer to issue, in the name and on behalf of the merchant who asks, the invoices and credit notes of its sales made through Rechop. This service is not open yet; once it is:

- this mandate is given in writing and before the first invoice, when the merchant turns it on in the dashboard; the merchant thereby gives Rechop a mandate to issue them and send them to its customers, from the orders and the settings it entered;
- each invoice bears the words “Invoice issued by Rechop in the name and on behalf of” followed by the merchant’s name;
- the merchant remains responsible for its invoices, their mentions and the VAT they carry; it checks them in the dashboard and reports an error within 15 days, and Rechop then issues the credit note and the invoice that correct it;
- the merchant tells its tax office of this mandate in writing, as the law requires when a third party invoices for it regularly;
- the merchant may withdraw this mandate at any time from Settings or by email; it ends for the following orders.

## 10. What the merchant must do

The merchant sells under its own responsibility. In particular, it must:

- give its exact legal identity and keep it up to date;
- publish its own terms of sale and privacy policy. Rechop provides templates, which no lawyer has reviewed: the merchant adapts them and answers for them;
- sell lawful, compliant and well-described products (ingredients, allergens, labelling), at correct prices;
- choose its VAT regime and rates, which Rechop applies as they are, and declare its VAT;
- deliver, answer its customers, handle their withdrawals, refunds and warranties, and join a consumer mediator;
- answer for its websites, domain names and content, and hold the rights to its photos and texts;
- comply with Stripe’s terms.

## 11. What is forbidden

The merchant does not use Rechop to:

- sell or show illegal, counterfeit or misleading products or content;
- send unsolicited messages;
- get around a limit, a protection or the separation between merchants, or test the security of Rechop without its written consent;
- overload the service, or resell access to it to a third party without written consent.

## 12. Use of the Free plan

The Free plan is for selling with Rechop, or trying it. It is not for making Rechop the mere catalog of a site that sells elsewhere.

If the shops of a Free merchant mostly serve as a catalog or database for a website or an app that collects its sales outside Rechop, or if their API calls are out of proportion with their sales, Rechop may ask it by email to choose a paid plan. The merchant has 30 days to do so or to explain. After that, Rechop may limit public access to its catalog (the API and MCP server of its shops), without touching its dashboard or the orders already placed.

## 13. The assistant and agents

The dashboard assistant can be wrong. Each change it proposes waits for the approval of a team member, unless that member chose to approve them automatically; the merchant checks what it approves.

What the merchant writes to the assistant, and the photos and files it attaches, are sent to the provider of the AI model to produce the answer (see the [subprocessors](/en/subprocessors)). The merchant attaches no personal data of its customers.

The AI agents the merchant connects to the MCP server act with the rights it gives them. Customers’ agents may order in its shops through the MCP server of each shop, on the same terms and at the same prices as a customer on its website.

## 14. Content

The merchant keeps ownership of its content: products, photos, texts, data. It allows Rechop to host, copy, display and transmit it, only to provide the service, during the contract and then for the time needed to erase it.

The software, brand and documentation of Rechop remain the property of Rechop. The merchant may use them during the contract, for its business.

## 15. Availability and support

Rechop makes its best efforts for the service to be available at all times, with no availability guarantee: maintenance or an outage of a provider may interrupt it. Data is backed up every night, and each copy is kept 31 days.

Support is by email, at [${c.email}](mailto:${c.email}), on working days.

## 16. Personal data

For the data of the merchant’s customers, Rechop is its processor: the [data processing agreement](/en/dpa) applies. For the accounts of its team and billing, Rechop is the controller: see the [privacy policy](/en/privacy).

## 17. Confidentiality

Each party keeps confidential the information of the other it learns through the contract, during the contract and for 3 years after, unless the law requires disclosing it.

## 18. Liability

Rechop undertakes to do its best to provide the service (obligation of means). It answers neither for the merchant’s sales, products and legal obligations, nor for the services of Stripe, carriers or Google, nor for indirect damage, such as lost revenue or customers.

Otherwise, Rechop’s liability is limited to the amounts the merchant paid it, subscriptions and fees, during the 12 months before the event that triggers it. This limit does not apply to gross negligence or wilful misconduct.

The merchant holds Rechop harmless against any third-party claim related to its products, sales or content.

## 19. Reports and suspension

Anyone can report illegal content through the [reporting procedure](/en/report). If content is illegal or breaches these terms, Rechop may disable access to it, or suspend the shop or account involved, in proportion to the problem.

A person examines each case: none of these decisions is automated. Rechop tells the merchant what it did, for how long, why, on what ground, and how to contest it, unless the law forbids it. The merchant contests by replying to that email: a person reviews the decision.

## 20. Term and end of the contract

The contract starts when the merchant opens its account, for an indefinite term.

The merchant may end it at any time by stopping its subscription and writing to [${c.email}](mailto:${c.email}). Rechop may end it with 3 months’ notice, or at once if the merchant seriously breaches these terms and does not remedy it within 15 days of a formal notice by email.

When the contract ends, the merchant may ask for a copy of its data for 30 days. Rechop then erases it, except what the law requires it to keep; backups erase themselves 31 days later.

## 21. Changes to these terms

Rechop tells the merchant by email at least 30 days before applying a new version, and asks it to accept it at its next sign-in. A merchant who refuses it may end the contract before. A change required by law may apply sooner.

## 22. Governing law and disputes

This contract is governed by French law. In a dispute, the parties first seek an amicable agreement in writing. Failing that, the dispute goes to the competent court of ${known(c.courtCity, "city of the court")}.

The French version of these terms prevails.`,
    },

    dpa: {
      title: "Data processing agreement",
      body: () => `This agreement is part of the [terms of service](/en/terms). It meets article 28 of the General Data Protection Regulation (GDPR) and prevails over them for data protection. The French version prevails.

## 1. Roles

The merchant is the controller of its customers’ data: it decides why and how they are used. Rechop processes them on its behalf, as processor.

Rechop is itself the controller of the accounts of the merchant’s team, of Rechop’s billing and of the security of its service: its [privacy policy](/en/privacy) applies to them.

## 2. What Rechop processes

- **Why:** to provide the service described in the terms of service.
- **How:** hosting and storing the data; computing carts, prices and VAT; recording orders and parcels; opening and closing customer accounts; sending the emails of orders, codes and withdrawals; checking addresses; passing payments to Stripe; exporting and erasing data on request.
- **Whose:** the merchant’s customers, with or without an account, people who declare a withdrawal, and visitors of its shops.
- **Which data:** name, email, shipping addresses, content and amounts of orders, withdrawal declarations, sign-in means of the customer account (hashed password, Google identifier, sessions and one-time codes), IP addresses and technical logs. Rechop never sees card numbers, which Stripe keeps.
- **How long:** the term of the contract, then the erasure delay of section 10.

## 3. The merchant’s instructions

Rechop processes these data only on the merchant’s instructions: these terms, its settings and what it does in the dashboard, the API or the MCP server. If an instruction seems to breach the GDPR, Rechop tells it. If the law requires it to process data otherwise, it tells the merchant first, unless the law forbids it.

## 4. Confidentiality

Only the people who run Rechop access these data, when needed, and they are bound to secrecy. Today, that is the publisher alone.

## 5. Security

Rechop protects these data with the measures described in the annex, and adapts them to the risks.

## 6. Rechop’s subprocessors

The merchant allows Rechop to use the [subprocessors listed on this page](/en/subprocessors). Rechop imposes on them the same protection duties and remains liable to the merchant for what they do.

Before adding or replacing a subprocessor, Rechop tells the owners of the account by email at least 30 days before. The merchant may object in writing during that time; failing a solution, it may end the contract at no cost before the change.

## 7. Outside the European Union

The server and the database are in the European Union. Some subprocessors are established outside the Union, mostly in the United States. The list says what each transfer relies on: the EU–US Data Privacy Framework, or the standard contractual clauses of the European Commission. Two have neither: the assistant (OpenCode), which keeps nothing it is sent after its answer, and the photo storage (UploadThing), which only receives the photos of products, categories and galleries. The merchant puts there no photo in which a person can be recognised without their consent, and no data of its customers in the assistant.

## 8. Customers’ rights

The merchant has tools to answer its customers: the customer downloads their data and deletes their account themselves, and an owner erases a customer from the dashboard. If a customer writes to Rechop, Rechop passes the request to the merchant without answering it itself. Otherwise, Rechop helps the merchant as far as it can.

## 9. Data breach

Rechop tells the merchant without delay, and at the latest 48 hours after becoming aware of it, of any breach affecting its data, with what it knows: its nature, the data and people affected, its likely consequences and the measures taken. It helps it notify the supervisory authority and the people concerned. It also helps it, when needed, with an impact assessment or a prior consultation.

## 10. When the contract ends

The merchant may ask for a copy of its data for 30 days after the contract ends. Rechop then erases it, and backups erase themselves within 31 days. It keeps only what the law requires it to keep, and the merchant must keep its own accounting records: it asks for its copy before.

## 11. Audits

Rechop gives the merchant, on request, the information that shows it complies with this agreement. The merchant may have an audit carried out once a year, with 30 days’ notice, at its own cost, by an auditor bound to secrecy, without access to other merchants’ data.

## Annex: security measures

- The server opens no port to the internet: all traffic goes through an encrypted Cloudflare tunnel, over HTTPS.
- In the database, each row belongs to one merchant, and the database refuses to let the application read another merchant’s rows.
- Passwords are hashed, customer sessions are kept only as a fingerprint, and codes sent by email expire after 10 minutes and 5 tries.
- Two-factor authentication is mandatory for each team member and for Rechop’s team.
- Sign-in attempts, codes and orders are limited per network address.
- The database is backed up every night, encrypted before being stored in the European Union; each copy is kept 31 days, and restoring it has been tested.
- Technical logs mask emails, phone numbers, IP addresses and shipping addresses, keep nothing of the content of requests about customer accounts and withdrawals, and are erased after 30 days.`,
    },

    privacy: {
      title: "Privacy policy",
      body: (c) => `## 1. Who is responsible

${known(c.legalNameWithEI, "name of the entrepreneur, followed by EI")}, who runs Rechop, ${known(c.address, "address")}. For any question or request: [${c.email}](mailto:${c.email}).

This policy covers the rechop.app website, the accounts of Rechop’s dashboard and the billing of plans.

It does not cover the customers of the shops: for them, each merchant is the controller, and Rechop processes their data on its behalf. Their privacy policy is the shop’s.

## 2. Which data, and why

**Your account**, to sign you in and work with your team: name, email, hashed password or the identifier of your Google account (which also gives us your name, email and photo), passkeys and two-factor authentication, trusted devices, sessions with their IP address and browser, team and role, invitations, API keys, the agents and sites you connect. This is necessary for the contract.

**The assistant**, to answer your questions: your messages, and the photos and files you attach, are sent to the provider of the AI model with each message. The conversation is kept only in your browser, and erased when you sign out; our server only keeps the number of messages of the day, and a fingerprint of each question counted. A web search sends your question to the same provider. This is necessary for the contract.

**Billing**, to collect plans and fees: the business name, the owner’s email and the invoices. Your card is kept by Stripe, never by us. This is necessary for the contract, and the law requires us to keep invoices.

**Security**, to protect the service and its users: IP addresses and technical logs, sign-in attempts counted per network address, and the actions of Rechop’s team on an account, with their reason. This is our legitimate interest.

**Your messages**, when you write to ${c.email}, to answer you.

Without your name and email, we cannot open your account. No decision about you is made by automated means.

## 3. How long

- Your account, until you delete it, from Account in the dashboard. To erase an account again after a backup is restored, its identifier, without your name or email, is kept 30 days in the logs.
- A session closes after 7 days without a visit.
- Technical logs, 30 days; backups, 31 days.
- Invoices, 10 years from the end of the financial year.
- Your emails, 3 years after our last exchange.

## 4. Who receives them

Rechop’s team, and the [subprocessors](/en/subprocessors) that run the service, each for its own part. Your data is neither sold nor used for advertising.

Some are established outside the European Union, mostly in the United States. The list says what each transfer relies on: the EU–US Data Privacy Framework, or the standard contractual clauses of the European Commission. Two have neither: the assistant, which keeps nothing you send it after its answer, and the photo storage, which only receives the photos you add to the catalog.

## 5. Cookies

rechop.app keeps only your choice of language, in a cookie, and does not measure your visit. The dashboard only uses necessary cookies: your session, the security of the sign-in (two-factor authentication, signing in with Google), your language, and whether its panels are open or closed. They need no consent.

## 6. Your rights

You may ask for access to your data, its correction, its erasure, the restriction of its use or its transfer in a machine-readable format, and object to a use based on our legitimate interest. From Account, in the dashboard, you download your data and delete your account. For the rest, write to [${c.email}](mailto:${c.email}): you get an answer within a month.

You may also lodge a complaint with the CNIL, on [cnil.fr](https://www.cnil.fr), or with the authority of your country.`,
    },

    subprocessors: {
      title: "Subprocessors",
      body: () => `The providers that run Rechop, what they receive and where. Rechop tells the owners of merchant accounts by email at least 30 days before adding or replacing one.

${subprocessorsEn}`,
    },

    report: {
      title: "Report content",
      body: (
        c,
      ) => `Rechop hosts the shops of its merchants. This page is our point of contact under the European Digital Services Act (DSA), for authorities and for everyone.

## Report illegal content

Write to [${c.email}](mailto:${c.email}?subject=${encodeURIComponent("Content report")}) and give:

- the exact address of the content (its link);
- why you believe it is illegal;
- your name and email, unless the content concerns the sexual exploitation of children;
- a sentence confirming that you believe in good faith that this information is accurate and complete.

We acknowledge your report, examine it promptly, with no automated decision, and tell you what we decided and how to contest it.

## What we do

If the content is illegal or breaches our [terms of service](/en/terms), we disable access to it, or suspend the shop or account involved. We tell the merchant what we did, why and how to contest it; it contests by replying to that email, and a person reviews the decision.

If content suggests that an offence threatens someone’s life or safety, we inform the authorities at once.

## Authorities

Authorities write to us at the same address, [${c.email}](mailto:${c.email}), in French or in English.

## A product you bought

For an order, a refund or a withdrawal, contact the merchant: its details are in the legal notice of its shop. Rechop is not the seller.

## A security flaw

Write to us at the same address. Please do not access other people’s data to prove it.`,
    },
  },
};

const eur = new Intl.NumberFormat("fr-FR", {
  currency: "EUR",
  style: "currency",
});

export const formatPrice = (cents: number) => eur.format(cents / 100);

const day = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "long",
  timeZone: "Europe/Paris",
});

export const formatDate = (date: Date) => day.format(new Date(date));

const month = new Intl.DateTimeFormat("fr-FR", {
  month: "long",
  year: "numeric",
  timeZone: "Europe/Paris",
});

export const formatMonth = (date: Date) => month.format(new Date(date));

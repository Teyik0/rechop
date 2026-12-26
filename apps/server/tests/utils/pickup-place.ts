export const place = {
  line1: "8 rue Mercière",
  postalCode: "69002",
  city: "Lyon",
  country: "FR" as const,
};
const open = [{ opens: "10:00", closes: "19:00" }];
export const hours = {
  timeZone: "Europe/Paris",
  week: {
    mon: [],
    tue: open,
    wed: open,
    thu: open,
    fri: open,
    sat: open,
    sun: [],
  },
};
export const pickup = {
  readyMinutes: 60,
  instructions: "Sonnez à la porte bleue",
};

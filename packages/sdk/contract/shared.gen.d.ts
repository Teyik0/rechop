export declare const SKIP_MAX: 10000;
export declare const TAKE_MAX: 100;
export type LegalBlock = {
  id: string;
  kind: "heading" | "paragraph";
  text: string;
};
export declare function legalBlocks(
  text: string,
): { id: string; kind: "heading" | "paragraph"; text: string }[];
export declare const WEEKDAYS: readonly [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
];
export declare function localNow(
  timeZone: string,
  now: Date,
): { date: string; time: string };
export declare function openState(
  place: {
    hours: {
      timeZone: string;
      week: {
        mon: { opens: string; closes: string }[];
        tue: { opens: string; closes: string }[];
        wed: { opens: string; closes: string }[];
        thu: { opens: string; closes: string }[];
        fri: { opens: string; closes: string }[];
        sat: { opens: string; closes: string }[];
        sun: { opens: string; closes: string }[];
      };
    };
    exceptions: {
      id: string;
      label: null | string;
      startsOn: string;
      endsOn: string;
      ranges: { opens: string; closes: string }[];
    }[];
  },
  now: Date,
):
  | { open: true; closes: undefined | string; today: string; next?: undefined }
  | {
      open: false;
      next: { ahead: number; at: string; on: string };
      today: string;
      closes?: undefined;
    }
  | { open: false; next: undefined; today: string; closes?: undefined };
export declare function weekLines(week: {
  mon: { opens: string; closes: string }[];
  tue: { opens: string; closes: string }[];
  wed: { opens: string; closes: string }[];
  thu: { opens: string; closes: string }[];
  fri: { opens: string; closes: string }[];
  sat: { opens: string; closes: string }[];
  sun: { opens: string; closes: string }[];
}): {
  from: "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
  ranges: { opens: string; closes: string }[];
  to: "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
}[];
export declare const INLINE_PICKS: 12;
export declare function hasPostalCode(country: string): boolean;
export declare function postalCodePattern(country: string): string;

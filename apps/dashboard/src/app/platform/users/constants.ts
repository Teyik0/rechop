import type * as PlatformModel from "@rechop/server/modules/platform/model";

interface State {
  className: string;
  label: string;
  matches: (user: PlatformModel.user) => boolean;
}

const QUIET = "bg-secondary text-secondary-foreground";
const withoutStore = ({ admin, organizations }: PlatformModel.user) =>
  !admin && organizations.length === 0;
const withoutTwoFactor = ({
  admin,
  organizations,
  twoFactorEnabled,
}: PlatformModel.user) =>
  (admin || organizations.length > 0) && !twoFactorEnabled;

export const USER_STATES: State[] = [
  {
    label: "Blocked",
    className: "bg-destructive/10 text-destructive dark:bg-destructive/20",
    matches: ({ blocked }) => blocked,
  },
  { label: "Rechop Team", className: QUIET, matches: ({ admin }) => admin },
  {
    label: "Email Not Verified",
    className: QUIET,
    matches: ({ emailVerified }) => !emailVerified,
  },
  {
    label: "No Store",
    className: "bg-primary/15 text-foreground",
    matches: withoutStore,
  },
  {
    label: "2FA Off",
    className: "bg-warning/10 text-warning dark:bg-warning/20",
    matches: withoutTwoFactor,
  },
  {
    label: "Active",
    className: "bg-success/10 text-success dark:bg-success/20",
    matches: () => true,
  },
];

export const USER_FILTERS = {
  NO_STORE: { label: "No Store", matches: withoutStore },
  TWO_FACTOR_OFF: { label: "2FA Off", matches: withoutTwoFactor },
  BLOCKED: {
    label: "Blocked",
    matches: ({ blocked }: PlatformModel.user) => blocked,
  },
};

export const LOGIN_METHODS: Record<string, string> = {
  email: "Password",
  "email-otp": "Email Code",
  google: "Google",
  "magic-link": "Email Link",
  passkey: "Passkey",
};

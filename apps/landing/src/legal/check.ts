import { missingIdentity } from "./company";
import { SUBPROCESSORS } from "./subprocessors";

const missing = [
  ...missingIdentity(),
  ...SUBPROCESSORS.filter(({ transfer }) => transfer === null).map(
    ({ name }) => `transfer of ${name}`,
  ),
];
if (missing.length) {
  console.error(
    `::error::The legal pages of apps/landing miss: ${missing.join(", ")}. Fill them in apps/landing/src/legal.`,
  );
  process.exit(1);
}

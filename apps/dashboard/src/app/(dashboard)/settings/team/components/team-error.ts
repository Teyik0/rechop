import { toast } from "sonner";

export const teamError = ({
  message,
  status,
}: {
  message?: string;
  status: number;
}) =>
  status < 500 && message
    ? message
    : "The team changed in the meantime. Reload the page and try again.";

export const toastTeamError = (error: Parameters<typeof teamError>[0]) =>
  toast.error(teamError(error));

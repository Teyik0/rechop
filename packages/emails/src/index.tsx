import { render } from "react-email";

import ChangeEmailVerification from "./change-email-verification";
import PasswordReset from "./password-reset";
import ResetPassword from "./reset-password";
import VerifyEmail from "./verify-email";

/**
 * Renders the verify email template to HTML string
 */
export const renderVerifyEmail = async (props: {
  verifyLink: string;
}): Promise<string> =>
  await render(<VerifyEmail verifyLink={props.verifyLink} />);

/**
 * Renders the reset password template to HTML string
 */
export const renderResetPassword = async (props: {
  resetLink: string;
}): Promise<string> =>
  await render(<ResetPassword resetLink={props.resetLink} />);

/**
 * Renders the change email verification template to HTML string
 */
export const renderChangeEmailVerification = async (props: {
  newEmail: string;
  verifyLink: string;
}): Promise<string> =>
  await render(
    <ChangeEmailVerification
      newEmail={props.newEmail}
      verifyLink={props.verifyLink}
    />,
  );

/**
 * Renders the password reset confirmation template to HTML string
 */
export const renderPasswordReset = async (props: {
  signInLink: string;
}): Promise<string> =>
  await render(<PasswordReset signInLink={props.signInLink} />);

// Export the component types for type safety
export interface VerifyEmailProps {
  verifyLink: string;
}

export interface ResetPasswordProps {
  resetLink: string;
}

export interface ChangeEmailVerificationProps {
  newEmail: string;
  verifyLink: string;
}

// Export all email render functions
export const emailTemplates = {
  verifyEmail: renderVerifyEmail,
  resetPassword: renderResetPassword,
  changeEmailVerification: renderChangeEmailVerification,
  passwordReset: renderPasswordReset,
} as const;

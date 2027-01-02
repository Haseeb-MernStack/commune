import type { Mail } from "./mailService.js";

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function layout(heading: string, intro: string, button: string, link: string, outro: string) {
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px">
<h2 style="margin:0 0 12px">${escape(heading)}</h2>
<p>${escape(intro)}</p>
<p><a href="${escape(link)}" style="display:inline-block;background:#1f6f5c;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${escape(button)}</a></p>
<p style="color:#666;font-size:13px">Or paste this link into your browser:<br>${escape(link)}</p>
<p style="color:#666;font-size:13px">${escape(outro)}</p>
</div>`;
  const text = `${heading}\n\n${intro}\n\n${link}\n\n${outro}`;
  return { html, text };
}

export function verifyEmailMail(to: string, username: string, link: string): Mail {
  const { html, text } = layout(
    "Confirm your email",
    `Hi ${username}, welcome to Commune. Confirm your email address to finish setting up your account. The link works for 24 hours.`,
    "Confirm email",
    link,
    "If you didn't create an account, you can ignore this email.",
  );
  return { to, subject: "Confirm your Commune email", text, html };
}

export function resetPasswordMail(to: string, username: string, link: string): Mail {
  const { html, text } = layout(
    "Reset your password",
    `Hi ${username}, someone asked to reset the password for your Commune account. The link works once, for 1 hour.`,
    "Choose a new password",
    link,
    "If this wasn't you, ignore this email. Your password stays the same.",
  );
  return { to, subject: "Reset your Commune password", text, html };
}

/** No sign-in or reset link: a copy of this email must not be a way into the account. */
export function passwordChangedMail(
  to: string,
  username: string,
  changedAt: Date,
  device: string,
): Mail {
  const intro = `Hi ${username}, the password of your Commune account was changed on ${changedAt.toUTCString()} from ${device}.`;
  const outro =
    'If this was you, no action is needed. If it was not, open Commune, choose "Forgot your password?" on the login page and set a new one. That signs out every device.';
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px">
<h2 style="margin:0 0 12px">Your password was changed</h2>
<p>${escape(intro)}</p>
<p style="color:#666;font-size:13px">${escape(outro)}</p>
</div>`;
  return {
    to,
    subject: "Your Commune password was changed",
    text: `Your password was changed\n\n${intro}\n\n${outro}`,
    html,
  };
}

export function tokenCreatedMail(
  to: string,
  username: string,
  tokenName: string,
  scopes: string[],
  expiresAt: Date,
): Mail {
  const intro = `Hi ${username}, a personal access token named "${tokenName}" was created for your Commune account. It can ${scopes.join(", ")} and stops working on ${expiresAt.toUTCString()}.`;
  const outro =
    "If this was you, no action is needed. If it was not, sign in, open Settings and revoke the token, then change your password.";
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px">
<h2 style="margin:0 0 12px">New access token</h2>
<p>${escape(intro)}</p>
<p style="color:#666;font-size:13px">${escape(outro)}</p>
</div>`;
  return {
    to,
    subject: "A new access token was created for your Commune account",
    text: `New access token\n\n${intro}\n\n${outro}`,
    html,
  };
}

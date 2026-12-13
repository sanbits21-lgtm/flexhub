const { templated } = require('./mailer');

/**
 * Emails someone their sign-in details after somebody else gave them a new temporary password (an owner reset by platform staff,
 * a staff reset by their gym, member app access from the front desk).
 * Resolves true when sent, false when sending failed, and null when there is no address to send to.
 * "Forgot password" is different: it emails a single-use link, never a password.
 */
module.exports = async ({ to, name, gymName, usernameLabel = 'Username', username, password, loginUrl, reason }) => {
  if (!to) return null;
  return templated({
    to,
    subject: `Your new ${gymName ? `${gymName} ` : ''}sign-in details`,
    heading: `Hello${name ? `, ${name}` : ''}`,
    body: `${reason} Your sign-in details are: ${usernameLabel}: ${username}. Temporary password: ${password}. `
      + 'Please change the password after you sign in. If you did not expect this email, tell your gym or us right away.',
    buttonText: 'Sign in',
    buttonUrl: loginUrl,
  });
};

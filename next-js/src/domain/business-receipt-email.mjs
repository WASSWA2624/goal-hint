// A single ASCII mailbox that also meets Flutterwave's accepted email format.
const emailPattern = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/u;

/** @param {unknown} input */
export function validBusinessReceiptEmail(input) {
  if (typeof input !== "string") return null;
  const email = input.trim();
  return email.length <= 254 && email.indexOf("@") <= 64 && emailPattern.test(email) ? email : null;
}

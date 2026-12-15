export interface PasswordStrength {
  /** 1 (weak) to 4 (strong). */
  score: 1 | 2 | 3 | 4;
  hint: string;
}

/** The shortest password that can be set. */
export const MIN_PASSWORD_LENGTH = 8;

export function isPasswordLongEnough(password: string): boolean {
  return [...password].length >= MIN_PASSWORD_LENGTH;
}

const HINTS: Record<PasswordStrength["score"], string> = {
  1: "Weak. Use more than two different characters.",
  2: "Fair. A longer passphrase is stronger.",
  3: "Good. A longer passphrase is stronger still.",
  4: "Strong.",
};

/**
 * A rough guide for the meter under a new password, from length and variety.
 * The score advises only: a password is refused for its length alone.
 */
export function passwordStrength(password: string): PasswordStrength {
  const characters = [...password];
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((kind) =>
    kind.test(password)
  ).length;
  let score =
    characters.length < 8 ? 1 : characters.length < 12 ? 2 : characters.length < 16 ? 3 : 4;
  if (score > 1 && score < 4 && kinds >= 3) score += 1;
  // Length made of one or two repeated characters adds nothing.
  if (new Set(characters).size <= 2) score = 1;
  const rated = score as PasswordStrength["score"];
  if (!isPasswordLongEnough(password)) {
    return { score: rated, hint: `Too short. Use at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  return { score: rated, hint: HINTS[rated] };
}

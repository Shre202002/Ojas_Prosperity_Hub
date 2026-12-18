// Shared by client and server so the username rule is identical everywhere.
export const normalizeUsername = (value: unknown) => String(value ?? '').trim().toLowerCase();
export const isValidUsername = (value: string) => /^[a-z][a-z0-9_.]{2,19}$/.test(value);
export const USERNAME_HINT = '3-20 characters: letters, numbers, _ or . (start with a letter).';

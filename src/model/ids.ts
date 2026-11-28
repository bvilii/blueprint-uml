/** Short random ids, the same style the single-file version used (8 base-36 characters). */
export const uid = (): string => Math.random().toString(36).slice(2, 10).padEnd(8, '0');

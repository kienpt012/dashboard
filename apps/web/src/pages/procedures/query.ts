export type Query = { q: string; page: number; category: string; issuer: string; audience: string; scope: string; status: string; area: string };

export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd');

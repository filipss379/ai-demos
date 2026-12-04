import type { ValueTransformer } from 'typeorm';

/** Postgres numeric comes back as a string; amounts here have 6 decimals, which a JS number holds exactly enough for a demo. */
export const numeric: ValueTransformer = {
  to: (value: number | null | undefined) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};

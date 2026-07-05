import { z } from 'zod';

export const envSchema = z
  .object({
    NODE_ENV: z
      .string()
      .trim()
      .default('development')
      .pipe(z.enum(['production', 'development', 'test'])),
    LIBRARY_ROOT: z.string().trim(),
    DATABASE_URL: z.string().trim(),
  })
  .transform(raw => ({
    NODE_ENV: raw.NODE_ENV,
    LIBRARY_ROOT: raw.LIBRARY_ROOT,
    DATABASE_URL: raw.DATABASE_URL,
    isDevelopment: raw.NODE_ENV !== 'production',
  }));

export type Config = z.infer<typeof envSchema>;

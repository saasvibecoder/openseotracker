import type { APIRoute } from 'astro';
import { getEnv } from '@/lib/runtime';

export const GET: APIRoute = async () => {
  const env = getEnv();
  return Response.json({
    status: 'ok',
    app: env.APP_ENV,
    time: new Date().toISOString(),
  });
};

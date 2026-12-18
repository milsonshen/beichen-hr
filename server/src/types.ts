import 'fastify';
import type { AuthContext } from './lib/util.js';

declare module 'fastify' {
  interface FastifyRequest {
    ctx: AuthContext;
  }
}
export {};

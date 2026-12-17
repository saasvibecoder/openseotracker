/// <reference types="astro/client" />
/// <reference types="@astrojs/cloudflare/types" />
/// <reference types="@cloudflare/workers-types" />

declare namespace App {
  interface Locals {
    principal: import('@/server/domain/principal').Principal | null;
  }
}

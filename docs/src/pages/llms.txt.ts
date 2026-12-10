import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { renderLlmsTxt } from "../lib/llms";

export const prerender = true;

export const GET: APIRoute = async ({ site }) => {
  const docs = await getCollection("docs", ({ data }) => import.meta.env.MODE !== "production" || !data.draft);
  const body = renderLlmsTxt(docs, { site, base: import.meta.env.BASE_URL });

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
};

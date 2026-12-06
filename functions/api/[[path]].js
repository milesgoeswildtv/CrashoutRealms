import { handleRequest } from "../../server/api.mjs";

export function onRequest({ request, env }) {
  return handleRequest(request, env);
}

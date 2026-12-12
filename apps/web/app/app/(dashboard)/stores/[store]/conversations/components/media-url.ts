import { getApiBaseUrl } from "@/lib/api-base-url";

/** A customer's kept audio or photo (API path from the message): the session's cookie reads it. */
export const mediaUrl = (path: string) => `${getApiBaseUrl()}${path}`;

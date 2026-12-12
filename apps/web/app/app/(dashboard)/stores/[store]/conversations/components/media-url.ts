import { getApiBaseUrl } from "@/lib/api-base-url";

/**
 * A kept audio, photo or document (API path from the message): the session's
 * cookie reads it. A file still on its way shows from the browser (`blob:`).
 */
export const mediaUrl = (path: string) => (path.startsWith("blob:") ? path : `${getApiBaseUrl()}${path}`);

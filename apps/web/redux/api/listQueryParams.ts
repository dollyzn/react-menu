export type StoreScopedListArg = {
  storeId: string;
  filters?: Record<string, string | string[] | undefined | null>;
  pagination?: { page?: number; pageSize?: number };
  sort?: string[];
  /** Also count each filter option (`meta.facets`): the table asks on its first page. */
  facets?: boolean;
};

/** Lista grande para selects / facetas (evita múltiplas requisições pequenas). */
export function storeListPrefetchArg(storeId: string): StoreScopedListArg {
  return { storeId, pagination: { page: 1, pageSize: 500 } };
}

/**
 * Monta URL com query string para listagens na API (Lucid: `page`, `perPage`, `sort`, filtros).
 * Arrays nos filtros viram chaves repetidas (`category_name=A&category_name=B`).
 */
export function buildStoreListUrl(
  storeId: string,
  resourcePath: string,
  input: Pick<StoreScopedListArg, "filters" | "pagination" | "sort" | "facets">
) {
  return buildListUrl(`stores/${storeId}/${resourcePath}`, input);
}

/** The same query string for a list outside a store (the admin's). */
export function buildListUrl(base: string, input: Pick<StoreScopedListArg, "filters" | "pagination" | "sort" | "facets">) {
  const usp = new URLSearchParams();
  if (input.filters) {
    for (const [rawKey, val] of Object.entries(input.filters)) {
      if (val === undefined || val === null || val === "") continue;
      const key = rawKey === "category.name" ? "category_name" : rawKey;
      if (Array.isArray(val)) {
        for (const v of val) usp.append(key, String(v));
      } else {
        usp.append(key, String(val));
      }
    }
  }
  if (input.pagination?.page !== undefined) {
    usp.set("page", String(input.pagination.page));
  }
  if (input.pagination?.pageSize !== undefined) {
    usp.set("perPage", String(input.pagination.pageSize));
  }
  if (input.facets) usp.set("facets", "1");
  if (input.sort?.length) {
    for (const s of input.sort) {
      usp.append("sort", s);
    }
  }
  const q = usp.toString();
  return q ? `${base}?${q}` : base;
}

import { isNotFound, notFound } from "@tanstack/react-router";

/**
 * Catalog, category and product route loaders use these helpers so a database outage or missing
 * database configuration renders a safe "unavailable" page with HTTP 200 instead of an unhandled 500.
 * Unknown slugs keep their normal 404 while the database is reachable, and malformed slugs are 404 too.
 */

export type CatalogUnavailable = { unavailable: true };

export function isCatalogUnavailable(data: unknown): data is CatalogUnavailable {
  return data != null && typeof data === "object" && (data as { unavailable?: unknown }).unavailable === true;
}

export const INVALID_CATALOG_ADDRESS_MESSAGE = "Invalid catalog address.";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error != null && typeof error === "object" && typeof (error as { message?: unknown }).message === "string") {
    return (error as { message: string }).message;
  }
  return "";
}

/** A slug that fails validation can never match a listing, so it is treated as not found. */
export function isInvalidCatalogAddressError(error: unknown): boolean {
  return errorMessage(error) === INVALID_CATALOG_ADDRESS_MESSAGE;
}

/** Runs a catalog list loader and returns a structured unavailable state if it fails. */
export async function loadCatalogListSafely<T extends object>(load: () => Promise<T>): Promise<(T & { unavailable?: false }) | CatalogUnavailable> {
  try {
    return await load();
  } catch (error) {
    if (isNotFound(error)) throw error;
    return { unavailable: true };
  }
}

/** Runs a slug loader. Not-found results and malformed slugs stay 404; any other failure is unavailable. */
export async function loadCatalogSlugSafely<T extends object>(load: () => Promise<T>): Promise<(T & { unavailable?: false }) | CatalogUnavailable> {
  try {
    return await load();
  } catch (error) {
    if (isNotFound(error)) throw error;
    if (isInvalidCatalogAddressError(error)) throw notFound();
    return { unavailable: true };
  }
}

/** Loader data for head() and metadata, or undefined when the catalog is unavailable. */
export function loadedCatalogData<T extends object>(data: T | CatalogUnavailable | undefined): Exclude<T, CatalogUnavailable> | undefined {
  if (!data || isCatalogUnavailable(data)) return undefined;
  return data as Exclude<T, CatalogUnavailable>;
}

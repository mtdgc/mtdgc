/**
 * Pure helpers for the /admin tablist keyboard navigation (WAI-ARIA tabs pattern, automatic activation).
 * Kept free of React and server imports so it can be unit-tested directly.
 */

export const ADMIN_TABS = ["overview", "catalog", "orders", "disputes", "support", "reviews", "verify", "payments", "suppliers", "audit"] as const;
export type AdminTab = (typeof ADMIN_TABS)[number];

export const ADMIN_TAB_LABELS: Record<AdminTab, string> = {
  overview: "Overview",
  catalog: "Catalog",
  orders: "Orders",
  disputes: "Disputes & refunds",
  support: "Support",
  reviews: "Reviews",
  verify: "Payments to verify",
  payments: "Payment settings",
  suppliers: "Suppliers & economics",
  audit: "Audit log",
};

export const adminTabId = (tab: AdminTab) => `admin-tab-${tab}`;
export const adminTabPanelId = (tab: AdminTab) => `admin-${tab}`;

/**
 * Returns the tab index to move to for a key press on a horizontal tablist, or null when the key is not handled.
 * ArrowRight and ArrowLeft wrap around; Home goes to the first tab and End to the last.
 */
export function nextAdminTabIndex(currentIndex: number, key: string, count: number = ADMIN_TABS.length): number | null {
  if (count <= 0) return null;
  const current = Math.min(Math.max(currentIndex, 0), count - 1);
  switch (key) {
    case "ArrowRight":
      return (current + 1) % count;
    case "ArrowLeft":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

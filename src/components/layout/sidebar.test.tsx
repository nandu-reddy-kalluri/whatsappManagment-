import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Sidebar, navSections } from "./sidebar";
import { hasMinRole, type AccountRole } from "@/lib/auth/roles";

// Mock next/navigation
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
}));

// Mock next-intl
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => {
    if (values?.count !== undefined) {
      return `${values.count} unread`;
    }
    return key;
  },
}));

// Mock hooks
const mockUseAuth = vi.fn();
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => mockUseAuth(),
}));

const mockTotalUnread = vi.fn();
vi.mock("@/hooks/use-total-unread", () => ({
  useTotalUnread: () => mockTotalUnread(),
}));

const mockUnreadNotifications = vi.fn();
vi.mock("@/hooks/use-unread-notifications", () => ({
  useUnreadNotifications: () => mockUnreadNotifications(),
}));

describe("Sidebar Navigation Inventory & Structure", () => {
  it("defines exactly 8 navigation sections", () => {
    expect(navSections).toHaveLength(8);
  });

  it("includes all 14 distinct platform routes across sections", () => {
    const allRoutes = navSections.flatMap((s) => s.items.map((i) => i.href));
    expect(allRoutes).toHaveLength(14);

    const expectedRoutes = [
      "/dashboard",
      "/models",
      "/agents",
      "/automations",
      "/flows",
      "/inbox",
      "/broadcasts",
      "/notifications",
      "/knowledge",
      "/contacts",
      "/pipelines",
      "/analytics",
      "/system",
      "/settings",
    ];

    for (const route of expectedRoutes) {
      expect(allRoutes).toContain(route);
    }
  });

  it("restricts /analytics and /system to admin minRole", () => {
    const analytics = navSections
      .flatMap((s) => s.items)
      .find((i) => i.href === "/analytics");
    const system = navSections
      .flatMap((s) => s.items)
      .find((i) => i.href === "/system");

    expect(analytics?.minRole).toBe("admin");
    expect(system?.minRole).toBe("admin");
  });

  it("filters routes appropriately based on user role", () => {
    const getVisibleRoutes = (role: AccountRole) =>
      navSections.flatMap((s) =>
        s.items
          .filter((i) => !i.minRole || hasMinRole(role, i.minRole))
          .map((i) => i.href),
      );

    const viewerRoutes = getVisibleRoutes("viewer");
    expect(viewerRoutes).not.toContain("/analytics");
    expect(viewerRoutes).not.toContain("/system");
    expect(viewerRoutes).toHaveLength(12);

    const agentRoutes = getVisibleRoutes("agent");
    expect(agentRoutes).not.toContain("/analytics");
    expect(agentRoutes).not.toContain("/system");
    expect(agentRoutes).toHaveLength(12);

    const adminRoutes = getVisibleRoutes("admin");
    expect(adminRoutes).toContain("/analytics");
    expect(adminRoutes).toContain("/system");
    expect(adminRoutes).toHaveLength(14);

    const ownerRoutes = getVisibleRoutes("owner");
    expect(ownerRoutes).toContain("/analytics");
    expect(ownerRoutes).toContain("/system");
    expect(ownerRoutes).toHaveLength(14);
  });
});

describe("Sidebar Component Rendering", () => {
  beforeEach(() => {
    mockTotalUnread.mockReturnValue(0);
    mockUnreadNotifications.mockReturnValue(0);
  });

  it("renders all 14 routes for admin user", () => {
    mockUseAuth.mockReturnValue({
      profile: { full_name: "Admin User", email: "admin@example.com" },
      profileLoading: false,
      account: { name: "Acme Corp" },
      accountRole: "admin",
      signOut: vi.fn(),
    });

    const html = renderToStaticMarkup(<Sidebar open={false} />);
    expect(html).toContain('href="/dashboard"');
    expect(html).toContain('href="/models"');
    expect(html).toContain('href="/agents"');
    expect(html).toContain('href="/automations"');
    expect(html).toContain('href="/flows"');
    expect(html).toContain('href="/inbox"');
    expect(html).toContain('href="/broadcasts"');
    expect(html).toContain('href="/notifications"');
    expect(html).toContain('href="/knowledge"');
    expect(html).toContain('href="/contacts"');
    expect(html).toContain('href="/pipelines"');
    expect(html).toContain('href="/analytics"');
    expect(html).toContain('href="/system"');
    expect(html).toContain('href="/settings"');
  });

  it("hides /analytics and /system for viewer user", () => {
    mockUseAuth.mockReturnValue({
      profile: { full_name: "Viewer User", email: "viewer@example.com" },
      profileLoading: false,
      account: { name: "Acme Corp" },
      accountRole: "viewer",
      signOut: vi.fn(),
    });

    const html = renderToStaticMarkup(<Sidebar open={false} />);
    expect(html).toContain('href="/dashboard"');
    expect(html).toContain('href="/models"');
    expect(html).not.toContain('href="/analytics"');
    expect(html).not.toContain('href="/system"');
  });

  it("displays unread notification counter badge when unreadNotifications > 0", () => {
    mockUseAuth.mockReturnValue({
      profile: { full_name: "User", email: "user@example.com" },
      profileLoading: false,
      account: { name: "Acme Corp" },
      accountRole: "admin",
      signOut: vi.fn(),
    });
    mockUnreadNotifications.mockReturnValue(7);

    const html = renderToStaticMarkup(<Sidebar open={false} />);
    expect(html).toContain("7");
    expect(html).toContain('aria-label="7 unread"');
  });
});


import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const server = await createServer({
  cacheDir: "/private/tmp/synapse-settings-page-tests",
  configFile: false,
  plugins: [react()],
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: "custom",
  logLevel: "error",
});
after(() => server.close());

const { SettingsView } = await server.ssrLoadModule("/src/components/SettingsView.tsx");
const { Sidebar } = await server.ssrLoadModule("/src/components/Sidebar.tsx");
const { TopHeader } = await server.ssrLoadModule("/src/components/TopHeader.tsx");
const { rememberedTab, rememberTab } = await server.ssrLoadModule("/src/utils/startupMemory.ts");

const baseProps = {
  openRouterKey: "sk-or-test-1234",
  onSaveKey() {},
  selectedModel: "anthropic/claude-sonnet-5.5",
  onSelectModel() {},
  theme: "light",
  onSetTheme() {},
  onExportBackup() {},
  onOpenMemory() {},
  askBeforeChanges: false,
  onAskBeforeChanges() {},
};

test("SettingsView renders a sectioned settings page for every section", () => {
  for (const section of ["ai", "general", "permissions", "automation", "connections", "data"]) {
    const html = renderToStaticMarkup(
      React.createElement(SettingsView, { ...baseProps, initialSection: section }),
    );
    assert.ok(html.includes('role="tablist"'), "renders section navigation tabs");
    assert.ok(html.includes(`id="settings-panel-${section}"`), `renders active panel for ${section}`);
  }

  const aiHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { ...baseProps, initialSection: "ai" }),
  );
  assert.ok(aiHtml.includes("AI Provider"));
  assert.ok(aiHtml.includes("AI Provider Key"));
  assert.ok(aiHtml.includes("Default Chat Model"));
  assert.ok(aiHtml.includes("Vision Model (Images)"));

  const generalHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { ...baseProps, initialSection: "general" }),
  );
  assert.ok(generalHtml.includes("Appearance"));
  assert.ok(generalHtml.includes("Assistant Memory"));

  const permsHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { ...baseProps, initialSection: "permissions" }),
  );
  assert.ok(permsHtml.includes("Permissions &amp; safety"));

  const dataHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { ...baseProps, initialSection: "data" }),
  );
  assert.ok(dataHtml.includes("Local Data Backup"));
});

test("Sidebar and TopHeader reflect the dedicated settings page", () => {
  const sidebarHtml = renderToStaticMarkup(
    React.createElement(Sidebar, {
      activeTab: "settings",
      setActiveTab() {},
      collapsed: false,
      onToggleCollapse() {},
      onNewChat() {},
      counts: { tasks: 0, notes: 0 },
    }),
  );
  assert.match(sidebarHtml, /class="sidebar-settings"[^>]*aria-current="page"/);

  const headerHtml = renderToStaticMarkup(
    React.createElement(TopHeader, {
      activeTab: "settings",
      onOpenGlobalSearch() {},
      theme: "light",
      onToggleTheme() {},
      onOpenAuth() {},
      onOpenNotifications() {},
    }),
  );
  assert.ok(headerHtml.includes("<strong>Settings</strong>"));
});

test("startupMemory persists the settings tab across reloads", () => {
  const store = new Map();
  const prev = globalThis.sessionStorage;
  globalThis.sessionStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  };
  try {
    rememberTab("settings");
    assert.equal(rememberedTab(), "settings");
  } finally {
    globalThis.sessionStorage = prev;
  }
});

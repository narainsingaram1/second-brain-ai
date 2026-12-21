import test from "node:test";
import assert from "node:assert/strict";
import {
  clampSplitRatio,
  getPaneLabel,
  normalizePaneTarget,
  paneTargetKey,
  resolvePaneAssignment,
  sanitizePaneTarget,
  smartCompanionTarget,
  SPLIT_DEFAULT_RATIO,
  SPLIT_MAX_RATIO,
  SPLIT_MIN_RATIO,
} from "../src/utils/splitScreen.ts";

test("clampSplitRatio bounds ratios and rejects non-finite numbers", () => {
  assert.equal(clampSplitRatio(50), 50);
  assert.equal(clampSplitRatio(5), SPLIT_MIN_RATIO);
  assert.equal(clampSplitRatio(95), SPLIT_MAX_RATIO);
  assert.equal(clampSplitRatio(Number.NaN), SPLIT_DEFAULT_RATIO);
  assert.equal(clampSplitRatio(33.34), 33.3);
});

test("normalizePaneTarget validates tabs, panels, health views, and aliases", () => {
  assert.deepEqual(normalizePaneTarget({ tab: "copilot" }), { tab: "home" });
  assert.deepEqual(normalizePaneTarget({ tab: "workspace-new" }), { tab: "workspaces" });
  assert.deepEqual(normalizePaneTarget({ tab: "invalid" }, { tab: "tasks" }), { tab: "tasks" });
  assert.deepEqual(
    normalizePaneTarget({
      tab: "workspace:w1",
      workspacePanel: "leetcode",
      healthView: "nutrition",
      noteId: "n1",
      courseId: "c1",
    }),
    {
      tab: "workspace:w1",
      workspacePanel: "leetcode",
      healthView: "nutrition",
      noteId: "n1",
      courseId: "c1",
    },
  );
  assert.deepEqual(
    normalizePaneTarget({ tab: "workspace:w1", workspacePanel: "bogus", healthView: "bogus" }),
    { tab: "workspace:w1" },
  );
});

test("smartCompanionTarget picks Chat alongside pages and Notes alongside Chat", () => {
  assert.deepEqual(smartCompanionTarget("home"), { tab: "knowledge" });
  assert.deepEqual(smartCompanionTarget("tasks"), { tab: "home" });
  assert.deepEqual(smartCompanionTarget("workspace:w1"), { tab: "home" });
  assert.deepEqual(smartCompanionTarget("home", { tab: "home" }), { tab: "knowledge" });
  assert.deepEqual(smartCompanionTarget("tasks", { tab: "knowledge", noteId: "n9" }), {
    tab: "knowledge",
    noteId: "n9",
  });
});

test("resolvePaneAssignment swaps panes instead of mounting two live Chat instances", () => {
  const swappedToLeft = resolvePaneAssignment(
    { tab: "knowledge", noteId: "n1" },
    { tab: "home" },
    0,
    { tab: "home" },
  );
  assert.deepEqual(swappedToLeft.primary, { tab: "home" });
  assert.deepEqual(swappedToLeft.secondary, { tab: "knowledge", noteId: "n1" });
  assert.equal(swappedToLeft.focused, 0);

  const swappedToRight = resolvePaneAssignment(
    { tab: "home" },
    { tab: "tasks" },
    1,
    { tab: "home" },
  );
  assert.deepEqual(swappedToRight.primary, { tab: "tasks" });
  assert.deepEqual(swappedToRight.secondary, { tab: "home" });
  assert.equal(swappedToRight.focused, 1);

  const normal = resolvePaneAssignment(
    { tab: "home" },
    { tab: "tasks" },
    1,
    { tab: "knowledge", noteId: "n2" },
  );
  assert.deepEqual(normal.primary, { tab: "home" });
  assert.deepEqual(normal.secondary, { tab: "knowledge", noteId: "n2" });
  assert.equal(normal.focused, 1);
});

test("sanitizePaneTarget drops deleted workspaces, notes, courses, and mismatched panels", () => {
  const state = {
    workspaces: [
      { id: "career-1", name: "Career", template: "career", color: "blue", createdAt: "", updatedAt: "" },
      { id: "health-1", name: "Health", template: "health", color: "green", createdAt: "", updatedAt: "" },
      { id: "acad-1", name: "School", template: "academic", color: "purple", createdAt: "", updatedAt: "" },
    ],
    knowledgeItems: [{ id: "n1", title: "Trees", subject: "Trees" }],
    noteFolders: [{ id: "f1", name: "CS" }],
    study: { courses: [{ id: "c1", workspaceId: "acad-1", name: "Algorithms", code: "CS 1332" }] },
  };

  assert.deepEqual(sanitizePaneTarget({ tab: "workspace:missing" }, state), { tab: "workspaces" });
  assert.deepEqual(sanitizePaneTarget({ tab: "knowledge", noteId: "deleted", folderId: "f1" }, state), {
    tab: "knowledge",
    folderId: "f1",
  });
  assert.deepEqual(sanitizePaneTarget({ tab: "knowledge", folderId: "deleted" }, state), {
    tab: "knowledge",
  });
  assert.deepEqual(
    sanitizePaneTarget({ tab: "workspace:acad-1", courseId: "deleted" }, state),
    { tab: "workspace:acad-1" },
  );
  assert.deepEqual(
    sanitizePaneTarget({ tab: "workspace:health-1", workspacePanel: "leetcode" }, state),
    { tab: "workspace:health-1", workspacePanel: "overview" },
  );
  assert.deepEqual(
    sanitizePaneTarget({ tab: "workspace:career-1", healthView: "nutrition" }, state),
    { tab: "workspace:career-1" },
  );
});

test("getPaneLabel formats pages, specific notes, and workspace sub-targets", () => {
  const state = {
    workspaces: [
      { id: "career-1", name: "Career", template: "career", color: "blue", createdAt: "", updatedAt: "" },
      { id: "health-1", name: "Health", template: "health", color: "green", createdAt: "", updatedAt: "" },
      { id: "acad-1", name: "Fall 2026", template: "academic", color: "purple", createdAt: "", updatedAt: "" },
    ],
    knowledgeItems: [{ id: "n1", title: "DP Cheatsheet", subject: "DP Cheatsheet" }],
    noteFolders: [{ id: "f1", name: "Algorithms" }],
    study: { courses: [{ id: "c1", workspaceId: "acad-1", name: "Data Structures", code: "CS 1332" }] },
  };

  assert.deepEqual(getPaneLabel({ tab: "home" }, state), { primary: "Chat" });
  assert.deepEqual(getPaneLabel({ tab: "tasks" }, state), { primary: "Tasks" });
  assert.deepEqual(getPaneLabel({ tab: "knowledge", noteId: "n1" }, state), {
    primary: "DP Cheatsheet",
    secondary: "Notes",
  });
  assert.deepEqual(getPaneLabel({ tab: "knowledge", folderId: "f1" }, state), {
    primary: "Algorithms",
    secondary: "Notes",
  });
  assert.deepEqual(getPaneLabel({ tab: "workspace:career-1", workspacePanel: "leetcode" }, state), {
    primary: "LeetCode",
    secondary: "Career",
  });
  assert.deepEqual(getPaneLabel({ tab: "workspace:health-1", healthView: "nutrition" }, state), {
    primary: "Nutrition",
    secondary: "Health",
  });
  assert.deepEqual(getPaneLabel({ tab: "workspace:acad-1", courseId: "c1" }, state), {
    primary: "CS 1332",
    secondary: "Fall 2026",
  });
  assert.equal(paneTargetKey({ tab: "copilot" }), "chat");
});

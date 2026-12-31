// The notes map and practice with made-up notes: http://127.0.0.1:1423/tests/fixtures/map.html (?big for 300 notes, ?dark,
// ?list starts on the list). No provider is contacted: questions are made up here, an answer with "right" in it is right,
// ?fail makes writing them fail and ?nocheck makes checking an answer fail.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { NotesWorkspace } from "../../src/components/NotesWorkspace";
import { ReviewDialogs, type HomeTool } from "../../src/components/review/ReviewDialogs";
import { PRACTICE_EVENT } from "../../src/utils/practice";
import type { BrainState, KnowledgeItem, NoteFolder } from "../../src/types";
import "../../src/index.css";
import "../../src/redesign.css";
import "../../src/academic.css";
import "../../src/workspaces.css";
import "../../src/pages.css";
import "../../src/forms.css";
import "../../src/iris-shell.css";
import "../../src/iris-pages.css";
import "../../src/mobile.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.has("dark"));
const at = "2026-12-20T10:00:00.000Z";
const reply = (content: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }] });
window.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
  await new Promise(r => setTimeout(r, 700));
  const body = String(init?.body || ""), limited = () => Response.json({ error: { message: "The provider is rate limiting requests. Try again in a minute." } }, { status: 429 });
  if (body.includes("You check practice questions")) return reply({ reviews: [] });
  if (body.includes("Grade a student's answer")) {
    if (params.has("nocheck")) return limited();
    const correct = /Student answer:[^"]*right/i.test(body);
    return reply({ correct, feedback: correct ? "You named the key idea." : "You said what it does, but not why it stays fast." });
  }
  if (!body.includes("You write practice for someone") || params.has("fail")) return limited();
  const text = JSON.parse(body).messages.map((m: { content: string }) => m.content).join("\n"), count = Number(/Write (\d+) questions/.exec(text)?.[1] || 5);
  const given = [...text.matchAll(/<note number="(\d+)" title="([^"]*)">\n([\s\S]*?)\n<\/note>/g)].map(m => ({ note: Number(m[1]), title: m[2], quote: m[3].split(". ")[0] }));
  const make = [
    (n: string) => ({ kind: "blank", prompt: `In ${n}, the cost of a lookup depends mostly on the ____ of the structure.`, answer: "height", accept: ["depth"], explanation: "Each step moves one level down." }),
    (n: string) => ({ kind: "short", prompt: `Why does ${n} stay fast as the data grows?`, answer: "Each step rules out a large share of what is left, so the number of steps grows slowly.", explanation: "Halving $n$ repeatedly takes $\\log_2 n$ steps." }),
    (n: string) => ({ kind: "problem", prompt: `${n}: how many comparisons does this take in the worst case?`, exhibit: "| level | nodes |\n| --- | --- |\n| 0 | 1 |\n| 1 | 2 |\n| 2 | 4 |", answer: "3", accept: ["3", "three"], explanation: "One comparison per level, and there are three levels." }),
    (n: string) => ({ kind: "mistake", prompt: `Find the mistake in this code about ${n} and correct it.`, exhibit: "```c\nint find(Node *n, int key) {\n  if (n->key == key) return 1;\n  return find(key < n->key ? n->left : n->right, key);\n}\n```", answer: "It never checks for an empty tree. Add `if (!n) return 0;` first.", explanation: "Searching for a missing key follows a null pointer." })];
  return reply({ questions: Array.from({ length: count }, (_, i) => ({ ...make[i % 4](given[i % given.length].title), note: given[i % given.length].note, quote: given[i % given.length].quote })) });
};
const folder = (id: string, name: string, parentId: string | null, color: NoteFolder["color"], workspaceId?: string): NoteFolder => ({ id, name, parentId, color, createdAt: at, ...(workspaceId ? { workspaceId } : {}) });
const folders = [folder("school", "Academic", null, "purple", "ws"), folder("dsa", "CS 1332", "school", "blue"), folder("sys", "CS 2200", "school", "emerald"), folder("lin", "MATH 1554", "school", "amber"), folder("prep", "Interview prep", null, "rose")];
const note = (id: string, title: string, folderId: string | null, content: string, extra: Partial<KnowledgeItem> = {}): KnowledgeItem =>
  ({ id, title, subject: title, content, summary: "", folderId, tags: [], status: "Synthesized", startDate: "2026-12-01", endDate: "2026-12-01", createdAt: at, updatedAt: at, ...extra });
const related = (id: string, kind: "extends" | "contradicts" | "related" | "repeats", why: string): Partial<KnowledgeItem> => ({ filing: { at, status: "applied", tags: [], related: [{ id, kind, why }] } });
const notes: KnowledgeItem[] = [
  note("hash", "Hash tables", "dsa", "A hash function maps keys to buckets. Collisions are handled by chaining or by open addressing with linear probing. Keep the load factor low and resize the backing array.", { tags: ["exam"] }),
  note("probe", "Open addressing and probing", "dsa", "Linear probing walks the backing array after collisions. Quadratic probing spreads out clusters. The load factor decides when to resize buckets and rehash keys."),
  note("bst", "Binary search trees", "dsa", "Every left child is smaller than its parent and every right child is larger. Search, insert and remove follow one path, so cost depends on the height."),
  note("avl", "AVL rotations", "dsa", "An AVL tree is a [[Binary search trees]] that keeps itself balanced.\n\nRotate left when the balance factor drops below minus one, and right when it is above one.", { tags: ["exam"] }),
  note("heap", "Heaps and priority queues", "dsa", "A binary heap keeps the smallest element at the root. Insert bubbles up and remove bubbles down. It backs a priority queue."),
  note("dij", "Dijkstra's shortest paths", "dsa", "Visit the closest unvisited vertex next, using a [[Heaps and priority queues]] to find it. Relax each edge weight. It fails on negative weights.", { tags: ["exam"] }),
  note("dp", "Dynamic programming patterns", "dsa", "Memoization stores the answers to overlapping subproblems. Tabulation fills them in bottom up."),
  note("sched", "Process scheduling", "sys", "The scheduler picks the next process from the ready queue. Shortest job first needs a priority queue. Round robin gives each process a time slice.", related("heap", "extends", "The ready queue for shortest job first is a priority queue, which a heap implements.")),
  note("vm", "Virtual memory", "sys", "Each process sees its own address space. The page table maps virtual pages to physical frames, and a page fault loads a missing page from disk."),
  note("tlb", "Page tables and the TLB", "sys", "The TLB caches recent page table entries so most virtual addresses translate without a memory access. A miss walks the page table to find the physical frame."),
  note("cache", "Cache design", "sys", "Direct mapped, set associative and fully associative caches trade speed for conflict misses. Write back delays memory writes."),
  note("eig", "Eigenvalues", "lin", "Solve det(A minus lambda I) equals zero for the characteristic polynomial. Each eigenvalue has an eigenspace of eigenvectors."),
  note("det", "Determinants", "lin", "Expand along a row by cofactors. The determinant is zero exactly when the matrix is singular. It is the product of the eigenvalues, see [[Eigenvalues]]."),
  note("ls", "Least squares", "lin", "Project the target onto the column space to get the closest solution. Solve the normal equations."),
  note("m1", "MATH 1554 formula sheet", "school", "Every formula for the final in one place."),
  note("beh", "Behavioral stories", "prep", "Three stories using situation, task, action and result: the hackathon, the group project and the outage."),
  note("bigo", "Which structure to pick", "prep", "Hash table lookup is always constant time, so prefer it over a balanced tree.", related("hash", "contradicts", "This says lookup is always constant. Your Hash tables note says it slows down with collisions.")),
  note("idea", "Startup idea", null, "An app that turns lectures into practice problems. See @[Finish heap homework](synapse://task/t1)."),
];
if (params.has("big")) for (let i = 0; i < 280; i++) {
  const f = `big${i % 14}`;
  if (i < 14) folders.push(folder(f, `Course ${i + 1}`, null, "slate"));
  notes.push(note(`b${i}`, `Lecture ${i + 1}: topic ${i % 23}`, f, `topic${i % 23} subject${i % 31} idea${i % 7} covers alpha${i % 23} beta${i % 23} gamma${i % 23} delta${i % 31} words${i} extra${i * 3} more${i * 7}`));
}
// A few were written this week.
for (const id of ["heap", "avl", "tlb", "eig", "idea"]) Object.assign(notes.find(n => n.id === id)!, { updatedAt: new Date().toISOString() });
const initial = { openRouterKey: "fixture-only", selectedModel: "fixture/model", userId: "fixture", tasks: [{ id: "t1", title: "Finish heap homework", description: "Uses [[Heaps and priority queues]]", dueDate: "2026-12-30", priority: "high", section: "Academic", status: "not_started", completed: false }], goals: [], habits: [], events: [],
  journalEntries: [], knowledgeItems: notes, noteFolders: folders, trackerItems: [], workspaces: [{ id: "ws", name: "Academic", description: "", template: "academic", color: "purple", notes: "", createdAt: at }], sections: ["Academic"], subsections: { Academic: ["General"] }, chatHistory: [], theme: "light",
  study: { courses: [{ id: "c1", workspaceId: "ws", code: "CS 1332", name: "Data Structures", createdAt: at, updatedAt: at }, { id: "c2", workspaceId: "ws", code: "CS 2200", name: "Systems and Networks", createdAt: at, updatedAt: at }], folders: [], documents: [], decks: [], quizzes: [] } } as unknown as BrainState;

function Fixture() {
  const [state, setState] = useState(initial);
  const [map, setMap] = useState<string | null>(params.has("list") ? null : params.get("focus") ?? "");
  const [tool, setTool] = useState<HomeTool | null>(null);
  useEffect(() => { const open = (e: Event) => setTool({ practice: (e as CustomEvent).detail }); window.addEventListener(PRACTICE_EVENT, open); return () => window.removeEventListener(PRACTICE_EVENT, open); }, []);
  Object.assign(window, { fixtureState: state, showOnMap: setMap });
  return <div className="workspace-page" style={{ padding: 20 }}>
    <NotesWorkspace items={state.knowledgeItems} folders={state.noteFolders!} workspaces={state.workspaces} brainState={state} initialMap={map} onMapLeft={() => setMap(null)}
      onSaveNote={n => setState(s => ({ ...s, knowledgeItems: s.knowledgeItems.some(x => x.id === n.id) ? s.knowledgeItems.map(x => (x.id === n.id ? n : x)) : [n, ...s.knowledgeItems] }))}
      onDeleteNote={id => setState(s => ({ ...s, knowledgeItems: s.knowledgeItems.filter(n => n.id !== id) }))} onSaveFolder={() => {}} onDeleteFolder={() => {}} openRouterKey={state.openRouterKey} selectedModel={state.selectedModel} />
    <button type="button" style={{ position: "fixed", left: 4, bottom: 4, fontSize: 11 }} onClick={() => setTool("review")}>Daily review</button>
    {tool && <ReviewDialogs open={tool} setOpen={setTool} state={state} onChange={setState} />}
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);

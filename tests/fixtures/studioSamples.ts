/** One file of each kind, using every feature the exporters handle. */
export const SAMPLES = {
  document: { kind: "document", title: "Hash tables study guide", content: `# Hash tables study guide

A hash table finds a value from its key in about the same time however many items it holds. This guide covers how that works, when it breaks down, and what the exam tends to ask.

## How a lookup works

1. The **hash function** turns the key into a number.
2. That number, modulo the table size, picks a *bucket*.
3. The bucket is searched for the exact key.
   - Usually it holds one item.
   - After a collision it holds several.

The bucket index is $i = h(k) \\bmod m$, where $m$ is the number of buckets.

$$
E[\\text{probes}] = \\frac{1}{2}\\left(1 + \\frac{1}{1 - \\alpha}\\right)
$$

## Two ways to handle collisions

| Method | Extra memory | Worst case | Good when |
|---|---:|:---:|---|
| Chaining | A pointer per item | O(n) | Deletes are common |
| Open addressing | None | O(n) | Memory is tight |

> Load factor matters more than the method. Past about 0.7, open addressing slows down sharply.

\`\`\`chart
type: line
title: Average probes by load factor
Load,Chaining,Linear probing
0.1,1.05,1.06
0.3,1.15,1.21
0.5,1.25,1.5
0.7,1.35,2.17
0.9,1.45,5.5
\`\`\`

## In code

\`\`\`python
def put(table, key, value):
    bucket = table[hash(key) % len(table)]
    for pair in bucket:
        if pair[0] == key:
            pair[1] = value
            return
    bucket.append([key, value])
\`\`\`

\`\`\`mermaid
flowchart LR
  K[Key] --> H[Hash function] --> B[Bucket] --> V[Value]
\`\`\`

## Before the exam

- [x] Trace three inserts by hand
- [ ] Explain why the table resizes
- [ ] Practice with [the visualizer](https://example.com/hash)

---

### One last thing

Amortized cost covers the occasional resize: most inserts are cheap, one in a while copies everything.
` },
  sheet: { kind: "sheet", title: "Fall semester budget", content: `=== Budget ===
Category,Planned,Actual,Difference,Share %
Rent,$2400,$2400,=B2-C2,=C2/SUM(C$2:C$6)
Groceries,$900,$1042.50,=B3-C3,=C3/SUM(C$2:C$6)
Transport,$240,$180,=B4-C4,=C4/SUM(C$2:C$6)
Books,$350,$289.99,=B5-C5,=C5/SUM(C$2:C$6)
Fun,$400,$515,=B6-C6,=C6/SUM(C$2:C$6)
Total,=SUM(B2:B6),=SUM(C2:C6),=B7-C7,

=== Income ===
Source,Start,Monthly,Months,Total
Campus job,2026-08-20,$620,4,=C2*D2
Scholarship,2026-09-01,$350,4,=C3*D3
Total,,,,=SUM(E2:E3)
"Left over",,,,=E4-Budget!C7` },
  slides: { kind: "slides", title: "Why hash tables win", theme: "paper", content: `# Why hash tables win

Constant-time lookup, and what it costs

---

## Three ideas carry the whole structure

- A function turns any key into a number
- The number picks a bucket
- Collisions are expected, so every table plans for them

Notes: Ask the room who has used a dictionary in Python.

---

## The payoff at a million items

**1** probe on average with hashing
**20** comparisons with binary search
**500k** comparisons with a plain scan

---

## Probing slows down past 70% full

\`\`\`chart
type: bar
title: Average probes
Load,Chaining,Linear probing
0.5,1.25,1.5
0.7,1.35,2.17
0.9,1.45,5.5
\`\`\`

---

> Trade a little empty space for a lot of time.

---

## Choosing a method

| Method | Memory | Good when |
|---|---|---|
| Chaining | More | Deletes are common |
| Open addressing | Less | Memory is tight |` },
  page: { kind: "page", title: "Bucket explorer", content: `<!doctype html><html><head><meta charset="utf-8"><style>body{font:18px/1.5 system-ui;margin:0;padding:2rem;background:#f4f1ea;color:#22303c}button{font:inherit;padding:.5rem 1rem}.b{display:flex;gap:6px;margin:1rem 0}.b span{width:44px;height:44px;border:2px solid #22303c;display:grid;place-items:center}</style></head><body><h1>Bucket explorer</h1><button id="add">Add a key</button><div class="b" id="b"></div><p id="net">checking</p><script>
const counts=Array(8).fill(0),b=document.getElementById('b');const draw=()=>b.innerHTML=counts.map(c=>'<span>'+c+'</span>').join('');draw();
document.getElementById('add').onclick=()=>{counts[Math.floor(Math.random()*8)]++;draw()};
let escaped='parent blocked';try{escaped=String(parent.parent.document.title)}catch(e){}
let store='storage blocked';try{localStorage.x=1;store='storage open'}catch(e){}
fetch('https://example.com/').then(()=>'network open',()=>'network blocked').then(n=>{document.getElementById('net').textContent=[escaped,store,n].join(', ')});
</script></body></html>` },
  code: { kind: "code", title: "Probe simulation", language: "python", content: `import random
import matplotlib.pyplot as plt

def probes(load, size=2000):
    table, total = [False] * size, 0
    for _ in range(int(size * load)):
        i, n = random.randrange(size), 1
        while table[i]:
            i, n = (i + 1) % size, n + 1
        table[i] = True
        total += n
    return total / int(size * load)

loads = [0.1, 0.3, 0.5, 0.7, 0.9]
results = [probes(l) for l in loads]
for l, r in zip(loads, results):
    print(f"{l:.0%} full: {r:.2f} probes")
plt.plot(loads, results, marker="o")
plt.xlabel("Load factor"); plt.ylabel("Average probes")
plt.show()` },
};

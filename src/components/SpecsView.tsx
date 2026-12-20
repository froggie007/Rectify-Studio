import { useState } from 'react';
import {
  AGENT_ORDER,
  AGENT_SPECS,
  HANDOFF_ENVELOPE_SCHEMA,
} from '../../shared/specs.ts';
import type { AgentId } from '../../shared/specs.ts';
import { BUILT_IN_EVALS } from '../../shared/evals.ts';
import { CodeBlock, CopyButton, JsonViewer } from './JsonViewer.tsx';

type SpecSection = 'envelope' | AgentId | 'backend' | 'fastapi' | 'tools' | 'deploy' | 'reconcile';

const BACKEND_SNIPPET = `import { GoogleGenAI } from '@google/genai';
import { validateAgentOutput, verifyPublishGate } from './shared/validator';
import { AGENT_SPECS } from './shared/specs';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// 1. Keep system_instruction identical; pass runtime inputs as user message JSON.
// 2. Map google_search/url_context (Build mode) to web_search/fetch_url (production).
const productionSearchTools = [
  { type: 'function', name: 'web_search', description: 'Search the web', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { type: 'function', name: 'fetch_url', description: 'Fetch page text as untrusted data', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
];

// 3. Treat every JSON output as untrusted until validated; reject and retry on failure.
export async function runValidatedAgent(agentId: 'orchestrator' | 'search_process' | 'content_rectify', runtimeInput: Record<string, unknown>) {
  const spec = AGENT_SPECS[agentId];
  let lastErrors: string[] = [];

  for (let attempt = 1; attempt <= 3; attempt++) {
    const input = attempt === 1
      ? JSON.stringify(runtimeInput)
      : JSON.stringify(runtimeInput) + '\\nFix schema errors: ' + lastErrors.join('; ');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: spec.systemInstruction,
      input,
      tools: agentId === 'search_process' ? productionSearchTools : undefined,
      response_format: { type: 'text', mime_type: 'application/json' },
      store: false,
    });

    try {
      const parsed = JSON.parse(interaction.output_text ?? '');
      const check = validateAgentOutput(agentId, parsed);
      if (check.valid) return parsed;
      lastErrors = check.errors.map((e) => \`\${e.path}: \${e.message}\`);
    } catch {
      lastErrors = ['Invalid JSON syntax'];
    }
  }
  throw new Error('Agent output failed strict schema validation after retries.');
}

// 4. Enforce requires_approval and citation provenance in code before any publish path.
export function assertCanPublish(action: any, approvedByHuman: boolean, searchReport: any) {
  const gate = verifyPublishGate({ action, approved: approvedByHuman, searchReport });
  if (!gate.allowed) {
    throw new Error(gate.reasons.join(' '));
  }
  return gate.dryRunPayload;
}`;

const FASTAPI_BACKEND_CODE = `# app/main.py
import asyncio, json, uuid
from datetime import datetime, timezone
from typing import Any, Literal, Optional
from fastapi import FastAPI, HTTPException, Depends
from pydantic import BaseModel, Field, ValidationError

app = FastAPI()
MAX_TURNS = 6


# ---------- Schemas (mirror AI Studio structured outputs) ----------
class HandoffContext(BaseModel):
    target_domain: Optional[str] = None
    queries: list[str] = Field(default_factory=list)
    constraints: list[str] = Field(default_factory=list)


class Handoff(BaseModel):
    handoff_id: str
    from_agent: Literal["orchestrator", "search_process", "content_rectify"]
    to_agent: Literal["search_process", "content_rectify", "none"]
    task: str
    context: HandoffContext
    expected_output: Literal["search_report", "rectification_plan", "clarification"]
    requires_approval: bool


class OrchestratorOut(BaseModel):
    decision: Literal["dispatch_search_process", "dispatch_content_rectify", "clarify", "complete"]
    handoff: Optional[Handoff] = None
    clarifying_questions: list[str] = Field(default_factory=list)
    summary: str
    rationale: str


class Finding(BaseModel):
    claim: str
    source_url: str
    quote: str
    confidence: Literal["high", "medium", "low"]


class SearchReport(BaseModel):
    status: Literal["ok", "partial", "blocked", "needs_clarification"]
    findings: list[Finding] = Field(default_factory=list)
    summary: str
    recommended_next: Literal["none", "dispatch_content_rectify", "clarify"]
    notes: Optional[str] = None


class RectifyAction(BaseModel):
    action: Literal["create_post", "rectify_claim", "update_schema", "no_op"]
    target_url: Optional[str] = None
    title: Optional[str] = None
    content: Optional[str] = None
    rationale: str
    citations: list[str]
    requires_approval: bool


class RectifyPlan(BaseModel):
    status: Literal["ok", "needs_input", "blocked"]
    actions: list[RectifyAction] = Field(default_factory=list)
    recommended_search_queries: list[str] = Field(default_factory=list)
    summary: str


# ---------- LLM call abstraction (provider-agnostic) ----------
async def call_llm(system: str, user_payload: dict, schema: type[BaseModel]) -> BaseModel:
    """Replace with your external provider call.
    Must return the model's raw JSON text. Retries once on validation failure,
    feeding the validation error back to the model.
    """
    last_err = None
    for attempt in range(2):
        raw = await _provider_call(system, user_payload, schema, last_err)
        try:
            return schema.model_validate_json(raw)
        except ValidationError as e:
            last_err = str(e)
    raise HTTPException(502, f"model output failed validation: {last_err}")


async def _provider_call(system, user_payload, schema, last_err):
    # Wire your external call here. Example shape:
    # resp = await client.generate(system=system,
    #     user=json.dumps(user_payload),
    #     response_schema=schema.model_json_schema())
    # return resp.text
    raise NotImplementedError


# ---------- Single-writer SQLite queue ----------
_write_q: asyncio.Queue = asyncio.Queue()


async def db_writer():
    import aiosqlite
    conn = await aiosqlite.connect("app.db")
    await conn.execute("PRAGMA journal_mode=WAL")
    await conn.execute("""CREATE TABLE IF NOT EXISTS audit (
        id TEXT PRIMARY KEY, ts TEXT, user_id TEXT, agent TEXT,
        decision TEXT, payload TEXT, status TEXT)""")
    await conn.execute("""CREATE TABLE IF NOT EXISTS pending_actions (
        id TEXT PRIMARY KEY, ts TEXT, user_id TEXT, plan_id TEXT,
        action TEXT, target_url TEXT, content TEXT, citations TEXT,
        status TEXT DEFAULT 'pending_approval')""")
    await conn.commit()
    while True:
        sql, params = await _write_q.get()
        try:
            await conn.execute(sql, params)
            await conn.commit()
        finally:
            _write_q.task_done()


@app.on_event("startup")
async def _startup():
    asyncio.create_task(db_writer())


async def audit(user_id: str, agent: str, decision: str, payload: dict, status: str = "ok"):
    await _write_q.put((
        "INSERT INTO audit VALUES (?,?,?,?,?,?,?)",
        (str(uuid.uuid4()), datetime.now(timezone.utc).isoformat(),
         user_id, agent, decision, json.dumps(payload), status),
    ))


# ---------- Orchestration loop ----------
ORCH_SYSTEM = """<paste Orchestrator system instruction from AI Studio>"""
SEARCH_SYSTEM = """<paste Search/Process system instruction from AI Studio>"""
RECTIFY_SYSTEM = """<paste Content-Rectify system instruction from AI Studio>"""


class TurnRequest(BaseModel):
    user_id: str
    user_request: str
    credential_mode: Literal["server_key", "byok", "none"]
    target_domain: Optional[str] = None
    prior_result: Optional[dict] = None


@app.post("/api/turn")
async def turn(req: TurnRequest):
    prior = req.prior_result
    for _ in range(MAX_TURNS):
        orch_in = {
            "user_request": req.user_request,
            "credential_mode": req.credential_mode,
            "prior_result": prior,
            "target_domain": req.target_domain,
        }
        orch = await call_llm(ORCH_SYSTEM, orch_in, OrchestratorOut)
        await audit(req.user_id, "orchestrator", orch.decision, orch_in)
        if orch.decision in ("clarify", "complete"):
            return {
                "decision": orch.decision,
                "summary": orch.summary,
                "clarifying_questions": orch.clarifying_questions,
            }
        if orch.decision == "dispatch_search_process":
            search_in = {"handoff": orch.handoff.model_dump()}
            report = await call_llm(SEARCH_SYSTEM, search_in, SearchReport)
            await audit(req.user_id, "search_process", report.status, search_in)
            prior = report.model_dump()
            if report.status == "blocked":
                return {"decision": "blocked", "summary": report.summary}
            continue
        if orch.decision == "dispatch_content_rectify":
            # CODE-LEVEL APPROVAL GATE: never trust model's requires_approval
            if prior is None or not prior.get("findings"):
                return {"decision": "blocked", "summary": "No findings to rectify from."}
            rect_in = {"handoff": orch.handoff.model_dump(), "search_report": prior}
            plan = await call_llm(RECTIFY_SYSTEM, rect_in, RectifyPlan)
            await audit(req.user_id, "content_rectify", plan.status, rect_in)
            plan_id = str(uuid.uuid4())
            stored = []
            for a in plan.actions:
                if a.action == "no_op":
                    continue
                # Force approval regardless of what the model said
                a.requires_approval = True
                action_id = str(uuid.uuid4())
                await _write_q.put((
                    "INSERT INTO pending_actions VALUES (?,?,?,?,?,?,?,?,?)",
                    (action_id, datetime.now(timezone.utc).isoformat(),
                     req.user_id, plan_id, a.action, a.target_url,
                     a.content, json.dumps(a.citations), "pending_approval"),
                ))
                stored.append({"action_id": action_id, **a.model_dump()})
            return {
                "decision": "pending_approval",
                "plan_id": plan_id,
                "summary": plan.summary,
                "actions": stored,
            }
    return {"decision": "blocked", "summary": "max turns exceeded"}


# ---------- Approval endpoint ----------
class Approval(BaseModel):
    user_id: str
    action_id: str
    approve: bool


@app.post("/api/approve")
async def approve(req: Approval):
    # Only your own publish code ever runs from here.
    await _write_q.put((
        "UPDATE pending_actions SET status=? WHERE id=? AND user_id=?",
        ("approved" if req.approve else "rejected", req.action_id, req.user_id),
    ))
    await audit(req.user_id, "approval", "approve" if req.approve else "reject",
                {"action_id": req.action_id})
    return {"ok": True}`;

const PLAYWRIGHT_TOOLS_CODE = `# app/tools.py
import asyncio, ipaddress, json, re, socket
from urllib.parse import urlparse, quote_plus
from playwright.async_api import async_playwright, TimeoutError as PWTimeout

PLAYWRIGHT_TIMEOUT_MS = 15_000
MAX_TEXT_CHARS = 8_000
SEARX_URL = "http://searxng:8080"   # your self-hosted SearxNG container
USER_AGENT = "Mozilla/5.0 (compatible; AEOBot/1.0)"


# ---------- SSRF guard ----------
_BLOCKED_NETS = [
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),   # includes 169.254.169.254 metadata
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
]


class SSRFBlocked(Exception):
    pass


async def _assert_safe_url(url: str) -> None:
    p = urlparse(url)
    if p.scheme not in ("http", "https"):
        raise SSRFBlocked(f"scheme not allowed: {p.scheme}")
    if not p.hostname:
        raise SSRFBlocked("no host")
    try:
        infos = await asyncio.get_event_loop().getaddrinfo(
            p.hostname, None, proto=socket.IPPROTO_TCP
        )
    except socket.gaierror as e:
        raise SSRFBlocked(f"dns resolution failed: {e}")
    for _, _, _, _, sockaddr in infos:
        ip = ipaddress.ip_address(sockaddr[0])
        if any(ip in net for net in _BLOCKED_NETS):
            raise SSRFBlocked(f"resolved to blocked IP: {ip}")


# ---------- Search (via self-hosted SearxNG) ----------
async def web_search(query: str, k: int = 8) -> list[dict]:
    """Query SearxNG's JSON API. Returns [{title, url, snippet}]."""
    import httpx
    async with httpx.AsyncClient(timeout=15.0) as client:
        r = await client.get(
            f"{SEARX_URL}/search",
            params={"q": query, "format": "json"},
            headers={"User-Agent": USER_AGENT},
        )
        r.raise_for_status()
        data = r.json()
    results = []
    for item in data.get("results", [])[:k]:
        url = item.get("url")
        if not url:
            continue
        try:
            await _assert_safe_url(url)
        except SSRFBlocked:
            continue   # drop silently; note in result if you want
        results.append({
            "title": (item.get("title") or "").strip(),
            "url": url,
            "snippet": (item.get("content") or "").strip()[:400],
        })
    return results


# ---------- Fetch (via Playwright) ----------
_TEXT_JS = """() => {
  const kill = ['script','style','noscript','iframe','svg','nav','footer','header'];
  kill.forEach(t => document.querySelectorAll(t).forEach(e => e.remove()));
  const body = document.body;
  return body ? body.innerText : '';
}"""


async def fetch_url(url: str) -> dict:
    """Fetch a URL in Playwright, return {url, title, text, status}."""
    try:
        await _assert_safe_url(url)
    except SSRFBlocked as e:
        return {"url": url, "error": f"blocked: {e}", "status": 0}
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        try:
            ctx = await browser.new_context(
                user_agent=USER_AGENT,
                java_script_enabled=True,
                service_workers="block",
            )
            page = await ctx.new_page()
            # Block subresources to private hosts too
            async def _route(route):
                try:
                    await _assert_safe_url(route.request.url)
                    await route.continue_()
                except SSRFBlocked:
                    await route.abort()
            await page.route("**/*", _route)
            resp = await page.goto(url, timeout=PLAYWRIGHT_TIMEOUT_MS,
                                  wait_until="domcontentloaded")
            status = resp.status if resp else 0
            # give JS a beat to settle, then extract text
            try:
                await page.wait_for_load_state("networkidle", timeout=5_000)
            except PWTimeout:
                pass
            title = await page.title()
            text = await page.evaluate(_TEXT_JS)
            text = re.sub(r"\\n{3,}", "\\n\\n", text).strip()[:MAX_TEXT_CHARS]
            return {"url": url, "title": title, "text": text, "status": status}
        except PWTimeout:
            return {"url": url, "error": "timeout", "status": 0}
        except Exception as e:
            return {"url": url, "error": str(e)[:200], "status": 0}
        finally:
            await browser.close()`;

const TOOL_LOOP_CODE = `# app/llm.py
import json
from typing import Any
from app.tools import web_search, fetch_url

TOOLS_FOR_SEARCH = [
    {
        "name": "web_search",
        "description": "Search the web. Returns a list of {title,url,snippet}.",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "k": {"type": "integer", "default": 8, "maximum": 10},
            },
            "required": ["query"],
        },
    },
    {
        "name": "fetch_url",
        "description": "Fetch a page and return its visible text (truncated).",
        "parameters": {
            "type": "object",
            "properties": {"url": {"type": "string"}},
            "required": ["url"],
        },
    },
]


async def _dispatch_tool(name: str, args: dict) -> Any:
    if name == "web_search":
        return await web_search(args["query"], args.get("k", 8))
    if name == "fetch_url":
        return await fetch_url(args["url"])
    return {"error": f"unknown tool {name}"}


async def _provider_call(system, user_payload, schema, last_err):
    """Runs the model with tool-use, then returns final JSON as a string
    conforming to \`schema\`. Only the Search/Process agent gets tools."""
    tools = TOOLS_FOR_SEARCH if "Search and Process specialist" in system else None
    messages = [{"role": "user", "content": json.dumps(user_payload)}]
    if last_err:
        messages.append({
            "role": "user",
            "content": f"Your previous output failed validation: {last_err}. Return valid JSON.",
        })
    MAX_TOOL_TURNS = 8
    for _ in range(MAX_TOOL_TURNS):
        resp = await client.generate(
            system=system,
            messages=messages,
            tools=tools,
            response_schema=schema.model_json_schema(),
            tool_choice="auto" if tools else "none",
        )
        if resp.tool_calls:
            messages.append(resp.as_assistant_message())
            for tc in resp.tool_calls:
                result = await _dispatch_tool(tc.name, tc.arguments)
                messages.append({
                    "role": "tool",
                    "tool_call_id": tc.id,
                    "name": tc.name,
                    "content": json.dumps(result)[:20_000],
                })
            continue
        return resp.text
    # Ran out of tool turns: force a final answer without tools
    resp = await client.generate(
        system=system,
        messages=messages + [{
            "role": "user",
            "content": "Tool budget exhausted. Return your final JSON now.",
        }],
        tools=None,
        response_schema=schema.model_json_schema(),
    )
    return resp.text`;

const PWA_MANIFEST_CODE = `{
  "name": "AEO Agent",
  "short_name": "AEO",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#0b1020",
  "theme_color": "#0b1020",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable" }
  ]
}`;

const PWA_SW_CODE = `const SHELL = "aeo-shell-v1";
const ASSETS = ["/", "/app.js", "/style.css", "/manifest.webmanifest"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Never cache API calls; they are user-specific and live.
  if (url.pathname.startsWith("/api/")) return;
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request))
  );
});`;

const PWA_HTML_CODE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <meta name="theme-color" content="#0b1020" />
  <title>AEO Agent</title>
  <link rel="stylesheet" href="/style.css" />
</head>
<body>
  <main>
    <header>
      <h1>AEO Agent</h1>
      <span id="auth-badge"></span>
    </header>
    <form id="turn-form">
      <label for="domain">Target domain</label>
      <input id="domain" name="domain" placeholder="example.com" />
      <label for="request">What do you want the agent to do?</label>
      <textarea id="request" name="request" rows="4" required
        placeholder="Check what AI engines say about our pricing page and fix any mismatch."></textarea>
      <label for="cred">Credential mode</label>
      <select id="cred" name="cred">
        <option value="server_key">Server key (default)</option>
        <option value="byok">Use my own API key</option>
      </select>
      <button id="submit" type="submit">Run</button>
    </form>
    <section id="status" hidden></section>
    <section id="clarify" hidden></section>
    <section id="approval" hidden>
      <h2>Pending approval</h2>
      <p id="approval-summary"></p>
      <div id="approval-list"></div>
      <div class="approval-actions">
        <button id="approve-all">Approve all</button>
        <button id="reject-all" class="danger">Reject all</button>
      </div>
    </section>
    <section id="result" hidden>
      <h2>Result</h2>
      <pre id="result-body"></pre>
    </section>
  </main>
  <script src="/app.js"></script>
</body>
</html>`;

const PWA_APP_JS_CODE = `const $ = (id) => document.getElementById(id);
const state = { actions: [] };
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () =>
    navigator.serviceWorker.register("/sw.js")
  );
}
function setStatus(text, kind = "info") {
  const el = $("status");
  el.hidden = !text;
  el.textContent = text || "";
  el.dataset.kind = kind;
}
function renderClarify(questions) {
  const el = $("clarify");
  if (!questions?.length) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = "<h2>Need more info</h2><ul>" +
    questions.map((q) => \`<li>\${escapeHtml(q)}</li>\`).join("") + "</ul>";
}
function renderActions(payload) {
  state.actions = payload.actions || [];
  $("approval-summary").textContent = payload.summary || "";
  const list = $("approval-list");
  list.innerHTML = "";
  for (const a of state.actions) {
    const card = document.createElement("article");
    card.className = "action-card";
    card.dataset.id = a.action_id;
    card.innerHTML = \`
      <header><strong>\${escapeHtml(a.action)}</strong>
        \${a.target_url ? \`<code>\${escapeHtml(a.target_url)}</code>\` : ""}</header>
      \${a.title ? \`<h3>\${escapeHtml(a.title)}</h3>\` : ""}
      \${a.content ? \`<pre>\${escapeHtml(a.content)}</pre>\` : ""}
      <p class="rationale">\${escapeHtml(a.rationale)}</p>
      <ul class="citations">\${
        (a.citations || []).map((u) =>
          \`<li><a href="\${escapeHtml(u)}" target="_blank" rel="noopener">\${escapeHtml(u)}</a></li>\`
        ).join("")
      }</ul>
      <button class="approve-one">Approve</button>
      <button class="reject-one danger">Reject</button>
    \`;
    card.querySelector(".approve-one").addEventListener("click", () => decide(a.action_id, true, card));
    card.querySelector(".reject-one").addEventListener("click", () => decide(a.action_id, false, card));
    list.appendChild(card);
  }
  $("approval").hidden = state.actions.length === 0;
}
async function decide(action_id, approve, card) {
  card.classList.add("busy");
  try {
    const r = await fetch("/api/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user_id: currentUserId(),
        action_id,
        approve,
      }),
    });
    if (!r.ok) throw new Error(await r.text());
    card.classList.add(approve ? "approved" : "rejected");
    card.querySelectorAll("button").forEach((b) => (b.disabled = true));
  } catch (e) {
    alert("Failed: " + e.message);
    card.classList.remove("busy");
  }
}
$("approve-all").addEventListener("click", () => {
  for (const a of state.actions) {
    const card = document.querySelector(\`.action-card[data-id="\${a.action_id}"]\`);
    if (card && !card.classList.contains("approved") && !card.classList.contains("rejected")) {
      decide(a.action_id, true, card);
    }
  }
});
$("reject-all").addEventListener("click", () => {
  for (const a of state.actions) {
    const card = document.querySelector(\`.action-card[data-id="\${a.action_id}"]\`);
    if (card && !card.classList.contains("approved") && !card.classList.contains("rejected")) {
      decide(a.action_id, false, card);
    }
  }
});
$("turn-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  setStatus("Running agent…");
  $("approval").hidden = true;
  $("clarify").hidden = true;
  $("result").hidden = true;
  $("submit").disabled = true;
  try {
    const r = await fetch("/api/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user_id: currentUserId(),
        user_request: $("request").value,
        target_domain: $("domain").value || null,
        credential_mode: $("cred").value,
      }),
    });
    if (!r.ok) throw new Error(await r.text());
    const data = await r.json();
    setStatus("");
    if (data.decision === "clarify") {
      renderClarify(data.clarifying_questions);
    } else if (data.decision === "pending_approval") {
      renderActions(data);
    } else {
      $("result").hidden = false;
      $("result-body").textContent = JSON.stringify(data, null, 2);
    }
  } catch (e) {
    setStatus("Error: " + e.message, "error");
  } finally {
    $("submit").disabled = false;
  }
});
function currentUserId() {
  // Session-derived in production; placeholder for the shell.
  return document.cookie.match(/uid=([^;]+)/)?.[1] || "demo-user";
}
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}`;

const PWA_STYLE_CODE = `:root { --bg: #0b1020; --fg: #e6e9ef; --muted: #8891a5; --card: #141a2e;
        --accent: #5b8cff; --ok: #2fa36b; --danger: #c53a4a; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; background: var(--bg);
       color: var(--fg); line-height: 1.5; }
main { max-width: 780px; margin: 0 auto; padding: 24px 16px 64px; }
header { display: flex; justify-content: space-between; align-items: baseline;
         margin-bottom: 24px; }
h1 { margin: 0; font-size: 1.4rem; }
#auth-badge { color: var(--muted); font-size: 0.85rem; }
form { display: grid; gap: 10px; background: var(--card); padding: 16px;
       border-radius: 12px; }
label { font-size: 0.85rem; color: var(--muted); }
input, textarea, select, button {
  font: inherit; color: var(--fg); background: #0e1426;
  border: 1px solid #26304a; border-radius: 8px; padding: 10px;
}
textarea { resize: vertical; }
button { cursor: pointer; }
button[type="submit"], .approve-one, #approve-all {
  background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600;
}
button:disabled { opacity: 0.5; cursor: default; }
.danger { background: transparent; border-color: var(--danger); color: var(--danger); }
section { margin-top: 24px; }
#status[data-kind="error"] { color: var(--danger); }
.action-card { background: var(--card); padding: 16px; border-radius: 12px;
               margin-bottom: 12px; border: 1px solid #26304a; }
.action-card.busy { opacity: 0.6; }
.action-card.approved { border-color: var(--ok); }
.action-card.rejected { border-color: var(--danger); opacity: 0.6; }
.action-card pre { white-space: pre-wrap; background: #0e1426; padding: 10px;
                   border-radius: 8px; overflow-x: auto; }
.action-card .rationale { color: var(--muted); font-size: 0.9rem; }
.citations { list-style: none; padding: 0; font-size: 0.85rem; }
.citations a { color: var(--accent); }
.approval-actions { display: flex; gap: 8px; }`;

const DOCKER_COMPOSE_CODE = `services:
  caddy:
    image: caddy:2
    ports: ["80:80", "443:443"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - ./pwa:/srv/pwa:ro
      - caddy_data:/data
    depends_on: [api]
  api:
    build: ./backend
    volumes: ["./data:/data"]
    environment:
      - DB_PATH=/data/app.db
      - SEARX_URL=http://searxng:8080
    depends_on: [playwright, searxng]
  playwright:
    build: ./playwright     # chromium --with-deps baked in
    shm_size: 1g
  searxng:
    image: searxng/searxng
    volumes: ["./searxng:/etc/searxng:rw"]
volumes: { caddy_data: {} }`;

const CADDYFILE_CODE = `example.com {
  handle /api/* { reverse_proxy api:8000 }
  handle { root * /srv/pwa
           file_server
           try_files {path} /index.html }
}`;

const RECONCILE_SCHEMA_CODE = `await conn.execute("""
CREATE TABLE IF NOT EXISTS reconcile_events (
    id TEXT PRIMARY KEY,
    ts TEXT NOT NULL,
    action_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    kind TEXT,
    ok INTEGER NOT NULL,
    match INTEGER,
    observed_status TEXT,
    observed_hash TEXT,
    drift TEXT,
    note TEXT
)
""")
await conn.execute("""
CREATE INDEX IF NOT EXISTS idx_reconcile_action_ts
    ON reconcile_events(action_id, ts)
""")`;

const RECONCILE_PUBLISH_EXT_CODE = `class PublishResult(BaseModel):
    ok: bool
    url: str | None = None
    message: str = ""
    remote_id: str | None = None
    remote_ref: str | None = None        # locator to re-fetch later
    content_hash: str | None = None      # hash of what we sent, when verifiable

# WordPressPublisher — set remote_ref = post_id on both create_post and rectify_claim
return PublishResult(ok=True, url=data.get("link"),
                     remote_id=str(data.get("id")),
                     remote_ref=str(data.get("id")),
                     content_hash=None,           # WP renders; not byte-comparable
                     message="draft created")

# GitHubPublisher — remote_ref = path, content_hash = hash of file content
# change _gh_put to accept and return a hash:
return PublishResult(ok=True, url=url, remote_id=data.get("content", {}).get("sha"),
                     remote_ref=path, content_hash=hash_content(content),
                     message="committed")

# WebhookPublisher — leave remote_ref/content_hash as None

def normalize(text: str) -> str:
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"^#{1,6}\\s+", "", text, flags=re.M)
    text = re.sub(r"\\*\\*(.+?)\\*\\*", r"\\1", text)
    text = re.sub(r"__(.+?)__", r"\\1", text)
    text = re.sub(r"\`(.+?)\`", r"\\1", text)
    text = re.sub(r"\\[(.+?)\\]\\((.+?)\\)", r"\\1", text)
    text = re.sub(r"\\s+", " ", text).strip()
    return text

def hash_content(text: str) -> str:
    return hashlib.sha256(normalize(text).encode()).hexdigest()[:16]`;

const RECONCILE_PY_CODE = `# app/reconcile.py
import os, json, asyncio, base64, uuid
from datetime import datetime, timezone, timedelta
from typing import Optional
from pydantic import BaseModel
import httpx
from app.publish import decrypt_creds, hash_content, normalize

RECONCILE_INTERVAL_SECONDS = int(os.environ.get("RECONCILE_INTERVAL_SECONDS", "3600"))
RECONCILE_LOOKBACK_DAYS = int(os.environ.get("RECONCILE_LOOKBACK_DAYS", "30"))
RECONCILE_RECHECK_HOURS = int(os.environ.get("RECONCILE_RECHECK_HOURS", "6"))
RECONCILE_MAX_PER_RUN = int(os.environ.get("RECONCILE_MAX_PER_RUN", "200"))

class ReconcileResult(BaseModel):
    ok: bool                            # did the check run?
    match: Optional[bool] = None        # does target state match expected?
    observed_status: Optional[str] = None
    observed_hash: Optional[str] = None
    drift: str = ""
    note: str = ""

async def _check_wordpress(action: dict, creds: dict) -> ReconcileResult:
    post_id = action.get("remote_ref") or action.get("remote_id")
    if not post_id:
        return ReconcileResult(ok=False, note="no post id to check")
    base = creds["base_url"].rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=20) as c:
            r = await c.get(f"{base}/wp-json/wp/v2/posts/{post_id}",
                            auth=(creds["username"], creds["app_password"]))
    except Exception as e:
        return ReconcileResult(ok=False, note=f"fetch error: {str(e)[:120]}")
    if r.status_code == 404:
        return ReconcileResult(ok=True, match=False, observed_status="missing",
                               drift="post no longer exists")
    if r.status_code >= 400:
        return ReconcileResult(ok=False, note=f"WP {r.status_code}: {r.text[:120]}")
    data = r.json()
    status = data.get("status")
    title = data.get("title", {}).get("rendered", "")
    expected_title = action.get("title") or ""
    issues = []
    if status not in ("publish", "draft", "private", "pending"):
        issues.append(f"unexpected status: {status}")
    if expected_title and normalize(title) != normalize(expected_title):
        issues.append("title changed")
    return ReconcileResult(
        ok=True, match=(len(issues) == 0), observed_status=status,
        drift="; ".join(issues),
        note="checked status + title; content rendering not verified",
    )

async def _check_github(action: dict, creds: dict) -> ReconcileResult:
    path = action.get("remote_ref")
    if not path:
        return ReconcileResult(ok=False, note="no file path stored")
    token, repo = creds["token"], creds["repo"]
    branch = creds.get("branch", "main")
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    api = f"https://api.github.com/repos/{repo}/contents/{path}"
    try:
        async with httpx.AsyncClient(timeout=20) as c:
            r = await c.get(api, headers=headers, params={"ref": branch})
    except Exception as e:
        return ReconcileResult(ok=False, note=f"fetch error: {str(e)[:120]}")
    if r.status_code == 404:
        return ReconcileResult(ok=True, match=False, observed_status="missing",
                               drift="file not found on branch")
    if r.status_code >= 400:
        return ReconcileResult(ok=False, note=f"GH {r.status_code}: {r.text[:120]}")
    data = r.json()
    try:
        content = base64.b64decode(data["content"]).decode()
    except Exception as e:
        return ReconcileResult(ok=False, note=f"decode error: {str(e)[:120]}")
    observed = hash_content(content)
    expected = action.get("content_hash")
    if expected is None:
        return ReconcileResult(ok=True, match=None, observed_status="present",
                               observed_hash=observed,
                               note="no expected hash stored")
    match = observed == expected
    return ReconcileResult(
        ok=True, match=match, observed_status="present", observed_hash=observed,
        drift="" if match else "file content differs from what was published",
    )

async def _check_webhook(action: dict, creds: dict) -> ReconcileResult:
    return ReconcileResult(ok=False, note="webhook targets are unverifiable from server side")

_CHECKERS = {
    "wordpress": _check_wordpress,
    "github": _check_github,
    "webhook": _check_webhook,
}

async def _reconcile_one(db_read, db_write, action_row: dict) -> ReconcileResult:
    try:
        pub = json.loads(action_row.get("publish_result") or "{}")
    except Exception:
        pub = {}
    action = {
        "action": action_row["action"],
        "target_url": action_row["target_url"],
        "title": action_row["title"],
        "content": action_row["content"],
        "remote_id": pub.get("remote_id"),
        "remote_ref": pub.get("remote_ref"),
        "content_hash": pub.get("content_hash"),
    }
    domain = None
    if action_row.get("target_url"):
        from urllib.parse import urlparse
        domain = (urlparse(action_row["target_url"]).hostname or "").lower()
    cred_rows = await db_read(
        "SELECT kind, blob FROM site_credentials WHERE user_id = ? AND domain = ?",
        (action_row["user_id"], domain),
    ) if domain else []
    if not cred_rows:
        return ReconcileResult(ok=False, note="credentials missing or revoked")
    kind = cred_rows[0]["kind"]
    checker = _CHECKERS.get(kind)
    if not checker:
        return ReconcileResult(ok=False, note=f"no checker for kind {kind}")
    try:
        creds = decrypt_creds(cred_rows[0]["blob"])
    except Exception as e:
        return ReconcileResult(ok=False, note=f"cred decrypt failed: {str(e)[:80]}")
    return await checker(action, creds)

async def reconcile_once(db_read, db_write) -> int:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=RECONCILE_LOOKBACK_DAYS)).isoformat()
    rows = await db_read(
        "SELECT pa.*, "
        "  (SELECT ts FROM reconcile_events re WHERE re.action_id = pa.id "
        "   ORDER BY ts DESC LIMIT 1) AS last_check "
        "FROM pending_actions pa "
        "WHERE pa.status = 'published' AND pa.published_at > ? "
        "ORDER BY pa.published_at DESC LIMIT ?",
        (cutoff, RECONCILE_MAX_PER_RUN),
    )
    recheck_cutoff = (datetime.now(timezone.utc) - timedelta(hours=RECONCILE_RECHECK_HOURS)).isoformat()
    checked = 0
    for row in rows:
        row = dict(row)
        if row.get("last_check") and row["last_check"] > recheck_cutoff:
            continue
        result = await _reconcile_one(db_read, db_write, row)
        await db_write(
            "INSERT INTO reconcile_events VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (str(uuid.uuid4()), datetime.now(timezone.utc).isoformat(),
             row["id"], row["user_id"], None,
             int(result.ok),
             None if result.match is None else int(result.match),
             result.observed_status, result.observed_hash,
             result.drift, result.note),
        )
        checked += 1
    return checked

async def reconcile_loop(db_read, db_write):
    # first run after a short delay so startup finishes cleanly
    await asyncio.sleep(30)
    while True:
        try:
            await reconcile_once(db_read, db_write)
        except Exception as e:
            print(f"[reconcile] error: {e}")
        await asyncio.sleep(RECONCILE_INTERVAL_SECONDS)`;

const RECONCILE_WIRING_CODE = `# app/main.py startup block
from app.reconcile import reconcile_loop, reconcile_once

# after asyncio.create_task(db_writer()):
asyncio.create_task(reconcile_loop(_db_read, _db_write))

# inside install_publish_routes:
    @app.post("/api/reconcile/run")
    async def reconcile_now(uid: str = Depends(require_user)):
        # runs one pass scoped to all of this user's published actions (not others')
        cutoff = (datetime.now(timezone.utc)
                  - timedelta(days=RECONCILE_LOOKBACK_DAYS)).isoformat()
        rows = await db_read(
            "SELECT pa.* FROM pending_actions pa "
            "WHERE pa.user_id = ? AND pa.status = 'published' "
            "  AND pa.published_at > ? LIMIT ?",
            (uid, cutoff, 50),
        )
        from app.reconcile import _reconcile_one
        for row in rows:
            result = await _reconcile_one(db_read, db_write_put, dict(row))
            await _write_q.put((
                "INSERT INTO reconcile_events VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (str(uuid.uuid4()), datetime.now(timezone.utc).isoformat(),
                 row["id"], uid, None, int(result.ok),
                 None if result.match is None else int(result.match),
                 result.observed_status, result.observed_hash,
                 result.drift, result.note),
            ))
        return {"ok": True, "checked": len(rows)}

    @app.get("/api/actions")
    async def list_actions(uid: str = Depends(require_user)):
        rows = await db_read("""
            SELECT pa.id, pa.ts, pa.action, pa.target_url, pa.title, pa.status,
                   pa.published_at,
                   (SELECT ts FROM reconcile_events re WHERE re.action_id = pa.id
                    ORDER BY re.ts DESC LIMIT 1) AS last_reconciled_at,
                   (SELECT match FROM reconcile_events re WHERE re.action_id = pa.id
                    ORDER BY re.ts DESC LIMIT 1) AS last_match,
                   (SELECT drift FROM reconcile_events re WHERE re.action_id = pa.id
                    ORDER BY re.ts DESC LIMIT 1) AS last_drift
            FROM pending_actions pa
            WHERE pa.user_id = ?
            ORDER BY pa.ts DESC LIMIT 100
        """, (uid,))
        return {"actions": [dict(r) for r in rows]}`;

const RECONCILE_PWA_JS_CODE = `// after the existing card.querySelector('.reject-one')... lines, add:
const dot = document.createElement("span");
dot.className = "reconcile-dot";
if (a.last_reconciled_at) {
  dot.title = \`checked \${new Date(a.last_reconciled_at).toLocaleString()}\` +
    (a.last_drift ? \` — \${a.last_drift}\` : "");
  if (a.last_match === 1) dot.classList.add("ok");
  else if (a.last_match === 0) dot.classList.add("drift");
  else dot.classList.add("unverified");
} else {
  dot.classList.add("unknown");
  dot.title = "not yet reconciled";
}
card.querySelector("header").appendChild(dot);

async function refreshActions() {
  const r = await fetch("/api/actions");
  if (!r.ok) return;
  const { actions } = await r.json();
  // re-render your approvals/published list from \`actions\`
}

async function triggerReconcile() {
  await fetch("/api/reconcile/run", { method: "POST" });
  await refreshActions();
}`;

const RECONCILE_PWA_CSS_CODE = `.reconcile-dot { display: inline-block; width: 10px; height: 10px;
  border-radius: 50%; margin-left: 8px; vertical-align: middle; }
.reconcile-dot.ok { background: var(--ok); }
.reconcile-dot.drift { background: var(--danger); }
.reconcile-dot.unverified { background: #b58b00; }
.reconcile-dot.unknown { background: var(--muted); }`;

export function exportSpecsBundle(): void {
  const bundle = {
    exportedAt: new Date().toISOString(),
    sharedHandoffEnvelope: HANDOFF_ENVELOPE_SCHEMA,
    agents: AGENT_ORDER.map((id) => {
      const s = AGENT_SPECS[id];
      return {
        id: s.id,
        name: s.name,
        temperatureTarget: s.temperatureTarget,
        temperatureRange: s.temperatureRange,
        buildTools: s.buildTools,
        productionToolMap: s.productionToolMap,
        systemInstruction: s.systemInstruction,
        responseSchema: s.responseSchema,
      };
    }),
    builtInEvals: BUILT_IN_EVALS,
    fastApiBackend: FASTAPI_BACKEND_CODE,
    playwrightTools: PLAYWRIGHT_TOOLS_CODE,
    toolUseLoop: TOOL_LOOP_CODE,
    pwaShell: {
      'manifest.webmanifest': PWA_MANIFEST_CODE,
      'sw.js': PWA_SW_CODE,
      'index.html': PWA_HTML_CODE,
      'app.js': PWA_APP_JS_CODE,
      'style.css': PWA_STYLE_CODE,
    },
    deployment: {
      'docker-compose.yml': DOCKER_COMPOSE_CODE,
      Caddyfile: CADDYFILE_CODE,
    },
    reconcile: {
      schema: RECONCILE_SCHEMA_CODE,
      publishExtensions: RECONCILE_PUBLISH_EXT_CODE,
      'app/reconcile.py': RECONCILE_PY_CODE,
      wiring: RECONCILE_WIRING_CODE,
      'pwa/app.js': RECONCILE_PWA_JS_CODE,
      'pwa/style.css': RECONCILE_PWA_CSS_CODE,
    },
  };

  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'rectify-studio-agent-bundle.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function SpecsView() {
  const [section, setSection] = useState<SpecSection>('envelope');

  const tabs: Array<{ id: SpecSection; label: string }> = [
    { id: 'envelope', label: 'Handoff Envelope' },
    { id: 'orchestrator', label: '01. Orchestrator' },
    { id: 'search_process', label: '02. Search / Process' },
    { id: 'content_rectify', label: '03. Content-Rectify' },
    { id: 'backend', label: 'Backend Handoff' },
    { id: 'fastapi', label: 'FastAPI Backend' },
    { id: 'tools', label: 'Tools & Loop' },
    { id: 'deploy', label: 'PWA & Deploy' },
    { id: 'reconcile', label: 'Reconcile' },
  ];

  return (
    <div className="space-y-6">
      <div className="inline-flex flex-wrap items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSection(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              section === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {section === 'envelope' && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5 max-w-4xl">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">Shared handoff envelope</h2>
              <p className="text-sm text-slate-600">
                The single JSON contract your backend routes on. Referenced via{' '}
                <code className="font-mono text-xs">#/$defs/handoff</code> inside the Orchestrator schema
                and passed into both specialist agents as runtime input.
              </p>
            </div>
            <CopyButton text={JSON.stringify(HANDOFF_ENVELOPE_SCHEMA, null, 2)} label="Copy Schema" />
          </div>

          <JsonViewer data={HANDOFF_ENVELOPE_SCHEMA} maxHeight="max-h-[520px]" />

          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
            <div className="space-y-1">
              <p className="font-semibold text-slate-900">Static instructions</p>
              <p className="text-slate-600 leading-relaxed">
                Keep runtime inputs (<code className="font-mono">user_request</code>,{' '}
                <code className="font-mono">credential_mode</code>, prior results) in the user message JSON
                so system prompts stay unchanged between evals and production.
              </p>
            </div>
            <div className="space-y-1">
              <p className="font-semibold text-slate-900">One dispatch per turn</p>
              <p className="text-slate-600 leading-relaxed">
                The Orchestrator emits at most one handoff packet per turn and waits for the validated
                specialist response before deciding the next step.
              </p>
            </div>
            <div className="space-y-1">
              <p className="font-semibold text-slate-900">Advisory vs enforced gate</p>
              <p className="text-slate-600 leading-relaxed">
                <code className="font-mono">requires_approval</code> in the prompt is advisory. Always enforce
                human approval and citation provenance in server code before publishing.
              </p>
            </div>
          </div>
        </div>
      )}

      {section === 'backend' && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-6 max-w-4xl">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">What changes in production</h2>
            <p className="text-sm text-slate-600">
              Four mechanical updates when moving these three tested prompts into your backend service.
            </p>
          </div>

          <div className="border-t border-slate-200 divide-y divide-slate-200 text-sm">
            <div className="py-3">
              <p className="font-medium text-slate-900">01. Keep system instructions verbatim</p>
              <p className="text-xs text-slate-600 mt-1">
                Pass all dynamic runtime fields as a JSON string in the user message to preserve the exact
                behavior measured in your eval runs.
              </p>
            </div>
            <div className="py-3">
              <p className="font-medium text-slate-900">02. Map tool names without editing the prompt</p>
              <p className="text-xs text-slate-600 mt-1">
                Because Search / Process references “the provided search and fetch tools,” swap{' '}
                <code className="font-mono">google_search</code> → <code className="font-mono">web_search</code> and{' '}
                <code className="font-mono">url_context</code> → <code className="font-mono">fetch_url</code> in
                your server tool declarations only.
              </p>
            </div>
            <div className="py-3">
              <p className="font-medium text-slate-900">03. Enforce requires_approval in code</p>
              <p className="text-xs text-slate-600 mt-1">
                Prompt compliance is not a security boundary. Reject publish calls whenever human approval
                is absent, <code className="font-mono">requires_approval</code> is not true, or a citation URL
                does not match <code className="font-mono">search_report.findings</code>.
              </p>
            </div>
            <div className="py-3">
              <p className="font-medium text-slate-900">04. Validate every output before routing</p>
              <p className="text-xs text-slate-600 mt-1">
                Treat returned JSON as untrusted until validated against the canonical schema. Reject and
                retry with the validation error list on failure.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50 font-medium text-slate-600">
                  <th className="py-2 px-3">Build mode tool</th>
                  <th className="py-2 px-3">Production tool</th>
                  <th className="py-2 px-3">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {AGENT_SPECS.search_process.productionToolMap.map((row) => (
                  <tr key={row.buildTool}>
                    <td className="py-2 px-3 font-mono text-slate-900">{row.buildTool}</td>
                    <td className="py-2 px-3 font-mono text-slate-900">{row.productionTool}</td>
                    <td className="py-2 px-3 text-slate-600">{row.purpose}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <CodeBlock code={BACKEND_SNIPPET} title="Production integration snippet (TypeScript)" maxHeight="max-h-[420px]" />
        </div>
      )}

      {section === 'fastapi' && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5 max-w-4xl">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">FastAPI backend (app/main.py)</h2>
              <p className="text-sm text-slate-600">
                Reference Python backend with Pydantic schema validation, bounded <code className="font-mono text-xs">MAX_TURNS = 6</code> orchestration loop, single-writer SQLite WAL queue, and code-enforced <code className="font-mono text-xs">requires_approval</code> gate.
              </p>
            </div>
            <CopyButton text={FASTAPI_BACKEND_CODE} label="Copy Python" />
          </div>
          <CodeBlock code={FASTAPI_BACKEND_CODE} title="app/main.py" maxHeight="max-h-[560px]" />
        </div>
      )}

      {section === 'tools' && (
        <div className="space-y-6 max-w-5xl">
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">Playwright search/fetch service (app/tools.py)</h2>
                <p className="text-sm text-slate-600">
                  Self-hosted SearxNG search and headless Chromium fetch with SSRF CIDR blocking on both the top-level URL and subresource requests.
                </p>
              </div>
              <CopyButton text={PLAYWRIGHT_TOOLS_CODE} label="Copy tools.py" />
            </div>
            <CodeBlock code={PLAYWRIGHT_TOOLS_CODE} title="app/tools.py" maxHeight="max-h-[520px]" />
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">Tool-use loop (app/llm.py)</h2>
                <p className="text-sm text-slate-600">
                  Wires <code className="font-mono text-xs">web_search</code> and <code className="font-mono text-xs">fetch_url</code> exclusively for the Search / Process specialist with <code className="font-mono text-xs">MAX_TOOL_TURNS = 8</code>.
                </p>
              </div>
              <CopyButton text={TOOL_LOOP_CODE} label="Copy llm.py" />
            </div>
            <CodeBlock code={TOOL_LOOP_CODE} title="app/llm.py" maxHeight="max-h-[520px]" />
          </section>
        </div>
      )}

      {section === 'deploy' && (
        <div className="space-y-6 max-w-5xl">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">docker-compose.yml</h2>
                <CopyButton text={DOCKER_COMPOSE_CODE} />
              </div>
              <CodeBlock code={DOCKER_COMPOSE_CODE} title="docker-compose.yml" maxHeight="max-h-96" />
            </section>
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">Caddyfile</h2>
                <CopyButton text={CADDYFILE_CODE} />
              </div>
              <CodeBlock code={CADDYFILE_CODE} title="Caddyfile" maxHeight="max-h-96" />
            </section>
          </div>

          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">Standalone static PWA shell (pwa/)</h2>
              <p className="text-sm text-slate-600">
                Served by Caddy alongside the FastAPI container, never caching <code className="font-mono text-xs">/api/*</code> requests.
              </p>
            </div>
            <CodeBlock code={PWA_MANIFEST_CODE} title="pwa/manifest.webmanifest" maxHeight="max-h-72" />
            <CodeBlock code={PWA_SW_CODE} title="pwa/sw.js" maxHeight="max-h-72" />
            <CodeBlock code={PWA_HTML_CODE} title="pwa/index.html" maxHeight="max-h-96" />
            <CodeBlock code={PWA_APP_JS_CODE} title="pwa/app.js" maxHeight="max-h-96" />
            <CodeBlock code={PWA_STYLE_CODE} title="pwa/style.css" maxHeight="max-h-96" />
          </section>
        </div>
      )}

      {section === 'reconcile' && (
        <div className="space-y-6 max-w-5xl">
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-2 text-xs text-amber-900">
            <p className="font-semibold">Production wiring notes</p>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                Import <code className="font-mono">re</code> and <code className="font-mono">hashlib</code> in{' '}
                <code className="font-mono">app/publish.py</code> for <code className="font-mono">normalize</code> /{' '}
                <code className="font-mono">hash_content</code>.
              </li>
              <li>
                Inside <code className="font-mono">install_publish_routes</code>, ensure{' '}
                <code className="font-mono">RECONCILE_LOOKBACK_DAYS</code>,{' '}
                <code className="font-mono">datetime</code>/<code className="font-mono">timezone</code>/
                <code className="font-mono">timedelta</code>, <code className="font-mono">uuid</code>, and the{' '}
                <code className="font-mono">db_write</code> parameter (replacing <code className="font-mono">db_write_put</code> /{' '}
                <code className="font-mono">_write_q.put</code>) are in scope; populate <code className="font-mono">kind</code> in{' '}
                <code className="font-mono">reconcile_events</code> if filtering by publisher type.
              </li>
              <li>
                Check user-supplied WordPress <code className="font-mono">creds["base_url"]</code> against your SSRF blocklist
                before <code className="font-mono">_check_wordpress</code> sends an outbound request.
              </li>
            </ul>
          </div>

          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">Part 1 — Schema additions (app/main.py)</h2>
                <p className="text-sm text-slate-600">
                  Adds <code className="font-mono text-xs">reconcile_events</code> and its <code className="font-mono text-xs">(action_id, ts)</code> index to the <code className="font-mono text-xs">db_writer</code> startup block.
                </p>
              </div>
              <CopyButton text={RECONCILE_SCHEMA_CODE} label="Copy SQL" />
            </div>
            <CodeBlock code={RECONCILE_SCHEMA_CODE} title="app/main.py — db_writer startup" maxHeight="max-h-72" />
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">Part 2 — PublishResult &amp; helpers (app/publish.py)</h2>
                <p className="text-sm text-slate-600">
                  Extends <code className="font-mono text-xs">PublishResult</code> with <code className="font-mono text-xs">remote_ref</code> and <code className="font-mono text-xs">content_hash</code>, plus <code className="font-mono text-xs">normalize</code> and <code className="font-mono text-xs">hash_content</code>.
                </p>
              </div>
              <CopyButton text={RECONCILE_PUBLISH_EXT_CODE} label="Copy patch" />
            </div>
            <CodeBlock code={RECONCILE_PUBLISH_EXT_CODE} title="app/publish.py additions" maxHeight="max-h-96" />
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">Part 3 — Reconciler module (app/reconcile.py)</h2>
                <p className="text-sm text-slate-600">
                  Hourly drift-detection loop checking WordPress and GitHub targets using injected <code className="font-mono text-xs">db_read</code> / <code className="font-mono text-xs">db_write</code> callables.
                </p>
              </div>
              <CopyButton text={RECONCILE_PY_CODE} label="Copy reconcile.py" />
            </div>
            <CodeBlock code={RECONCILE_PY_CODE} title="app/reconcile.py" maxHeight="max-h-[560px]" />
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">Part 4 — Startup &amp; endpoints (app/main.py)</h2>
                <p className="text-sm text-slate-600">
                  Starts <code className="font-mono text-xs">reconcile_loop</code> and exposes <code className="font-mono text-xs">POST /api/reconcile/run</code> and <code className="font-mono text-xs">GET /api/actions</code>.
                </p>
              </div>
              <CopyButton text={RECONCILE_WIRING_CODE} label="Copy wiring" />
            </div>
            <CodeBlock code={RECONCILE_WIRING_CODE} title="app/main.py — reconcile wiring" maxHeight="max-h-[520px]" />
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">Part 5 — PWA status dot &amp; manual trigger</h2>
                <p className="text-sm text-slate-600">
                  Adds a reconcile status dot to each action card plus <code className="font-mono text-xs">refreshActions()</code> and <code className="font-mono text-xs">triggerReconcile()</code>.
                </p>
              </div>
              <CopyButton text={RECONCILE_PWA_JS_CODE} label="Copy JS" />
            </div>
            <CodeBlock code={RECONCILE_PWA_JS_CODE} title="pwa/app.js additions" maxHeight="max-h-96" />
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-xs font-semibold text-slate-900">Status dot styles</h3>
              <CopyButton text={RECONCILE_PWA_CSS_CODE} label="Copy CSS" />
            </div>
            <CodeBlock code={RECONCILE_PWA_CSS_CODE} title="pwa/style.css additions" maxHeight="max-h-60" />
          </section>
        </div>
      )}

      {(section === 'orchestrator' || section === 'search_process' || section === 'content_rectify') && (() => {
        const spec = AGENT_SPECS[section];
        return (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-slate-900">
                    {spec.index}. {spec.name}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Target temperature: {spec.temperatureRange} · Tools:{' '}
                    {spec.buildTools.length > 0 ? spec.buildTools.join(', ') : 'None'}
                  </p>
                </div>
                <CopyButton text={spec.systemInstruction} label="Copy Prompt" />
              </div>
              <CodeBlock code={spec.systemInstruction} maxHeight="max-h-[560px]" />
            </section>

            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-slate-900">Response schema</h2>
                  <p className="text-xs text-slate-500">
                    Structured output JSON Schema (Draft 2020-12 with $defs where used).
                  </p>
                </div>
                <CopyButton text={JSON.stringify(spec.responseSchema, null, 2)} label="Copy Schema" />
              </div>
              <JsonViewer data={spec.responseSchema} maxHeight="max-h-[560px]" />
            </section>
          </div>
        );
      })()}
    </div>
  );
}

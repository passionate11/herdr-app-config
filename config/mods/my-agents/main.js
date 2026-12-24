// Customized Agents sidebar ported from herdr-custom:
// - Grouped by space by default, with persisted fold state
// - Split-tab compact subgroups + subtle cards + left focus accent
// - Keeps exited/sleeping agents visible in their space until the pane is closed (for RAM-saving + later resume)
// - Click status circle to toggle Job Waiting mark (purple ring when working, purple dot when idle)
// - Right-click context menu: resume sleeping agent, job waiting, mark unread/read, rename, new agy tab, pin/hide
// - Respects custom pane_name (pane.rename)

import { readdir, readFile } from "fs/promises";
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  agents,
  terminals,
  panes,
  focused,
  spaces,
  run,
  hc,
  theme,
  shared,
  setShared,
  setAgentOrder,
  openOverlay,
  closeOverlay,
  props,
  window,
  layout,
  home,
  watchFolder,
} from "herdr";

const WAITING_COLOR = "#a855f7";
const WAITING_KEY = "my-agents.waiting";
const UNREAD_KEY = "my-agents.unread";
const PINNED_TABS_KEY = "my-agents.pinned_tabs";
const DISMISSED_SLEEPING_KEY = "my-agents.dismissed_sleeping";

const AGENT_ICON_FALLBACK = {
  antigravity: { key: "antigravity", name: "Antigravity", icon: "icons/antigravity.svg", tint: false },
  agy: { key: "antigravity", name: "Antigravity", icon: "icons/antigravity.svg", tint: false },
  codex: { key: "codex", name: "Codex", icon: "icons/codex.svg", tint: false },
  claude: { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false },
  "claude-code": { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false },
  gemini: { key: "gemini", name: "Gemini", icon: "icons/gemini.svg", tint: false },
  opencode: { key: "opencode", name: "OpenCode", icon: "icons/opencode.svg", tint: false },
  pi: { key: "pi", name: "Pi", icon: "icons/pi.svg", tint: false },
};

function withAlpha(color, alphaHex) {
  if (typeof color === "string" && color.startsWith("#") && color.length >= 7) {
    return color.slice(0, 7) + alphaHex;
  }
  return color;
}

function readSet(key) {
  const raw = shared(key);
  return new Set(Array.isArray(raw) ? raw : []);
}

function toggleInSharedSet(key, value) {
  const s = readSet(key);
  if (s.has(value)) s.delete(value);
  else s.add(value);
  setShared(key, [...s]);
  return s.has(value);
}

function removeFromSharedSet(key, value) {
  const s = readSet(key);
  if (!s.has(value)) return false;
  s.delete(value);
  setShared(key, [...s]);
  return true;
}

function addToSharedSet(key, value) {
  const s = readSet(key);
  if (s.has(value)) return false;
  s.add(value);
  setShared(key, [...s]);
  return true;
}

function extractResumeCommand(text, agentKey, fallbackConvId) {
  const raw = String(text ?? "");
  // Avoid typing into interactive TUI prompts (e.g. startup "Trust hooks" dialogs)
  const tailLines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-6);
  const tailJoined = tailLines.join("\n");
  if (/enter confirm\s*·\s*esc skip|Review hooks|Trust all and continue/i.test(tailJoined)) {
    return { cmd: null, reason: "dialog" };
  }
  const patterns = [
    /agy\s+--conversation=[0-9a-f-]{8,}/gi,
    /agy\s+-r\s+[0-9a-f-]{8,}/gi,
    /codex\s+resume\s+[0-9a-f-]{8,}/gi,
    /claude\s+--resume\s+[0-9a-f-]{8,}/gi,
  ];
  let bestCmd = null;
  let bestIdx = -1;
  for (const re of patterns) {
    let m;
    while ((m = re.exec(raw)) !== null) {
      if (m.index >= bestIdx) {
        bestIdx = m.index;
        bestCmd = m[0].trim();
      }
    }
  }
  if (bestCmd) return { cmd: bestCmd, reason: "scrollback" };
  const key = String(agentKey ?? "").toLowerCase();
  if (fallbackConvId && (!key || key === "antigravity" || key === "agy")) {
    return { cmd: `agy --conversation=${fallbackConvId}`, reason: "live-state" };
  }
  if (key === "antigravity" || key === "agy") return { cmd: "agy -c", reason: "fallback" };
  if (key === "codex") return { cmd: "codex resume --last", reason: "fallback" };
  if (key === "claude" || key === "claude-code") return { cmd: "claude -c", reason: "fallback" };
  return { cmd: null, reason: "unknown" };
}

async function resumeSleepingAgent(info) {
  run("pane.focus", { pane: info.pane });
  try {
    const liveList = agents();
    if (liveList.some((a) => a.address === info.address)) return;
    const allTerms = terminals();
    const term = allTerms.find((t) => t.address === info.address);
    if (term && term.state && term.state !== "live") return;
    let out = "";
    try {
      const res = await hc(["read", info.address, "--lines", "40"]);
      if (res?.code === 0) out = res.stdout ?? "";
    } catch {}
    const { cmd } = extractResumeCommand(out, info.agentKey, info.liveConvId);
    if (!cmd) return;
    await hc(["send", info.address, cmd]);
  } catch {}
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", {
    id: "sidebar",
    px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44,
  });
}

const clean = (s) =>
  (s ?? "")
    .replace(
      /^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u,
      "",
    )
    .trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) {
      leads.set(p.tab, p);
    }
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling =
    live &&
    live !== (l?.terminal ?? l?.address) &&
    live !== prog &&
    !path &&
    !live.includes("@") &&
    live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}

const RANK = { blocked: 4, done: 3, working: 2, idle: 1, sleeping: 0 };

const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};

// Default to Grouped by space (matching herdr-custom)
const SORTS = [
  { id: "grouped", label: "Grouped by space", icon: "layers" },
  { id: "priority", label: "Priority", icon: "clock" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle", 0: "Sleeping" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint
    ? svg(p.icon).size(size).flex_none().text_color(color)
    : image(p.icon).w(size).h(size).flex_none();
}

export default class MyAgents extends View {
  init(_props, cx) {
    if (props()?.sortMenu || props()?.agentMenu) return;
    try {
      const savedFolded = JSON.parse(localStorage.getItem("folded") ?? "[]");
      this.folded = new Set(Array.isArray(savedFolded) ? savedFolded : []);
    } catch {
      this.folded = new Set();
    }
    try {
      this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    } catch {
      this.changed = {};
    }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    try {
      this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    } catch {
      this.pendingPins = [];
    }
    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    this.lastFocusedPane = null;
    this.unseenDone = new Set();
    this.prevRawStatus = new Map();
    this.prevMainBusy = new Map();
    this.liveStates = new Map();
    try {
      const savedKnown = JSON.parse(localStorage.getItem("known_agents") ?? "{}");
      this.knownAgents = savedKnown && typeof savedKnown === "object" && !Array.isArray(savedKnown) ? savedKnown : {};
    } catch {
      this.knownAgents = {};
    }
    try {
      const savedAck = JSON.parse(localStorage.getItem("bg_reply_ack") ?? "{}");
      this.bgReplyAck = savedAck && typeof savedAck === "object" && !Array.isArray(savedAck) ? savedAck : {};
    } catch {
      this.bgReplyAck = {};
    }
    this.liveStateDir = `${home()}/.gemini/antigravity-cli/live-state`;
    cx.spawn(async (cx) => {
      await this.reloadLiveStates();
      cx.notify();
      for (;;) {
        try {
          await watchFolder(this.liveStateDir);
        } catch {
          await new Promise((r) => setTimeout(r, 3000));
        }
        await this.reloadLiveStates();
        cx.notify();
      }
    });
    cx.timer.every(30000, (cx) => cx.notify());
  }

  async reloadLiveStates() {
    try {
      const files = await readdir(this.liveStateDir);
      const next = new Map();
      for (const f of files) {
        if (!f.endsWith(".json")) continue;
        try {
          const raw = await readFile(`${this.liveStateDir}/${f}`, "utf8");
          const data = JSON.parse(raw);
          if (data && typeof data === "object") {
            const tid = String(data.terminal || f.slice(0, -5));
            if (tid) next.set(tid, data);
          }
        } catch {}
      }
      this.liveStates = next;
    } catch {}
  }

  isBgConfirmBlocked(a) {
    if (!a || a.status !== "working" || !a.address) return false;
    const live = this.liveStates?.get(a.address);
    return Boolean(live && live.confirm_pending);
  }

  isBgReplyUnread(a) {
    if (!a || a.status !== "working" || !a.address) return false;
    const live = this.liveStates?.get(a.address);
    if (!live || live.confirm_pending) return false;
    const st = String(live.agent_state ?? "").trim().toLowerCase();
    const mainIdle = st === "" || st === "idle";
    const taskCount = Number(live.task_count || 0);
    const doneTs = Number(live.last_reply_done_ts || 0);
    const ackTs = Number(this.bgReplyAck?.[a.address] || 0);
    return mainIdle && taskCount > 0 && doneTs > 0 && doneTs > ackTs;
  }

  toggleFold(id, cx) {
    if (this.folded.has(id)) this.folded.delete(id);
    else this.folded.add(id);
    try {
      localStorage.setItem("folded", JSON.stringify([...this.folded]));
    } catch {}
    cx.notify();
  }

  resolveSleepingProgram(pane, addr) {
    const saved = this.knownAgents?.[addr]?.program;
    if (saved?.icon) return saved;
    const rawApp = String(pane?.app ?? this.knownAgents?.[addr]?.app ?? "").trim().toLowerCase();
    if (rawApp) {
      const menuAgents = shared("new-menu.agents");
      if (menuAgents && typeof menuAgents === "object") {
        for (const bucket of Object.values(menuAgents)) {
          if (!Array.isArray(bucket)) continue;
          const hit = bucket.find(
            (x) =>
              String(x?.key ?? "").toLowerCase() === rawApp ||
              String(x?.name ?? "").toLowerCase() === rawApp ||
              (rawApp === "claude-code" && String(x?.key ?? "").toLowerCase() === "claude"),
          );
          if (hit?.icon) {
            return { key: hit.key, name: hit.name, icon: hit.icon, tint: Boolean(hit.tint) };
          }
        }
      }
      if (AGENT_ICON_FALLBACK[rawApp]) return AGENT_ICON_FALLBACK[rawApp];
    }
    if (this.liveStates?.has(addr)) return AGENT_ICON_FALLBACK.antigravity;
    return { key: "agent", name: "Agent", icon: "mods/workspace-chrome/terminal.svg", tint: true };
  }

  syncKnownAgents(liveList, allPanes, dismissedSet, now) {
    let knownDirty = false;
    let dismissedDirty = false;
    const activePaneTerms = new Set(allPanes.filter((p) => p.terminal).map((p) => p.terminal));
    for (const a of liveList) {
      if (dismissedSet.has(a.address)) {
        dismissedSet.delete(a.address);
        dismissedDirty = true;
      }
      const prog = {
        key: a.program?.key ?? null,
        name: a.program?.name ?? null,
        icon: a.program?.icon ?? null,
        tint: Boolean(a.program?.tint),
      };
      const prev = this.knownAgents[a.address];
      if (
        !prev ||
        prev.program?.key !== prog.key ||
        prev.program?.icon !== prog.icon ||
        prev.program?.name !== prog.name ||
        prev.app !== (a.app ?? null) ||
        now - (prev.lastSeen ?? 0) > 3600000
      ) {
        this.knownAgents[a.address] = { program: prog, app: a.app ?? null, lastSeen: now };
        knownDirty = true;
      }
    }
    if (allPanes.length > 0) {
      for (const addr of [...dismissedSet]) {
        if (!activePaneTerms.has(addr)) {
          dismissedSet.delete(addr);
          dismissedDirty = true;
        }
      }
      for (const [addr, info] of Object.entries(this.knownAgents)) {
        if (!activePaneTerms.has(addr) && now - (info?.lastSeen ?? 0) > 30 * 86400000) {
          delete this.knownAgents[addr];
          knownDirty = true;
        }
      }
    }
    if (knownDirty) {
      try {
        localStorage.setItem("known_agents", JSON.stringify(this.knownAgents));
      } catch {}
    }
    if (dismissedDirty) setShared(DISMISSED_SLEEPING_KEY, [...dismissedSet]);
  }

  track(liveList, keptAddresses, now) {
    let dirty = false;
    for (const a of liveList) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    for (const [k, c] of Object.entries(this.changed)) {
      if (!keptAddresses.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    }
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  effectiveStatus(a, unreadSet) {
    if (a.sleeping || a.status === "sleeping") return "sleeping";
    if (a.status === "blocked" || this.isBgConfirmBlocked(a)) return "blocked";
    if (unreadSet.has(a.address) || this.isBgReplyUnread(a)) return "done";
    return a.status;
  }

  rank(a, unreadSet) {
    return RANK[this.effectiveStatus(a, unreadSet)] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(
        SORTS.map((s) =>
          h_flex()
            .id(`sort-${s.id}`)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .text_color(t.foreground)
            .hover((el) => el.bg(t.hover))
            .on_click(() => {
              setShared("agents.sort", s.id);
              closeOverlay(props().overlay);
            })
            .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
            .child(div().flex_1().child(s.label))
            .when(s.id === on, (el) =>
              el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)),
            ),
        ),
      );
  }

  agentMenu(t) {
    const info = props().agentMenu;
    const overlay = props().overlay;

    const item = (id, label, iconEl, onClick) =>
      h_flex()
        .id(`am-${id}`)
        .h(30)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .cursor_pointer()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          closeOverlay(overlay);
          onClick();
        })
        .child(h_flex().w(14).flex_none().items_center().justify_center().child(iconEl))
        .child(div().flex_1().truncate().child(label));

    if (info.sleeping) {
      const resumeLabel = info.agentName && info.agentName !== "Agent" ? `Resume ${info.agentName}` : "Resume agent";
      const sleepItems = [
        item(
          "resume",
          resumeLabel,
          div().size(8).rounded(4).bg(t.done ?? t.accent),
          () => resumeSleepingAgent(info),
        ),
        item(
          "rename",
          "Rename agent",
          svg("mods/workspace-chrome/square-pen.svg").size(13).text_color(t.muted),
          () =>
            openOverlay({
              mod: "my-prompt",
              kind: "dialog",
              width: 380,
              props: {
                title: "Rename agent",
                value: info.pane_name ?? "",
                hint: "Leave empty to clear",
                command: { name: "pane.rename", args: { pane: info.pane } },
              },
            }),
        ),
      ];
      if (info.pane_name) {
        sleepItems.push(
          item(
            "clear-name",
            "Clear agent name",
            svg("mods/workspace-chrome/x.svg").size(13).text_color(t.muted),
            () => run("pane.rename", { pane: info.pane, name: "" }),
          ),
        );
      }
      sleepItems.push(
        item(
          "agy",
          "New agy tab",
          svg("mods/workspace-chrome/plus.svg").size(13).text_color(t.muted),
          () =>
            run("tab.new", {
              space: info.space,
              ...(info.cwd ? { folder: info.cwd } : {}),
              argv: ["agy"],
              focus: true,
            }),
        ),
        item(
          "hide",
          "Hide from agents",
          svg("mods/workspace-chrome/minus.svg").size(13).text_color(t.muted),
          () => addToSharedSet(DISMISSED_SLEEPING_KEY, info.address),
        ),
        item(
          "close",
          "Close pane",
          svg("mods/workspace-chrome/x.svg").size(13).text_color(t.blocked ?? t.muted),
          () => run("pane.close", { pane: info.pane }),
        ),
      );
      return v_flex()
        .w_full()
        .p(5)
        .bg(t.popover)
        .text_size(12.5)
        .children(sleepItems);
    }

    const waiting = readSet(WAITING_KEY).has(info.address);
    const unread = readSet(UNREAD_KEY).has(info.address);

    const waitingIcon = waiting
      ? div().size(8).rounded(4).border(1.5).border_color(WAITING_COLOR)
      : div().size(8).rounded(4).bg(WAITING_COLOR);

    const unreadIcon = unread
      ? div().size(8).rounded(4).border(1.5).border_color(t.done ?? t.accent)
      : div().size(8).rounded(4).bg(t.done ?? t.accent);

    const menuItems = [
      item("unread", unread ? "Mark as read" : "Mark as unread", unreadIcon, () => {
        toggleInSharedSet(UNREAD_KEY, info.address);
      }),
      item("wait", waiting ? "Clear job waiting" : "Mark waiting for job", waitingIcon, () => {
        toggleInSharedSet(WAITING_KEY, info.address);
      }),
      item(
        "rename",
        "Rename agent",
        svg("mods/workspace-chrome/square-pen.svg").size(13).text_color(t.muted),
        () =>
          openOverlay({
            mod: "my-prompt",
            kind: "dialog",
            width: 380,
            props: {
              title: "Rename agent",
              value: info.pane_name ?? "",
              hint: "Leave empty to clear",
              command: { name: "pane.rename", args: { pane: info.pane } },
            },
          }),
      ),
    ];

    if (info.pane_name) {
      menuItems.push(
        item(
          "clear-name",
          "Clear agent name",
          svg("mods/workspace-chrome/x.svg").size(13).text_color(t.muted),
          () => run("pane.rename", { pane: info.pane, name: "" }),
        ),
      );
    }

    menuItems.push(
      item(
        "agy",
        "New agy tab",
        svg("mods/workspace-chrome/plus.svg").size(13).text_color(t.muted),
        () =>
          run("tab.new", {
            space: info.space,
            ...(info.cwd ? { folder: info.cwd } : {}),
            argv: ["agy"],
            focus: true,
          }),
      ),
      item(
        "pin",
        info.pinned ? "Unpin agent" : "Pin to top",
        svg(`mods/workspace-chrome/${info.pinned ? "pin-off" : "pin"}.svg`).size(13).text_color(t.muted),
        () => run("terminal.pin", { terminal: info.address, pinned: !info.pinned }),
      ),
    );

    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.5)
      .children(menuItems);
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((el) => el.bg(t.hover))
      .on_click(() =>
        this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address),
      )
      .children(
        s.lines.map((l) =>
          div()
            .self_start()
            .mt(-4)
            .w(9)
            .h(17)
            .mr(4)
            .flex_none()
            .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
            .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6)),
        ),
      )
      .when(Boolean(pic), (el) => el.child(div().mr(8).child(pic)))
      .child(
        div()
          .flex_1()
          .truncate()
          .text_color(on ? t.foreground : t.muted)
          .child(k.name || k.template || k.program?.name || k.address),
      )
      .child(this.status(t, { status: st }, compact, false, false));
  }

  // Precedence matching herdr-custom:
  // 1. blocked
  // 2. done / manual unread
  // 3. working + job-waiting => blue spinner orbiting purple dot
  // 4. working => spinner
  // 5. idle + job-waiting => purple filled circle
  // 6. idle => hollow ring
  // 7. sleeping (exited agent, pane still open) => subtle "zz" badge
  status(t, a, compact = false, isWaiting = false, isUnread = false) {
    let st = a.sleeping ? "sleeping" : a.status;
    if (st !== "sleeping") {
      if (a.status === "blocked" || this.isBgConfirmBlocked(a)) st = "blocked";
      else if (isUnread || this.isBgReplyUnread(a)) st = "done";
    }
    if (st === "sleeping") {
      if (compact) {
        return div()
          .size(6)
          .mx(2)
          .flex_none()
          .rounded(3)
          .border(1)
          .border_color(withAlpha(t.dim, "88"));
      }
      return div()
        .px(4)
        .h(16)
        .flex_none()
        .rounded(4)
        .bg(withAlpha(t.muted, "22"))
        .flex()
        .items_center()
        .justify_center()
        .text_size(9.5)
        .font_medium()
        .text_color(t.muted)
        .child("zz");
    }
    if (st === "blocked" && compact) {
      return div()
        .size(14)
        .flex_none()
        .rounded(4)
        .bg(t.blocked + "26")
        .text_size(10.5)
        .font_bold()
        .text_color(t.blocked)
        .flex()
        .items_center()
        .justify_center()
        .child("!");
    }
    if (st === "blocked") {
      return div()
        .flex_none()
        .px(6)
        .h(18)
        .rounded(5)
        .bg(t.blocked + "26")
        .text_size(10.5)
        .font_semibold()
        .text_color(t.blocked)
        .flex()
        .items_center()
        .child("Needs you");
    }
    if (st === "done") {
      return div()
        .size(8)
        .mx(3)
        .flex_none()
        .rounded(4)
        .bg(t.done ?? t.accent);
    }
    if (st === "working" && isWaiting) {
      // Blue working spinner orbiting around purple job-waiting core dot
      return div()
        .relative()
        .size(14)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .child(
          svg("mods/workspace-chrome/spinner.svg")
            .size(14)
            .text_color(t.working)
            .spin(900),
        )
        .child(
          div()
            .absolute()
            .inset_0()
            .flex()
            .items_center()
            .justify_center()
            .child(div().size(5).rounded(3).bg(WAITING_COLOR)),
        );
    }
    if (st === "working") {
      return svg("mods/workspace-chrome/spinner.svg")
        .size(12)
        .mx(1)
        .flex_none()
        .text_color(t.working)
        .spin(900);
    }
    if (st === "idle" && isWaiting) {
      return div().size(8).mx(3).flex_none().rounded(4).bg(WAITING_COLOR);
    }
    if (st === "idle") {
      return div()
        .size(7)
        .mx(3)
        .flex_none()
        .rounded(4)
        .border(1.5)
        .border_color(t.idle ?? t.dim);
    }
    return div().size(7).mx(3).flex_none().rounded(4).bg(t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    if (props()?.agentMenu) return this.agentMenu(t);

    const collapsed = narrow();
    const sort = sortOf();
    const waitingSet = readSet(WAITING_KEY);
    const unreadSet = readSet(UNREAD_KEY);
    const pinnedTabIds = readSet(PINNED_TABS_KEY);
    const dismissedSleeping = readSet(DISMISSED_SLEEPING_KEY);

    const liveList = agents();
    const all = terminals();
    const allPanes = panes();
    const allSpaces = spaces();
    this.migratePins(all);

    const now = Date.now();
    this.syncKnownAgents(liveList, allPanes, dismissedSleeping, now);

    const liveAddrs = new Set(liveList.map((a) => a.address));
    const tabMeta = new Map();
    const spaceOrder = new Map();
    allSpaces.forEach((sp, si) => {
      spaceOrder.set(sp.id, si);
      (sp.tabs ?? []).forEach((tb, ti) => {
        tabMeta.set(tb.id, { space: sp, tab: tb, spaceOrder: si, tabOrder: ti });
      });
    });

    const sleepingList = [];
    allPanes.forEach((p, pi) => {
      if (!p.terminal || liveAddrs.has(p.terminal) || dismissedSleeping.has(p.terminal)) return;
      const wasAgent = Boolean(this.knownAgents[p.terminal] || p.app || this.changed[p.terminal]);
      if (!wasAgent) return;
      const meta = tabMeta.get(p.tab);
      if (!meta) return;
      sleepingList.push({
        address: p.terminal,
        pane: p.pane,
        space: meta.space.id,
        space_name: meta.space.name,
        tab: p.tab,
        tab_index: meta.tab.index,
        tab_name: meta.tab.name,
        status: "sleeping",
        since: this.changed[p.terminal]?.at ?? this.knownAgents[p.terminal]?.lastSeen ?? null,
        app: p.app ?? this.knownAgents[p.terminal]?.app ?? null,
        program: this.resolveSleepingProgram(p, p.terminal),
        title: p.title,
        pane_name: p.name,
        seq: 0,
        pinned: false,
        focused: p.focused,
        sleeping: true,
        _paneOrder: pi,
      });
    });

    const paneOrder = new Map(allPanes.map((p, idx) => [p.pane, idx]));
    let list = [...liveList, ...sleepingList].sort((x, y) => {
      const sx = spaceOrder.get(x.space) ?? 9999;
      const sy = spaceOrder.get(y.space) ?? 9999;
      if (sx !== sy) return sx - sy;
      const tx = tabMeta.get(x.tab)?.tabOrder ?? 9999;
      const ty = tabMeta.get(y.tab)?.tabOrder ?? 9999;
      if (tx !== ty) return tx - ty;
      return (paneOrder.get(x.pane) ?? 9999) - (paneOrder.get(y.pane) ?? 9999);
    });

    const foc = focused();
    const shown = foc?.agent;
    const focusedPane = foc?.pane ?? null;
    // Clear manual unread only when switching focus into that pane from another pane
    if (focusedPane && focusedPane !== this.lastFocusedPane) {
      const focusedAgent = liveList.find((a) => a.pane === focusedPane);
      if (focusedAgent) {
        this.unseenDone.delete(focusedAgent.address);
        if (unreadSet.has(focusedAgent.address)) {
          removeFromSharedSet(UNREAD_KEY, focusedAgent.address);
          unreadSet.delete(focusedAgent.address);
        }
      }
      this.lastFocusedPane = focusedPane;
    }

    // Per-pane read preservation for split tabs + ack background-task reply completions on active focus
    let unreadDirty = false;
    let ackDirty = false;
    const nowSec = Math.floor(Date.now() / 1000);
    const winActive = window()?.active ?? true;
    for (const a of liveList) {
      const live = this.liveStates?.get(a.address);
      const doneTs = Number(live?.last_reply_done_ts || 0);
      if (doneTs > 0) {
        const curAck = Number(this.bgReplyAck[a.address] || 0);
        if (a.focused && winActive && doneTs > curAck) {
          this.bgReplyAck[a.address] = doneTs;
          ackDirty = true;
        } else if (a.status !== "working" && doneTs > curAck) {
          this.bgReplyAck[a.address] = doneTs;
          ackDirty = true;
        } else if (curAck === 0 && nowSec - doneTs > 120) {
          this.bgReplyAck[a.address] = doneTs;
          ackDirty = true;
        }
      }

      const prevRaw = this.prevRawStatus.get(a.address);
      const mainSt = String(live?.agent_state ?? "").trim().toLowerCase();
      const mainBusy = mainSt !== "" && mainSt !== "idle";
      const prevBusy = this.prevMainBusy.get(a.address) ?? false;
      const startedNewTurn =
        (prevRaw !== undefined && prevRaw !== "working" && a.status === "working") ||
        (prevRaw !== undefined && prevRaw !== "blocked" && a.status === "blocked") ||
        (!prevBusy && mainBusy);
      this.prevRawStatus.set(a.address, a.status);
      this.prevMainBusy.set(a.address, mainBusy);

      if (a.status === "done" && !a.focused) {
        this.unseenDone.add(a.address);
      } else if (a.status === "working" || a.status === "blocked") {
        this.unseenDone.delete(a.address);
        if (startedNewTurn && unreadSet.has(a.address)) {
          unreadSet.delete(a.address);
          unreadDirty = true;
        }
      } else if (a.status === "idle") {
        if (a.focused) {
          this.unseenDone.delete(a.address);
        } else if (this.unseenDone.has(a.address)) {
          this.unseenDone.delete(a.address);
          if (!unreadSet.has(a.address)) {
            unreadSet.add(a.address);
            unreadDirty = true;
          }
        }
      }
    }
    if (unreadDirty) setShared(UNREAD_KEY, [...unreadSet]);
    if (ackDirty) {
      try {
        localStorage.setItem("bg_reply_ack", JSON.stringify(this.bgReplyAck));
      } catch {}
    }

    this.listed = new Map(list.map((a) => [a.address, this.effectiveStatus(a, unreadSet)]));

    const keptAddresses = new Set(list.map((a) => a.address));
    this.track(liveList, keptAddresses, now);

    const nested = new Set(collapsed ? [] : liveList.flatMap((a) => this.tree(all, a.address).map((s) => s.t.address)));
    list = list.filter((a) => a.pinned || !nested.has(a.address));

    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);

    const byPriority = sort.id === "priority";
    const kidRank = (k) => {
      const s = kidStatus(k, this.listed);
      return RANK[s === "done" ? "idle" : s] ?? 0;
    };
    const urgency = new Map(
      list.map((a) => [
        a.address,
        a.sleeping
          ? RANK.sleeping
          : Math.max(this.rank(a, unreadSet), ...this.tree(all, a.address).map((s) => kidRank(s.t))),
      ]),
    );
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) {
      list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    }

    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.filter((a) => !a.sleeping).map((a) => a.address));

    const paneById = new Map(allPanes.map((p) => [p.pane, p]));
    const leads = leadPanes(allPanes);
    const tabs = new Map(allSpaces.flatMap((s) => s.tabs).map((tab) => [tab.id, tab]));

    const labels = new Map(
      list.map((a) => {
        const customName = a.pane_name || paneById.get(a.pane)?.name;
        if (customName) return [a.address, customName];
        const tab = tabs.get(a.tab);
        const many = tabCounts.get(a.tab) > 1;
        return [
          a.address,
          tab ? title(many ? { ...tab, named: false } : tab, many || a.sleeping ? a : leads.get(a.tab)) : a.title || a.program?.name || "",
        ];
      }),
    );
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map((a) => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) {
      const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`;
      seen[k] = (seen[k] ?? 0) + 1;
    }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : t[top] ?? t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.toggleFold(a.address, cx);
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    const row = (a, i, subs = [], inSplit = false, displayOverride = null) => {
      const isSleeping = Boolean(a.sleeping);
      const pic = icon(a.program, 15, isSleeping ? t.dim : t.foreground);
      const more = detail.get(a.address);
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      const isWaiting = !isSleeping && waitingSet.has(a.address);
      const isUnread = !isSleeping && unreadSet.has(a.address);
      const effStatus = this.effectiveStatus(a, unreadSet);

      const statusButton = h_flex()
        .id(`st-${a.address}`)
        .h(22)
        .min_w(20)
        .px(2)
        .rounded(5)
        .flex_none()
        .items_center()
        .justify_center()
        .cursor_pointer()
        .when(!isSleeping, (el) => el.hover((s) => s.bg(t.hover)))
        .tooltip(
          isSleeping
            ? "Sleeping (agent exited to save RAM) — click to focus, right-click to Resume or Hide"
            : isWaiting
              ? "Waiting for job (click to clear)"
              : "Click to mark waiting for job",
        )
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (isSleeping) {
            run("pane.focus", { pane: a.pane });
          } else {
            toggleInSharedSet(WAITING_KEY, a.address);
            cx.notify();
          }
        })
        .child(this.status(t, a, byPriority && !a.pinned, isWaiting, isUnread));

      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(a.focused, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .whitespace_nowrap()
              .text_right()
              .text_color(a.focused ? t.foreground : isSleeping ? t.dim : t.muted)
              .child(String(i + 1)),
          )
          .child(
            h_flex()
              .w(16)
              .flex_none()
              .items_center()
              .justify_center()
              .on_click((_e, cx) => {
                cx.stop_propagation();
                if (isSleeping) {
                  run("pane.focus", { pane: a.pane });
                } else {
                  toggleInSharedSet(WAITING_KEY, a.address);
                  cx.notify();
                }
              })
              .child(this.status(t, a, true, isWaiting, isUnread)),
          );
      }

      const when = this.since(a);
      const idle = (effStatus === "idle" || effStatus === "sleeping") && !a.focused && !isWaiting;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));

      const full = byPriority || isPinned;
      const baseName = full
        ? a.space_name || label(a)
        : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      const isSecondaryDup = Boolean(displayOverride);
      const name = displayOverride ?? baseName;
      const paneInfo = paneById.get(a.pane);

      return h_flex()
        .id(`ag-${a.address}`)
        .relative()
        .pl(10)
        .pr(6)
        .h(inSplit ? 25 : 27)
        .flex_none()
        .rounded(6)
        .items_center()
        .gap(8)
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(a.focused ? t.selected : t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          openOverlay({
            mod: "my-agents",
            kind: "popup",
            width: 224,
            height: isSleeping ? (a.pane_name ? 198 : 168) : (a.pane_name ? 228 : 196),
            props: {
              agentMenu: {
                address: a.address,
                pane: a.pane,
                space: a.space,
                pinned: a.pinned,
                pane_name: a.pane_name,
                cwd: paneInfo?.cwd ?? null,
                sleeping: isSleeping,
                agentKey: a.program?.key ?? null,
                agentName: a.program?.name ?? null,
                liveConvId: this.liveStates?.get(a.address)?.conv_id ?? null,
              },
            },
          });
        })
        // Left accent bar for focused agent row
        .when(a.focused, (el) =>
          el.child(div().absolute().left(2).top(5).bottom(5).w(2.5).rounded(2).bg(t.accent)),
        )
        .when(Boolean(pic), (el) =>
          el.child(
            div()
              .id(`agent-fold-${a.address}`)
              .when(isSleeping, (el) => el.opacity(0.5))
              .when(subs.length > 0, (el) =>
                el.on_click((_e, cx) => {
                  cx.stop_propagation();
                  this.toggleFold(a.address, cx);
                }),
              )
              .child(pic),
          ),
        )
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .gap(5)
            .items_center()
            .child(
              div()
                .min_w(0)
                .max_w(full && more ? 120 : 200)
                .truncate()
                .when(a.focused, (el) => el.font_medium())
                .text_color(
                  isSleeping
                    ? a.focused
                      ? t.foreground
                      : t.muted
                    : a.focused || !idle
                      ? t.foreground
                      : isSecondaryDup
                        ? t.dim
                        : t.foreground,
                )
                .child(name),
            )
            .when(full && Boolean(more), (el) =>
              el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`)),
            ),
        )
        .when(Boolean(machine), (el) => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(subs.length > 0, (el) => el.child(fold(a, subs)))
        .when(!isSleeping && this.hovered === a.address, (el) => el.child(pin))
        .when((isSleeping || this.hovered !== a.address) && Boolean(when), (el) =>
          el.child(
            div()
              .flex_none()
              .text_size(10.5)
              .text_color(withAlpha(t.muted, isSleeping ? "99" : "bb"))
              .child(duration(now - when)),
          ),
        )
        .child(statusButton);
    };

    const withKids = (a, i, inSplit = false, displayOverride = null) => {
      const subs = collapsed || a.sleeping ? [] : this.tree(all, a.address);
      const r = row(a, i, subs, inSplit, displayOverride);
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    const spaceById = new Map(allSpaces.map((s) => [s.id, s]));

    // Build groups: Pinned agents, then spaces (grouped, including pinned shell tabs) or priority sections
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned, pinnedTabs: [] }] : [];
    if (byPriority) {
      for (const a of rest) {
        const r = rankOf(a) ?? RANK.idle;
        const id = `sec-${r}`;
        if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
        else {
          groups.push({
            id,
            label: SECTION[r],
            status: SECTION_STATUS[r],
            members: [a],
            pinnedTabs: [],
          });
        }
      }
    } else {
      const restBySpace = new Map();
      for (const a of rest) {
        if (!restBySpace.has(a.space)) restBySpace.set(a.space, []);
        restBySpace.get(a.space).push(a);
      }
      for (const sp of allSpaces) {
        const members = restBySpace.get(sp.id) ?? [];
        const pinnedTabs = (sp.tabs ?? [])
          .map((tb, index) => ({ tab: tb, index }))
          .filter(({ tab: tb }) => pinnedTabIds.has(tb.id) && !tabCounts.has(tb.id));
        if (!members.length && !pinnedTabs.length) continue;
        const tabOrder = new Map((sp.tabs ?? []).map((tb, index) => [tb.id, index]));
        groups.push({
          id: `sp-${sp.id}`,
          spaceId: sp.id,
          label: sp.name || "~",
          status: null,
          members,
          pinnedTabs,
          tabOrder,
        });
      }
    }

    const pinnedTabRow = (sp, tb) => {
      const lead = leads.get(tb.id);
      const isFocused = Boolean(sp.active && tb.active);
      const name = tb.named ? tb.name : lead?.program?.name || tb.name || "Terminal";
      return h_flex()
        .id(`ptab-${tb.id}`)
        .relative()
        .pl(10)
        .pr(6)
        .h(27)
        .flex_none()
        .rounded(6)
        .items_center()
        .gap(7)
        .when(isFocused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(isFocused ? t.selected : t.hover))
        .on_click(() => (lead ? run("pane.focus", { pane: lead.pane }) : run("tab.select", { id: tb.id })))
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          openOverlay({
            mod: "my-tabs",
            kind: "popup",
            width: 210,
            height: 136,
            props: { tabMenu: { id: tb.id, space: sp.id } },
          });
        })
        .when(isFocused, (el) =>
          el.child(div().absolute().left(2).top(5).bottom(5).w(2.5).rounded(2).bg(t.accent)),
        )
        .child(svg("mods/workspace-chrome/terminal.svg").size(14).flex_none().text_color(isFocused ? t.foreground : t.muted))
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .when(isFocused, (el) => el.font_medium())
            .text_color(isFocused ? t.foreground : t.muted)
            .child(name),
        )
        .child(
          div()
            .flex_none()
            .px(4)
            .text_size(10)
            .text_color(withAlpha(t.dim, "aa"))
            .child("sh"),
        );
    };

    const isLightChrome = (() => {
      const hex = (t.chrome || "").replace("#", "");
      if (hex.length < 6) return false;
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return (r * 299 + g * 587 + b * 114) / 1000 > 128;
    })();
    const SPACE_COLORS = isLightChrome
      ? ["#1e66f5", "#248232", "#d95f02", "#7c3aed", "#0d8a8a", "#d6336c", "#b86e00"]
      : ["#89b4fa", "#a6e3a1", "#fab387", "#cba6f7", "#94e2d5", "#f38ba8", "#f9e2af"];

    const renderGroup = (g, gi) => {
      const isFirst = gi === 0;
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => {
        const s = this.effectiveStatus(a, unreadSet);
        return (RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m;
      }, null);
      const anyWaiting = g.members.some((a) => !a.sleeping && waitingSet.has(a.address));
      const spObj = g.spaceId ? spaceById.get(g.spaceId) : null;
      const hasFocused = g.members.some((a) => a.focused) || Boolean(spObj?.active && (g.pinnedTabs ?? []).some(({ tab }) => tab.active));
      const liveMemberCount = g.members.filter((a) => !a.sleeping).length;
      const sleepingMemberCount = g.members.filter((a) => a.sleeping).length;
      const totalCount = g.members.length + (g.pinnedTabs?.length ?? 0);
      const countBadge =
        !byPriority && g.spaceId && sleepingMemberCount > 0
          ? `${liveMemberCount}/${totalCount}`
          : String(totalCount);
      const groupColor = t[g.status] ?? SPACE_COLORS[gi % SPACE_COLORS.length];
      const headerBg = hasFocused
        ? withAlpha(groupColor, isLightChrome ? "55" : "42")
        : withAlpha(groupColor, isLightChrome ? "38" : "28");
      const bodyBg = hasFocused
        ? withAlpha(groupColor, isLightChrome ? "24" : "1c")
        : withAlpha(groupColor, isLightChrome ? "16" : "10");
      const groupBorder = hasFocused
        ? withAlpha(groupColor, isLightChrome ? "99" : "77")
        : withAlpha(groupColor, isLightChrome ? "55" : "3d");
      const labelColor = t[g.status] ?? t.foreground;

      const headerEl = h_flex()
        .id(g.id)
        .relative()
        .h(27)
        .pl(11)
        .pr(8)
        .bg(headerBg)
        .when(open, (el) => el.border_b(1).border_color(withAlpha(groupColor, isLightChrome ? "44" : "33")))
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(12.5)
        .font_semibold()
        .cursor_pointer()
        .hover((s) => s.bg(withAlpha(groupColor, isLightChrome ? "60" : "4a")).text_color(t.foreground))
        .on_click((_e, cx) => this.toggleFold(g.id, cx))
        .child(div().absolute().left(0).top(0).bottom(0).w(3.5).bg(groupColor))
        .child(
          svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`)
            .size(11)
            .flex_none()
            .text_color(hasFocused ? groupColor : t.muted),
        )
        .child(div().truncate().text_color(labelColor).child(g.label || "~"))
        .child(div().flex_1())
        .when(!open && !byPriority && ((top && top !== "idle" && top !== "sleeping") || anyWaiting), (el) =>
          el.child(this.status(t, { status: top || "idle" }, true, anyWaiting, false)),
        )
        .child(
          div()
            .px(5)
            .h(16)
            .rounded(8)
            .bg(withAlpha(t.chrome, "cc"))
            .flex()
            .items_center()
            .text_size(10.5)
            .font_medium()
            .text_color(t.muted)
            .child(countBadge),
        );

      return [
        v_flex()
          .id(`grp-${g.id}`)
          .mt(isFirst ? 2 : 10)
          .rounded(7)
          .overflow_hidden()
          .bg(bodyBg)
          .border(1)
          .border_color(groupBorder)
          .child(headerEl)
          .when(open, (el) =>
            el.child(
              v_flex()
                .relative()
                .py(4)
                .pr(3)
                .pl(2)
                .child(div().absolute().left(0).top(0).bottom(0).w(3).bg(withAlpha(groupColor, "99")))
                .children(renderGroupMembers(g)),
            ),
          ),
      ];
    };

    // High-contrast, ultra-scannable grouping:
    // - Clean dark canvas so text, brackets and status dots pop
    // - Deduplicate repeated tab titles inside split tabs (2nd/3rd identical panes show subtle `#2`, `#3`)
    // - Subtle hairline divider between tabs so each tab is visually distinct and never blurs into a wall
    const renderGroupMembers = (g) => {
      const bracketColor = withAlpha(t.muted ?? t.foreground, "aa");
      const bracketFocused = t.accent;
      const tabDivider = withAlpha(t.foreground, isLightChrome ? "2e" : "26");

      if (byPriority || g.id === "pinned") {
        return [
          v_flex()
            .pl(4)
            .gap(2)
            .children(g.members.flatMap((a, idx) => withKids(a, idx, false))),
        ];
      }

      const chunks = [];
      for (const a of g.members) {
        if (chunks.at(-1)?.tab === a.tab) chunks.at(-1).items.push(a);
        else chunks.push({ kind: "agent", tab: a.tab, order: g.tabOrder?.get(a.tab) ?? 9999, items: [a] });
      }
      const spObj = g.spaceId ? spaceById.get(g.spaceId) : null;
      for (const pt of g.pinnedTabs ?? []) {
        chunks.push({ kind: "pinned_tab", tab: pt.tab.id, order: pt.index, tabObj: pt.tab });
      }
      chunks.sort((x, y) => x.order - y.order);

      const singleDot = (isFocused) =>
        div()
          .absolute()
          .left(0)
          .top(11.5)
          .size(4)
          .rounded(2)
          .bg(isFocused ? bracketFocused : withAlpha(t.muted ?? t.foreground, "88"));

      const agentDisplayName = (a) => {
        const more = detail.get(a.address);
        return more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      };

      let idx = 0;
      const items = chunks.map((ch, ci) => {
        const wrapTab = (id, inner) =>
          v_flex()
            .id(id)
            .when(ci > 0, (el) => el.mt(4).pt(4).border_t(1).border_color(tabDivider))
            .child(inner);

        if (ch.kind === "pinned_tab") {
          const isFocused = Boolean(spObj?.active && ch.tabObj?.active);
          return wrapTab(
            `tabpin-${ch.tab}`,
            v_flex()
              .relative()
              .pl(8)
              .gap(0)
              .child(singleDot(isFocused))
              .child(pinnedTabRow(spObj, ch.tabObj)),
          );
        }
        const isSplit = ch.items.length > 1;
        const hasFocused = ch.items.some((a) => a.focused);
        const firstName = agentDisplayName(ch.items[0]);
        const children = ch.items.flatMap((a, paneIdx) => {
          const dupOverride =
            isSplit && paneIdx > 0 && agentDisplayName(a) === firstName ? `#${paneIdx + 1}` : null;
          return withKids(a, idx++, isSplit, dupOverride);
        });
        if (!isSplit) {
          return wrapTab(
            `tabflat-${ch.tab}`,
            v_flex()
              .relative()
              .pl(8)
              .gap(0)
              .child(singleDot(hasFocused))
              .children(children),
          );
        }
        return wrapTab(
          `tabsplit-${ch.tab}`,
          v_flex()
            .relative()
            .pl(8)
            .gap(0)
            .child(
              div()
                .absolute()
                .left(1)
                .top(3)
                .bottom(3)
                .w(6)
                .rounded_l(4)
                .border_l(2)
                .border_t(2)
                .border_b(2)
                .border_color(hasFocused ? bracketFocused : bracketColor),
            )
            .children(children),
        );
      });

      return [
        v_flex()
          .pl(4)
          .gap(0)
          .children(items),
      ];
    };

    const rows = collapsed
      ? list.flatMap((a, i) => withKids(a, i, false))
      : groups.flatMap((g, gi) => renderGroup(g, gi));

    const blockedCount = liveList.filter((a) => a.status === "blocked" || this.isBgConfirmBlocked(a)).length;
    const liveTotal = list.filter((a) => !a.sleeping).length;
    const sleepingTotal = list.filter((a) => a.sleeping).length;

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(14)
            .h(32)
            .pt(4)
            .pb(2)
            .flex_none()
            .items_center()
            .justify_between()
            .child(
              h_flex()
                .gap(6)
                .items_center()
                .text_size(11.5)
                .font_medium()
                .text_color(t.dim)
                .child("Agents")
                .when(liveTotal > 0 || sleepingTotal > 0, (el) =>
                  el.child(div().opacity(0.8).child(String(liveTotal))),
                )
                .when(sleepingTotal > 0, (el) =>
                  el.child(div().opacity(0.6).child(`· ${sleepingTotal} zz`)),
                )
                .when(blockedCount > 0, (el) =>
                  el.child(
                    div()
                      .text_color(t.blocked)
                      .child(`${blockedCount} ${blockedCount === 1 ? "needs" : "need"} you`),
                  ),
                ),
            )
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() =>
                  openOverlay({ mod: "my-agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }),
                )
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(
          div()
            .px(12)
            .text_size(12)
            .text_color(t.dim)
            .child("No agent status yet. Agents show up here when they report their status."),
        ),
      )
      .child(
        v_flex()
          .id("ag-list")
          .flex_1()
          .min_h(0)
          .px(collapsed ? 0 : 8)
          .overflow_y_scrollbar()
          .mode("always")
          .children(rows),
      )
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}

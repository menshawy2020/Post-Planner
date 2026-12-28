/* Post Planner website: sign-in, storage and "ask Claude" for the planner screen in index.html.
   The planner code was first written for a Claude page, so this file gives it the same
   window.claude.use('db' | 'comments' | 'downloads' | 'desktop') it expects, backed by Supabase. */
(function () {
  "use strict";
  var cfg = window.PP_CONFIG;
  var sb = null;
  var PP = (window.PP = {});
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };

  // ---------- install (Android / Windows prompt, iPhone hint)
  var deferredPrompt = null;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); deferredPrompt = e; renderInstall(); });
  window.addEventListener("appinstalled", function () { deferredPrompt = null; renderInstall(); });
  var standalone = function () { return matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; };
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  function renderInstall() {
    var box = document.getElementById("ppinstall"); if (!box) return;
    box.innerHTML = "";
    if (standalone()) return;
    if (deferredPrompt) {
      var b = document.createElement("button"); b.className = "primary small"; b.textContent = "Install app";
      b.onclick = async function () { var p = deferredPrompt; deferredPrompt = null; p.prompt(); try { await p.userChoice; } catch (e) {} renderInstall(); };
      box.appendChild(b);
    } else if (isIOS) {
      var h = document.createElement("button"); h.className = "small"; h.textContent = "Install app";
      h.onclick = function () { toast("In Safari, tap Share, then Add to Home Screen."); };
      box.appendChild(h);
    }
  }
  if ("serviceWorker" in navigator) window.addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });

  function toast(t) { var el = document.getElementById("toast"); if (!el) return; el.textContent = t; el.classList.add("on"); clearTimeout(toast._t); toast._t = setTimeout(function () { el.classList.remove("on"); }, 3200); }

  // ---------- sign-in gate
  var ready, readyResolve;
  ready = new Promise(function (r) { readyResolve = r; });
  var toEmail = function (u) { return String(u).trim().toLowerCase() + "@" + cfg.emailDomain; };

  function gate(html) {
    var g = document.getElementById("ppgate");
    if (!g) { g = document.createElement("div"); g.id = "ppgate"; document.body.appendChild(g); }
    g.innerHTML = '<div class="ppcard"><div class="brand"><span class="logo"><i></i></span>POST PLANNER</div>' + html + "</div>";
    g.classList.remove("hide");
    return g;
  }
  function hideGate() { var g = document.getElementById("ppgate"); if (g) g.classList.add("hide"); }

  async function showSignIn(msg) {
    var open = false;
    try { var r = await sb.rpc("pp_setup_open"); open = r.data === true; } catch (e) {}
    if (open) return showCreate();
    var g = gate('<h1>Sign in</h1><p class="sub">Use your Post Planner username and password. You stay signed in on this device.</p>' +
      '<form id="ppf"><input id="ppu" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Username" required aria-label="Username">' +
      '<input id="ppp" type="password" autocomplete="current-password" placeholder="Password" required aria-label="Password">' +
      '<button class="primary" type="submit">Sign in</button></form><p class="pperr" id="ppmsg" role="status">' + esc(msg || "") + "</p>");
    var u = g.querySelector("#ppu"); try { u.value = localStorage.getItem("pp-user") || ""; } catch (e) {}
    g.querySelector("#ppf").onsubmit = async function (ev) {
      ev.preventDefault();
      var m = g.querySelector("#ppmsg"); m.textContent = "Signing in…";
      try { localStorage.setItem("pp-user", u.value.trim().toLowerCase()); } catch (e) {}
      var res = await sb.auth.signInWithPassword({ email: toEmail(u.value), password: g.querySelector("#ppp").value });
      if (res.error) { m.textContent = /invalid login/i.test(res.error.message) ? "Wrong username or password." : res.error.message; return; }
      afterSignIn(res.data.session);
    };
  }
  function showCreate() {
    var g = gate('<h1>Create your account</h1><p class="sub">Pick the username and password you will use to open Post Planner on your phone and laptop. Only one account can be made, so this site will be yours alone.</p>' +
      '<form id="ppc"><input id="ppu" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Username (3 to 30 letters or numbers)" required aria-label="Username">' +
      '<input id="ppp" type="password" autocomplete="new-password" minlength="10" placeholder="Password (10 characters or more)" required aria-label="Password">' +
      '<input id="ppp2" type="password" autocomplete="new-password" placeholder="Password again" required aria-label="Password again">' +
      '<button class="primary" type="submit">Create account</button></form><p class="pperr" id="ppmsg" role="status"></p>');
    g.querySelector("#ppc").onsubmit = async function (ev) {
      ev.preventDefault();
      var m = g.querySelector("#ppmsg"), u = g.querySelector("#ppu").value.trim().toLowerCase(), p = g.querySelector("#ppp").value;
      if (p !== g.querySelector("#ppp2").value) { m.textContent = "The two passwords are different."; return; }
      m.textContent = "Creating your account…";
      var r = await sb.rpc("pp_create_account", { p_username: u, p_password: p });
      if (r.error) { m.textContent = r.error.message; return; }
      try { localStorage.setItem("pp-user", u); } catch (e) {}
      var res = await sb.auth.signInWithPassword({ email: toEmail(u), password: p });
      if (res.error) { m.textContent = "Account made, but signing in failed: " + res.error.message; return; }
      afterSignIn(res.data.session);
    };
  }
  var started = false;
  async function afterSignIn(session) {
    if (!session || started) return;
    started = true; hideGate();
    var nm = document.getElementById("ppwho"); if (nm) nm.textContent = (session.user.user_metadata && session.user.user_metadata.username) || "";
    try { await firstImport(); } catch (e) { console.error(e); toast("Could not bring over the old posts: " + (e.message || e)); }
    readyResolve(true);
    startRequests();
  }
  // One time only: if the planner is empty, bring in the posts, clips and campaigns from the old planner (media/seed.bin).
  async function firstImport() {
    var c = await sb.from("posts").select("id", { count: "exact", head: true });
    if (c.error || c.count > 0) return;
    var b; try { b = await PP.getBlob("seed"); } catch (e) { return; }
    var seed = JSON.parse(await b.text());
    for (var col of ["posts", "clips", "campaigns"]) {
      var rows = (seed[col] || []).map(function (x) { return { id: x.id, data: x.data }; });
      if (!rows.length) continue;
      var r = await sb.from(col).upsert(rows, { onConflict: "id", ignoreDuplicates: true });
      if (r.error) throw r.error;
    }
    toast("Your posts from the old planner are here.");
  }
  PP.signOut = async function () { await sb.auth.signOut(); location.reload(); };

  // ---------- documents (posts, clips, campaigns)
  var listeners = {}; // col -> [cb]
  async function fetchCol(col) {
    var r = await sb.from(col).select("id,data").order("id");
    if (r.error) throw r.error;
    return r.data;
  }
  async function refresh(col) {
    var ls = listeners[col]; if (!ls || !ls.length) return;
    try {
      var rows = await fetchCol(col);
      var snap = { docs: rows.map(function (x) { return { id: x.id, data: function () { return x.data || {}; } }; }), metadata: { fromCache: false } };
      ls.forEach(function (l) { try { l.cb(snap); } catch (e) { console.error(e); } });
    } catch (e) { ls.forEach(function (l) { l.err && l.err(e); }); }
  }
  var splitPath = function (path) { var i = path.indexOf("/"); return [path.slice(0, i), path.slice(i + 1)]; };
  var db = {
    collection: function (col) {
      return {
        onSnapshot: function (cb, err) {
          (listeners[col] = listeners[col] || []).push({ cb: cb, err: err });
          refresh(col);
          sb.channel("pp-" + col).on("postgres_changes", { event: "*", schema: "public", table: col }, function () { refresh(col); }).subscribe();
          return function () {};
        }
      };
    },
    doc: function (path) {
      var p = splitPath(path), col = p[0], id = p[1];
      return {
        update: async function (fields) {
          var r = await sb.rpc("pp_patch", { col: col, doc_id: id, patch: fields });
          if (r.error) throw r.error; refresh(col);
        },
        set: async function (data) {
          var r = await sb.from(col).upsert({ id: id, data: data });
          if (r.error) throw r.error; refresh(col);
        },
        delete: async function () {
          var r = await sb.from(col).delete().eq("id", id);
          if (r.error) throw r.error; refresh(col);
        }
      };
    }
  };
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && started) Object.keys(listeners).forEach(refresh); });

  // ---------- "ask Claude": every press waits in the requests table for the 12-hour check
  function kindOf(t) {
    if (/^Please post this to/i.test(t)) return "post";
    if (/^Please make a voiced reel/i.test(t)) return "reel";
    if (/^Please plan next week/i.test(t)) return "plan_week";
    if (/^I approve this clip/i.test(t)) return "clip_post";
    if (/^I joined the Content Rewards/i.test(t)) return "clips_make";
    if (/^Please search Content Rewards/i.test(t)) return "campaigns_find";
    if (/^Please help me join the Content Rewards/i.test(t)) return "clips_join";
    return "other";
  }
  var comments = {
    canSendToClaude: async function () { return "available"; },
    anchorFor: async function (el) {
      var c = el && el.closest && el.closest('[id^="card_"],[id^="clip_"]');
      return c ? { postId: c.id.replace(/^(card|clip)_/, "") } : {};
    },
    sendToClaude: async function (o) {
      var t = String(o.text), m = t.match(/\bid ([\w.-]+)\)/) || t.match(/post ([0-9]{4}-[0-9]{2}-[0-9]{2}-[\w-]+) \(/) || t.match(/campaign id ([\w.-]+) /);
      var kind = kindOf(t);
      var r = await sb.from("requests").insert({ kind: kind, post_id: (m && m[1]) || (o.anchor && o.anchor.postId) || null, text: t.slice(0, 6000) }).select("id").single();
      if (r.error) throw r.error;
      loadRequests();
      if (kind === "post") showStartNow(t, r.data && r.data.id);
    }
  };

  // ---------- "Start now": copy the request and open Claude, so the chat starts on it right away
  var CLAUDE_URL = "https://claude.ai/messages";
  function showStartNow(text, id) {
    var msg = text + (id ? "\n\n(Post Planner request " + id + ". Start on it now and mark it working so the hourly check skips it.)" : "");
    var old = document.getElementById("ppstart"); if (old) old.remove();
    var d = document.createElement("div");
    d.id = "ppstart";
    d.setAttribute("role", "dialog");
    d.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9999;width:min(420px,92vw);background:var(--panel,#1c1c1f);color:var(--ink,#eee);border:1px solid var(--line,#333);border-radius:14px;padding:14px 16px;box-shadow:0 8px 30px rgba(0,0,0,.4)";
    d.innerHTML = '<b>Saved. Want Claude to start right now?</b><p style="margin:6px 0 10px;font-size:14px;opacity:.85">Tap Start now, then paste in your Claude chat and send. Otherwise Claude picks it up at the next hourly check. It always asks you before anything is published.</p>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end"><button class="small" data-ppstart="close">Later</button><button class="primary" data-ppstart="go">Start now</button></div>';
    document.body.appendChild(d);
    d.addEventListener("click", async function (e) {
      var b = e.target.closest("button"); if (!b) return;
      if (b.dataset.ppstart === "go") {
        var ok = true;
        try { await navigator.clipboard.writeText(msg); } catch (err) { ok = false; }
        window.open(CLAUDE_URL, "_blank", "noopener");
        toast(ok ? "Copied. Paste it in your Claude chat and send." : "Copy was blocked. Use Copy request on the post, then paste it in your Claude chat.");
      }
      d.remove();
    });
  }

  // ---------- requests panel
  var reqs = [];
  var KIND = { post: "Post it", reel: "Make reel", plan_week: "Plan next week", clip_post: "Post clip", clips_make: "Make clips", clips_join: "Join campaign", campaigns_find: "Find campaigns", other: "Request" };
  var STATE = { pending: "Waiting", working: "Claude is on it", done: "Done", failed: "Couldn't finish", cancelled: "Cancelled" };
  async function loadRequests() {
    var r = await sb.from("requests").select("id,kind,post_id,status,note,created_at,done_at").order("created_at", { ascending: false }).limit(40);
    if (r.error) return;
    reqs = r.data; renderReqBtn(); renderReqPanel();
  }
  function startRequests() {
    loadRequests();
    sb.channel("pp-requests").on("postgres_changes", { event: "*", schema: "public", table: "requests" }, loadRequests).subscribe();
  }
  function renderReqBtn() {
    var b = document.getElementById("reqbtn"); if (!b) return;
    var n = reqs.filter(function (x) { return x.status === "pending" || x.status === "working"; }).length;
    b.textContent = n ? "Claude: " + n + " waiting" : "Claude requests";
    b.classList.toggle("primary", n > 0);
  }
  function when(s) { try { return new Date(s).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); } catch (e) { return s; } }
  function renderReqPanel() {
    var p = document.getElementById("reqpanel"); if (!p || p.classList.contains("hide")) return;
    var list = reqs.length ? reqs.map(function (x) {
      return '<li class="req ' + esc(x.status) + '"><div><b>' + esc(KIND[x.kind] || x.kind) + "</b>" + (x.post_id ? ' <span class="clock">' + esc(x.post_id) + "</span>" : "") +
        '<div class="clock" style="text-align:left">' + esc(when(x.created_at)) + "</div>" + (x.note ? '<p class="rnote">' + esc(x.note) + "</p>" : "") + "</div>" +
        '<div class="rside"><span class="badge' + (x.status === "done" ? " ok" : "") + '">' + esc(STATE[x.status] || x.status) + "</span>" +
        (x.status === "pending" ? '<button class="small" data-reqcancel="' + esc(x.id) + '">Cancel</button>' : "") + "</div></li>";
    }).join("") : '<li class="clock" style="text-align:left">No requests yet. The Claude buttons on posts and clips save one here.</li>';
    p.querySelector("ul").innerHTML = list;
  }
  document.addEventListener("click", async function (e) {
    var b = e.target.closest("button"); if (!b) return;
    if (b.id === "reqbtn") { var p = document.getElementById("reqpanel"); p.classList.toggle("hide"); renderReqPanel(); return; }
    if (b.id === "reqclose") { document.getElementById("reqpanel").classList.add("hide"); return; }
    if (b.id === "ppout") { PP.signOut(); return; }
    if (b.dataset.reqcancel) {
      b.disabled = true;
      var r = await sb.from("requests").update({ status: "cancelled" }).eq("id", b.dataset.reqcancel).eq("status", "pending");
      if (r.error) toast("Could not cancel: " + r.error.message); else { toast("Cancelled"); loadRequests(); }
    }
  });

  // ---------- slides and videos: stored encrypted in media/<id>.bin, opened with the owner's key
  var keyP = null, urls = {}, pending = {};
  function getKey() {
    return keyP || (keyP = sb.rpc("pp_media_key").then(function (r) {
      if (r.error || !r.data) throw r.error || new Error("no media key");
      var raw = Uint8Array.from(atob(r.data), function (c) { return c.charCodeAt(0); });
      return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    }));
  }
  function sniff(b) {
    if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
    if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
    if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return "image/webp";
    if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return "video/mp4";
    return "application/octet-stream";
  }
  PP.getBlob = function (id) {
    if (pending[id]) return pending[id];
    return (pending[id] = (async function () {
      var res = await fetch("media/" + encodeURIComponent(id) + ".bin");
      if (!res.ok) throw new Error("media " + res.status);
      var buf = new Uint8Array(await res.arrayBuffer());
      var key = await getKey();
      var plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12)));
      return new Blob([plain], { type: sniff(plain) });
    })().catch(function (e) { delete pending[id]; throw e; }));
  };
  function urlFor(id) { return urls[id] || (urls[id] = PP.getBlob(id).then(function (b) { return URL.createObjectURL(b); })); }
  function fill(root) {
    (root.querySelectorAll ? root : document).querySelectorAll("[data-mid],[data-mposter]").forEach(function (el) {
      var id = el.getAttribute("data-mid"), poster = el.getAttribute("data-mposter");
      if (id && !el.dataset.mdone) { el.dataset.mdone = "1"; urlFor(id).then(function (u) { el.src = u; }, function () { el.alt = "Could not open this file"; }); }
      if (poster && !el.dataset.pdone) { el.dataset.pdone = "1"; urlFor(poster).then(function (u) { el.poster = u; }, function () {}); }
    });
  }
  new MutationObserver(function (ms) { if (!started) return; ms.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1) fill(n); }); }); })
    .observe(document.documentElement, { childList: true, subtree: true });

  // ---------- downloads
  var downloads = {
    save: async function (o) {
      var data = o.data instanceof Blob ? o.data : new Blob([o.data]);
      var a = document.createElement("a"); a.href = URL.createObjectURL(data); a.download = o.filename;
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    }
  };

  window.claude = {
    use: function (name) {
      if (name === "db") return ready.then(function () { setTimeout(function () { fill(document); }, 0); return db; });
      if (name === "comments") return ready.then(function () { return comments; });
      if (name === "downloads") return Promise.resolve(downloads);
      return Promise.resolve(null); // 'desktop': installing is handled by the Install app button instead
    }
  };

  document.addEventListener("DOMContentLoaded", function () {
    renderInstall();
    if (!window.supabase || !cfg) { gate("<h1>Can't load</h1><p class=\"sub\">The sign-in library didn't load. Check your connection and refresh.</p>"); return; }
    gate('<p class="sub" style="margin:16px 0 0">Opening…</p>');
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: "pp-auth" } });
    PP.sb = sb;
    sb.auth.getSession().then(function (r) { if (r.data && r.data.session) afterSignIn(r.data.session); else showSignIn(); });
    sb.auth.onAuthStateChange(function (ev, session) { if (ev === "SIGNED_OUT") location.reload(); });
  });
})();

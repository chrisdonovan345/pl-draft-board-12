/* Deet 26/27 interactive big board v8 — one equation, pill board */
(() => {
  const STORAGE_KEY = "sister_draft_board_12_v1";
  const PRIOR_INTEL_KEYS = ["deet_draft_board_v2", "deet_draft_board_v1"];
  const NUM_TEAMS = 12;
  const YOUR_SEAT = 12;
  const ROUNDS = 16;
  const TOTAL_PICKS = NUM_TEAMS * ROUNDS;
  function snakeOverall(round, seat) {
    if (round % 2 === 1) return (round - 1) * NUM_TEAMS + seat;
    return (round - 1) * NUM_TEAMS + (NUM_TEAMS - seat + 1);
  }
  const YOUR_PICKS = Array.from({ length: ROUNDS }, (_, i) => snakeOverall(i + 1, YOUR_SEAT));
  /** Snapshot columns on big board for multi-pick value */
  const VALUE_PREVIEW_PICKS = [12, 13, 36, 60, 84, 108];
  const TEAM_LABELS = Array.from({ length: NUM_TEAMS }, (_, i) =>
    i === YOUR_SEAT - 1 ? "YOU" : `T${i + 1}`
  );

  /**
   * Value vs this pick, scaled by pick number.
   * dropPct = (thisPick − fairRank) / thisPick
   * A 3-pick fall at 20 (15%) is a steal; the same 3 at 80 (3.75%) is only early.
   */
  const VALUE_DEFAULT = {
    excellent_drop: 0.15,
    good_drop: 0.06,
    bad_reach: -0.08,
    adp_steal: 0.12,
    adp_early: -0.08,
    adp_very_early: -0.20,
  };

  function valueCfg() {
    return (state.eq && state.eq.value) || VALUE_DEFAULT;
  }

  /** @type {{ players: any[], teams: any[], draft: Record<number, string>, overall: number, notes: Record<string,string>, rankOverrides: Record<string,number>, teamNotes: Record<string,string>, history: any[], evalPick: number|null }} */
  let state = {
    players: [],
    teams: [],
    intel: {},
    draft: {}, // overallPick -> player id
    overall: 1,
    notes: {},
    rankOverrides: {},
    teamNotes: {},
    history: [],
    /** Pick number used for "@eval" column; null = use overall */
    evalPick: null,
    eq: null,
    availSort: "fusion",
    availSortAsc: false,
    availPos: ["F", "M", "D", "G"],
    openPick: null,
    availH: 240,
    modalId: null,
    roomStyles: null,
    intelOverrides: {},
    clubOverrides: {},
    usageById: {},
    modalScratch: null,
    modalDirty: false,
    transfers: [],
    transferAdded: {},
    waivers: {},
    shortlists: {},
    pickPopup: null,
    pickPopupQ: "",
    waiverSeeded: false,
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), 2200);
  }

  function save() {
    const payload = {
      draft: state.draft,
      overall: state.overall,
      notes: state.notes,
      rankOverrides: state.rankOverrides,
      teamNotes: state.teamNotes,
      history: state.history.slice(-80),
      evalPick: state.evalPick,
      availH: state.availH,
      availSort: state.availSort,
      availSortAsc: state.availSortAsc,
      availPos: state.availPos,
      roomStyles: state.roomStyles,
      intelOverrides: state.intelOverrides,
      clubOverrides: state.clubOverrides,
      floorCeilOn: "base_2_5",
      sliderScale: "signed",
      floorCeilScale: "discount",
      minutesScale: "abs_3420",
      transferAdded: state.transferAdded,
      waivers: state.waivers,
      shortlists: state.shortlists,
      waiverSeeded: true,
      playerEdits: Object.fromEntries(
        state.players
          .filter((p) => p._edited)
          .map((p) => [p.id, { true_rank: p.true_rank, tier: p.tier, note: p.note }])
      ),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  }

  function loadSaved() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    } catch {
      return null;
    }
  }

  function pickToSeat(overall) {
    const round = Math.ceil(overall / NUM_TEAMS);
    const idx = (overall - 1) % NUM_TEAMS;
    const seat = round % 2 === 1 ? idx + 1 : NUM_TEAMS - idx;
    return { round, seat };
  }

  function isYourPick(n) {
    return YOUR_PICKS.includes(n);
  }

  function overallFor(round, seat) {
    return snakeOverall(round, seat);
  }

  /** Real picks locked; remaining slots = next-best by the live equation. */
  function projectedSlots() {
    const map = {};
    const used = new Set();
    for (let i = 1; i <= TOTAL_PICKS; i++) {
      const id = state.draft[i];
      if (id) {
        const p = playerById(id);
        if (p) {
          map[i] = { p, locked: true };
          used.add(id);
        }
      }
    }
    const pool = sortedPlayers().filter((p) => !p.gone && !used.has(p.id));
    let j = 0;
    for (let i = 1; i <= TOTAL_PICKS; i++) {
      if (!map[i]) map[i] = { p: pool[j++] || null, locked: false };
    }
    return map;
  }

  function applyAvailHeight(h) {
    const lo = 88;
    const hi = Math.round(window.innerHeight * 0.72);
    state.availH = Math.max(lo, Math.min(hi, Math.round(h)));
    document.documentElement.style.setProperty("--avail-h", `${state.availH}px`);
    document.body.style.setProperty("--avail-h", `${state.availH}px`);
  }

  function deriveRange(p, cats = {}) {
    const f26 = p.f25_26 || 0;
    const h2p = p.h2_pace || 0;
    const proj = p.proj || 0;
    const talent = Math.min(100, Math.max(f26, h2p, proj) / 5.6);
    const minutes = cats.minutes_lock ?? 50;
    const health = cats.health ?? 50;
    const spot = cats.spot_open ?? 50;
    const stay = cats.stay_put ?? 50;
    const brk = cats.breakout ?? 50;
    const xfer = cats.transfer_upside ?? 50;
    let fl =
      0.3 * minutes + 0.24 * health + 0.2 * spot + 0.16 * stay + 0.1 * talent;
    if (p.fading && !p.injury_adj) fl -= 6;
    if (stay < 55) fl -= 14;
    if (health < 40) fl = Math.min(fl, 30);
    if (xfer <= 35) fl -= 8;
    let ceil =
      0.28 * talent +
      0.26 * brk +
      0.16 * (cats.manager_fit ?? 60) +
      0.14 * (cats.cast ?? 60) +
      0.16 * Math.max(talent, brk);
    if (xfer >= 70) ceil += 6;
    return {
      floor: Math.max(0, Math.min(100, Math.round(fl))),
      ceiling: Math.max(0, Math.min(100, Math.round(ceil))),
    };
  }

  function applyEquation(p, eq = state.eq) {
    if (!eq) return;
    const hw = eq.hist;
    const f23 = p.f23_24 || 0;
    const f24 = p.f24_25 || 0;
    const f25 = p.f25_26 || 0;
    const h2p = p.h2_pace || 0;
    let hist;
    if (eq.skip_empty_prior_seasons) {
      const laterOk = f25 >= 80 || h2p >= 80;
      const parts = [
        ["f23_24", f23],
        ["f24_25", f24],
        ["f25_26", f25],
        ["h2_pace", h2p],
      ].filter(([k, v]) => !((k === "f23_24" || k === "f24_25") && laterOk && v < 20));
      const wsum = parts.reduce((s, [k]) => s + hw[k], 0) || 1;
      hist = parts.reduce((s, [k, v]) => s + (hw[k] / wsum) * v, 0);
    } else {
      hist = hw.f23_24 * f23 + hw.f24_25 * f24 + hw.f25_26 * f25 + hw.h2_pace * h2p;
    }
    if (p.rising) hist *= 1 + eq.rise;
    if (p.fading && !p.injury_adj) hist *= 1 - eq.fade;
    const proj = p.proj || 0;
    let hb = eq.hist_blend;
    let pb = eq.proj_blend;
    const pos = p.pos || "";
    if (pos.includes("D") && hist >= eq.elite_d_min_hist && proj && proj < hist * eq.elite_d_proj_ratio) {
      hb = eq.elite_d_hist_blend;
      pb = eq.elite_d_proj_blend;
    } else if (
      hist >= (eq.proj_crush_min_hist || 160) &&
      proj &&
      proj < hist * (eq.proj_crush_ratio || 0.7)
    ) {
      hb = eq.proj_crush_hist_blend;
      pb = eq.proj_crush_proj_blend;
    }
    const base = proj ? hb * hist + pb * proj : hist;
    p.base_raw = Math.round(base * 10) / 10;
    const ww = eq.intel_weights || {};
    const cats = p.intel || {};
    if (cats.base_override != null && cats.base_override !== "" && !Number.isNaN(Number(cats.base_override))) {
      p.fusion_num = Math.round(Number(cats.base_override) * 10) / 10;
    } else {
      p.fusion_num = p.base_raw;
    }
    if (cats.floor == null || cats.ceiling == null) {
      const derived = deriveRange(p, cats);
      if (cats.floor == null) cats.floor = derived.floor;
      if (cats.ceiling == null) cats.ceiling = derived.ceiling;
      p.intel = cats;
    }
    const skip = new Set(["minutes_lock", "minutes_yoy", "floor", "ceiling", "stay_put", "transfer_upside", "base_override"]);
    const sitKeys = Object.keys(ww).filter((k) => !skip.has(k) && ww[k]);
    const wsum = sitKeys.reduce((s, k) => s + ww[k], 0) || 1;
    const other = sitKeys.length
      ? sitKeys.reduce((s, k) => s + (cats[k] != null ? Number(cats[k]) : 0) * ww[k], 0) / wsum
      : 0;
    p.intel_score = Math.round(other * 10) / 10;
    const absMin = minutesAbsOf(p);
    const yoyMin = yoyFromAbs(p, absMin);
    cats.minutes_abs = absMin;
    cats.minutes_yoy = yoyMin;
    const timeMult = Math.max(0.2, Math.min(1.8, 1 + yoyMin / 100));
    let flR = cats.floor != null ? Number(cats.floor) : -40;
    let ceR = cats.ceiling != null ? Number(cats.ceiling) : 40;
    if (flR > 0) flR = flR - 100;
    flR = Math.max(-100, Math.min(0, flR));
    ceR = Math.max(0, ceR);
    cats.floor = flR;
    cats.ceiling = ceR;
    const timed = p.fusion_num * timeMult;
    const boundBase = p.fusion_num || 0;
    const lo = Math.max(0, boundBase * (1 + flR / 100));
    const hi = Math.max(lo, boundBase * (1 + 1.5 * (Math.min(250, ceR) / 250)));
    const scale = eq.intel_scale != null ? Number(eq.intel_scale) : 55;
    const t = Math.max(-1, Math.min(1, other / scale));
    const rw = eq.range_center_w != null ? Number(eq.range_center_w) : 0.18;
    let ev0 = timed + rw * (hi + lo - 2 * timed);
    ev0 = Math.max(lo, Math.min(hi, ev0));
    const score = t >= 0 ? ev0 + t * (hi - ev0) : ev0 + t * (ev0 - lo);
    p.fusion_ev0 = Math.round(ev0 * 10) / 10;
    p.fusion = Math.round(score * 10) / 10;
    p.fusion_lo = Math.round(lo * 10) / 10;
    p.fusion_hi = Math.round(hi * 10) / 10;
    p.intel_adj = p.fusion_num ? Math.round((score / p.fusion_num) * 1000) / 1000 : 1;
    p.sit_adj = timed ? Math.round((score / timed) * 1000) / 1000 : 1;
    p.time_mult = Math.round(timeMult * 1000) / 1000;
    p.eq_version = eq.version;
    p.case = buildCase(p);
  }

  const SIGNED_KEYS = new Set([
    "manager_fit",
    "spot_open",
    "health",
    "cast",
    "stay_put",
    "breakout",
    "transfer_upside",
    "club_situation",
    "club_performance",
    "minutes_yoy",
  ]);

  function isSignedKey(k) {
    return SIGNED_KEYS.has(k) || k === "intel_score" || k === "floor" || k === "ceiling";
  }

  function sliderSpec(k, p) {
    if (k === "base_override") {
      const raw = p && p.base_raw != null ? p.base_raw : p && p.fusion_num != null ? p.fusion_num : 200;
      return { min: 0, max: 900, scale: "base", def: raw, step: 1 };
    }
    if (k === "minutes_yoy") {
      return { min: 0, max: 3420, scale: "minutes", def: lastSeasonMin(p), step: 10 };
    }
    if (k === "floor") return { min: -100, max: 0, scale: "floor", def: -40, step: 1 };
    if (k === "ceiling") return { min: 0, max: 250, scale: "ceil", def: 40, step: 1 };
    if (SIGNED_KEYS.has(k)) return { min: -100, max: 100, scale: "signed", def: 0, step: 1 };
    return { min: 0, max: 100, scale: "abs", def: 50, step: 1 };
  }

  function posBadgesHtml(pos) {
    const parts = String(pos || "")
      .split(/[,\s/+]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.length) return `<span class="pos-badge pos-unknown">—</span>`;
    return `<span class="pos-pills">${parts
      .map((part) => {
        const k = part.charAt(0).toUpperCase();
        const cls = k === "F" || k === "M" || k === "D" || k === "G" ? k : "unknown";
        return `<span class="pos-badge pos-${cls}">${cls === "unknown" ? part : k}</span>`;
      })
      .join("")}</span>`;
  }

  function fmt1(n) {
    if (n == null || n === "" || Number.isNaN(Number(n))) return "—";
    const v = Math.round(Number(n) * 10) / 10;
    return Object.is(v, -0) ? "0" : String(v);
  }

  function fmtSigned(n) {
    if (n == null || Number.isNaN(Number(n))) return "—";
    const v = Math.round(Number(n) * 10) / 10;
    if (v > 0) return `+${v}`;
    return String(v);
  }

  function migrateIntelToSigned(cats) {
    if (!cats || typeof cats !== "object") return cats;
    const out = { ...cats };
    for (const k of SIGNED_KEYS) {
      if (out[k] == null) continue;
      out[k] = Math.max(-100, Math.min(100, Math.round((Number(out[k]) - 50) * 2)));
    }
    return out;
  }

  function clampInt(n, lo, hi) {
    return Math.max(lo, Math.min(hi, Math.round(n)));
  }

  function plusScore(val, start, full) {
    if (val == null) return 0;
    return clampInt(2 + ((val - start) / Math.max(0.001, full - start)) * 8, 1, 10);
  }

  function minusScore(val, start, worst) {
    if (val == null) return 0;
    return -clampInt(2 + ((start - val) / Math.max(0.001, start - worst)) * 8, 1, 10);
  }

  function buildCase(p) {
    const i = p.intel || {};
    const f26 = p.f25_26 || 0;
    const h2p = p.h2_pace || 0;
    const adp = realAdp(p);
    const rank = displayRank(p);
    const fus = p.fusion || p.fusion_num || 0;
    const why = p.intel_why || "";
    const takes = [];
    const skips = [];
    const yoyMin = i.minutes_yoy;
    if (yoyMin != null && yoyMin >= 15) {
      takes.push([plusScore(yoyMin, 15, 50), "Minutes up vs last year. More of the Base is on the pitch."]);
    }
    if (i.manager_fit != null && i.manager_fit >= 56) {
      const hook = why.split(";")[0].trim() || "Manager wants him in the XI";
      takes.push([plusScore(i.manager_fit, 56, 92), `Manager fit: ${hook}.`]);
    }
    if (i.spot_open != null && i.spot_open >= 56) {
      takes.push([plusScore(i.spot_open, 56, 92), "The job is open. Nobody of equal quality is sitting him."]);
    }
    if (i.breakout != null && i.breakout >= 36) {
      takes.push([
        plusScore(i.breakout, 36, 80),
        "Real ceiling: new job, vacated usage, or a year-2 leap that can smash last year's total.",
      ]);
    }
    if (i.club_situation != null && i.club_situation >= 56) {
      takes.push([
        plusScore(i.club_situation, 56, 100),
        "Club situation: the most likely path is a good FPts job (locked role, manager reunion, or a better Premier League landing).",
      ]);
    }
    if (f26 >= 280) {
      takes.push([plusScore(Math.min(f26, 650), 280, 550), `Proven Fantrax volume already (${Math.round(f26)} FPts in 25/26).`]);
    } else if (h2p >= 300) {
      takes.push([plusScore(Math.min(h2p, 600), 300, 500), `H2 pace (${Math.round(h2p)}) is the player you are buying.`]);
    }
    if (p.rising && h2p >= 220) {
      takes.push([7, "H2 was up. The second half is the closer read on 26/27."]);
    }
    if (adp != null && rank && adp >= rank + 12 && fus >= 200) {
      takes.push([plusScore(Math.min(adp - rank, 40), 12, 35), `Room ADP ${adp} is asleep versus board rank ${rank}.`]);
    }
    const lo = p.fusion_lo;
    const hi = p.fusion_hi;
    const timed = (p.fusion_num || 0) * (p.time_mult != null ? p.time_mult : 1);
    if (lo != null && timed > 0 && lo / timed >= 0.85) {
      takes.push([plusScore(lo / timed, 0.85, 1), `Tight downside: even the bad year is about ${fmt1(lo)} FPts (near Base).`]);
    }
    if (hi != null && timed > 0 && hi / timed >= 1.5) {
      takes.push([
        plusScore(Math.min(hi / timed, 2.2), 1.5, 2.0),
        `Wide upside: the good year can reach about ${fmt1(hi)} FPts.`,
      ]);
    }
    if (why && (yoyMin == null || yoyMin >= 0) && i.manager_fit >= 72) {
      takes.push([9, why.endsWith(".") ? why : `${why}.`]);
    }
    if (i.health != null && i.health <= 56) {
      skips.push([
        minusScore(i.health, 56, -44),
        "Health / availability. The talent is fine. The games played are not guaranteed.",
      ]);
    }
    if (yoyMin != null && yoyMin <= -20) {
      skips.push([minusScore(yoyMin, -20, -70), "Minutes down vs last year. A real chunk of Base is off the pitch."]);
    }
    if (i.spot_open != null && i.spot_open <= 36) {
      skips.push([minusScore(i.spot_open, 36, -20), "The spot is not locked. Someone can eat his role without a transfer."]);
    }
    if (i.club_situation != null && i.club_situation <= -10) {
      skips.push([
        minusScore(i.club_situation, -10, -64),
        "Club situation: the most likely path is a worse job — more competition, age, window mess, or leaving the league.",
      ]);
    }
    if (p.fading && !p.injury_adj) {
      skips.push([-6, "H1-to-H2 fade looks like a real drop, not a one-off injury."]);
    }
    if (f26 >= 80 && (p.f23_24 || 0) < 20 && (p.f24_25 || 0) < 20) {
      skips.push([-4, "Only one Premier League season of proof. Floor is thinner than the last-year total."]);
    }
    if (adp != null && rank && adp + 10 <= rank) {
      skips.push([
        minusScore(rank - adp, 10, 40),
        `Name tax. Room ADP ${adp} is ahead of what the expected-points board says (#${rank}).`,
      ]);
    }
    if ((i.cast || 0) >= 68 && (yoyMin ?? 0) <= -15) {
      skips.push([-5, "Elite supporting cast is also a minutes thief. Touches get shared."]);
    }
    if (lo != null && timed > 0 && lo / timed <= 0.55) {
      skips.push([minusScore(lo / timed, 0.55, 0.15), `Wide downside: the bad year can fall to about ${fmt1(lo)} FPts.`]);
    }
    if (hi != null && timed > 0 && hi / timed <= 1.22 && lo != null && lo / timed < 0.8) {
      skips.push([-3, `Capped upside: even the good year only reaches about ${fmt1(hi)} FPts.`]);
    }
    if (!takes.length) {
      takes.push([3, "Usable depth. No single standout hook versus the rest of this range."]);
    }
    if (!skips.length) {
      skips.push([-2, "No loud red flag. Residual risk is the usual 38-week variance, not a specific landmine."]);
    }
    takes.sort((a, b) => b[0] - a[0] || b[1].length - a[1].length);
    skips.sort((a, b) => a[0] - b[0] || b[1].length - a[1].length);
    return {
      take: { score: takes[0][0], reason: takes[0][1] },
      skip: { score: skips[0][0], reason: skips[0][1] },
    };
  }

  function caseHtml(p, { compact = false } = {}) {
    const c = p.case || buildCase(p);
    const take = c.take || { score: 0, reason: "" };
    const skip = c.skip || { score: 0, reason: "" };
    const fmt = (n) => (n > 0 ? `+${n}` : String(n));
    if (compact) {
      return `<span class="case-chip take">${fmt(take.score)} ${esc(shortCase(take.reason))}</span><span class="case-chip skip">${fmt(skip.score)} ${esc(shortCase(skip.reason))}</span>`;
    }
    return `<div class="case-box">
      <div class="case-row take"><span class="case-n">${fmt(take.score)}</span><div><b>Take him because</b> ${esc(take.reason)}</div></div>
      <div class="case-row skip"><span class="case-n">${fmt(skip.score)}</span><div><b>Leave him because</b> ${esc(skip.reason)}</div></div>
    </div>`;
  }

  function shortCase(reason) {
    if (!reason) return "";
    const cut = reason.split(/[.;]/)[0].trim();
    return cut || reason;
  }

  function recomputeIntelScore(p) {
    const eq = state.eq;
    if (!eq) return;
    const ww = eq.intel_weights || {};
    const cats = p.intel || {};
    const skip = new Set(["minutes_lock", "minutes_yoy", "floor", "ceiling", "base_override"]);
    const keys = Object.keys(ww).filter((k) => !skip.has(k) && ww[k]);
    const wsum = keys.reduce((s, k) => s + ww[k], 0) || 1;
    const other = keys.reduce((s, k) => s + (cats[k] != null ? Number(cats[k]) : 0) * ww[k], 0) / wsum;
    p.intel_score = Math.round(other * 10) / 10;
  }

  function savedIntelFor(p) {
    const cats = { ...(p.intel_orig || {}), ...(state.intelOverrides[p.id] || {}) };
    if (p.team && state.clubOverrides && state.clubOverrides[p.team] != null) {
      cats.club_performance = Number(state.clubOverrides[p.team]);
    }
    return cats;
  }

  function teammatesOf(p) {
    if (!p || !p.team) return [];
    return (state.players || []).filter((x) => x.team === p.team);
  }

  function applyClubToTeam(team, n, { persist = true } = {}) {
    if (!team) return;
    if (persist) {
      if (n == null || Number.isNaN(Number(n))) delete state.clubOverrides[team];
      else state.clubOverrides[team] = Number(n);
    }
    const val = persist ? state.clubOverrides[team] : n;
    for (const pl of state.players || []) {
      if (pl.team !== team) continue;
      const fallback = pl.intel_orig && pl.intel_orig.club_performance != null ? pl.intel_orig.club_performance : 0;
      const use = val != null && val !== "" && !Number.isNaN(Number(val)) ? Number(val) : fallback;
      pl.intel = { ...(pl.intel || {}), club_performance: use };
      if (state.intelOverrides[pl.id]) {
        if (state.clubOverrides[team] != null) state.intelOverrides[pl.id].club_performance = use;
        else delete state.intelOverrides[pl.id].club_performance;
      }
    }
    if (state.modalScratch && state.modalId) {
      const open = playerById(state.modalId);
      if (open && open.team === team) {
        const fallback = open.intel_orig && open.intel_orig.club_performance != null ? open.intel_orig.club_performance : 0;
        const use = state.clubOverrides[team] != null ? Number(state.clubOverrides[team]) : fallback;
        state.modalScratch.club_performance = use;
      }
    }
  }

  function previewFromIntel(p, cats) {
    const ghost = Object.assign({}, p, { intel: { ...(cats || {}) } });
    recomputeIntelScore(ghost);
    applyEquation(ghost, state.eq);
    return ghost;
  }

  function applyLiveIntel(p) {
    commitIntelRatings(p);
  }

  function refreshBoardLive() {
    renderEvalChips();
    renderYouRail();
    renderSnakeBoard("#snakeBoard");
    renderTopAvailable();
    renderBoardTable();
    if ($("#yourPicks")) renderYourPicks();
    if ($("#headerStats")) renderHeader();
  }

  function commitIntelRatings(p) {
    const scratch = state.modalScratch || savedIntelFor(p);
    p.intel = JSON.parse(JSON.stringify(scratch));
    const orig = p.intel_orig || {};
    const changed = INTEL_LABELS.some(([k]) => {
      const d = k === "base_override" ? p.base_raw : sliderSpec(k, p).def;
      const cur = scratch[k];
      if (k === "base_override") {
        if (cur == null || cur === "") return false;
        return Number(cur) !== Number(d);
      }
      return Number(cur ?? d) !== Number(orig[k] ?? d);
    });
    if (changed) state.intelOverrides[p.id] = JSON.parse(JSON.stringify(scratch));
    else delete state.intelOverrides[p.id];
    if (scratch.club_performance != null) {
      const origClub = (p.intel_orig && p.intel_orig.club_performance) || 0;
      if (Number(scratch.club_performance) !== Number(origClub)) {
        applyClubToTeam(p.team, scratch.club_performance);
      } else {
        applyClubToTeam(p.team, null);
      }
    }
    rerankAll();
    state.modalDirty = false;
    save();
  }

  function applyIntelOverrides() {
    const ovs = state.intelOverrides || {};
    for (const [id, ov] of Object.entries(ovs)) {
      const p = playerById(id);
      if (!p || !ov) continue;
      p.intel = { ...(p.intel || {}), ...ov };
    }
    for (const [team, n] of Object.entries(state.clubOverrides || {})) {
      applyClubToTeam(team, n, { persist: false });
    }
  }

  function rerankAll() {
    if (!state.eq) return;
    for (const p of state.players) applyEquation(p, state.eq);
    const live = state.players.filter((p) => !p.gone);
    live.sort((a, b) => b.fusion - a.fusion);
    live.forEach((p, i) => {
      if (state.rankOverrides[p.id] == null) {
        p.true_rank = i + 1;
        p.tier = i < 12 ? "elite" : i < 32 ? "ideal" : i < 64 ? "secondary" : i < 120 ? "backup" : "deep";
      }
      p.case = buildCase(p);
    });
  }

  function takenIds() {
    return new Set(Object.values(state.draft));
  }

  function playerById(id) {
    return state.players.find((p) => p.id === id);
  }

  function sortedPlayers() {
    return [...state.players].sort((a, b) => {
      const ra = state.rankOverrides[a.id] ?? a.true_rank;
      const rb = state.rankOverrides[b.id] ?? b.true_rank;
      return ra - rb;
    });
  }

  function availableSorted() {
    const taken = takenIds();
    return sortedPlayers().filter(
      (p) => !taken.has(p.id) && !p.gone && !isOnWaivers(p) && !(p.transfer && !state.transferAdded[p.id])
    );
  }

  function laterPickupList() {
    return (state.intel && state.intel.later_pickup) || [];
  }

  function isOnWaivers(p) {
    if (!p) return false;
    return !!(state.waivers && state.waivers[p.id]);
  }

  function isLaterPickup(p) {
    return isOnWaivers(p);
  }

  function seedWaiversFromIntel() {
    if (state.waiverSeeded) return;
    for (const x of laterPickupList()) {
      const p = (x.id && playerById(x.id)) || state.players.find((pl) => pl.name.toLowerCase() === (x.name || "").toLowerCase());
      if (p) state.waivers[p.id] = true;
    }
    state.waiverSeeded = true;
  }

  function eyeSvg() {
    return `<svg class="eye-ico" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M12 5C5 5 2 12 2 12s3 7 10 7 10-7 10-7-3-7-10-7zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9zm0-2.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/></svg>`;
  }

  function toggleWaiver(id, on) {
    const p = playerById(id);
    if (!p) return;
    const next = on != null ? !!on : !isOnWaivers(p);
    if (next) {
      state.waivers[id] = true;
      toast(`${p.name} → waivers`);
    } else {
      delete state.waivers[id];
      if (p.gone && !/left league|OFF PL/i.test(((state.intel.left_pl_or_unavailable || []).find((x) => (x.name || "").toLowerCase() === p.name.toLowerCase()) || {}).note || "")) {
        p.gone = false;
      }
      toast(`${p.name} back in the draft pool`);
    }
    save();
    if (state.pickPopup) renderPickPopup();
    if (state.modalId === id) renderPlayerModal();
    refreshBoardLive();
  }

  function waiverPool() {
    const taken = takenIds();
    return sortedPlayers().filter((p) => isOnWaivers(p) && !taken.has(p.id));
  }

  function renderWaivers() {
    const el = $("#waiverDock");
    if (!el) return;
    const list = waiverPool();
    if (!list.length) {
      el.hidden = true;
      el.innerHTML = "";
      return;
    }
    el.hidden = false;
    el.innerHTML = `<div class="later-pickup-h">Waivers — not drafting these</div>
      <div class="waiver-row">${list
        .map(
          (p) => `<button type="button" class="later-chip" data-waiver-open="${escAttr(p.id)}">
            <span class="later-name">${esc(p.name)}</span>
            <span class="later-meta">${esc(p.pos)} · ${esc(p.team)} · ${fmt1(p.fusion)}</span>
            <span class="eye-btn on" data-waiver-off="${escAttr(p.id)}" title="Back to draft pool" aria-label="Restore ${escAttr(p.name)}">${eyeSvg()}</span>
          </button>`
        )
        .join("")}</div>`;
    el.querySelectorAll("[data-waiver-open]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-waiver-off]")) return;
        openPlayerModal(btn.getAttribute("data-waiver-open"));
      });
    });
    el.querySelectorAll("[data-waiver-off]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleWaiver(btn.getAttribute("data-waiver-off"), false);
      });
    });
  }

  function displayRank(p) {
    return state.rankOverrides[p.id] ?? p.true_rank;
  }

  /** Fair overall pick for this player (1-based). Editable via rank. */
  function fairPick(p) {
    const r = displayRank(p);
    return Math.max(1, Math.min(TOTAL_PICKS, r));
  }

  function clampPick(n) {
    return Math.max(1, Math.min(TOTAL_PICKS, Math.round(n)));
  }

  function fmtSpan(lo, hi) {
    lo = clampPick(lo);
    hi = clampPick(hi);
    if (lo > hi) return "—";
    if (lo === hi) return `#${lo}`;
    return `#${lo}–${hi}`;
  }

  /** First overall pick where this player becomes each tag (percentage of that pick). */
  function pickBands(p) {
    const f = fairPick(p);
    const cfg = valueCfg();
    const firstAt = (thresh) => {
      // dropPct = 1 - f/P >= thresh  →  P >= f / (1 - thresh) when thresh < 1
      if (thresh >= 1) return TOTAL_PICKS + 1;
      const p0 = Math.ceil(f / (1 - thresh) - 1e-9);
      return clampPick(Math.max(1, p0));
    };
    const excelFrom = firstAt(cfg.excellent_drop);
    const goodFrom = firstAt(cfg.good_drop);
    const fairFrom = firstAt(cfg.bad_reach);
    return {
      fair: f,
      bad: fairFrom > 1 ? { lo: 1, hi: fairFrom - 1 } : null,
      fairR: { lo: fairFrom, hi: Math.max(fairFrom, goodFrom - 1) },
      good: goodFrom < excelFrom ? { lo: goodFrom, hi: excelFrom - 1 } : null,
      excellent: { lo: excelFrom, hi: TOTAL_PICKS },
    };
  }

  /**
   * Where the *room* is likely to take them (ADP ± variance), not value.
   * Expert rooms in Fantrax EPL still cluster near ADP with ~1-round noise.
   */
  function likelyWindow(p) {
    const f = fairPick(p);
    const adp = realAdp(p) != null ? realAdp(p) : f;
    // 10-team: ~10 picks per round. Names go a bit early; values slide a round.
    const lo = clampPick(Math.min(adp - 6, f - 3, adp * 0.78));
    const hi = clampPick(Math.max(adp + 14, f + 8, adp * 1.28));
    return { lo, hi };
  }

  /**
   * @returns {{ key: string, gap: number, dropPct: number, label: string, short: string }}
   */
  function valueAtPick(p, evalPick) {
    const fair = fairPick(p);
    const gap = evalPick - fair;
    const dropPct = gap / Math.max(1, evalPick);
    const cfg = valueCfg();
    let key;
    if (dropPct >= cfg.excellent_drop) key = "excellent";
    else if (dropPct >= cfg.good_drop) key = "good";
    else if (dropPct >= cfg.bad_reach) key = "fair";
    else key = "bad";

    const pct = Math.round(dropPct * 100);
    const pctStr = `${pct > 0 ? "+" : ""}${pct}%`;
    const labels = { excellent: "steal", good: "good", fair: "fair", bad: "scam" };
    const fell =
      gap > 0
        ? `board said #${fair}; available ${gap} pick${gap === 1 ? "" : "s"} later (${pctStr} of pick ${evalPick})`
        : gap < 0
          ? `board said #${fair}; this is ${-gap} pick${gap === -1 ? "" : "s"} early (${pctStr} of pick ${evalPick})`
          : `on the board’s pick (#${fair})`;
    return {
      key,
      gap,
      dropPct,
      fair,
      evalPick,
      label: labels[key],
      short: labels[key],
      detail: `real value: ${labels[key]} — ${fell}`,
    };
  }

  /**
   * Current pick vs consensus ADP *rank* (1 = lowest ADP), not the raw ADP average.
   * Raw ADP creeps up (47.3, 61.8) so later names look “very early” forever.
   * Rank is the order the room is actually taking people. pct = (thisPick − rank) / thisPick.
   */
  let _adpRankMap = null;
  function invalidateAdpRanks() {
    _adpRankMap = null;
  }
  function adpRankMap() {
    if (_adpRankMap) return _adpRankMap;
    const list = (state.players || []).filter((p) => realAdp(p) != null);
    list.sort((a, b) => realAdp(a) - realAdp(b) || String(a.name).localeCompare(b.name));
    const map = Object.create(null);
    list.forEach((p, i) => {
      map[p.id] = i + 1;
    });
    _adpRankMap = map;
    return map;
  }
  function adpRankOf(p) {
    if (!p) return null;
    const r = adpRankMap()[p.id];
    return r || null;
  }

  function adpTimingAtPick(p, evalPick) {
    const adp = realAdp(p);
    const rank = adpRankOf(p);
    if (adp == null || rank == null || evalPick == null) return null;
    const gap = evalPick - rank;
    const pct = gap / Math.max(1, evalPick);
    const cfg = valueCfg();
    const stealAt = cfg.adp_steal != null ? cfg.adp_steal : 0.12;
    const earlyAt = cfg.adp_early != null ? cfg.adp_early : -0.08;
    const veryAt = cfg.adp_very_early != null ? cfg.adp_very_early : -0.2;
    let key;
    if (pct >= stealAt) key = "adp-steal";
    else if (pct >= earlyAt) key = "adp-ontime";
    else if (pct >= veryAt) key = "adp-early";
    else key = "adp-very-early";
    const labels = {
      "adp-steal": "excellent",
      "adp-ontime": "good",
      "adp-early": "on time",
      "adp-very-early": "early",
    };
    const pctInt = Math.round(pct * 100);
    const pctStr = `${pctInt > 0 ? "+" : ""}${pctInt}%`;
    const vs =
      gap > 0.05
        ? `ADP rank ${rank} (ADP ${adp}); he fell ${gap} slots vs consensus order (${pctStr} of pick ${evalPick})`
        : gap < -0.05
          ? `ADP rank ${rank} (ADP ${adp}); this is ${-gap} slots early vs consensus order (${pctStr} of pick ${evalPick})`
          : `ADP rank ${rank} (ADP ${adp}); on consensus order at pick ${evalPick}`;
    return {
      key,
      gap,
      pct,
      adp,
      rank,
      evalPick,
      label: labels[key],
      short: labels[key],
      detail: `perceived value (ADP rank ${rank} of all ADPs, locked): ${labels[key]} — ${vs}`,
    };
  }

  function rangeBarHtml(p) {
    const b = pickBands(p);
    return `<div class="range-bar">
      <span class="rb bad">scam ${b.bad ? fmtSpan(b.bad.lo, b.bad.hi) : "—"}</span>
      <span class="rb fair">fair ${fmtSpan(b.fairR.lo, b.fairR.hi)}</span>
      <span class="rb good">good ${b.good ? fmtSpan(b.good.lo, b.good.hi) : "—"}</span>
      <span class="rb excellent">steal ${fmtSpan(b.excellent.lo, b.excellent.hi)}</span>
    </div>`;
  }

  function activeEvalPick() {
    // Always the pick on the clock. Stale evalPick chips were removed from the UI
    // and were freezing this at pick 20 after a refresh.
    const n = Number(state.overall);
    return n >= 1 && n <= TOTAL_PICKS ? n : 1;
  }

  /** Replacement-level FPts at overall pick x: 581 − 82.8 ln(x). */
  function pickCurve(x) {
    const n = Number(x);
    if (!n || n < 1) return null;
    return Math.round((581 - 82.8 * Math.log(n)) * 10) / 10;
  }

  function scoreVsPick(p, evalPick) {
    const pick = evalPick != null ? evalPick : activeEvalPick();
    const curve = pickCurve(pick);
    const score = p.fusion != null ? p.fusion : p.fusion_num;
    if (curve == null || score == null) return { pick, curve: null, score, delta: null };
    const delta = Math.round((score - curve) * 10) / 10;
    return { pick, curve, score, delta };
  }

  function intelTitle(p) {
    const i = p.intel || {};
    return `Δmin ${fmtSigned(i.minutes_yoy)} · Mgr ${fmtSigned(i.manager_fit)} · Spot ${fmtSigned(i.spot_open)} · Health ${fmtSigned(i.health)} · Cast ${fmtSigned(i.cast)} · Sit ${fmtSigned(i.club_situation)} · Break ${fmtSigned(i.breakout)} · Club ${fmtSigned(i.club_performance)} · Floor ${fmt1(p.fusion_lo)} FPts · Ceiling ${fmt1(p.fusion_hi)} FPts`;
  }

  function rowKeysHtml(p, ve) {
    const i = p.intel || {};
    const bits = [];
    if (ve && ve.label) bits.push(ve.label);
    const c = p.case || {};
    if (c.take) bits.push(`${c.take.score > 0 ? "+" : ""}${c.take.score} ${shortCase(c.take.reason)}`);
    if (c.skip) bits.push(`${c.skip.score} ${shortCase(c.skip.reason)}`);
    const why = (p.intel_why || "").split(/[.;]/).map((s) => s.trim()).filter(Boolean);
    if (why[0]) bits.push(why[0]);
    if (p.rising) bits.push("H2 up");
    if (p.fading && !p.injury_adj) bits.push("H2 fade");
    if (p.injury_adj) bits.push("injury not fade");
    if (i.health != null && i.health < 20) bits.push(`hlth ${fmtSigned(i.health)}`);
    if (i.minutes_yoy != null && i.minutes_yoy <= -20) bits.push(`min ${fmtSigned(i.minutes_yoy)}`);
    if (i.breakout != null && i.breakout >= 44) bits.push(`path ${fmtSigned(i.breakout)}`);
    if (p.fusion_lo != null) bits.push(`fl ${fmt1(p.fusion_lo)}`);
    if (p.fusion_hi != null) bits.push(`ceil ${fmt1(p.fusion_hi)}`);
    if (i.transfer_upside != null && (i.transfer_upside >= 40 || i.transfer_upside <= -30)) {
      bits.push(`xfer ${fmtSigned(i.transfer_upside)}`);
    }
    const seen = new Set();
    const uniq = [];
    for (const b of bits) {
      const k = b.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      uniq.push(b);
      if (uniq.length >= 6) break;
    }
    if (!uniq.length) return "";
    return uniq
      .map((b) => {
        const cls = b.trim().startsWith("-") ? "skip" : /^\+?\d/.test(b.trim()) && !b.includes("fair") ? "take" : "";
        return `<span class="row-key ${cls}">${esc(b)}</span>`;
      })
      .join("");
  }

  function scoreTone(n, key) {
    if (n == null || Number.isNaN(Number(n))) return "mid";
    const v = Number(n);
    if (key === "base_override") return "mid";
    if (key === "floor") {
      if (v >= -15) return "hi";
      if (v >= -40) return "mid";
      return "lo";
    }
    if (key === "ceiling") {
      if (v >= 55) return "hi";
      if (v >= 28) return "mid";
      return "lo";
    }
    if (isSignedKey(key)) {
      if (v > 25) return "hi";
      if (v >= -25) return "mid";
      return "lo";
    }
    if (v > 65) return "hi";
    if (v >= 45) return "mid";
    return "lo";
  }

  /** t in [-1, 1]: grey at 0, vibrant green +, vibrant red − */
  function heatColor(t) {
    const mag = Math.max(0, Math.min(1, Math.abs(Number(t) || 0)));
    const grey = [148, 156, 168];
    const good = [28, 230, 118];
    const bad = [255, 52, 68];
    const tgt = t >= 0 ? good : bad;
    const ch = (a, b) => Math.round(a + (b - a) * mag);
    return `rgb(${ch(grey[0], tgt[0])},${ch(grey[1], tgt[1])},${ch(grey[2], tgt[2])})`;
  }

  function heatStyle(v, cap) {
    if (v == null || Number.isNaN(Number(v))) return 'style="color:#8b95a3"';
    const t = Number(v) / Math.max(1e-6, cap || 100);
    return `style="color:${heatColor(t)}"`;
  }

  function scoreVsBasePct(p) {
    const base = Number(p && p.fusion_num);
    const score = Number(p && p.fusion);
    if (!base || Number.isNaN(base) || Number.isNaN(score)) return null;
    return ((score - base) / Math.abs(base)) * 100;
  }

  const METRIC_HELP = {
    fusion:
      "Final board score: expected 26/27 Fantrax FPts. Start at Base, scale minutes, then set Floor/Ceiling FPts. Even at Intel 0, a skewed range pulls Score off timed Base (18% of the gap). Intel then walks from that expected value toward the matching bound. Rank is this Score.",
    fusion_num:
      "Starting point before minutes and intel. Weighted history blended with Fantrax’s 26/27 projection. Drag or type in the popup to override this player’s Base. Floor and ceiling are then asked: from this Base, how much worse / better can it really get?",
    base_override:
      "Editable Base FPts, 0–900. History plus Fantrax proj, and our starting estimate. Floor and Ceiling are hard bounds around this Base. Intel sliders below only walk Score between those bounds.",
    intel_score:
      "Year-over-year bonus/penalty, −100 to +100. 0 = same job as last year. Plus walks Score toward the Ceiling FPts bound. Minus walks Score toward the Floor FPts bound. Floor and ceiling themselves are not in this average.",
    eval:
      "Real value at the pick you are evaluating: our Score-rank vs this pick (scam / fair / good / steal), as a percent of this pick number.",
    adp_eval:
      "Perceived value at the pick you are evaluating: this pick vs locked ADP rank (lowest ADP = rank 1). Early / on time / good / excellent. Rank does not change as names come off the board. No official ADP = blank.",
    vs_curve:
      "Score minus the draft curve at the pick that is on the clock. Curve = 581 − 82.8 × ln(pick). Pick 1 = 581. Pick 20 ≈ 333. Every row uses the same live pick — when the clock moves, this column updates for every player. Green = Score is above that pick’s price. Red = below. This is FPts surplus, not board-rank value.",
    fair:
      "Board rank: 1 is the highest expected FPts. Same as Score order.",
    name: "Player name. Click the row for the full writeup.",
    pos: "Fantrax position eligibility.",
    team: "Current Premier League club.",
    minutes_lock:
      "Removed from the popup. Playing time is now Minutes vs last year.",
    minutes_yoy:
      "Expected 26/27 minutes, 0–3420 (hard cap). Starts at last season’s total. Under the slider, /game is this total ÷ 38. The Score formula still uses the % change vs last year: timed Base = Base × (this ÷ last season).",
    manager_fit:
      "Manager/system vs last year, −100 to +100. 0 = same usage. Plus = a better system for him this year. Minus = a worse system than last year.",
    spot_open:
      "Job security vs last year, −100 to +100. 0 = same fight. Plus = clearer job than last year. Minus = more competition than last year.",
    health:
      "Two-season availability desk, −100 to +100. 0 = normal starter durability. Recurring / injury-prone patterns are minuses. A freak one-off (ACL, isolated block after an ironman year) is not a Health penalty. A live 26/27 start-cloud can still sit slightly negative without tagging him injury-prone.",
    cast:
      "Supply for HIS returns vs last year, −100 to +100. Plus = better chance creation than last year. Minus = thinner supply than last year.",
    stay_put:
      "Folded into Club situation. Kept only as a leftover research field.",
    breakout:
      "Room to leap above last year’s total, −100 to +100. Plus = vacancy, year-2 job, or a smash path. Minus = already maxed or the path closed. This only moves Score inside the Floor–Ceiling FPts range. An elite veteran can sit near 0 here and still rank first because Base is huge.",
    transfer_upside:
      "Folded into Club situation. A better Premier League job is a plus there; leave-the-league is a minus.",
    club_situation:
      "Most likely 26/27 club path, −100 to +100. Stay, transfer, competition, and age are one score. +100 = he plays no matter the manager (Haaland). Strong plus = a better PL job or a manager reunion. Minus = worse job, age, or more competition. This is what we think actually happens, not a 50/50 rumor board.",
    club_performance:
      "Club strength this year, −100 to +100, from predicted league finish. This is a TEAM number: change it on any Brighton player and every Brighton player uses the same Club rating. Title clubs sit high. Mid-table is 0. Promoted sides sit negative. A slight tilt inside situation intel, not a replacement for the player’s own job.",
    floor:
      "Our starting estimate of the worst realistic season vs Base — you can edit it. Slider 0 = Base FPts. −100 = 0 FPts. This is the hard min. Intel sliders below only decide how close Score gets to this floor; they cannot go under it.",
    ceiling:
      "Our starting estimate of the best realistic season vs Base — you can edit it. Slider 0 = Base FPts. +250 = 2.5× Base. This is the hard max. Intel sliders below only decide how close Score gets to this ceiling; they cannot go over it.",
    adp: "Official Fantrax ADP from the latest league export. 1 is first off the board. Values above the last pick of this snake mean the room is not taking him inside the draft — the number is still shown. Blank only if Fantrax has no ADP. First click sorts ADP 1 at the top.",
    adp_rank: "Locked ADP rank among every player who has an official ADP (lowest ADP = rank 1). This order does not change as names come off the board. Shown next to the raw ADP average.",
    f25_26: "Actual Fantrax FPts in 25/26. The main history input inside Base.",
    h2: "Fantrax FPts in 25/26 gameweeks 20–38.",
    take_score: "Loudest reason to draft him, +1 to +10. +10 is a slam dunk. +2 is mild.",
    skip_score: "Loudest reason to pass, −1 to −10. −10 is walk away. −2 is mild doubt.",
  };

  const INTEL_LABELS = [
    ["base_override", "Base (FPts)"],
    ["floor", "Floor — worst vs Base"],
    ["ceiling", "Ceiling — best vs Base"],
    ["minutes_yoy", "Minutes (0–3420)"],
    ["manager_fit", "Manager fit"],
    ["spot_open", "Spot open"],
    ["health", "Health"],
    ["cast", "Supporting cast"],
    ["club_situation", "Club situation"],
    ["breakout", "Breakout path"],
    ["club_performance", "Club"],
  ];

  function showMetricInfo(key, anchor) {
    let pop = $("#metricPop");
    if (!pop) {
      pop = document.createElement("div");
      pop.id = "metricPop";
      pop.className = "metric-pop";
      document.body.appendChild(pop);
    }
    const extraLabs = { eval: "Real value", adp_eval: "Perceived value", vs_curve: "Score vs pick", fusion: "Score", fusion_num: "Base", intel_score: "Intel", adp: "ADP", adp_rank: "ADP rank", fair: "Rank", name: "Player", pos: "Pos", f25_26: "25/26", floor: "Floor FPts", ceiling: "Ceiling FPts" };
    const lab = extraLabs[key] || (INTEL_LABELS.find((x) => x[0] === key) || [])[1] || key;
    const body = METRIC_HELP[key] || "Part of the live expected-FPts equation.";
    pop.innerHTML =
      '<button type="button" class="metric-pop-x" aria-label="Close">x</button><h4>' +
      esc(lab) +
      "</h4><p>" +
      esc(body) +
      "</p>";
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    pop.style.left = `${Math.min(window.innerWidth - 380, Math.max(8, r.left))}px`;
    pop.style.top = `${Math.min(window.innerHeight - 160, r.bottom + 8)}px`;
    pop.querySelector(".metric-pop-x").addEventListener("click", () => {
      pop.hidden = true;
    });
  }

  function infoBtn(key) {
    const tip = METRIC_HELP[key] || "This number is part of the live expected-FPts equation.";
    return (
      '<button type="button" class="info-i" data-info="' +
      escAttr(key) +
      '" title="' +
      escAttr(tip) +
      '" aria-label="What this number means">i</button>'
    );
  }

  function statValue(intel, k, p) {
    const spec = sliderSpec(k, p);
    const i = intel || {};
    if (k === "base_override") {
      if (i.base_override != null && i.base_override !== "") return Number(i.base_override);
      return spec.def;
    }
    if (k === "minutes_yoy") return minutesAbsOf({ ...p, intel: i });
    return i[k] == null ? spec.def : Number(i[k]);
  }

  function timedBaseOf(p) {
    if (!p) return 0;
    return (p.fusion_num || 0) * (p.time_mult != null ? p.time_mult : 1);
  }

  function rangeBoundWhy(k, p) {
    if (!p || (k !== "floor" && k !== "ceiling")) return "";
    const timed = timedBaseOf(p);
    if (k === "floor") {
      const lo = p.fusion_lo;
      if (lo == null || !timed) {
        return "Given this Base, how much worse could a season really get? That min FPts is the bottom bound. Situation sliders only move Score above it.";
      }
      return `Given Base, the worst realistic year is ${fmt1(lo)} FPts (vs timed Base ${fmt1(timed)}). Situation sliders cannot take Score below that. The slider is only how you set this bound — ignore the raw tick as a rating.`;
    }
    const hi = p.fusion_hi;
    if (hi == null || !timed) {
      return "Given this Base, how much better could a season really get? That max FPts is the top bound. Situation sliders only move Score below it.";
    }
    return `Given Base, the best realistic year is ${fmt1(hi)} FPts (vs timed Base ${fmt1(timed)}). Situation sliders cannot take Score above that. The slider is only how you set this bound — ignore the raw tick as a rating.`;
  }

  function rangePtsHtml(k, p) {
    if (!p) return "";
    if (k === "base_override") {
      return `<p class="stat-pts">Research Base ${fmt1(p.base_raw)} · timed ${fmt1((p.fusion_num || 0) * (p.time_mult || 1))} FPts</p>`;
    }
    if (k === "floor") {
      return `<p class="stat-pts">Hard min <strong>${fmt1(p.fusion_lo)}</strong> FPts · 0 at −100 · Base ${fmt1(p.fusion_num)} at 0 · starting estimate, editable</p>`;
    }
    if (k === "ceiling") {
      const top = (p.fusion_num || 0) * 2.5;
      return `<p class="stat-pts">Hard max <strong>${fmt1(p.fusion_hi)}</strong> FPts · Base ${fmt1(p.fusion_num)} at 0 · 2.5× = ${fmt1(top)} at +250 · starting estimate, editable</p>`;
    }
    if (k === "minutes_yoy") {
      const abs = minutesAbsOf(p);
      const last = lastSeasonMin(p);
      const yoy = yoyFromAbs(p, abs);
      const pct = Math.round((p.time_mult != null ? p.time_mult : 1 + yoy / 100) * 100);
      const u = usageOf(p);
      const lastBit = last
        ? `Last season (25/26): <strong>${fmt1(last)}</strong> min · ${fmt1(mpg38(last))}/game`
        : "Last season (25/26): <strong>0</strong> PL minutes";
      const extra =
        u && u.apps
          ? ` · ${u.apps} apps · ${u.gs} started · ${u.sub} sub${u.dnp ? ` · ${u.dnp} DNP` : ""}`
          : "";
      return `<p class="stat-pts">Slider is total minutes, <strong>0–3420</strong> (hard cap = 90 × 38).<br>This setting: <strong>${fmt1(abs)}</strong> min · <strong>${fmt1(mpg38(abs))}</strong> /game (minutes ÷ 38).<br>${lastBit}${extra}<br>Formula still uses the difference vs last year: ${fmtSigned(yoy)} → ${pct}% of Base stays on the pitch.</p>`;
    }
    if (k === "club_performance") {
      const n = teammatesOf(p).length;
      const club = clubPack(p);
      return `<p class="stat-pts">Shared Club rating for every ${esc(club.name || p.team || "teammate")} (${n} on this board)</p>`;
    }
    return "";
  }

  function usageOf(p) {
    if (!p) return null;
    if (p.usage_2526) return p.usage_2526;
    return (state.usageById && state.usageById[p.id]) || null;
  }

  function lastSeasonMin(p) {
    const u = usageOf(p);
    const n = u && u.min != null ? Number(u.min) : 0;
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.max(0, Math.min(3420, Math.round(n)));
  }

  function minutesAbsOf(p) {
    const i = (p && p.intel) || {};
    if (i.minutes_abs != null && i.minutes_abs !== "" && !Number.isNaN(Number(i.minutes_abs))) {
      return Math.max(0, Math.min(3420, Math.round(Number(i.minutes_abs))));
    }
    return lastSeasonMin(p);
  }

  function yoyFromAbs(p, abs) {
    const last = lastSeasonMin(p);
    const a = Math.max(0, Math.min(3420, Number(abs) || 0));
    const denom = last > 0 ? last : 1900;
    if (last <= 0 && a <= 0) return 0;
    return Math.round(((a - (last > 0 ? last : 0)) / denom) * 1000) / 10;
  }

  function mpg38(abs) {
    return Math.round((Number(abs) || 0) / 38 * 10) / 10;
  }

  function clubPack(p) {
    const tid = (p && p.team) || "";
    return (state.teams || []).find((t) => t.id === tid) || {};
  }

  function listItems(arr) {
    if (!arr || !arr.length) return `<li class="muted">None listed</li>`;
    return arr
      .map((x) => {
        if (typeof x === "string") return `<li>${esc(x)}</li>`;
        const name = x.player || x.name || "—";
        const extra = [x.to, x.note, x.heat ? `${x.heat} heat` : "", x.chronic ? "chronic" : ""]
          .filter(Boolean)
          .join(" · ");
        return `<li><strong>${esc(name)}</strong>${extra ? ` — ${esc(extra)}` : ""}</li>`;
      })
      .join("");
  }

  function teamWindowHtml(p) {
    const club = clubPack(p);
    if (!club || !club.id) return "";
    const ins = club.ins_confirmed || [];
    const outs = club.outs_confirmed || [];
    const rin = club.rumored_in || [];
    const rout = club.rumored_out || [];
    const inj = club.injury_watch || [];
    return `<section class="m-window" aria-label="Summer window and injuries">
      <h3>${esc(club.name || p.team)} · summer window + injuries</h3>
      <p class="m-window-lead">Confirmed 26/27 window moves and the club injury desk. Rumors are labeled as such.</p>
      <div class="m-window-grid">
        <div><h4>Arrivals (confirmed)</h4><ul>${listItems(ins)}</ul></div>
        <div><h4>Departures (confirmed)</h4><ul>${listItems(outs)}</ul></div>
        <div><h4>Linked in (not done)</h4><ul>${listItems(rin)}</ul></div>
        <div><h4>Linked out (not done)</h4><ul>${listItems(rout)}</ul></div>
        <div class="m-window-inj"><h4>Teammate injuries</h4><ul>${listItems(inj)}</ul></div>
      </div>
    </section>`;
  }

  function statGridHtml(intel, notes, p) {
    const n = notes || {};
    return `<div class="stat-grid">${INTEL_LABELS.map(([k, lab]) => {
      const spec = sliderSpec(k, p);
      const v = statValue(intel, k, p);
      const tone = scoreTone(k === "minutes_yoy" ? yoyFromAbs(p, v) : v, k);
      let why = n[k] || "";
      if (k === "club_performance" && !why) {
        const club = clubPack(p);
        why = `Shared by every ${club.name || p.team || "teammate"} player.`;
      }
      const ticks =
        spec.scale === "floor"
          ? `<div class="slider-scale"><span>0 FPts</span><span>Base</span></div>`
          : spec.scale === "ceil"
            ? `<div class="slider-scale"><span>Base</span><span>1.75×</span><span>2.5×</span></div>`
            : spec.scale === "signed"
              ? `<div class="slider-scale"><span>−100</span><span>0</span><span>+100</span></div>`
              : spec.scale === "base"
                ? `<div class="slider-scale"><span>0</span><span>450</span><span>900</span></div>`
                : spec.scale === "minutes"
                  ? `<div class="slider-scale"><span>0 min · 0/g</span><span>1710 · 45/g</span><span>3420 · 90/g</span></div>`
                : "";
      const pts = rangePtsHtml(k, p);
      const whyBlock = why ? `<p class="stat-why">${esc(why)}</p>` : "";
      return `<div class="stat ${tone}" data-stat="${escAttr(k)}"><div class="stat-top"><span class="stat-lab">${esc(lab)} ${infoBtn(k)}</span><input type="number" class="intel-num" data-intel-key="${escAttr(k)}" min="${spec.min}" max="${spec.max}" step="${spec.step || 1}" value="${v}" aria-label="${escAttr(lab)} value"></div><input type="range" class="intel-slider" min="${spec.min}" max="${spec.max}" step="${spec.step || 1}" value="${v}" data-intel-key="${escAttr(k)}" data-scale="${spec.scale}" aria-label="${escAttr(lab)} slider">${ticks}${pts}${whyBlock}</div>`;
    }).join("")}</div>`;
  }

  function intelDots(p) {
    const i = p.intel;
    if (!i) return "";
    const bits = [
      ["Min", i.minutes_yoy],
      ["Mgr", i.manager_fit],
      ["Spot", i.spot_open],
      ["Hlth", i.health],
      ["Break", i.breakout],
      ["Xfer", i.transfer_upside],
      ["Floor", p.fusion_lo],
      ["Ceil", p.fusion_hi],
    ];
    return `<div class="intel-dots">${bits
      .map(([k, v]) => {
        const key =
          k === "Mgr"
            ? "manager_fit"
            : k === "Spot"
              ? "spot_open"
              : k === "Hlth"
                ? "health"
                : k === "Break"
                  ? "breakout"
                  : k === "Xfer"
                    ? "transfer_upside"
                    : k === "Floor"
                      ? "floor"
                      : k === "Ceil"
                        ? "ceiling"
                        : "minutes_yoy";
        const shown = k === "Floor" || k === "Ceil" ? fmt1(v) : isSignedKey(key) ? fmtSigned(v) : v;
        return `<span class="idot ${scoreTone(v, key)}">${k} ${shown}</span>`;
      })
      .join("")}</div>`;
  }

  function openPlayerModal(id) {
    state.modalId = id;
    const p = playerById(id);
    state.modalScratch = p ? JSON.parse(JSON.stringify(savedIntelFor(p))) : null;
    state.modalDirty = false;
    state.resetArmed = false;
    renderPlayerModal();
  }

  function closePlayerModal() {
    const open = state.modalId ? playerById(state.modalId) : null;
    if (open && state.modalScratch) {
      state.sliderDragging = false;
      commitIntelRatings(open);
    }
    state.modalId = null;
    state.modalScratch = null;
    state.modalDirty = false;
    state.resetArmed = false;
    state.sliderDragging = false;
    const m = $("#playerModal");
    if (m) m.classList.add("hidden");
  }

  function seasonFptsHtml(p) {
    const seasons = [
      { key: "f23_24", lab: "23/24", w: "6% of Base" },
      { key: "f24_25", lab: "24/25", w: "13% of Base" },
      { key: "f25_26", lab: "25/26", w: "23% of Base" },
    ];
    const shown = seasons.filter((s) => {
      const n = Number(p[s.key]);
      return Number.isFinite(n) && n > 0;
    });
    const proj = Number(p.proj);
    const h2 = Number(p.h2_pace);
    const cells = shown.map(
      (s) =>
        `<div class="sf"><span class="sf-lab">${s.lab}</span><strong class="sf-n">${fmt1(p[s.key])}</strong><span class="sf-w">${s.w}</span></div>`
    );
    if (Number.isFinite(h2) && h2 > 0) {
      cells.push(
        `<div class="sf"><span class="sf-lab">25/26 H2 pace</span><strong class="sf-n">${fmt1(h2)}</strong><span class="sf-w">18% of Base</span></div>`
      );
    }
    if (Number.isFinite(proj) && proj > 0) {
      cells.push(
        `<div class="sf sf-proj"><span class="sf-lab">26/27 proj</span><strong class="sf-n">${fmt1(proj)}</strong><span class="sf-w">40% of Base</span></div>`
      );
    }
    if (!cells.length) return "";
    const nYears = shown.length;
    const yearNote =
      nYears === 0
        ? "No finished Premier League seasons in the file — Base is mostly the Fantrax projection."
        : nYears === 1
          ? "One finished season in Base (newer player). Empty years are dropped."
          : nYears === 2
            ? "Two finished seasons in Base. The empty year is dropped."
            : "Last three season totals that go into Base.";
    return `<section class="season-fpts" aria-label="Season FPts in Base">
      <h3>FPts in Base</h3>
      <p class="season-fpts-note">${yearNote} History mix is 10/22/38/30 of 23/24 · 24/25 · 25/26 · H2 pace, then that mix is 60% of Base and Fantrax proj is 40%. Empty years are dropped and the history mix is renormalized so Base always sums to 100%.</p>
      <div class="sf-row">${cells.join("")}</div>
    </section>`;
  }

  function renderPlayerModal() {
    const wrap = $("#playerModal");
    const card = $("#playerModalCard");
    if (!wrap || !card) return;
    const p = state.modalId ? playerById(state.modalId) : null;
    if (!p) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    if (!state.modalScratch) state.modalScratch = JSON.parse(JSON.stringify(savedIntelFor(p)));
    const view = previewFromIntel(p, state.modalScratch);
    const taken = takenIds().has(p.id);
    const ve = valueAtPick(view, activeEvalPick());
    const i = view.intel || {};
    const blurb = p.blurb || p.intel_why || p.expert || "";
    const intel = view.intel_score;
    const draftedAt = pickOfPlayer(p.id);
    const pickBtn = taken
      ? `<button type="button" class="btn-pick" disabled>Already picked${draftedAt ? ` @${draftedAt}` : ""}</button>${rewindBtnHtml(draftedAt)}`
      : `<button type="button" class="btn-pick js-modal-pick">PICK @${state.overall}</button>`;
    card.innerHTML = `
      <button type="button" class="modal-x" data-close-modal aria-label="Close">×</button>
      <div class="modal-head">
        <div class="modal-head-text">
          <h2>${esc(p.name)} ${valuePillHtml(view, activeEvalPick())}</h2>
          <div class="m-meta">${esc(p.pos)} · ${esc(p.team)} · score ${view.fusion} · range ${view.fusion_lo ?? "—"}–${view.fusion_hi ?? "—"} · base ${view.fusion_num ?? "—"} · intel ${fmtSigned(view.intel_score)} · fair #${fairPick(view)}${realAdp(p) != null ? ` · ADP ${realAdp(p)}` : ""}</div>
        </div>
        <div class="modal-head-pick">${eyeBtnHtml(p)}${pickBtn}</div>
      </div>
      ${seasonFptsHtml(p)}
      ${teamWindowHtml(p)}
      <section class="m-writeup">
        <h3>Summary</h3>
        ${blurb ? `<p class="m-blurb-full">${esc(blurb)}</p>` : `<p class="m-blurb-full">No writeup yet.</p>`}
        ${view.fusion_num != null && intel != null ? `<p class="m-formula">${esc(formulaBlurb(view))}</p>` : ""}
        <p class="m-value-line">${esc(ve.detail)}</p>
      </section>
      ${caseHtml(view)}
      <h3 class="m-intel-h">Intel ratings</h3>
      ${statGridHtml(i, p.intel_notes, view)}
      <div class="modal-actions">
        ${pickBtn}
        ${eyeBtnHtml(p)}
        <button type="button" id="resetIntel">Reset to original research</button>
        <button type="button" data-close-modal>Close</button>
      </div>`;
    card.querySelectorAll("[data-close-modal]").forEach((el) => el.addEventListener("click", closePlayerModal));
    card.querySelectorAll("[data-eye]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleWaiver(btn.getAttribute("data-eye"));
      });
    });
    card.querySelectorAll(".js-modal-pick").forEach((pick) => {
      pick.addEventListener("click", () => {
        const id = p.id;
        closePlayerModal();
        draftPlayer(id, state.overall);
      });
    });
    const reset = $("#resetIntel");
    if (reset) {
      reset.addEventListener("click", () => {
        if (!state.resetArmed) {
          state.resetArmed = true;
          reset.textContent = "Click again to confirm reset";
          reset.classList.add("needs-confirm");
          clearTimeout(state.resetArmedT);
          state.resetArmedT = setTimeout(() => {
            state.resetArmed = false;
            if (reset.isConnected) {
              reset.textContent = "Reset to original research";
              reset.classList.remove("needs-confirm");
            }
          }, 4000);
          return;
        }
        state.resetArmed = false;
        clearTimeout(state.resetArmedT);
        state.modalScratch = JSON.parse(JSON.stringify(p.intel_orig || {}));
        applyClubToTeam(p.team, null);
        commitIntelRatings(p);
        renderPlayerModal();
        refreshBoardLive();
        toast(`Restored ${p.name} to original research`);
      });
    }
    const applyMetric = (el) => {
      const key = el.getAttribute("data-intel-key");
      const spec = sliderSpec(key, p);
      let n = Number(el.value);
      if (Number.isNaN(n)) n = spec.def;
      n = Math.max(spec.min, Math.min(spec.max, spec.step < 1 ? n : Math.round(n)));
      if (!state.modalScratch) state.modalScratch = JSON.parse(JSON.stringify(savedIntelFor(p)));
      if (key === "minutes_yoy") {
        state.modalScratch.minutes_abs = n;
        state.modalScratch.minutes_yoy = yoyFromAbs(p, n);
      } else {
        state.modalScratch[key] = n;
      }
      p.intel = { ...(p.intel || {}), ...state.modalScratch };
      if (key === "club_performance") applyClubToTeam(p.team, n, { persist: false });
      applyEquation(p, state.eq);
      state.resetArmed = false;
      paintModalLive(p);
      return n;
    };
    card.querySelectorAll(".intel-slider").forEach((sl) => {
      sl.addEventListener("pointerdown", () => {
        state.sliderDragging = true;
      });
      sl.addEventListener("input", () => {
        state.sliderDragging = true;
        applyMetric(sl);
      });
      let finishing = false;
      const finish = () => {
        if (finishing) return;
        finishing = true;
        applyMetric(sl);
        state.sliderDragging = false;
        commitIntelRatings(p);
        refreshBoardLive();
        requestAnimationFrame(() => {
          finishing = false;
        });
      };
      sl.addEventListener("change", finish);
      sl.addEventListener("pointerup", finish);
      sl.addEventListener("pointercancel", finish);
    });
    card.querySelectorAll(".intel-num").forEach((inp) => {
      inp.addEventListener("input", () => applyMetric(inp));
      inp.addEventListener("change", () => {
        applyMetric(inp);
        commitIntelRatings(p);
        refreshBoardLive();
      });
    });
  }

  function formulaBlurb(view) {
    const i = view.intel || {};
    const intel = view.intel_score;
    const scale = state.eq && state.eq.intel_scale != null ? Number(state.eq.intel_scale) : 55;
    const t = intel != null ? Number(intel) / scale : 0;
    const pct = Math.round(Math.abs(t) * 100);
    const dir =
      t > 0.005
        ? `${pct}% of the way from the range-aware expected value toward ceiling (full walk at Intel ±${scale})`
        : t < -0.005
          ? `${pct}% of the way from the range-aware expected value toward floor (full walk at Intel ±${scale})`
          : "on the range-aware expected value (intel 0)";
    const ev = view.fusion_ev0 != null ? view.fusion_ev0 : view.fusion;
    const abs = minutesAbsOf(view);
    return `Base ${view.fusion_num} is a 100% mix: history seasons (renormalized) are 60% of Base and Fantrax 26/27 proj is 40%. Minutes ${fmt1(abs)} (${fmt1(mpg38(abs))}/game) vs last year ${fmt1(lastSeasonMin(view))} is ${fmtSigned(i.minutes_yoy)} and keeps ${fmt1((view.time_mult != null ? view.time_mult : 1) * 100)}% of Base on the pitch. The range around Base is ${view.fusion_lo ?? "—"} to ${view.fusion_hi ?? "—"} FPts. Intel 0 expected value is ${fmt1(ev)}. Situation sliders then walk Score: ${dir} → ${view.fusion}.`;
  }

  function paintModalLive(view) {
    const card = $("#playerModalCard");
    if (!card || !view) return;
    const meta = card.querySelector(".m-meta");
    if (meta) {
      meta.innerHTML = `${esc(view.pos)} · ${esc(view.team)} · score ${view.fusion} · range ${view.fusion_lo ?? "—"}–${view.fusion_hi ?? "—"} · base ${view.fusion_num ?? "—"} · intel ${fmtSigned(view.intel_score)} · fair #${fairPick(view)}${realAdp(view) != null ? ` · ADP ${realAdp(view)}` : ""}`;
    }
    const h2 = card.querySelector("h2");
    if (h2) {
      h2.innerHTML = `${esc(view.name)} ${valuePillHtml(view, activeEvalPick())}`;
    }
    const i = view.intel || {};
    INTEL_LABELS.forEach(([k]) => {
      const box = card.querySelector(`[data-stat="${k}"]`);
      if (!box) return;
      const spec = sliderSpec(k, view);
      const v = statValue(i, k, view);
      box.classList.remove("hi", "mid", "lo");
      box.classList.add(scoreTone(k === "minutes_yoy" ? yoyFromAbs(view, v) : v, k));
      const num = box.querySelector(".intel-num");
      if (num && document.activeElement !== num) num.value = String(v);
      const sl = box.querySelector(".intel-slider");
      if (sl && document.activeElement !== sl && !state.sliderDragging) sl.value = String(v);
      const pts = box.querySelector(".stat-pts");
      if (pts) pts.outerHTML = rangePtsHtml(k, view) || pts.outerHTML;
    });
    const write = card.querySelector(".m-writeup");
    if (write && view.intel_score != null) {
      const formula = write.querySelector(".m-formula");
      if (formula) formula.textContent = formulaBlurb(view);
    }
    const lead = card.querySelector(".m-intel-lead");
    if (lead) {
      const custom = view.id && state.intelOverrides[view.id];
      lead.textContent = custom
        ? "Every slider move is saved immediately and reranks the board. Your slider edits are saved on this mock and stay after refresh. The only undo is Reset to original research — click it twice to confirm."
        : "Every slider move is saved immediately and reranks the board. Base, Floor, and Ceiling start as our research estimate so there is a starting position — edit them if you disagree. The only undo is Reset to original research — click it twice to confirm.";
    }
  }

  function valuePills(p, atPick, { compact = false } = {}) {
    const v = valueAtPick(p, atPick);
    const boardShort = { excellent: "steal", good: "good", fair: "fair", bad: "scam" };
    const adpShort = {
      "adp-steal": "excel",
      "adp-ontime": "good",
      "adp-early": "on time",
      "adp-very-early": "early",
    };
    const text = compact ? boardShort[v.key] || v.short : v.short;
    const adpT = adpTimingAtPick(p, atPick);
    const board = `<span class="pill ${v.key}" title="${escAttr(v.detail)}">${text}</span>`;
    if (!adpT) return { real: board, perc: "", html: `<span class="pill-pair">${board}</span>` };
    const adpText = compact ? adpShort[adpT.key] || adpT.short : adpT.label;
    const adp = `<span class="pill ${adpT.key}" title="${escAttr(adpT.detail)}">${adpText}</span>`;
    return { real: board, perc: adp, html: `<span class="pill-pair">${board}${adp}</span>` };
  }

  function valuePillHtml(p, atPick, opts) {
    return valuePills(p, atPick, opts).html;
  }

  function draftPlayer(playerId, atPick = state.overall) {
    if (atPick < 1 || atPick > TOTAL_PICKS) return;
    if (state.draft[atPick]) {
      toast(`Pick ${atPick} already filled`);
      return;
    }
    const taken = takenIds();
    if (taken.has(playerId)) {
      toast("Player already drafted");
      return;
    }
    const p = playerById(playerId);
    if (!p) return;
    if (p.gone && !isOnWaivers(p)) {
      toast(`${p.name} has left the PL — not draftable`);
      return;
    }
    if (isOnWaivers(p)) {
      toast(`${p.name} is on waivers — restore with the eye first if you want him`);
      return;
    }

    state.history.push({ type: "draft", pick: atPick, id: playerId, prevOverall: state.overall });
    state.draft[atPick] = playerId;
    if (state.shortlists[atPick]) {
      state.shortlists[atPick] = (state.shortlists[atPick] || []).filter((id) => id !== playerId);
    }
    if (atPick === state.overall) {
      let next = atPick + 1;
      while (next <= TOTAL_PICKS && state.draft[next]) next++;
      state.overall = Math.min(next, TOTAL_PICKS);
    }
    save();
    closePickPopup();
    renderAll();
    toast(`Pick ${atPick}: ${p.name}${isYourPick(atPick) ? " → YOU" : ""}`);
  }

  function pickOfPlayer(id) {
    for (const [k, v] of Object.entries(state.draft)) {
      if (v === id) return Number(k);
    }
    return null;
  }

  function rewindBtnHtml(pick) {
    if (!pick || !state.draft[pick]) return "";
    return `<button type="button" class="btn-rewind" data-rewind="${pick}" title="Restart draft at pick ${pick}. This pick and every pick after it are cleared." aria-label="Restart draft at pick ${pick}"><svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path fill="currentColor" d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/></svg></button>`;
  }

  function rewindTo(pick) {
    pick = Number(pick);
    if (!pick || pick < 1) return;
    const after = Object.keys(state.draft)
      .map(Number)
      .filter((n) => n >= pick);
    if (!after.length) {
      state.overall = pick;
      save();
      renderAll();
      toast(`Already at pick ${pick}`);
      return;
    }
    after.sort((a, b) => a - b);
    for (const n of after) delete state.draft[n];
    state.history = (state.history || []).filter((h) => !(h.type === "draft" && h.pick >= pick));
    state.overall = pick;
    if (state.modalId && !state.draft[pickOfPlayer(state.modalId)]) closePlayerModal();
    save();
    renderAll();
    toast(`Restarted at pick ${pick}. Cleared ${after.length} pick${after.length === 1 ? "" : "s"} from there on.`);
  }

  function undo() {
    const last = state.history.pop();
    if (!last) {
      toast("Nothing to undo");
      return;
    }
    if (last.type === "draft") {
      delete state.draft[last.pick];
      state.overall = last.prevOverall ?? last.pick;
    }
    save();
    renderAll();
    toast("Undid last action");
  }

  function resetDraft() {
    if (!confirm("Reset entire draft progress? Board ranks/notes stay.")) return;
    state.draft = {};
    state.overall = 1;
    state.history = [];
    state.roomStyles = rollRoomStyles();
    save();
    renderAll();
    toast("Draft reset");
  }

  const ROOM_METHODS = ["adp", "board", "names"];

  function rollRoomStyles() {
    const styles = [];
    for (let seat = 1; seat <= NUM_TEAMS; seat++) {
      styles[seat - 1] = seat === YOUR_SEAT ? "you" : ROOM_METHODS[Math.floor(Math.random() * ROOM_METHODS.length)];
    }
    return styles;
  }

  function roomMethodForPick(pick) {
    if (!state.roomStyles) state.roomStyles = rollRoomStyles();
    const { seat } = pickToSeat(pick);
    const seated = state.roomStyles[seat - 1];
    if (seated && seated !== "you" && ROOM_METHODS.includes(seated)) return seated;
    return ROOM_METHODS[Math.floor(Math.random() * ROOM_METHODS.length)];
  }

  function realAdp(p) {
    const n = Number(p.adp);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n;
  }

  function applyOfficialFantrax(players, official) {
    const map = {};
    for (const row of official || []) {
      if (row && row.id) map[row.id] = row;
    }
    let matched = 0;
    for (const p of players) {
      const o = map[p.id];
      if (!o) continue;
      p.team = o.team || p.team;
      p.pos = o.pos || p.pos;
      p.rkov = o.rkov;
      p.proj = o.proj;
      p.proj_fpg = o.proj_fpg;
      p.pct_drafted = o.pct_drafted;
      p.adp = o.adp;
      p.ros = o.ros;
      p.fantrax_live = true;
      matched += 1;
      if (typeof applyEquation === "function" && state.eq) applyEquation(p);
    }
    state.fantrax = {
      n: (official || []).length,
      matched,
      stamp: (official && official._meta) || null,
    };
    invalidateAdpRanks();
  }

  function playerAdp(p) {
    const a = realAdp(p);
    if (a != null) return a;
    return Math.max(TOTAL_PICKS + 20, displayRank(p) + 40);
  }

  /** How far ahead of ADP a room will reach at this pick. Tight early, looser later. */
  function maxReach(pick) {
    if (pick <= 1) return 1.4;
    if (pick <= 2) return 1.2;
    if (pick <= 5) return 6;
    if (pick <= 10) return 8;
    if (pick <= 20) return 12;
    return Math.min(28, 10 + pick * 0.22);
  }

  function weightedPick(items, weights) {
    let sum = 0;
    const w = weights.map((x) => {
      const v = x > 0 && Number.isFinite(x) ? x : 0;
      sum += v;
      return v;
    });
    if (sum <= 0) return items[0] || null;
    let r = Math.random() * sum;
    for (let i = 0; i < items.length; i++) {
      r -= w[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }

  function softmaxPick(items, logits, temperature) {
    const T = Math.max(0.08, temperature);
    const scaled = logits.map((l) => l / T);
    const maxL = Math.max(...scaled);
    const weights = scaled.map((l) => Math.exp(Math.min(18, l - maxL)));
    return weightedPick(items, weights);
  }

  /**
   * Mixed-method room. Each seat is ADP / names / board for the mock.
   * Consensus filter: nobody takes a mid-1st guy at 1.01.
   * Locks (Bruno/Haaland) are rigid; mid-round targets stay noisy.
   */
  function pickRoomPlayer(avail, pick) {
    if (!avail.length) return null;
    if (avail.length === 1) return avail[0];

    const method = roomMethodForPick(pick);
    const reachCap = maxReach(pick) + (Math.random() < 0.1 ? 4 : 0);
    let pool = avail.filter((p) => playerAdp(p) - pick <= reachCap);
    if (!pool.length) {
      pool = [...avail].sort((a, b) => playerAdp(a) - playerAdp(b)).slice(0, 8);
    }
    pool = pool.slice().sort((a, b) => playerAdp(a) - playerAdp(b)).slice(0, pick <= 4 ? 8 : 28);
    if (pool.length === 1) return pool[0];

    const logits = pool.map((p) => {
      const adp = playerAdp(p);
      const fall = Math.max(0, pick - adp);
      const adpScore = -adp;
      const boardScore = (p.fusion || 0) / 40;
      const nameScore = ((p.proj || 0) * 0.55 + (p.f25_26 || 0) * 0.45) / 40;
      let s;
      if (method === "adp") {
        s = adpScore * 1.35 + fall * 0.12 + boardScore * 0.08;
      } else if (method === "board") {
        s = boardScore * 1.15 + adpScore * 0.22 + fall * 0.18;
      } else {
        s = nameScore * 0.85 + adpScore * 0.7 + boardScore * 0.2 + fall * 0.1;
      }
      const overReach = Math.max(0, adp - pick);
      s -= (overReach * overReach) / (pick <= 3 ? 4 : 18);
      return s;
    });

    const temp = pick <= 2 ? 0.22 : method === "adp" ? 0.55 : method === "board" ? 0.7 : 0.95;
    return softmaxPick(pool, logits, temp);
  }

  function roomPick() {
    if (isYourPick(state.overall)) {
      toast("It's YOUR pick — choose manually");
      return;
    }
    if (state.draft[state.overall]) {
      toast("Pick already filled");
      return;
    }
    const avail = availableSorted();
    if (!avail.length) return;
    const choice = pickRoomPlayer(avail, state.overall);
    if (choice) draftPlayer(choice.id, state.overall);
  }

  function roomUntilYours() {
    let guard = 0;
    while (!isYourPick(state.overall) && !state.draft[state.overall] && state.overall <= TOTAL_PICKS && guard < 40) {
      roomPick();
      guard++;
    }
    if (isYourPick(state.overall)) toast("You're on the clock");
  }

  /* ---------- RENDER ---------- */

  function renderHeader() {
    const taken = Object.keys(state.draft).length;
    const yours = YOUR_PICKS.filter((p) => state.draft[p]).length;
    const fx = state.fantrax || {};
    const fxBit = fx.n
      ? `<span title="Official Fantrax ADP / FPts / %D / ROS overlaid from the latest league export">Fantrax <strong>${fx.matched || 0}</strong> / ${fx.n} live</span>`
      : "";
    $("#headerStats").innerHTML = `
      <span>Drafted <strong>${taken}</strong> / ${TOTAL_PICKS}</span>
      <span>Your roster <strong>${yours}</strong> / ${YOUR_PICKS.length}</span>
      <span>Available <strong>${availableSorted().length}</strong></span>
      ${fxBit}
    `;
    $("#overallPick").textContent = String(state.overall);
    const clock = $("#onTheClock");
    if (isYourPick(state.overall) && !state.draft[state.overall]) {
      clock.textContent = "YOU are on the clock";
      clock.className = "on-clock you";
    } else if (state.draft[state.overall] || state.overall > TOTAL_PICKS) {
      clock.textContent = "Pick filled / complete";
      clock.className = "on-clock";
    } else {
      const { seat } = pickToSeat(state.overall);
      clock.textContent = `Room on the clock (seat ${seat})`;
      clock.className = "on-clock room";
    }
    $("#picksList").textContent = YOUR_PICKS.join(", ");
    const run = $("#btnRoomRun");
    if (run) {
      const n = picksUntilYours();
      if (n == null) run.textContent = "Room → my next pick";
      else if (n === 0) run.textContent = "Room → my next pick · you're on the clock";
      else run.textContent = `Room → my next pick · ${n} pick${n === 1 ? "" : "s"} until your next pick`;
    }
  }

  function picksUntilYours() {
    const next = nextYourPick();
    if (next == null) return null;
    return Math.max(0, next - state.overall);
  }

  function playerMetaLine(p, atPick) {
    const fair = fairPick(p);
    const bits = [
      p.pos,
      p.team,
      `fus ${p.fusion}`,
      `fair #${fair}`,
      realAdp(p) != null ? `ADP ${realAdp(p)}` : null,
      `H2 ${p.h2}`,
    ].filter(Boolean);
    if (atPick != null) {
      const v = valueAtPick(p, atPick);
      bits.push(v.detail);
    }
    return bits.join(" · ");
  }

  /**
   * Best remaining talent first, then surface excellent/good fallers
   * who would be wasted if we only listed raw rank-1.
   */
  function openYouPicks() {
    return YOUR_PICKS.filter((p) => !state.draft[p]);
  }

  /**
   * Unique next-best remaining players, one stack per open YOU seat.
   * First empty YOU pick gets BPA #1, the next seat gets #2, and so on.
   * No player is the headline in two boxes at once.
   */
  function youBoardQueue() {
    const avail = availableSorted();
    const picks = openYouPicks();
    const map = {};
    picks.forEach((pick, i) => {
      map[pick] = { idx: i, list: avail.slice(i) };
    });
    return map;
  }

  function optionsForPick(pick, limit = 8) {
    const q = youBoardQueue()[pick];
    if (q && q.list.length) return q.list.slice(0, limit);
    return availableSorted().slice(0, limit);
  }

  function renderYourPicks() {
    const root = $("#yourPicks");
    if (!root) return;
    const nextYours = YOUR_PICKS.find((p) => p >= state.overall && !state.draft[p]) ?? null;
    const youQ = youBoardQueue();

    root.innerHTML = YOUR_PICKS.map((pick) => {
      const filledId = state.draft[pick];
      const filled = filledId ? playerById(filledId) : null;
      const isNext = pick === nextYours;
      let cls = "ypick";
      if (filled) cls += " done";
      else if (isNext) cls += " next";

      if (filled) {
        return `<article class="${cls}" data-pick="${pick}">
          <h3>Pick ${pick} <span>yours</span> ${rewindBtnHtml(pick)}</h3>
          <button type="button" class="ypick-row taken" data-id="${filled.id}">
            <span class="ypick-main">
              <span class="yr">IN</span>
              <span class="yn">${esc(filled.name)}</span>
              <span class="ym">${esc(filled.pos)} · ${esc(filled.team)} · ${filled.fusion}</span>
            </span>
            ${valuePillHtml(filled, pick, { compact: true })}
          </button>
        </article>`;
      }

      const q = youQ[pick] || { idx: 0, list: availableSorted() };
      const opts = q.list.slice(0, 10);
      const boardIdx = q.idx;
      const rows = opts
        .map((p, i) => {
          return `<button type="button" class="ypick-row" data-id="${p.id}" data-pick="${pick}">
            <span class="ypick-main">
              <span class="yr">${boardIdx + i + 1}</span>
              <span class="yn">${esc(p.name)}</span>
              <span class="ym">${esc(p.pos)} · ${esc(p.team)} · ${p.fusion}</span>
            </span>
            ${valuePillHtml(p, pick, { compact: true })}
          </button>`;
        })
        .join("");
      const seatLabel = isNext ? "on the clock" : `next-best #${boardIdx + 1}`;
      return `<article class="${cls}" data-pick="${pick}">
        <h3>Pick ${pick} <span>${seatLabel}</span></h3>
        <div class="ypick-list">${rows || `<p class="muted">No one left</p>`}</div>
      </article>`;
    }).join("");

    root.querySelectorAll("[data-id]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.getAttribute("data-id");
        const pick = Number(el.getAttribute("data-pick"));
        if (pick) state.overall = pick;
        if (id) openPlayerModal(id);
      });
    });

    // roster
    const roster = YOUR_PICKS.map((pk) => {
      const id = state.draft[pk];
      if (!id) return null;
      const p = playerById(id);
      return p ? { pk, p } : null;
    }).filter(Boolean);
    $("#yourRoster").innerHTML = roster.length
      ? roster
          .map(
            ({ pk, p }) =>
              `<span class="chip"><b>#${pk}</b>${esc(p.name)} · ${esc(p.pos)} ${esc(p.team)} · ${p.fusion}${rewindBtnHtml(pk)}</span>`
          )
          .join("")
      : `<span class="muted">No picks secured yet — start with Bruno at 1.01</span>`;
  }

  function searchQuery() {
    const a = $("#availSearch");
    const b = $("#search");
    const fromAvail = a && a.value.trim();
    const fromBar = b && b.value.trim();
    return (fromAvail || fromBar || "").toLowerCase();
  }

  function syncSearchInputs(from) {
    const q = from && from.value != null ? from.value : "";
    ["#search", "#availSearch"].forEach((sel) => {
      const el = $(sel);
      if (el && el !== from) el.value = q;
    });
  }

  function matchesFilters(p) {
    const q = searchQuery();
    const av = $("#availFilter") ? $("#availFilter").value : "available";
    const taken = takenIds();
    if (av === "available" && (taken.has(p.id) || p.gone || isOnWaivers(p))) return false;
    if (av === "taken" && !taken.has(p.id)) return false;
    if (av === "later" && !isOnWaivers(p)) return false;
    if (!posMatch(p, state.availPos)) return false;
    if (q) {
      const hay = `${p.name} ${p.team} ${p.pos} ${p.note || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function renderEvalChips() {
    const el = $("#evalPickChips");
    if (!el) return;
    const evalP = activeEvalPick();
    const chips = [
      { label: `Overall (${state.overall})`, pick: null },
      ...YOUR_PICKS.map((p) => ({ label: `Yours @${p}`, pick: p })),
    ];
    el.innerHTML =
      `<span class="eval-label">Value eval pick:</span>` +
      chips
        .map((c) => {
          const active =
            (c.pick == null && state.evalPick == null) || c.pick === state.evalPick;
          return `<button type="button" class="eval-chip ${active ? "active" : ""}" data-eval="${c.pick == null ? "" : c.pick}">${c.label}</button>`;
        })
        .join("");
    el.querySelectorAll("[data-eval]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const raw = btn.getAttribute("data-eval");
        state.evalPick = raw === "" ? null : Number(raw);
        save();
        renderBoardTable();
        renderEvalChips();
      });
    });
  }

  const EVAL_ORD = { excellent: 4, good: 3, fair: 2, bad: 1 };
  const ADP_EVAL_ORD = { "adp-steal": 4, "adp-ontime": 3, "adp-early": 2, "adp-very-early": 1 };

  /** First click on a column: best value first. Low ADP / rank is best; high Score / Intel is best. */
  const SORT_BEST_ASC = {
    adp: true,
    adp_rank: true,
    fair: true,
    name: true,
    pos: true,
    team: true,
    skip_score: true,
  };

  function metricValue(p, key, evalP) {
    if (key === "fair") return fairPick(p);
    if (key === "gap") return valueAtPick(p, evalP).gap;
    if (key === "eval") return EVAL_ORD[valueAtPick(p, evalP).key] || 0;
    if (key === "adp_eval") {
      const t = adpTimingAtPick(p, evalP);
      return t ? ADP_EVAL_ORD[t.key] || 0 : -Infinity;
    }
    if (key === "take_score") return (p.case && p.case.take && p.case.take.score) || 0;
    if (key === "skip_score") return (p.case && p.case.skip && p.case.skip.score) || 0;
    if (key === "adp") {
      const a = realAdp(p);
      if (a == null) return state.availSortAsc ? Infinity : -Infinity;
      return a;
    }
    if (key === "adp_rank") {
      const r = adpRankOf(p);
      if (r == null) return state.availSortAsc ? Infinity : -Infinity;
      return r;
    }
    if (key === "vs_curve") {
      const d = scoreVsPick(p, evalP).delta;
      return d == null ? -Infinity : d;
    }
    if (key === "floor") return p.fusion_lo != null ? p.fusion_lo : -Infinity;
    if (key === "ceiling") return p.fusion_hi != null ? p.fusion_hi : -Infinity;
    if (key === "minutes_yoy") return minutesAbsOf(p);
    if (["manager_fit", "spot_open", "health", "cast", "club_situation", "breakout", "club_performance"].includes(key)) {
      return (p.intel && p.intel[key]) || 0;
    }
    const v = p[key];
    return v == null ? -Infinity : v;
  }

  function posMatch(p, pos) {
    const selected = Array.isArray(pos) ? pos : pos ? [pos] : state.availPos;
    if (!selected || !selected.length) return false;
    const pp = (p.pos || "").toUpperCase();
    return selected.some((s) => {
      if (s === "G") return pp === "G" || pp.includes("G");
      if (s === "D") return pp.includes("D");
      if (s === "F") return pp.includes("F");
      if (s === "M") return pp.includes("M");
      return false;
    });
  }

  function toggleAvailPos(which) {
    const all = ["F", "M", "D", "G"];
    const cur = state.availPos || [];
    const isAll = cur.length === all.length;
    if (which === "all") {
      state.availPos = [...all];
    } else if (isAll) {
      state.availPos = [which];
    } else if (cur.includes(which)) {
      state.availPos = cur.filter((p) => p !== which);
      if (!state.availPos.length) state.availPos = [...all];
    } else {
      state.availPos = all.filter((p) => cur.includes(p) || p === which);
    }
    save();
    renderAvailPosToggles();
    renderTopAvailable();
  }

  function setAvailSort(key) {
    if (!key) return;
    if (state.availSort === key) {
      state.availSortAsc = !state.availSortAsc;
    } else {
      state.availSort = key;
      state.availSortAsc = !!SORT_BEST_ASC[key];
    }
    save();
    renderTopAvailable();
  }

  function renderAvailPosToggles() {
    const on = new Set(state.availPos || []);
    const allOn = ["F", "M", "D", "G"].every((p) => on.has(p));
    ["#availPosToggles", "#barPosToggles"].forEach((sel) => {
      const root = $(sel);
      if (!root) return;
      root.querySelectorAll("[data-pos]").forEach((btn) => {
        const pos = btn.getAttribute("data-pos");
        const active = pos === "all" ? allOn : on.has(pos);
        btn.classList.toggle("on", active);
      });
    });
  }

  function paintAvailHeaders() {
    const head = $("#availHead");
    if (!head) return;
    const vsTh = head.querySelector('th[data-sort="vs_curve"]');
    const pick = activeEvalPick();
    const curve = pickCurve(pick);
    if (vsTh) {
      vsTh.setAttribute(
        "data-label",
        `vs @${pick}`
      );
      vsTh.title = `Score − curve at the on-the-clock pick ${pick}. Curve = 581 − 82.8 × ln(${pick}) = ${curve ?? "—"}. Updates for every player when the pick changes.`;
    }
    head.querySelectorAll("th[data-sort]").forEach((th) => {
      const key = th.getAttribute("data-sort");
      const on = key === state.availSort;
      th.classList.toggle("sort-on", on);
      th.classList.toggle("sort-asc", on && state.availSortAsc);
      th.classList.toggle("sort-desc", on && !state.availSortAsc);
      const label = th.getAttribute("data-label") || th.textContent.replace(/[▲▼]\s*$/, "").trim();
      th.setAttribute("data-label", label);
      const mark = on ? ` <span class="sort-tri">${state.availSortAsc ? "▲" : "▼"}</span>` : "";
      const skipInfo = key === "floor" || key === "ceiling" || key === "vs_curve";
      th.innerHTML = `<span class="th-lab">${esc(label)}${mark}</span>${skipInfo ? "" : infoBtn(key)}`;
    });
  }

  function nextYourPick() {
    return YOUR_PICKS.find((p) => p >= state.overall && !state.draft[p]) ?? null;
  }

  function cellBlurb(p, locked) {
    if (!p) return "";
    const rk = displayRank(p);
    if (p.blurb && rk <= 200) return p.blurb;
    if (rk > 200) return locked ? "Locked pick." : "Projected depth.";
    return p.intel_why || p.expert || "";
  }

  function renderYouRail() {
    const rail = $("#youRail");
    if (rail) {
      rail.innerHTML = "";
      rail.hidden = true;
    }
  }

  function renderSnakeBoard(rootId) {
    const root = $(rootId);
    if (!root) return;
    const slots = projectedSlots();
    const nextYou = nextYourPick();
    const head = $("#snakeHead");
    if (head) {
      head.innerHTML =
        `<span></span>` +
        TEAM_LABELS.map((t, i) => `<span class="${i === YOUR_SEAT - 1 ? "you-col" : ""}">${t}</span>`).join("");
    }
    let html = "";
    for (let r = 1; r <= ROUNDS; r++) {
      html += `<div class="snake-rnd">R${r}</div>`;
      for (let seat = 1; seat <= NUM_TEAMS; seat++) {
        const overall = overallFor(r, seat);
        const slot = slots[overall] || {};
        const p = slot.p;
        const locked = !!slot.locked;
        const yours = isYourPick(overall);
        const cur = overall === state.overall;
        const sl = shortlistFor(overall);
        const roomDone = locked && !yours;
        const mineDone = locked && yours;
        const cls = [
          "scell",
          locked ? "locked" : "open-slot",
          yours ? "yours" : "",
          yours && overall === nextYou ? "next-you" : "",
          roomDone ? "room-done" : "",
          mineDone ? "mine-done" : "",
          cur ? "current" : "",
          !locked && sl.length ? "has-sl" : "",
        ]
          .filter(Boolean)
          .join(" ");
        let body;
        if (locked && p) {
          body = `<div class="pk"><span>${yours ? '<span class="you-tag">YOU</span>' : ""}${overall}</span><span class="pk-right">${rewindBtnHtml(overall)}</span></div>
             <div class="nm" data-open="${p.id}">${esc(p.name)}</div>
             <div class="mt">${esc(p.pos)} · ${esc(p.team)}</div>`;
        } else {
          const slHtml = sl.length
            ? `<div class="scell-sl" style="--sl-n:${sl.length}">${sl
                .map((pl) => `<span title="${escAttr(pl.name)}">${esc(pl.name)}</span>`)
                .join("")}</div>`
            : `<div class="mt">${cur ? "on the clock" : yours ? "shortlist" : "open"}</div>`;
          body = `<div class="pk"><span>${yours ? '<span class="you-tag">YOU</span>' : ""}${overall}</span></div>${slHtml}`;
        }
        html += `<div class="${cls}" data-overall="${overall}" data-id="${locked && p ? p.id : ""}">${body}</div>`;
      }
    }
    root.innerHTML = html;
    root.querySelectorAll("[data-open]").forEach((el) => {
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const id = el.getAttribute("data-open");
        if (id) openPlayerModal(id);
      });
    });
    root.querySelectorAll("[data-overall]").forEach((el) => {
      el.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-rewind]") || ev.target.closest("[data-open]")) return;
        const o = Number(el.getAttribute("data-overall"));
        const locked = !!state.draft[o];
        const yours = isYourPick(o);
        const cur = o === state.overall;
        if (locked) {
          const id = state.draft[o];
          if (id) openPlayerModal(id);
          return;
        }
        openPickPopup(o, yours ? "shortlist" : "pick");
      });
    });
  }

  function renderBoardTable() {
    renderEvalChips();
    renderYouRail();
    renderSnakeBoard("#snakeBoard");
    renderTopAvailable();
  }

  function shortlistFor(pick) {
    const ids = state.shortlists[pick] || [];
    return ids.map((id) => playerById(id)).filter(Boolean);
  }

  function toggleShortlist(pick, id) {
    const cur = [...(state.shortlists[pick] || [])];
    const i = cur.indexOf(id);
    if (i >= 0) cur.splice(i, 1);
    else cur.push(id);
    if (cur.length) state.shortlists[pick] = cur;
    else delete state.shortlists[pick];
    save();
    if (state.pickPopup) renderPickPopup();
    renderSnakeBoard("#snakeBoard");
    const p = playerById(id);
    toast(i >= 0 ? `Removed ${p ? p.name : "player"} from pick ${pick}` : `${p ? p.name : "Player"} shortlisted @${pick}`);
  }

  function openPickPopup(pick, mode) {
    state.pickPopup = { pick: Number(pick), mode: mode || "pick" };
    state.pickPopupQ = "";
    renderPickPopup();
  }

  function closePickPopup() {
    state.pickPopup = null;
    state.pickPopupQ = "";
    const m = $("#pickModal");
    if (m) m.classList.add("hidden");
  }

  function renderPickPopup() {
    const wrap = $("#pickModal");
    const card = $("#pickModalCard");
    if (!wrap || !card) return;
    const pop = state.pickPopup;
    if (!pop) {
      wrap.classList.add("hidden");
      return;
    }
    const pick = pop.pick;
    const yours = isYourPick(pick);
    const mode = yours ? "shortlist" : "pick";
    pop.mode = mode;
    wrap.classList.remove("hidden");
    const q = (state.pickPopupQ || "").trim().toLowerCase();
    let rows = availableSorted().slice();
    rows.sort((a, b) => (b.fusion || 0) - (a.fusion || 0));
    if (q) rows = rows.filter((p) => `${p.name} ${p.team} ${p.pos}`.toLowerCase().includes(q));
    const sl = new Set(state.shortlists[pick] || []);
    const list = rows
      .slice(0, q ? 80 : 40)
      .map((p) => {
        const on = sl.has(p.id);
        const actions = yours
          ? `<button type="button" class="btn-sl ${on ? "on" : ""}" data-sl="${p.id}">${on ? "Shortlisted" : "Shortlist"}</button>
             <button type="button" class="btn-draft" data-pp-pick="${p.id}">Pick here</button>`
          : `<button type="button" class="btn-draft" data-pp-pick="${p.id}">Pick @${pick}</button>`;
        return `<li class="pp-row" data-open-id="${p.id}">
          <div class="pp-who">
            <strong>${esc(p.name)}</strong>
            <span>${esc(p.pos)} · ${esc(p.team)} · score ${fmt1(p.fusion)}</span>
          </div>
          <div class="pp-acts">${actions}${eyeBtnHtml(p)}</div>
        </li>`;
      })
      .join("");
    card.innerHTML = `
      <button type="button" class="modal-x" data-close-pick aria-label="Close">×</button>
      <div class="pp-head">
        <h2>${yours ? "Shortlist" : "Pick"} · overall ${pick}${yours ? " · YOU" : ""}</h2>
        <p>${yours ? "Add names for this seat. They stay in the box until you pick. Pick here locks the player into this pick." : "Sorted by our Score. Search the whole remaining pool and lock someone into this pick."}</p>
        <input type="search" id="pickPopupSearch" placeholder="Search all remaining players" value="${escAttr(state.pickPopupQ || "")}" autocomplete="off" />
      </div>
      <ul class="pp-list">${list || `<li class="pp-empty">No players match.</li>`}</ul>`;
    card.querySelector("[data-close-pick]").addEventListener("click", closePickPopup);
    const search = $("#pickPopupSearch");
    if (search) {
      search.focus();
      search.addEventListener("input", () => {
        state.pickPopupQ = search.value;
        renderPickPopup();
        const again = $("#pickPopupSearch");
        if (again) {
          again.focus();
          const v = again.value;
          again.setSelectionRange(v.length, v.length);
        }
      });
    }
    card.querySelectorAll("[data-pp-pick]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        draftPlayer(btn.getAttribute("data-pp-pick"), pick);
      });
    });
    card.querySelectorAll("[data-sl]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleShortlist(pick, btn.getAttribute("data-sl"));
      });
    });
    card.querySelectorAll("[data-open-id]").forEach((row) => {
      row.addEventListener("click", (ev) => {
        if (ev.target.closest("button")) return;
        openPlayerModal(row.getAttribute("data-open-id"));
      });
    });
    card.querySelectorAll("[data-eye]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleWaiver(btn.getAttribute("data-eye"));
      });
    });
  }

  function eyeBtnHtml(p) {
    const on = isOnWaivers(p);
    return `<button type="button" class="eye-btn ${on ? "on" : ""}" data-eye="${escAttr(p.id)}" title="${on ? "Show in draft pool" : "Hide — move to waivers"}" aria-label="${on ? "Show" : "Hide"} ${escAttr(p.name)}">${eyeSvg()}</button>`;
  }

  function renderTopAvailable() {
    renderWaivers();
    const tb = $("#availBody");
    if (!tb) return;
    const evalP = activeEvalPick();
    renderAvailPosToggles();
    paintAvailHeaders();
    const sortKey = state.availSort || "fusion";
    const asc = !!state.availSortAsc;
    const q = searchQuery();
    let rows = availableSorted().filter((p) => posMatch(p, state.availPos));
    if (q) {
      rows = rows.filter((p) => `${p.name} ${p.team} ${p.pos}`.toLowerCase().includes(q));
    }
    rows.sort((a, b) => {
      const va = metricValue(a, sortKey, evalP);
      const vb = metricValue(b, sortKey, evalP);
      let cmp;
      if (typeof va === "string" || typeof vb === "string") {
        cmp = String(va ?? "").localeCompare(String(vb ?? ""), undefined, { sensitivity: "base" });
      } else {
        const na = va == null || va === -Infinity ? -Infinity : va;
        const nb = vb == null || vb === -Infinity ? -Infinity : vb;
        cmp = na - nb;
      }
      return asc ? cmp : -cmp;
    });
    tb.innerHTML = rows
      .map((p) => {
        const i = p.intel || {};
        const ve = valueAtPick(p, evalP);
        const pills = valuePills(p, evalP);
        const vs = scoreVsPick(p, evalP);
        const dlt = vs.delta;
        const dltTxt = dlt == null ? "—" : `${dlt > 0 ? "+" : ""}${fmt1(dlt)}`;
        const vsTitle =
          vs.curve == null
            ? "No pick selected"
            : `Score ${vs.score} vs pick ${vs.pick} curve ${vs.curve} (581 − 82.8 ln(${vs.pick})). Surplus ${dltTxt}. Click row for the writeup.`;
        return `<tr data-id="${p.id}" title="Click for full writeup">
          <td class="avail-sticky eye-cell">${eyeBtnHtml(p)}</td>
          <td class="avail-sticky"><strong class="fair-num">#${displayRank(p)}</strong></td>
          <td class="eval-cell avail-sticky" title="${escAttr(ve.detail)}">${pills.real}</td>
          <td class="eval-cell avail-sticky">${pills.perc || "—"}</td>
          <td class="col-hi col-player avail-sticky avail-sticky-end">
            <div class="pname">${esc(p.name)}</div>
            <div class="row-keys">${esc(p.team)}</div>
          </td>
          <td class="pos-cell">${posBadgesHtml(p.pos)}</td>
          <td class="col-hi col-adp">${fmt1(realAdp(p))}</td>
          <td class="col-adp-rank">${adpRankOf(p) != null ? `#${adpRankOf(p)}` : "—"}</td>
          <td>${fmt1(p.f25_26)}</td>
          <td class="col-hi col-score" ${heatStyle(scoreVsBasePct(p), 35)} title="${escAttr(
            scoreVsBasePct(p) == null
              ? "Score vs this player's Base"
              : `Score ${fmt1(p.fusion)} is ${fmtSigned(Math.round(scoreVsBasePct(p) * 10) / 10)}% vs Base ${fmt1(p.fusion_num)}`
          )}"><strong>${fmt1(p.fusion)}</strong></td>
          <td class="rng rng-lo tone-grey" title="Worst realistic FPts vs Base. Situation sliders cannot go below this.">${p.fusion_lo == null ? "—" : fmt1(p.fusion_lo)}</td>
          <td class="rng rng-base" title="Starting FPts before minutes and intel">${fmt1(p.fusion_num)}</td>
          <td class="rng rng-hi tone-grey" title="Best realistic FPts vs Base. Situation sliders cannot go above this.">${p.fusion_hi == null ? "—" : fmt1(p.fusion_hi)}</td>
          <td class="vs-pick" ${heatStyle(dlt, 80)} title="${escAttr(vsTitle)}">${dltTxt}</td>
          <td class="col-hi col-intel-start intel-agg" ${heatStyle(p.intel_score, 80)} title="${escAttr(intelTitle(p))}">${fmtSigned(p.intel_score)}</td>
          <td ${heatStyle(i.minutes_yoy, 80)} title="YoY minutes % in the Score formula (slider is 0–3420 total). ${fmt1(minutesAbsOf(p))} min · ${fmt1(mpg38(minutesAbsOf(p)))}/g">${fmtSigned(i.minutes_yoy)}<span class="mpg-sub">${fmt1(mpg38(minutesAbsOf(p)))}/g</span></td>
          <td ${heatStyle(i.manager_fit, 80)}>${fmtSigned(i.manager_fit)}</td>
          <td ${heatStyle(i.spot_open, 80)}>${fmtSigned(i.spot_open)}</td>
          <td ${heatStyle(i.health, 80)}>${fmtSigned(i.health)}</td>
          <td ${heatStyle(i.cast, 80)}>${fmtSigned(i.cast)}</td>
          <td ${heatStyle(i.club_situation, 80)}>${fmtSigned(i.club_situation)}</td>
          <td ${heatStyle(i.breakout, 80)}>${fmtSigned(i.breakout)}</td>
          <td ${heatStyle(i.club_performance, 80)}>${fmtSigned(i.club_performance)}</td>
          <td><button type="button" class="btn-draft" data-draft="${p.id}">Draft @${state.overall}</button></td>
        </tr>`;
      })
      .join("");
    tb.querySelectorAll("tr[data-id]").forEach((tr) => {
      tr.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-draft]") || ev.target.closest("[data-eye]")) return;
        openPlayerModal(tr.getAttribute("data-id"));
      });
    });
    tb.querySelectorAll("[data-eye]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleWaiver(btn.getAttribute("data-eye"));
      });
    });
    tb.querySelectorAll("[data-draft]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        draftPlayer(btn.getAttribute("data-draft"), state.overall);
      });
    });
    pinAvailStickyCols();
  }

  function pinAvailStickyCols() {
    const table = $("#availTable");
    if (!table) return;
    const sample = table.querySelector("thead tr") || table.querySelector("tbody tr");
    if (!sample) return;
    const pins = [...sample.children].filter((el) => el.classList.contains("avail-sticky"));
    let left = 0;
    pins.forEach((cell, i) => {
      const w = cell.getBoundingClientRect().width;
      table.querySelectorAll(`th.avail-sticky:nth-child(${i + 1}), td.avail-sticky:nth-child(${i + 1})`).forEach((el) => {
        el.style.left = `${left}px`;
      });
      left += w;
    });
  }

  function renderDraftGrid() {
    renderDraftGrid._slots = projectedSlots();
    const names = $("#teamNames");
    names.innerHTML =
      `<span></span>` +
      TEAM_LABELS.map((t, i) => `<span class="${i === YOUR_SEAT - 1 ? "you-col" : ""}">${t}</span>`).join("");

    const table = $("#draftGrid");
    const rounds = Math.ceil(TOTAL_PICKS / NUM_TEAMS);
    let html = "";
    for (let r = 1; r <= rounds; r++) {
      html += `<tr><th>R${r}</th>`;
      for (let seat = 1; seat <= NUM_TEAMS; seat++) {
        // find overall pick for this round/seat
        let overall;
        if (r % 2 === 1) {
          overall = (r - 1) * NUM_TEAMS + seat;
        } else {
          overall = (r - 1) * NUM_TEAMS + (NUM_TEAMS - seat + 1);
        }
        if (overall > TOTAL_PICKS) {
          html += `<td></td>`;
          continue;
        }
        const yours = isYourPick(overall);
        const slots = renderDraftGrid._slots || (renderDraftGrid._slots = projectedSlots());
        const slot = slots[overall] || {};
        const p = slot.p || null;
        const locked = !!slot.locked;
        const cur = overall === state.overall;
        let cls = [];
        if (yours) cls.push("yours");
        if (p && locked) cls.push("filled");
        if (p && locked && yours) cls.push("mine-done");
        if (p && locked && !yours) cls.push("room-done");
        if (p && !locked) cls.push("proj");
        if (cur) cls.push("current");
        const body = p
          ? `<div class="cell-name">${locked ? rewindBtnHtml(overall) : ""} ${locked ? "" : "≈ "}${esc(p.name)}</div><div class="cell-meta">${esc(p.pos)} · ${p.fusion}</div>`
          : yours
            ? `<div class="cell-meta">YOU · ${overall}</div>`
            : `<div class="cell-meta">${overall}</div>`;
        html += `<td class="${cls.join(" ")}" data-overall="${overall}">${body}</td>`;
      }
      html += `</tr>`;
    }
    table.innerHTML = html;
    table.querySelectorAll("[data-overall]").forEach((td) => {
      td.addEventListener("click", () => {
        const o = Number(td.getAttribute("data-overall"));
        state.overall = o;
        save();
        renderAll();
      });
    });
  }

  function rumorBlock(list, title) {
    if (!list || !list.length) return `<div class="block"><b>${title}</b>—</div>`;
    const lines = list
      .map((r) => {
        if (typeof r === "string") return `<div class="rumor-line">${esc(r)}</div>`;
        const heat = r.heat || "low";
        return `<div class="rumor-line">
          <span class="tag heat-${heat}">${esc(heat)}</span>
          <strong>${esc(r.player)}</strong>
          ${r.to ? ` → ${esc(r.to)}` : ""}
          ${r.threat_to ? ` <span class="muted">threatens ${esc((r.threat_to || []).join(", "))}</span>` : ""}
          <div class="muted">${esc(r.note || "")}</div>
        </div>`;
      })
      .join("");
    return `<div class="block"><b>${title}</b>${lines}</div>`;
  }

  function renderTeams() {
    const intel = state.intel || {};
    const banner = $("#intelBanner");
    if (banner) {
      const principles = (intel.intel_principles || []).map((x) => `<li>${esc(x)}</li>`).join("");
      const watch = (intel.global_watch || []).map((x) => `<li>${esc(x)}</li>`).join("");
      const gone = (intel.left_pl_or_unavailable || [])
        .filter((x) => /OFF/i.test(x.note || ""))
        .map((x) => `<span class="tag gone">${esc(x.name)}</span>`)
        .join("");
      banner.innerHTML = `
        <div><b>How we use intel</b></div>
        <ul>${principles}</ul>
        <div style="margin-top:8px"><b>Live window watch</b></div>
        <ul>${watch}</ul>
        <div class="tag-row" style="margin-top:8px">${gone}</div>
        ${(intel.later_pickup || []).length
          ? `<div style="margin-top:10px"><b>Later pickup (do not draft)</b><ul>${(intel.later_pickup || [])
              .map((x) => `<li><strong>${esc(x.name)}</strong> — ${esc(x.note || "")}</li>`)
              .join("")}</ul></div>`
          : ""}
        <p class="muted" style="margin:8px 0 0">${esc(intel.sources_note || "")} · window close ${esc(intel.window_close || "")}</p>
      `;
    }

    const root = $("#teamsGrid");
    const teams = [...state.teams].sort((a, b) => a.pred_finish - b.pred_finish);
    root.innerHTML = teams
      .map((t) => {
        const note = state.teamNotes[t.id] || "";
        const locks = t.minutes_favorites || [];
        const threats = t.minutes_threats || t.rotation_risk || [];
        const injuries = t.injury_watch || [];
        return `<article class="team-card" data-team="${t.id}">
          <h3><span>#${t.pred_finish} ${esc(t.name)}</span><span>${esc(t.id)}</span></h3>
          <div class="mgr">${esc(t.manager)}</div>
          <div class="form-line">${esc(t.formation)}</div>
          <div class="block"><b>Manager note</b>${esc(t.manager_note || "")}</div>
          <div class="block"><b>Confirmed ins</b>${(t.ins_confirmed || t.ins || []).map(esc).join(" · ") || "—"}</div>
          <div class="block"><b>Confirmed outs</b>${(t.outs_confirmed || t.outs || []).map(esc).join(" · ") || "—"}</div>
          ${rumorBlock(t.rumored_in, "Rumored IN (minutes threats)")}
          ${rumorBlock(t.rumored_out, "Rumored OUT / exit risk")}
          <div class="block"><b>Minutes favorites</b>
            <div class="tag-row">${locks.map((x) => `<span class="tag lock">${esc(x)}</span>`).join("") || "—"}</div>
          </div>
          <div class="block"><b>Minutes threats / role notes</b>
            <ul>${threats.map((x) => `<li>${esc(x)}</li>`).join("") || "<li>—</li>"}</ul>
          </div>
          <div class="block"><b>World Cup / preseason (don’t overfit)</b>${esc(t.wc_preseason || "—")}</div>
          <div class="block"><b>Injury / return</b>
            <ul>${
              injuries.length
                ? injuries
                    .map(
                      (x) =>
                        `<li><strong>${esc(x.player)}</strong> ${x.chronic ? '<span class="tag risk">chronic</span>' : '<span class="tag lock">not chronic</span>'} — ${esc(x.note)}</li>`
                    )
                    .join("")
                : "<li>—</li>"
            }</ul>
          </div>
          <div class="block"><b>Fan pulse</b>${esc(t.fan_pulse || "")}</div>
          <div class="block"><b>Fantasy note</b>${esc(t.fantasy_note || "")}</div>
          <div class="block"><b>Edge</b>${esc(t.edge_notes || "—")}</div>
          <div class="block"><b>Squad on this board</b>
            <div class="team-roster" data-roster="${t.id}"></div>
          </div>
          <div class="block"><b>Your editable note</b>
            <textarea data-team-note="${t.id}" placeholder="Rumors you hear, preseason XI, WC return dates">${esc(note)}</textarea>
          </div>
        </article>`;
      })
      .join("");

    root.querySelectorAll("[data-team-note]").forEach((ta) => {
      ta.addEventListener("change", () => {
        state.teamNotes[ta.getAttribute("data-team-note")] = ta.value;
        save();
      });
    });
    fillTeamRosters();
  }

  function teamAlias(id) {
    if (id === "NFO") return ["NFO", "NOT"];
    if (id === "NOT") return ["NOT", "NFO"];
    return [id];
  }

  function fillTeamRosters() {
    const q = ($("#researchSearch") && $("#researchSearch").value.trim().toLowerCase()) || "";
    $$("[data-roster]").forEach((el) => {
      const tid = el.getAttribute("data-roster");
      const aliases = new Set(teamAlias(tid));
      let list = (state.players || []).filter((p) => aliases.has(p.team) && !p.gone);
      const team = (state.teams || []).find((t) => t.id === tid) || {};
      const teamHit = !q || `${team.name || ""} ${tid}`.toLowerCase().includes(q);
      if (q && !teamHit) {
        list = list.filter((p) => `${p.name} ${p.pos}`.toLowerCase().includes(q));
      }
      const card = el.closest(".team-card");
      if (card) card.hidden = q ? !teamHit && list.length === 0 : false;
      list.sort((a, b) => (b.fusion || 0) - (a.fusion || 0));
      if (!list.length) {
        el.innerHTML = `<span class="muted">No matching players</span>`;
        return;
      }
      el.innerHTML = list
        .map((p) => {
          const i = p.intel || {};
          return `<button type="button" class="roster-row" data-id="${p.id}">
            <span class="rr-name">${esc(p.name)}</span>
            <span class="rr-pos">${esc(p.pos)}</span>
            <span class="rr-score">${p.fusion}</span>
            <span class="rr-meta">min ${i.minutes_lock ?? "—"} · intel ${fmtSigned(p.intel_score)}</span>
          </button>`;
        })
        .join("");
    });
    $$(".roster-row[data-id]").forEach((btn) => {
      btn.addEventListener("click", () => openPlayerModal(btn.getAttribute("data-id")));
    });
  }

  function renderAll() {
    rerankAll();
    renderHeader();
    renderYourPicks();
    renderBoardTable();
    renderTeams();
    renderTransfers();
  }

  function transferPlayerView(raw) {
    const p = {
      id: raw.id,
      name: raw.name,
      team: raw.team || "?",
      pos: raw.pos || "M",
      proj: raw.proj || 0,
      f23_24: raw.f23_24 || 0,
      f24_25: raw.f24_25 || 0,
      f25_26: raw.f25_26 || 0,
      h2_pace: raw.h2_pace || 0,
      adp: raw.adp,
      intel: { ...(raw.intel || {}) },
      intel_orig: JSON.parse(JSON.stringify(raw.intel || {})),
      blurb: raw.note || "",
      intel_why: raw.note || "",
      gone: false,
      transfer: true,
      from_club: raw.from_club,
      to_club: raw.to_club,
      heat: raw.heat,
      fee: raw.fee,
      source: raw.source || "",
    };
    if (state.eq) applyEquation(p, state.eq);
    return p;
  }

  function renderTransfers() {
    const root = $("#transferGrid");
    if (!root) return;
    const list = (state.transfers || []).map((raw) => transferPlayerView(raw));
    list.sort((a, b) => (b.fusion || 0) - (a.fusion || 0));
    root.innerHTML = list
      .map((p) => {
        const inPool = !!(state.transferAdded && state.transferAdded[p.id]);
        const i = p.intel || {};
        return `<article class="xfer-card heat-${escAttr(p.heat || "low")}">
          <div class="xfer-top">
            <h3>${esc(p.name)}</h3>
            <span class="tag heat-${esc(p.heat || "low")}">${esc(p.heat || "")}</span>
          </div>
          <div class="xfer-path">${esc(p.from_club || p.team)} → ${esc(p.to_club || "?")}</div>
          <div class="xfer-meta">${posBadgesHtml(p.pos)} · score ${fmt1(p.fusion)} · intel ${fmtSigned(p.intel_score)} · min ${i.minutes_lock ?? "—"}</div>
          <p>${esc(p.blurb || "")}</p>
          ${p.fee ? `<p class="muted">${esc(p.fee)}</p>` : ""}
          ${p.source ? `<p class="muted xfer-src">${esc(p.source)}</p>` : ""}
          <div class="xfer-actions">
            <button type="button" class="js-xfer-open" data-id="${p.id}">Open card</button>
            <button type="button" class="js-xfer-add" data-id="${p.id}" ${inPool ? "disabled" : ""}>${inPool ? "In Top available" : "Add to Top available"}</button>
          </div>
        </article>`;
      })
      .join("");
    root.querySelectorAll(".js-xfer-open").forEach((btn) => {
      btn.addEventListener("click", () => openTransferCard(btn.getAttribute("data-id")));
    });
    root.querySelectorAll(".js-xfer-add").forEach((btn) => {
      btn.addEventListener("click", () => addTransferToPool(btn.getAttribute("data-id")));
    });
  }

  function findTransferRaw(id) {
    return (state.transfers || []).find((x) => x.id === id);
  }

  function openTransferCard(id) {
    let p = playerById(id);
    if (!p) {
      const raw = findTransferRaw(id);
      if (!raw) return;
      p = transferPlayerView(raw);
      state.players.push(p);
    }
    openPlayerModal(id);
  }

  function addTransferToPool(id) {
    const raw = findTransferRaw(id);
    if (!raw) return;
    if (!playerById(id)) state.players.push(transferPlayerView(raw));
    state.transferAdded = state.transferAdded || {};
    state.transferAdded[id] = true;
    save();
    rerankAll();
    renderTransfers();
    renderTopAvailable();
    toast(`${raw.name} is in Top available`);
  }

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function escAttr(s) {
    return esc(s).replace(/'/g, "&#39;");
  }

  /* ---------- INIT ---------- */

  async function init() {
    const [board, intel, eq, xfers, official, usage] = await Promise.all([
      fetch("board-data.json").then((r) => r.json()),
      fetch("teams-intel.json").then((r) => r.json()),
      fetch("equation.json").then((r) => r.json()),
      fetch("transfer-board.json").then((r) => r.json()).catch(() => ({ players: [] })),
      fetch("league-adp.json").then((r) => r.json()).catch(() => []),
      fetch("usage-2526.json").then((r) => r.json()).catch(() => ({})),
    ]);
    state.usageById = usage || {};
    state.transfers = xfers.players || [];
    state.eq = eq;

    state.intel = intel;
    state.teams = intel.teams || [];
    const goneNames = new Set(
      (intel.left_pl_or_unavailable || [])
        .filter((x) => /OFF PL|OFF BOARD|left league/i.test(x.note || ""))
        .map((x) => x.name.toLowerCase())
        .concat((intel.excluded_from_pool || []).map((n) => n.toLowerCase()))
    );
    // extra confirmed leavers we always hide from recommendations
    ["casemiro", "bernardo silva", "ibrahima konaté", "ibrahima konate", "anthony gordon", "leandro trossard", "marc cucurella", "lucas digne", "rasmus højlund", "rasmus hojlund"].forEach((n) =>
      goneNames.add(n)
    );
    state.players = board.map((p) => ({
      ...p,
      note: "",
      gone: goneNames.has(p.name.toLowerCase()),
      intel_orig: p.intel ? JSON.parse(JSON.stringify(p.intel)) : {},
      usage_2526: (usage && usage[p.id]) || p.usage_2526 || null,
    }));
    applyOfficialFantrax(state.players, official);
    invalidateAdpRanks();

    document.documentElement.style.setProperty("--n-teams", String(NUM_TEAMS));
    // New 12-team mock storage. Copy slider/club edits from the prior 10-team board, not the draft itself.
    let saved = loadSaved();
    if (!saved) {
      saved = { draft: {}, overall: 1, history: [], intelOverrides: {}, clubOverrides: {} };
      for (const key of PRIOR_INTEL_KEYS) {
        try {
          const prior = JSON.parse(localStorage.getItem(key) || "null");
          if (!prior) continue;
          if (prior.intelOverrides && Object.keys(prior.intelOverrides).length) {
            saved.intelOverrides = prior.intelOverrides;
            saved.sliderScale = prior.sliderScale;
            saved.floorCeilScale = prior.floorCeilScale;
            saved.floorCeilOn = prior.floorCeilOn;
          }
          if (prior.clubOverrides && Object.keys(prior.clubOverrides).length) {
            saved.clubOverrides = prior.clubOverrides;
          }
          if (prior.notes) saved.notes = prior.notes;
          break;
        } catch {
          /* ignore */
        }
      }
    }
    if (saved) {
      state.draft = saved.draft || {};
      state.overall = saved.overall || 1;
      state.notes = saved.notes || {};
      state.rankOverrides = saved.rankOverrides || {};
      state.teamNotes = saved.teamNotes || {};
      state.history = saved.history || [];
      state.evalPick = saved.evalPick != null ? saved.evalPick : null;
      if (saved.availH) applyAvailHeight(saved.availH);
      if (saved.availSort) state.availSort = saved.availSort;
      if (saved.availSortAsc != null) state.availSortAsc = !!saved.availSortAsc;
      if (Array.isArray(saved.availPos)) state.availPos = saved.availPos;
      if (Array.isArray(saved.roomStyles) && saved.roomStyles.length === NUM_TEAMS) {
        state.roomStyles = saved.roomStyles;
      }
      if (saved.playerEdits) {
        for (const [id, ed] of Object.entries(saved.playerEdits)) {
          const pl = playerById(id);
          if (!pl) continue;
          if (ed.tier) pl.tier = ed.tier;
          pl._edited = true;
        }
      }
      if (saved.clubOverrides && typeof saved.clubOverrides === "object") {
        state.clubOverrides = saved.clubOverrides;
        for (const [team, n] of Object.entries(state.clubOverrides)) applyClubToTeam(team, n, { persist: false });
      }
      if (saved.waivers && typeof saved.waivers === "object") {
        state.waivers = saved.waivers;
        state.waiverSeeded = true;
      }
      if (saved.shortlists && typeof saved.shortlists === "object") {
        state.shortlists = saved.shortlists;
      }
      if (saved.transferAdded && typeof saved.transferAdded === "object") {
        state.transferAdded = saved.transferAdded;
        for (const id of Object.keys(state.transferAdded)) {
          if (state.transferAdded[id] && !playerById(id)) {
            const raw = findTransferRaw(id);
            if (raw) state.players.push(transferPlayerView(raw));
          }
        }
      }
      if (saved.intelOverrides && typeof saved.intelOverrides === "object") {
        let ovs = saved.intelOverrides;
        if (saved.minutesScale !== "abs_3420") {
          ovs = Object.fromEntries(
            Object.entries(ovs).map(([id, cats]) => {
              const c = { ...(cats || {}) };
              delete c.minutes_yoy;
              delete c.minutes_abs;
              return [id, c];
            })
          );
        }
        if (saved.sliderScale !== "signed") {
          ovs = Object.fromEntries(
            Object.entries(ovs).map(([id, cats]) => [id, migrateIntelToSigned(cats)])
          );
        }
        if (saved.floorCeilScale !== "discount") {
          ovs = Object.fromEntries(
            Object.entries(ovs).map(([id, cats]) => {
              const c = { ...cats };
              if (c.floor != null && Number(c.floor) > 0) c.floor = Number(c.floor) - 100;
              if (c.ceiling != null && Number(c.ceiling) > 0 && Number(c.ceiling) <= 100) {
                c.ceiling = Math.round(Number(c.ceiling) * 0.65);
              }
              return [id, c];
            })
          );
        }
        if (saved.floorCeilOn !== "base_2_5") {
          ovs = Object.fromEntries(
            Object.entries(ovs).map(([id, cats]) => {
              const c = { ...cats };
              if (c.ceiling != null && Number(c.ceiling) > 0) {
                c.ceiling = Math.max(0, Math.min(250, Math.round((Number(c.ceiling) * 250) / 150)));
              }
              return [id, c];
            })
          );
        }
        state.intelOverrides = ovs;
        if (!Object.keys(state.clubOverrides || {}).length) {
          const derived = {};
          for (const [id, cats] of Object.entries(ovs)) {
            const pl = playerById(id);
            if (!pl || !pl.team || cats.club_performance == null) continue;
            const orig = (pl.intel_orig && pl.intel_orig.club_performance) || 0;
            if (Number(cats.club_performance) !== Number(orig) && derived[pl.team] == null) {
              derived[pl.team] = Number(cats.club_performance);
            }
          }
          state.clubOverrides = derived;
        }
        applyIntelOverrides();
        save();
      }
    }
    seedWaiversFromIntel();
    rerankAll();
    invalidateAdpRanks();
    if (!state.roomStyles) state.roomStyles = rollRoomStyles();

    // tabs
    $$(".tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        $$(".tab").forEach((t) => t.classList.remove("active"));
        $$(".panel").forEach((p) => p.classList.remove("active"));
        tab.classList.add("active");
        $(`#panel-${tab.dataset.tab}`).classList.add("active");
      });
    });

    document.addEventListener(
      "click",
      (e) => {
        const btn = e.target.closest("[data-rewind]");
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        rewindTo(btn.getAttribute("data-rewind"));
      },
      true
    );
    $("#btnUndo").addEventListener("click", undo);
    $("#btnReset").addEventListener("click", resetDraft);
    $("#btnRoomPick").addEventListener("click", roomPick);
    $("#btnRoomRun").addEventListener("click", roomUntilYours);
    const onSearchInput = (e) => {
      syncSearchInputs(e.target);
      renderBoardTable();
    };
    const researchSearch = $("#researchSearch");
    if (researchSearch) {
      researchSearch.addEventListener("input", () => fillTeamRosters());
    }
    $("#search").addEventListener("input", onSearchInput);
    const availSearch = $("#availSearch");
    if (availSearch) {
      availSearch.addEventListener("input", onSearchInput);
      availSearch.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        const first = $("#availBody tr[data-id]");
        if (first) openPlayerModal(first.getAttribute("data-id"));
      });
    }
    $("#availFilter").addEventListener("change", () => renderBoardTable());
    document.addEventListener("click", (e) => {
      const btn = e.target.closest(".pos-toggles [data-pos], #availPosToggles [data-pos], #barPosToggles [data-pos]");
      if (btn) toggleAvailPos(btn.getAttribute("data-pos"));
    });
    const head = $("#availHead");
    if (head) {
      head.addEventListener("click", (e) => {
        if (e.target.closest(".info-i")) return;
        const th = e.target.closest("th[data-sort]");
        if (th) setAvailSort(th.getAttribute("data-sort"));
      });
    }
    document.addEventListener("click", (e) => {
      const btn = e.target.closest(".info-i");
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        showMetricInfo(btn.getAttribute("data-info"), btn);
        return;
      }
      const pop = $("#metricPop");
      if (pop && !pop.contains(e.target)) pop.hidden = true;
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (state.pickPopup) closePickPopup();
        else closePlayerModal();
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const t = e.target;
        const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
        if (!typing) {
          e.preventDefault();
          const box = $("#availSearch") || $("#search");
          if (box) {
            box.focus();
            box.select();
          }
        }
      }
    });
    const modal = $("#playerModal");
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (
          e.target === modal ||
          e.target.classList.contains("modal-scroll") ||
          e.target.hasAttribute("data-close-modal") ||
          e.target.classList.contains("modal-backdrop")
        ) {
          closePlayerModal();
        }
      });
    }
    const pickModal = $("#pickModal");
    if (pickModal) {
      pickModal.addEventListener("click", (e) => {
        if (e.target === pickModal || e.target.classList.contains("modal-scroll") || e.target.hasAttribute("data-close-pick") || e.target.classList.contains("modal-backdrop")) {
          closePickPopup();
        }
      });
    }

    applyAvailHeight(state.availH);
    const resizer = $("#availResizer");
    if (resizer) {
      let drag = false;
      const onMove = (e) => {
        if (!drag) return;
        const y = e.touches ? e.touches[0].clientY : e.clientY;
        applyAvailHeight(window.innerHeight - y);
      };
      const onUp = () => {
        if (!drag) return;
        drag = false;
        resizer.classList.remove("dragging");
        save();
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        window.removeEventListener("touchmove", onMove);
        window.removeEventListener("touchend", onUp);
      };
      const onDown = (e) => {
        e.preventDefault();
        drag = true;
        resizer.classList.add("dragging");
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        window.addEventListener("touchmove", onMove, { passive: false });
        window.addEventListener("touchend", onUp);
      };
      resizer.addEventListener("mousedown", onDown);
      resizer.addEventListener("touchstart", onDown, { passive: false });
    }
    window.addEventListener("resize", () => pinAvailStickyCols());

    $("#btnExport").addEventListener("click", () => {
      const blob = new Blob(
        [
          JSON.stringify(
            {
              exported_at: new Date().toISOString(),
              overall: state.overall,
              draft: state.draft,
              notes: state.notes,
              rankOverrides: state.rankOverrides,
              teamNotes: state.teamNotes,
              your_picks: YOUR_PICKS.map((pk) => ({
                pick: pk,
                player: state.draft[pk] ? playerById(state.draft[pk]) : null,
              })),
            },
            null,
            2
          ),
        ],
        { type: "application/json" }
      );
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `deet-draft-board-${Date.now()}.json`;
      a.click();
    });

    $("#importFile").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (data.draft) state.draft = data.draft;
        if (data.overall) state.overall = data.overall;
        if (data.notes) state.notes = data.notes;
        if (data.rankOverrides) state.rankOverrides = data.rankOverrides;
        if (data.teamNotes) state.teamNotes = data.teamNotes;
        save();
        renderAll();
        toast("Imported");
      } catch {
        toast("Import failed");
      }
    });

    renderAll();
  }

  init().catch((err) => {
    console.error(err);
    document.body.insertAdjacentHTML(
      "afterbegin",
      `<p style="color:#f66;padding:12px">Failed to load board data. Serve via localhost (not file://). ${esc(err.message)}</p>`
    );
  });
})();

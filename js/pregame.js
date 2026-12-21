"use strict";

(() => {
    document.documentElement.classList.toggle("pregame-touch-capable", navigator.maxTouchPoints > 0);

    const API_ROOT = "https://statsapi.mlb.com/api";
    const WORLD_SERIES_TITLES_BY_TEAM_ID = new Map([
        [108, 1], [109, 1], [110, 3], [111, 9], [112, 3],
        [113, 5], [114, 2], [115, 0], [116, 4], [117, 2],
        [118, 2], [119, 9], [120, 1], [121, 2], [133, 9],
        [134, 5], [135, 0], [136, 0], [137, 8], [138, 11],
        [139, 0], [140, 1], [141, 2], [142, 3], [143, 2],
        [144, 4], [145, 3], [146, 2], [147, 27], [158, 0]
    ]);
    const cache = new Map();
    const savantCache = new Map();
    const gameIndex = new Map();
    const gameHighlightTextByGame = new Map();
    const PRESSBOX_GAME_NOTES = new Map([
        [823661, {
            date: "2026-09-01",
            items: [
                {
                    text: "DETは直近16試合で13敗。1試合平均2.8得点、得失点差－35と打線の立て直しが急務。",
                    href: "assets/pressbox/det-2026-09-01-highlighted.pdf#page=1",
                    page: "1",
                    evidence: "The Tigers have now dropped 13 of their last 16 games dating to August 14. In their last 16 games, the Tigers scored 45 runs, an average of 2.8 runs per game, with a -35 run differential."
                },
                {
                    text: "DET先発T.メルトンは今季防御率1.86。通算最初の20先発で防御率2.07は、MLBでは40年以上ぶりの好成績。",
                    href: "assets/pressbox/det-2026-09-01-highlighted.pdf#page=1",
                    page: "1",
                    evidence: "Troy Melton has a 2.07 ERA (27 ER/117.2 IP) in his first 20 major league starts, the lowest ERA by any big league pitcher in their first 20 starts in more than 40 years."
                },
                {
                    text: "MINは今季DET戦6勝2敗、ターゲット・フィールドでは5戦全勝。L.ケアシャルも対DET通算OPS 1.028。",
                    href: "assets/pressbox/min-2026-09-01-highlighted.pdf#page=1",
                    page: "1・3",
                    evidence: "2026 Record vs. Detroit: 6-2; Current Home Streak vs. Detroit: 5 wins. Luke Keaschall: career .370 (17-for-46), 3 2B, 2 HR, 11 RBI, 7 BB, 3 SB, 11 R, 1.028 OPS vs. DET."
                },
                {
                    text: "MIN先発A.モリスは25歳の誕生日登板。ツインズの投手が誕生日に先発するのは2018年のJ.ベリオス以来。",
                    href: "assets/pressbox/min-2026-09-01-highlighted.pdf#page=1",
                    page: "1",
                    evidence: "Andrew Morris is celebrating his 25th birthday. He will be the first Twin to pitch on his birthday since Emilio Pagán on May 7, 2023, and the first to make a start since José Berríos on May 27, 2018."
                }
            ]
        }]
    ]);
    Object.entries(window.MLB_PRESSBOX_GAME_NOTES ?? {}).forEach(([gamePk, notes]) => {
        PRESSBOX_GAME_NOTES.set(Number(gamePk), notes);
    });
    let currentContext = null;
    let currentDate = "";
    let currentTransferSeason = 0;
    let currentTransferTab = "trades";
    let currentPlayerView = null;

    const dom = {};
    let headerActionsAnchor = null;

    const scrollPregameToTop = () => {
        const reset = () => {
            window.scrollTo(0, 0);
            document.documentElement.scrollTop = 0;
            document.body.scrollTop = 0;
            [document.querySelector(".app-main"), dom.viewer, dom.view]
                .filter(Boolean)
                .forEach((node) => {
                    node.scrollLeft = 0;
                    node.scrollTop = 0;
                });
        };
        reset();
        requestAnimationFrame(reset);
    };

    const placeHeaderActions = (inAppHeader = false) => {
        if (!dom.headerActions || !dom.appHeader || !headerActionsAnchor) return;
        if (inAppHeader) {
            dom.appHeader.append(dom.headerActions);
            dom.headerActions.classList.add("pregame-header-actions-global");
            document.body.classList.add("pregame-game-detail-active");
            return;
        }
        headerActionsAnchor.after(dom.headerActions);
        dom.headerActions.classList.remove("pregame-header-actions-global");
        document.body.classList.remove("pregame-game-detail-active");
    };

    const savePregameSession = (view, details = {}) => {
        window.MLBAppSession?.save?.({
            view,
            date: currentDate || currentMlbDate(),
            ...details
        });
    };

    const el = (tag, className = "", text = "") => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== "") node.textContent = text;
        return node;
    };

    const pressboxGameNotes = (gamePk, date) => {
        const notes = PRESSBOX_GAME_NOTES.get(Number(gamePk));
        return notes?.date === date ? notes : null;
    };
    window.MLBPressboxGameNotes = Object.freeze({
        get(gamePk, date) {
            const notes = pressboxGameNotes(gamePk, date);
            return notes ? structuredClone(notes) : null;
        }
    });

    const fetchJson = async (url, cacheKey = url) => {
        if (cache.has(cacheKey)) return cache.get(cacheKey);
        const request = fetch(url).then(async (response) => {
            if (!response.ok) throw new Error(`MLB公式データを取得できませんでした（${response.status}）`);
            return response.json();
        });
        cache.set(cacheKey, request);
        return request;
    };

    const parseCsvLine = (line) => {
        const values = [];
        let value = "";
        let quoted = false;
        for (let index = 0; index < line.length; index += 1) {
            const character = line[index];
            if (character === '"') {
                if (quoted && line[index + 1] === '"') {
                    value += '"';
                    index += 1;
                } else {
                    quoted = !quoted;
                }
            } else if (character === "," && !quoted) {
                values.push(value);
                value = "";
            } else {
                value += character;
            }
        }
        values.push(value);
        return values;
    };

    const savantPlayerUrl = (person, view = "hitting") => {
        const id = Number(person?.id);
        if (!id) return "";
        const slug = String(person?.fullName ?? person?.name ?? "player")
            .normalize("NFKD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/['’]/g, "")
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "player";
        const statsView = view === "zones" ? "statcast-r-zones-mlb" : "statcast-r-hitting-mlb";
        return `https://baseballsavant.mlb.com/savant-player/${slug}-${id}?stats=${statsView}`;
    };

    const getSavantHittingMetrics = async (playerId, season, beforeDate = "") => {
        if (beforeDate && Number(String(beforeDate).slice(0, 4)) === Number(season)) {
            const rows = await getSavantBattedBallRows(playerId, season, beforeDate);
            const battedBalls = rows.filter((row) =>
                String(row.launch_speed ?? "").trim() !== "" &&
                String(row.launch_speed_angle ?? "").trim() !== "" &&
                Number.isFinite(Number(row.launch_speed))
            );
            if (!battedBalls.length) return null;
            const barrels = battedBalls.filter((row) => Number(row.launch_speed_angle) === 6).length;
            const hardHit = battedBalls.filter((row) => Number(row.launch_speed) >= 95).length;
            const averageExitVelocity = battedBalls.reduce(
                (sum, row) => sum + Number(row.launch_speed), 0
            ) / battedBalls.length;
            const distances = battedBalls
                .filter((row) => String(row.hit_distance_sc ?? "").trim() !== "")
                .map((row) => Number(row.hit_distance_sc))
                .filter(Number.isFinite);
            const compact = (value) => value.toFixed(1).replace(/\.0$/, "");
            return {
                brl_percent: compact((barrels * 100) / battedBalls.length),
                avg_hit_speed: compact(averageExitVelocity),
                ev95percent: compact((hardHit * 100) / battedBalls.length),
                max_distance: distances.length ? String(Math.round(Math.max(...distances))) : ""
            };
        }
        const key = `savant:statcast:${season}`;
        if (!savantCache.has(key)) {
            const params = new URLSearchParams({
                type: "batter",
                year: String(season),
                position: "",
                team: "",
                min: "1",
                sort: "barrel_batted_rate",
                sortDir: "desc",
                csv: "true"
            });
            const request = fetch(`https://baseballsavant.mlb.com/leaderboard/statcast?${params}`)
                .then(async (response) => {
                    if (!response.ok) throw new Error(`Baseball Savantを取得できませんでした（${response.status}）`);
                    const lines = (await response.text()).replace(/^\uFEFF/, "")
                        .split(/\r?\n/)
                        .filter(Boolean);
                    if (!lines.length) return new Map();
                    const headers = parseCsvLine(lines[0]);
                    return new Map(lines.slice(1).map((line) => {
                        const values = parseCsvLine(line);
                        const row = Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
                        return [Number(row.player_id), row];
                    }).filter(([id]) => Number.isFinite(id)));
                });
            savantCache.set(key, request);
        }
        const players = await savantCache.get(key);
        return players.get(Number(playerId)) ?? null;
    };

    const SAVANT_HIT_EVENTS = new Set(["single", "double", "triple", "home_run"]);
    const SAVANT_AT_BAT_EVENTS = new Set([
        "single",
        "double",
        "triple",
        "home_run",
        "field_out",
        "force_out",
        "grounded_into_double_play",
        "fielders_choice",
        "fielders_choice_out",
        "strikeout",
        "strikeout_double_play",
        "double_play",
        "triple_play",
        "field_error",
        "other_out"
    ]);

    const getSavantBattedBallRows = async (playerId, season, beforeDate) => {
        const endDate = previousDate(beforeDate);
        const key = `savant:player-rows:${playerId}:${season}:${endDate}`;
        if (!savantCache.has(key)) {
            const params = new URLSearchParams({
                all: "true",
                type: "batter",
                player_type: "batter",
                hfSea: `${season}|`,
                hfGT: "R|",
                game_date_gt: `${season}-01-01`,
                game_date_lt: endDate
            });
            params.append("batters_lookup[]", String(playerId));
            const request = fetch(`https://baseballsavant.mlb.com/statcast_search/csv?${params}`)
                .then(async (response) => {
                    if (!response.ok) throw new Error(`Baseball Savantを取得できませんでした（${response.status}）`);
                    const lines = (await response.text()).replace(/^\uFEFF/, "")
                        .split(/\r?\n/)
                        .filter(Boolean);
                    if (!lines.length) return [];
                    const headers = parseCsvLine(lines[0]);
                    return lines.slice(1).map((line) => {
                        const values = parseCsvLine(line);
                        return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
                    });
                });
            savantCache.set(key, request);
        }
        return savantCache.get(key);
    };

    const getSavantZoneBattingAverage = async (playerId, season, beforeDate) => {
        const endDate = previousDate(beforeDate);
        const key = `savant:zones:${playerId}:${season}:${endDate}`;
        if (!savantCache.has(key)) {
            const request = getSavantBattedBallRows(playerId, season, beforeDate)
                .then((rows) => {
                    const totals = new Map();
                    rows.forEach((row) => {
                        const event = row.events;
                        const zone = Number(row.zone);
                        if (!SAVANT_AT_BAT_EVENTS.has(event) || !Number.isInteger(zone) || zone === 10 || zone < 1 || zone > 14) return;
                        const current = totals.get(zone) ?? { atBats: 0, hits: 0 };
                        current.atBats += 1;
                        if (SAVANT_HIT_EVENTS.has(event)) current.hits += 1;
                        totals.set(zone, current);
                    });
                    return new Map([...totals.entries()].map(([zone, total]) => [
                        zone,
                        total.atBats ? total.hits / total.atBats : null
                    ]));
                });
            savantCache.set(key, request);
        }
        return savantCache.get(key);
    };

    const SAVANT_PITCH_SWING_DESCRIPTIONS = new Set([
        "swinging_strike",
        "swinging_strike_blocked",
        "missed_bunt",
        "foul_tip",
        "foul",
        "foul_bunt",
        "hit_into_play"
    ]);
    const SAVANT_PITCH_WHIFF_DESCRIPTIONS = new Set([
        "swinging_strike",
        "swinging_strike_blocked",
        "missed_bunt",
        "foul_tip"
    ]);
    const SAVANT_PITCH_TYPE_LABELS = new Map([
        ["FF", "4シーム"],
        ["SI", "シンカー"],
        ["FC", "カッター"],
        ["SL", "スライダー"],
        ["ST", "スイーパー"],
        ["CU", "カーブ"],
        ["CS", "スローカーブ"],
        ["KC", "ナックルカーブ"],
        ["CH", "チェンジアップ"],
        ["FS", "スプリット"],
        ["FO", "フォーク"],
        ["SC", "スクリュー"],
        ["KN", "ナックル"],
        ["EP", "イーファス"],
        ["SV", "スラーブ"]
    ]);

    const savantPitcherUrl = (person, view = "pitching") => {
        const id = Number(person?.id);
        if (!id) return "";
        const slug = String(person?.fullName ?? person?.name ?? "player")
            .normalize("NFKD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/['’]/g, "")
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "player";
        const statsView = view === "zones" ? "statcast-r-zones-mlb" : "statcast-r-pitching-mlb";
        return `https://baseballsavant.mlb.com/savant-player/${slug}-${id}?stats=${statsView}`;
    };

    const getSavantPitchRows = async (playerId, season, beforeDate) => {
        const endDate = previousDate(beforeDate);
        const key = `savant:pitcher:player-rows:${playerId}:${season}:${endDate}`;
        if (!savantCache.has(key)) {
            const params = new URLSearchParams({
                all: "true",
                type: "pitcher",
                player_type: "pitcher",
                hfSea: `${season}|`,
                hfGT: "R|",
                game_date_gt: `${season}-01-01`,
                game_date_lt: endDate
            });
            params.append("pitchers_lookup[]", String(playerId));
            const request = fetch(`https://baseballsavant.mlb.com/statcast_search/csv?${params}`)
                .then(async (response) => {
                    if (!response.ok) throw new Error(`Baseball Savantを取得できませんでした（${response.status}）`);
                    const lines = (await response.text()).replace(/^\uFEFF/, "")
                        .split(/\r?\n/)
                        .filter(Boolean);
                    if (!lines.length) return [];
                    const headers = parseCsvLine(lines[0]);
                    return lines.slice(1).map((line) => {
                        const values = parseCsvLine(line);
                        return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
                    });
                });
            savantCache.set(key, request);
        }
        return savantCache.get(key);
    };

    const aggregatePitcherStatcast = (rows, pitchType, batterSide) => {
        const totals = {
            velocitySum: 0,
            velocityCount: 0,
            swings: 0,
            whiffs: 0,
            chasePitches: 0,
            chases: 0,
            battedBalls: 0,
            hardHits: 0,
            zones: new Map()
        };
        rows.forEach((row) => {
            if (pitchType && row.pitch_type !== pitchType) return;
            if (batterSide && row.stand !== batterSide) return;

            const description = String(row.description ?? "");
            const velocity = Number(row.release_speed);
            if (pitchType && String(row.release_speed ?? "").trim() !== "" && Number.isFinite(velocity)) {
                totals.velocitySum += velocity;
                totals.velocityCount += 1;
            }
            if (SAVANT_PITCH_SWING_DESCRIPTIONS.has(description)) totals.swings += 1;
            if (SAVANT_PITCH_WHIFF_DESCRIPTIONS.has(description)) totals.whiffs += 1;

            const zone = Number(row.zone);
            if (Number.isInteger(zone) && zone >= 11 && zone <= 14) {
                totals.chasePitches += 1;
                if (SAVANT_PITCH_SWING_DESCRIPTIONS.has(description)) totals.chases += 1;
            }

            const launchSpeed = Number(row.launch_speed);
            if (description === "hit_into_play" && String(row.launch_speed ?? "").trim() !== "" && Number.isFinite(launchSpeed)) {
                totals.battedBalls += 1;
                if (launchSpeed >= 95) totals.hardHits += 1;
            }

            const event = String(row.events ?? "");
            if (!SAVANT_AT_BAT_EVENTS.has(event) || !Number.isInteger(zone) || zone === 10 || zone < 1 || zone > 14) return;
            const zoneTotal = totals.zones.get(zone) ?? { atBats: 0, hits: 0 };
            zoneTotal.atBats += 1;
            if (SAVANT_HIT_EVENTS.has(event)) zoneTotal.hits += 1;
            totals.zones.set(zone, zoneTotal);
        });
        const percentage = (part, whole) => whole ? (part * 100) / whole : null;
        return {
            averageVelocity: pitchType && totals.velocityCount
                ? totals.velocitySum / totals.velocityCount
                : null,
            whiffPercent: percentage(totals.whiffs, totals.swings),
            chasePercent: percentage(totals.chases, totals.chasePitches),
            hardHitPercent: percentage(totals.hardHits, totals.battedBalls),
            zones: new Map([...totals.zones.entries()].map(([zone, total]) => [
                zone,
                total.atBats ? total.hits / total.atBats : null
            ]))
        };
    };

    const pitcherPitchTypeLabel = (pitchType, rows = []) => {
        if (SAVANT_PITCH_TYPE_LABELS.has(pitchType)) return SAVANT_PITCH_TYPE_LABELS.get(pitchType);
        return rows.find((row) => row.pitch_type === pitchType)?.pitch_name || pitchType;
    };

    const normalizeKey = (value) => String(value ?? "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]/gi, "")
        .toLowerCase();

    const playerName = (person) => {
        const fullName = String(person?.fullName ?? person?.name ?? "-");
        const key = normalizeKey(fullName);
        try {
            if (typeof NHK_PLAYER_NAMES !== "undefined" && NHK_PLAYER_NAMES[key]) {
                return NHK_PLAYER_NAMES[key];
            }
        } catch (_error) {
            // The official name remains available when the optional reading table is unavailable.
        }
        return fullName;
    };

    const playerHeadshotUrl = (person) => {
        const playerId = Number(person?.id);
        if (!Number.isInteger(playerId) || playerId <= 0) return "";
        return `https://img.mlbstatic.com/mlb-photos/image/upload/w_220,q_auto:best,f_auto/v1/people/${playerId}/headshot/silo/current`;
    };

    const teamCode = (team) => String(
        team?.abbreviation ?? team?.teamCode ?? team?.fileCode ??
        window.MLB_SCOREBOOK_TEAM_CODES_BY_ID?.[Number(team?.id)] ?? team?.name ?? "-"
    ).toUpperCase();

    // Source: MLBポストシーズン資料(2026完成版).xlsx
    // 「ポストシーズン進出したら」列（ア・リーグ／ナ・リーグ）。
    const POSTSEASON_APPEARANCE_NOTES = {
        2026: {
            BOS: "2年連続27回目", NYY: "3年連続61回目", TOR: "2年連続12回目",
            BAL: "2年ぶり16回目", TB: "3年ぶり10回目", CLE: "3年連続19回目",
            KC: "2年ぶり11回目", DET: "3年連続19回目", CWS: "5年ぶり12回目",
            MIN: "3年ぶり19回目", HOU: "2年ぶり19回目", LAA: "12年ぶり11回目",
            TEX: "3年ぶり10回目", SEA: "2年連続7回目", ATH: "6年ぶり30回目",
            ATL: "2年ぶり31回目", PHI: "5年連続19回目", NYM: "2年ぶり12回目",
            WSH: "7年ぶり7回目", MIA: "3年ぶり5回目", CHC: "2年連続23回目",
            MIL: "4年連続12回目", CIN: "3年連続19回目", PIT: "11年ぶり18回目",
            STL: "4年ぶり33回目", AZ: "3年ぶり8回目", LAD: "14年連続40回目",
            COL: "8年ぶり6回目", SD: "2年連続7回目", SF: "5年ぶり28回目"
        }
    };
    window.MLB_POSTSEASON_APPEARANCE_NOTES = POSTSEASON_APPEARANCE_NOTES;

    // Source: MLBポストシーズン資料(2026完成版).xlsx
    // F=ポストシーズン進出、D=勝ち上がり、L=WS進出、W=WS優勝時の
    // 「年ぶり／連続・回目」。ワイルドカード突破時はDを使用する。
    const POSTSEASON_ADVANCEMENT_NOTES = {
        2026: {
            BOS: { F: "2年連続27回目", D: "5年ぶり13回目", L: "8年ぶり14回目", W: "8年ぶり10回目" },
            NYY: { F: "3年連続61回目", D: "2年ぶり20回目", L: "2年ぶり42回目", W: "17年ぶり28回目" },
            TOR: { F: "2年連続12回目", D: "2年連続9回目", L: "2年連続4回目", W: "33年ぶり3回目" },
            BAL: { F: "2年ぶり16回目", D: "12年ぶり11回目", L: "43年ぶり7回目", W: "43年ぶり4回目" },
            TB: { F: "3年ぶり10回目", D: "6年ぶり3回目", L: "6年ぶり3回目", W: "初" },
            CLE: { F: "3年連続19回目", D: "2年ぶり7回目", L: "10年ぶり7回目", W: "78年ぶり3回目" },
            KC: { F: "2年ぶり11回目", D: "2年連続5回目", L: "11年ぶり5回目", W: "11年ぶり3回目" },
            DET: { F: "3年連続19回目", D: "13年ぶり8回目", L: "14年ぶり12回目", W: "42年ぶり5回目" },
            CWS: { F: "5年ぶり12回目", D: "21年ぶり4回目", L: "21年ぶり6回目", W: "21年ぶり4回目" },
            MIN: { F: "3年ぶり19回目", D: "24年ぶり6回目", L: "35年ぶり7回目", W: "35年ぶり4回目" },
            HOU: { F: "2年ぶり19回目", D: "3年ぶり12回目", L: "4年ぶり6回目", W: "4年ぶり3回目" },
            LAA: { F: "12年ぶり11回目", D: "17年ぶり7回目", L: "24年ぶり2回目", W: "24年ぶり2回目" },
            TEX: { F: "3年ぶり10回目", D: "3年ぶり4回目", L: "3年ぶり4回目", W: "3年ぶり2回目" },
            SEA: { F: "2年連続7回目", D: "2年連続5回目", L: "初", W: "初" },
            ATH: { F: "6年ぶり30回目", D: "20年ぶり12回目", L: "36年ぶり15回目", W: "37年ぶり10回目" },
            ATL: { F: "2年ぶり31回目", D: "5年ぶり14回目", L: "5年ぶり11回目", W: "5年ぶり5回目" },
            PHI: { F: "5年連続19回目", D: "3年ぶり12回目", L: "4年ぶり9回目", W: "18年ぶり3回目" },
            NYM: { F: "2年ぶり12回目", D: "2年ぶり10回目", L: "11年ぶり6回目", W: "40年ぶり3回目" },
            WSH: { F: "7年ぶり7回目", D: "7年ぶり3回目", L: "7年ぶり2回目", W: "7年ぶり2回目" },
            MIA: { F: "3年ぶり5回目", D: "23年ぶり3回目", L: "23年ぶり3回目", W: "23年ぶり3回目" },
            CHC: { F: "2年連続23回目", D: "9年ぶり7回目", L: "10年ぶり12回目", W: "10年ぶり4回目" },
            MIL: { F: "4年連続12回目", D: "2年連続5回目", L: "44年ぶり2回目", W: "初" },
            CIN: { F: "3年連続19回目", D: "31年ぶり9回目", L: "36年ぶり10回目", W: "36年ぶり6回目" },
            PIT: { F: "11年ぶり18回目", D: "34年ぶり10回目", L: "47年ぶり8回目", W: "47年ぶり6回目" },
            STL: { F: "4年ぶり33回目", D: "7年ぶり15回目", L: "13年ぶり20回目", W: "15年ぶり12回目" },
            AZ: { F: "3年ぶり8回目", D: "3年ぶり4回目", L: "3年ぶり3回目", W: "25年ぶり2回目" },
            LAD: { F: "14年連続40回目", D: "3年連続18回目", L: "3年連続24回目", W: "3年連続10回目" },
            COL: { F: "8年ぶり6回目", D: "19年ぶり2回目", L: "19年ぶり2回目", W: "初" },
            SD: { F: "2年連続7回目", D: "4年ぶり4回目", L: "28年ぶり3回目", W: "初" },
            SF: { F: "5年ぶり28回目", D: "12年ぶり8回目", L: "12年ぶり21回目", W: "12年ぶり9回目" }
        }
    };
    window.MLB_POSTSEASON_ADVANCEMENT_NOTES = POSTSEASON_ADVANCEMENT_NOTES;

    const teamLogoUrl = (team) => {
        if (team?.logoUrl) return String(team.logoUrl);
        const teamId = Number(team?.id);
        if (teamId === 142) return "assets/team-logos/min-t-white.svg";
        return Number.isInteger(teamId) && teamId > 0
            ? `https://www.mlbstatic.com/team-logos/${teamId}.svg`
            : "";
    };

    const gameCardTeamLabel = (team, side) => {
        const label = el("span", `pregame-matchup-team pregame-matchup-team-${side}`);
        const abbreviation = el("span", "pregame-matchup-abbreviation", teamCode(team));
        const logoUrl = teamLogoUrl(team);
        let logo = null;
        if (logoUrl) {
            logo = el("img", "pregame-matchup-logo");
            logo.src = logoUrl;
            logo.alt = "";
            logo.loading = "lazy";
            logo.decoding = "async";
            const teamId = Number(team?.id);
            if (TEAM_LOGO_STRONG_CONTRAST_IDS.has(teamId)) {
                logo.classList.add("pregame-matchup-logo-contrast-strong");
            } else if (TEAM_LOGO_SOLID_EDGE_IDS.has(teamId)) {
                logo.classList.add("pregame-matchup-logo-edge-solid");
            } else if (TEAM_LOGO_CONTRAST_IDS.has(teamId)) {
                logo.classList.add("pregame-matchup-logo-contrast");
            }
            logo.addEventListener("error", () => logo.remove(), { once: true });
        }
        label.setAttribute("aria-label", teamJapaneseName(team));
        if (side === "home") {
            label.append(abbreviation);
            if (logo) label.append(logo);
        } else {
            if (logo) label.append(logo);
            label.append(abbreviation);
        }
        return label;
    };

    const teamJapaneseName = (team) => {
        const idName = window.MLB_SCOREBOOK_TEAM_NAMES_BY_ID?.[Number(team?.id)];
        if (idName) return idName;
        const candidates = [team?.name, team?.teamName, team?.clubName];
        for (const candidate of candidates) {
            const converted = window.MLB_SCOREBOOK_NHK_TEAM_NAMES?.[normalizeKey(candidate)];
            if (converted) return converted;
        }
        return candidates.find(Boolean) ?? teamCode(team);
    };

    const teamJapaneseShortName = (team) => ({
        108: "エンゼルス", 109: "ダイヤモンドバックス", 110: "オリオールズ",
        111: "レッドソックス", 112: "カブス", 113: "レッズ", 114: "ガーディアンズ",
        115: "ロッキーズ", 116: "タイガース", 117: "アストロズ", 118: "ロイヤルズ",
        119: "ドジャース", 120: "ナショナルズ", 121: "メッツ", 133: "アスレチックス",
        134: "パイレーツ", 135: "パドレス", 136: "マリナーズ", 137: "ジャイアンツ",
        138: "カーディナルス", 139: "レイズ", 140: "レンジャーズ", 141: "ブルージェイズ",
        142: "ツインズ", 143: "フィリーズ", 144: "ブレーブス", 145: "ホワイトソックス",
        146: "マーリンズ", 147: "ヤンキース", 158: "ブルワーズ"
    })[Number(team?.id)] ?? teamJapaneseName(team);

    const TEAM_CITY_SORT_NAMES_BY_ID = Object.freeze({
        108: "Los Angeles Angels", 109: "Arizona", 110: "Baltimore", 111: "Boston",
        112: "Chicago Cubs", 113: "Cincinnati", 114: "Cleveland", 115: "Colorado",
        116: "Detroit", 117: "Houston", 118: "Kansas City", 119: "Los Angeles Dodgers",
        120: "Washington", 121: "New York Mets", 133: "Athletics", 134: "Pittsburgh",
        135: "San Diego", 136: "Seattle", 137: "San Francisco", 138: "St. Louis",
        139: "Tampa Bay", 140: "Texas", 141: "Toronto", 142: "Minnesota",
        143: "Philadelphia", 144: "Atlanta", 145: "Chicago White Sox", 146: "Miami",
        147: "New York Yankees", 158: "Milwaukee"
    });

    const TEAM_CARD_COLORS = {
        108: "#ba0021", 109: "#a71930", 110: "#df4601", 111: "#bd3039",
        112: "#0e3386", 113: "#c6011f", 114: "#00385d", 115: "#33006f",
        116: "#0c2340", 117: "#002d62", 118: "#004687", 119: "#005a9c",
        120: "#ab0003", 121: "#002d72", 133: "#003831", 134: "#fdb827",
        135: "#2f241d", 136: "#005c5c", 137: "#fd5a1e", 138: "#c41e3a",
        139: "#092c5c", 140: "#003278", 141: "#134a8e", 142: "#002b5c",
        143: "#e81828", 144: "#ce1141", 145: "#27251f", 146: "#00a3e0",
        147: "#0c2340", 158: "#12284b"
    };
    const TEAM_LOGO_STRONG_CONTRAST_IDS = new Set([116, 118, 119, 133, 135, 147]);
    const TEAM_LOGO_SOLID_EDGE_IDS = new Set([
        113, 114, 120, 121, 137, 138, 140, 144
    ]);
    const TEAM_LOGO_CONTRAST_IDS = new Set([115]);
    const MLB_TEAM_IDS = new Set(Object.keys(TEAM_CARD_COLORS).map(Number));

    const TEAM_SOCIAL_ACCOUNTS = {
        108: ["angels", "angels"], 109: ["dbacks", "dbacks"],
        110: ["orioles", "orioles"], 111: ["redsox", "redsox"],
        112: ["cubs", "cubs"], 113: ["reds", "reds"],
        114: ["cleguardians", "CLEGuardians"], 115: ["rockies", "rockies"],
        116: ["tigers", "tigers"], 117: ["astros", "astrosbaseball"],
        118: ["royals", "kcroyals"], 119: ["dodgers", "dodgers"],
        120: ["nationals", "nationals"], 121: ["mets", "mets"],
        133: ["athletics", "athletics"], 134: ["Pirates", "pittsburghpirates"],
        135: ["padres", "padres"], 136: ["mariners", "mariners"],
        137: ["sfgiants", "SFGiants"], 138: ["cardinals", "cardinals"],
        139: ["raysbaseball", "raysbaseball"], 140: ["rangers", "rangers"],
        141: ["bluejays", "bluejays"], 142: ["twins", "twins"],
        143: ["phillies", "phillies"], 144: ["braves", "braves"],
        145: ["whitesox", "whitesox"], 146: ["marlins", "marlins"],
        147: ["yankees", "yankees"], 158: ["brewers", "brewers"]
    };

    const MLB_TEAM_LEAGUE_BY_ID = new Map([
        [108, "AL"], [110, "AL"], [111, "AL"], [114, "AL"], [116, "AL"],
        [117, "AL"], [118, "AL"], [133, "AL"], [136, "AL"], [139, "AL"],
        [140, "AL"], [141, "AL"], [142, "AL"], [145, "AL"], [147, "AL"],
        [109, "NL"], [112, "NL"], [113, "NL"], [115, "NL"], [119, "NL"],
        [120, "NL"], [121, "NL"], [134, "NL"], [135, "NL"], [137, "NL"],
        [138, "NL"], [143, "NL"], [144, "NL"], [146, "NL"], [158, "NL"]
    ]);

    const teamLeagueCode = (team) => {
        const leagueId = Number(team?.league?.id);
        if (leagueId === 103) return "AL";
        if (leagueId === 104) return "NL";
        return MLB_TEAM_LEAGUE_BY_ID.get(Number(team?.id)) ?? "";
    };

    const gameLeagueCategory = (game) => {
        const awayLeague = teamLeagueCode(game?.teams?.away?.team);
        const homeLeague = teamLeagueCode(game?.teams?.home?.team);
        if (awayLeague && awayLeague === homeLeague) return awayLeague;
        if (awayLeague && homeLeague) return "INTERLEAGUE";
        return "";
    };

    const postseasonLeagueCode = (game) => {
        const category = gameLeagueCategory(game);
        if (["AL", "NL"].includes(category)) return category;
        const description = String(game?.seriesDescription ?? "").toLowerCase();
        if (/american league|\bal\b/.test(description)) return "AL";
        if (/national league|\bnl\b/.test(description)) return "NL";
        return "";
    };

    const gameScheduleCategory = (game) => {
        const gameType = String(game?.gameType ?? "").toUpperCase();
        const league = postseasonLeagueCode(game);
        if (gameType === "F") {
            return league ? `${league}ワイルドカードシリーズ` : "ワイルドカードシリーズ";
        }
        if (gameType === "D") {
            return league ? `${league}ディビジョンシリーズ` : "ディビジョンシリーズ";
        }
        if (gameType === "L") {
            return league ? `${league}リーグ優勝決定戦` : "リーグ優勝決定戦";
        }
        if (gameType === "W") return "ワールドシリーズ";
        if (["P", "C"].includes(gameType)) return "ポストシーズン";
        return gameLeagueCategory(game);
    };

    const GAME_CATEGORY_ORDER = Object.freeze([
        "AL", "NL", "INTERLEAGUE",
        "ALワイルドカードシリーズ", "NLワイルドカードシリーズ", "ワイルドカードシリーズ",
        "ALディビジョンシリーズ", "NLディビジョンシリーズ", "ディビジョンシリーズ",
        "ALリーグ優勝決定戦", "NLリーグ優勝決定戦", "リーグ優勝決定戦",
        "ワールドシリーズ", "ポストシーズン"
    ]);

    const setGameCardTeamColors = (card, awayTeam, homeTeam) => {
        card.style.setProperty(
            "--pregame-away-color",
            TEAM_CARD_COLORS[Number(awayTeam?.id)] ?? "#66727a"
        );
        card.style.setProperty(
            "--pregame-home-color",
            TEAM_CARD_COLORS[Number(homeTeam?.id)] ?? "#879198"
        );
    };

    const formatDate = (date) => {
        const [year, month, day] = String(date ?? "").slice(0, 10).split("-");
        return year && month && day ? `${year}/${Number(month)}/${Number(day)}` : String(date ?? "-");
    };

    const parseMlbDate = (date) => {
        const normalized = String(date ?? "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return null;
        const value = new Date(`${normalized}T00:00:00Z`);
        return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === normalized
            ? value
            : null;
    };

    const previousDate = (date) => {
        const value = parseMlbDate(date);
        if (!value) return "";
        value.setUTCDate(value.getUTCDate() - 1);
        return value.toISOString().slice(0, 10);
    };

    const shiftDate = (date, days) => {
        const value = parseMlbDate(date);
        if (!value) return "";
        value.setUTCDate(value.getUTCDate() + days);
        return value.toISOString().slice(0, 10);
    };

    const currentEasternDate = (now = new Date()) => {
        const parts = new Intl.DateTimeFormat("en-US", {
            timeZone: "America/New_York",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).formatToParts(now);
        const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
        return `${values.year}-${values.month}-${values.day}`;
    };

    const currentMlbDate = () => currentEasternDate();

    const getStatus = (game) => String(
        game?.status?.detailedState ?? game?.status?.abstractGameState ?? "Scheduled"
    );

    const statusLabel = (game) => {
        const status = getStatus(game).toLowerCase();
        if (/final|completed/.test(status)) return "終了";
        if (/live|progress/.test(status)) return "試合中";
        if (/delay/.test(status)) return "中断";
        if (/postpon/.test(status)) return "延期";
        if (/cancel/.test(status)) return "中止";
        if (/warmup|pre-game/.test(status)) return "試合前";
        if (/scheduled|preview/.test(status)) return "開始前";
        return "予定";
    };

    const japanesePlayerGameStatusLabel = (game) => {
        const label = statusLabel(game);
        if (label === "終了") return "試合終了";
        if (["開始前", "予定"].includes(label)) return "試合前";
        return label;
    };

    const statusReasonLabel = (reason) => {
        const value = String(reason ?? "").trim();
        const normalized = value.toLowerCase();
        if (!value) return "";
        if (/rain/.test(normalized)) return "雨天";
        if (/inclement weather|weather/.test(normalized)) return "悪天候";
        if (/wet grounds|ground conditions|unplayable field/.test(normalized)) {
            return "グラウンドコンディション不良";
        }
        if (/air quality/.test(normalized)) return "大気状態不良";
        if (/power/.test(normalized)) return "停電";
        return "";
    };

    const explicitRescheduleDate = (game) => {
        const candidates = [
            game?.rescheduleDate,
            game?.resumeDate,
            game?.rescheduledGameDate,
            game?.status?.rescheduleDate,
            game?.status?.resumeDate
        ];
        const value = candidates.find((candidate) => /^\d{4}-\d{2}-\d{2}/.test(String(candidate ?? "")));
        if (!value) return "";
        const [, month, day] = String(value).slice(0, 10).split("-");
        return month && day ? `${Number(month)}月${Number(day)}日` : "";
    };

    const gameCardStatusLabel = (game) => {
        const detailed = String(game?.status?.detailedState ?? "");
        const abstract = String(game?.status?.abstractGameState ?? "");
        const coded = String(game?.status?.codedGameState ?? "");
        const reason = String(game?.status?.reason ?? game?.reason ?? "");
        const combined = `${detailed} ${abstract} ${reason}`.toLowerCase();
        const translatedReason = statusReasonLabel(reason || detailed);
        const rescheduleDate = explicitRescheduleDate(game);

        if (/postpon|resched/.test(combined)) {
            const prefix = translatedReason === "雨天"
                ? "雨天順延"
                : translatedReason
                    ? `${translatedReason}による順延`
                    : "順延";
            return rescheduleDate ? `${prefix}（${rescheduleDate}）` : prefix;
        }
        if (/cancel/.test(combined) || coded === "C") {
            const prefix = translatedReason ? `${translatedReason}による中止` : "中止";
            return rescheduleDate ? `${prefix}（${rescheduleDate}）` : `${prefix} 代替試合はなし`;
        }
        if (/suspend|delay|paused/.test(combined)) {
            if (translatedReason === "雨天") return "雨天中断";
            if (translatedReason) return `${translatedReason}による中断`;
            return "一時中断";
        }
        if (/final|completed|game over/.test(combined) || coded === "F") return "終了";
        if (/warmup|pre-game|scheduled|preview/.test(combined) || ["P", "S"].includes(coded)) {
            return "試合前";
        }
        if (/live|in progress|manager challenge|review/.test(combined)) {
            const inning = Number(game?.linescore?.currentInning);
            if (!inning) {
                const scheduledStart = Date.parse(String(game?.gameDate ?? ""));
                return Number.isFinite(scheduledStart) && scheduledStart > Date.now()
                    ? "試合前"
                    : "試合中";
            }
            const inningState = String(game?.linescore?.inningState ?? "").toLowerCase();
            const half = game?.linescore?.isTopInning || /^top/.test(inningState)
                ? "表"
                : game?.linescore?.isBottomInning || /^bottom/.test(inningState)
                    ? "裏"
                    : "";
            return `${inning}回${half}`;
        }
        return "状態確認中";
    };

    const positionLabel = (position) => ({
        P: "投手", C: "捕手", "1B": "一塁手", "2B": "二塁手", "3B": "三塁手",
        SS: "遊撃手", LF: "左翼手", CF: "中堅手", RF: "右翼手", DH: "指名打者",
        PH: "代打", PR: "代走", TWP: "二刀流"
    })[String(position ?? "").toUpperCase()] ?? String(position ?? "-");

    const venueLabel = (venue) => {
        const name = String(venue?.name ?? "");
        const key = normalizeKey(name);
        return window.MLB_SCOREBOOK_JAPANESE_VENUE_NAMES?.[key] ?? name;
    };

    const isFinal = (game) => {
        const detailed = String(game?.status?.detailedState ?? "");
        const abstract = String(game?.status?.abstractGameState ?? "");
        const coded = String(game?.status?.codedGameState ?? "").toUpperCase();
        return /final|completed|game over/i.test(`${detailed} ${abstract}`) ||
            ["F", "O"].includes(coded);
    };
    const isLive = (game) => /live|progress|delay/i.test(getStatus(game));

    const getSchedule = async (date, { fresh = false } = {}) => {
        const params = new URLSearchParams({
            sportId: "1",
            date,
            hydrate: "team,probablePitcher,linescore"
        });
        const url = `${API_ROOT}/v1/schedule?${params}`;
        const payload = fresh
            ? await fetch(url, { cache: "no-store" }).then(async (response) => {
                if (!response.ok) throw new Error(`MLB公式データを取得できませんでした（${response.status}）`);
                return response.json();
            })
            : await fetchJson(url, `pregame:schedule:${date}`);
        const games = (payload?.dates ?? []).flatMap((entry) => entry?.games ?? []);
        games.forEach((game) => gameIndex.set(Number(game.gamePk), game));
        return games;
    };

    const calculateCurrentSeriesStanding = (scheduleGames, gamePk, teamId, opponentId) => {
        const games = scheduleGames
            .filter((entry) => [
                Number(entry?.teams?.away?.team?.id),
                Number(entry?.teams?.home?.team?.id)
            ].includes(Number(teamId)))
            .sort((a, b) => {
                const dateOrder = String(a?.gameDate ?? a?.officialDate ?? "")
                    .localeCompare(String(b?.gameDate ?? b?.officialDate ?? ""));
                return dateOrder || Number(a?.gamePk) - Number(b?.gamePk);
            });
        const targetIndex = games.findIndex((entry) => Number(entry?.gamePk) === Number(gamePk));
        if (targetIndex < 0) return null;
        const target = games[targetIndex];
        const totalGames = Number(target?.gamesInSeries);
        const targetNumber = Number(target?.seriesGameNumber);
        if (!Number.isInteger(totalGames) || totalGames < 2 ||
            !Number.isInteger(targetNumber) || targetNumber < 1 || targetNumber > totalGames) return null;
        const hasSameTeams = (entry) => {
            const ids = [Number(entry?.teams?.away?.team?.id), Number(entry?.teams?.home?.team?.id)];
            return ids.includes(Number(teamId)) && ids.includes(Number(opponentId));
        };
        let start = targetIndex;
        let end = targetIndex;
        while (start > 0 && hasSameTeams(games[start - 1])) start -= 1;
        while (end + 1 < games.length && hasSameTeams(games[end + 1])) end += 1;
        const seriesGames = games.slice(start, end + 1);
        const seriesNumbers = new Set(seriesGames.map((entry) => Number(entry?.seriesGameNumber)));
        if (seriesGames.length !== totalGames || seriesNumbers.size !== totalGames ||
            [...seriesNumbers].some((number) => number < 1 || number > totalGames)) return null;

        const wins = new Map([[Number(teamId), 0], [Number(opponentId), 0]]);
        seriesGames.forEach((entry) => {
            // Keep the matchup header at the instant immediately before the selected game.
            // The selected game's result must not appear when this page is opened afterward.
            if (Number(entry?.seriesGameNumber) >= targetNumber || !isFinal(entry)) return;
            const away = entry?.teams?.away ?? {};
            const home = entry?.teams?.home ?? {};
            const awayScore = Number(away?.score);
            const homeScore = Number(home?.score);
            const winnerId = away?.isWinner === true || (Number.isFinite(awayScore) && awayScore > homeScore)
                ? Number(away?.team?.id)
                : home?.isWinner === true || (Number.isFinite(homeScore) && homeScore > awayScore)
                    ? Number(home?.team?.id)
                    : 0;
            if (wins.has(winnerId)) wins.set(winnerId, wins.get(winnerId) + 1);
        });
        const gameType = String(target?.gameType ?? "R");
        const postseason = gameType !== "R";
        return {
            totalGames,
            seriesGameNumber: targetNumber,
            starCount: postseason ? Math.floor(totalGames / 2) + 1 : totalGames,
            gameType,
            wins
        };
    };

    const getSeriesSchedule = async (date, teamId = "") => {
        const params = new URLSearchParams({
            sportId: "1",
            startDate: shiftDate(date, -10),
            endDate: shiftDate(date, 10),
            hydrate: "team,linescore,seriesStatus"
        });
        if (teamId) params.set("teamId", String(teamId));
        const payload = await fetchJson(
            `${API_ROOT}/v1/schedule?${params}`,
            `pregame:series-schedule:${teamId || "all"}:${date}`
        ).catch(() => null);
        return (payload?.dates ?? []).flatMap((entry) => entry?.games ?? []);
    };

    const getCurrentSeriesStanding = async (gamePk, teamId, opponentId, date) => {
        const games = await getSeriesSchedule(date, teamId);
        return calculateCurrentSeriesStanding(games, gamePk, teamId, opponentId);
    };

    const getSeasonJapanesePlayers = async (season) => {
        const payload = await fetchJson(
            `${API_ROOT}/v1/sports/1/players?season=${season}&hydrate=currentTeam`,
            `pregame:japanese:${season}`
        );
        return (payload?.people ?? []).filter((person) =>
            globalThis.MLBJapanesePlayers?.isJapanesePlayer(person) ??
            String(person?.birthCountry ?? person?.country ?? "").toLowerCase() === "japan"
        );
    };

    const getJapanesePlayerTransactions = async (people, season, date) => {
        const playerIds = people.map((person) => Number(person?.id)).filter(Boolean);
        if (!playerIds.length) return [];
        const params = new URLSearchParams({
            playerId: playerIds.join(","),
            startDate: `${season}-01-01`,
            endDate: date
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/transactions?${params}`,
            `pregame:japanese-transactions:${season}:${date}:${playerIds.join("-")}`
        ).catch(() => null);
        return payload?.transactions ?? [];
    };

    const getMinorTeamDetails = async (transactions) => {
        const teamIds = [...new Set(transactions
            .filter((transaction) => ["OPT", "ASG"].includes(String(transaction?.typeCode ?? "").toUpperCase()))
            .map((transaction) => Number(transaction?.toTeam?.id))
            .filter((teamId) => teamId && !MLB_TEAM_IDS.has(teamId)))];
        const entries = await Promise.all(teamIds.map(async (teamId) => {
            const payload = await fetchJson(
                `${API_ROOT}/v1/teams/${teamId}`,
                `pregame:team-details:${teamId}`
            ).catch(() => null);
            return [teamId, payload?.teams?.[0] ?? null];
        }));
        return new Map(entries);
    };

    const minorTeamStatus = (transaction, minorTeams) => {
        const teamId = Number(transaction?.toTeam?.id);
        const team = minorTeams.get(teamId) ?? transaction?.toTeam ?? {};
        const abbreviation = String(team?.sport?.abbreviation ?? "").toUpperCase();
        const sportName = String(team?.sport?.name ?? "");
        const level = ({ AAA: "3A", AA: "2A", "A+": "High-A", A: "1A", ROK: "ルーキー" })[abbreviation]
            ?? ({ "TRIPLE-A": "3A", "DOUBLE-A": "2A" })[sportName.toUpperCase()]
            ?? sportName
            ?? "マイナー";
        return `${level} ${team?.name ?? transaction?.toTeam?.name ?? "所属"}`;
    };

    const minorTeamJapaneseName = (team) => {
        const names = {
            charlotteknights: "シャーロット・ナイツ"
        };
        return names[normalizeKey(team?.name ?? team?.teamName ?? team?.clubName)]
            ?? teamJapaneseName(team);
    };

    const injuredListStatus = (description) => {
        const text = String(description ?? "");
        const days = text.match(/(\d+)-day injured list/i)?.[1];
        return days ? `${days}日間IL` : "IL";
    };

    const japanesePlayerLogGroups = (person) => {
        const position = String(person?.primaryPosition?.abbreviation ?? "").toUpperCase();
        if (position === "TWP") return ["hitting", "pitching"];
        return [position === "P" ? "pitching" : "hitting"];
    };

    const getJapanesePlayerGameHistory = async (person, season, date) => {
        const logs = await Promise.all(
            japanesePlayerLogGroups(person).map((group) =>
                getPlayerGameLog(person.id, season, group).catch(() => [])
            )
        );
        return logs.flat().filter((split) => String(split?.date ?? "") < date);
    };

    const transactionDate = (transaction) => String(
        transaction?.date ?? transaction?.effectiveDate ?? ""
    ).slice(0, 10);

    const isMlbRosterTransaction = (transaction, mlbTeamIds) => {
        const code = String(transaction?.typeCode ?? "").toUpperCase();
        const toTeamId = Number(transaction?.toTeam?.id);
        if (!mlbTeamIds.has(toTeamId)) return false;
        if (["CU", "SE", "CP", "R5"].includes(code)) return true;
        return code === "SC" && /injured list|activated/i.test(String(transaction?.description ?? ""));
    };

    const officialNewsRosterEvents = (person, date) => {
        const playerId = Number(person?.id);
        if (!Number.isFinite(playerId)) return [];
        return (window.MLB_LATEST_NEWS ?? []).flatMap((article) => {
            if (!(article?.playerIds ?? []).some((id) => Number(id) === playerId)) {
                return [];
            }
            const eventDate = articleMlbDate(article);
            if (!eventDate || eventDate > date) return [];
            const headline = String(article?.headline ?? "");
            const normalized = headline.toLowerCase();
            const placedOnIl = /placed .*injured list|lands? on .*injured list|headed to .*injured list|on injured list/.test(normalized);
            const activatedFromIl = /activated|reinstated|returns? from (?:the )?(?:injured list|il)/.test(normalized);
            if (!placedOnIl && !activatedFromIl) return [];
            const articleTeamId = (article?.teamIds ?? [])
                .map(Number)
                .find((teamId) => MLB_TEAM_IDS.has(teamId));
            const position = String(person?.primaryPosition?.abbreviation ?? "").toUpperCase();
            const explicitDays = headline.match(/(\d+)[ -]day injured list/i)?.[1];
            const defaultDays = ["P", "TWP"].includes(position) ? "15" : "10";
            return [{
                date: eventDate,
                order: 1.5,
                teamId: articleTeamId || Number(person?.currentTeam?.id) || null,
                team: articleTeamId
                    ? { id: articleTeamId }
                    : person?.currentTeam ?? null,
                qualifies: true,
                rosterStatus: activatedFromIl
                    ? ""
                    : `${explicitDays || defaultDays}日間IL`
            }];
        });
    };

    const japanesePlayerTeamAtDate = ({
        person,
        date,
        gameHistory,
        transactions,
        activeTeamId,
        minorTeams
    }) => {
        const events = gameHistory.map((split) => ({
            date: String(split?.date ?? ""),
            order: 1,
            teamId: Number(split?.team?.id) || null,
            team: split?.team ?? null,
            qualifies: true,
            rosterStatus: ""
        }));
        events.push(...officialNewsRosterEvents(person, date));
        transactions
            .filter((transaction) => Number(transaction?.person?.id) === Number(person?.id))
            .filter((transaction) => transactionDate(transaction) <= date)
            .forEach((transaction) => {
                const code = String(transaction?.typeCode ?? "").toUpperCase();
                const toTeamId = Number(transaction?.toTeam?.id);
                const fromTeamId = Number(transaction?.fromTeam?.id);
                let teamId;
                let team;
                let rosterStatus;
                let minorTeam;
                const description = String(transaction?.description ?? "");
                if (["DFA", "REL", "URL", "NTC"].includes(code) && MLB_TEAM_IDS.has(fromTeamId)) {
                    teamId = null;
                    team = null;
                    minorTeam = null;
                    rosterStatus = code === "DFA" ? "FA" : "自由契約";
                } else if (MLB_TEAM_IDS.has(toTeamId)) {
                    teamId = toTeamId;
                    team = transaction?.toTeam ?? { id: toTeamId };
                    minorTeam = null;
                    if (code === "SC" && /placed|transferred/i.test(description) && /injured list/i.test(description)) {
                        rosterStatus = injuredListStatus(description);
                    } else if (code === "SC" && /activated/i.test(description)) {
                        rosterStatus = "";
                    } else if (["CU", "SE", "CP", "R5", "TR"].includes(code)) {
                        rosterStatus = "";
                    }
                } else if (MLB_TEAM_IDS.has(fromTeamId) && ["OPT", "DES", "ASG"].includes(code)) {
                    teamId = fromTeamId;
                    team = transaction?.fromTeam ?? { id: fromTeamId };
                    minorTeam = minorTeams.get(toTeamId) ?? transaction?.toTeam ?? null;
                    if (code === "OPT") rosterStatus = minorTeamStatus(transaction, minorTeams);
                    if (code === "DES") rosterStatus = "DFA";
                } else {
                    return;
                }
                events.push({
                    date: transactionDate(transaction),
                    order: 2,
                    teamId,
                    team,
                    qualifies: isMlbRosterTransaction(transaction, MLB_TEAM_IDS),
                    rosterStatus,
                    minorTeam
                });
            });
        if (activeTeamId) {
            events.push({
                date,
                order: 3,
                teamId: activeTeamId,
                team: Number(person?.currentTeam?.id) === Number(activeTeamId)
                    ? person.currentTeam
                    : { id: activeTeamId },
                minorTeam: null,
                qualifies: true,
                // Active-roster data confirms the team but can lag immediately
                // after an IL placement. Only an activation transaction/news
                // item should clear an already established IL state.
                rosterStatus: undefined
            });
        }
        events.sort((left, right) =>
            left.date.localeCompare(right.date) || left.order - right.order
        );
        if (!events.some((event) => event.qualifies)) return null;
        let teamId = null;
        let team = null;
        let minorTeam = null;
        let rosterStatus = "";
        events.forEach((event) => {
            teamId = event.teamId;
            if (event.team !== undefined) team = event.team;
            if (event.minorTeam !== undefined) minorTeam = event.minorTeam;
            if (event.rosterStatus !== undefined) rosterStatus = event.rosterStatus;
        });
        return {
            teamId: teamId || null,
            team,
            minorTeam,
            rosterStatus,
            active: Boolean(teamId) && Number(activeTeamId) === Number(teamId) &&
                !/(?:^|\s)(?:\d+日間)?IL(?:\s|$)/.test(rosterStatus)
        };
    };

    const getActiveRosterIds = async (teamId, date) => {
        const payload = await fetchJson(
            `${API_ROOT}/v1/teams/${teamId}/roster?rosterType=active&date=${date}`,
            `pregame:active-roster:${teamId}:${date}`
        ).catch(() => null);
        return new Set((payload?.roster ?? []).map((entry) => Number(entry?.person?.id)));
    };

    const getActiveRosterPlayers = async (teamId, date) => {
        const payload = await fetchJson(
            `${API_ROOT}/v1/teams/${teamId}/roster?rosterType=active&date=${date}&hydrate=person`,
            `pregame:active-roster-players:${teamId}:${date}`
        ).catch(() => null);
        return payload?.roster ?? [];
    };

    const getFeed = (gamePk) => fetchJson(
        `${API_ROOT}/v1.1/game/${gamePk}/feed/live`,
        `pregame:feed:${gamePk}`
    );

    const isDailyJapaneseGameLive = (game) => /live|progress|delay|review|challenge/i.test(
        `${game?.status?.detailedState ?? ""} ${game?.status?.abstractGameState ?? ""}`
    );

    const getDailyJapaneseFeed = async (game) => {
        if (!isDailyJapaneseGameLive(game) && !isFinal(game)) return getFeed(game.gamePk);
        const response = await fetch(
            `${API_ROOT}/v1.1/game/${game.gamePk}/feed/live`,
            { cache: "no-store" }
        );
        if (!response.ok) throw new Error(`MLB公式データを取得できませんでした（${response.status}）`);
        return response.json();
    };

    const getJapaneseDailyPitcherRoles = async (teamId, date) => {
        const depthChart = await fetchJson(
            `${API_ROOT}/v1/teams/${teamId}/roster/depthChart?date=${date}`,
            `pregame:depth-chart:${teamId}:${date}`
        ).catch(() => null);
        const relieverIds = new Set((depthChart?.roster ?? [])
            .filter((entry) => String(entry?.position?.abbreviation ?? "").toUpperCase() === "P")
            .map((entry) => Number(entry?.person?.id)));
        return { relieverIds };
    };

    const japanesePlayerDailyRoles = (person, officialRoles = null) => {
        const position = String(person?.primaryPosition?.abbreviation ?? "").toUpperCase();
        const twoWay = position === "TWP";
        const pitcher = position === "P" || twoWay;
        return {
            hitter: !pitcher || twoWay,
            pitcher,
            twoWay,
            pitcherRole: pitcher
                ? (officialRoles?.relieverIds?.has(Number(person?.id)) ? "reliever" : "starter")
                : ""
        };
    };

    const isJapaneseDailyStatsVisible = (person) => !(
        /(?:^|\s)(?:\d+日間)?IL(?:\s|$)|3A|2A|High-A|1A|ルーキー|マイナー|リハビリ/i
            .test(String(person?.pregameRosterState?.rosterStatus ?? ""))
    );

    const teamSideInGame = (game, teamId) =>
        Number(game?.teams?.away?.team?.id) === Number(teamId) ? "away" :
            Number(game?.teams?.home?.team?.id) === Number(teamId) ? "home" : "";

    const dailyOpponent = (game, side) =>
        game?.teams?.[side === "away" ? "home" : "away"]?.team ?? {};

    const mlbGamedayUrl = (game) => {
        const gamePk = Number(game?.gamePk);
        if (!gamePk) return "";
        const teamSlug = (team) => String(
            team?.clubName ?? team?.teamName ?? team?.name ?? "team"
        ).toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "team";
        const away = teamSlug(game?.teams?.away?.team);
        const home = teamSlug(game?.teams?.home?.team);
        const date = String(game?.officialDate ?? currentDate ?? "");
        const datePath = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.replaceAll("-", "/") : "";
        const state = isFinal(game) ? "final" : isDailyJapaneseGameLive(game) ? "live" : "preview";
        return datePath
            ? `https://www.mlb.com/gameday/${away}-vs-${home}/${datePath}/${gamePk}/${state}`
            : `https://www.mlb.com/gameday/${gamePk}/${state}`;
    };

    const dailyGamedayUrl = (appearances) => {
        const selected = appearances.find(({ game }) => isDailyJapaneseGameLive(game)) ??
            appearances.find(({ game }) => !isFinal(game)) ??
            appearances.at(-1);
        return mlbGamedayUrl(selected?.game);
    };

    const hasDailyBattingAppearance = (entry) => {
        const batting = entry?.stats?.batting ?? {};
        const plateAppearances = [
            "atBats", "baseOnBalls", "hitByPitch", "sacBunts", "sacFlies", "catchersInterference"
        ].reduce((total, field) => total + statNumber(batting[field]), 0);
        return plateAppearances > 0 || Boolean(String(entry?.battingOrder ?? "").trim());
    };

    const hasDailyPitchingAppearance = (entry) => {
        const pitching = entry?.stats?.pitching ?? {};
        return statNumber(pitching.gamesPlayed) > 0 ||
            statNumber(pitching.numberOfPitches ?? pitching.pitchesThrown) > 0 ||
            inningsToOuts(pitching.inningsPitched) > 0;
    };

    const dailyGameNumberSuffix = (game) => {
        const gameNumber = Number(game?.gameNumber);
        const doubleHeader = String(game?.doubleHeader ?? "N").toUpperCase() !== "N";
        return doubleHeader && gameNumber > 0 ? `GAME${gameNumber}` : "";
    };

    const dailyAppearanceStatus = (appearances) => {
        const live = appearances.find(({ game }) => isDailyJapaneseGameLive(game));
        if (live) {
            return {
                label: gameCardStatusLabel(live.game),
                gameNumberLabel: dailyGameNumberSuffix(live.game),
                live: true
            };
        }
        const game = appearances.at(-1)?.game;
        return {
            label: "試合終了",
            gameNumberLabel: dailyGameNumberSuffix(game),
            live: false
        };
    };

    const dailyOpponentLabel = (appearances) => {
        const codes = [...new Set(appearances.map(({ game, side }) =>
            teamCode(dailyOpponent(game, side))
        ).filter(Boolean))];
        return codes.length ? `vs.${codes.join("/")}` : "vs.-";
    };

    const buildJapaneseDailyStats = async (people, gamesByTeam) => {
        const visiblePeople = people.filter(isJapaneseDailyStatsVisible);
        const date = String(currentDate ?? "");
        const teamIds = [...new Set(visiblePeople
            .filter((person) => {
                const position = String(person?.primaryPosition?.abbreviation ?? "").toUpperCase();
                const games = gamesByTeam.get(Number(person.pregameTeamId)) ?? [];
                const isProbable = games.some((game) => {
                    const side = teamSideInGame(game, person.pregameTeamId);
                    return Number(game?.teams?.[side]?.probablePitcher?.id) === Number(person.id);
                });
                return position === "P" && games.some((game) => !isFinal(game)) && !isProbable;
            })
            .map((person) => Number(person.pregameTeamId))
            .filter(Boolean))];
        const officialRoleEntries = await Promise.all(teamIds.map(async (teamId) => [
            teamId,
            await getJapaneseDailyPitcherRoles(teamId, date).catch(() => null)
        ]));
        const officialRolesByTeam = new Map(officialRoleEntries);
        const relevantGames = [...new Map(visiblePeople.flatMap((person) =>
            (gamesByTeam.get(Number(person.pregameTeamId)) ?? [])
                .filter((game) => isDailyJapaneseGameLive(game) || isFinal(game))
                .map((game) => [Number(game.gamePk), game])
        )).values()];
        const feedEntries = await Promise.all(relevantGames.map(async (game) => [
            Number(game.gamePk),
            await getDailyJapaneseFeed(game).catch(() => null)
        ]));
        const feeds = new Map(feedEntries);
        const hitters = [];
        const pitchers = [];
        const absent = [];
        const bullpenWaiting = [];
        const noPitching = [];
        const noGame = [];

        visiblePeople.forEach((person) => {
            const teamId = Number(person.pregameTeamId);
            const games = gamesByTeam.get(teamId) ?? [];
            const officialRoles = officialRolesByTeam.get(teamId);
            let roles = japanesePlayerDailyRoles(person, officialRoles);
            if (!games.length) {
                noGame.push({ name: playerName(person), gameUrl: "" });
                return;
            }
            const appearances = games.map((game) => {
                const side = teamSideInGame(game, teamId);
                const feed = feeds.get(Number(game.gamePk));
                const entry = side
                    ? feed?.liveData?.boxscore?.teams?.[side]?.players?.[`ID${person.id}`]
                    : null;
                const decisions = feed?.liveData?.decisions ?? {};
                return {
                    game,
                    side,
                    entry,
                    decision: {
                        wins: Number(decisions?.winner?.id) === Number(person.id) ? 1 : 0,
                        losses: Number(decisions?.loser?.id) === Number(person.id) ? 1 : 0,
                        saves: Number(decisions?.save?.id) === Number(person.id) ? 1 : 0
                    }
                };
            });
            const battingAppearances = appearances.filter(({ entry }) =>
                hasDailyBattingAppearance(entry)
            );
            const pitchingAppearances = appearances.filter(({ entry }) =>
                hasDailyPitchingAppearance(entry)
            );
            const probableAppearances = appearances.filter(({ game, side }) =>
                !isFinal(game) &&
                Number(game?.teams?.[side]?.probablePitcher?.id) === Number(person.id)
            );
            if (battingAppearances.length && !roles.pitcher) {
                roles = {
                    ...roles,
                    hitter: true
                };
            }
            if (pitchingAppearances.length || probableAppearances.length) {
                roles = { ...roles, pitcher: true };
            }

            if (battingAppearances.length && roles.hitter) {
                battingAppearances.forEach((appearance) => {
                    const batting = appearance.entry?.stats?.batting ?? {};
                    const stats = {
                        atBats: 0, hits: 0, homeRuns: 0, rbi: 0,
                        stolenBases: 0, strikeOuts: 0, baseOnBalls: 0
                    };
                    ["atBats", "hits", "homeRuns", "rbi", "stolenBases", "strikeOuts", "baseOnBalls"]
                        .forEach((field) => { stats[field] = statNumber(batting[field]); });
                    hitters.push({
                        person,
                        ...dailyAppearanceStatus([appearance]),
                        opponent: dailyOpponentLabel([appearance]),
                        gameUrl: mlbGamedayUrl(appearance.game),
                        stats
                    });
                });
            } else if (roles.hitter && !probableAppearances.length) {
                absent.push({
                    name: playerName(person),
                    gameUrl: dailyGamedayUrl(appearances)
                });
            }

            if (pitchingAppearances.length) {
                pitchingAppearances.forEach((appearance) => {
                    const { entry, decision } = appearance;
                    const pitching = entry?.stats?.pitching ?? {};
                    const stats = {
                        outs: 0, pitches: 0, hits: 0, runs: 0, earnedRuns: 0,
                        strikeOuts: 0, baseOnBalls: 0, wins: 0, losses: 0, saves: 0
                    };
                    stats.outs = inningsToOuts(pitching.inningsPitched);
                    stats.pitches = statNumber(pitching.numberOfPitches ?? pitching.pitchesThrown);
                    ["hits", "runs", "earnedRuns", "strikeOuts", "baseOnBalls"]
                        .forEach((field) => { stats[field] = statNumber(pitching[field]); });
                    ["wins", "losses", "saves"]
                        .forEach((field) => { stats[field] = statNumber(decision?.[field]); });
                    pitchers.push({
                        person,
                        ...dailyAppearanceStatus([appearance]),
                        opponent: dailyOpponentLabel([appearance]),
                        gameUrl: mlbGamedayUrl(appearance.game),
                        stats: { ...stats, inningsPitched: formatInnings(stats.outs) }
                    });
                });
            } else if (probableAppearances.length) {
                const statusGame = probableAppearances.find(({ game }) =>
                    isDailyJapaneseGameLive(game)
                ) ?? probableAppearances[0];
                pitchers.push({
                    person,
                    label: gameCardStatusLabel(statusGame.game),
                    gameNumberLabel: dailyGameNumberSuffix(statusGame.game),
                    live: isDailyJapaneseGameLive(statusGame.game),
                    opponent: dailyOpponentLabel(probableAppearances),
                    gameUrl: mlbGamedayUrl(statusGame.game),
                    stats: {
                        inningsPitched: "0.0", pitches: 0, hits: 0, runs: 0,
                        earnedRuns: 0, strikeOuts: 0, baseOnBalls: 0,
                        wins: 0, losses: 0, saves: 0
                    }
                });
            } else if (roles.pitcher && !roles.twoWay) {
                const allGamesFinal = games.every((game) => isFinal(game));
                if (roles.pitcherRole === "reliever" && !allGamesFinal) {
                    bullpenWaiting.push({
                        name: playerName(person),
                        gameUrl: dailyGamedayUrl(appearances)
                    });
                } else {
                    noPitching.push({
                        name: playerName(person),
                        gameUrl: dailyGamedayUrl(appearances)
                    });
                }
            }
        });

        return { hitters, pitchers, absent, bullpenWaiting, noPitching, noGame };
    };

    const renderJapaneseDailyTable = (title, columns, rows) => {
        const block = el("section", "pregame-japanese-daily-group");
        block.append(el("h4", "pregame-japanese-daily-heading", title));
        if (!rows.length) {
            block.append(empty(`${title}の出場選手はいません。`));
            return block;
        }
        const scroller = el("div", "pregame-japanese-daily-scroll");
        const table = el("table", "pregame-japanese-daily-table");
        const head = el("thead");
        const headRow = el("tr");
        columns.forEach(({ label }) => headRow.append(el("th", "", label)));
        head.append(headRow);
        const body = el("tbody");
        rows.forEach((row) => {
            const tableRow = el("tr");
            tableRow.dataset.pregamePlayer = String(row.person.id);
            columns.forEach(({ field, value }) => {
                const cell = el("td", field === "status" && row.live ? "pregame-japanese-daily-live" : "");
                const text = String(value ? value(row) : row.stats[field] ?? "-");
                if (field === "status" && row.gameNumberLabel) {
                    cell.append(
                        document.createTextNode(text),
                        el("small", "pregame-japanese-daily-game-number", `（${row.gameNumberLabel}）`)
                    );
                } else if (field === "player" && row.gameUrl) {
                    const link = el("a", "pregame-player-link", text);
                    link.href = row.gameUrl;
                    link.target = "_blank";
                    link.rel = "noopener noreferrer";
                    cell.append(link);
                } else {
                    cell.textContent = text;
                }
                tableRow.append(cell);
            });
            body.append(tableRow);
        });
        table.append(head, body);
        scroller.append(table);
        block.append(scroller);
        return block;
    };

    const renderJapaneseDailyStats = (daily, { collapsed = false } = {}) => {
        const wrapper = section("日本人選手 当日成績一覧");
        wrapper.classList.add("pregame-japanese-daily-section");
        if (collapsed) {
            wrapper.classList.add("is-collapsed");
            const toggle = el("button", "pregame-free-agent-toggle", "表示");
            toggle.type = "button";
            toggle.setAttribute("aria-expanded", "false");
            toggle.addEventListener("click", () => {
                const isCollapsed = wrapper.classList.toggle("is-collapsed");
                toggle.textContent = isCollapsed ? "表示" : "閉じる";
                toggle.setAttribute("aria-expanded", String(!isCollapsed));
            });
            wrapper.querySelector(".pregame-section-header")?.append(toggle);
        }
        const layout = el("div", "pregame-japanese-daily-layout");
        const tables = el("div", "pregame-japanese-daily-tables");
        const commonColumns = [
            { label: "試合状況", field: "status", value: (row) => row.label },
            { label: "選手名", field: "player", value: (row) => playerName(row.person) },
            { label: "対戦相手", field: "opponent", value: (row) => row.opponent }
        ];
        const pitcherColumns = commonColumns.map((column) => column.field !== "player"
            ? column
            : {
                ...column,
                value: (row) => {
                    const decisions = [
                        ["wins", "W"],
                        ["losses", "L"],
                        ["saves", "S"]
                    ].filter(([field]) => statNumber(row.stats[field]) > 0)
                        .map(([, label]) => `（${label}）`)
                        .join("");
                    return `${playerName(row.person)}${decisions}`;
                }
            });
        tables.append(
            renderJapaneseDailyTable("野手", [
                ...commonColumns,
                { label: "打数", field: "atBats" },
                { label: "安打", field: "hits" },
                { label: "本塁打", field: "homeRuns" },
                { label: "打点", field: "rbi" },
                { label: "盗塁", field: "stolenBases" },
                { label: "三振", field: "strikeOuts" },
                { label: "四球", field: "baseOnBalls" }
            ], daily.hitters),
            renderJapaneseDailyTable("投手", [
                ...pitcherColumns,
                { label: "投球回", field: "inningsPitched" },
                { label: "球数", field: "pitches" },
                { label: "被安打", field: "hits" },
                { label: "失点", field: "runs" },
                { label: "自責点", field: "earnedRuns" },
                { label: "奪三振", field: "strikeOuts" },
                { label: "四球", field: "baseOnBalls" }
            ], daily.pitchers)
        );
        const inactive = el("div", "pregame-japanese-daily-inactive");
        [
            ["欠場", daily.absent],
            ["ブルペン待機", daily.bullpenWaiting],
            ["登板なし", daily.noPitching],
            ["試合なし", daily.noGame]
        ].forEach(([label, names]) => {
            if (!names.length) return;
            const row = el("div", "pregame-japanese-daily-inactive-row");
            row.append(el("strong", "", label));
            names.forEach((entry) => {
                const item = typeof entry === "string" ? { name: entry, gameUrl: "" } : entry;
                const name = el("span");
                if (item.gameUrl) {
                    const link = el("a", "pregame-player-link", item.name);
                    link.href = item.gameUrl;
                    link.target = "_blank";
                    link.rel = "noopener noreferrer";
                    name.append(link);
                } else {
                    name.textContent = item.name;
                }
                row.append(name);
            });
            inactive.append(row);
        });
        layout.append(tables);
        if (inactive.childElementCount) layout.append(inactive);
        wrapper.append(layout);
        return wrapper;
    };

    const getPlayerGameLog = async (playerId, season, group) => {
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/stats?stats=gameLog&group=${group}&season=${season}&gameType=R`,
            `pregame:log:${playerId}:${season}:${group}`
        );
        return payload?.stats?.[0]?.splits ?? [];
    };

    const getPlayerPostseasonGameLog = async (playerId, season, group, date) => {
        const endDate = previousDate(date);
        const params = new URLSearchParams({
            stats: "gameLog",
            group,
            gameType: "P",
            startDate: `${season}-01-01`,
            endDate
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/stats?${params}`,
            `pregame:postseason-log:${playerId}:${season}:${group}:${endDate}`
        );
        return (payload?.stats ?? []).flatMap((entry) => entry?.splits ?? []);
    };

    const getPlayerCareerGameLog = async (person, date, group) => {
        const debutDate = String(person?.mlbDebutDate ?? "");
        const startDate = /^\d{4}-\d{2}-\d{2}$/.test(debutDate)
            ? debutDate
            : `${String(date).slice(0, 4)}-01-01`;
        const endDate = previousDate(date);
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${person.id}/stats?stats=gameLog&group=${group}&gameType=R` +
            `&startDate=${startDate}&endDate=${endDate}`,
            `pregame:career-log:${person.id}:${group}:${endDate}`
        );
        return payload?.stats?.[0]?.splits ?? [];
    };

    const summarizePostseasonStats = (splits, group) => {
        if (!splits.length) return null;
        const total = splits.reduce((stats, split) => {
            const stat = split?.stat ?? {};
            Object.keys(stats).forEach((field) => {
                if (field !== "era" && field !== "avg" && field !== "ops") {
                    stats[field] += field === "pitches"
                        ? statNumber(stat.numberOfPitches ?? stat.pitchesThrown)
                        : statNumber(stat[field]);
                }
            });
            return stats;
        }, group === "pitching" ? {
            gamesPlayed: 0,
            gamesStarted: 0,
            wins: 0,
            losses: 0,
            saves: 0,
            strikeOuts: 0,
            earnedRuns: 0,
            outs: 0,
            pitches: 0
        } : {
            gamesPlayed: 0,
            plateAppearances: 0,
            atBats: 0,
            hits: 0,
            homeRuns: 0,
            rbi: 0,
            baseOnBalls: 0,
            hitByPitch: 0,
            sacFlies: 0,
            totalBases: 0
        });
        if (group === "pitching") {
            total.era = total.outs > 0
                ? ((total.earnedRuns * 27) / total.outs).toFixed(2)
                : "-.--";
        } else {
            const onBaseDenominator = total.atBats + total.baseOnBalls +
                total.hitByPitch + total.sacFlies;
            const average = total.atBats ? total.hits / total.atBats : 0;
            const onBase = onBaseDenominator
                ? (total.hits + total.baseOnBalls + total.hitByPitch) / onBaseDenominator
                : 0;
            const slugging = total.atBats ? total.totalBases / total.atBats : 0;
            total.avg = formatAverage(average);
            total.ops = (onBase + slugging).toFixed(3).replace(/^0/, "");
        }
        return total;
    };

    const getPitcherPostseasonCareerStats = async (person, date) => {
        return getPlayerPostseasonCareerStats(person, date, "pitching");
    };

    const getPlayerPostseasonCareerStats = async (person, date, group) => {
        const playerId = Number(person?.id);
        if (!playerId) return null;
        const debutDate = String(person?.mlbDebutDate ?? "");
        const startDate = /^\d{4}-\d{2}-\d{2}$/.test(debutDate)
            ? debutDate
            : "1901-01-01";
        const endDate = previousDate(date);
        const params = new URLSearchParams({
            stats: "gameLog",
            group,
            gameType: "P",
            startDate,
            endDate
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/stats?${params}`,
            `pregame:postseason-career:${group}:${playerId}:${endDate}`
        ).catch(() => null);
        const splits = (payload?.stats ?? []).flatMap((entry) => entry?.splits ?? []);
        return summarizePostseasonStats(splits, group);
    };

    const getRosterPostseasonCareerStats = async (roster, date) => {
        const playerIds = [...new Set(roster
            .map((entry) => Number(entry?.person?.id))
            .filter(Number.isFinite))];
        if (!playerIds.length) return new Map();
        const endDate = previousDate(date);
        const hydrate = "stats(group=[hitting,pitching],type=[gameLog],gameType=[P]," +
            `startDate=1901-01-01,endDate=${endDate})`;
        const params = new URLSearchParams({
            personIds: playerIds.join(","),
            hydrate
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/people?${params}`,
            `pregame:postseason-roster-stats:${playerIds.join("-")}:${endDate}`
        ).catch(() => null);
        const currentSeason = String(date).slice(0, 4);
        const previousSeason = String(Number(currentSeason) - 1);
        return new Map((payload?.people ?? []).map((person) => {
            const byGroup = new Map();
            (person?.stats ?? []).forEach((entry) => {
                const group = String(entry?.group?.displayName ?? "").toLowerCase();
                const splits = entry?.splits ?? [];
                const currentSplits = splits.filter((split) =>
                    String(split?.season ?? split?.date ?? "").slice(0, 4) === currentSeason
                );
                byGroup.set(group, summarizePostseasonStats(splits, group));
                byGroup.set(`${group}:current`, summarizePostseasonStats(currentSplits, group));
                byGroup.set(`${group}:currentLogs`, currentSplits);
                byGroup.set(`${group}:previous`, summarizePostseasonStats(
                    splits.filter((split) =>
                        String(split?.season ?? split?.date ?? "").slice(0, 4) === previousSeason
                    ),
                    group
                ));
            });
            return [Number(person?.id), byGroup];
        }));
    };

    const getPitcherVenueHistory = async (person, date, venue) => {
        const playerId = Number(person?.id);
        const venueId = Number(venue?.id);
        if (!playerId || !venueId) return null;
        const debutDate = String(person?.mlbDebutDate ?? "");
        const startDate = /^\d{4}-\d{2}-\d{2}$/.test(debutDate)
            ? debutDate
            : `${String(date).slice(0, 4)}-01-01`;
        const endDate = previousDate(date);
        const params = new URLSearchParams({
            stats: "gameLog",
            group: "pitching",
            gameType: "R,P",
            startDate,
            endDate
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/stats?${params}`,
            `pregame:venue-pitching-log:${playerId}:${venueId}:${endDate}`
        );
        const appearances = (payload?.stats ?? [])
            .flatMap((entry) => entry?.splits ?? [])
            .filter((split) => Number(split?.game?.gamePk) && statNumber(split?.stat?.gamesPlayed) > 0);
        if (!appearances.length) return null;

        const gamePks = [...new Set(appearances.map((split) => Number(split?.game?.gamePk)))];
        const games = [];
        for (let index = 0; index < gamePks.length; index += 75) {
            const chunk = gamePks.slice(index, index + 75);
            const scheduleParams = new URLSearchParams({
                sportId: "1",
                gamePks: chunk.join(","),
                hydrate: "team,venue"
            });
            const schedule = await fetchJson(
                `${API_ROOT}/v1/schedule?${scheduleParams}`,
                `pregame:venue-games:${chunk.join("-")}`
            );
            games.push(...(schedule?.dates ?? []).flatMap((entry) => entry?.games ?? []));
        }
        const gamesByPk = new Map(games.map((game) => [Number(game?.gamePk), game]));
        const venueAppearances = appearances.map((split) => ({
            split,
            game: gamesByPk.get(Number(split?.game?.gamePk))
        })).filter((entry) => Number(entry?.game?.venue?.id) === venueId)
            .sort((left, right) =>
                String(right?.split?.date ?? "").localeCompare(String(left?.split?.date ?? "")) ||
                Number(right?.game?.gamePk) - Number(left?.game?.gamePk)
            );
        if (!venueAppearances.length) return null;

        const total = venueAppearances.reduce((result, entry) => {
            const stat = entry?.split?.stat ?? {};
            result.wins += statNumber(stat.wins);
            result.losses += statNumber(stat.losses);
            result.earnedRuns += statNumber(stat.earnedRuns);
            result.outs += statNumber(stat.outs);
            return result;
        }, { wins: 0, losses: 0, earnedRuns: 0, outs: 0 });
        total.era = total.outs
            ? ((total.earnedRuns * 27) / total.outs).toFixed(2)
            : "-.--";

        const recentTen = venueAppearances.slice(0, 10);
        const notes = [];
        if (recentTen.length === 10 && recentTen.every((entry) => statNumber(entry?.split?.stat?.wins) === 0)) {
            notes.push({
                tone: "negative",
                text: "この球場では過去10登板で一度も勝利なし",
                appearances: recentTen
            });
        }
        let losingStreak = 0;
        for (const entry of venueAppearances) {
            if (statNumber(entry?.split?.stat?.losses) > 0) losingStreak += 1;
            else break;
        }
        if (losingStreak >= 3) {
            notes.push({
                tone: "negative",
                text: `この球場で${losingStreak}連敗中`,
                appearances: venueAppearances.slice(0, losingStreak)
            });
        }

        const postseasonLabels = {
            W: "ワールドシリーズ",
            L: "リーグ優勝決定シリーズ",
            D: "地区シリーズ",
            F: "ワイルドカードシリーズ",
            P: "ポストシーズン"
        };
        for (const entry of venueAppearances.filter(({ split }) => statNumber(split?.stat?.gamesStarted) > 0)) {
            const stat = entry?.split?.stat ?? {};
            const year = Number(String(entry?.game?.officialDate ?? entry?.split?.date ?? "").slice(0, 4));
            const postseason = postseasonLabels[String(entry?.game?.gameType ?? "").toUpperCase()] ?? "";
            let description = "";
            if (statNumber(stat.hits) === 0) {
                const boxscore = await fetchJson(
                    `${API_ROOT}/v1/game/${Number(entry?.game?.gamePk)}/boxscore`,
                    `pregame:venue-boxscore:${Number(entry?.game?.gamePk)}`
                ).catch(() => null);
                const pitcherSide = ["away", "home"].find((side) =>
                    Boolean(boxscore?.teams?.[side]?.players?.[`ID${playerId}`])
                );
                const opponentHits = pitcherSide
                    ? Number(boxscore?.teams?.[pitcherSide === "away" ? "home" : "away"]?.teamStats?.batting?.hits)
                    : NaN;
                if (opponentHits === 0) {
                    const pitchers = boxscore?.teams?.[pitcherSide]?.pitchers?.length ?? 0;
                    description = pitchers > 1 ? "継投ノーヒッター" : "ノーヒッター";
                }
            }
            if (!description && statNumber(stat.strikeOuts) >= 15) description = `${statNumber(stat.strikeOuts)}奪三振`;
            if (!description && statNumber(stat.completeGames) > 0 && statNumber(stat.runs) === 0) description = "完封";
            if (!description) continue;
            notes.unshift({
                tone: "positive",
                text: `${year}年${postseason && description !== postseason ? `${postseason}で` : ""}${description}を記録した球場へ再登板`,
                appearances: [entry]
            });
            break;
        }

        return {
            venueName: venueLabel(venue) || String(venue?.name ?? "同球場"),
            appearances: venueAppearances,
            total,
            notes
        };
    };

    const getPlayerSeasonStatsBeforeDate = async (playerId, season, group, date) => {
        const endDate = previousDate(date);
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/stats?stats=byDateRange&group=${group}&gameType=R` +
            `&startDate=${season}-01-01&endDate=${endDate}`,
            `pregame:season-before:${playerId}:${season}:${group}:${date}`
        );
        return payload?.stats?.[0]?.splits?.[0]?.stat ?? {};
    };

    const getPlayerRispAverage = async (playerId, date, startDate) => {
        const endDate = previousDate(date);
        const firstSeason = Number(String(startDate).slice(0, 4));
        const lastSeason = Number(String(endDate).slice(0, 4));
        if (!Number.isFinite(firstSeason) || !Number.isFinite(lastSeason)) return null;
        const seasons = Array.from(
            { length: Math.max(0, lastSeason - firstSeason + 1) },
            (_value, index) => firstSeason + index
        );
        const splits = await Promise.all(seasons.map(async (season) => {
            const params = new URLSearchParams({
                stats: "statSplits",
                group: "hitting",
                gameType: "R",
                sitCodes: "risp",
                season: String(season)
            });
            const payload = await fetchJson(
                `${API_ROOT}/v1/people/${playerId}/stats?${params}`,
                `pregame:risp-season:${playerId}:${season}`
            ).catch(() => null);
            return payload?.stats?.[0]?.splits?.[0]?.stat ?? null;
        }));
        const totals = splits.filter(Boolean).reduce((result, stat) => {
            result.atBats += statNumber(stat?.atBats);
            result.hits += statNumber(stat?.hits);
            return result;
        }, { atBats: 0, hits: 0 });
        return totals.atBats ? totals.hits / totals.atBats : null;
    };

    const getPlayerRispStatsBySeason = async (playerId, date, startDate) => {
        const endDate = previousDate(date);
        const firstSeason = Number(String(startDate).slice(0, 4));
        const lastSeason = Number(String(endDate).slice(0, 4));
        if (!Number.isFinite(firstSeason) || !Number.isFinite(lastSeason)) return new Map();
        const seasons = Array.from(
            { length: Math.max(0, lastSeason - firstSeason + 1) },
            (_value, index) => firstSeason + index
        );
        const entries = await Promise.all(seasons.map(async (season) => {
            const params = new URLSearchParams({
                stats: "statSplits",
                group: "hitting",
                gameType: "R",
                sitCodes: "risp",
                season: String(season)
            });
            const payload = await fetchJson(
                `${API_ROOT}/v1/people/${playerId}/stats?${params}`,
                `pregame:risp-season:${playerId}:${season}`
            ).catch(() => null);
            const stats = (payload?.stats ?? []).flatMap((entry) => entry?.splits ?? []);
            const atBats = stats.reduce((sum, split) => sum + statNumber(split?.stat?.atBats), 0);
            const hits = stats.reduce((sum, split) => sum + statNumber(split?.stat?.hits), 0);
            return [season, stats.length ? { atBats, hits } : null];
        }));
        return new Map(entries.filter(([_season, stats]) => stats));
    };

    const HITTING_TOTAL_FIELDS = [
        "gamesPlayed", "atBats", "hits", "homeRuns", "rbi", "stolenBases",
        "doubles", "triples", "baseOnBalls", "hitByPitch", "strikeOuts",
        "sacBunts", "sacFlies", "totalBases"
    ];

    const aggregateOfficialHittingSplits = (splits) => {
        if (!splits.length) return null;
        if (splits.length === 1) return { ...splits[0].stat };
        const totals = {};
        HITTING_TOTAL_FIELDS.forEach((field) => {
            totals[field] = splits.reduce(
                (sum, split) => sum + statNumber(split?.stat?.[field]),
                0
            );
        });
        totals.avg = totals.atBats ? totals.hits / totals.atBats : 0;
        const derivedTotalBases = totals.hits + totals.doubles +
            (2 * totals.triples) + (3 * totals.homeRuns);
        totals.slg = totals.atBats
            ? (totals.totalBases || derivedTotalBases) / totals.atBats
            : 0;
        return totals;
    };

    const getPlayerYearByYearBatting = async (playerId) => {
        const params = new URLSearchParams({
            stats: "yearByYear",
            group: "hitting",
            gameType: "R",
            sportIds: "1"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/stats?${params}`,
            `pregame:year-by-year-hitting:${playerId}`
        );
        const bySeason = new Map();
        (payload?.stats ?? []).flatMap((entry) => entry?.splits ?? []).forEach((split) => {
            const season = Number(split?.season);
            if (!Number.isFinite(season) || !split?.stat) return;
            if (!bySeason.has(season)) bySeason.set(season, []);
            bySeason.get(season).push(split);
        });
        return new Map([...bySeason.entries()]
            .map(([season, splits]) => [season, aggregateOfficialHittingSplits(splits)]));
    };

    const PITCHING_TOTAL_FIELDS = [
        "gamesPlayed", "gamesStarted", "wins", "losses", "completeGames",
        "shutouts", "saves", "runs", "earnedRuns", "homeRuns",
        "baseOnBalls", "hitBatsmen", "strikeOuts", "hits"
    ];

    const aggregateOfficialPitchingSplits = (splits) => {
        if (!splits.length) return null;
        if (splits.length === 1) return { ...splits[0].stat };
        const totals = { outs: 0 };
        PITCHING_TOTAL_FIELDS.forEach((field) => {
            totals[field] = splits.reduce(
                (sum, split) => sum + statNumber(split?.stat?.[field]),
                0
            );
        });
        totals.outs = splits.reduce(
            (sum, split) => sum + inningsToOuts(split?.stat?.inningsPitched),
            0
        );
        totals.inningsPitched = formatInnings(totals.outs);
        totals.era = totals.outs ? (totals.earnedRuns * 27) / totals.outs : 0;
        totals.whip = totals.outs
            ? ((totals.hits + totals.baseOnBalls) * 3) / totals.outs
            : 0;
        return totals;
    };

    const getPlayerYearByYearPitching = async (playerId) => {
        const params = new URLSearchParams({
            stats: "yearByYear",
            group: "pitching",
            gameType: "R",
            sportIds: "1"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/stats?${params}`,
            `pregame:year-by-year-pitching:${playerId}`
        );
        const bySeason = new Map();
        (payload?.stats ?? []).flatMap((entry) => entry?.splits ?? [])
            .filter((split) => Number(split?.sport?.id) === 1)
            .forEach((split) => {
                const season = Number(split?.season);
                if (!Number.isFinite(season) || !split?.stat) return;
                if (!bySeason.has(season)) bySeason.set(season, []);
                bySeason.get(season).push(split);
            });
        return new Map([...bySeason.entries()]
            .map(([season, splits]) => [season, aggregateOfficialPitchingSplits(splits)]));
    };

    const getPlayerYearByYearErrors = async (playerId) => {
        const params = new URLSearchParams({
            stats: "yearByYear",
            group: "fielding",
            gameType: "R",
            sportIds: "1"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/stats?${params}`,
            `pregame:year-by-year-fielding-v2:${playerId}`
        ).catch(() => null);
        const bySeason = new Map();
        (payload?.stats ?? []).flatMap((entry) => entry?.splits ?? [])
            .filter((split) => Number(split?.sport?.id) === 1)
            .forEach((split) => {
            const season = Number(split?.season);
            if (!Number.isFinite(season) || split?.stat?.errors == null) return;
            bySeason.set(season, (bySeason.get(season) ?? 0) + statNumber(split.stat.errors));
        });
        return bySeason;
    };

    const getPlayerFieldingErrorsBeforeDate = async (playerId, season, date) => {
        const endDate = previousDate(date);
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/stats?stats=byDateRange&group=fielding&gameType=R` +
            `&sportIds=1&startDate=${season}-01-01&endDate=${endDate}`,
            `pregame:fielding-before-v2:${playerId}:${season}:${date}`
        ).catch(() => null);
        const splits = (payload?.stats ?? []).flatMap((entry) => entry?.splits ?? [])
            .filter((split) => Number(split?.sport?.id) === 1 && split?.stat?.errors != null);
        return splits.length
            ? splits.reduce((sum, split) => sum + statNumber(split.stat.errors), 0)
            : null;
    };

    const getPlayerCareer = async (person, group, date) => {
        const debut = String(person?.mlbDebutDate ?? "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(debut)) return null;
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${person.id}/stats?stats=byDateRange&group=${group}` +
            `&gameType=R&sportIds=1&startDate=${debut}&endDate=${date}`,
            `pregame:career-mlb-total-v2:${person.id}:${group}:${date}`
        );
        const splits = (payload?.stats ?? []).flatMap((entry) => entry?.splits ?? []);
        const mlbTotal = splits.find((split) =>
            !split?.team && Number(split?.sport?.id) === 0
        );
        if (mlbTotal?.stat) return mlbTotal.stat;

        const additiveFields = group === "pitching"
            ? PITCHING_TOTAL_FIELDS
            : [
                "gamesPlayed", "atBats", "hits", "homeRuns", "rbi", "stolenBases",
                "doubles", "triples", "baseOnBalls", "hitByPitch", "strikeOuts",
                "sacBunts", "sacFlies", "totalBases"
            ];
        const teamSplits = splits.filter((split) =>
            Number(split?.sport?.id) === 1 && Boolean(split?.team?.id)
        );
        if (!teamSplits.length) return null;
        const totals = teamSplits.reduce((result, split) => {
            additiveFields.forEach((field) => {
                result[field] = (result[field] ?? 0) + statNumber(split?.stat?.[field]);
            });
            return result;
        }, {});
        if (group === "hitting") {
            totals.avg = totals.atBats ? totals.hits / totals.atBats : 0;
            const derivedTotalBases = totals.hits + totals.doubles +
                (2 * totals.triples) + (3 * totals.homeRuns);
            totals.slg = totals.atBats
                ? (totals.totalBases || derivedTotalBases) / totals.atBats
                : 0;
        } else {
            const outs = teamSplits.reduce(
                (sum, split) => sum + inningsToOuts(split?.stat?.inningsPitched),
                0
            );
            totals.inningsPitched = formatInnings(outs);
            totals.era = outs ? (totals.earnedRuns * 27) / outs : 0;
            totals.whip = outs
                ? ((totals.hits + totals.baseOnBalls) * 3) / outs
                : 0;
        }
        return totals;
    };

    const collectArticles = (content) => {
        const articles = [];
        const seen = new Set();
        const visit = (value) => {
            if (!value || typeof value !== "object") return;
            if (Array.isArray(value)) {
                value.forEach(visit);
                return;
            }
            if (value.type === "article" && value.headline && value.slug) {
                const supplied = String(value.url ?? "");
                let url = "";
                for (const candidate of [supplied, `/news/${value.slug}`]) {
                    try {
                        const parsed = new URL(candidate, "https://www.mlb.com");
                        if (parsed.protocol === "https:" &&
                            (parsed.hostname === "mlb.com" || parsed.hostname.endsWith(".mlb.com"))) {
                            url = parsed.href;
                            break;
                        }
                    } catch (_error) {
                        // Try the canonical MLB.com news slug next.
                    }
                }
                if (url && !seen.has(url)) {
                    seen.add(url);
                    articles.push({ ...value, url });
                }
            }
            Object.values(value).forEach(visit);
        };
        visit(content?.editorial);
        return articles.sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
    };

    const getGameArticles = async (gamePk) => {
        const payload = await fetchJson(
            `${API_ROOT}/v1/game/${gamePk}/content`,
            `pregame:content:${gamePk}`
        ).catch(() => null);
        return collectArticles(payload);
    };

    const articleMlbDate = (article) => {
        const value = String(article?.contentDate ?? article?.date ?? "");
        if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
        const timestamp = new Date(value);
        if (!Number.isFinite(timestamp.getTime())) return "";
        const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: "America/New_York",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).formatToParts(timestamp);
        const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
        return `${values.year}-${values.month}-${values.day}`;
    };

    const relevantLatestNews = (teams, rosterEntries, date, gamePk) => {
        const teamIds = new Set(teams.map((team) => Number(team?.id)).filter(Boolean));
        const playerIds = new Set(
            rosterEntries.map((entry) => Number(entry?.person?.id ?? entry?.personId)).filter(Boolean)
        );
        return (window.MLB_LATEST_NEWS ?? []).filter((article) => {
            const isRelevant = article.teamIds?.some((id) => teamIds.has(Number(id))) ||
                article.playerIds?.some((id) => playerIds.has(Number(id)));
            if (!isRelevant) return false;
            const taggedGames = (article.gamePks ?? []).map(Number).filter(Number.isFinite);
            if (taggedGames.length) return taggedGames.includes(Number(gamePk));
            return articleMlbDate(article) === date;
        }).sort((a, b) => String(b.contentDate).localeCompare(String(a.contentDate)));
    };

    const mergeOfficialArticles = (...groups) => {
        const seen = new Set();
        return groups.flat().filter((article) => {
            const key = String(article?.url ?? article?.slug ?? "");
            if (!key || seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    };

    const getRecentTeamTransactions = async (teams, date) => {
        const teamIds = teams.map((team) => Number(team?.id)).filter(Boolean);
        if (!teamIds.length) return [];
        let startDate = date;
        for (let count = 0; count < 3; count += 1) startDate = previousDate(startDate);
        const params = new URLSearchParams({
            teamId: teamIds.join(","),
            startDate,
            endDate: date
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/transactions?${params}`,
            `pregame:transactions:${teamIds.sort((a, b) => a - b).join("-")}:${startDate}:${date}`
        ).catch(() => null);
        const seen = new Set();
        return (payload?.transactions ?? []).flatMap((transaction) => {
            const identity = `${transaction?.id ?? ""}:${transaction?.description ?? ""}`;
            if (seen.has(identity)) return [];
            seen.add(identity);
            const person = transaction?.person ?? {};
            const relevantTeam = teams.find((team) =>
                Number(team?.id) === Number(transaction?.toTeam?.id) ||
                Number(team?.id) === Number(transaction?.fromTeam?.id)
            );
            const code = teamCode(relevantTeam);
            const description = String(transaction?.description ?? "");
            const typeCode = String(transaction?.typeCode ?? "").toUpperCase();
            let action = "ロースター異動";
            if (typeCode === "TR") action = "トレード";
            else if (/injured list/i.test(description)) {
                const days = description.match(/(\d+)-day injured list/i)?.[1];
                action = `${days ? `${days}日間` : ""}IL入り`;
            } else if (typeCode === "CU") action = "メジャー昇格";
            else if (typeCode === "OPT") action = "マイナー降格";
            else if (typeCode === "ASG" && /rehab/i.test(description)) action = "リハビリ出場開始";
            else if (typeCode === "OUT") action = "アウトライト";
            else if (/designated for assignment/i.test(description)) action = "DFA";
            else if (/signed/i.test(description)) action = "契約";
            const transactionDate = String(transaction?.effectiveDate ?? transaction?.date ?? date);
            const headline = `${compactDate(transactionDate)}　${code}　` +
                `${person?.id ? playerName(person) : "球団発表"}　${action}`;
            return [{
                headline,
                date: transactionDate,
                url: `https://www.mlb.com/transactions?date=${transactionDate}`,
                officialTransaction: true,
                personId: Number(person?.id) || null,
                personDisplayName: person?.id ? playerName(person) : "球団発表",
                teamDisplayCode: code,
                action
            }];
        }).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    };

    const translateInjuryReason = (description) => {
        const reason = String(description ?? "").split(/injured list\.\s*/i)[1] ?? "";
        if (!reason) return "";
        const replacements = [
            [/right shoulder/gi, "右肩"], [/left shoulder/gi, "左肩"],
            [/right elbow/gi, "右肘"], [/left elbow/gi, "左肘"],
            [/right forearm/gi, "右前腕"], [/left forearm/gi, "左前腕"],
            [/right wrist/gi, "右手首"], [/left wrist/gi, "左手首"],
            [/right hand/gi, "右手"], [/left hand/gi, "左手"],
            [/right hamstring/gi, "右ハムストリング"], [/left hamstring/gi, "左ハムストリング"],
            [/right knee/gi, "右膝"], [/left knee/gi, "左膝"],
            [/right ankle/gi, "右足首"], [/left ankle/gi, "左足首"],
            [/right foot/gi, "右足"], [/left foot/gi, "左足"],
            [/lower back/gi, "腰"], [/back/gi, "背中"],
            [/groin/gi, "鼠径部"], [/calf/gi, "ふくらはぎ"],
            [/oblique/gi, "脇腹"], [/abdominal/gi, "腹部"],
            [/inflammation/gi, "炎症"], [/tendinitis/gi, "腱炎"],
            [/strain/gi, "筋損傷"], [/sprain/gi, "捻挫"],
            [/soreness/gi, "痛み"], [/tightness/gi, "張り"],
            [/fracture/gi, "骨折"], [/contusion/gi, "打撲"]
        ];
        let translated = reason.replace(/\.$/, "");
        replacements.forEach(([pattern, value]) => { translated = translated.replace(pattern, value); });
        return /[a-z]{4,}/i.test(translated) ? "" : translated;
    };

    const getTeamInjuryReports = async (teams, date) => {
        const teamIds = teams.map((team) => Number(team?.id)).filter(Boolean);
        if (!teamIds.length) return [];
        const season = date.slice(0, 4);
        const params = new URLSearchParams({
            teamId: teamIds.join(","),
            startDate: `${season}-01-01`,
            endDate: date
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/transactions?${params}`,
            `pregame:injury-history:${teamIds.sort((a, b) => a - b).join("-")}:${date}`
        ).catch(() => null);
        const statusByPlayer = new Map();
        (payload?.transactions ?? []).sort((a, b) =>
            String(a?.effectiveDate ?? a?.date ?? "").localeCompare(
                String(b?.effectiveDate ?? b?.date ?? "")
            )
        ).forEach((transaction) => {
            const playerId = Number(transaction?.person?.id);
            if (!playerId) return;
            const description = String(transaction?.description ?? "");
            const eventDate = String(transaction?.effectiveDate ?? transaction?.date ?? date);
            if (/placed .* on the (?:\d+-day )?injured list/i.test(description) ||
                /transferred .* to the \d+-day injured list/i.test(description)) {
                const days = description.match(/(\d+)-day injured list/i)?.[1];
                const relevantTeam = teams.find((team) =>
                    Number(team?.id) === Number(transaction?.toTeam?.id) ||
                    Number(team?.id) === Number(transaction?.fromTeam?.id)
                );
                statusByPlayer.set(playerId, {
                    person: transaction.person,
                    team: relevantTeam,
                    eventDate,
                    status: `${days ? `${days}日間` : ""}IL`,
                    reason: translateInjuryReason(description)
                });
                return;
            }
            if (/rehab assignment/i.test(description) && statusByPlayer.has(playerId)) {
                statusByPlayer.get(playerId).status = "リハビリ出場中";
                statusByPlayer.get(playerId).eventDate = eventDate;
                return;
            }
            if (/reinstated|activated .* from the .*injured list/i.test(description)) {
                statusByPlayer.delete(playerId);
            }
        });
        return [...statusByPlayer.values()].map((injury) => ({
            headline: `${teamCode(injury.team)}　${playerName(injury.person)}　${injury.status}` +
                (injury.reason ? `（${injury.reason}）` : ""),
            date: injury.eventDate,
            url: "https://www.mlb.com/injury-report",
            officialInjury: true
        }));
    };

    const articleHasPlayer = (article, playerId) => (article?.keywordsAll ?? []).some((keyword) => {
        const value = String(keyword?.value ?? "");
        return (keyword?.type === "player" && value === `playerid-${playerId}`) ||
            (keyword?.type === "player_id" && value === String(playerId));
    });

    const articleHasTeam = (article, teamId) => (article?.keywordsAll ?? []).some((keyword) => {
        const value = String(keyword?.value ?? "");
        return keyword?.type === "team" && value === `teamid-${teamId}`;
    });

    const statNumber = (value) => Number(value) || 0;

    const inningsToOuts = (value) => {
        const [whole, partial = "0"] = String(value ?? "0").split(".");
        return statNumber(whole) * 3 + Math.min(2, statNumber(partial));
    };

    const formatInnings = (outs) => `${Math.floor(outs / 3)}.${outs % 3}`;

    const aggregateHitting = (splits) => {
        const totals = splits.reduce((sum, split) => {
            const stat = split?.stat ?? {};
            ["atBats", "hits", "homeRuns", "rbi", "runs", "stolenBases", "baseOnBalls", "hitByPitch", "sacFlies", "totalBases"]
                .forEach((field) => { sum[field] += statNumber(stat[field]); });
            return sum;
        }, { atBats: 0, hits: 0, homeRuns: 0, rbi: 0, runs: 0, stolenBases: 0, baseOnBalls: 0, hitByPitch: 0, sacFlies: 0, totalBases: 0 });
        const avg = totals.atBats ? totals.hits / totals.atBats : 0;
        const obpDenominator = totals.atBats + totals.baseOnBalls + totals.hitByPitch + totals.sacFlies;
        const obp = obpDenominator
            ? (totals.hits + totals.baseOnBalls + totals.hitByPitch) / obpDenominator
            : 0;
        const slg = totals.atBats ? totals.totalBases / totals.atBats : 0;
        return { ...totals, avg, ops: obp + slg };
    };

    const aggregatePitching = (splits) => {
        const totals = splits.reduce((sum, split) => {
            const stat = split?.stat ?? {};
            sum.outs += inningsToOuts(stat.inningsPitched);
            ["runs", "earnedRuns", "strikeOuts", "baseOnBalls", "hits", "wins", "losses", "saves"]
                .forEach((field) => { sum[field] += statNumber(stat[field]); });
            return sum;
        }, { outs: 0, runs: 0, earnedRuns: 0, strikeOuts: 0, baseOnBalls: 0, hits: 0, wins: 0, losses: 0, saves: 0 });
        return {
            ...totals,
            innings: formatInnings(totals.outs),
            era: totals.outs ? totals.earnedRuns * 27 / totals.outs : 0
        };
    };

    const getHittingStreaks = (splits) => {
        const ordered = [...splits].sort((a, b) => String(a.date).localeCompare(String(b.date)));
        const createStreak = () => ({ count: 0, startDate: "", endDate: "", noPlateAppearanceGames: [] });
        const streaks = {
            hits: createStreak(),
            onBase: createStreak(),
            rbi: createStreak()
        };
        const updateStreak = (streak, succeeded, date) => {
            if (!succeeded) {
                Object.assign(streak, createStreak());
                return;
            }
            if (!streak.count) streak.startDate = date;
            streak.count += 1;
            streak.endDate = date;
        };
        ordered.forEach((split) => {
            const stat = split?.stat ?? {};
            const pa = statNumber(stat.plateAppearances) ||
                statNumber(stat.atBats) + statNumber(stat.baseOnBalls) + statNumber(stat.hitByPitch);
            if (!pa) {
                if (statNumber(stat.gamesPlayed) > 0) {
                    Object.values(streaks).forEach((streak) => {
                        if (!streak.count) return;
                        streak.noPlateAppearanceGames.push({
                            date: String(split?.date ?? ""),
                            fieldingOnly: Array.isArray(split?.positionsPlayed) && split.positionsPlayed.length > 0
                        });
                    });
                }
                return;
            }
            const date = String(split?.date ?? "");
            updateStreak(streaks.hits, statNumber(stat.hits) > 0, date);
            updateStreak(
                streaks.onBase,
                statNumber(stat.hits) + statNumber(stat.baseOnBalls) + statNumber(stat.hitByPitch) > 0,
                date
            );
            updateStreak(streaks.rbi, statNumber(stat.rbi) > 0, date);
        });
        return streaks;
    };

    const gamePlateAppearances = (stat) => statNumber(stat?.plateAppearances) ||
        statNumber(stat?.atBats) +
        statNumber(stat?.baseOnBalls) +
        statNumber(stat?.hitByPitch) +
        statNumber(stat?.sacFlies) +
        statNumber(stat?.sacBunts) +
        statNumber(stat?.catcherInterferences);

    const getTrailingHitlessPlateAppearances = async (splits, playerId) => {
        const ordered = [...splits]
            .filter((split) => gamePlateAppearances(split?.stat) > 0)
            .sort((left, right) =>
                String(right?.date ?? "").localeCompare(String(left?.date ?? "")) ||
                statNumber(right?.game?.gamePk) - statNumber(left?.game?.gamePk)
            );
        let count = 0;
        let startDate = "";
        let endDate = String(ordered[0]?.date ?? "");

        for (const split of ordered) {
            const stat = split?.stat ?? {};
            const plateAppearances = gamePlateAppearances(stat);
            const date = String(split?.date ?? "");
            if (statNumber(stat.hits) === 0) {
                count += plateAppearances;
                startDate = date;
                continue;
            }

            // Even if the hit came in the first plate appearance, this game cannot
            // lift the current run to 10. Avoid an unnecessary play-by-play request.
            if (count + Math.max(0, plateAppearances - 1) < 10) break;
            const gamePk = Number(split?.game?.gamePk);
            if (!gamePk) break;
            const payload = await fetchJson(
                `${API_ROOT}/v1/game/${gamePk}/playByPlay`,
                `pregame:play-by-play:${gamePk}`
            ).catch(() => null);
            const appearances = (payload?.allPlays ?? []).filter((play) =>
                Number(play?.matchup?.batter?.id) === Number(playerId)
            );
            let trailing = 0;
            for (let index = appearances.length - 1; index >= 0; index -= 1) {
                const result = appearances[index]?.result ?? {};
                const hit = result.isHit === true ||
                    ["single", "double", "triple", "home_run"].includes(String(result.eventType ?? ""));
                if (hit) break;
                trailing += 1;
            }
            if (trailing) {
                count += trailing;
                startDate = date;
            }
            break;
        }

        return count >= 10 ? { count, startDate, endDate } : null;
    };

    const formatHittingStreak = (streak, label) => {
        const period = streak.startDate
            ? ` ${compactDate(streak.startDate)}〜`
            : "";
        const annotationDates = new Map();
        streak.noPlateAppearanceGames
            .filter((game) => game.date >= streak.startDate && game.date <= streak.endDate)
            .forEach((game) => {
                const annotation = game.fieldingOnly ? "守備のみ出場" : "打席なし";
                if (!annotationDates.has(annotation)) annotationDates.set(annotation, new Set());
                annotationDates.get(annotation).add(compactDate(game.date));
            });
        const annotations = [...annotationDates.entries()].map(([annotation, dates]) =>
            `${[...dates].join("、")}は${annotation}`
        );
        return `${streak.count}試合連続${label}${period}` +
            (annotations.length ? `（${annotations.join("、")}）` : "");
    };

    const getQualityStartStreak = (splits) => {
        const starts = [...splits]
            .filter((split) => statNumber(split?.stat?.gamesStarted) > 0)
            .sort((a, b) => String(a.date).localeCompare(String(b.date)));
        let streak = 0;
        for (let index = starts.length - 1; index >= 0; index -= 1) {
            const stat = starts[index]?.stat ?? {};
            const isQualityStart = inningsToOuts(stat.inningsPitched) >= 18 &&
                statNumber(stat.earnedRuns) <= 3;
            if (!isQualityStart) break;
            streak += 1;
        }
        return streak;
    };

    const getPitchingScorelessStreak = (splits) => {
        const appearances = [...splits]
            .filter((split) => inningsToOuts(split?.stat?.inningsPitched) > 0)
            .sort((left, right) => String(right?.date ?? "").localeCompare(String(left?.date ?? "")));
        if (!appearances.length) return null;

        const starts = appearances.filter((split) => statNumber(split?.stat?.gamesStarted) > 0).length;
        const reliefAppearances = appearances.length - starts;
        const starterRole = starts > reliefAppearances ||
            (starts === reliefAppearances && statNumber(appearances[0]?.stat?.gamesStarted) > 0);
        let games = 0;
        let outs = 0;
        let startDate = "";
        for (const appearance of appearances) {
            const stat = appearance?.stat ?? {};
            if (stat.runs == null || statNumber(stat.runs) > 0) break;
            games += 1;
            outs += inningsToOuts(stat.inningsPitched);
            startDate = String(appearance?.date ?? "").slice(0, 10);
        }
        const period = startDate ? `（${compactDate(startDate)}〜）` : "";
        if (starterRole && outs >= 27) {
            const innings = outs % 3 === 0 ? String(outs / 3) : formatInnings(outs);
            return { text: `${innings}回連続無失点${period}`, value: outs };
        }
        if (!starterRole && games >= 3) {
            return { text: `${games}試合連続無失点${period}`, value: games * 3 };
        }
        return null;
    };

    const remainingMilestones = (career, group) => {
        if (!career) return [];
        const definitions = group === "pitching"
            ? [
                ["wins", "勝", [50, 100, 150, 200, 250, 300]],
                ["strikeOuts", "奪三振", [500, 1000, 1500, 2000, 2500, 3000]],
                ["gamesPlayed", "登板", [100, 250, 500, 750, 1000]],
                ["saves", "セーブ", [50, 100, 150, 200, 250, 300, 400, 500]]
            ]
            : [
                ["hits", "安打", [500, 1000, 1500, 2000, 2500, 3000]],
                ["homeRuns", "本塁打", [100, 200, 300, 400, 500, 600, 700]],
                ["rbi", "打点", [500, 1000, 1500, 2000]],
                ["stolenBases", "盗塁", [100, 200, 300, 400, 500]]
            ];
        return definitions.flatMap(([field, label, marks]) => {
            const total = statNumber(career[field]);
            const next = marks.find((mark) => mark > total);
            const remaining = next ? next - total : 0;
            return remaining >= 1 && remaining <= 5
                ? [`通算${next}${label}まであと${remaining}`]
                : [];
        });
    };

    const getAllTimeStrikeoutCountdown = async (career, playerId) => {
        const total = Number(career?.strikeOuts);
        if (!Number.isFinite(total)) return null;

        const params = new URLSearchParams({
            leaderCategories: "strikeouts",
            statGroup: "pitching",
            statType: "career",
            sportId: "1",
            limit: "15"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/stats/leaders?${params}`,
            "pregame:all-time-pitching-strikeout-leaders"
        ).catch(() => null);
        const leaders = (payload?.leagueLeaders?.[0]?.leaders ?? [])
            .map((leader) => ({
                rank: Number(leader?.rank),
                playerId: Number(leader?.person?.id),
                value: Number(leader?.value)
            }))
            .filter((leader) =>
                Number.isFinite(leader.rank) && Number.isFinite(leader.value)
            );
        if (!leaders.length) return null;

        const officialPlayer = leaders.find((leader) => leader.playerId === Number(playerId));
        let targetRank;
        let targetValue;

        // When reopening the pregame page for the game in which the rank was
        // reached, the live all-time list can already contain the postgame total.
        if (officialPlayer?.rank <= 10 && officialPlayer.value > total) {
            targetRank = officialPlayer.rank;
            targetValue = officialPlayer.value;
        } else if (officialPlayer?.rank <= 10) {
            const nextRank = officialPlayer.rank - 1;
            const nextLeader = leaders.find((leader) => leader.rank === nextRank);
            if (!nextLeader) return null;
            targetRank = nextRank;
            targetValue = nextLeader.value + 1;
        } else {
            const tenth = leaders.find((leader) => leader.rank === 10);
            if (!tenth) return null;
            targetRank = 10;
            targetValue = tenth.value + 1;
        }

        const remaining = targetValue - total;
        return remaining >= 1 && remaining <= 5
            ? `MLB歴代${targetRank}位となる${targetValue}奪三振まであと${remaining}`
            : null;
    };

    const setLoading = (loading) => {
        dom.loading.hidden = !loading;
    };

    const syncDateControl = (date) => {
        const normalizedDate = String(date ?? "").slice(0, 10);
        if (dom.dateInput) dom.dateInput.value = normalizedDate;
        if (dom.mobileDateDisplay) {
            dom.mobileDateDisplay.textContent = normalizedDate.replaceAll("-", "/");
        }
    };

    const setHeader = (title, subtitle) => {
        dom.title.parentElement?.classList.remove("pregame-matchup-title-block");
        dom.title.className = "";
        dom.title.textContent = title;
        dom.subtitle.className = "";
        dom.subtitle.textContent = subtitle;
    };

    const clearGlobalEvents = () => {
        if (!dom.globalEvents) return;
        dom.globalEvents.hidden = true;
        dom.globalEvents.replaceChildren();
    };

    const renderGlobalEvents = (date) => {
        if (!dom.globalEvents) return;
        const events = window.MLBGlobalEvents?.forDate?.(date) ?? [];
        dom.globalEvents.replaceChildren();
        dom.globalEvents.hidden = events.length === 0;
        events.forEach((event) => {
            const wrapper = el("details", "pregame-global-event");
            const summary = el("summary", "pregame-global-event-summary");
            summary.append(
                el("strong", "pregame-global-event-name", event.nameJa),
                el("small", "pregame-global-event-short", event.summaryJa)
            );
            const panel = el("div", "pregame-global-event-panel");
            panel.append(el("strong", "pregame-global-event-panel-title", event.nameJa));
            const details = el("ul", "pregame-global-event-details");
            event.detailsJa.forEach((detail) => details.append(el("li", "", detail)));
            const source = el("a", "pregame-global-event-source", "MLB公式情報");
            source.href = event.officialUrl;
            source.target = "_blank";
            source.rel = "noopener noreferrer";
            panel.append(details, source);
            wrapper.append(summary, panel);
            wrapper.addEventListener("toggle", () => {
                if (!wrapper.open) return;
                dom.globalEvents.querySelectorAll("details[open]").forEach((detailsNode) => {
                    if (detailsNode !== wrapper) detailsNode.open = false;
                });
            });
            dom.globalEvents.append(wrapper);
        });
    };

    const setPlayerHeader = (person, team, date) => {
        dom.title.parentElement?.classList.remove("pregame-matchup-title-block");
        dom.title.className = "";
        const name = playerName(person);
        if (person?.id) {
            const link = el("a", "pregame-player-title-link", name);
            link.href = `https://www.mlb.com/player/${person.id}`;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            dom.title.replaceChildren(link);
        } else {
            dom.title.textContent = name;
        }
        dom.subtitle.textContent = `${teamCode(team)} / ${formatDate(date)} 試合前時点`;
    };

    const divisionJapaneseLabel = (division) => ({
        "American League East": "アメリカンリーグ東部地区",
        "American League Central": "アメリカンリーグ中部地区",
        "American League West": "アメリカンリーグ西部地区",
        "National League East": "ナショナルリーグ東部地区",
        "National League Central": "ナショナルリーグ中部地区",
        "National League West": "ナショナルリーグ西部地区"
    })[String(division ?? "")] ?? String(division ?? "所属地区未確定");

    const getStandingsSnapshot = async (date) => {
        let standingsDate = previousDate(date);
        const season = date.slice(0, 4);
        let payload = null;
        for (let attempt = 0; attempt < 7; attempt += 1) {
            const params = new URLSearchParams({
                leagueId: "103,104",
                season,
                standingsTypes: "regularSeason",
                date: standingsDate,
                hydrate: "division,team,league"
            });
            payload = await fetchJson(
                `${API_ROOT}/v1/standings?${params}`,
                `pregame:standings:${standingsDate}`
            ).catch(() => null);
            if ((payload?.records ?? []).some((record) => (record?.teamRecords ?? []).length > 0)) break;
            standingsDate = previousDate(standingsDate);
        }
        if (
            date >= `${season}-10-01` &&
            !(payload?.records ?? []).some((record) => (record?.teamRecords ?? []).length > 0)
        ) {
            const finalParams = new URLSearchParams({
                leagueId: "103,104",
                season,
                standingsTypes: "regularSeason",
                hydrate: "division,team,league"
            });
            payload = await fetchJson(
                `${API_ROOT}/v1/standings?${finalParams}`,
                `pregame:standings:${season}:final`
            ).catch(() => null);
        }
        const standings = new Map();
        (payload?.records ?? []).forEach((record) => {
            const divisionTeams = record?.teamRecords ?? [];
            const secondPlace = divisionTeams.find((teamRecord) =>
                Number.parseInt(teamRecord?.divisionRank, 10) === 2
            ) ?? divisionTeams[1] ?? null;
            divisionTeams.forEach((teamRecord) => {
                standings.set(Number(teamRecord?.team?.id), {
                    team: teamRecord?.team ?? null,
                    division: divisionJapaneseLabel(record?.division?.name ?? teamRecord?.team?.division?.name),
                    rank: Number.parseInt(teamRecord?.divisionRank, 10),
                    wins: Number.parseInt(teamRecord?.wins, 10),
                    losses: Number.parseInt(teamRecord?.losses, 10),
                    winningPercentage: Number.parseFloat(teamRecord?.winningPercentage),
                    leagueRank: Number.parseInt(teamRecord?.leagueRank, 10),
                    leagueCode: Number(record?.division?.league?.id ?? teamRecord?.team?.league?.id) === 104
                        ? "NL"
                        : "AL",
                    wildCardRank: Number.parseInt(teamRecord?.wildCardRank, 10),
                    clinchIndicator: String(teamRecord?.clinchIndicator ?? "").trim(),
                    officialDivisionMagic: /^\d+$/.test(String(teamRecord?.magicNumber ?? "").trim())
                        ? Number.parseInt(teamRecord.magicNumber, 10)
                        : null,
                    eliminationNumber: String(teamRecord?.eliminationNumber ?? "").trim(),
                    wildCardEliminationNumber: String(teamRecord?.wildCardEliminationNumber ?? "").trim(),
                    divisionLeader: teamRecord?.divisionLeader === true ||
                        Number.parseInt(teamRecord?.divisionRank, 10) === 1,
                    secondPlaceTeam: secondPlace?.team ?? null,
                    secondPlaceGamesBack: secondPlace?.divisionGamesBack ?? secondPlace?.gamesBack ?? null
                });
            });
        });
        return standings;
    };

    const getPostseasonDisplayWindow = async (season) => {
        const params = new URLSearchParams({
            sportId: "1",
            season: String(season),
            gameTypes: "F,D,L,W",
            hydrate: "seriesStatus"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/schedule?${params}`,
            `pregame:postseason-window:${season}`
        ).catch(() => null);
        const games = (payload?.dates ?? [])
            .flatMap((entry) => entry?.games ?? [])
            .filter((game) => String(game?.officialDate ?? ""));
        if (!games.length) return null;

        const postseasonStartDate = games
            .map((game) => String(game.officialDate))
            .sort()[0];
        const worldSeriesGames = games.filter((game) => String(game?.gameType ?? "") === "W");
        if (!worldSeriesGames.length) return null;
        const completedWorldSeries = worldSeriesGames
            .filter((game) => isFinal(game) && game?.seriesStatus?.isOver === true)
            .sort((left, right) => String(left.officialDate).localeCompare(String(right.officialDate)))
            .at(-1);
        const scheduledWorldSeriesEnd = worldSeriesGames
            .map((game) => String(game.officialDate))
            .sort()
            .at(-1);

        return {
            displayStartDate: `${season}-08-01`,
            postseasonStartDate,
            displayEndDate: completedWorldSeries?.officialDate ?? scheduledWorldSeriesEnd,
            worldSeriesCompleted: Boolean(completedWorldSeries)
        };
    };

    const shouldShowPostseasonPicture = (date, window) => Boolean(
        window?.displayStartDate &&
        window?.displayEndDate &&
        window.displayStartDate <= date &&
        date <= window.displayEndDate
    );

    const addDays = (date, days) => {
        const parsed = new Date(`${date}T12:00:00Z`);
        parsed.setUTCDate(parsed.getUTCDate() + days);
        return parsed.toISOString().slice(0, 10);
    };

    const addMonths = (date, months) => {
        const parsed = new Date(`${date}T12:00:00Z`);
        parsed.setUTCMonth(parsed.getUTCMonth() + months);
        return parsed.toISOString().slice(0, 10);
    };

    const getRegularSeasonStartDate = async (season) => {
        const params = new URLSearchParams({
            sportId: "1",
            season: String(season),
            gameTypes: "R"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/schedule?${params}`,
            `pregame:regular-season-start:${season}`
        ).catch(() => null);
        return (payload?.dates ?? [])
            .map((entry) => String(entry?.date ?? ""))
            .filter(Boolean)
            .sort()[0] ?? "";
    };

    const getRegularSeasonEndDate = async (season) => {
        const params = new URLSearchParams({
            sportId: "1",
            season: String(season),
            gameTypes: "R"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/schedule?${params}`,
            `pregame:regular-season-start:${season}`
        ).catch(() => null);
        return (payload?.dates ?? [])
            .map((entry) => String(entry?.date ?? ""))
            .filter(Boolean)
            .sort()
            .at(-1) ?? "";
    };

    const getUsdJpyRate = async (date) => {
        const rates = [...(window.MLB_BOJ_USD_JPY ?? [])]
            .filter((item) => Number.isFinite(Number(item.rate)));
        const entry = rates
            .filter((item) => item.date <= date)
            .sort((left, right) => right.date.localeCompare(left.date))[0] ||
            rates
                .filter((item) => item.date > date)
                .sort((left, right) => left.date.localeCompare(right.date))[0];
        if (!entry) return null;
        return {
            rate: Number(entry.rate),
            date
        };
    };

    const AL_TEAM_IDS = new Set([108, 110, 111, 114, 116, 117, 118, 133, 136, 139, 140, 141, 142, 145, 147]);
    // 2026年オフの新着契約で、選手IDと旧所属を公式履歴・球団資料で確認済みのもの。
    // Stats APIの取引履歴が欠ける場合の補完用。契約先ではなく契約直前のMLB所属を示す。
    const FREE_AGENT_VERIFIED_FORMER_TEAM_BY_PLAYER_ID = new Map([
        [671111, 108], // Sammy Peralta — Angels
        [623465, 119], // Evan Phillips — Dodgers
        [682868, 110], // Bryan Ramos — Orioles
        [671289, 115], // Tyler Freeman — Rockies
        [664129, 133], // Geoff Hartlieb — Athletics
        [691263, 137], // Esmerlin Vinicio — Giants
        [808220, 141], // Raimundo De Los Santos — Blue Jays
        [641386, 133]  // Ben Bowden — Athletics
    ]);
    const FREE_AGENT_OVERSEAS_COUNTRY_BY_PLAYER_ID = new Map([
        [805097, "Mexico"],    // Angel Hernandez — 直近はメキシコリーグから移籍
        [672712, "Venezuela"]  // Luis Palacios — 直近はベネズエラのリーグから移籍
    ]);
    const FREE_AGENT_COUNTRY_CODES = Object.freeze({
        "united states": "US", usa: "US", "dominican republic": "DO",
        venezuela: "VE", cuba: "CU", mexico: "MX", japan: "JP",
        "south korea": "KR", korea: "KR", taiwan: "TW", colombia: "CO",
        panama: "PA", nicaragua: "NI", brazil: "BR", canada: "CA",
        australia: "AU", netherlands: "NL", curacao: "CW", aruba: "AW",
        "puerto rico": "PR", bahamas: "BS", "united kingdom": "GB"
    });
    const countryFlagEmoji = (country) => {
        const code = FREE_AGENT_COUNTRY_CODES[String(country ?? "").trim().toLowerCase()];
        if (!code) return "";
        return [...code].map((letter) => String.fromCodePoint(
            0x1f1e6 + letter.charCodeAt(0) - 65
        )).join("");
    };
    const createFreeAgentCountryFlag = (country) => {
        const flag = countryFlagEmoji(country);
        if (!flag) return null;
        const node = el("span", "pregame-free-agent-country-flag", flag);
        node.setAttribute("role", "img");
        node.setAttribute("aria-label", `${country}の国旗`);
        node.title = country;
        return node;
    };
    const FREE_AGENT_OPT_OUT_CONTRACT_YEARS = new Map([
        [837227, 3]
    ]);
    const FREE_AGENT_OPT_OUT_DETAILS = new Map([
        [650633, Object.freeze({
            date: "2026-10-29",
            contractYears: 3,
            statusText: "3年契約のオプトアウト権を行使 ※残り2年5300万ドルを放棄",
            url: "https://www.mlb.com/news/michael-king-free-agent-2027"
        })]
    ]);
    const FREE_AGENT_QUALIFYING_OFFERS = new Map([
        668227, 664040, 673548, 669432, 641343, 670970, 680777, 670280
    ].map((playerId) => [playerId, Object.freeze({
        offeredDate: "2026-11-02",
        responseDeadline: "2026-11-17",
        responseDeadlineAt: "2026-11-17T16:00:00-05:00",
        url: "https://www.mlb.com/news/qualifying-offer-candidates-and-decisions-2026-27"
    })]));
    // 回答期限前でも代理人が明言した拒否方針は、正式回答と区別して表示する。
    const FREE_AGENT_QUALIFYING_OFFER_DECISIONS = new Map(
        Object.entries(window.MLB_FREE_AGENT_PROGRESS ?? {})
            .filter(([, entry]) => entry?.qualifyingOffer)
            .map(([playerId, entry]) => [Number(playerId), Object.freeze({
                date: entry.qualifyingOffer.date,
                expiresDate: entry.qualifyingOffer.expiresDate || "",
                statusText: entry.qualifyingOffer.statusText,
                url: entry.qualifyingOffer.url,
                accepted: entry.qualifyingOffer.accepted === true
            })])
    );

    const formatAgreementDate = (date) => {
        const match = String(date ?? "").match(/^\d{4}-(\d{2})-(\d{2})$/);
        return match ? `${Number(match[1])}月${Number(match[2])}日` : "";
    };

    const formatContractDollars = (tenThousands) => {
        const amount = Math.round(Number(tenThousands));
        if (!Number.isFinite(amount)) return "";
        if (amount < 10000) return `${amount}万ドル`;
        const hundredMillions = Math.floor(amount / 10000);
        const remainder = amount % 10000;
        return remainder
            ? `${hundredMillions}億${remainder}万ドル`
            : `${hundredMillions}億ドル`;
    };

    const normalizeFreeAgentName = (name) => String(name ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[.’']/g, "")
        .replace(/[^a-z0-9]+/gi, " ")
        .trim()
        .toLowerCase();

    const findFreeAgentContractTerms = (season, person) => {
        const fullName = normalizeFreeAgentName(person?.fullName);
        const contract = (window.MLB_FREE_AGENT_CONTRACTS?.[season] ?? [])
            .find((entry) => normalizeFreeAgentName(entry.name) === fullName);
        return contract ? {
            years: Number(contract.years),
            tenThousands: Number(contract.tenThousands),
            url: `https://www.fangraphs.com/roster-resource/free-agent-tracker?season=${season + 1}`
        } : null;
    };

    const createFreeAgentTeamLogo = (team, label = "") => {
        const teamLogo = el("img", "pregame-free-agent-team-logo");
        teamLogo.src = teamLogoUrl(team);
        teamLogo.alt = label || teamJapaneseName(team);
        teamLogo.loading = "lazy";
        teamLogo.decoding = "async";
        const teamId = Number(team.id);
        if (TEAM_LOGO_STRONG_CONTRAST_IDS.has(teamId)) {
            teamLogo.classList.add("pregame-matchup-logo-contrast-strong");
        } else if (TEAM_LOGO_SOLID_EDGE_IDS.has(teamId)) {
            teamLogo.classList.add("pregame-matchup-logo-edge-solid");
        } else if (TEAM_LOGO_CONTRAST_IDS.has(teamId)) {
            teamLogo.classList.add("pregame-matchup-logo-contrast");
        }
        teamLogo.addEventListener("error", () => teamLogo.remove(), { once: true });
        return teamLogo;
    };

    const parseContractTerms = (article) => {
        const source = [article?.headline, article?.summaryJa]
            .filter(Boolean).join(" ");
        const years = source.match(/(?:a |on a )?(\d{1,2})[- ]year\b/i)?.[1];
        const money = source.match(/\$([\d.]+)\s*(billion|million|[BM])\b/i);
        if (!years || !money) return null;
        const amount = Number(money[1]);
        if (!Number.isFinite(amount)) return null;
        const unit = money[2].toLowerCase();
        return {
            years: Number(years),
            tenThousands: Math.round(amount *
                (unit === "billion" || unit === "b" ? 100000 : 100))
        };
    };

    const contractDetailsAreStated = (text) =>
        /(?:\d+年|\$|ドル|円|契約金|年俸|期間と金額)/.test(String(text ?? ""));

    const npbSigningStatusText = (signing, terms) => {
        const teamName = String(signing?.teamName ?? "NPB球団");
        let text = String(signing?.statusText ?? "").trim();
        if (text) {
            if (!text.includes(teamName)) {
                text = text.startsWith("と") ? `${teamName}${text}` : `${teamName} ${text}`;
            }
        } else if (terms) {
            text = `${teamName}と${terms.years}年${formatContractDollars(terms.tenThousands)}で契約`;
        } else {
            text = `${teamName}と契約`;
        }
        return terms || contractDetailsAreStated(text)
            ? text
            : `${text} ※期間と金額は未公表`;
    };

    // 契約合意は確認済みデータだけを採用する。噂記事や「再契約が必要」の見出しから推測しない。
    const findFreeAgentAgreement = (playerId, startDate, date) => {
        const confirmed = window.MLB_FREE_AGENT_AGREEMENTS?.[Number(playerId)];
        const reported = window.MLB_FREE_AGENT_PROGRESS?.[Number(playerId)]?.agreement;
        const agreement = confirmed || (reported ? {
            teamId: reported.teamId,
            agreedDate: reported.date,
            years: reported.years,
            tenThousands: reported.tenThousands,
            url: reported.url,
            reported: true
        } : null);
        if (!agreement || startDate > agreement.agreedDate || agreement.agreedDate > date) {
            return null;
        }
        return {
            teamId: Number(agreement.teamId),
            league: agreement.league || "MLB",
            teamName: agreement.teamName || "",
            teamLogoUrl: agreement.teamLogoUrl || "",
            statusText: agreement.statusText || "",
            agreedDate: agreement.agreedDate,
            reported: Boolean(agreement.reported),
            terms: Number.isFinite(Number(agreement.years)) &&
                Number.isFinite(Number(agreement.tenThousands))
                ? {
                    years: Number(agreement.years),
                    tenThousands: Number(agreement.tenThousands)
                }
                : null,
            url: agreement.url || ""
        };
    };

    const findFreeAgentRetirement = (playerId, date) => {
        const confirmed = window.MLB_FREE_AGENT_RETIREMENTS?.[Number(playerId)];
        if (confirmed?.retiredDate <= date) return confirmed;
        return (window.MLB_LATEST_NEWS ?? [])
            .filter((article) =>
                (article?.playerIds ?? []).some((id) => Number(id) === Number(playerId)) &&
                articleMlbDate(article) <= date &&
                (article?.taxonomy ?? []).includes("retirement") &&
                /(?:\bwill retire\b|\bretires?\b|\bannounces?(?: his)? retirement\b|final (?:mlb )?(?:start|appearance).*(?:before retiring|of (?:his|their) career))/i.test(
                    String(article?.headline ?? "")
                )
            )
            .map((article) => ({
                retiredDate: articleMlbDate(article),
                url: article.url || ""
            }))
            .filter((entry) => entry.retiredDate)
            .sort((left, right) => right.retiredDate.localeCompare(left.retiredDate))[0] ?? null;
    };

    const japaneseMlbTransferDate = (player) => String(
        player?.postedDate ??
        player?.overseasFreeAgentDate ??
        player?.declaredDate ?? ""
    );

    const formatJapaneseMlbTransferDate = (date) => {
        const match = String(date ?? "").match(/^\d{4}-(\d{2})-(\d{2})$/);
        return match ? `${Number(match[1])}/${Number(match[2])}` : "";
    };

    const japaneseMlbTransferStatus = (player) => {
        if (player?.statusText) return player.statusText;
        const date = formatJapaneseMlbTransferDate(japaneseMlbTransferDate(player));
        const overseasFreeAgent = player?.transferType === "overseas-fa" ||
            Boolean(player?.overseasFreeAgentDate);
        return overseasFreeAgent
            ? `${date}海外FA権行使`
            : `${date}ポスティング申請`;
    };

    const fetchFreeAgentTransactions = async (startDate, date) => {
        const params = new URLSearchParams({ startDate, endDate: date, sportId: "1" });
        const payload = await fetchJson(
            `${API_ROOT}/v1/transactions?${params}`,
            `pregame:free-agents:${startDate}:${date}`
        ).catch(() => null);
        return payload?.transactions ?? [];
    };

    const freeAgentDeclarationFromTransaction = (transaction) => {
        const description = String(transaction?.description ?? "");
        if (/elected free agency|became a free agent/i.test(description)) {
            return { statusText: "FA選択" };
        }
        if (/declined[^.]*player option/i.test(description)) {
            return { statusText: "選手オプションを拒否" };
        }
        if (/declined[^.]*mutual option/i.test(description)) {
            return { statusText: "相互オプションを拒否" };
        }
        if (/declined[^.]*club option|club option[^.]*declined/i.test(description)) {
            return { statusText: "球団オプション終了" };
        }
        return null;
    };

    const isFreeAgentUpdateTransaction = (transaction) =>
        String(transaction?.typeCode ?? "") === "SFA" ||
        Boolean(freeAgentDeclarationFromTransaction(transaction));

    const FREE_AGENT_RECENT_STORAGE_KEY = "mlb-scorebook:free-agent-recent-updates";
    const FREE_AGENT_RECENT_DURATION_MS = 24 * 60 * 60 * 1000;

    const freeAgentTransactionKey = (transaction) => [
        transaction?.id ?? "",
        transaction?.person?.id ?? "",
        transaction?.typeCode ?? "",
        String(transaction?.date ?? transaction?.effectiveDate ?? "").slice(0, 10),
        transaction?.toTeam?.id ?? "",
        transaction?.fromTeam?.id ?? ""
    ].join(":");

    const readFreeAgentRecentSeen = () => {
        try {
            const stored = JSON.parse(localStorage.getItem(FREE_AGENT_RECENT_STORAGE_KEY) || "{}");
            return stored && typeof stored === "object" ? stored : {};
        } catch {
            return {};
        }
    };

    const writeFreeAgentRecentSeen = (seen) => {
        try {
            localStorage.setItem(FREE_AGENT_RECENT_STORAGE_KEY, JSON.stringify(seen));
        } catch {
            // Private browsing or a full storage area must not hide the FA list.
        }
    };

    const getFreeAgentNewTransactions = async (date = currentEasternDate()) => {
        const today = currentEasternDate();
        if (date !== today) return [];

        const now = Date.now();
        const transactions = (await fetchFreeAgentTransactions(shiftDate(today, -1), today))
            .filter(isFreeAgentUpdateTransaction);
        const candidatesById = new Map(
            (window.MLB_FREE_AGENT_CANDIDATES?.[Number(today.slice(0, 4))] ?? [])
                .map((candidate) => [Number(candidate.playerId), candidate])
        );
        transactions.forEach((transaction) => {
            const playerId = Number(transaction?.person?.id);
            const descriptionPosition = String(transaction?.description ?? "")
                .match(/^([A-Z0-9/]+)\s/)?.[1];
            transaction.position = descriptionPosition ||
                candidatesById.get(playerId)?.position || "";
        });
        const missingPositionTransactions = transactions.filter((transaction) =>
            !transaction.position && Number(transaction?.person?.id)
        );
        if (missingPositionTransactions.length) {
            const personIds = [...new Set(missingPositionTransactions
                .map((transaction) => Number(transaction.person.id)))];
            const peoplePayload = await fetchJson(
                `${API_ROOT}/v1/people?${new URLSearchParams({ personIds: personIds.join(",") })}`,
                `pregame:free-agent-new-positions:${today}:${personIds.join("-")}`
            ).catch(() => null);
            const peopleById = new Map((peoplePayload?.people ?? [])
                .map((person) => [Number(person.id), person]));
            missingPositionTransactions.forEach((transaction) => {
                const person = peopleById.get(Number(transaction.person.id));
                const position = String(person?.primaryPosition?.abbreviation ?? "");
                transaction.position = position === "P"
                    ? ({ L: "LHP", R: "RHP" }[person?.pitchHand?.code] || "P")
                    : position;
            });
        }
        // SFAのfromTeamは契約先を指す場合があり、旧所属としては使えない。
        // 候補者名簿と、選手IDで取得した契約日前のMLB取引履歴を照合する。
        // マイナー球団の取引を飛ばして直近のMLB球団を探す。
        // 海外リーグから来たことが確認できている選手は、球団ロゴではなく国旗を優先する。
        await Promise.all(transactions.map(async (transaction) => {
            if (String(transaction?.typeCode ?? "") !== "SFA") return;
            const playerId = Number(transaction?.person?.id);
            if (!playerId) return;
            const overseasCountry = FREE_AGENT_OVERSEAS_COUNTRY_BY_PLAYER_ID.get(playerId);
            if (overseasCountry) {
                transaction.overseasCountry = overseasCountry;
                transaction.person = { ...transaction.person, birthCountry: overseasCountry };
                return;
            }
            if (transaction?.formerTeam?.id) return;
            const verifiedFormerTeamId = FREE_AGENT_VERIFIED_FORMER_TEAM_BY_PLAYER_ID.get(playerId);
            if (verifiedFormerTeamId) {
                transaction.formerTeam = { id: verifiedFormerTeamId };
                return;
            }
            const signingDate = String(
                transaction?.effectiveDate || transaction?.date || today
            ).slice(0, 10);
            const params = new URLSearchParams({ playerId: String(playerId) });
            const history = await fetchJson(
                `${API_ROOT}/v1/transactions?${params}`,
                `pregame:free-agent-player-transactions:${playerId}`
            ).catch(() => null);
            const priorMoves = (history?.transactions ?? [])
                .filter((move) => {
                    const moveDate = String(move?.effectiveDate || move?.date || "").slice(0, 10);
                    return moveDate && moveDate < signingDate &&
                        (move?.fromTeam?.id || move?.toTeam?.id);
                })
                .sort((left, right) => String(
                    right?.effectiveDate || right?.date || ""
                ).localeCompare(String(left?.effectiveDate || left?.date || "")));
            for (const move of priorMoves) {
                const fromTeam = move?.fromTeam;
                const toTeam = move?.toTeam;
                const fromIsMlb = MLB_TEAM_IDS.has(Number(fromTeam?.id));
                const toIsMlb = MLB_TEAM_IDS.has(Number(toTeam?.id));
                // MLB球団間の移籍なら移籍先、MLB球団と傘下球団の間の移動なら
                // MLB球団側を採用する。契約先チームは候補から除外する。
                const formerTeam = toIsMlb && Number(toTeam.id) !== Number(transaction?.toTeam?.id)
                    ? toTeam
                    : fromIsMlb && Number(fromTeam.id) !== Number(transaction?.toTeam?.id)
                        ? fromTeam
                        : null;
                if (formerTeam) {
                    transaction.formerTeam = formerTeam;
                    break;
                }
            }
            if (!transaction.formerTeam?.id) {
                const season = Number(signingDate.slice(0, 4));
                const candidate = (window.MLB_FREE_AGENT_CANDIDATES?.[season] ?? [])
                    .find((entry) => Number(entry.playerId) === playerId);
                const candidateTeamId = Number(candidate?.teamId);
                if (MLB_TEAM_IDS.has(candidateTeamId) && candidateTeamId !== Number(transaction?.toTeam?.id)) {
                    transaction.formerTeam = { id: candidateTeamId };
                }
            }
        }));
        const seen = readFreeAgentRecentSeen();

        transactions.forEach((transaction) => {
            const key = freeAgentTransactionKey(transaction);
            if (!key) return;
            if (!Number.isFinite(Number(seen[key]))) seen[key] = now;
        });
        Object.entries(seen).forEach(([key, firstSeen]) => {
            if (now - Number(firstSeen) >= FREE_AGENT_RECENT_DURATION_MS) delete seen[key];
        });
        writeFreeAgentRecentSeen(seen);

        return transactions.filter((transaction) => {
            const firstSeen = Number(seen[freeAgentTransactionKey(transaction)]);
            return Number.isFinite(firstSeen) && now - firstSeen < FREE_AGENT_RECENT_DURATION_MS;
        });
    };

    const getFreeAgentNewPlayerIds = async (date = currentEasternDate()) => {
        const transactions = await getFreeAgentNewTransactions(date);
        const playerIds = new Set(
            transactions
                .map((transaction) => Number(transaction?.person?.id))
                .filter(Boolean)
        );
        Object.entries(window.MLB_FREE_AGENT_AGREEMENTS ?? {}).forEach(([playerId, entry]) => {
            if (entry?.agreedDate === date) playerIds.add(Number(playerId));
        });
        Object.entries(window.MLB_FREE_AGENT_RETIREMENTS ?? {}).forEach(([playerId, entry]) => {
            if (entry?.retiredDate === date) playerIds.add(Number(playerId));
        });
        return playerIds;
    };

    const getTransferNewStatus = async (date = currentEasternDate()) => {
        const transactions = await fetchFreeAgentTransactions(date, date);
        const hasTradeUpdate = transactions.some((transaction) =>
            String(transaction?.typeCode ?? "") === "TR"
        );
        const hasFreeAgentTransactionUpdate = transactions.some((transaction) =>
            String(transaction?.typeCode ?? "") === "SFA" ||
            Boolean(freeAgentDeclarationFromTransaction(transaction))
        );
        const hasAgreementUpdate = Object.values(window.MLB_FREE_AGENT_AGREEMENTS ?? {})
            .some((entry) => entry?.agreedDate === date);
        const hasRetirementUpdate = Object.values(window.MLB_FREE_AGENT_RETIREMENTS ?? {})
            .some((entry) => entry?.retiredDate === date);
        const hasPostingUpdate = Object.values(window.MLB_NPB_POSTED_PLAYERS ?? {})
            .flat()
            .some((player) =>
                japaneseMlbTransferDate(player) === date ||
                player?.signing?.agreedDate === date ||
                player?.outcome?.date === date
            );
        return {
            trades: hasTradeUpdate,
            freeAgents: hasFreeAgentTransactionUpdate || hasAgreementUpdate ||
                hasRetirementUpdate || hasPostingUpdate
        };
    };

    const refreshTransfersHeaderNew = async (date = currentEasternDate()) => {
        const button = document.getElementById("header-transfers-btn");
        if (!button) return false;
        const newStatus = await getTransferNewStatus(date);
        const hasNew = newStatus.trades || newStatus.freeAgents;
        let badge = button.querySelector(".header-transfer-new");
        if (hasNew && !badge) {
            badge = el("span", "header-transfer-new", "NEW");
            button.append(badge);
        } else if (!hasNew) {
            badge?.remove();
        }
        button.setAttribute(
            "aria-label",
            hasNew ? "移籍情報（本日の新着あり）" : "移籍情報"
        );
        return hasNew;
    };

    const tradeAssetLabel = (description) => {
        const text = String(description ?? "");
        if (/international bonus/i.test(text)) return "国際ボーナス枠";
        if (/player to be named|PTBNL/i.test(text)) return "後日発表選手";
        if (/cash/i.test(text)) {
            const amount = text.match(/\$[\d,.]+(?:\s*(?:million|thousand|[MK]))?/i)?.[0];
            return amount ? `金銭（${amount}）` : "金銭";
        }
        return "交換要員";
    };

    const normalizeTradeSearch = (value) => String(value ?? "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();

    const buildSeasonTrades = async (season, date) => {
        const startDate = `${season}-01-01`;
        const transactions = await fetchFreeAgentTransactions(startDate, date);
        const playerIds = [...new Set(transactions
            .filter((transaction) => String(transaction?.typeCode ?? "") === "TR")
            .map((transaction) => Number(transaction?.person?.id))
            .filter(Boolean))];
        const playerProfiles = new Map();
        await Promise.all(Array.from(
            { length: Math.ceil(playerIds.length / 50) },
            async (_value, index) => {
                const ids = playerIds.slice(index * 50, index * 50 + 50);
                const params = new URLSearchParams({ personIds: ids.join(",") });
                const payload = await fetchJson(
                    `${API_ROOT}/v1/people?${params}`,
                    `pregame:trade-player-profiles:${ids.join("-")}`
                ).catch(() => null);
                (payload?.people ?? []).forEach((person) => {
                    playerProfiles.set(Number(person.id), person);
                });
            }
        ));
        const grouped = new Map();
        transactions
            .filter((transaction) => String(transaction?.typeCode ?? "") === "TR")
            .forEach((transaction) => {
                const tradeDate = String(
                    transaction?.effectiveDate || transaction?.date || ""
                ).slice(0, 10);
                const description = String(transaction?.description ?? "").trim();
                const key = `${tradeDate}\n${description}`;
                if (!grouped.has(key)) {
                    grouped.set(key, { date: tradeDate, description, movements: new Map() });
                }
                const trade = grouped.get(key);
                const fromTeam = transaction?.fromTeam;
                const toTeam = transaction?.toTeam;
                const fromTeamId = Number(fromTeam?.id);
                const toTeamId = Number(toTeam?.id);
                if (!MLB_TEAM_IDS.has(fromTeamId) || !MLB_TEAM_IDS.has(toTeamId)) return;
                const personId = Number(transaction?.person?.id);
                const assetKey = personId
                    ? `player:${personId}`
                    : `asset:${tradeAssetLabel(description)}`;
                const movementKey = `${fromTeamId}:${toTeamId}:${assetKey}`;
                trade.movements.set(movementKey, {
                    fromTeam: { ...fromTeam, id: fromTeamId },
                    toTeam: { ...toTeam, id: toTeamId },
                    person: personId
                        ? { ...transaction.person, ...playerProfiles.get(personId) }
                        : null,
                    assetLabel: personId ? "" : tradeAssetLabel(description)
                });
            });
        return [...grouped.values()]
            .map((trade) => ({ ...trade, movements: [...trade.movements.values()] }))
            .filter((trade) => trade.movements.length)
            .sort((left, right) => right.date.localeCompare(left.date));
    };

    const renderSeasonTradeList = async (season, date) => {
        const trades = await buildSeasonTrades(season, date);
        const tradeSection = section(`${season}年 トレード一覧（${trades.length}組）`, "");
        tradeSection.classList.add("pregame-trades-section");
        const title = tradeSection.querySelector(".pregame-section-header h3");
        const titleLink = el("a", "pregame-trades-title-link", title.textContent);
        titleLink.href = "https://www.mlb.com/transactions";
        titleLink.target = "_blank";
        titleLink.rel = "noopener noreferrer";
        title.replaceWith(titleLink);
        if (!trades.length) {
            tradeSection.append(empty("この年のトレードはまだ発表されていません。"));
            return tradeSection;
        }
        const header = tradeSection.querySelector(".pregame-section-header");
        const count = el("span", "pregame-trade-count");
        header.append(count);
        const filterTeams = new Map();
        trades.forEach((trade) => trade.movements.forEach((movement) => {
            [movement.fromTeam, movement.toTeam].forEach((team) => {
                if (team?.id) filterTeams.set(Number(team.id), team);
            });
        }));
        const sortedFilterTeams = [...filterTeams.values()]
            .sort((left, right) =>
                teamJapaneseName(left).localeCompare(teamJapaneseName(right), "ja")
            );
        let selectedTeamId = "";
        const teamFilter = el("div", "pregame-trade-team-filter");
        const teamFilterButton = el("button", "pregame-trade-team-filter-button");
        teamFilterButton.type = "button";
        teamFilterButton.setAttribute("aria-label", `${season}年のトレードを球団で絞り込み`);
        teamFilterButton.setAttribute("aria-haspopup", "listbox");
        teamFilterButton.setAttribute("aria-expanded", "false");
        const teamFilterMenu = el("div", "pregame-trade-team-filter-menu");
        teamFilterMenu.setAttribute("role", "listbox");
        teamFilterMenu.hidden = true;
        const setTeamFilterButton = (team = null) => {
            teamFilterButton.replaceChildren();
            if (team) {
                teamFilterButton.append(
                    createFreeAgentTeamLogo(team, ""),
                    el("span", "", teamJapaneseName(team))
                );
            } else {
                teamFilterButton.append(el("span", "", "全球団"));
            }
            teamFilterButton.append(el("span", "pregame-trade-team-filter-chevron", "▾"));
        };
        const closeTeamFilter = () => {
            teamFilterMenu.hidden = true;
            teamFilterButton.setAttribute("aria-expanded", "false");
        };
        const addTeamFilterOption = (team = null) => {
            const option = el("button", "pregame-trade-team-filter-option");
            option.type = "button";
            option.setAttribute("role", "option");
            option.dataset.teamId = team ? String(team.id) : "";
            if (team) {
                option.append(
                    createFreeAgentTeamLogo(team, ""),
                    el("span", "", teamJapaneseName(team))
                );
            } else {
                option.append(el("span", "pregame-trade-team-filter-logo-placeholder"), el("span", "", "全球団"));
            }
            option.addEventListener("click", () => {
                selectedTeamId = option.dataset.teamId;
                teamFilterMenu.querySelectorAll('[role="option"]').forEach((entry) =>
                    entry.setAttribute("aria-selected", String(entry === option))
                );
                setTeamFilterButton(team);
                closeTeamFilter();
                filterTrades();
            });
            teamFilterMenu.append(option);
        };
        addTeamFilterOption();
        sortedFilterTeams.forEach((team) => addTeamFilterOption(team));
        teamFilterMenu.firstElementChild?.setAttribute("aria-selected", "true");
        setTeamFilterButton();
        teamFilterButton.addEventListener("click", () => {
            const opening = teamFilterMenu.hidden;
            teamFilterMenu.hidden = !opening;
            teamFilterButton.setAttribute("aria-expanded", String(opening));
        });
        teamFilter.addEventListener("focusout", (event) => {
            if (!teamFilter.contains(event.relatedTarget)) closeTeamFilter();
        });
        teamFilter.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                closeTeamFilter();
                teamFilterButton.focus();
            }
        });
        teamFilter.append(teamFilterButton, teamFilterMenu);
        const search = el("input", "pregame-trade-search");
        search.type = "search";
        search.placeholder = "選手名で検索…";
        search.setAttribute("aria-label", `${season}年のトレードを選手名で検索`);
        const toggle = el("button", "pregame-free-agent-toggle", "表示");
        toggle.type = "button";
        toggle.setAttribute("aria-expanded", "false");
        const headerTools = el("div", "pregame-trade-header-tools");
        headerTools.append(teamFilter, search, count, toggle);
        header.append(headerTools);
        tradeSection.classList.add("pregame-trades-collapsed");
        toggle.addEventListener("click", () => {
            const collapsed = tradeSection.classList.toggle("pregame-trades-collapsed");
            toggle.textContent = collapsed ? "表示" : "閉じる";
            toggle.setAttribute("aria-expanded", String(!collapsed));
        });
        const list = el("div", "pregame-trade-list");
        const noResults = el("div", "pregame-empty pregame-trade-no-results", "一致するトレードはありません。");
        noResults.hidden = true;
        trades.forEach((trade) => {
            const row = el("article", "pregame-trade-row");
            const dateLink = el("a", "pregame-trade-date", compactDate(trade.date));
            if (trade.date === currentEasternDate()) {
                dateLink.append(el("span", "pregame-free-agent-new", "NEW"));
            }
            dateLink.href = `https://www.mlb.com/transactions?date=${trade.date}`;
            dateLink.target = "_blank";
            dateLink.rel = "noopener noreferrer";
            const details = el("div", "pregame-trade-details");
            const createTradeAsset = (movement) => {
                if (!movement.person) {
                    return el("span", "pregame-trade-asset", movement.assetLabel);
                }
                const entry = el("span", "pregame-trade-player-entry");
                const asset = el("a", "pregame-trade-player", playerName(movement.person));
                asset.href = `https://www.mlb.com/player/${movement.person.id}`;
                asset.target = "_blank";
                asset.rel = "noopener noreferrer";
                entry.append(asset);
                const position = String(
                    movement.person?.primaryPosition?.abbreviation ?? ""
                ).toUpperCase();
                const handLabel = (value) => ({ R: "右", L: "左", S: "両" })[
                    String(value ?? "").toUpperCase()
                ] ?? "";
                const throws = handLabel(movement.person?.pitchHand?.code);
                const bats = handLabel(movement.person?.batSide?.code);
                const profile = [position, throws && bats ? `${throws}／${bats}` : ""]
                    .filter(Boolean)
                    .join("　");
                if (profile) entry.append(el("span", "pregame-trade-player-profile", profile));
                return entry;
            };
            const teams = new Map();
            trade.movements.forEach((movement) => {
                [movement.fromTeam, movement.toTeam].forEach((team) => {
                    teams.set(Number(team.id), team);
                });
            });
            if (teams.size === 2) {
                const [leftTeamId, rightTeamId] = [...teams.keys()];
                const leftTeam = teams.get(leftTeamId);
                const rightTeam = teams.get(rightTeamId);
                const teamHeader = el("div", "pregame-trade-team-header");
                const createTeamHeading = (team, side) => {
                    const heading = el("div", `pregame-trade-team pregame-trade-team-${side}`);
                    heading.append(createFreeAgentTeamLogo(team, teamCode(team)));
                    heading.append(el("strong", "", teamCode(team)));
                    return heading;
                };
                teamHeader.append(
                    createTeamHeading(leftTeam, "left"),
                    el("span", "pregame-trade-team-header-spacer"),
                    createTeamHeading(rightTeam, "right")
                );
                const exchange = el("div", "pregame-trade-exchange");
                const leftAssets = el("div", "pregame-trade-assets pregame-trade-assets-left");
                const rightAssets = el("div", "pregame-trade-assets pregame-trade-assets-right");
                const leftMovements = trade.movements.filter(
                    (movement) => Number(movement.fromTeam.id) === leftTeamId
                );
                const rightMovements = trade.movements.filter(
                    (movement) => Number(movement.fromTeam.id) === rightTeamId
                );
                leftMovements.forEach((movement) => {
                    leftAssets.append(createTradeAsset(movement));
                });
                rightMovements.forEach((movement) => {
                    rightAssets.append(createTradeAsset(movement));
                });
                exchange.append(
                    leftAssets,
                    el("span", "pregame-trade-swap", "↔"),
                    rightAssets
                );
                details.append(teamHeader, exchange);
            } else {
                details.classList.add("pregame-trade-details-multiteam");
                teams.forEach((team, teamId) => {
                    const teamBlock = el("section", "pregame-trade-team-block");
                    const heading = el("div", "pregame-trade-team-block-heading");
                    heading.append(
                        createFreeAgentTeamLogo(team, teamCode(team)),
                        el("strong", "", teamCode(team))
                    );
                    teamBlock.append(heading);
                    trade.movements
                        .filter((movement) => Number(movement.fromTeam.id) === teamId)
                        .forEach((movement) => {
                            const movementRow = el("div", "pregame-trade-multiteam-movement");
                            movementRow.append(
                                createTradeAsset(movement),
                                el("span", "pregame-trade-arrow", "→"),
                                createFreeAgentTeamLogo(
                                    movement.toTeam,
                                    teamCode(movement.toTeam)
                                ),
                                el("strong", "", teamCode(movement.toTeam))
                            );
                            teamBlock.append(movementRow);
                        });
                    details.append(teamBlock);
                });
            }
            const searchTerms = [];
            trade.movements.forEach((movement) => {
                if (!movement.person) return;
                searchTerms.push(movement.person.fullName, playerName(movement.person));
            });
            row.dataset.tradeSearch = normalizeTradeSearch(searchTerms.filter(Boolean).join(" "));
            row.dataset.tradeTeams = ` ${[...teams.keys()].join(" ")} `;
            row.title = trade.description;
            row.append(dateLink, details);
            list.append(row);
        });
        const filterTrades = () => {
            const query = normalizeTradeSearch(search.value);
            let visibleCount = 0;
            list.querySelectorAll(".pregame-trade-row").forEach((row) => {
                const matchesPlayer = !query || row.dataset.tradeSearch.includes(query);
                const matchesTeam = !selectedTeamId ||
                    row.dataset.tradeTeams.includes(` ${selectedTeamId} `);
                const visible = matchesPlayer && matchesTeam;
                row.hidden = !visible;
                if (visible) visibleCount += 1;
            });
            count.textContent = query || selectedTeamId
                ? `${visibleCount} / ${trades.length}組`
                : "";
            noResults.hidden = visibleCount !== 0;
        };
        search.addEventListener("input", filterTrades);
        tradeSection.append(list, noResults);
        return tradeSection;
    };

    const buildFreeAgentGroups = async (season, postseasonWindow, date) => {
        const startDate = addDays(postseasonWindow.displayEndDate, 1);
        const transactions = await fetchFreeAgentTransactions(startDate, date);
        const freeAgents = new Map();
        const candidatesById = new Map(
            (window.MLB_FREE_AGENT_CANDIDATES?.[season] ?? [])
                .map((candidate) => [Number(candidate.playerId), candidate])
        );
        (window.MLB_HISTORICAL_FREE_AGENTS?.[season] ?? []).forEach((entry) => {
            freeAgents.set(Number(entry.playerId), {
                playerId: Number(entry.playerId),
                person: { id: Number(entry.playerId), fullName: entry.name },
                position: entry.position || "",
                pitcherRole: entry.pitcherRole || "",
                formerTeam: {
                    id: Number(entry.formerTeamId),
                    abbreviation: entry.formerTeamCode
                },
                league: entry.league,
                sourceUrl: entry.sourceUrl,
                historicalSigning: entry.signing ? {
                    ...entry.signing,
                    team: {
                        id: Number(entry.signing.teamId),
                        abbreviation: entry.signing.teamCode
                    }
                } : null
            });
        });
        transactions.forEach((transaction) => {
            const declaration = freeAgentDeclarationFromTransaction(transaction);
            if (!declaration) return;
            const playerId = Number(transaction?.person?.id);
            const candidate = candidatesById.get(playerId);
            const formerTeam = transaction?.toTeam ?? transaction?.fromTeam ??
                (candidate?.teamId ? { id: candidate.teamId } : null);
            const formerTeamId = Number(formerTeam?.id);
            if (!playerId || !MLB_TEAM_IDS.has(formerTeamId)) return;
            const optOut = FREE_AGENT_OPT_OUT_DETAILS.get(playerId);
            const qualifyingOffer = FREE_AGENT_QUALIFYING_OFFERS.get(playerId);
            const qualifyingOfferDecision = FREE_AGENT_QUALIFYING_OFFER_DECISIONS.get(playerId);
            const activeQualifyingOfferDecision = qualifyingOfferDecision?.expiresDate &&
                date > qualifyingOfferDecision.expiresDate
                ? null
                : qualifyingOfferDecision;
            const declaredDate = String(
                transaction?.effectiveDate || transaction?.date || ""
            ).slice(0, 10);
            const qualifyingOfferPending = qualifyingOffer &&
                qualifyingOffer.offeredDate <= date &&
                date <= qualifyingOffer.responseDeadline &&
                Date.now() < Date.parse(qualifyingOffer.responseDeadlineAt);
            freeAgents.set(playerId, {
                playerId,
                person: transaction.person || { id: playerId, fullName: candidate?.name || "" },
                position: String(transaction.description).match(/^([A-Z0-9/]+)\s/)?.[1] ??
                    candidate?.position ?? "",
                formerTeam: { ...formerTeam, id: formerTeamId },
                declaredFreeAgent: true,
                declaredDate: optOut?.date || activeQualifyingOfferDecision?.date || declaredDate,
                optOutContractYears: optOut?.contractYears || 0,
                declaredStatusText: optOut?.statusText || activeQualifyingOfferDecision?.statusText || (qualifyingOfferPending
                    ? "QO回答待ち（11/17期限）"
                    : declaration.statusText),
                sourceUrl: optOut?.url ||
                    activeQualifyingOfferDecision?.url ||
                    (qualifyingOfferPending ? qualifyingOffer.url : "") ||
                    `https://www.mlb.com/transactions?date=${declaredDate}`
            });
        });
        // MLBのSFA（Signed as Free Agent）取引は、直前のFA選択イベントが
        // APIに載らない場合でも、選手がFAとして契約したことを示す公式記録。
        // 既存のFA名簿にいない契約選手も一覧から漏れないよう候補名簿と突合する。
        transactions.forEach((transaction) => {
            if (String(transaction?.typeCode ?? "") !== "SFA") return;
            const playerId = Number(transaction?.person?.id);
            if (!playerId || freeAgents.has(playerId)) return;
            const candidate = candidatesById.get(playerId);
            const formerTeam = candidate?.teamId
                ? { id: candidate.teamId }
                : transaction?.fromTeam;
            const formerTeamId = Number(formerTeam?.id);
            if (!MLB_TEAM_IDS.has(formerTeamId)) return;
            freeAgents.set(playerId, {
                playerId,
                person: transaction.person || { id: playerId, fullName: candidate?.name || "" },
                position: candidate?.position ||
                    String(transaction.description ?? "").match(/^([A-Z0-9/]+)\s/)?.[1] || "",
                pitcherRole: candidate?.pitcherRole || "",
                formerTeam: { ...formerTeam, id: formerTeamId },
                declaredFreeAgent: true,
                declaredDate: String(transaction.effectiveDate || transaction.date || "").slice(0, 10),
                declaredStatusText: "FA選択",
                sourceUrl: `https://www.mlb.com/transactions?date=${String(
                    transaction.date || transaction.effectiveDate || date
                ).slice(0, 10)}`
            });
        });
        // QOを受諾した選手は翌季契約が成立しており、FA一覧には残さない。
        FREE_AGENT_QUALIFYING_OFFER_DECISIONS.forEach((decision, playerId) => {
            if (decision.accepted) freeAgents.delete(playerId);
        });
        const pitcherIds = [...freeAgents.values()]
            .filter((entry) => ["RHP", "LHP"].includes(entry.position))
            .map((entry) => entry.playerId);
        if (pitcherIds.length) {
            const params = new URLSearchParams({
                personIds: pitcherIds.join(","),
                hydrate: `stats(group=[pitching],type=[season],season=${season})`
            });
            const payload = await fetchJson(
                `${API_ROOT}/v1/people?${params}`,
                `pregame:free-agent-pitcher-roles:${season}:${pitcherIds.join("-")}`
            ).catch(() => null);
            (payload?.people ?? []).forEach((person) => {
                const entry = freeAgents.get(Number(person?.id));
                if (!entry) return;
                const seasonStat = (person?.stats ?? [])
                    .flatMap((stats) => stats?.splits ?? [])
                    .find((split) => Number(split?.season) === Number(season))?.stat ?? {};
                const gamesPitched = Number(seasonStat.gamesPitched) || 0;
                const gamesStarted = Number(seasonStat.gamesStarted) || 0;
                entry.pitcherRole = gamesStarted > 0 && gamesStarted >= gamesPitched - gamesStarted
                    ? "SP"
                    : "RP";
            });
            freeAgents.forEach((entry) => {
                if (["RHP", "LHP"].includes(entry.position) && !entry.pitcherRole) {
                    entry.pitcherRole = "RP";
                }
            });
        }
        const signings = new Map();
        transactions.forEach((transaction) => {
            if (String(transaction?.typeCode ?? "") !== "SFA") return;
            const playerId = Number(transaction?.person?.id);
            if (!freeAgents.has(playerId) || !transaction?.toTeam?.id) return;
            signings.set(playerId, {
                teamId: Number(transaction.toTeam.id),
                officialDate: transaction.effectiveDate || transaction.date,
                minorLeague: /minor league contract/i.test(String(transaction.description ?? "")),
                url: `https://www.mlb.com/transactions?date=${transaction.date}`
            });
        });
        const groups = { AL: [], NL: [] };
        freeAgents.forEach((entry) => {
            const retirement = findFreeAgentRetirement(entry.playerId, date);
            const confirmedAgreement = findFreeAgentAgreement(
                entry.playerId, startDate, date
            );
            const officialSigning = signings.get(entry.playerId) || entry.historicalSigning;
            const signing = confirmedAgreement || officialSigning
                ? { ...officialSigning, ...confirmedAgreement }
                : null;
            const trackedContract = signing
                ? findFreeAgentContractTerms(season, entry.person)
                : null;
            if (signing && !signing.terms && trackedContract) {
                signing.terms = trackedContract;
                signing.url = trackedContract.url;
            }
            groups[entry.league || (AL_TEAM_IDS.has(entry.formerTeam.id) ? "AL" : "NL")].push({
                ...entry,
                signing,
                retirement: signing ? null : retirement
            });
        });
        Object.values(groups).forEach((entries) => entries.sort((left, right) =>
            playerName(left.person).localeCompare(playerName(right.person), "ja")
        ));
        return groups;
    };

    const findUpcomingFreeAgentExtension = (playerId, teamId, startDate, date) =>
        (window.MLB_LATEST_NEWS ?? [])
            .filter((article) => {
                const articleDate = articleMlbDate(article);
                if (!articleDate || articleDate < startDate || articleDate > date) return false;
                if (!(article?.playerIds ?? []).some((id) => Number(id) === Number(playerId))) {
                    return false;
                }
                const text = [article?.headline, article?.summaryJa]
                    .filter(Boolean).join(" ");
                return /(?:contract extension|extends?\b|extension\b)/i.test(text);
            })
            .map((article) => ({
                teamId: (article?.teamIds ?? []).map(Number)
                    .find((id) => MLB_TEAM_IDS.has(id)) || Number(teamId),
                agreedDate: articleMlbDate(article),
                terms: parseContractTerms(article),
                url: article.url || ""
            }))
            .sort((left, right) => right.agreedDate.localeCompare(left.agreedDate))[0] ?? null;

    const buildUpcomingFreeAgentGroups = async (
        season,
        date,
        regularSeasonStartDate,
        regularSeasonEndDate
    ) => {
        const candidates = window.MLB_FREE_AGENT_CANDIDATES?.[season] ?? [];
        const transactions = await fetchFreeAgentTransactions(regularSeasonStartDate, date);
        const latestTradeByPlayer = new Map();
        transactions
            .filter((transaction) => String(transaction?.typeCode ?? "") === "TR")
            .forEach((transaction) => {
                const playerId = Number(transaction?.person?.id);
                const teamId = Number(transaction?.toTeam?.id);
                if (!playerId || !MLB_TEAM_IDS.has(teamId)) return;
                const trade = {
                    teamId,
                    date: String(transaction?.effectiveDate || transaction?.date || "").slice(0, 10),
                    url: `https://www.mlb.com/transactions?date=${String(
                        transaction?.date || transaction?.effectiveDate || date
                    ).slice(0, 10)}`
                };
                if ((latestTradeByPlayer.get(playerId)?.date ?? "") <= trade.date) {
                    latestTradeByPlayer.set(playerId, trade);
                }
            });
        const groups = { AL: [], NL: [] };
        candidates.forEach((candidate) => {
            const trade = latestTradeByPlayer.get(Number(candidate.playerId)) ?? null;
            const currentTeamId = trade?.teamId || Number(candidate.teamId);
            const extension = findUpcomingFreeAgentExtension(
                candidate.playerId,
                currentTeamId,
                regularSeasonStartDate,
                date
            );
            const retirement = extension
                ? null
                : findFreeAgentRetirement(candidate.playerId, date);
            const entry = {
                ...candidate,
                person: { id: candidate.playerId, fullName: candidate.name },
                formerTeam: { id: currentTeamId },
                originalTeamId: Number(candidate.teamId),
                trade,
                signing: extension,
                retirement,
                upcoming: true
            };
            groups[AL_TEAM_IDS.has(currentTeamId) ? "AL" : "NL"].push(entry);
        });
        const candidateIds = new Set(candidates.map((candidate) => Number(candidate.playerId)));
        const signingDates = new Map();
        transactions
            .filter((transaction) => String(transaction?.typeCode ?? "") === "SFA")
            .forEach((transaction) => {
                const playerId = Number(transaction?.person?.id);
                const signingDate = String(
                    transaction?.effectiveDate || transaction?.date || ""
                ).slice(0, 10);
                if (playerId && (signingDates.get(playerId) ?? "") < signingDate) {
                    signingDates.set(playerId, signingDate);
                }
            });
        transactions
            .filter((transaction) => Boolean(freeAgentDeclarationFromTransaction(transaction)))
            .forEach((transaction) => {
                const playerId = Number(transaction?.person?.id);
                const declaredDate = String(
                    transaction?.effectiveDate || transaction?.date || ""
                ).slice(0, 10);
                const formerTeam = transaction?.toTeam ?? transaction?.fromTeam;
                const formerTeamId = Number(formerTeam?.id);
                if (!playerId || candidateIds.has(playerId) ||
                    !MLB_TEAM_IDS.has(formerTeamId) ||
                    !regularSeasonEndDate || declaredDate <= regularSeasonEndDate ||
                    declaredDate >= date ||
                    (signingDates.get(playerId) ?? "") >= declaredDate) {
                    return;
                }
                const position = String(transaction.description ?? "")
                    .match(/^([A-Z0-9/]+)\s/)?.[1] ?? "";
                groups[AL_TEAM_IDS.has(formerTeamId) ? "AL" : "NL"].push({
                    playerId,
                    person: transaction.person,
                    position,
                    formerTeam: { ...formerTeam, id: formerTeamId },
                    declaredFreeAgent: true,
                    declaredDate,
                    optOutContractYears: FREE_AGENT_OPT_OUT_CONTRACT_YEARS.get(playerId) || 0,
                    sourceUrl: `https://www.mlb.com/transactions?date=${declaredDate}`,
                    upcoming: true
                });
            });
        Object.values(groups).forEach((entries) => entries.sort((left, right) =>
            playerName(left.person).localeCompare(playerName(right.person), "ja")
        ));
        return groups;
    };

    const renderFreeAgentList = async (
        season,
        postseasonWindow,
        date,
        regularSeasonStartDate = "",
        regularSeasonEndDate = "",
        { upcoming = false } = {}
    ) => {
        const freeAgentSection = section(
            upcoming
                ? `${season}シーズン終了後 FA予定選手一覧`
                : `${season}シーズン終了後 フリーエージェント選手一覧`,
            ""
        );
        freeAgentSection.classList.add("pregame-free-agents-section");
        const [groups, exchangeRate, newPlayerIds, newTransactions] = await Promise.all([
            upcoming
                ? buildUpcomingFreeAgentGroups(
                    season,
                    date,
                    regularSeasonStartDate,
                    regularSeasonEndDate
                )
                : buildFreeAgentGroups(season, postseasonWindow, date),
            getUsdJpyRate(`${season}-01-01`),
            getFreeAgentNewPlayerIds(date),
            getFreeAgentNewTransactions(date)
        ]);
        const postedPlayers = upcoming ? [] : (window.MLB_NPB_POSTED_PLAYERS?.[season] ?? [])
            .filter((player) => {
                const transferDate = japaneseMlbTransferDate(player);
                return Boolean(transferDate) && transferDate <= date;
            })
            .sort((left, right) =>
                japaneseMlbTransferDate(left).localeCompare(japaneseMlbTransferDate(right))
            );
        const playerCount = Object.values(groups)
            .reduce((total, entries) => total + entries.length, 0) + postedPlayers.length;
        const historicalDataAvailable = Object.hasOwn(
            window.MLB_HISTORICAL_FREE_AGENTS ?? {}, season
        );
        const historicalApiCoverageLimited = !upcoming && season < 2024 &&
            !historicalDataAvailable;
        const heading = freeAgentSection.querySelector(".pregame-section-header h3");
        if (upcoming) {
            heading.textContent = `${season}シーズン終了後 FA予定選手一覧（${playerCount}人）`;
        } else if (historicalApiCoverageLimited) {
            heading.textContent = playerCount
                ? `${season}シーズン終了後 フリーエージェント選手一覧（公式API確認分 ${playerCount}人）`
                : `${season}シーズン終了後 フリーエージェント選手一覧（人数不明）`;
        } else {
            heading.textContent = `${season}シーズン終了後 フリーエージェント選手一覧（${playerCount}人）`;
        }
        const header = freeAgentSection.querySelector(".pregame-section-header");
        const headerMeta = el("span", "pregame-free-agent-header-meta");
        if (exchangeRate) {
            const rateText = exchangeRate.rate.toLocaleString("ja-JP", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
            });
            headerMeta.append(el(
                "span",
                "pregame-free-agent-exchange-rate",
                `1ドル${rateText}円 ${formatJapaneseMlbTransferDate(exchangeRate.date)}時点`
            ));
        }
        header.append(headerMeta);
        if (newTransactions.length) {
            const dailyUpdates = el("section", "pregame-free-agent-daily-updates");
            dailyUpdates.append(el(
                "h4",
                "",
                `${formatJapaneseMlbTransferDate(date)} 新着FA動向`
            ));
            const dailyColumns = el(
                "div",
                "pregame-free-agent-columns pregame-free-agent-daily-columns"
            );
            const playerLeagues = new Map();
            const playerEntries = new Map();
            Object.entries(groups).forEach(([league, entries]) => {
                entries.forEach((entry) => {
                    const playerId = Number(entry.playerId);
                    playerLeagues.set(playerId, league);
                    playerEntries.set(playerId, entry);
                });
            });
            const transactionsByLeague = { AL: [], NL: [] };
            newTransactions.forEach((transaction) => {
                const playerLeague = playerLeagues.get(Number(transaction?.person?.id));
                const formerTeamId = Number(
                    transaction?.formerTeam?.id ??
                    playerEntries.get(Number(transaction?.person?.id))?.formerTeam?.id ??
                    (String(transaction?.typeCode ?? "") === "SFA"
                        ? 0
                        : transaction?.fromTeam?.id ?? transaction?.toTeam?.id)
                );
                const destinationTeamId = Number(transaction?.toTeam?.id);
                const fallbackTeamId = formerTeamId || destinationTeamId;
                const fallbackLeague = AL_TEAM_IDS.has(fallbackTeamId) ? "AL" : "NL";
                transactionsByLeague[playerLeague || fallbackLeague].push(transaction);
            });
            const createDailyTransactionRow = (transaction) => {
                const row = el("div", "pregame-free-agent-row");
                const identity = el("span", "pregame-free-agent-identity");
                const isSigning = String(transaction?.typeCode ?? "") === "SFA";
                // 新着動向の選手横には移籍前の所属球団を表示する。
                // toTeam（移籍先）は契約ステータス側に別ロゴで表示する。
                const playerEntry = playerEntries.get(Number(transaction?.person?.id));
                const candidate = (window.MLB_FREE_AGENT_CANDIDATES?.[season] ?? [])
                    .find((entry) => Number(entry.playerId) === Number(transaction?.person?.id));
                const team = transaction?.overseasCountry ? null :
                    transaction?.formerTeam ?? playerEntry?.formerTeam ??
                    (candidate?.teamId ? { id: candidate.teamId } : null) ??
                    (isSigning ? null : transaction?.fromTeam);
                const playerLink = el(
                    "a",
                    "pregame-free-agent-player",
                    playerName(transaction.person)
                );
                playerLink.href = `https://www.mlb.com/player/${transaction.person.id}`;
                playerLink.target = "_blank";
                playerLink.rel = "noopener noreferrer";
                const position = transaction.position || playerEntry?.position || candidate?.position || "";
                if (team) {
                    identity.append(createFreeAgentTeamLogo(team));
                } else if (isSigning && transaction?.overseasCountry) {
                    const flag = createFreeAgentCountryFlag(transaction.overseasCountry);
                    if (flag) identity.append(flag);
                }
                identity.append(playerLink);
                if (position) {
                    identity.append(el("span", "pregame-free-agent-position", `(${position})`));
                }
                const signingTerms = playerEntries.get(
                    Number(transaction?.person?.id)
                )?.signing?.terms;
                const declaration = freeAgentDeclarationFromTransaction(transaction);
                const status = el(
                    "a",
                    "pregame-free-agent-daily-status",
                    isSigning
                        ? signingTerms
                            ? `と${signingTerms.years}年` +
                                `${formatContractDollars(signingTerms.tenThousands)}で契約`
                            : /minor league contract/i.test(String(transaction.description ?? ""))
                            ? "とマイナー契約"
                            : "と契約 ※期間と金額は未公表"
                        : declaration?.statusText || "FA選択"
                );
                const transactionDate = String(
                    transaction?.date ?? transaction?.effectiveDate ?? date
                ).slice(0, 10);
                status.href = `https://www.mlb.com/transactions?date=${transactionDate}`;
                status.target = "_blank";
                status.rel = "noopener noreferrer";
                if (isSigning && transaction?.toTeam?.id) {
                    status.prepend(createFreeAgentTeamLogo(
                        transaction.toTeam,
                        `${teamJapaneseName(transaction.toTeam)}のロゴ`
                    ));
                }
                status.append(el("span", "pregame-free-agent-new", "NEW"));
                row.append(identity, status);
                return row;
            };
            ["AL", "NL"].forEach((league) => {
                const panel = el("section", "pregame-free-agent-league");
                panel.append(el("h4", "", league));
                const list = el("div", "pregame-free-agent-list");
                transactionsByLeague[league].forEach((transaction) => {
                    list.append(createDailyTransactionRow(transaction));
                });
                if (!transactionsByLeague[league].length) {
                    list.append(empty("新着はありません。"));
                }
                panel.append(list);
                dailyColumns.append(panel);
            });
            dailyUpdates.append(dailyColumns);
            freeAgentSection.append(dailyUpdates);
        }
        const newManagers = upcoming ? [] : (window.MLB_NEW_MANAGERS?.[season] ?? [])
            .filter((manager) => manager.announcedDate <= date);
        if (newManagers.length) {
            const managerUpdates = el("section", "pregame-free-agent-manager-updates");
            managerUpdates.append(el("h4", "", `${season + 1}年 新監督`));
            const managerColumns = el(
                "div",
                "pregame-free-agent-columns pregame-free-agent-daily-columns"
            );
            ["AL", "NL"].forEach((league) => {
                const panel = el("section", "pregame-free-agent-league");
                panel.append(el("h4", "", league));
                const list = el("div", "pregame-free-agent-list");
                newManagers.filter((manager) => manager.league === league)
                    .forEach((manager) => {
                        const row = el("div", "pregame-free-agent-row");
                        const identity = el("span", "pregame-free-agent-identity");
                        identity.append(
                            createFreeAgentTeamLogo({
                                id: manager.teamId,
                                name: manager.teamName
                            }),
                            el("span", "pregame-free-agent-player", manager.managerName)
                        );
                        const status = el(
                            "a",
                            "pregame-free-agent-manager-status",
                            manager.statusText
                        );
                        status.href = manager.sourceUrl;
                        status.target = "_blank";
                        status.rel = "noopener noreferrer";
                        status.append(el(
                            "span",
                            "pregame-free-agent-manager-date",
                            `${formatJapaneseMlbTransferDate(manager.announcedDate)}発表`
                        ));
                        row.append(identity, status);
                        list.append(row);
                    });
                if (!list.childElementCount) list.append(empty("発表はありません。"));
                panel.append(list);
                managerColumns.append(panel);
            });
            managerUpdates.append(managerColumns);
            freeAgentSection.append(managerUpdates);
        }
        const listOrderControls = el("div", "pregame-free-agent-list-order");
        const listOrderLabel = el("label", "", "表示順");
        const listOrderSelect = document.createElement("select");
        listOrderSelect.className = "pregame-free-agent-list-order-select";
        listOrderSelect.append(
            new Option("ポジション別", "position"),
            new Option("チーム別", "team")
        );
        listOrderLabel.append(listOrderSelect);
        listOrderControls.append(listOrderLabel);
        freeAgentSection.append(listOrderControls);

        const columns = el("div", "pregame-free-agent-columns");
        const leagueLists = [];
        const formerTeams = new Map();
        ["AL", "NL"].forEach((league) => {
            const panel = el("section", "pregame-free-agent-league");
            panel.append(el("h4", "", league));
            const list = el("div", "pregame-free-agent-list");
            if (!groups[league].length) {
                list.append(empty(historicalApiCoverageLimited
                    ? "この年度のFA公示はMLB公式APIに収録されていません。"
                    : "該当するFA選手はまだ発表されていません。"));
            } else {
                const positionLabels = {
                    SP: "投手（先発）", RP: "投手（リリーフ）",
                    C: "捕手（C）", "1B": "一塁手（1B）", "2B": "二塁手（2B）",
                    "3B": "三塁手（3B）", SS: "遊撃手（SS）", LF: "左翼手（LF）",
                    CF: "中堅手（CF）", RF: "右翼手（RF）", OF: "外野手（OF）",
                    DH: "指名打者（DH）", RHP: "右投手（RHP）", LHP: "左投手（LHP）"
                };
                const positionOrder = [
                    "SP", "RP", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "OF", "DH"
                ];
                const entriesByPosition = groups[league].reduce((map, entry) => {
                    const position = entry.pitcherRole || entry.position || "その他";
                    if (!map.has(position)) map.set(position, []);
                    map.get(position).push(entry);
                    return map;
                }, new Map());
                const orderedPositions = [
                    ...positionOrder.filter((position) => entriesByPosition.has(position)),
                    ...[...entriesByPosition.keys()]
                        .filter((position) => !positionOrder.includes(position))
                        .sort((left, right) => left.localeCompare(right, "en"))
                ];
                orderedPositions.forEach((position) => {
                    list.append(el(
                        "div",
                        "pregame-free-agent-position-heading",
                        positionLabels[position] || position
                    ));
                    entriesByPosition.get(position).forEach((entry) => {
                    const row = el("div", "pregame-free-agent-row");
                    const formerTeamId = Number(entry.formerTeam?.id) || 0;
                    row.dataset.formerTeamId = String(formerTeamId);
                    row.dataset.playerName = playerName(entry.person);
                    if (formerTeamId) formerTeams.set(formerTeamId, entry.formerTeam);
                    const isNewPlayer = newPlayerIds.has(Number(entry.playerId));
                    const identity = el("span", "pregame-free-agent-identity");
                    const playerLink = el("a", "pregame-free-agent-player", playerName(entry.person));
                    playerLink.href = entry.sourceUrl || `https://www.mlb.com/player/${entry.playerId}`;
                    playerLink.target = "_blank";
                    playerLink.rel = "noopener noreferrer";
                    identity.append(
                        createFreeAgentTeamLogo(entry.formerTeam),
                        playerLink,
                        entry.pitcherRole
                            ? el("span", "pregame-free-agent-position", entry.position)
                            : document.createDocumentFragment()
                    );
                    row.append(identity);
                    const details = entry.postedDate
                        ? el("span", "pregame-free-agent-details")
                        : null;
                    if (details) {
                        const postingStatus = el(
                            "a",
                            "pregame-free-agent-posting-status",
                            `${formatJapaneseMlbTransferDate(entry.postedDate)}申請`
                        );
                        postingStatus.href = entry.sourceUrl;
                        postingStatus.target = "_blank";
                        postingStatus.rel = "noopener noreferrer";
                        details.append(postingStatus);
                    }
                    if (entry.retirement) {
                        const retirement = el(
                            entry.retirement.url ? "a" : "span",
                            "pregame-free-agent-retirement",
                            "現役引退"
                        );
                        if (entry.retirement.url) {
                            retirement.href = entry.retirement.url;
                            retirement.target = "_blank";
                            retirement.rel = "noopener noreferrer";
                        }
                        if (entry.retirement.retiredDate === date) {
                            retirement.append(el("span", "pregame-free-agent-new", "NEW"));
                        }
                        if (details) details.append(retirement);
                        else row.append(retirement);
                    } else if (entry.signing) {
                        const terms = entry.signing.terms;
                        const dateText = formatJapaneseMlbTransferDate(
                            entry.signing.agreedDate || entry.signing.officialDate
                        );
                        const isNpbSigning = entry.signing.league === "NPB";
                        const statusText = isNpbSigning
                            ? npbSigningStatusText(entry.signing, terms) +
                                (dateText ? ` ${dateText}正式発表` : "")
                            : terms
                                ? `と${terms.years}年${formatContractDollars(terms.tenThousands)}で契約` +
                                    (dateText ? ` ${dateText}${entry.signing.reported ? "合意報道" : entry.signing.agreedDate ? "合意" : "公式登録"}` : "")
                                : entry.signing.minorLeague
                                    ? "とマイナー契約"
                                    : `と契約 ※期間と金額は未公表` +
                                        (dateText ? ` ${dateText}${entry.signing.reported ? "合意報道" : entry.signing.agreedDate ? "合意" : "公式登録"}` : "");
                        const status = el(
                            entry.signing.url ? "a" : "span",
                            "pregame-free-agent-signing",
                            statusText
                        );
                        if (entry.signing.teamId || entry.signing.teamLogoUrl) {
                            status.prepend(createFreeAgentTeamLogo(
                                {
                                    id: entry.signing.teamId,
                                    name: entry.signing.teamName,
                                    logoUrl: entry.signing.teamLogoUrl
                                },
                                isNpbSigning
                                    ? `${entry.signing.teamName}のロゴ`
                                    : `${teamCode({ id: entry.signing.teamId })}のロゴ`
                            ));
                        }
                        if (entry.signing.url) {
                            status.href = entry.signing.url;
                            status.target = "_blank";
                            status.rel = "noopener noreferrer";
                        }
                        if ((entry.signing.agreedDate || entry.signing.officialDate) === date) {
                            status.append(el("span", "pregame-free-agent-new", "NEW"));
                        }
                        if (details) details.append(status);
                        else row.append(status);
                    } else if (entry.declaredFreeAgent) {
                        const declaredLabel = entry.declaredStatusText || (entry.optOutContractYears
                            ? `${entry.optOutContractYears}年契約途中でオプトアウト権を行使`
                            : "FA選択");
                        const declaredStatus = el(
                            "a",
                            "pregame-free-agent-declared-status",
                            `${declaredLabel} ${formatJapaneseMlbTransferDate(entry.declaredDate)}`
                        );
                        if (entry.declaredStatusText?.startsWith("QO回答待ち")) {
                            declaredStatus.classList.add("pregame-free-agent-qo-pending");
                        }
                        if (entry.declaredStatusText?.startsWith("QO拒否")) {
                            declaredStatus.classList.add("pregame-free-agent-qo-declined");
                        }
                        declaredStatus.href = entry.sourceUrl;
                        declaredStatus.target = "_blank";
                        declaredStatus.rel = "noopener noreferrer";
                        row.append(declaredStatus);
                    } else if (upcoming) {
                        const contractOriginTeamId = Number(entry.contractOriginTeamId);
                        const currentTeamId = Number(entry.formerTeam?.id);
                        const contractCameFromAnotherTeam = contractOriginTeamId &&
                            contractOriginTeamId !== currentTeamId;
                        const contractEnding = el(
                            "span",
                            "pregame-free-agent-contract-ending",
                            entry.contractEndingLabel ||
                                `${contractCameFromAnotherTeam ? "との" : ""}` +
                                `${entry.contractYears}年契約が終了`
                        );
                        if (contractCameFromAnotherTeam) {
                            contractEnding.prepend(createFreeAgentTeamLogo(
                                { id: contractOriginTeamId },
                                `${teamCode({ id: contractOriginTeamId })}のロゴ`
                            ));
                        }
                        if (isNewPlayer) {
                            contractEnding.append(el("span", "pregame-free-agent-new", "NEW"));
                        }
                        row.append(contractEnding);
                    } else if (entry.trade) {
                        const status = el(
                            "a",
                            "pregame-free-agent-trade-status",
                            `${teamCode({ id: entry.trade.teamId })}へトレード ` +
                                formatJapaneseMlbTransferDate(entry.trade.date)
                        );
                        status.href = entry.trade.url;
                        status.target = "_blank";
                        status.rel = "noopener noreferrer";
                        status.prepend(createFreeAgentTeamLogo(
                            { id: entry.trade.teamId },
                            `${teamCode({ id: entry.trade.teamId })}のロゴ`
                        ));
                        row.append(status);
                    }
                    if (details) row.append(details);
                    list.append(row);
                    });
                });
            }
            panel.append(list);
            columns.append(panel);
            leagueLists.push({ list, positionChildren: [...list.children] });
        });
        listOrderSelect.addEventListener("change", () => {
            leagueLists.forEach(({ list, positionChildren }) => {
                if (listOrderSelect.value === "position") {
                    list.replaceChildren(...positionChildren);
                    return;
                }
                const rows = positionChildren.filter((child) =>
                    child.classList.contains("pregame-free-agent-row")
                );
                if (!rows.length) {
                    list.replaceChildren(...positionChildren);
                    return;
                }
                const rowsByTeam = rows.reduce((map, row) => {
                    const teamId = Number(row.dataset.formerTeamId) || 0;
                    if (!map.has(teamId)) map.set(teamId, []);
                    map.get(teamId).push(row);
                    return map;
                }, new Map());
                const teamIds = [...rowsByTeam.keys()].sort((left, right) => {
                    const leftCode = teamCode(formerTeams.get(left)) || "ZZZ";
                    const rightCode = teamCode(formerTeams.get(right)) || "ZZZ";
                    return leftCode.localeCompare(rightCode, "en");
                });
                const children = [];
                teamIds.forEach((teamId) => {
                    const team = formerTeams.get(teamId);
                    const heading = el(
                        "div",
                        "pregame-free-agent-position-heading pregame-free-agent-team-heading"
                    );
                    heading.append(document.createTextNode(
                        team ? teamJapaneseName(team) : "所属チーム不明"
                    ));
                    children.push(heading);
                    rowsByTeam.get(teamId)
                        .sort((left, right) =>
                            left.dataset.playerName.localeCompare(right.dataset.playerName, "ja")
                        )
                        .forEach((row) => children.push(row));
                });
                list.replaceChildren(...children);
            });
        });
        freeAgentSection.append(columns);
        if (postedPlayers.length) {
            const postedPanel = el("section", "pregame-free-agent-posted");
            postedPanel.append(el("h4", "", "日本人選手｜MLB移籍・挑戦"));
            const postedList = el("div", "pregame-free-agent-list");
            postedPlayers.forEach((player) => {
                const row = el("div", "pregame-free-agent-row");
                const identity = el("span", "pregame-free-agent-identity");
                const postingLink = el("a", "pregame-free-agent-player", player.name);
                postingLink.href = player.sourceUrl;
                postingLink.target = "_blank";
                postingLink.rel = "noopener noreferrer";
                const positionText = player.pitcherRole === "SP"
                    ? "投手（先発）"
                    : ({ "1B": "一塁手（1B）", "3B": "三塁手（3B）" }[player.position] || player.position);
                const formerTeamLogo = player.formerTeamLogoUrl
                    ? createFreeAgentTeamLogo({
                        name: player.formerTeam,
                        logoUrl: player.formerTeamLogoUrl
                    })
                    : document.createDocumentFragment();
                identity.append(
                    formerTeamLogo,
                    postingLink,
                    el("span", "pregame-free-agent-position", positionText)
                );
                row.append(identity);
                const details = el("span", "pregame-free-agent-details");
                if (Array.isArray(player.meetings) && player.meetings.length) {
                    const meetingStatus = el("span", "pregame-free-agent-meeting-status");
                    const officialTeamSiteUrl = (teamId) => ({
                        108: "https://www.mlb.com/angels",
                        109: "https://www.mlb.com/dbacks",
                        110: "https://www.mlb.com/orioles",
                        111: "https://www.mlb.com/redsox",
                        112: "https://www.mlb.com/cubs",
                        113: "https://www.mlb.com/reds",
                        114: "https://www.mlb.com/guardians",
                        115: "https://www.mlb.com/rockies",
                        116: "https://www.mlb.com/tigers",
                        117: "https://www.mlb.com/astros",
                        118: "https://www.mlb.com/royals",
                        119: "https://www.mlb.com/dodgers",
                        120: "https://www.mlb.com/nationals",
                        121: "https://www.mlb.com/mets",
                        133: "https://www.mlb.com/athletics",
                        138: "https://www.mlb.com/cardinals",
                        140: "https://www.mlb.com/rangers",
                        141: "https://www.mlb.com/bluejays",
                        143: "https://www.mlb.com/phillies",
                        147: "https://www.mlb.com/yankees"
                    })[Number(teamId)] || `https://www.mlb.com/team/${Number(teamId)}`;
                    player.meetings.forEach((meeting) => {
                        const meetingEntry = el("span", "pregame-free-agent-meeting-entry");
                        meetingEntry.append(el(
                            "span",
                            "pregame-free-agent-meeting-date",
                            meeting.date
                        ));
                        const teamLink = el("a", "pregame-free-agent-meeting-team-link");
                        teamLink.href = officialTeamSiteUrl(meeting.teamId);
                        teamLink.target = "_blank";
                        teamLink.rel = "noopener noreferrer";
                        teamLink.setAttribute("aria-label", `${teamJapaneseName({ id: meeting.teamId })}公式サイト`);
                        teamLink.append(createFreeAgentTeamLogo(
                            { id: meeting.teamId },
                            `${teamJapaneseName({ id: meeting.teamId })}のロゴ`
                        ));
                        meetingEntry.append(teamLink);
                        meetingStatus.append(meetingEntry);
                    });
                    meetingStatus.append(document.createTextNode(
                        player.meetingStatusText || "と面談済み"
                    ));
                    details.append(meetingStatus);
                    if (player.sourceUrl) {
                        const sourceLink = el("a", "pregame-free-agent-meeting-source", "報道元");
                        sourceLink.href = player.sourceUrl;
                        sourceLink.target = "_blank";
                        sourceLink.rel = "noopener noreferrer";
                        sourceLink.title = "面談情報の報道元を確認";
                        details.append(sourceLink);
                    }
                } else {
                    const postingStatus = el(
                        "a",
                        "pregame-free-agent-posting-status",
                        japaneseMlbTransferStatus(player)
                    );
                    postingStatus.href = player.sourceUrl;
                    postingStatus.target = "_blank";
                    postingStatus.rel = "noopener noreferrer";
                    details.append(postingStatus);
                }
                const trackedSigning = player.playerId
                    ? window.MLB_FREE_AGENT_PROGRESS?.[Number(player.playerId)]?.agreement
                    : null;
                const normalizedTrackedSigning = trackedSigning
                    ? { ...trackedSigning, agreedDate: trackedSigning.agreedDate || trackedSigning.date }
                    : null;
                const signing = [player.signing, normalizedTrackedSigning]
                    .filter((entry) => entry?.agreedDate <= date)
                    .sort((left, right) => left.agreedDate.localeCompare(right.agreedDate))
                    .at(-1) ?? null;
                if (signing) {
                    const hasTerms = Number.isFinite(Number(signing.years)) &&
                        Number.isFinite(Number(signing.tenThousands));
                    const signingText = signing.statusText || (hasTerms
                        ? `と${signing.years}年${formatContractDollars(signing.tenThousands)}で契約`
                        : "と契約 ※期間と金額は未公表");
                    const status = el(
                        "a",
                        "pregame-free-agent-signing",
                        signingText +
                            ` ${formatJapaneseMlbTransferDate(signing.agreedDate)}${signing.reported ? "合意報道" : "合意"}`
                    );
                    status.prepend(createFreeAgentTeamLogo(
                        { id: signing.teamId },
                        `${teamCode({ id: signing.teamId })}のロゴ`
                    ));
                    status.href = signing.url;
                    status.target = "_blank";
                    status.rel = "noopener noreferrer";
                    if (signing.agreedDate === date) {
                        status.append(el("span", "pregame-free-agent-new", "NEW"));
                    }
                    details.append(status);
                } else if (player.outcome?.date <= date) {
                    const outcome = el(
                        "a",
                        "pregame-free-agent-posting-outcome",
                        player.outcome.status
                    );
                    outcome.href = player.outcome.url || player.sourceUrl;
                    outcome.target = "_blank";
                    outcome.rel = "noopener noreferrer";
                    details.append(outcome);
                }
                row.append(details);
                postedList.append(row);
            });
            postedPanel.append(postedList);
            freeAgentSection.append(postedPanel);
        }
        const collapseDate = regularSeasonStartDate
            ? addMonths(regularSeasonStartDate, 1)
            : "";
        if (collapseDate && date >= collapseDate) {
            const hasNewContract = [
                ...Object.values(groups).flat().map((entry) => entry.signing),
                ...postedPlayers.map((player) => player.signing)
            ].some((signing) =>
                (signing?.agreedDate || signing?.officialDate) === date
            );
            const controls = el("span", "pregame-free-agent-collapse-controls");
            if (hasNewContract) {
                controls.append(el("span", "pregame-free-agent-new", "NEW"));
            }
            const toggle = el("button", "pregame-free-agent-toggle", "表示");
            toggle.type = "button";
            toggle.setAttribute("aria-expanded", "false");
            controls.append(toggle);
            headerMeta.append(controls);
            freeAgentSection.classList.add("pregame-free-agents-collapsed");
            toggle.addEventListener("click", () => {
                const collapsed = freeAgentSection.classList.toggle(
                    "pregame-free-agents-collapsed"
                );
                toggle.textContent = collapsed ? "表示" : "閉じる";
                toggle.setAttribute("aria-expanded", String(!collapsed));
            });
        }
        return freeAgentSection;
    };

    const transferSeasonEndDate = (season) => {
        const today = currentEasternDate();
        return Number(today.slice(0, 4)) === Number(season)
            ? today
            : `${Number(season) + 1}-06-30`;
    };

    const expandTransferSection = (sectionElement) => {
        sectionElement.classList.remove(
            "pregame-trades-collapsed",
            "pregame-free-agents-collapsed"
        );
        sectionElement.querySelectorAll(".pregame-free-agent-toggle").forEach((button) => {
            const controls = button.closest(".pregame-free-agent-collapse-controls");
            button.remove();
            if (controls && !controls.children.length) controls.remove();
        });
        return sectionElement;
    };

    const renderTransferHub = async () => {
        placeHeaderActions(false);
        currentPlayerView = null;
        setHeader("移籍情報", "トレード／FAを年度別に確認");
        clearGlobalEvents();
        dom.view.classList.add("pregame-transfer-active");
        setLoading(true);
        const currentSeason = Number(currentEasternDate().slice(0, 4));
        const earliestTransferSeason = 1995;
        const requestedSeason = currentTransferSeason || currentSeason;
        const season = Math.min(
            currentSeason,
            Math.max(earliestTransferSeason, requestedSeason)
        );
        currentTransferSeason = season;
        savePregameSession("transfers", {
            season,
            transferTab: currentTransferTab,
            date: undefined
        });
        try {
            const dashboard = el("div", "pregame-transfer-dashboard");
            const controls = el("div", "pregame-transfer-controls");
            const modes = el("nav", "pregame-transfer-modes");
            const tradesButton = el("button", "", "トレード一覧");
            const freeAgentsButton = el("button", "", "FA一覧");
            const newStatus = await getTransferNewStatus();
            if (newStatus.trades) {
                tradesButton.append(el("span", "pregame-free-agent-new", "NEW"));
            }
            if (newStatus.freeAgents) {
                freeAgentsButton.append(el("span", "pregame-free-agent-new", "NEW"));
            }
            tradesButton.type = freeAgentsButton.type = "button";
            tradesButton.classList.toggle("active", currentTransferTab === "trades");
            freeAgentsButton.classList.toggle("active", currentTransferTab === "free-agents");
            modes.append(tradesButton, freeAgentsButton);
            const seasonLabel = el("label", "pregame-transfer-season");
            seasonLabel.append(el("span", "", "年度選択"));
            const seasonSelect = el("select");
            seasonSelect.setAttribute("aria-label", "移籍情報の年度選択");
            for (let year = currentSeason; year >= earliestTransferSeason; year -= 1) {
                const option = el("option", "", `${year}年`);
                option.value = String(year);
                option.selected = year === season;
                seasonSelect.append(option);
            }
            seasonLabel.append(seasonSelect);
            controls.append(modes, seasonLabel);
            dashboard.append(controls);

            if (currentTransferTab === "trades") {
                const today = currentEasternDate();
                const tradeEndDate = Number(today.slice(0, 4)) === season
                    ? today
                    : `${season}-12-31`;
                dashboard.append(expandTransferSection(
                    await renderSeasonTradeList(season, tradeEndDate)
                ));
            } else {
                const displayDate = transferSeasonEndDate(season);
                const postseasonWindow = await getPostseasonDisplayWindow(season);
                const [regularSeasonStartDate, regularSeasonEndDate] = await Promise.all([
                    getRegularSeasonStartDate(season),
                    getRegularSeasonEndDate(season)
                ]);
                const offseasonActive = Boolean(
                    postseasonWindow?.worldSeriesCompleted &&
                    displayDate > postseasonWindow.displayEndDate
                );
                const upcoming = !offseasonActive &&
                    Boolean(window.MLB_FREE_AGENT_CANDIDATES?.[season]?.length);
                const freeAgentSection = await renderFreeAgentList(
                    season,
                    postseasonWindow,
                    displayDate,
                    regularSeasonStartDate,
                    regularSeasonEndDate,
                    { upcoming }
                );
                dashboard.append(expandTransferSection(freeAgentSection));
            }

            tradesButton.addEventListener("click", async () => {
                if (currentTransferTab === "trades") return;
                currentTransferTab = "trades";
                await renderTransferHub();
            });
            freeAgentsButton.addEventListener("click", async () => {
                if (currentTransferTab === "free-agents") return;
                currentTransferTab = "free-agents";
                await renderTransferHub();
            });
            seasonSelect.addEventListener("change", async () => {
                currentTransferSeason = Number(seasonSelect.value);
                await renderTransferHub();
            });
            dom.content.replaceChildren(dashboard);
        } catch (error) {
            console.error(error);
            dom.content.replaceChildren(el("div", "pregame-error", error.message));
        } finally {
            setLoading(false);
        }
    };

    const hasSecuredHeadToHeadTiebreaker = async (leaderId, challengerId, season, date) => {
        const params = new URLSearchParams({
            sportId: "1",
            season: String(season),
            gameType: "R",
            teamId: String(leaderId),
            opponentId: String(challengerId),
            startDate: `${season}-01-01`,
            endDate: `${season}-12-31`
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/schedule?${params}`,
            `pregame:tiebreaker:${season}:${leaderId}:${challengerId}`
        ).catch(() => null);
        if (!payload) return false;
        const games = (payload?.dates ?? []).flatMap((entry) => entry?.games ?? []);
        let leaderWins = 0;
        let challengerWins = 0;
        let remaining = 0;
        games.forEach((game) => {
            const gameDate = String(game?.officialDate ?? "");
            const final = isFinal(game) && gameDate <= date;
            if (!final) {
                remaining += 1;
                return;
            }
            const awayId = Number(game?.teams?.away?.team?.id);
            const awayWon = game?.teams?.away?.isWinner === true;
            const winnerId = awayWon ? awayId : Number(game?.teams?.home?.team?.id);
            if (winnerId === Number(leaderId)) leaderWins += 1;
            if (winnerId === Number(challengerId)) challengerWins += 1;
        });
        return games.length > 0 && leaderWins > challengerWins + remaining;
    };

    const divisionMagicByTeam = async (standings, date) => {
        const magic = new Map();
        const season = Number(date.slice(0, 4));
        const leaders = [...standings.entries()].filter(([, standing]) =>
            standing?.divisionLeader && Number.isFinite(standing.wins)
        );
        await Promise.all(leaders.map(async ([teamId, standing]) => {
            if (!standing?.divisionLeader || !Number.isFinite(standing.wins)) return;
            if (!Number.isFinite(standing.officialDivisionMagic) || standing.officialDivisionMagic <= 0) return;
            const challengers = [...standings.values()]
                .filter((candidate) =>
                    candidate?.division === standing.division &&
                    Number(candidate?.team?.id) !== Number(teamId) &&
                    Number.isFinite(candidate?.losses)
                )
                .sort((left, right) => left.losses - right.losses);
            const targetLosses = challengers[0]?.losses;
            if (!Number.isFinite(targetLosses)) return;
            const magicTargets = challengers.filter((candidate) => candidate.losses === targetLosses);
            const tiebreakers = await Promise.all(magicTargets.map((candidate) =>
                hasSecuredHeadToHeadTiebreaker(teamId, candidate.team.id, season, date)
            ));
            const adjustment = tiebreakers.length > 0 && tiebreakers.every(Boolean) ? 1 : 0;
            const number = Math.max(0, 163 - standing.wins - targetLosses - adjustment);
            if (number > 0 && number <= 30) magic.set(Number(teamId), number);
        }));
        return magic;
    };

    const postseasonSeeds = (standings, leagueCode) => {
        const entries = [...standings.values()]
            .filter((standing) => standing?.leagueCode === leagueCode && standing?.team?.id);
        const compareRecords = (left, right) => {
            if (Number.isFinite(left.leagueRank) && Number.isFinite(right.leagueRank) &&
                left.leagueRank !== right.leagueRank) {
                return left.leagueRank - right.leagueRank;
            }
            const leftPercentage = Number.isFinite(left.winningPercentage)
                ? left.winningPercentage
                : left.wins / Math.max(1, left.wins + left.losses);
            const rightPercentage = Number.isFinite(right.winningPercentage)
                ? right.winningPercentage
                : right.wins / Math.max(1, right.wins + right.losses);
            return rightPercentage - leftPercentage || right.wins - left.wins || left.losses - right.losses;
        };
        const divisionWinners = entries
            .filter((standing) => standing.divisionLeader)
            .sort(compareRecords)
            .slice(0, 3);
        const wildCards = entries
            .filter((standing) => !standing.divisionLeader)
            .sort((left, right) => {
                const leftRank = Number.isFinite(left.wildCardRank) ? left.wildCardRank : 99;
                const rightRank = Number.isFinite(right.wildCardRank) ? right.wildCardRank : 99;
                return leftRank - rightRank || compareRecords(left, right);
            })
            .slice(0, 3);
        return [...divisionWinners, ...wildCards].map((standing, index) => ({
            ...standing,
            seed: index + 1
        }));
    };

    const postseasonTeamSlot = (standing, fallback, winsToAdvance = 0, winCount = 0) => {
        const slot = el("div", standing ? "pregame-postseason-team" : "pregame-postseason-team is-placeholder");
        if (!standing) {
            slot.append(
                el("span", "pregame-postseason-seed", "–"),
                el("span", "pregame-postseason-placeholder", fallback)
            );
            return slot;
        }
        const logo = el("img", "pregame-postseason-logo");
        logo.src = teamLogoUrl(standing.team);
        logo.alt = "";
        logo.loading = "lazy";
        logo.decoding = "async";
        logo.addEventListener("error", () => logo.remove(), { once: true });
        const seriesWins = el("span", "pregame-postseason-series-wins");
        seriesWins.setAttribute("aria-label", `${winCount}勝・${winsToAdvance}勝で勝ち抜け`);
        seriesWins.title = `${winCount}勝（${winsToAdvance}勝で勝ち抜け）`;
        for (let index = 0; index < winsToAdvance; index += 1) {
            seriesWins.append(el("span", "", index < winCount ? "★" : "☆"));
        }
        slot.append(
            el("span", "pregame-postseason-seed", String(standing.seed)),
            logo,
            el("strong", "", teamCode(standing.team)),
            seriesWins,
            el("span", "pregame-postseason-record", `${standing.wins}-${standing.losses}`)
        );
        slot.title = `${teamJapaneseName(standing.team)}　${standing.divisionLeader ? "地区首位" : `ワイルドカード${standing.wildCardRank}位`}`;
        return slot;
    };

    const postseasonMatchup = (
        title,
        upper,
        lower,
        upperFallback = "勝者",
        lowerFallback = "勝者",
        schedule = "",
        winsToAdvance = 0,
        winsByTeam = new Map()
    ) => {
        const matchup = el("div", "pregame-postseason-matchup");
        const label = el("span", "pregame-postseason-matchup-label");
        label.append(el("span", "", title));
        if (schedule) label.append(el("span", "pregame-postseason-matchup-schedule", schedule));
        matchup.append(
            label,
            postseasonTeamSlot(
                upper,
                upperFallback,
                winsToAdvance,
                winsByTeam.get(Number(upper?.team?.id)) ?? 0
            ),
            postseasonTeamSlot(
                lower,
                lowerFallback,
                winsToAdvance,
                winsByTeam.get(Number(lower?.team?.id)) ?? 0
            )
        );
        return matchup;
    };

    const postseasonStage = (title, matchups, extraClass = "") => {
        const stage = el("div", `pregame-postseason-stage ${extraClass}`.trim());
        stage.append(el("h4", "", title), ...matchups);
        return stage;
    };

    const isPostseasonEliminatedInSnapshot = (standing, standings) => {
        if (!standing) return false;
        if (/e/i.test(standing.clinchIndicator) ||
            (standing.eliminationNumber === "E" && standing.wildCardEliminationNumber === "E")) {
            return true;
        }
        const leagueEntries = [...standings.values()].filter((entry) =>
            entry?.leagueCode === standing.leagueCode &&
            Number(entry?.team?.id) !== Number(standing?.team?.id)
        );
        const sixthHighestWins = leagueEntries
            .filter((entry) => Number.isFinite(entry.wins))
            .sort((left, right) => right.wins - left.wins)[5]?.wins;
        const maximumWins = Number.isFinite(standing.losses) ? 162 - standing.losses : null;
        return Number.isFinite(maximumWins) &&
            Number.isFinite(sixthHighestWins) &&
            maximumWins < sixthHighestWins;
    };

    const getPostseasonEliminationDetails = async (entries, snapshotDate) => {
        const eliminated = entries.filter((standing) => standing.eliminated);
        if (!eliminated.length) return new Map();
        const season = String(snapshotDate).slice(0, 4);
        const firstSearchDate = `${season}-07-01`;
        const toDay = (date) => Math.floor(parseMlbDate(date).getTime() / 86400000);
        const fromDay = (day) => new Date(day * 86400000).toISOString().slice(0, 10);
        const states = eliminated.map((standing) => ({
            teamId: Number(standing.team.id),
            leagueCode: standing.leagueCode,
            low: toDay(firstSearchDate),
            high: toDay(snapshotDate)
        }));

        while (states.some((state) => state.high - state.low > 1)) {
            const activeStates = states.filter((state) => state.high - state.low > 1);
            const middleDates = [...new Set(activeStates.map((state) =>
                fromDay(Math.floor((state.low + state.high) / 2))
            ))];
            const snapshots = new Map(await Promise.all(middleDates.map(async (middleDate) => [
                middleDate,
                await getStandingsSnapshot(shiftDate(middleDate, 1))
            ])));
            activeStates.forEach((state) => {
                const middle = Math.floor((state.low + state.high) / 2);
                const snapshot = snapshots.get(fromDay(middle));
                const standing = snapshot?.get(state.teamId);
                if (isPostseasonEliminatedInSnapshot(standing, snapshot ?? new Map())) {
                    state.high = middle;
                } else {
                    state.low = middle;
                }
            });
        }

        const eliminationDates = [...new Set(states.map((state) => fromDay(state.high)))];
        const eliminationSnapshots = new Map(await Promise.all(eliminationDates.map(async (eliminationDate) => [
            eliminationDate,
            await getStandingsSnapshot(shiftDate(eliminationDate, 1))
        ])));
        return new Map(states.map((state) => {
            const eliminationDate = fromDay(state.high);
            const standing = eliminationSnapshots.get(eliminationDate)?.get(state.teamId);
            return [state.teamId, standing ? {
                date: eliminationDate,
                gamesPlayed: statNumber(standing.wins) + statNumber(standing.losses)
            } : null];
        }));
    };

    const postseasonMagicLeague = async (standings, leagueCode, date) => {
        const entries = [...standings.values()]
            .filter((standing) => standing?.leagueCode === leagueCode && standing?.team?.id)
            .sort((left, right) => {
                const leftRank = Number.isFinite(left.leagueRank) ? left.leagueRank : 99;
                const rightRank = Number.isFinite(right.leagueRank) ? right.leagueRank : 99;
                return leftRank - rightRank || right.wins - left.wins || left.losses - right.losses;
            });
        const season = Number(date.slice(0, 4));
        const evaluated = await Promise.all(entries.map(async (standing, index) => {
            const otherTeams = entries.filter((entry) => Number(entry.team.id) !== Number(standing.team.id));
            const cutoffOpponent = [...otherTeams]
                .filter((entry) => Number.isFinite(entry.losses))
                .sort((left, right) => left.losses - right.losses || right.wins - left.wins)[5] ?? null;
            const cutoffLosses = cutoffOpponent?.losses;
            const challengers = Number.isFinite(cutoffLosses)
                ? otherTeams
                    .filter((entry) => entry.losses === cutoffLosses)
                    .sort((left, right) => right.wins - left.wins)
                : [];
            const sixthHighestWins = [...otherTeams]
                .filter((entry) => Number.isFinite(entry.wins))
                .sort((left, right) => right.wins - left.wins)[5]?.wins;
            const maximumWins = Number.isFinite(standing.losses) ? 162 - standing.losses : null;
            const officiallyEliminated = /e/i.test(standing.clinchIndicator) ||
                (standing.eliminationNumber === "E" && standing.wildCardEliminationNumber === "E");
            const tiebreakers = await Promise.all(challengers.map((challenger) =>
                hasSecuredHeadToHeadTiebreaker(standing.team.id, challenger.team.id, season, date)
            ));
            const adjustment = tiebreakers.length > 0 && tiebreakers.every(Boolean) ? 1 : 0;
            return {
                ...standing,
                displayRank: Number.isFinite(standing.leagueRank) ? standing.leagueRank : index + 1,
                magicNumber: Number.isFinite(standing.wins) && Number.isFinite(cutoffLosses)
                    ? Math.max(0, 163 - standing.wins - cutoffLosses - adjustment)
                    : null,
                eliminated: officiallyEliminated || (
                    Number.isFinite(maximumWins) &&
                    Number.isFinite(sixthHighestWins) &&
                    maximumWins < sixthHighestWins
                ),
                challengers
            };
        }));
        const eliminationDetails = await getPostseasonEliminationDetails(evaluated, date);
        return evaluated.map((standing) => ({
            ...standing,
            eliminationDetail: eliminationDetails.get(Number(standing.team.id)) ?? null
        }));
    };

    const postseasonMagicCondition = (standing, clinched, date) => {
        const season = Number(String(date).slice(0, 4));
        if (clinched) {
            const appearance = POSTSEASON_APPEARANCE_NOTES[season]?.[teamCode(standing.team)];
            return appearance
                ? `ポストシーズン進出決定（${appearance}）`
                : "ポストシーズン進出決定";
        }
        if (standing.eliminated) {
            const detail = standing.eliminationDetail;
            return detail
                ? `${compactDate(detail.date)}日 ${detail.gamesPlayed}試合消化時点`
                : `${compactDate(date)}日 ` +
                    `${statNumber(standing.wins) + statNumber(standing.losses)}試合消化時点`;
        }
        if (!Number.isFinite(standing.magicNumber)) return "条件を算出できません";
        const opponents = standing.challengers
            .map((challenger) => teamCode(challenger.team))
            .join("・");
        const opponentLoss = opponents ? `${opponents}がそろって敗戦` : "圏外対象球団が敗戦";
        if (standing.magicNumber === 1) {
            return `次戦勝利 または ${opponentLoss}で進出決定`;
        }
        if (standing.magicNumber === 2) {
            return `次戦勝利＋${opponentLoss}で進出決定`;
        }
        return `次戦勝利でM${standing.magicNumber - 1}／さらに${opponentLoss}ならM${standing.magicNumber - 2}`;
    };

    const getPostseasonSeriesResults = async (startDate, endDate) => {
        const params = new URLSearchParams({
            sportId: "1",
            startDate,
            endDate,
            gameTypes: "F,D,L,W",
            hydrate: "team,linescore,seriesStatus"
        });
        const payload = await fetch(`${API_ROOT}/v1/schedule?${params}`, {
            cache: "no-store"
        }).then(async (response) => {
            if (!response.ok) {
                throw new Error(`MLB公式データを取得できませんでした（${response.status}）`);
            }
            return response.json();
        }).catch(() => null);
        const grouped = new Map();
        (payload?.dates ?? []).flatMap((entry) => entry?.games ?? []).forEach((game) => {
            const gameType = String(game?.gameType ?? "").toUpperCase();
            if (!["F", "D", "L", "W"].includes(gameType)) return;
            const awayId = Number(game?.teams?.away?.team?.id);
            const homeId = Number(game?.teams?.home?.team?.id);
            if (!Number.isFinite(awayId) || !Number.isFinite(homeId)) return;
            const league = gameType === "W" ? "MLB" : postseasonLeagueCode(game);
            const teamIds = [awayId, homeId].sort((left, right) => left - right);
            const key = `${gameType}:${league}:${teamIds.join("-")}`;
            if (!grouped.has(key)) {
                const gamesInSeries = Number(game?.gamesInSeries);
                const fallbackWins = { F: 2, D: 3, L: 4, W: 4 }[gameType];
                grouped.set(key, {
                    gameType,
                    league,
                    teamIds,
                    winsToAdvance: Number.isFinite(gamesInSeries) && gamesInSeries > 0
                        ? Math.floor(gamesInSeries / 2) + 1
                        : fallbackWins,
                    wins: new Map(teamIds.map((teamId) => [teamId, 0]))
                });
            }
            if (!isFinal(game)) return;
            const awayScore = Number(game?.teams?.away?.score);
            const homeScore = Number(game?.teams?.home?.score);
            const winnerId = game?.teams?.away?.isWinner === true ||
                (Number.isFinite(awayScore) && Number.isFinite(homeScore) && awayScore > homeScore)
                ? awayId
                : game?.teams?.home?.isWinner === true ||
                    (Number.isFinite(awayScore) && Number.isFinite(homeScore) && homeScore > awayScore)
                    ? homeId
                    : 0;
            const series = grouped.get(key);
            if (series.wins.has(winnerId)) {
                series.wins.set(winnerId, series.wins.get(winnerId) + 1);
            }
        });
        return [...grouped.values()];
    };

    const postseasonEliminatedTeamIds = (seriesResults) => {
        const eliminated = new Set();
        (seriesResults ?? []).forEach((series) => {
            const winnerId = series.teamIds.find((teamId) =>
                (series.wins.get(teamId) ?? 0) >= series.winsToAdvance
            );
            if (!Number.isFinite(winnerId)) return;
            series.teamIds.forEach((teamId) => {
                if (Number(teamId) !== Number(winnerId)) eliminated.add(Number(teamId));
            });
        });
        return eliminated;
    };

    const findPostseasonSeries = (seriesResults, gameType, league, upper, lower) => {
        const teamIds = [Number(upper?.team?.id), Number(lower?.team?.id)]
            .filter(Number.isFinite)
            .sort((left, right) => left - right);
        if (teamIds.length !== 2) return null;
        return seriesResults.find((series) =>
            series.gameType === gameType &&
            (gameType === "W" || series.league === league) &&
            series.teamIds[0] === teamIds[0] && series.teamIds[1] === teamIds[1]
        ) ?? null;
    };

    const postseasonSeriesWinner = (series, standingsByTeam) => {
        if (!series) return null;
        const winnerId = series.teamIds.find((teamId) =>
            (series.wins.get(teamId) ?? 0) >= series.winsToAdvance
        );
        return standingsByTeam.get(Number(winnerId)) ?? null;
    };

    const postseasonMagicPanel = async (standings, leagueCode, date) => {
        const panel = el("section", "pregame-postseason-magic-league");
        panel.append(el("h4", "", `${leagueCode} ポストシーズン進出マジック`));
        const rows = el("div", "pregame-postseason-magic-rows");
        const leagueStandings = await postseasonMagicLeague(standings, leagueCode, date);
        leagueStandings.forEach((standing) => {
            const row = el("div", "pregame-postseason-magic-row");
            const logo = el("img", "pregame-postseason-logo");
            logo.src = teamLogoUrl(standing.team);
            logo.alt = "";
            logo.loading = "lazy";
            logo.decoding = "async";
            logo.addEventListener("error", () => logo.remove(), { once: true });
            const clinched = !standing.eliminated &&
                (/[xyzw]/i.test(standing.clinchIndicator) || standing.magicNumber === 0);
            const condition = postseasonMagicCondition(standing, clinched, date);
            row.append(
                el("span", "pregame-postseason-magic-seed", String(standing.displayRank)),
                logo,
                el("strong", "", teamCode(standing.team)),
                el("span", "pregame-postseason-magic-record", `${standing.wins}-${standing.losses}`),
                el(
                    "span",
                    `pregame-postseason-magic-value${clinched ? " is-clinched" : ""}${standing.eliminated ? " is-eliminated" : ""}`,
                    standing.eliminated
                        ? "敗退決定"
                        : clinched
                        ? "進出決定"
                        : Number.isFinite(standing.magicNumber)
                            ? `M${standing.magicNumber}`
                            : "–"
                ),
                el("span", "pregame-postseason-magic-condition", condition)
            );
            if (standing.challengers.length) {
                row.title = `圏外の対象球団: ${standing.challengers.map((challenger) =>
                    `${teamCode(challenger.team)} (${challenger.wins}-${challenger.losses})`
                ).join("、")}`;
            }
            rows.append(row);
        });
        panel.append(rows);
        return panel;
    };

    const renderPostseasonPicture = async (
        standings,
        date,
        postseasonWindow,
        knownSeriesResults = null
    ) => {
        const snapshotDate = previousDate(date);
        const postseasonStarted = postseasonWindow?.postseasonStartDate <= date;
        const postseasonSection = section(
            "ポストシーズン・ピクチャー",
            postseasonStarted
                ? "ポストシーズン開幕時点の組み合わせ"
                : `${formatDate(snapshotDate)}終了時点 / 現在の順位による仮想配置`
        );
        postseasonSection.classList.add("pregame-postseason-section");
        const standingsLink = el("a", "pregame-postseason-standings-link", "ポストシーズン・ピクチャー");
        standingsLink.href = "https://www.mlb.com/standings";
        standingsLink.target = "_blank";
        standingsLink.rel = "noopener noreferrer";
        postseasonSection.querySelector(".pregame-section-header h3")?.replaceChildren(standingsLink);
        const al = postseasonSeeds(standings, "AL");
        const nl = postseasonSeeds(standings, "NL");
        if (al.length < 6 || nl.length < 6) {
            postseasonSection.append(empty("ポストシーズン進出枠を表示できる順位データがありません。"));
            return postseasonSection;
        }

        const allSeeds = [...al, ...nl];
        const standingsByTeam = new Map(allSeeds.map((standing) => [
            Number(standing?.team?.id),
            standing
        ]));
        const seriesResults = knownSeriesResults ?? await getPostseasonSeriesResults(
            postseasonWindow?.postseasonStartDate ?? `${date.slice(0, 4)}-09-01`,
            date
        );
        const series = (gameType, league, upper, lower) =>
            findPostseasonSeries(seriesResults, gameType, league, upper, lower);
        const winner = (value) => postseasonSeriesWinner(value, standingsByTeam);

        const alWild36 = series("F", "AL", al[2], al[5]);
        const alWild45 = series("F", "AL", al[3], al[4]);
        const nlWild45 = series("F", "NL", nl[3], nl[4]);
        const nlWild36 = series("F", "NL", nl[2], nl[5]);
        const alWild36Winner = winner(alWild36);
        const alWild45Winner = winner(alWild45);
        const nlWild45Winner = winner(nlWild45);
        const nlWild36Winner = winner(nlWild36);

        const alDivisionTwo = series("D", "AL", al[1], alWild36Winner);
        const alDivisionOne = series("D", "AL", al[0], alWild45Winner);
        const nlDivisionOne = series("D", "NL", nl[0], nlWild45Winner);
        const nlDivisionTwo = series("D", "NL", nl[1], nlWild36Winner);
        const alDivisionTwoWinner = winner(alDivisionTwo);
        const alDivisionOneWinner = winner(alDivisionOne);
        const nlDivisionOneWinner = winner(nlDivisionOne);
        const nlDivisionTwoWinner = winner(nlDivisionTwo);

        const alChampionship = series(
            "L", "AL", alDivisionTwoWinner, alDivisionOneWinner
        );
        const nlChampionship = series(
            "L", "NL", nlDivisionOneWinner, nlDivisionTwoWinner
        );
        const alChampion = winner(alChampionship);
        const nlChampion = winner(nlChampionship);
        const worldSeries = series("W", "MLB", alChampion, nlChampion);

        const scroll = el("div", "pregame-postseason-scroll");
        const board = el("div", "pregame-postseason-board");
        board.append(
            postseasonStage("AL ワイルドカード", [
                postseasonMatchup("第3シード対第6シード", al[2], al[5], "勝者", "勝者", "現地 9/29・30・10/1*", 2, alWild36?.wins),
                postseasonMatchup("第4シード対第5シード", al[3], al[4], "勝者", "勝者", "現地 9/29・30・10/1*", 2, alWild45?.wins)
            ], "pregame-postseason-stage-wildcard"),
            postseasonStage("AL地区シリーズ", [
                postseasonMatchup("第2シードはBYE", al[1], alWild36Winner, "", "3位対6位の勝者", "現地 10/3・5・7・8*・10*", 3, alDivisionTwo?.wins),
                postseasonMatchup("第1シードはBYE", al[0], alWild45Winner, "", "4位対5位の勝者", "現地 10/3・5・7・8*・10*", 3, alDivisionOne?.wins)
            ]),
            postseasonStage("AL優勝決定シリーズ", [
                postseasonMatchup("リーグ優勝決定戦", alDivisionTwoWinner, alDivisionOneWinner, "地区シリーズ勝者", "地区シリーズ勝者", "現地 10/12・13・15・16・17*・19*・20*", 4, alChampionship?.wins)
            ], "pregame-postseason-stage-championship"),
            postseasonStage("WORLD SERIES", [
                postseasonMatchup("ワールドシリーズ", alChampion, nlChampion, "AL優勝球団", "NL優勝球団", "現地 10/23・24・26・27・28*・30*・31*", 4, worldSeries?.wins)
            ], "pregame-postseason-stage-world-series"),
            postseasonStage("NL優勝決定シリーズ", [
                postseasonMatchup("リーグ優勝決定戦", nlDivisionOneWinner, nlDivisionTwoWinner, "地区シリーズ勝者", "地区シリーズ勝者", "現地 10/11・12・14・15・16*・18*・19*", 4, nlChampionship?.wins)
            ], "pregame-postseason-stage-championship"),
            postseasonStage("NL地区シリーズ", [
                postseasonMatchup("第1シードはBYE", nl[0], nlWild45Winner, "", "4位対5位の勝者", "現地 10/3・4・6・7*・9*", 3, nlDivisionOne?.wins),
                postseasonMatchup("第2シードはBYE", nl[1], nlWild36Winner, "", "3位対6位の勝者", "現地 10/3・4・6・7*・9*", 3, nlDivisionTwo?.wins)
            ]),
            postseasonStage("NL ワイルドカード", [
                postseasonMatchup("第4シード対第5シード", nl[3], nl[4], "勝者", "勝者", "現地 9/29・30・10/1*", 2, nlWild45?.wins),
                postseasonMatchup("第3シード対第6シード", nl[2], nl[5], "勝者", "勝者", "現地 9/29・30・10/1*", 2, nlWild36?.wins)
            ], "pregame-postseason-stage-wildcard")
        );
        scroll.append(board);
        const magic = el("div", "pregame-postseason-magic");
        const [alMagic, nlMagic] = await Promise.all([
            postseasonMagicPanel(standings, "AL", snapshotDate),
            postseasonMagicPanel(standings, "NL", snapshotDate)
        ]);
        magic.append(
            alMagic,
            nlMagic
        );
        const magicNote = el(
            "p",
            "pregame-postseason-magic-note",
            "Mは圏外球団の残り試合と、確定済みの直接対決タイブレーカーを基準に算出しています。"
        );
        const clinchedTeamCount = new Set([...standings.values()]
            .filter((standing) => /[xyzw]/i.test(String(standing?.clinchIndicator ?? "")))
            .map((standing) => Number(standing?.team?.id))
            .filter(Number.isFinite)).size;
        const magicContent = clinchedTeamCount >= 12
            ? (() => {
                const details = el("details", "pregame-postseason-magic-details");
                details.append(
                    el(
                        "summary",
                        "pregame-postseason-magic-summary",
                        "進出マジック（全12球団決定）"
                    ),
                    magic,
                    magicNote
                );
                return details;
            })()
            : null;
        postseasonSection.append(
            el(
                "p",
                "pregame-postseason-note",
                postseasonStarted
                    ? "終了済み試合を★、未勝利分を☆で表示し、勝ち抜け確定後は次ラウンドへ自動反映します。日程は現地日付、*は必要時。"
                    : "シーズン終了時の組み合わせではありません。対象日の試合前に確定していた順位から算出しています。日程は現地日付、*は必要時。"
            ),
            scroll,
            magicContent || magic
        );
        if (!magicContent) postseasonSection.append(magicNote);
        return postseasonSection;
    };

    const formatStandingsGap = (value) => {
        const text = String(value ?? "").trim();
        if (!text || text === "-" || text === "—") return "0.0";
        const number = Number.parseFloat(text.replace("+", ""));
        return Number.isFinite(number) ? number.toFixed(1) : text;
    };

    const wildCardLine = (standing) => {
        if (!standing) return "順位未確定";
        if (standing.divisionLeader) {
            const opponent = standing.secondPlaceTeam
                ? teamJapaneseShortName(standing.secondPlaceTeam)
                : "2位チーム";
            return `同地区2位 ${opponent}と${formatStandingsGap(standing.secondPlaceGamesBack)}差`;
        }
        const rank = Number.isFinite(standing.wildCardRank)
            ? `${standing.wildCardRank}位`
            : "順位未確定";
        return `${standing.leagueCode}ワイルドカード ${rank}`;
    };

    const shouldShowWildCard = (officialDate) => {
        const match = String(officialDate ?? "").match(/^\d{4}-(\d{2})-(\d{2})$/);
        if (!match) return false;
        return Number(match[1]) >= 8;
    };

    const wildCardLink = (standing) => {
        const wrapper = el("small", "pregame-header-wild-card");
        const link = el("a", "pregame-header-wild-card-link", wildCardLine(standing));
        link.href = "https://www.mlb.com/standings/wild-card";
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.setAttribute("aria-label", `${wildCardLine(standing)}：MLB公式順位表を開く`);
        wrapper.append(link);
        return wrapper;
    };

    const isDesktopGameDetailLayout = () =>
        navigator.maxTouchPoints === 0 &&
        window.matchMedia("screen and (min-width: 1101px) and (hover: hover) and (pointer: fine)").matches;

    const getTeamRecordsBeforeGame = (standings, sameDayGames, gamePk, gameDateTime, teamIds) => {
        const records = new Map(teamIds.map((teamId) => {
            const standing = standings.get(Number(teamId));
            const wins = Number(standing?.wins);
            const losses = Number(standing?.losses);
            return [Number(teamId), Number.isFinite(wins) && Number.isFinite(losses) ? { wins, losses } : null];
        }));
        const targetStart = Date.parse(String(gameDateTime ?? ""));
        if (!Number.isFinite(targetStart)) return records;
        sameDayGames.forEach((entry) => {
            if (Number(entry?.gamePk) === Number(gamePk) || !isFinal(entry)) return;
            const gameStart = Date.parse(String(entry?.gameDate ?? ""));
            if (!Number.isFinite(gameStart) || gameStart >= targetStart) return;
            const away = entry?.teams?.away ?? {};
            const home = entry?.teams?.home ?? {};
            const awayId = Number(away?.team?.id);
            const homeId = Number(home?.team?.id);
            if (!records.has(awayId) && !records.has(homeId)) return;
            const awayScore = Number(away?.score);
            const homeScore = Number(home?.score);
            const winnerId = away?.isWinner === true || (Number.isFinite(awayScore) && awayScore > homeScore)
                ? awayId
                : home?.isWinner === true || (Number.isFinite(homeScore) && homeScore > awayScore)
                    ? homeId
                    : 0;
            const loserId = winnerId === awayId ? homeId : winnerId === homeId ? awayId : 0;
            const winnerRecord = records.get(winnerId);
            const loserRecord = records.get(loserId);
            if (winnerRecord) winnerRecord.wins += 1;
            if (loserRecord) loserRecord.losses += 1;
        });
        return records;
    };

    const getTeamPostseasonRecordsBeforeGame = async (teamIds, date) => {
        const endDate = previousDate(date);
        const entries = await Promise.all(teamIds.map(async (teamId) => {
            const params = new URLSearchParams({
                stats: "byDateRange",
                group: "pitching",
                gameType: "P",
                startDate: "1901-01-01",
                endDate
            });
            const payload = await fetchJson(
                `${API_ROOT}/v1/teams/${teamId}/stats?${params}`,
                `pregame:team-postseason-record:${teamId}:${endDate}`
            ).catch(() => null);
            const stat = payload?.stats?.[0]?.splits?.[0]?.stat;
            return [Number(teamId), stat ? {
                wins: statNumber(stat.wins),
                losses: statNumber(stat.losses),
                postseasonCareer: true
            } : null];
        }));
        return new Map(entries);
    };

    const formatGameTime = (dateTime, timeZone) => {
        if (!dateTime) return "時刻未定";
        const value = new Date(dateTime);
        if (Number.isNaN(value.getTime())) return "時刻未定";
        return new Intl.DateTimeFormat("en-US", {
            timeZone,
            hour: "numeric",
            minute: "2-digit",
            hour12: true
        }).format(value);
    };

    const gameCardFirstPitchLabel = (game) => {
        if (gameCardStatusLabel(game) !== "試合前") return "";
        const value = new Date(game?.gameDate);
        if (Number.isNaN(value.getTime())) return "";
        const time = new Intl.DateTimeFormat("ja-JP", {
            timeZone: "Asia/Tokyo",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false
        }).format(value);
        return `JST ${time} FP`;
    };

    const renderSeriesStars = (team, seriesStanding, extraClass = "") => {
        const stars = el("span", `pregame-series-stars${extraClass ? ` ${extraClass}` : ""}`);
        if (!seriesStanding) return stars;
        const wins = seriesStanding.wins.get(Number(team?.id)) ?? 0;
        const starCount = Number(seriesStanding.starCount ?? seriesStanding.totalGames);
        for (let index = 0; index < starCount; index += 1) {
            stars.append(el("span", index < wins ? "pregame-series-star won" : "pregame-series-star", index < wins ? "★" : "☆"));
        }
        stars.setAttribute(
            "aria-label",
            `${teamJapaneseName(team)} ${seriesStanding.gameType === "R" ? `このカード${seriesStanding.totalGames}試合中` : `シリーズ`} ${wins}勝`
        );
        return stars;
    };

    const postseasonReferenceUrl = (gameType, awayTeam, homeTeam, season, seedByTeam) => {
        const league = Number(awayTeam?.league?.id) === 104 ? "NL" : "AL";
        const type = String(gameType ?? "").toUpperCase();
        if (!Number.isInteger(season) || !["F", "D", "L", "W"].includes(type)) return "";
        if (type === "W") return `https://www.baseball-reference.com/postseason/${season}_WS.shtml`;
        if (type === "L") return `https://www.baseball-reference.com/postseason/${season}_${league}CS.shtml`;
        const seeds = [awayTeam, homeTeam]
            .map((team) => Number(seedByTeam.get(Number(team?.id))))
            .filter(Number.isFinite);
        const bestSeed = seeds.length ? Math.min(...seeds) : 0;
        const seriesNumber = type === "F"
            ? bestSeed === 3 ? 1 : bestSeed === 4 ? 2 : 0
            : bestSeed === 1 ? 1 : bestSeed === 2 ? 2 : 0;
        return seriesNumber
            ? `https://www.baseball-reference.com/postseason/${season}_${league}${type === "F" ? "WC" : "DS"}${seriesNumber}.shtml`
            : `https://www.baseball-reference.com/postseason/${season}.shtml`;
    };

    const postseasonSeriesLabel = (gameType, awayTeam) => {
        const league = Number(awayTeam?.league?.id) === 104 ? "NL" : "AL";
        return ({
            F: `${league}ワイルドカードシリーズ`,
            D: `${league}地区シリーズ`,
            L: `${league}リーグ優勝決定シリーズ`,
            W: "ワールドシリーズ"
        })[String(gameType ?? "")] ?? "";
    };

    const postseasonSeedLabel = (standing) => {
        if (!standing) return "シード未確定";
        const seed = Number.isFinite(standing.seed)
            ? standing.seed
            : standing.divisionLeader
            ? standing.leagueRank
            : Number.isFinite(standing.wildCardRank)
                ? 3 + standing.wildCardRank
                : null;
        return Number.isFinite(seed)
            ? `${standing.leagueCode} 第${seed}シード`
            : `${standing.leagueCode} シード未確定`;
    };

    const setMatchupHeader = (
        awayTeam,
        homeTeam,
        standings,
        game,
        feed,
        gamePk,
        articles,
        seriesStanding,
        pregameRecords
    ) => {
        const dateTime = feed?.gameData?.datetime?.dateTime ?? game?.gameDate;
        const officialDate = feed?.gameData?.datetime?.officialDate ??
            game?.officialDate ?? String(dateTime ?? "").slice(0, 10);
        const season = Number(feed?.gameData?.game?.season ?? game?.season ?? officialDate.slice(0, 4));
        const gameType = String(feed?.gameData?.game?.type ?? game?.gameType ?? "R");
        const postseasonLabel = postseasonSeriesLabel(gameType, awayTeam);
        const isPostseason = Boolean(postseasonLabel);
        const showWildCard = shouldShowWildCard(officialDate);
        const postseasonSeedByTeam = isPostseason
            ? new Map(
                ["AL", "NL"].flatMap((leagueCode) =>
                    postseasonSeeds(standings, leagueCode).map((entry) => [
                        Number(entry?.team?.id),
                        entry.seed
                    ])
                )
            )
            : new Map();
        const teamBlock = (team) => {
            const block = el("span", "pregame-header-team");
            const teamId = Number(team?.id);
            const baseStanding = standings.get(teamId);
            const fallbackSeed = postseasonSeedByTeam.get(teamId);
            const standing = baseStanding && Number.isFinite(fallbackSeed)
                ? { ...baseStanding, seed: fallbackSeed }
                : baseStanding;
            const rank = Number.isFinite(standing?.rank) ? `${standing.rank}位` : "順位未確定";
            const slug = window.MLB_SCOREBOOK_TEAM_SLUGS_BY_ID?.[Number(team?.id)];
            const teamName = el(slug ? "a" : "strong", "pregame-header-team-name", teamJapaneseName(team));
            if (slug) {
                teamName.href = `https://www.mlb.com/${slug}`;
                teamName.target = "_blank";
                teamName.rel = "noopener noreferrer";
            }
            const links = el("span", "pregame-team-official-links");
            const [xAccount, instagramAccount] = TEAM_SOCIAL_ACCOUNTS[Number(team?.id)] ?? [];
            if (xAccount) {
                const xLink = el("a", "pregame-team-social-link pregame-team-x-link");
                xLink.href = `https://x.com/${xAccount}`;
                xLink.target = "_blank";
                xLink.rel = "noopener noreferrer";
                xLink.setAttribute("aria-label", `${teamJapaneseName(team)}公式X`);
                xLink.innerHTML = '<svg class="pregame-social-logo" viewBox="0 0 24 24" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.657l-5.214-6.817-5.967 6.817H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z"/></svg>';
                links.append(xLink);
            }
            if (instagramAccount) {
                const instagramLink = el("a", "pregame-team-social-link pregame-team-instagram-link");
                instagramLink.href = `https://www.instagram.com/${instagramAccount}/`;
                instagramLink.target = "_blank";
                instagramLink.rel = "noopener noreferrer";
                instagramLink.setAttribute("aria-label", `${teamJapaneseName(team)}公式Instagram`);
                instagramLink.innerHTML = '<svg class="pregame-social-logo" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.25" y="3.25" width="17.5" height="17.5" rx="5.25" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="4.1" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="17.55" cy="6.55" r="1.25" fill="currentColor"/></svg>';
                links.append(instagramLink);
            }
            const teamArticle = articles.find((article) => articleHasTeam(article, Number(team?.id)));
            if (teamArticle?.url) {
                const articleLink = el("a", "pregame-team-social-link pregame-team-mlb-link", "MLB");
                articleLink.href = teamArticle.url;
                articleLink.target = "_blank";
                articleLink.rel = "noopener noreferrer";
                articleLink.title = teamArticle.headline;
                articleLink.setAttribute("aria-label", `${teamJapaneseName(team)}のMLB公式記事：${teamArticle.headline}`);
                links.append(articleLink);
            }
            block.append(
                teamName,
                ...(isPostseason ? [el(
                    "span",
                    "pregame-header-world-series-titles",
                    `ワールドシリーズ優勝${WORLD_SERIES_TITLES_BY_TEAM_ID.get(Number(team?.id)) ?? 0}回`
                )] : []),
                ...(pregameRecords ? [el(
                    "span",
                    "pregame-header-record",
                    (() => {
                        const record = pregameRecords.get(Number(team?.id));
                        return record
                            ? `${record.postseasonCareer ? "PS通算 " : ""}` +
                                `${record.wins}勝${record.losses}敗`
                            : "—";
                    })()
                )] : []),
                el(
                    "small",
                    "",
                    isPostseason
                        ? postseasonSeedLabel(standing)
                        : `${standing?.division ?? "所属地区未確定"}　${rank}`
                ),
                ...(showWildCard && !isPostseason ? [wildCardLink(standing)] : []),
                links
            );
            return block;
        };
        dom.title.className = "pregame-matchup-heading";
        if (seriesStanding) dom.title.classList.add("pregame-series-standing-active");
        if (seriesStanding) dom.title.classList.add("pregame-series-game-heading");
        if (isPostseason) dom.title.classList.add("pregame-postseason-matchup-heading");
        if (showWildCard) dom.title.classList.add("pregame-wild-card-active");
        dom.title.parentElement?.classList.add("pregame-matchup-title-block");
        const matchupHeading = seriesStanding
            ? [
                teamBlock(awayTeam),
                renderSeriesStars(awayTeam, seriesStanding),
                el("span", "pregame-header-versus", "VS."),
                renderSeriesStars(homeTeam, seriesStanding),
                teamBlock(homeTeam)
            ]
            : [teamBlock(awayTeam), el("span", "pregame-header-versus", "VS."), teamBlock(homeTeam)];
        const seriesGameNumber = Number(seriesStanding?.seriesGameNumber);
        const totalSeriesGames = Number(seriesStanding?.totalGames);
        const seriesGameLabel = Number.isInteger(seriesGameNumber)
            ? isPostseason
                ? `${postseasonLabel} GAME ${seriesGameNumber}`
                : `GAME ${seriesGameNumber}/${totalSeriesGames}`
            : postseasonLabel;
        const referenceUrl = isPostseason
            ? postseasonReferenceUrl(gameType, awayTeam, homeTeam, season, postseasonSeedByTeam)
            : "";
        const seriesTitle = seriesGameLabel
            ? el(referenceUrl ? "a" : "span", "pregame-postseason-series-title", seriesGameLabel)
            : null;
        if (seriesTitle && referenceUrl) {
            seriesTitle.href = referenceUrl;
            seriesTitle.target = "_blank";
            seriesTitle.rel = "noopener noreferrer";
            seriesTitle.title = `${postseasonLabel}（Baseball-Reference）`;
        }
        dom.title.replaceChildren(
            ...(seriesTitle ? [seriesTitle] : []),
            ...matchupHeading
        );
        const venue = venueLabel(feed?.gameData?.venue ?? game?.venue) || "球場未定";
        dom.subtitle.className = "pregame-matchup-meta-line";
        dom.subtitle.replaceChildren(
            el("span", "pregame-matchup-date", formatDate(officialDate)),
            el("span", "pregame-matchup-venue", venue),
            el("span", "pregame-matchup-times",
                `ET ${formatGameTime(dateTime, "America/New_York")}　｜　` +
                `JST ${formatGameTime(dateTime, "Asia/Tokyo")}`
            ),
            el("button", "pregame-score-load-button", "スコア取得")
        );
        const scoreButton = dom.subtitle.querySelector(".pregame-score-load-button");
        scoreButton.type = "button";
        scoreButton.dataset.pregameScoreGame = String(gamePk);
    };

    const section = (title, subtitle = "") => {
        const wrapper = el("section", "pregame-section");
        const header = el("header", "pregame-section-header");
        header.append(el("h3", "", title));
        if (subtitle) header.append(el("span", "", subtitle));
        wrapper.append(header);
        return wrapper;
    };

    const empty = (text) => el("div", "pregame-empty", text);

    const renderArticles = (articles, emptyText = "該当するMLB・球団公式記事はありません。") => {
        const list = el("div", "pregame-article-list");
        if (!articles.length) return empty(emptyText);
        articles.slice(0, 8).forEach((article) => {
            const row = el("div", "pregame-article-row");
            const link = el("a", "", article.summaryJa || article.headline);
            link.href = article.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            if (article.summaryJa && article.headline) link.title = article.headline;
            row.append(link);
            list.append(row);
        });
        return list;
    };

    const renderTransactions = (transactions) => {
        if (!transactions.length) {
            return empty("対象期間のトレード・ロースター異動はありません。");
        }
        const list = el("div", "pregame-article-list");
        transactions.slice(0, 8).forEach((transaction) => {
            const row = el("div", "pregame-article-row pregame-transaction-row");
            row.append(el("span", "pregame-transaction-meta",
                `${compactDate(transaction.date)}　${transaction.teamDisplayCode}　`
            ));
            if (transaction.personId) {
                const playerLink = el("a", "pregame-transaction-player", transaction.personDisplayName);
                playerLink.href = `https://www.mlb.com/player/${transaction.personId}`;
                playerLink.target = "_blank";
                playerLink.rel = "noopener noreferrer";
                row.append(playerLink);
            } else {
                row.append(el("span", "pregame-transaction-player", transaction.personDisplayName));
            }
            row.append(el("span", "pregame-transaction-action", `　${transaction.action}`));
            list.append(row);
        });
        return list;
    };

    const PREGAME_STATS_DEFINITIONS = Object.freeze({
        hitting: Object.freeze([
            { category: "battingAverage", field: "avg", label: "打率", rate: true },
            { category: "homeRuns", field: "homeRuns", label: "本塁打" },
            { category: "runsBattedIn", field: "rbi", label: "打点" },
            { category: "hits", field: "hits", label: "安打数" },
            { category: "stolenBases", field: "stolenBases", label: "盗塁" },
            { category: "walks", field: "baseOnBalls", label: "四球" },
            { category: "onBasePlusSlugging", field: "ops", label: "OPS", rate: true },
            { category: "onBasePercentage", field: "obp", label: "出塁率", rate: true }
        ]),
        pitching: Object.freeze([
            { category: "earnedRunAverage", field: "era", label: "防御率", rate: true, lower: true },
            { category: "wins", field: "wins", label: "勝利数" },
            { category: "saves", field: "saves", label: "セーブ数" },
            { category: "gamesPlayed", field: "gamesPlayed", label: "登板数" },
            { category: "strikeouts", field: "strikeOuts", label: "奪三振" }
        ])
    });

    // MLB公式リーグリーダー（2000～2026年）を部門・選手ごとに照合。
    // 回数はリーグ移籍をまたいで通算し、同率1位も各1回として数える。
    const SEASON_TITLE_COUNTS = Object.freeze({
        2026: Object.freeze({
            battingAverage: Object.freeze({ 670541: 1, 672515: 1 }),
            homeRuns: Object.freeze({ 624413: 2, 691718: 1, 656941: 3 }),
            runsBattedIn: Object.freeze({ 624413: 2, 676475: 1 }),
            hits: Object.freeze({ 650490: 1, 672640: 1 }),
            stolenBases: Object.freeze({ 802415: 1, 683083: 1 }),
            walks: Object.freeze({ 670541: 1, 547180: 3 }),
            onBasePlusSlugging: Object.freeze({ 670541: 1, 691718: 1 }),
            onBasePercentage: Object.freeze({ 670541: 1, 681198: 1 }),
            earnedRunAverage: Object.freeze({ 693645: 1, 694819: 1 }),
            wins: Object.freeze({ 543243: 1, 650911: 1 }),
            saves: Object.freeze({ 641329: 1, 671922: 1, 695243: 1, 676617: 1 }),
            gamesPlayed: Object.freeze({ 689254: 1, 656271: 1 }),
            strikeouts: Object.freeze({ 668909: 1, 694819: 1 })
        })
    });

    const pregameTeamStatsDefinitions = (group) =>
        PREGAME_STATS_DEFINITIONS[group].flatMap((definition) =>
            definition.category === "earnedRunAverage"
                ? [
                    { ...definition, label: "先発防御率", pitcherRole: "starter" },
                    { ...definition, label: "救援防御率", pitcherRole: "reliever" }
                ]
                : [definition]
        );

    const pregameTeamStatsDefinitionKey = (group, definition) =>
        `${group}:${definition.category}:${definition.pitcherRole ?? "all"}`;

    const matchesPregamePitcherRole = (definition, entry) => {
        if (!definition.pitcherRole) return true;
        const games = statNumber(entry?.stat?.gamesPlayed);
        const starts = statNumber(entry?.stat?.gamesStarted);
        const reliefGames = Math.max(1, games - starts);
        return definition.pitcherRole === "starter"
            ? starts >= reliefGames
            : starts < reliefGames;
    };

    const pregameTeamAggregate = (definition, entries) => {
        const roleEntries = entries.filter((entry) => matchesPregamePitcherRole(definition, entry));
        const total = (field) => roleEntries.reduce(
            (sum, entry) => sum + statNumber(entry?.stat?.[field]),
            0
        );
        const labels = {
            battingAverage: "チーム打率",
            onBasePercentage: "チーム出塁率",
            homeRuns: "チーム総本塁打",
            runsBattedIn: "チーム総打点",
            hits: "チーム総安打",
            stolenBases: "チーム総盗塁",
            walks: "チーム総四球",
            onBasePlusSlugging: "チームOPS",
            wins: "チーム総勝利",
            saves: "チーム総セーブ",
            gamesPlayed: "投手総登板",
            strikeouts: "チーム総奪三振"
        };
        let value;
        if (definition.category === "earnedRunAverage") {
            const outs = roleEntries.reduce(
                (sum, entry) => sum + inningsToOuts(entry?.stat?.inningsPitched),
                0
            );
            value = outs ? total("earnedRuns") * 27 / outs : null;
        } else if (definition.category === "battingAverage") {
            value = total("atBats") ? total("hits") / total("atBats") : null;
        } else if (definition.category === "onBasePercentage") {
            const denominator = total("atBats") + total("baseOnBalls") +
                total("hitByPitch") + total("sacFlies");
            value = denominator
                ? (total("hits") + total("baseOnBalls") + total("hitByPitch")) / denominator
                : null;
        } else if (definition.category === "onBasePlusSlugging") {
            const atBats = total("atBats");
            const onBaseDenominator = atBats + total("baseOnBalls") +
                total("hitByPitch") + total("sacFlies");
            const obp = onBaseDenominator
                ? (total("hits") + total("baseOnBalls") + total("hitByPitch")) /
                    onBaseDenominator
                : 0;
            value = atBats ? obp + total("totalBases") / atBats : null;
        } else {
            value = total(definition.field);
        }
        const label = definition.category === "earnedRunAverage"
            ? (definition.pitcherRole === "reliever" ? "救援防御率" : "先発防御率")
            : labels[definition.category] ?? `チーム${definition.label}`;
        const formatted = value == null
            ? "—"
            : formatPregameLeaderboardValue(definition, value);
        return { value, label, formatted };
    };

    const formatPregameLeaderboardValue = (definition, value) => {
        const numeric = Number.parseFloat(value);
        if (!Number.isFinite(numeric)) return "—";
        if (definition.category === "battingAverage" ||
            definition.category === "onBasePercentage" ||
            definition.category === "onBasePlusSlugging") {
            return numeric.toFixed(3).replace(/^0/, "");
        }
        if (definition.category === "earnedRunAverage") return numeric.toFixed(2);
        return String(Math.round(numeric));
    };

    const getPregameLeagueLeaders = async (
        date,
        leagueId,
        group,
        definitions,
        gameType = "R"
    ) => {
        const season = Number(date.slice(0, 4));
        const endDate = previousDate(date);
        const params = new URLSearchParams({
            leaderCategories: definitions.map(({ category }) => category).join(","),
            statGroup: group,
            statType: "byDateRange",
            sportId: "1",
            leagueId: String(leagueId),
            gameType,
            startDate: `${season}-01-01`,
            endDate,
            limit: "100"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/stats/leaders?${params}`,
            `pregame:stats-leaders:${gameType}:${leagueId}:${group}:${endDate}`
        ).catch(() => null);
        return new Map((payload?.leagueLeaders ?? []).map((category) => [
            String(category?.leaderCategory ?? ""),
            category?.leaders ?? []
        ]));
    };

    const getPregamePostseasonLeagueLeaders = async (
        date,
        leagueId,
        group,
        definitions
    ) => {
        const season = Number(date.slice(0, 4));
        const endDate = previousDate(date);
        const params = new URLSearchParams({
            stats: "byDateRange",
            group,
            leagueIds: String(leagueId),
            sportIds: "1",
            gameType: "P",
            startDate: `${season}-01-01`,
            endDate,
            playerPool: "ALL",
            limit: "2000"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/stats?${params}`,
            `pregame:postseason-leaders:${leagueId}:${group}:${endDate}`
        ).catch(() => null);
        const splits = payload?.stats?.[0]?.splits ?? [];
        return new Map(definitions.map((definition) => {
            const leaders = splits
                .map((split) => ({
                    person: split?.player,
                    team: split?.team,
                    stat: split?.stat ?? {},
                    value: split?.stat?.[definition.field]
                }))
                .filter((entry) =>
                    Number.isFinite(Number(entry.value)) &&
                    statNumber(entry.stat?.gamesPlayed) > 0 &&
                    matchesPregamePitcherRole(definition, entry) &&
                    (definition.category !== "saves" || statNumber(entry.value) > 0)
                )
                .sort((left, right) => definition.lower
                    ? Number(left.value) - Number(right.value)
                    : Number(right.value) - Number(left.value))
                .map((entry, index) => ({ ...entry, rank: index + 1 }));
            return [definition.category, leaders];
        }));
    };

    const renderPregameStatsRows = (definition, rows) => {
        const block = el("div", "pregame-stats-table-block");
        const table = el("table", "pregame-stats-table");
        const body = document.createElement("tbody");
        const truncated = rows.length >= 8;
        const displayedRows = truncated ? rows.slice(0, 7) : rows;
        displayedRows.forEach((entry) => {
            const row = document.createElement("tr");
            const teamId = Number(entry?.team?.id);
            if (Number.isFinite(teamId)) row.dataset.teamId = String(teamId);
            const rankCell = el("td", "pregame-stats-rank", entry.rank ? String(entry.rank) : "—");
            const playerCell = document.createElement("td");
            const titleCount = Number(entry?.titleCount);
            const playerLabel = playerName(entry.person) +
                (Number.isInteger(titleCount) && titleCount > 0
                    ? `（${titleCount === 1 ? "初" : titleCount}）`
                    : "");
            const playerLink = el("a", "pregame-stats-player", playerLabel);
            playerLink.href = `https://www.mlb.com/player/${Number(entry?.person?.id)}`;
            playerLink.target = "_blank";
            playerLink.rel = "noopener noreferrer";
            playerCell.append(playerLink);
            const teamCell = el("td", "pregame-stats-team");
            const teamLogo = createFreeAgentTeamLogo(entry.team, teamCode(entry.team));
            teamLogo.classList.add("pregame-stats-team-logo");
            teamCell.append(teamLogo);
            row.append(
                rankCell,
                playerCell,
                teamCell,
                el(
                    "td",
                    "pregame-stats-value",
                    formatPregameLeaderboardValue(definition, entry.value)
                )
            );
            body.append(row);
        });
        if (!displayedRows.length) {
            const row = document.createElement("tr");
            const cell = el("td", "pregame-stats-empty", "該当データなし");
            cell.colSpan = 4;
            row.append(cell);
            body.append(row);
        }
        table.append(body);
        block.append(table);
        if (truncated) {
            const hiddenCount = rows.length - displayedRows.length;
            const hiddenLabel = hiddenCount <= 2 ? `他${hiddenCount}名` : "他多数";
            block.append(el("div", "pregame-stats-many", hiddenLabel));
        }
        return block;
    };

    const rankPregameJapaneseEntries = (definition, entries, leaders) => {
        return entries
            .filter((entry) => Number.isFinite(Number(entry.value)))
            .map((entry) => {
                const ranked = leaders.find((leader) =>
                    Number(leader?.person?.id) === Number(entry?.person?.id)
                );
                return { ...entry, rank: Number(ranked?.rank) || null };
            })
            .sort((left, right) => {
                if (left.rank && right.rank) return left.rank - right.rank;
                if (left.rank) return -1;
                if (right.rank) return 1;
                return definition.lower
                    ? Number(left.value) - Number(right.value)
                    : Number(right.value) - Number(left.value);
            });
    };

    const renderPregameStatsTable = (
        definition,
        leaders,
        japaneseEntries,
        titleCounts = null
    ) => {
        const card = el("section", "pregame-stats-card");
        card.append(el("h5", "pregame-stats-card-title", definition.label));
        const tables = el("div", "pregame-stats-card-tables");
        const leaguePanel = el("section", "pregame-stats-table-panel");
        const topFive = leaders
            .filter((leader) => {
                const rank = Number(leader?.rank);
                return rank >= 1 && rank <= 5;
            })
            .map((leader) => ({
                rank: Number(leader?.rank),
                person: leader?.person,
                team: leader?.team,
                value: leader?.value,
                titleCount: Number(leader?.rank) === 1
                    ? titleCounts?.[definition.category]?.[Number(leader?.person?.id)]
                    : null
            }));
        leaguePanel.append(renderPregameStatsRows(definition, topFive));

        const japanesePanel = el("section", "pregame-stats-table-panel");
        const rankedJapaneseEntries = rankPregameJapaneseEntries(
            definition,
            japaneseEntries,
            leaders
        ).map((entry) => ({
            ...entry,
            titleCount: Number(entry.rank) === 1
                ? titleCounts?.[definition.category]?.[Number(entry?.person?.id)]
                : null
        }));
        japanesePanel.append(renderPregameStatsRows(definition, rankedJapaneseEntries));
        tables.append(leaguePanel, japanesePanel);
        card.append(tables);
        return card;
    };

    const getPregameTeamStats = async (date, team, group, gameType = "R") => {
        const season = Number(date.slice(0, 4));
        const endDate = previousDate(date);
        const params = new URLSearchParams({
            stats: "byDateRange",
            group,
            teamId: String(team.id),
            sportIds: "1",
            gameType,
            startDate: `${season}-01-01`,
            endDate,
            playerPool: "ALL",
            limit: "1000"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/stats?${params}`,
            `pregame:team-stats:${gameType}:${team.id}:${group}:${endDate}`
        ).catch(() => null);
        return (payload?.stats?.[0]?.splits ?? []).map((split) => ({
            person: split?.player,
            team: split?.team ?? team,
            stat: split?.stat ?? {}
        }));
    };

    const getPregamePostseasonInfo = async (date) => {
        const season = Number(date.slice(0, 4));
        const params = new URLSearchParams({
            sportId: "1",
            startDate: `${season}-09-01`,
            endDate: `${season}-12-01`,
            gameTypes: "F,D,L,W"
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/schedule?${params}`,
            `pregame:postseason-teams:${season}`
        ).catch(() => null);
        const postseasonDates = (payload?.dates ?? [])
            .map((entry) => String(entry?.date ?? ""))
            .filter(Boolean)
            .sort();
        const teamIds = new Set((payload?.dates ?? [])
            .flatMap((entry) => entry?.games ?? [])
            .flatMap((game) => [game?.teams?.away?.team?.id, game?.teams?.home?.team?.id])
            .map(Number)
            .filter(Number.isFinite));
        const firstDate = postseasonDates[0] ?? "";
        const lastDate = postseasonDates[postseasonDates.length - 1] ?? "";
        return {
            teamIds,
            active: Boolean(firstDate && lastDate && date >= firstDate && date <= lastDate)
        };
    };

    const rankPregameTeamEntries = (
        definition,
        entries,
        leagueLeaders,
        minimumEraOuts = 0,
        minimumPlateAppearances = 0
    ) => entries
        .map((entry) => ({
            ...entry,
            value: entry.stat?.[definition.field]
        }))
        .filter((entry) =>
            Number.isFinite(Number(entry.value)) &&
            statNumber(entry.stat?.gamesPlayed) > 0 &&
            matchesPregamePitcherRole(definition, entry) &&
            (definition.category !== "earnedRunAverage" ||
                inningsToOuts(entry.stat?.inningsPitched) >= minimumEraOuts) &&
            (definition.category !== "saves" || statNumber(entry.value) > 0)
        )
        .sort((left, right) => {
            if (["battingAverage", "onBasePercentage"].includes(definition.category)) {
                const leftQualified = statNumber(left.stat?.plateAppearances) >=
                    minimumPlateAppearances;
                const rightQualified = statNumber(right.stat?.plateAppearances) >=
                    minimumPlateAppearances;
                if (leftQualified !== rightQualified) return leftQualified ? -1 : 1;
                if (!leftQualified) {
                    return statNumber(right.stat?.atBats) - statNumber(left.stat?.atBats) ||
                        Number(right.value) - Number(left.value);
                }
            }
            return definition.lower
                ? Number(left.value) - Number(right.value)
                : Number(right.value) - Number(left.value);
        })
        .map((entry, index) => ({
            ...entry,
            rank: index + 1,
            leagueRank: Number(leagueLeaders.find((leader) =>
                Number(leader?.person?.id) === Number(entry?.person?.id)
            )?.rank) || null
        }));

    const renderPregameTeamStatsCard = (
        definition,
        entries,
        leagueLeaders,
        minimumEraOuts,
        minimumPlateAppearances,
        comparisonTone = "",
        teamAggregate = null,
        titleCounts = null
    ) => {
        const card = el("section", "pregame-stats-card");
        if (comparisonTone) card.classList.add(`is-comparison-${comparisonTone}`);
        const title = definition.category === "earnedRunAverage" && minimumEraOuts
            ? `${definition.label}（${formatInnings(minimumEraOuts)}回以上）`
            : definition.label;
        const heading = el("h5", "pregame-stats-card-title");
        heading.append(el("span", "", title));
        if (teamAggregate) {
            const aggregate = el("span", "pregame-stats-team-aggregate");
            aggregate.append(
                el("span", "pregame-stats-team-aggregate-label", teamAggregate.label),
                el("strong", "pregame-stats-team-aggregate-value", teamAggregate.formatted)
            );
            heading.append(aggregate);
        }
        card.append(heading);
        const panel = el("section", "pregame-stats-table-panel");
        const rankedEntries = rankPregameTeamEntries(
                definition,
                entries,
                leagueLeaders,
                minimumEraOuts,
                minimumPlateAppearances
            ).slice(0, 5)
            .map((entry) => ({
                ...entry,
                titleCount: Number(entry.leagueRank) === 1
                    ? titleCounts?.[definition.category]?.[Number(entry?.person?.id)]
                    : null
            }));
        panel.append(renderPregameStatsRows(definition, rankedEntries));
        card.append(panel);
        return card;
    };

    const createPregameStatsTeamHeading = (team, label = "") => {
        const heading = el("h4", "pregame-stats-league-title pregame-stats-team-title");
        const logo = createFreeAgentTeamLogo(team, teamJapaneseName(team));
        logo.classList.add("pregame-stats-team-title-logo");
        heading.append(logo, el(
            "span",
            "pregame-stats-team-title-name",
            teamJapaneseName(team).replace(/^[A-Z]{2,4}\s+/, "")
        ));
        if (label) heading.append(el("small", "pregame-stats-team-title-group", label));
        return heading;
    };

    const renderPregameStatsSection = async (
        date,
        japanesePlayers,
        standings,
        regularSeasonComplete = false
    ) => {
        const season = Number(date.slice(0, 4));
        const titleCounts = regularSeasonComplete
            ? SEASON_TITLE_COUNTS[season] ?? null
            : null;
        const sectionElement = section("タイトル一覧", `${formatDate(previousDate(date))}終了時点`);
        sectionElement.classList.add("pregame-stats-section", "is-collapsed");
        const teams = new Map();
        standings.forEach((standing) => {
            if (standing?.team?.id) teams.set(Number(standing.team.id), standing.team);
        });
        const sortedTeams = [...teams.values()]
            .sort((left, right) => {
                const leftCity = TEAM_CITY_SORT_NAMES_BY_ID[Number(left?.id)] ??
                    String(left?.locationName ?? left?.name ?? "");
                const rightCity = TEAM_CITY_SORT_NAMES_BY_ID[Number(right?.id)] ??
                    String(right?.locationName ?? right?.name ?? "");
                return leftCity.localeCompare(rightCity, "en") ||
                    String(left?.name ?? "").localeCompare(String(right?.name ?? ""), "en");
            });
        let postseasonInfo = { teamIds: new Set(), active: false };
        const createTeamSelect = (placeholder, ariaLabel) => {
            const select = el("select", "pregame-stats-team-filter");
            select.setAttribute("aria-label", ariaLabel);
            select.dataset.placeholder = placeholder;
            return select;
        };
        const populateTeamSelect = (select, availableTeams) => {
            const previousValue = select.value;
            const placeholderOption = el("option", "", select.dataset.placeholder ?? "チーム選択");
            placeholderOption.value = "";
            select.replaceChildren(placeholderOption);
            availableTeams.forEach((team) => {
                const option = el(
                    "option",
                    "",
                    teamJapaneseName(team).replace(/^[A-Z]{2,4}\s+/, "")
                );
                option.value = String(team.id);
                select.append(option);
            });
            if (availableTeams.some((team) => String(team.id) === previousValue)) {
                select.value = previousValue;
            }
        };
        const headerControls = el("div", "pregame-stats-header-controls");
        const modes = el("div", "pregame-stats-modes");
        const modeButtons = [
            ["overall", "全体"],
            ["team", "チーム別"],
            ["compare", "2チーム比較"]
        ].map(([mode, label]) => {
            const button = el("button", "pregame-stats-mode", label);
            button.type = "button";
            button.dataset.mode = mode;
            button.setAttribute("aria-pressed", String(mode === "overall"));
            button.classList.toggle("active", mode === "overall");
            modes.append(button);
            return button;
        });
        const teamSelectA = createTeamSelect("チーム選択", "ランキングを表示する球団");
        const teamSelectB = createTeamSelect("比較する球団", "比較する2球団目");
        const seasonTypeSelect = el("select", "pregame-stats-season-filter");
        seasonTypeSelect.setAttribute("aria-label", "シーズン種別");
        [["R", "レギュラーシーズン"]].forEach(([value, label]) => {
            const option = el("option", "", label);
            option.value = value;
            seasonTypeSelect.append(option);
        });
        populateTeamSelect(teamSelectA, sortedTeams);
        populateTeamSelect(teamSelectB, sortedTeams);
        seasonTypeSelect.hidden = true;
        teamSelectA.hidden = true;
        teamSelectB.hidden = true;
        const toggle = el("button", "pregame-free-agent-toggle", "表示");
        toggle.type = "button";
        toggle.setAttribute("aria-expanded", "false");
        headerControls.append(modes, seasonTypeSelect, teamSelectA, teamSelectB, toggle);
        sectionElement.querySelector(".pregame-section-header")?.append(headerControls);
        toggle.addEventListener("click", () => {
            const collapsed = sectionElement.classList.toggle("is-collapsed");
            toggle.textContent = collapsed ? "表示" : "閉じる";
            toggle.setAttribute("aria-expanded", String(!collapsed));
            if (!collapsed) renderMode();
        });

        const loadJapaneseStats = () => Promise.all(japanesePlayers.map(async (person) => {
            const teamId = Number(person?.pregameTeamId ?? person?.currentTeam?.id);
            const standing = standings.get(teamId);
            const leagueCode = standing?.leagueCode;
            const team = standing?.team ?? person?.pregameRosterState?.team ?? person?.currentTeam ?? { id: teamId };
            const position = String(person?.primaryPosition?.abbreviation ?? "").toUpperCase();
            const twoWay = position === "TWP";
            const groups = twoWay ? ["hitting", "pitching"] : [position === "P" ? "pitching" : "hitting"];
            const stats = Object.fromEntries(await Promise.all(groups.map(async (group) => [
                group,
                await getPlayerSeasonStatsBeforeDate(person.id, season, group, date).catch(() => null)
            ])));
            return { person, team, leagueCode, groups, stats };
        }));
        let japaneseStats = [];

        const content = el("div", "pregame-stats-content");
        const leagueDefinitions = [
            { code: "AL", id: 103 },
            { code: "NL", id: 104 }
        ];
        const loadLeaderMap = async (gameType) => {
            const leaderRequests = await Promise.all(leagueDefinitions.flatMap(({ code, id }) =>
                Object.entries(PREGAME_STATS_DEFINITIONS).map(async ([group, definitions]) => ({
                code,
                group,
                leaders: gameType === "P"
                    ? await getPregamePostseasonLeagueLeaders(date, id, group, definitions)
                    : await getPregameLeagueLeaders(date, id, group, definitions, gameType)
                }))
            ));
            return new Map(leaderRequests.map((entry) => [
                `${entry.code}:${entry.group}`,
                entry.leaders
            ]));
        };
        const leadersBySeasonType = new Map();
        let activeLeadersByLeagueGroup = new Map();

        const renderOverall = () => {
            const fragment = document.createDocumentFragment();
            leagueDefinitions.forEach(({ code }) => {
                const league = el("section", "pregame-stats-league");
                league.append(el("h4", "pregame-stats-league-title", code));
                Object.entries(PREGAME_STATS_DEFINITIONS).forEach(([group, definitions]) => {
                    const groupElement = el("section", "pregame-stats-group");
                    groupElement.append(el(
                        "h5",
                        "pregame-stats-group-title",
                        group === "hitting" ? "打者" : "投手"
                    ));
                    const cards = el("div", "pregame-stats-grid");
                    const leaders = activeLeadersByLeagueGroup.get(`${code}:${group}`) ?? new Map();
                    definitions.forEach((definition) => {
                        const japaneseEntries = japaneseStats
                            .filter((entry) =>
                                entry.leagueCode === code &&
                                entry.groups.includes(group) &&
                                statNumber(entry.stats?.[group]?.gamesPlayed) > 0
                            )
                            .map((entry) => ({
                                person: entry.person,
                                team: entry.team,
                                value: entry.stats?.[group]?.[definition.field]
                            }))
                            .filter((entry) =>
                                definition.category !== "saves" || statNumber(entry.value) > 0
                            );
                        cards.append(renderPregameStatsTable(
                            definition,
                            leaders.get(definition.category) ?? [],
                            japaneseEntries,
                            titleCounts
                        ));
                    });
                    groupElement.append(cards);
                    league.append(groupElement);
                });
                fragment.append(league);
            });
            return fragment;
        };

        const getLeagueLeadersForTeam = (team, group, definition) => {
            const leagueCode = standings.get(Number(team.id))?.leagueCode;
            return activeLeadersByLeagueGroup.get(`${leagueCode}:${group}`)?.get(definition.category) ?? [];
        };

        const renderTeamColumn = (
            team,
            groups,
            stats,
            comparisonTones = {},
            showTeamAggregates = false
        ) => {
            const column = el("section", "pregame-stats-league");
            column.style.setProperty(
                "--pregame-stats-team-color",
                TEAM_CARD_COLORS[Number(team.id)] ?? "#002d72"
            );
            const standing = standings.get(Number(team.id));
            const teamGames = currentSeasonType === "P"
                ? Math.max(1, ...groups.flatMap((group) =>
                    stats[group].map((entry) => statNumber(entry.stat?.gamesPlayed))))
                : statNumber(standing?.wins) + statNumber(standing?.losses);
            const minimumStarterEraOuts = Math.ceil(teamGames * 0.2 * 3);
            const minimumRelieverEraOuts = Math.ceil(teamGames * 0.1 * 3);
            const minimumPlateAppearances = Math.ceil(teamGames * 3.1);
            column.append(createPregameStatsTeamHeading(
                team,
                groups.length === 1 ? (groups[0] === "hitting" ? "打者" : "投手") : ""
            ));
            groups.forEach((group) => {
                const groupElement = el("section", "pregame-stats-group");
                if (groups.length > 1) {
                    groupElement.append(el(
                        "h5",
                        "pregame-stats-group-title",
                        group === "hitting" ? "打者" : "投手"
                    ));
                }
                const cards = el("div", "pregame-stats-grid");
                pregameTeamStatsDefinitions(group).forEach((definition) => {
                    const minimumEraOuts = definition.pitcherRole === "reliever"
                        ? minimumRelieverEraOuts
                        : minimumStarterEraOuts;
                    cards.append(renderPregameTeamStatsCard(
                        definition,
                        stats[group],
                        getLeagueLeadersForTeam(team, group, definition),
                        minimumEraOuts,
                        minimumPlateAppearances,
                        comparisonTones[pregameTeamStatsDefinitionKey(group, definition)] ?? "",
                        showTeamAggregates
                            ? pregameTeamAggregate(definition, stats[group])
                            : null,
                        currentSeasonType === "R" ? titleCounts : null
                    ));
                });
                groupElement.append(cards);
                column.append(groupElement);
            });
            return column;
        };

        const loadTeamStats = async (team) => {
            const [hitting, pitching] = await Promise.all([
                getPregameTeamStats(date, team, "hitting", currentSeasonType),
                getPregameTeamStats(date, team, "pitching", currentSeasonType)
            ]);
            return { hitting, pitching };
        };

        let currentMode = "overall";
        let currentSeasonType = "R";
        let statsDataPromise = null;
        const ensureStatsData = () => {
            if (statsDataPromise) return statsDataPromise;
            statsDataPromise = Promise.all([
                getPregamePostseasonInfo(date),
                loadJapaneseStats(),
                loadLeaderMap("R")
            ]).then(([loadedPostseasonInfo, loadedJapaneseStats, regularLeaders]) => {
                postseasonInfo = loadedPostseasonInfo;
                japaneseStats = loadedJapaneseStats;
                leadersBySeasonType.set("R", regularLeaders);
                activeLeadersByLeagueGroup = regularLeaders;
                if (postseasonInfo.active &&
                    ![...seasonTypeSelect.options].some((option) => option.value === "P")) {
                    const option = el("option", "", "ポストシーズン");
                    option.value = "P";
                    seasonTypeSelect.append(option);
                }
                seasonTypeSelect.hidden = currentMode === "overall" || !postseasonInfo.active;
            }).catch((error) => {
                statsDataPromise = null;
                throw error;
            });
            return statsDataPromise;
        };
        let renderRevision = 0;
        const renderMode = async () => {
            const revision = ++renderRevision;
            if (!statsDataPromise) {
                content.replaceChildren(el("div", "pregame-loading", "タイトル一覧を読み込み中…"));
            }
            try {
                await ensureStatsData();
            } catch (error) {
                if (revision !== renderRevision) return;
                content.replaceChildren(el(
                    "div",
                    "pregame-empty",
                    error?.message || "タイトル一覧を読み込めませんでした。"
                ));
                return;
            }
            if (revision !== renderRevision) return;
            if (currentMode === "overall") {
                activeLeadersByLeagueGroup = leadersBySeasonType.get("R");
                content.replaceChildren(renderOverall());
                return;
            }
            if (!leadersBySeasonType.has(currentSeasonType)) {
                content.replaceChildren(el("div", "pregame-loading", "読み込み中…"));
                leadersBySeasonType.set(currentSeasonType, await loadLeaderMap(currentSeasonType));
                if (revision !== renderRevision) return;
            }
            activeLeadersByLeagueGroup = leadersBySeasonType.get(currentSeasonType);
            const teamA = teams.get(Number(teamSelectA.value));
            if (!teamA) {
                content.replaceChildren(el("div", "pregame-empty", "チームを選択してください。"));
                return;
            }
            const teamB = currentMode === "compare"
                ? teams.get(Number(teamSelectB.value))
                : null;
            if (currentMode === "compare" && !teamB) {
                content.replaceChildren(el("div", "pregame-empty", "比較する2チームを選択してください。"));
                return;
            }
            content.replaceChildren(el("div", "pregame-loading", "読み込み中…"));
            if (currentMode === "team") {
                const stats = await loadTeamStats(teamA);
                if (revision !== renderRevision) return;
                content.replaceChildren(
                    renderTeamColumn(teamA, ["hitting"], stats),
                    renderTeamColumn(teamA, ["pitching"], stats)
                );
                return;
            }
            const [statsA, statsB] = await Promise.all([
                loadTeamStats(teamA),
                loadTeamStats(teamB)
            ]);
            if (revision !== renderRevision) return;
            const tonesA = {};
            const tonesB = {};
            Object.keys(PREGAME_STATS_DEFINITIONS).forEach((group) => {
                pregameTeamStatsDefinitions(group).forEach((definition) => {
                    const valueA = pregameTeamAggregate(definition, statsA[group]).value;
                    const valueB = pregameTeamAggregate(definition, statsB[group]).value;
                    if (!Number.isFinite(valueA) || !Number.isFinite(valueB)) return;
                    const key = pregameTeamStatsDefinitionKey(group, definition);
                    if (valueA === valueB) {
                        tonesA[key] = tonesB[key] = "tie";
                    } else if ((definition.lower && valueA < valueB) ||
                        (!definition.lower && valueA > valueB)) {
                        tonesA[key] = "winner";
                    } else {
                        tonesB[key] = "winner";
                    }
                });
            });
            content.replaceChildren(
                renderTeamColumn(teamA, ["hitting", "pitching"], statsA, tonesA, true),
                renderTeamColumn(teamB, ["hitting", "pitching"], statsB, tonesB, true)
            );
        };

        modeButtons.forEach((button) => button.addEventListener("click", () => {
            currentMode = button.dataset.mode;
            modeButtons.forEach((entry) => {
                const active = entry === button;
                entry.classList.toggle("active", active);
                entry.setAttribute("aria-pressed", String(active));
            });
            teamSelectA.hidden = currentMode === "overall";
            teamSelectB.hidden = currentMode !== "compare";
            seasonTypeSelect.hidden = currentMode === "overall" || !postseasonInfo.active;
            renderMode();
        }));
        seasonTypeSelect.addEventListener("change", () => {
            currentSeasonType = seasonTypeSelect.value;
            const availableTeams = currentSeasonType === "P"
                ? sortedTeams.filter((team) => postseasonInfo.teamIds.has(Number(team.id)))
                : sortedTeams;
            teamSelectA.value = "";
            teamSelectB.value = "";
            populateTeamSelect(teamSelectA, availableTeams);
            populateTeamSelect(teamSelectB, availableTeams);
            renderMode();
        });
        teamSelectA.addEventListener("change", renderMode);
        teamSelectB.addEventListener("change", renderMode);

        content.replaceChildren(el("div", "pregame-empty", "「表示」を押すとタイトル一覧を読み込みます。"));
        sectionElement.append(content);
        return sectionElement;
    };

    const PREGAME_TITLE_RACE_LABELS = Object.freeze({
        battingAverage: "首位打者争い",
        homeRuns: "本塁打王争い",
        runsBattedIn: "打点王争い",
        hits: "最多安打争い",
        stolenBases: "盗塁王争い",
        walks: "四球数争い",
        onBasePlusSlugging: "OPS首位争い",
        earnedRunAverage: "最優秀防御率争い",
        wins: "最多勝争い",
        saves: "最多セーブ争い",
        gamesPlayed: "最多登板争い",
        strikeouts: "最多奪三振争い"
    });

    const PREGAME_TITLE_RACE_MAX_GAPS = Object.freeze({
        battingAverage: 0.010,
        homeRuns: 3,
        runsBattedIn: 3,
        stolenBases: 3
    });

    const PREGAME_TITLE_RACE_UNITS = Object.freeze({
        homeRuns: "HR",
        runsBattedIn: "打点",
        hits: "安打",
        stolenBases: "盗塁",
        walks: "四球",
        wins: "勝",
        saves: "セーブ",
        gamesPlayed: "登板",
        strikeouts: "奪三振"
    });

    const formatGameTitleRaceValue = (definition, value) => {
        const formatted = formatPregameLeaderboardValue(definition, value);
        const unit = PREGAME_TITLE_RACE_UNITS[definition?.category] ?? "";
        return `${formatted}${unit}`;
    };

    const getGameTitleRaceHighlights = async (date, awayTeam, homeTeam, standings) => {
        const awayLeague = standings.get(Number(awayTeam?.id))?.leagueCode;
        const homeLeague = standings.get(Number(homeTeam?.id))?.leagueCode;
        if (!awayLeague || awayLeague !== homeLeague) return [];
        const leagueId = awayLeague === "NL" ? 104 : 103;
        const requests = await Promise.all(
            Object.entries(PREGAME_STATS_DEFINITIONS).map(async ([group, definitions]) => ({
                definitions,
                leaders: await getPregameLeagueLeaders(date, leagueId, group, definitions)
            }))
        );
        return requests.flatMap(({ definitions, leaders }) => definitions.flatMap((definition) => {
            const maxGap = PREGAME_TITLE_RACE_MAX_GAPS[definition.category];
            if (!Number.isFinite(maxGap)) return [];
            const categoryLeaders = leaders.get(definition.category) ?? [];
            const bestFor = (team) => categoryLeaders.find((leader) =>
                Number(leader?.team?.id) === Number(team?.id)
            );
            const leagueLeader = categoryLeaders.find((leader) => Number(leader?.rank) === 1);
            const awayContender = bestFor(awayTeam);
            const homeContender = bestFor(homeTeam);
            if (!awayContender || !homeContender) return [];
            const leadingValue = Number(leagueLeader?.value);
            const awayValue = Number(awayContender?.value);
            const homeValue = Number(homeContender?.value);
            if (![leadingValue, awayValue, homeValue].every(Number.isFinite)) return [];
            if (Math.abs(leadingValue - awayValue) > maxGap ||
                Math.abs(leadingValue - homeValue) > maxGap) return [];
            return [{
                category: definition.category,
                label: PREGAME_TITLE_RACE_LABELS[definition.category] ?? `${definition.label}争い`,
                definition,
                leaderInMatch: [awayContender, homeContender].some((leader) =>
                    Number(leader?.rank) === 1
                ),
                leagueLeader,
                away: awayContender,
                home: homeContender
            }];
        }));
    };

    const renderGameTitleRaceHighlights = (highlights) => {
        if (!highlights.length) return null;
        const highlightSection = section("試合の見どころ");
        highlightSection.classList.add("pregame-span-12", "pregame-game-highlights");
        const list = el("ul", "pregame-game-highlight-list");
        highlights.forEach((highlight) => {
            const item = el("li", "pregame-game-highlight-item");
            const contender = (leader, showValue = true, parenthesizeValue = false) => {
                const wrapper = el("span", "pregame-game-highlight-contender");
                const logo = createFreeAgentTeamLogo(
                    leader?.team,
                    teamCode(leader?.team)
                );
                logo.classList.add("pregame-game-highlight-logo");
                wrapper.append(
                    logo,
                    el("strong", "pregame-game-highlight-name", playerName(leader?.person))
                );
                if (showValue) wrapper.append(el(
                        "span",
                        "pregame-game-highlight-value",
                        parenthesizeValue
                            ? `（${formatGameTitleRaceValue(highlight.definition, leader?.value)}）`
                            : formatGameTitleRaceValue(highlight.definition, leader?.value)
                ));
                return wrapper;
            };
            const text = el("div", "pregame-game-highlight-text");
            if (highlight.kind === "worldSeriesFact") {
                const teamPair = el("span", "pregame-game-highlight-contender");
                highlight.teams.forEach((team, index) => {
                    if (index > 0) teamPair.append(el(
                        "span",
                        "pregame-game-highlight-connector",
                        "×"
                    ));
                    const logo = createFreeAgentTeamLogo(team, teamCode(team));
                    logo.classList.add("pregame-game-highlight-logo");
                    teamPair.append(logo);
                });
                const label = el(
                    highlight.href ? "a" : "strong",
                    "pregame-game-highlight-label",
                    highlight.label
                );
                if (highlight.href) {
                    label.href = highlight.href;
                    label.target = "_blank";
                    label.rel = "noopener noreferrer";
                }
                text.append(teamPair, label);
                item.append(text);
                list.append(item);
                return;
            }
            if (highlight.kind === "special") {
                const specialLabel = el(
                    highlight.href ? "a" : "strong",
                    "pregame-game-highlight-label",
                    highlight.label
                );
                if (highlight.href) {
                    specialLabel.href = highlight.href;
                    specialLabel.target = "_blank";
                    specialLabel.rel = "noopener noreferrer";
                }
                text.append(
                    contender({
                        person: highlight.person,
                        team: highlight.team
                    }, false),
                    specialLabel
                );
                item.append(text);
                list.append(item);
                return;
            }
            if (highlight.kind === "gameNote") {
                const sourceLabel = el("span", "pregame-game-note-source", "MLB PRESSBOX");
                const noteButton = el("button", "pregame-game-note-button", highlight.label);
                noteButton.type = "button";
                noteButton.setAttribute("aria-expanded", "false");
                const evidence = el("div", "pregame-game-note-evidence");
                evidence.hidden = true;
                evidence.append(
                    el("span", "pregame-game-note-evidence-title", `根拠原文（PDF ${highlight.page ?? "—"}ページ）`),
                    el("mark", "pregame-game-note-evidence-mark", highlight.evidence ?? "")
                );
                if (highlight.href) {
                    const pdfLink = el("a", "pregame-game-note-pdf-link", "黄色強調済みPDFを開く ↗");
                    pdfLink.href = highlight.href;
                    pdfLink.target = "_blank";
                    pdfLink.rel = "noopener noreferrer";
                    evidence.append(pdfLink);
                }
                noteButton.addEventListener("click", () => {
                    const willOpen = evidence.hidden;
                    evidence.hidden = !willOpen;
                    noteButton.setAttribute("aria-expanded", String(willOpen));
                    if (willOpen) {
                        evidence.classList.remove("is-focused");
                        requestAnimationFrame(() => {
                            evidence.scrollIntoView({ behavior: "smooth", block: "center" });
                            evidence.classList.add("is-focused");
                            window.setTimeout(() => evidence.classList.remove("is-focused"), 1800);
                        });
                    }
                });
                text.append(sourceLabel, noteButton);
                item.append(text, evidence);
                list.append(item);
                return;
            }
            if (highlight.kind === "prospectDebut") {
                const logo = createFreeAgentTeamLogo(highlight.team, teamCode(highlight.team));
                logo.classList.add("pregame-game-highlight-logo");
                const label = el(
                    highlight.href ? "a" : "strong",
                    "pregame-game-highlight-label",
                    `${playerName(highlight.person)}がメジャーデビューへ！`
                );
                if (highlight.href) {
                    label.href = highlight.href;
                    label.target = "_blank";
                    label.rel = "noopener noreferrer";
                }
                text.append(
                    logo,
                    el(
                        "strong",
                        "pregame-game-highlight-prospect-rank",
                        `MLBプロスペクトランキング${highlight.rank}位の`
                    ),
                    label
                );
                item.append(text);
                list.append(item);
                return;
            }
            if (!highlight.leaderInMatch && highlight.leagueLeader) {
                text.append(
                    contender(highlight.away, true, true),
                    el("span", "pregame-game-highlight-connector", "と"),
                    contender(highlight.home, true, true),
                    el("span", "pregame-game-highlight-connector", "、1位"),
                    el(
                        "strong",
                        "pregame-game-highlight-name",
                        playerName(highlight.leagueLeader.person)
                    ),
                    el(
                        "strong",
                        "pregame-game-highlight-label",
                        `の${formatGameTitleRaceValue(
                            highlight.definition,
                            highlight.leagueLeader.value
                        )}に追いつけるか！？`
                    )
                );
            } else {
                text.append(
                    contender(highlight.away),
                    el("span", "pregame-game-highlight-connector", "と"),
                    contender(highlight.home),
                    el(
                        "strong",
                        "pregame-game-highlight-label",
                        `の${highlight.label}に注目！`
                    )
                );
            }
            item.append(text);
            list.append(item);
        });
        highlightSection.append(list);
        return highlightSection;
    };

    const getStartingPitcherGameHighlights = (starters) => starters.flatMap(({ data, team }) =>
        (data?.venueHistory?.notes ?? [])
            .filter((note) => note?.gameHighlight)
            .map((note) => ({
                kind: "special",
                person: data.pitcher,
                team,
                label: note.text,
                href: note.href
            }))
    );

    const get2026WorldSeriesHighlights = (game, teams, rosterBySide = {}) => {
        const BREWERS_ID = 158;
        const RAYS_ID = 139;
        const teamList = [teams?.away, teams?.home].filter(Boolean);
        const brewers = teamList.find((team) => Number(team?.id) === BREWERS_ID);
        const rays = teamList.find((team) => Number(team?.id) === RAYS_ID);
        if (String(game?.gameType ?? "").toUpperCase() !== "W" || !brewers || !rays) return [];
        const href = "https://www.mlb.com/rays/news/2026-mlb-world-series-faq-schedule-times-teams-and-more";
        const pairedTeams = [brewers, rays];
        const highlights = [
            {
                kind: "worldSeriesFact",
                teams: pairedTeams,
                label: "ともにワールドシリーズ制覇経験なし。今シリーズで球団初優勝を目指す",
                href
            },
            {
                kind: "worldSeriesFact",
                teams: pairedTeams,
                label: "MILは1982年以来44年ぶり2度目、TBは2008、2020年に続く3度目のワールドシリーズ進出",
                href
            },
            {
                kind: "worldSeriesFact",
                teams: pairedTeams,
                label: "レギュラーシーズンはMILが103勝、TBが98勝。ホームフィールド・アドバンテージはMIL",
                href
            },
            {
                kind: "worldSeriesFact",
                teams: pairedTeams,
                label: "両リーグ最高勝率チーム同士のWSは、ワイルドカード時代で史上6度目",
                href: "https://www.mlb.com/news/interesting-facts-about-rays-brewers-world-series-matchup"
            },
            {
                kind: "worldSeriesFact",
                teams: pairedTeams,
                label: "今季直接対決はMILが2勝1敗。3試合すべてMIL投手陣は3失点以下",
                href
            },
            {
                kind: "worldSeriesFact",
                teams: pairedTeams,
                label: "スモールベースボール対決。バント安打はTBがMLB1位の49、MILが2位の32。犠打もTBが1位の45、MILが5位の37",
                href: "https://www.cbssports.com/mlb/news/2026-world-series-brewers-rays-x-factors/"
            },
            {
                kind: "worldSeriesFact",
                teams: pairedTeams,
                label: "盗塁はTBが164、MILが162。一方、盗塁阻止率はMILの30％に対してTBは21％",
                href: "https://www.cbssports.com/mlb/news/2026-world-series-brewers-rays-x-factors/"
            },
            {
                kind: "worldSeriesFact",
                teams: pairedTeams,
                label: "ミザロウスキーのフォーシーム空振り率は、レギュラーシーズンの40％から今ポストシーズンは16％に低下",
                href: "https://www.mlb.com/news/can-jacob-misiorowski-find-his-whiffs-in-world-series"
            },
            {
                kind: "worldSeriesFact",
                teams: pairedTeams,
                label: "MILは前年NLCSでLADに0勝4敗、今季は4勝0敗。前年のスイープを逆にスイープで返した史上初のチーム",
                href: "https://www.mlb.com/news/dodgers-lose-2026-nlcs-to-brewers?t=sonja-chen"
            },
            {
                kind: "worldSeriesFact",
                teams: pairedTeams,
                label: "MILは今ポストシーズン、WS開幕前まで先制された試合で5勝1敗。他球団の合計は6勝20敗",
                href: ""
            }
        ];
        if (Number(game?.seriesGameNumber) === 1) {
            highlights.push(
                {
                    kind: "worldSeriesFact",
                    teams: pairedTeams,
                    label: "MILはNLCS終了から第1戦まで丸7日休養。2009年以降、先にWS進出を決めたチームは4勝12敗",
                    href: "https://www.mlb.com/news/impact-of-extra-rest-before-world-series"
                },
                {
                    kind: "worldSeriesFact",
                    teams: pairedTeams,
                    label: "アメリカンファミリーフィールドで初めて開催されるワールドシリーズ",
                    href
                },
                {
                    kind: "worldSeriesFact",
                    teams: pairedTeams,
                    label: "地元NBAバックスもWS第1戦を優先し、ホーム開幕戦を現地午後7時から午後3時へ変更",
                    href: "https://www.mlb.com/brewers/news/milwaukee-bucks-change-time-of-home-opener-brewers-world-series"
                },
                {
                    kind: "worldSeriesFact",
                    teams: pairedTeams,
                    label: "2025年LADと2026年MILのNLCSは、ともに4勝0敗、149打席、128打数、32安打、打率.250、出塁率.347",
                    href: "https://www.mlb.com/news/dodgers-brewers-had-exact-match-in-stats-in-2025-and-2026-nlcs"
                }
            );
        }
        const lineupEntries = [
            ...startingLineupEntries(rosterBySide.away ?? []),
            ...startingLineupEntries(rosterBySide.home ?? [])
        ];
        const lineupPerson = (playerId) => lineupEntries.find((entry) =>
            Number(entry?.person?.id) === playerId)?.person;
        const bauers = lineupPerson(641343);
        if (bauers) highlights.push({
            kind: "special",
            person: bauers,
            team: brewers,
            label: "2年前には引退も検討。今季26本塁打、86打点を記録し、球団史上初のNLCS MVPに",
            href: "https://www.mlb.com/news/jake-bauers-wins-2026-nlcs-mvp"
        });
        const pratt = lineupPerson(806198);
        if (pratt) highlights.push({
            kind: "special",
            person: pratt,
            team: brewers,
            label: "22歳の新人遊撃手。今季74試合で打率.281、今ポストシーズンは打率.310",
            href: "https://www.mlb.com/brewers/news/cooper-pratt-s-childhood-hard-work-translating-to-2026-postseason-results"
        });
        return highlights;
    };

    const getPostseasonSeriesHistoryHighlights = (seriesStanding, teams) => {
        if (String(seriesStanding?.gameType ?? "") !== "D" ||
            Number(seriesStanding?.totalGames) !== 5) return [];
        const teamList = [teams?.away, teams?.home].filter(Boolean);
        const leadingTeam = teamList.find((team) =>
            Number(seriesStanding?.wins?.get(Number(team?.id)) ?? 0) === 2
        );
        const trailingTeam = teamList.find((team) =>
            Number(seriesStanding?.wins?.get(Number(team?.id)) ?? 0) === 0
        );
        if (!leadingTeam || !trailingTeam) return [];
        return [{
            kind: "special",
            person: { fullName: teamJapaneseName(leadingTeam) },
            team: leadingTeam,
            label: "地区シリーズで2連勝スタート。5戦制PSシリーズで2勝0敗のチームのシリーズ突破率は89％（過去93チーム中83チーム）",
            href: "https://www.mlb.com/padres/news/padres-brewers-nl-division-series-game-2-starting-lineups-and-pitching-matchup"
        }];
    };

    const getWhiteSoxBullpenDayHighlight = (gamePk, gameType, teams) => {
        const WHITE_SOX_ID = 145;
        const VERIFIED_PRIOR_BULLPEN_GAME_PKS = Object.freeze([
            849849, // ALWC第1戦：H.スミス先発のブルペンゲーム
            849829, // ALDS第1戦：H.スミス先発のブルペンゲーム
            849834, // ALDS第2戦：A.ケイがオープナー
            849833  // ALDS第3戦：S.ニューカムがオープナー
        ]);
        const targetGamePk = 849832;
        const teamList = [teams?.away, teams?.home].filter(Boolean);
        const whiteSox = teamList.find((team) => Number(team?.id) === WHITE_SOX_ID);
        if (!whiteSox || Number(gamePk) !== targetGamePk ||
            !["F", "D", "L", "W"].includes(String(gameType ?? ""))) return [];

        return [{
            kind: "special",
            person: { fullName: "CWS" },
            team: whiteSox,
            label: `今PS${VERIFIED_PRIOR_BULLPEN_GAME_PKS.length + 1}度目のブルペンデーか！？` +
                "（ワイルドカードシリーズ第2戦 ＠HOUでS.バークが先発登板したのみ）",
            href: "https://www.mlb.com/whitesox/stats/pitching/regular-season"
        }];
    };

    const getMasonMillerPaternityReturnHighlight = (gamePk, teams) => {
        const PADRES_ID = 135;
        const targetGamePk = 849827;
        const teamList = [teams?.away, teams?.home].filter(Boolean);
        const padres = teamList.find((team) => Number(team?.id) === PADRES_ID);
        if (!padres || Number(gamePk) !== targetGamePk) return [];
        return [{
            kind: "special",
            person: { fullName: "SD" },
            team: padres,
            label: "守護神ミラーが父親リストから復帰！",
            href: "https://www.mlb.com/ja/news/mason-miller-adrian-morejon-update-for-brewers-padres-nlds-game-4"
        }];
    };

    const getProspectDebutGameHighlights = (
        rosterBySide,
        teamsBySide,
        date,
        gamePk,
        gameArticles
    ) => {
        const articlePool = [...gameArticles, ...(window.MLB_LATEST_NEWS ?? [])]
            .filter((article, index, articles) =>
                article?.url && articles.findIndex((entry) => entry?.url === article.url) === index
            );
        const previousWeek = shiftDate(date, -7);
        return ["away", "home"].flatMap((side) =>
            (rosterBySide[side] ?? []).flatMap((entry) => {
                const person = entry?.person ?? {};
                const playerId = Number(person?.id);
                if (!playerId) return [];
                const debutDate = String(person?.mlbDebutDate ?? "").slice(0, 10);
                if (/^\d{4}-\d{2}-\d{2}$/.test(debutDate) && debutDate < date) return [];
                const playerArticles = articlePool.filter((article) =>
                    (article?.playerIds ?? []).map(Number).includes(playerId)
                );
                const debutArticle = playerArticles.find((article) => {
                    const publicationDate = String(article?.contentDate ?? "").slice(0, 10);
                    if (!publicationDate || publicationDate < previousWeek || publicationDate > date) return false;
                    const searchable = [
                        article?.headline,
                        article?.summaryJa,
                        ...(article?.taxonomy ?? [])
                    ].join(" ");
                    if (!/(?:\bdebut\b|\bcallup\b|\bjoins?\b|メジャー昇格|初出場)/i.test(searchable)) {
                        return false;
                    }
                    return debutDate === date ||
                        (article?.gamePks ?? []).map(Number).includes(Number(gamePk)) ||
                        publicationDate >= previousDate(date);
                });
                if (!debutArticle) return [];
                const rank = Number(window.MLB_PROSPECT_RANKINGS?.[playerId]);
                if (!Number.isInteger(rank) || rank < 1) return [];
                return [{
                    kind: "prospectDebut",
                    person,
                    team: teamsBySide[side],
                    rank,
                    href: debutArticle.url
                }];
            })
        );
    };

    const renderTop = async () => {
        scrollPregameToTop();
        currentPlayerView = null;
        placeHeaderActions(false);
        savePregameSession("pregame-top");
        dom.view.classList.remove("pregame-player-detail-active");
        setLoading(true);
        const date = currentDate || currentMlbDate();
        syncDateControl(date);
        setHeader("試合前情報", formatDate(date));
        renderGlobalEvents(date);
        try {
            const season = Number(date.slice(0, 4));
            const [
                games,
                japanesePlayers,
                standings,
                postseasonWindow
            ] = await Promise.all([
                getSchedule(date, { fresh: true }),
                getSeasonJapanesePlayers(season),
                getStandingsSnapshot(date),
                getPostseasonDisplayWindow(season)
            ]);
            const divisionMagic = await divisionMagicByTeam(standings, previousDate(date));
            const teamGame = new Map();
            const teamGames = new Map();
            games.forEach((game) => {
                [game?.teams?.away?.team, game?.teams?.home?.team].forEach((team) => {
                    if (!team?.id) return;
                    const teamId = Number(team.id);
                    teamGame.set(teamId, game);
                    if (!teamGames.has(teamId)) teamGames.set(teamId, []);
                    teamGames.get(teamId).push(game);
                });
            });
            const rosterTeamIds = [...MLB_TEAM_IDS];
            const [rosterEntries, japaneseTransactions, japaneseGameHistories] = await Promise.all([
                Promise.all(rosterTeamIds.map(async (teamId) => [
                    teamId,
                    await getActiveRosterIds(teamId, date)
                ])),
                getJapanesePlayerTransactions(japanesePlayers, season, date),
                Promise.all(japanesePlayers.map(async (person) => [
                    Number(person.id),
                    await getJapanesePlayerGameHistory(person, season, date)
                ]))
            ]);
            const activeTeamByPlayer = new Map();
            rosterEntries.forEach(([teamId, rosterIds]) => {
                rosterIds.forEach((playerId) => activeTeamByPlayer.set(Number(playerId), Number(teamId)));
            });
            const gameHistoryByPlayer = new Map(japaneseGameHistories);
            const minorTeams = await getMinorTeamDetails(japaneseTransactions);
            const todaysJapanese = japanesePlayers
                .map((person) => {
                    const rosterState = japanesePlayerTeamAtDate({
                        person,
                        date,
                        gameHistory: gameHistoryByPlayer.get(Number(person.id)) ?? [],
                        transactions: japaneseTransactions,
                        activeTeamId: activeTeamByPlayer.get(Number(person.id)) ?? null,
                        minorTeams
                    });
                    return rosterState
                        ? { ...person, pregameTeamId: rosterState.teamId, pregameRosterState: rosterState }
                        : null;
                })
                .filter(Boolean)
                .sort((a, b) => playerName(a).localeCompare(playerName(b), "ja"));
            const postseasonTeams = postseasonWindow?.postseasonStartDate &&
                date >= previousDate(postseasonWindow.postseasonStartDate)
                ? new Set([
                    ...postseasonSeeds(standings, "AL"),
                    ...postseasonSeeds(standings, "NL")
                ].map((standing) => Number(standing.team.id)))
                : null;
            const postseasonSeriesResults = postseasonTeams
                ? await getPostseasonSeriesResults(
                    postseasonWindow.postseasonStartDate,
                    date
                )
                : [];
            const eliminatedPostseasonTeams = postseasonEliminatedTeamIds(
                postseasonSeriesResults
            );
            const dashboard = el("div", "pregame-dashboard");
            const japaneseSection = section(
                "日本人選手",
                `${todaysJapanese.length}人 / 対象日までにMLB登録`
            );
            const japaneseGrid = el("div", "pregame-card-grid");
            if (!todaysJapanese.length) {
                japaneseSection.append(empty("対象日までにMLB登録された日本人選手は見つかりませんでした。"));
            } else {
                todaysJapanese.forEach((person) => {
                    const game = teamGame.get(Number(person.pregameTeamId));
                    const assignedMinorTeam = person.pregameRosterState?.minorTeam ?? null;
                    const officialTeam = assignedMinorTeam ?? [game?.teams?.away?.team, game?.teams?.home?.team]
                        .find((team) => Number(team?.id) === Number(person.pregameTeamId))
                        ?? person.pregameRosterState?.team
                        ?? (Number(person?.currentTeam?.id) === Number(person.pregameTeamId)
                            ? person.currentTeam
                            : { id: person.pregameTeamId });
                    const card = el("button", "pregame-person-card");
                    card.type = "button";
                    card.dataset.pregamePlayer = String(person.id);
                    if (person.pregameTeamId) card.dataset.pregameTeam = String(person.pregameTeamId);
                    if (game) card.dataset.pregameGame = String(game.gamePk);
                    const rosterStatus = person.pregameRosterState?.rosterStatus;
                    const postseasonEliminated = eliminatedPostseasonTeams.has(
                        Number(person.pregameTeamId)
                    );
                    const playerStatus = assignedMinorTeam
                        ? "試合なし"
                        : rosterStatus
                        ? rosterStatus
                        : (postseasonEliminated
                            ? "今季終了"
                            : game
                            ? japanesePlayerGameStatusLabel(game)
                            : (postseasonTeams && !postseasonTeams.has(Number(person.pregameTeamId))
                                ? "今季終了"
                                : "試合なし"));
                    const headshotUrl = playerHeadshotUrl(person);
                    let headshot = null;
                    if (headshotUrl) {
                        headshot = el("img", "pregame-person-headshot");
                        headshot.src = headshotUrl;
                        headshot.alt = "";
                        headshot.loading = "lazy";
                        headshot.decoding = "async";
                        headshot.addEventListener("error", () => headshot.remove(), { once: true });
                    }
                    card.append(
                        el("strong", "", playerName(person)),
                        el(
                            "small",
                            "",
                            `${assignedMinorTeam
                                ? minorTeamJapaneseName(officialTeam)
                                : teamJapaneseName(officialTeam)} / ` +
                                positionLabel(person.primaryPosition?.abbreviation)
                        ),
                        el(
                            "span",
                            person.pregameRosterState?.active && isLive(game)
                                ? "pregame-live-badge"
                                : "pregame-status-badge",
                            playerStatus
                        )
                    );
                    if (headshot) card.append(headshot);
                    japaneseGrid.append(card);
                });
                japaneseSection.append(japaneseGrid);
            }
            dashboard.append(japaneseSection);
            const japanesePostseasonTeamStillActive = postseasonTeams && todaysJapanese.some(
                (person) => postseasonTeams.has(Number(person.pregameTeamId)) &&
                    !eliminatedPostseasonTeams.has(Number(person.pregameTeamId))
            );
            dashboard.append(renderJapaneseDailyStats(
                await buildJapaneseDailyStats(todaysJapanese, teamGames),
                {
                    collapsed: Boolean(postseasonTeams) && !japanesePostseasonTeamStillActive
                }
            ));

            const gamesSection = section("全試合", `${games.length}試合`);
            gamesSection.classList.add("pregame-games-section");
            if (!games.length) {
                const seasonCompleted = Boolean(
                    postseasonWindow?.worldSeriesCompleted &&
                    postseasonWindow?.displayEndDate &&
                    date > postseasonWindow.displayEndDate
                );
                gamesSection.append(empty(
                    seasonCompleted
                        ? `${season}年公式戦は全日程終了しました。`
                        : "この日のMLB公式戦は見つかりませんでした。"
                ));
            } else {
                const createGameCard = (game) => {
                    const away = game?.teams?.away?.team ?? {};
                    const home = game?.teams?.home?.team ?? {};
                    const card = el("button", "pregame-game-card");
                    setGameCardTeamColors(card, away, home);
                    const matchupTitle = el("strong", "pregame-matchup-title");
                    matchupTitle.append(
                        gameCardTeamLabel(away, "away"),
                        el("span", "pregame-versus", "VS."),
                        gameCardTeamLabel(home, "home")
                    );
                    const matchupMeta = el("small", "pregame-matchup-meta");
                    const pitcherLine = el("span", "pregame-pitcher-line");
                    pitcherLine.append(
                        el(
                            "span",
                            "pregame-pitcher-name pregame-pitcher-away",
                            game?.teams?.away?.probablePitcher?.fullName
                                ? playerName(game.teams.away.probablePitcher)
                                : "未定"
                        ),
                        Object.assign(el("span", "pregame-pitcher-versus"), { ariaHidden: "true" }),
                        el(
                            "span",
                            "pregame-pitcher-name pregame-pitcher-home",
                            game?.teams?.home?.probablePitcher?.fullName
                                ? playerName(game.teams.home.probablePitcher)
                                : "未定"
                        )
                    );
                    const magicLine = el("span", "pregame-division-magic-line");
                    [away, null, home].forEach((team) => {
                        const number = team?.id ? divisionMagic.get(Number(team.id)) : null;
                        const standing = team?.id ? standings.get(Number(team.id)) : null;
                        const divisionChampion = ["Y", "Z"].includes(
                            String(standing?.clinchIndicator ?? "").toUpperCase()
                        );
                        magicLine.append(el(
                            "span",
                            team
                                ? `pregame-division-magic${divisionChampion ? " is-clinched" : ""}`
                                : "pregame-division-magic-spacer",
                            divisionChampion
                                ? "地区優勝"
                                : Number.isFinite(number)
                                    ? `地区優勝マジック${number}`
                                    : ""
                        ));
                    });
                    matchupMeta.append(
                        el("span", "pregame-venue-line", venueLabel(game?.venue) || "球場未定"),
                        pitcherLine,
                        magicLine
                    );
                    const stateLine = el("span", "pregame-game-state-line");
                    stateLine.append(el(
                        "span",
                        isLive(game) ? "pregame-live-badge" : "pregame-status-badge",
                        gameCardStatusLabel(game)
                    ));
                    const firstPitchLabel = gameCardFirstPitchLabel(game);
                    if (firstPitchLabel) {
                        stateLine.append(el("span", "pregame-first-pitch", firstPitchLabel));
                    }
                    card.type = "button";
                    card.dataset.pregameGame = String(game.gamePk);
                    card.append(
                        matchupTitle,
                        matchupMeta,
                        stateLine
                    );
                    return card;
                };

                const gamesByLeague = new Map();
                games.forEach((game) => {
                    const category = gameScheduleCategory(game);
                    if (!category) return;
                    if (!gamesByLeague.has(category)) gamesByLeague.set(category, []);
                    gamesByLeague.get(category).push(game);
                });

                [...gamesByLeague.entries()]
                    .sort(([left], [right]) => {
                        const leftIndex = GAME_CATEGORY_ORDER.indexOf(left);
                        const rightIndex = GAME_CATEGORY_ORDER.indexOf(right);
                        return (leftIndex < 0 ? GAME_CATEGORY_ORDER.length : leftIndex) -
                            (rightIndex < 0 ? GAME_CATEGORY_ORDER.length : rightIndex);
                    })
                    .forEach(([category, categoryGames]) => {
                        if (!categoryGames.length) return;
                        const group = el("section", "pregame-league-group");
                        const heading = el("div", "pregame-league-header");
                        heading.append(
                            el("h4", "", category),
                            el("span", "", `${categoryGames.length}試合`)
                        );
                        const grid = el("div", "pregame-card-grid pregame-league-grid");
                        categoryGames.forEach((game) => grid.append(createGameCard(game)));
                        group.append(heading, grid);
                        gamesSection.append(group);
                    });
            }
            dashboard.append(gamesSection);
            dashboard.append(await renderPregameStatsSection(
                date,
                todaysJapanese,
                standings,
                Boolean(postseasonWindow?.postseasonStartDate &&
                    date >= postseasonWindow.postseasonStartDate)
            ));
            if (shouldShowPostseasonPicture(date, postseasonWindow)) {
                dashboard.append(await renderPostseasonPicture(
                    standings,
                    date,
                    postseasonWindow,
                    postseasonSeriesResults
                ));
            }
            dom.content.replaceChildren(dashboard);
        } catch (error) {
            console.error(error);
            dom.content.replaceChildren(el("div", "pregame-error", error.message));
        } finally {
            setLoading(false);
        }
    };

    const getPlayerFromFeed = (feed, playerId) =>
        feed?.gameData?.players?.[`ID${playerId}`] ?? null;

    const getPlayerGameInfo = (feed, game, playerId) => {
        const sides = ["away", "home"];
        for (const side of sides) {
            const team = feed?.liveData?.boxscore?.teams?.[side] ?? {};
            const entry = team?.players?.[`ID${playerId}`];
            if (!entry) continue;
            const order = Number.parseInt(entry?.battingOrder, 10);
            const battingOrder = Number.isFinite(order) ? Math.floor(order / 100) : null;
            const probable = Number(game?.teams?.[side]?.probablePitcher?.id) === Number(playerId);
            const pitching = entry?.stats?.pitching ?? {};
            const appeared = statNumber(entry?.stats?.batting?.gamesPlayed) > 0 ||
                statNumber(pitching?.gamesPlayed) > 0 || Number.isFinite(order);
            return {
                side,
                battingOrder,
                position: entry?.position?.abbreviation ?? entry?.allPositions?.[0]?.abbreviation ?? "-",
                probable,
                appeared
            };
        }
        return null;
    };

    const metric = (label, value, linkOptions = null) => {
        const box = el("div", "pregame-metric");
        const valueElement = el(linkOptions?.href ? "a" : "strong", "pregame-metric-value", value);
        if (linkOptions?.href) {
            valueElement.href = linkOptions.href;
            valueElement.target = "_blank";
            valueElement.rel = "noopener noreferrer";
            if (linkOptions.ariaLabel) valueElement.setAttribute("aria-label", linkOptions.ariaLabel);
        }
        box.append(el("span", "", label), valueElement);
        return box;
    };

    const getOfficialTeamStatsUrl = (season, group, postseason = false, split = "") => {
        const path = group === "pitching" ? "stats/team/pitching" : "stats/team";
        const url = new URL(`https://www.mlb.com/${path}`);
        url.searchParams.set("season", String(season));
        if (postseason) url.searchParams.set("gameType", "P");
        if (split) url.searchParams.set("split", split);
        return url.toString();
    };

    const getOfficialTeamReliefStatsUrl = (season, postseason = false) => {
        return getOfficialTeamStatsUrl(season, "pitching", postseason, "rp");
    };

    const FRANCHISE_RECORD_CATEGORIES = Object.freeze({
        hitting: Object.freeze({
            homeRuns: "本塁打",
            hits: "安打",
            runsBattedIn: "打点",
            stolenBases: "盗塁",
            runs: "得点"
        }),
        pitching: Object.freeze({
            wins: "勝利",
            strikeouts: "奪三振",
            saves: "セーブ",
            gamesPlayed: "登板"
        })
    });

    const FRANCHISE_RECORD_FIELDS = Object.freeze({
        homeRuns: "homeRuns",
        hits: "hits",
        runsBattedIn: "rbi",
        stolenBases: "stolenBases",
        runs: "runs",
        wins: "wins",
        strikeouts: "strikeOuts",
        saves: "saves",
        gamesPlayed: "gamesPlayed"
    });

    const getOfficialFranchiseRecordsUrl = (teamId) => {
        const slug = window.MLB_SCOREBOOK_TEAM_SLUGS_BY_ID?.[Number(teamId)];
        return slug ? `https://www.mlb.com/${slug}/stats/all-time-totals` : "";
    };

    const getFranchiseLeaders = async (teamId) => {
        const numericTeamId = Number(teamId);
        if (!Number.isFinite(numericTeamId)) return [];
        const groups = await Promise.all(Object.entries(FRANCHISE_RECORD_CATEGORIES)
            .map(async ([group, categories]) => {
                const params = new URLSearchParams({
                    leaderCategories: Object.keys(categories).join(","),
                    statGroup: group,
                    statType: "career",
                    sportId: "1",
                    teamId: String(numericTeamId),
                    limit: "16"
                });
                const payload = await fetchJson(
                    `${API_ROOT}/v1/stats/leaders?${params}`,
                    `pregame:franchise-leaders:${numericTeamId}:${group}`
                ).catch(() => null);
                return (payload?.leagueLeaders ?? []).flatMap((category) =>
                    (category?.leaders ?? []).map((leader) => ({
                        group,
                        category: String(category?.leaderCategory ?? ""),
                        label: categories[category?.leaderCategory] ?? "",
                        rank: Number(leader?.rank),
                        value: Number(leader?.value),
                        playerId: Number(leader?.person?.id)
                    }))
                );
            }));
        return groups.flat().filter((leader) =>
            leader.label && leader.rank >= 1 && leader.rank <= 16 &&
            Number.isFinite(leader.playerId) && Number.isFinite(leader.value)
        );
    };

    const getPlayerFranchiseStatsBeforeDate = async (person, teamId, group, date) => {
        const playerId = Number(person?.id);
        const numericTeamId = Number(teamId);
        const debutDate = String(person?.mlbDebutDate ?? "");
        const endDate = previousDate(date);
        if (!playerId || !numericTeamId || !/^\d{4}-\d{2}-\d{2}$/.test(debutDate)) {
            return null;
        }
        const params = new URLSearchParams({
            stats: "byDateRange",
            group,
            gameType: "R",
            sportIds: "1",
            startDate: debutDate,
            endDate
        });
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/stats?${params}`,
            `pregame:franchise-stats:${playerId}:${numericTeamId}:${group}:${endDate}`
        ).catch(() => null);
        const splits = (payload?.stats ?? []).flatMap((entry) => entry?.splits ?? [])
            .filter((split) => Number(split?.team?.id) === numericTeamId);
        if (!splits.length) return null;
        return splits.reduce((totals, split) => {
            Object.values(FRANCHISE_RECORD_FIELDS).forEach((field) => {
                totals[field] = (totals[field] ?? 0) + statNumber(split?.stat?.[field]);
            });
            return totals;
        }, {});
    };

    const getOfficialTeamScheduleUrl = (team, gameDate) => {
        const slug = window.MLB_SCOREBOOK_TEAM_SLUGS_BY_ID?.[Number(team?.id)];
        const month = /^\d{4}-\d{2}-\d{2}$/.test(String(gameDate))
            ? String(gameDate).slice(0, 7)
            : "";
        return slug && month ? `https://www.mlb.com/${slug}/schedule/${month}` : "";
    };

    const getBaseballReferenceBattingUrl = (person) => {
        const referenceId = person?.xrefIds?.find(
            (xref) => String(xref?.xrefType ?? "").toLowerCase() === "lahman"
        )?.xrefId;
        if (!referenceId) return "";
        return `https://www.baseball-reference.com/players/${String(referenceId).charAt(0)}/${referenceId}.shtml`;
    };

    const getBaseballReferencePitchingGameLogUrl = (person, season) => {
        const referenceId = person?.xrefIds?.find(
            (xref) => String(xref?.xrefType ?? "").toLowerCase() === "lahman"
        )?.xrefId;
        if (!referenceId) return "";
        const url = new URL("https://www.baseball-reference.com/players/gl.fcgi");
        url.searchParams.set("id", referenceId);
        url.searchParams.set("t", "p");
        url.searchParams.set("year", String(season));
        return url.toString();
    };

    const formatAverage = (value) => {
        const numeric = Number.parseFloat(value);
        return Number.isFinite(numeric) ? numeric.toFixed(3).replace(/^0/, "") : "-";
    };

    const battingStatLink = (text, href, ariaLabel) => {
        const node = el(href ? "a" : "span", "pregame-batting-stat", text);
        if (href) {
            node.href = href;
            node.target = "_blank";
            node.rel = "noopener noreferrer";
            node.setAttribute("aria-label", ariaLabel);
        }
        return node;
    };

    const BATTING_TABLE_COLUMNS = [
        { label: "試合", field: "gamesPlayed" },
        { label: "打数", field: "atBats" },
        { label: "安打", field: "hits" },
        { label: "打率", field: "avg", rate: true },
        { label: "本塁打", field: "homeRuns" },
        { label: "打点", field: "rbi" },
        { label: "盗塁", field: "stolenBases" },
        { label: "得点圏", field: "risp", rate: true },
        { label: "長打率", field: "slg", rate: true },
        { label: "二塁打", field: "doubles" },
        { label: "三塁打", field: "triples" },
        { label: "四球", field: "baseOnBalls" },
        { label: "死球", field: "hitByPitch" },
        { label: "三振", field: "strikeOuts" },
        { label: "犠打", field: "sacBunts" },
        { label: "犠飛", field: "sacFlies" },
        { label: "失策", field: "errors" }
    ];

    const battingTableValue = (row, column) => {
        if (column.field === "risp") {
            if (!row.risp) return "-";
            return formatAverage(row.risp.atBats ? row.risp.hits / row.risp.atBats : 0);
        }
        if (column.field === "errors") {
            return row.errors == null ? "-" : String(row.errors);
        }
        const value = row.stats?.[column.field];
        if (value == null || value === "") return "-";
        return column.rate ? formatAverage(value) : String(value);
    };

    const renderBattingStatsTable = (
        title,
        rows,
        referenceUrl,
        player,
        { includeSeason = false } = {}
    ) => {
        const card = el("section", "pregame-batting-summary-card pregame-batting-table-card");
        card.append(el("h3", "pregame-batting-summary-title", title));
        const scroller = el("div", "pregame-batting-table-scroll");
        const table = el("table", "pregame-batting-table");
        const colgroup = document.createElement("colgroup");
        if (includeSeason) colgroup.append(el("col", "pregame-batting-year-col"));
        BATTING_TABLE_COLUMNS.forEach((column) => {
            colgroup.append(el("col", `pregame-batting-col-${column.field}`));
        });
        const head = document.createElement("thead");
        const headRow = document.createElement("tr");
        if (includeSeason) headRow.append(el("th", "pregame-batting-year", "年度"));
        BATTING_TABLE_COLUMNS.forEach((column) => headRow.append(el("th", "", column.label)));
        head.append(headRow);
        const body = document.createElement("tbody");
        rows.forEach((row) => {
            const tr = document.createElement("tr");
            if (includeSeason) tr.append(el("th", "pregame-batting-year", row.label));
            BATTING_TABLE_COLUMNS.forEach((column) => {
                const td = document.createElement("td");
                const value = battingTableValue(row, column);
                const linked = battingStatLink(
                    value,
                    value === "-" ? "" : referenceUrl,
                    `${playerName(player)}の${row.label ? `${row.label}年 ` : ""}${column.label}をBaseball-Referenceで開く`
                );
                linked.classList.add("pregame-batting-table-link");
                td.append(linked);
                tr.append(td);
            });
            body.append(tr);
        });
        table.append(colgroup, head, body);
        scroller.append(table);
        card.append(scroller);
        return card;
    };

    const PITCHING_TABLE_COLUMNS = [
        { label: "登板", field: "gamesPlayed" },
        { label: "先発", field: "gamesStarted" },
        { label: "投球回", field: "inningsPitched" },
        { label: "勝", field: "wins" },
        { label: "敗", field: "losses" },
        { label: "防御率", field: "era", rate: true },
        { label: "完投", field: "completeGames" },
        { label: "完封", field: "shutouts" },
        { label: "セーブ", field: "saves" },
        { label: "失点", field: "runs" },
        { label: "自責点", field: "earnedRuns" },
        { label: "被本塁打", field: "homeRuns" },
        { label: "与四球", field: "baseOnBalls" },
        { label: "与死球", field: "hitBatsmen" },
        { label: "奪三振", field: "strikeOuts" },
        { label: "WHIP", field: "whip", rate: true }
    ];

    const pitchingTableValue = (row, column) => {
        const value = row.stats?.[column.field];
        if (value == null || value === "") return "-";
        if (column.rate) {
            const numeric = Number.parseFloat(value);
            return Number.isFinite(numeric) ? numeric.toFixed(2) : "-";
        }
        return String(value);
    };

    const renderPitchingStatsTable = (
        title,
        rows,
        referenceUrl,
        player,
        { includeSeason = false } = {}
    ) => {
        const card = el(
            "section",
            "pregame-batting-summary-card pregame-batting-table-card pregame-pitching-table-card"
        );
        card.append(el("h3", "pregame-batting-summary-title", title));
        const scroller = el("div", "pregame-batting-table-scroll");
        const table = el("table", "pregame-batting-table pregame-pitching-table");
        const colgroup = document.createElement("colgroup");
        if (includeSeason) colgroup.append(el("col", "pregame-batting-year-col"));
        PITCHING_TABLE_COLUMNS.forEach((column) => {
            colgroup.append(el("col", `pregame-pitching-col-${column.field}`));
        });
        const head = document.createElement("thead");
        const headRow = document.createElement("tr");
        if (includeSeason) headRow.append(el("th", "pregame-batting-year", "年度"));
        PITCHING_TABLE_COLUMNS.forEach((column) => headRow.append(el("th", "", column.label)));
        head.append(headRow);
        const body = document.createElement("tbody");
        rows.forEach((row) => {
            const tr = document.createElement("tr");
            if (includeSeason) tr.append(el("th", "pregame-batting-year", row.label));
            PITCHING_TABLE_COLUMNS.forEach((column) => {
                const td = document.createElement("td");
                const value = pitchingTableValue(row, column);
                const linked = battingStatLink(
                    value,
                    value === "-" ? "" : referenceUrl,
                    `${playerName(player)}の${row.label ? `${row.label}年 ` : ""}${column.label}をBaseball-Referenceで開く`
                );
                linked.classList.add("pregame-batting-table-link");
                td.append(linked);
                tr.append(td);
            });
            body.append(tr);
        });
        table.append(colgroup, head, body);
        scroller.append(table);
        card.append(scroller);
        return card;
    };

    const renderRecentPitchingTable = (splits) => {
        const sectionElement = section("直近5登板");
        sectionElement.classList.add("pregame-span-8", "pregame-recent-pitching-section");
        const scroller = el("div", "pregame-recent-pitching-scroll");
        const table = el("table", "pregame-recent-pitching-table");
        const columns = ["日付", "対戦相手", "防御率", "投球回", "奪三振", "失点", "与四球"];
        const colgroup = document.createElement("colgroup");
        ["date", "opponent", "era", "innings", "strikeouts", "runs", "walks"]
            .forEach((name) => colgroup.append(el("col", `pregame-recent-pitching-col-${name}`)));
        const head = document.createElement("thead");
        const headRow = document.createElement("tr");
        columns.forEach((label) => headRow.append(el("th", "", label)));
        head.append(headRow);
        const body = document.createElement("tbody");
        [...splits].reverse().forEach((split) => {
            const stat = split?.stat ?? {};
            const outs = inningsToOuts(stat.inningsPitched);
            const dateParts = String(split?.date ?? "").slice(0, 10).split("-");
            const dateLabel = dateParts.length === 3
                ? `${Number(dateParts[1])}/${Number(dateParts[2])}`
                : "-";
            const decision = statNumber(stat.wins) > 0
                ? "（W）"
                : statNumber(stat.losses) > 0
                    ? "（L）"
                    : "";
            const row = document.createElement("tr");
            row.append(el("td", "", dateLabel));
            const opponentCell = el("td", "pregame-recent-pitching-opponent");
            opponentCell.append(el("span", "pregame-recent-pitching-opponent-code", teamCode(split?.opponent)));
            if (decision) {
                opponentCell.append(el("span", "pregame-recent-pitching-decision", decision));
            }
            row.append(opponentCell);
            [
                outs ? (statNumber(stat.earnedRuns) * 27 / outs).toFixed(2) : "－",
                stat?.inningsPitched ?? "－",
                String(statNumber(stat.strikeOuts)),
                String(statNumber(stat.runs)),
                String(statNumber(stat.baseOnBalls))
            ].forEach((value) => row.append(el("td", "", value)));
            body.append(row);
        });
        const totals = aggregatePitching(splits);
        const totalRow = document.createElement("tr");
        totalRow.className = "pregame-recent-pitching-total";
        [
            `直近5登板計（${totals.wins}勝${totals.losses}敗）`,
            "",
            totals.era.toFixed(2),
            totals.innings,
            String(totals.strikeOuts),
            String(totals.runs),
            String(totals.baseOnBalls)
        ].forEach((value, index) => {
            const cell = el(index === 0 ? "th" : "td", "", value);
            if (index === 0) cell.colSpan = 2;
            if (index !== 1) totalRow.append(cell);
        });
        body.append(totalRow);
        table.append(colgroup, head, body);
        scroller.append(table);
        sectionElement.append(scroller);
        return sectionElement;
    };

    const shortLogDate = (split) => {
        const parts = String(split?.date ?? "").slice(0, 10).split("-");
        return parts.length === 3 ? `${Number(parts[1])}/${Number(parts[2])}` : "-";
    };

    const logMatchupLabel = (split) => `${shortLogDate(split)} vs. ${teamCode(split?.opponent)}`;

    const renderRecentHittingTable = (splits) => {
        const sectionElement = section("直近5試合");
        sectionElement.classList.add("pregame-span-8", "pregame-recent-hitting-section");
        const scroller = el("div", "pregame-recent-hitting-scroll");
        const table = el("table", "pregame-recent-hitting-table");
        const columns = ["日付", "対戦相手", "打数", "安打", "本塁打", "打点", "得点", "盗塁", "四球"];
        const head = document.createElement("thead");
        const headRow = document.createElement("tr");
        columns.forEach((label) => headRow.append(el("th", "", label)));
        head.append(headRow);
        const body = document.createElement("tbody");
        [...splits].reverse().forEach((split) => {
            const stat = split?.stat ?? {};
            const row = document.createElement("tr");
            [
                shortLogDate(split), teamCode(split?.opponent), String(statNumber(stat.atBats)),
                String(statNumber(stat.hits)), String(statNumber(stat.homeRuns)),
                String(statNumber(stat.rbi)), String(statNumber(stat.runs)),
                String(statNumber(stat.stolenBases)), String(statNumber(stat.baseOnBalls))
            ].forEach((value) => row.append(el("td", "", value)));
            body.append(row);
        });
        const totals = aggregateHitting(splits);
        const totalRow = document.createElement("tr");
        totalRow.className = "pregame-recent-hitting-total";
        [
            "直近5試合TOTAL", "", String(totals.atBats), String(totals.hits),
            String(totals.homeRuns), String(totals.rbi), String(totals.runs),
            String(totals.stolenBases), String(totals.baseOnBalls)
        ].forEach((value, index) => {
            const cell = el(index === 0 ? "th" : "td", "", value);
            if (index === 0) cell.colSpan = 2;
            if (index !== 1) totalRow.append(cell);
        });
        body.append(totalRow);
        table.append(head, body);
        scroller.append(table);
        sectionElement.append(scroller);
        return sectionElement;
    };

    const seasonBestStreakHistory = (splits, qualifies, { ignore = () => false } = {}) => {
        const ordered = [...splits].sort((a, b) => String(a?.date).localeCompare(String(b?.date)));
        let current = [];
        const completed = [];
        ordered.forEach((split) => {
            if (ignore(split)) return;
            if (qualifies(split)) {
                current.push(split);
            } else {
                if (current.length) completed.push({ entries: current, active: false });
                current = [];
            }
        });
        if (current.length) completed.push({ entries: current, active: true });

        let seasonBest = 0;
        return completed.filter((streak) => {
            const count = streak.entries.length;
            if (count < seasonBest) return false;
            seasonBest = Math.max(seasonBest, count);
            return true;
        });
    };

    const seasonRecordFromStreak = (streak, label, minimum = 2) => {
        if (streak.entries.length < minimum) return null;
        const first = streak.entries[0];
        const last = streak.entries.at(-1);
        const range = streak.active
            ? `${logMatchupLabel(first)} ～`
            : `${logMatchupLabel(first)} ～ ${logMatchupLabel(last)}`;
        return {
            text: `${range}　${streak.entries.length}試合連続${label}`,
            active: streak.active,
            sortKey: String(first?.date ?? "")
        };
    };

    const CONSECUTIVE_SEASON_DEFINITIONS = Object.freeze({
        hitting: [
            { field: "homeRuns", minimum: 20, step: 10, unit: "本塁打" },
            { field: "rbi", minimum: 90, step: 10, unit: "打点" },
            { field: "hits", minimum: 150, step: 10, unit: "安打" },
            { field: "stolenBases", minimum: 20, step: 10, unit: "盗塁" }
        ],
        pitching: [
            { field: "strikeOuts", minimum: 100, step: 50, unit: "奪三振" },
            { field: "wins", minimum: 10, step: 10, unit: "勝" },
            { field: "saves", minimum: 20, step: 10, unit: "セーブ" },
            { field: "gamesPlayed", minimum: 50, step: 10, unit: "登板" }
        ]
    });

    const consecutiveSeasonRecords = (yearlyStats, season, group) =>
        CONSECUTIVE_SEASON_DEFINITIONS[group].flatMap((definition) => {
            const current = statNumber(yearlyStats?.get(season)?.[definition.field]);
            if (current < definition.minimum) return [];
            const maximumLevel = definition.minimum + Math.floor(
                Math.max(0, current - definition.minimum) / definition.step
            ) * definition.step;
            for (let level = maximumLevel;
                level >= definition.minimum;
                level -= definition.step) {
                let firstSeason = season;
                while (statNumber(
                    yearlyStats?.get(firstSeason - 1)?.[definition.field]
                ) >= level) firstSeason -= 1;
                const count = season - firstSeason + 1;
                if (count >= 2) return [{
                    text: `${count}年連続${level}${definition.unit}以上` +
                        `（${firstSeason}〜${season}）`,
                    active: true,
                    sortKey: `${season}-12-31`
                }];
            }
            return [];
        });

    const getSeasonRecords = (logs, {
        priorCareerCompleteGames = 0,
        yearlyBatting = new Map(),
        yearlyPitching = new Map(),
        season = 0
    } = {}) => {
        const records = [];
        records.push(
            ...consecutiveSeasonRecords(yearlyBatting, season, "hitting"),
            ...consecutiveSeasonRecords(yearlyPitching, season, "pitching")
        );
        if (logs.hitting?.length) {
            const played = (split) => {
                const stat = split?.stat ?? {};
                return statNumber(stat.plateAppearances) || statNumber(stat.atBats) +
                    statNumber(stat.baseOnBalls) + statNumber(stat.hitByPitch);
            };
            [
                ["安打", (split) => statNumber(split?.stat?.hits) > 0],
                ["出塁", (split) => statNumber(split?.stat?.hits) + statNumber(split?.stat?.baseOnBalls) + statNumber(split?.stat?.hitByPitch) > 0],
                ["打点", (split) => statNumber(split?.stat?.rbi) > 0]
            ].forEach(([label, qualifies]) => {
                seasonBestStreakHistory(
                    logs.hitting,
                    qualifies,
                    { ignore: (split) => !played(split) }
                ).forEach((streak) => {
                    const record = seasonRecordFromStreak(streak, label);
                    if (record) records.push(record);
                });
            });
            const firstHomeRun = [...logs.hitting]
                .sort((a, b) => String(a?.date).localeCompare(String(b?.date)))
                .find((split) => statNumber(split?.stat?.homeRuns) > 0);
            if (firstHomeRun) records.push({
                text: `${logMatchupLabel(firstHomeRun)}　今季初本塁打`,
                active: false,
                sortKey: String(firstHomeRun?.date ?? "")
            });
        }
        if (logs.pitching?.length) {
            const starts = logs.pitching.filter((split) => statNumber(split?.stat?.gamesStarted) > 0);
            const qualityStarts = seasonBestStreakHistory(
                starts,
                (split) => inningsToOuts(split?.stat?.inningsPitched) >= 18 && statNumber(split?.stat?.earnedRuns) <= 3
            );
            qualityStarts.forEach((streak) => {
                const qsRecord = seasonRecordFromStreak(streak, "QS");
                if (qsRecord) records.push(qsRecord);
            });
            const decisions = logs.pitching.filter((split) =>
                statNumber(split?.stat?.wins) > 0 || statNumber(split?.stat?.losses) > 0
            );
            seasonBestStreakHistory(
                decisions,
                (split) => statNumber(split?.stat?.wins) > 0
            ).forEach((streak) => {
                const winStreak = seasonRecordFromStreak(streak, "勝");
                if (!winStreak) return;
                winStreak.text = winStreak.text.replace(/(\d+)試合連続勝$/, "$1連勝");
                records.push(winStreak);
            });
            let completeGamesSeen = statNumber(priorCareerCompleteGames);
            [...logs.pitching]
                .sort((a, b) => String(a?.date).localeCompare(String(b?.date)))
                .forEach((split) => {
                const stat = split?.stat ?? {};
                if (inningsToOuts(stat.inningsPitched) >= 27 && statNumber(stat.hits) === 0) {
                    records.push({
                        text: `${logMatchupLabel(split)}　ノーヒットノーラン`,
                        active: false,
                        sortKey: String(split?.date ?? "")
                    });
                } else if (statNumber(stat.completeGames) > 0) {
                    const label = completeGamesSeen === 0 ? "キャリア初完投" : "完投";
                    records.push({
                        text: `${logMatchupLabel(split)}　${label}`,
                        active: false,
                        sortKey: String(split?.date ?? "")
                    });
                }
                completeGamesSeen += statNumber(stat.completeGames);
            });
        }
        return records.sort((a, b) => String(a.sortKey).localeCompare(String(b.sortKey)));
    };

    const renderSeasonRecordList = (records) => {
        const list = el("ul", "pregame-data-list pregame-season-record-list");
        if (!records.length) {
            list.append(el("li", "", "今シーズンに表示対象となる記録はありません。"));
            return list;
        }
        records.forEach((record) => {
            const row = el("li", "pregame-season-record-row");
            row.append(el("span", "pregame-season-record-text", record.text));
            if (record.active) row.append(el("span", "pregame-status-badge pregame-season-record-status", "継続中"));
            list.append(row);
        });
        return list;
    };

    const statcastAverageLabel = (value) => {
        if (!Number.isFinite(value)) return "—";
        return value.toFixed(3).replace(/^0/, "");
    };

    const renderStatcastSection = (history, zones, person, season) => {
        const wrapper = section("Statcast", "Baseball Savant");
        wrapper.classList.add("pregame-statcast-section");
        wrapper.querySelector("h3")?.append(el("small", "pregame-statcast-season-note", "（レギュラーシーズン）"));
        const metrics = el("div", "pregame-statcast-metrics");
        const sourceUrl = savantPlayerUrl(person);
        [
            ["バレル率", "brl_percent", "%"],
            ["平均打球速度", "avg_hit_speed", " mph"],
            ["Hard-Hit率", "ev95percent", "%"],
            ["最長飛距離", "max_distance", " ft"]
        ].forEach(([label, key, unit]) => {
            const card = el("div", "pregame-statcast-metric");
            card.classList.add(`pregame-statcast-${key}`);
            card.append(el("span", "pregame-statcast-label", label));
            const rows = el("div", "pregame-statcast-history");
            history.forEach(({ season: rowSeason, stats }) => {
                const value = stats?.[key];
                let displayValue = value == null || value === "" ? "—" : `${value}${unit}`;
                const numericValue = Number(value);
                if (Number.isFinite(numericValue) && key === "avg_hit_speed") {
                    displayValue = `${value} mph（${(numericValue * 1.609344).toFixed(1)}km）`;
                } else if (Number.isFinite(numericValue) && key === "max_distance") {
                    displayValue = `${value} ft（${(numericValue * 0.3048).toFixed(1)}m）`;
                }
                const row = el("div", "pregame-statcast-history-row");
                row.append(el("span", "pregame-statcast-season", String(rowSeason)));
                const hasSource = value != null && value !== "" && sourceUrl;
                const valueNode = el(hasSource ? "a" : "strong", "pregame-statcast-value", displayValue);
                if (hasSource) {
                    valueNode.href = sourceUrl;
                    valueNode.target = "_blank";
                    valueNode.rel = "noopener noreferrer";
                    valueNode.setAttribute("aria-label", `${rowSeason}年 ${label} ${displayValue}（Baseball Savant公式）`);
                }
                row.append(valueNode);
                rows.append(row);
            });
            if (!history.length) rows.append(el("strong", "pregame-statcast-value", "—"));
            card.append(rows);
            metrics.append(card);
        });

        const zoneCard = el("div", "pregame-statcast-metric pregame-statcast-zone-card");
        zoneCard.append(el("span", "pregame-statcast-label", "コース別打率"));
        const zoneLink = savantPlayerUrl(person, "zones");
        const zoneChart = el("div", "pregame-zone-chart");
        const outer = el("div", "pregame-zone-outer");
        [11, 12, 13, 14].forEach((zone) => {
            const value = zones?.get(zone);
            const node = el(zoneLink && Number.isFinite(value) ? "a" : "span", `pregame-zone-cell pregame-zone-${zone}`, statcastAverageLabel(value));
            node.style.setProperty("--pregame-zone-strength", Number.isFinite(value) ? String(Math.min(1, value / 0.5)) : "0");
            if (node.tagName === "A") {
                node.href = zoneLink;
                node.target = "_blank";
                node.rel = "noopener noreferrer";
                node.setAttribute("aria-label", `${season}年 ゾーン${zone} 打率${statcastAverageLabel(value)}（Baseball Savant公式）`);
            }
            outer.append(node);
        });
        const inner = el("div", "pregame-zone-inner");
        for (let zone = 1; zone <= 9; zone += 1) {
            const value = zones?.get(zone);
            const node = el(zoneLink && Number.isFinite(value) ? "a" : "span", "pregame-zone-cell", statcastAverageLabel(value));
            node.style.setProperty("--pregame-zone-strength", Number.isFinite(value) ? String(Math.min(1, value / 0.5)) : "0");
            if (node.tagName === "A") {
                node.href = zoneLink;
                node.target = "_blank";
                node.rel = "noopener noreferrer";
                node.setAttribute("aria-label", `${season}年 ゾーン${zone} 打率${statcastAverageLabel(value)}（Baseball Savant公式）`);
            }
            inner.append(node);
        }
        zoneChart.append(outer, inner);
        const zoneVisual = el("div", "pregame-zone-visual");
        zoneVisual.append(zoneChart, el("span", "pregame-zone-home-plate"));
        zoneCard.append(el("span", "pregame-zone-view-label", `${season}年・打者視点`), zoneVisual);
        metrics.append(zoneCard);
        wrapper.append(metrics);
        return wrapper;
    };

    const renderPitcherStatcastSection = (seasonRows, person, season) => {
        const wrapper = section("Statcast", "Baseball Savant");
        wrapper.classList.add("pregame-statcast-section", "pregame-pitcher-statcast-section");
        wrapper.querySelector("h3")?.append(el("small", "pregame-statcast-season-note", "（レギュラーシーズン）"));

        const currentRows = seasonRows.find((entry) => entry.season === season)?.rows ?? [];
        const currentPitchCounts = new Map();
        currentRows.forEach((row) => {
            const pitchType = String(row.pitch_type ?? "").trim();
            if (pitchType) currentPitchCounts.set(pitchType, (currentPitchCounts.get(pitchType) ?? 0) + 1);
        });
        const allPitchTypes = new Set();
        seasonRows.forEach(({ rows }) => rows.forEach((row) => {
            const pitchType = String(row.pitch_type ?? "").trim();
            if (pitchType) allPitchTypes.add(pitchType);
        }));
        const pitchTypes = [...allPitchTypes].sort((a, b) =>
            (currentPitchCounts.get(b) ?? 0) - (currentPitchCounts.get(a) ?? 0) ||
            pitcherPitchTypeLabel(a, currentRows).localeCompare(pitcherPitchTypeLabel(b, currentRows), "ja")
        );
        let selectedPitchType = [...currentPitchCounts.entries()]
            .sort((a, b) => b[1] - a[1])[0]?.[0] ?? pitchTypes[0] ?? "";
        let selectedBatterSide = "";

        const filters = el("div", "pregame-statcast-filters");
        const pitchLabel = el("label", "pregame-statcast-filter");
        pitchLabel.append(el("span", "", "球種"));
        const pitchSelect = el("select", "pregame-statcast-select");
        const allPitchesOption = el("option", "", "全球種");
        allPitchesOption.value = "";
        pitchSelect.append(allPitchesOption);
        pitchTypes.forEach((pitchType) => {
            const option = el("option", "", pitcherPitchTypeLabel(pitchType, currentRows));
            option.value = pitchType;
            pitchSelect.append(option);
        });
        pitchSelect.value = selectedPitchType;
        pitchLabel.append(pitchSelect);

        const sideLabel = el("label", "pregame-statcast-filter");
        sideLabel.append(el("span", "", "対打者"));
        const sideSelect = el("select", "pregame-statcast-select");
        [["", "全打者"], ["R", "右打者"], ["L", "左打者"]].forEach(([value, label]) => {
            const option = el("option", "", label);
            option.value = value;
            sideSelect.append(option);
        });
        sideLabel.append(sideSelect);
        filters.append(pitchLabel, sideLabel);
        wrapper.append(filters);

        const metrics = el("div", "pregame-statcast-metrics");
        const sourceUrl = savantPitcherUrl(person);
        const metricDefinitions = [
            ["平均球速", "averageVelocity"],
            ["Whiff%", "whiffPercent"],
            ["Chase%", "chasePercent"],
            ["Hard-Hit%", "hardHitPercent"]
        ];
        const metricHistories = new Map();
        metricDefinitions.forEach(([label, key]) => {
            const card = el("div", `pregame-statcast-metric pregame-pitcher-statcast-${key}`);
            card.append(el("span", "pregame-statcast-label", label));
            const history = el("div", "pregame-statcast-history");
            metricHistories.set(key, { history, label });
            card.append(history);
            metrics.append(card);
        });

        const zoneCard = el("div", "pregame-statcast-metric pregame-statcast-zone-card");
        zoneCard.append(el("span", "pregame-statcast-label", "コース別被打率"));
        const zoneViewLabel = el("span", "pregame-zone-view-label");
        const zoneLink = savantPitcherUrl(person, "zones");
        const zoneChart = el("div", "pregame-zone-chart");
        const outer = el("div", "pregame-zone-outer");
        const zoneNodes = new Map();
        [11, 12, 13, 14].forEach((zone) => {
            const node = el("span", `pregame-zone-cell pregame-zone-${zone}`, "—");
            zoneNodes.set(zone, node);
            outer.append(node);
        });
        const inner = el("div", "pregame-zone-inner");
        for (let zone = 1; zone <= 9; zone += 1) {
            const node = el("span", "pregame-zone-cell", "—");
            zoneNodes.set(zone, node);
            inner.append(node);
        }
        zoneChart.append(outer, inner);
        const zoneVisual = el("div", "pregame-zone-visual");
        zoneVisual.append(zoneChart, el("span", "pregame-zone-home-plate"));
        zoneCard.append(zoneViewLabel, zoneVisual);
        metrics.append(zoneCard);
        wrapper.append(metrics);

        const formatMetric = (key, value) => {
            if (!Number.isFinite(value)) return "—";
            if (key === "averageVelocity") {
                return `${value.toFixed(1)} mph（${(value * 1.609344).toFixed(1)} km/h）`;
            }
            return `${value.toFixed(1)}%`;
        };
        const update = () => {
            selectedPitchType = pitchSelect.value;
            selectedBatterSide = sideSelect.value;
            const aggregates = new Map(seasonRows.map(({ season: rowSeason, rows }) => [
                rowSeason,
                aggregatePitcherStatcast(rows, selectedPitchType, selectedBatterSide)
            ]));
            metricHistories.forEach(({ history, label }, key) => {
                history.replaceChildren();
                seasonRows.forEach(({ season: rowSeason }) => {
                    const value = aggregates.get(rowSeason)?.[key];
                    const displayValue = formatMetric(key, value);
                    const row = el("div", "pregame-statcast-history-row");
                    row.append(el("span", "pregame-statcast-season", String(rowSeason)));
                    const hasSource = Number.isFinite(value) && sourceUrl;
                    const valueNode = el(hasSource ? "a" : "strong", "pregame-statcast-value", displayValue);
                    if (hasSource) {
                        valueNode.href = sourceUrl;
                        valueNode.target = "_blank";
                        valueNode.rel = "noopener noreferrer";
                        valueNode.setAttribute("aria-label", `${rowSeason}年 ${label} ${displayValue}（Baseball Savant公式）`);
                    }
                    row.append(valueNode);
                    history.append(row);
                });
                if (!seasonRows.length) history.append(el("strong", "pregame-statcast-value", "—"));
            });

            const currentAggregate = aggregates.get(season);
            const pitchText = selectedPitchType
                ? pitcherPitchTypeLabel(selectedPitchType, currentRows)
                : "全球種";
            const sideText = selectedBatterSide === "R" ? "右打者" : selectedBatterSide === "L" ? "左打者" : "全打者";
            zoneViewLabel.textContent = `${season}年・${pitchText}・対${sideText}・打者視点`;
            zoneNodes.forEach((node, zone) => {
                const value = currentAggregate?.zones?.get(zone);
                node.textContent = statcastAverageLabel(value);
                node.style.setProperty("--pregame-zone-strength", Number.isFinite(value) ? String(Math.min(1, value / 0.5)) : "0");
                if (zoneLink && Number.isFinite(value)) {
                    node.setAttribute("role", "link");
                    node.tabIndex = 0;
                    node.setAttribute("aria-label", `${season}年 ゾーン${zone} 被打率${statcastAverageLabel(value)}（Baseball Savant公式）`);
                    node.onclick = () => window.open(zoneLink, "_blank", "noopener,noreferrer");
                    node.onkeydown = (event) => {
                        if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            window.open(zoneLink, "_blank", "noopener,noreferrer");
                        }
                    };
                } else {
                    node.removeAttribute("role");
                    node.removeAttribute("tabindex");
                    node.removeAttribute("aria-label");
                    node.onclick = null;
                    node.onkeydown = null;
                }
            });
        };
        pitchSelect.addEventListener("change", update);
        sideSelect.addEventListener("change", update);
        update();
        return wrapper;
    };

    const AWARD_CATEGORIES = Object.freeze([
        { key: "mvp", label: "最優秀選手（MVP）", ids: ["ALMVP", "NLMVP"] },
        { key: "cy-young", label: "サイ・ヤング賞", ids: ["MLBCY", "ALCY", "NLCY"] },
        { key: "rookie", label: "新人王", ids: ["MLBROY", "ALROY", "NLROY"] },
        { key: "world-series-mvp", label: "ワールドシリーズMVP", ids: ["WSMVP"] },
        { key: "lcs-mvp", label: "リーグ優勝決定シリーズMVP", ids: ["ALCSMVP", "NLCSMVP"] },
        { key: "hank-aaron", label: "ハンク・アーロン賞", ids: ["ALHAA", "NLHAA"] },
        { key: "silver-slugger", label: "シルバースラッガー賞", ids: ["ALSS", "NLSS"] },
        { key: "gold-glove", label: "ゴールドグラブ賞", ids: ["ALGG", "NLGG"] },
        { key: "platinum-glove", label: "プラチナ・グラブ賞", ids: ["ALPG", "NLPG"] },
        { key: "outstanding-dh", label: "エドガー・マルティネス賞", ids: ["DHOY"] },
        { key: "reliever", label: "リリーバー・オブ・ザ・イヤー", ids: ["ALREL", "NLREL"] },
        { key: "comeback", label: "カムバック賞", ids: ["ALCPOY", "NLCPOY"] },
        { key: "all-star-mvp", label: "オールスターゲームMVP", ids: ["ASMVP"] },
        { key: "all-star", label: "オールスター選出", ids: ["ALAS", "NLAS"] },
        { key: "all-mlb-first", label: "オールMLB・ファーストチーム", ids: ["MLBAFIRST"] },
        { key: "all-mlb-second", label: "オールMLB・セカンドチーム", ids: ["MLBSECOND"] },
        { key: "commissioner", label: "コミッショナー特別表彰", ids: ["MLBCOMHA"] }
    ]);

    const AWARD_CATEGORY_BY_ID = new Map(
        AWARD_CATEGORIES.flatMap((category) =>
            category.ids.map((id) => [id, category])
        )
    );

    const getPlayerAwards = async (playerId) => {
        const payload = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}/awards`,
            `player-awards:${playerId}`
        );
        return payload?.awards ?? [];
    };

    const getAwardLeague = (awardId) => {
        if (String(awardId).startsWith("AL")) return "AL";
        if (String(awardId).startsWith("NL")) return "NL";
        return "";
    };

    const normalizePlayerAwards = (awards) => {
        const grouped = new Map(AWARD_CATEGORIES.map((category) => [category.key, []]));
        const seen = new Set();
        awards.forEach((award) => {
            const category = AWARD_CATEGORY_BY_ID.get(String(award?.id ?? ""));
            const season = Number(award?.season);
            if (!category || !Number.isInteger(season)) return;
            const league = getAwardLeague(award.id);
            const dedupeKey = `${category.key}:${season}:${league}`;
            if (seen.has(dedupeKey)) return;
            seen.add(dedupeKey);
            grouped.get(category.key).push({ season, league });
        });
        return AWARD_CATEGORIES.map((category) => ({
            ...category,
            years: grouped.get(category.key)
                .sort((left, right) => left.season - right.season || left.league.localeCompare(right.league))
        })).filter((category) => category.years.length);
    };

    const renderAwardsSection = (awards) => {
        const categories = normalizePlayerAwards(awards);
        if (!categories.length) return null;
        const wrapper = section("AWARDS");
        wrapper.classList.add("pregame-awards-section");
        const table = el("table", "pregame-awards-table");
        const head = document.createElement("thead");
        const headRow = document.createElement("tr");
        headRow.append(el("th", "", "受賞歴"), el("th", "", "受賞年度"));
        head.append(headRow);
        const body = document.createElement("tbody");
        categories.forEach((category) => {
            const row = document.createElement("tr");
            row.append(el("th", "", category.label));
            const yearsCell = document.createElement("td");
            const years = el("div", "pregame-awards-years");
            category.years.forEach(({ season, league }) => {
                years.append(el("span", "pregame-awards-year", `${season}${league ? `（${league}）` : ""}`));
            });
            yearsCell.append(years);
            row.append(yearsCell);
            body.append(row);
        });
        table.append(head, body);
        wrapper.append(table);
        return wrapper;
    };

    const renderPlayerDetail = async (playerId, gamePk, teamId = null) => {
        clearGlobalEvents();
        scrollPregameToTop();
        const validGamePk = Number.isFinite(Number(gamePk)) && Number(gamePk) > 0;
        placeHeaderActions(false);
        savePregameSession("pregame-player", {
            playerId: Number(playerId),
            ...(validGamePk ? { gamePk: Number(gamePk) } : {}),
            ...(Number(teamId) ? { team: Number(teamId) } : {})
        });
        dom.view.classList.add("pregame-player-detail-active");
        setLoading(true);
        try {
            const game = validGamePk
                ? gameIndex.get(Number(gamePk)) ?? currentContext?.scheduleGame ?? {}
                : {};
            const date = String(game?.officialDate ?? currentDate);
            const season = Number(date.slice(0, 4));
            const [feed, articles, teamPayload] = await Promise.all([
                validGamePk ? getFeed(gamePk) : Promise.resolve(null),
                validGamePk ? getGameArticles(gamePk) : Promise.resolve([]),
                !validGamePk && Number(teamId)
                    ? fetchJson(`${API_ROOT}/v1/teams/${Number(teamId)}`, `pregame:team-details:${Number(teamId)}`)
                        .catch(() => null)
                    : Promise.resolve(null)
            ]);
            const person = getPlayerFromFeed(feed, playerId) ??
                (await fetchJson(`${API_ROOT}/v1/people/${playerId}`, `pregame:person:${playerId}`))?.people?.[0];
            const primaryType = String(person?.primaryPosition?.type ?? "").toLowerCase();
            const isPitcher = primaryType === "pitcher";
            const isTwoWay = primaryType.includes("two-way") || person?.primaryPosition?.abbreviation === "TWP";
            const groups = isTwoWay ? ["hitting", "pitching"] : [isPitcher ? "pitching" : "hitting"];
            const logs = Object.fromEntries(await Promise.all(groups.map(async (group) => [
                group,
                (await getPlayerGameLog(playerId, season, group))
                    .filter((split) => String(split?.date ?? "") < date)
            ])));
            const battingProfilePayload = await fetchJson(
                `${API_ROOT}/v1/people/${playerId}?hydrate=xrefId`,
                `pregame:player-profile-xref:${playerId}`
            ).catch(() => null);
            const battingProfile = battingProfilePayload?.people?.[0] ?? person;
            const isJapanesePlayer = globalThis.MLBJapanesePlayers?.isJapanesePlayer(battingProfile) ??
                String(battingProfile?.birthCountry ?? person?.birthCountry ?? "").toLowerCase() === "japan";
            const debutDate = /^\d{4}-\d{2}-\d{2}$/.test(String(battingProfile?.mlbDebutDate ?? ""))
                ? battingProfile.mlbDebutDate
                : `${season}-01-01`;
            const hasHitting = groups.includes("hitting");
            const hasPitching = groups.includes("pitching");
            const [
                seasonBatting,
                careerBatting,
                yearlyBatting,
                yearlyErrors,
                currentSeasonErrors,
                rispBySeason,
                seasonPitching,
                careerPitching,
                yearlyPitching,
                playerAwards
            ] = await Promise.all([
                hasHitting
                    ? getPlayerSeasonStatsBeforeDate(playerId, season, "hitting", date).catch(() => ({}))
                    : {},
                hasHitting
                    ? getPlayerCareer(battingProfile, "hitting", previousDate(date)).catch(() => ({}))
                    : {},
                hasHitting ? getPlayerYearByYearBatting(playerId).catch(() => new Map()) : new Map(),
                hasHitting ? getPlayerYearByYearErrors(playerId) : new Map(),
                hasHitting ? getPlayerFieldingErrorsBeforeDate(playerId, season, date) : null,
                hasHitting ? getPlayerRispStatsBySeason(playerId, date, debutDate) : new Map(),
                hasPitching
                    ? getPlayerSeasonStatsBeforeDate(playerId, season, "pitching", date).catch(() => ({}))
                    : {},
                hasPitching
                    ? getPlayerCareer(battingProfile, "pitching", previousDate(date)).catch(() => ({}))
                    : {},
                hasPitching ? getPlayerYearByYearPitching(playerId).catch(() => new Map()) : new Map(),
                isJapanesePlayer ? getPlayerAwards(playerId).catch(() => []) : []
            ]);
            const statcastSeasonCandidates = [...yearlyBatting.keys()];
            if (statNumber(seasonBatting?.gamesPlayed) > 0 && !statcastSeasonCandidates.includes(season)) {
                statcastSeasonCandidates.push(season);
            }
            const statcastSeasons = hasHitting
                ? [...new Set(statcastSeasonCandidates)]
                    .map(Number)
                    .filter((year) => Number.isInteger(year) && year <= season)
                    .sort((a, b) => b - a)
                    .slice(0, 5)
                : [];
            const [statcastHistory, statcastZones] = hasHitting
                ? await Promise.all([
                    Promise.all(statcastSeasons.map(async (year) => ({
                        season: year,
                        stats: await getSavantHittingMetrics(
                            playerId,
                            year,
                            year === season ? date : ""
                        ).catch(() => null)
                    }))).then((rows) => rows.filter((row) => row.stats)),
                    getSavantZoneBattingAverage(playerId, season, date).catch(() => new Map())
                ])
                : [[], new Map()];
            const statcastPitchingSeasonCandidates = [...yearlyPitching.keys()];
            if (statNumber(seasonPitching?.gamesPlayed) > 0 && !statcastPitchingSeasonCandidates.includes(season)) {
                statcastPitchingSeasonCandidates.push(season);
            }
            const statcastPitchingSeasons = hasPitching
                ? [...new Set(statcastPitchingSeasonCandidates)]
                    .map(Number)
                    .filter((year) => Number.isInteger(year) && year <= season)
                    .sort((a, b) => b - a)
                    .slice(0, 5)
                : [];
            const statcastPitchingRows = hasPitching
                ? await Promise.all(statcastPitchingSeasons.map(async (year) => ({
                    season: year,
                    rows: await getSavantPitchRows(
                        playerId,
                        year,
                        year === season ? date : `${year + 1}-01-01`
                    ).catch(() => [])
                })))
                : [];
            const seasonRisp = rispBySeason.get(season) ?? null;
            const careerRisp = [...rispBySeason.values()].reduce((totals, stats) => ({
                atBats: totals.atBats + statNumber(stats?.atBats),
                hits: totals.hits + statNumber(stats?.hits)
            }), { atBats: 0, hits: 0 });
            const officialArticles = articles.filter((article) => articleHasPlayer(article, playerId));
            const gameInfo = getPlayerGameInfo(feed, game, playerId);

            const playerTeam = [feed?.gameData?.teams?.away, feed?.gameData?.teams?.home]
                .find((team) => Number(team?.id) === Number(person?.currentTeam?.id)) ??
                feed?.gameData?.teams?.[gameInfo?.side] ??
                teamPayload?.teams?.[0] ??
                person?.currentTeam;
            currentPlayerView = {
                playerId: Number(playerId),
                teamId: Number(playerTeam?.id) || Number(teamId) || null
            };
            savePregameSession("pregame-player", {
                playerId: Number(playerId),
                ...(validGamePk ? { gamePk: Number(gamePk) } : {}),
                ...(currentPlayerView.teamId ? { team: currentPlayerView.teamId } : {})
            });
            setPlayerHeader(person, playerTeam, date);
            const battingSummary = el("div", "pregame-batting-summary");
            let yearlyBattingTable = null;
            let yearlyPitchingTable = null;
            const referenceUrl = getBaseballReferenceBattingUrl(battingProfile);
            if (hasHitting) {
                yearlyBatting.set(season, seasonBatting);
                if (currentSeasonErrors == null) yearlyErrors.delete(season);
                else yearlyErrors.set(season, currentSeasonErrors);
                const seasonRows = [{
                    label: "",
                    stats: seasonBatting,
                    risp: seasonRisp,
                    errors: currentSeasonErrors
                }];
                const yearlyRows = [...yearlyBatting.entries()]
                    .filter(([year, stats]) => year <= season && statNumber(stats?.gamesPlayed) > 0)
                    .sort(([yearA], [yearB]) => yearA - yearB)
                    .map(([year, stats]) => ({
                        label: String(year),
                        stats,
                        risp: rispBySeason.get(year) ?? null,
                        errors: yearlyErrors.has(year) ? yearlyErrors.get(year) : null
                    }));
                const pastErrors = [...yearlyErrors.entries()]
                    .filter(([year]) => year < season)
                    .reduce((sum, [_year, errors]) => sum + statNumber(errors), 0);
                const careerErrors = currentSeasonErrors == null
                    ? null
                    : pastErrors + currentSeasonErrors;
                yearlyRows.push({
                    label: "通算",
                    stats: careerBatting,
                    risp: careerRisp.atBats ? careerRisp : null,
                    errors: careerErrors
                });
                battingSummary.append(
                    renderBattingStatsTable(
                        `${season}シーズン成績`,
                        seasonRows,
                        referenceUrl,
                        person
                    )
                );
                yearlyBattingTable = renderBattingStatsTable(
                    "年度別成績",
                    yearlyRows,
                    referenceUrl,
                    person,
                    { includeSeason: true }
                );
            }
            if (hasPitching) {
                yearlyPitching.set(season, seasonPitching);
                const seasonRows = [{ label: "", stats: seasonPitching }];
                const yearlyRows = [...yearlyPitching.entries()]
                    .filter(([year, stats]) => year <= season && statNumber(stats?.gamesPlayed) > 0)
                    .sort(([yearA], [yearB]) => yearA - yearB)
                    .map(([year, stats]) => ({ label: String(year), stats }));
                yearlyRows.push({ label: "通算", stats: careerPitching });
                battingSummary.append(
                    renderPitchingStatsTable(
                        `${season}シーズン投手成績`,
                        seasonRows,
                        referenceUrl,
                        person
                    )
                );
                yearlyPitchingTable = renderPitchingStatsTable(
                    "年度別投手成績",
                    yearlyRows,
                    referenceUrl,
                    person,
                    { includeSeason: true }
                );
            }
            const grid = el("div", "pregame-detail-grid");
            const recentSections = groups.map((group) => {
                const recent = [...(logs[group] ?? [])].slice(-10);
                const five = recent.slice(-5);
                if (group === "pitching") {
                    return renderRecentPitchingTable(five);
                }
                return renderRecentHittingTable(five);
            });

            const currentSection = section("今シーズンの記録");
            currentSection.classList.add("pregame-span-4", "pregame-season-records-section");
            const priorCareerCompleteGames = [...yearlyPitching.entries()]
                .filter(([year]) => Number(year) < season)
                .reduce((total, [_year, stats]) => total + statNumber(stats?.completeGames), 0);
            currentSection.append(renderSeasonRecordList(getSeasonRecords(logs, {
                priorCareerCompleteGames,
                yearlyBatting,
                yearlyPitching,
                season
            })));
            if (isTwoWay && recentSections.length >= 2) {
                grid.append(recentSections[0], currentSection, ...recentSections.slice(1));
            } else {
                grid.append(...recentSections, currentSection);
            }

            const todaySection = section("今日の情報", validGamePk ? statusLabel(game) : "試合なし");
            todaySection.classList.add("pregame-span-6");
            const todayList = el("ul", "pregame-data-list");
            const todayLines = [];
            if (!validGamePk) {
                todayLines.push("本日の試合なし");
            } else if (gameInfo?.battingOrder) {
                todayLines.push(`スタメン：${gameInfo.battingOrder}番 ${positionLabel(gameInfo.position)}`);
            } else if (gameInfo?.appeared) {
                todayLines.push(`途中出場：${positionLabel(gameInfo.position)}`);
            } else {
                todayLines.push("スタメン：未発表またはベンチスタート");
            }
            if (gameInfo?.probable) todayLines.push("先発登板予定");
            if (officialArticles.some((article) => /injur|soreness|tightness|scratched|lineup|rest/i.test(
                [article.headline, article.blurb, article.body].join(" ")
            ))) todayLines.push("欠場・起用に関するMLB公式記事あり");
            todayLines.forEach((text) => todayList.append(el("li", "", text)));
            todaySection.append(todayList);
            grid.append(todaySection);

            const articleSection = section("MLB公式関連記事", "MLB・球団公式");
            articleSection.classList.add("pregame-span-6");
            articleSection.append(renderArticles(officialArticles));
            grid.append(articleSection);

            const playerSections = [battingSummary, grid];
            if (hasHitting) playerSections.push(renderStatcastSection(statcastHistory, statcastZones, battingProfile, season));
            if (hasPitching) playerSections.push(renderPitcherStatcastSection(statcastPitchingRows, battingProfile, season));
            if (yearlyBattingTable) playerSections.push(yearlyBattingTable);
            if (yearlyPitchingTable) playerSections.push(yearlyPitchingTable);
            const awardsSection = renderAwardsSection(playerAwards);
            if (awardsSection) playerSections.push(awardsSection);
            dom.content.replaceChildren(...playerSections);
        } catch (error) {
            console.error(error);
            dom.content.replaceChildren(el("div", "pregame-error", error.message));
        } finally {
            setLoading(false);
        }
    };

    const getTeamSchedule = async (teamId, date, postseason = false) => {
        const season = date.slice(0, 4);
        const endDate = previousDate(date);
        const params = new URLSearchParams({
            sportId: "1",
            teamId: String(teamId),
            startDate: postseason ? `${season}-09-01` : `${season}-02-01`,
            endDate
        });
        if (postseason) params.set("gameTypes", "F,D,L,W");
        else params.set("gameType", "R");
        const payload = await fetchJson(
            `${API_ROOT}/v1/schedule?${params}`,
            `pregame:team-schedule:${postseason ? "postseason" : "regular"}:${teamId}:${endDate}`
        );
        return (payload?.dates ?? []).flatMap((entry) => entry.games ?? [])
            .filter(isFinal);
    };

    const getLineupMatchupStats = async (
        playerIds,
        opposingPitcherId,
        opponentTeamId,
        date,
        usePostseasonTeamStats = false
    ) => {
        const ids = [...new Set(playerIds.map(Number).filter(Number.isFinite))];
        if (!ids.length) return new Map();
        const fetchMatchups = async (type, extraParameter, extraValue) => {
            if (!extraValue) return [];
            const hydrate = `stats(group=[hitting],type=[${type}],` +
                `${extraParameter}=${extraValue})`;
            const params = new URLSearchParams({
                personIds: ids.join(","),
                hydrate
            });
            const payload = await fetchJson(
                `${API_ROOT}/v1/people?${params}`,
                `pregame:lineup-matchup:${type}:${ids.join("-")}:${extraValue}`
            ).catch(() => null);
            return payload?.people ?? [];
        };
        const season = Number(String(date).slice(0, 4));
        const endDate = previousDate(date);
        const gameLogHydrate = `stats(group=[hitting],type=[gameLog],` +
            `season=${season},gameType=[${usePostseasonTeamStats ? "P" : "R"}])`;
        const gameLogParams = new URLSearchParams({
            personIds: ids.join(","),
            hydrate: gameLogHydrate
        });
        const [vsPitcherPeople, gameLogPayload, pitcherRows] = await Promise.all([
            fetchMatchups("vsPlayer", "opposingPlayerId", opposingPitcherId),
            fetchJson(
                `${API_ROOT}/v1/people?${gameLogParams}`,
                `pregame:lineup-vs-team:${usePostseasonTeamStats ? "postseason" : "regular"}:` +
                    `${opponentTeamId}:${endDate}:${ids.join("-")}`
            ).catch(() => null),
            opposingPitcherId
                ? getSavantPitchRows(opposingPitcherId, season, date).catch(() => null)
                : Promise.resolve(null)
        ]);
        const result = new Map(ids.map((id) => [id, { vsPitcher: null, vsTeam: null }]));
        const collect = (people, field, displayName) => {
            people.forEach((person) => {
                const stats = (person?.stats ?? []).find((entry) =>
                    String(entry?.type?.displayName ?? "") === displayName
                )?.splits?.[0]?.stat ?? null;
                if (result.has(Number(person?.id))) result.get(Number(person.id))[field] = stats;
            });
        };
        const hitEvents = new Set(["single", "double", "triple", "home_run"]);
        const nonAtBatEvents = new Set([
            "walk", "intent_walk", "hit_by_pitch", "sac_fly", "sac_bunt",
            "catcher_interf", "runner_interf"
        ]);
        const currentSeasonVsPitcher = new Map(ids.map((id) => [
            id,
            { atBats: 0, hits: 0, homeRuns: 0 }
        ]));
        (pitcherRows ?? []).forEach((row) => {
            const batterId = Number(row?.batter);
            const event = String(row?.events ?? "").toLowerCase();
            if (!currentSeasonVsPitcher.has(batterId) || !event ||
                String(row?.game_type ?? "R") !== "R") return;
            const totals = currentSeasonVsPitcher.get(batterId);
            if (!nonAtBatEvents.has(event)) totals.atBats += 1;
            if (hitEvents.has(event)) totals.hits += 1;
            if (event === "home_run") totals.homeRuns += 1;
        });
        if (pitcherRows === null) {
            collect(vsPitcherPeople, "vsPitcher", "vsPlayerTotal");
        }
        if (pitcherRows !== null) vsPitcherPeople.forEach((person) => {
            const totals = { atBats: 0, hits: 0, homeRuns: 0 };
            const seasonSplits = (person?.stats ?? []).find((entry) =>
                String(entry?.type?.displayName ?? "") === "vsPlayer"
            )?.splits ?? [];
            seasonSplits.filter((split) => Number(split?.season) < season)
                .forEach((split) => {
                    totals.atBats += statNumber(split?.stat?.atBats);
                    totals.hits += statNumber(split?.stat?.hits);
                    totals.homeRuns += statNumber(split?.stat?.homeRuns);
                });
            const current = currentSeasonVsPitcher.get(Number(person?.id));
            if (current) {
                totals.atBats += current.atBats;
                totals.hits += current.hits;
                totals.homeRuns += current.homeRuns;
            }
            totals.avg = totals.atBats
                ? (totals.hits / totals.atBats).toFixed(3).replace(/^0/, "")
                : ".000";
            if (result.has(Number(person?.id))) {
                result.get(Number(person.id)).vsPitcher = totals;
            }
        });
        (gameLogPayload?.people ?? []).forEach((person) => {
            const totals = (person?.stats ?? [])
                .find((entry) => String(entry?.type?.displayName ?? "") === "gameLog")
                ?.splits?.filter((split) =>
                    String(split?.date ?? "") <= endDate &&
                    (usePostseasonTeamStats ||
                        Number(split?.opponent?.id) === Number(opponentTeamId))
                ).reduce((sum, split) => {
                    sum.atBats += statNumber(split?.stat?.atBats);
                    sum.hits += statNumber(split?.stat?.hits);
                    sum.homeRuns += statNumber(split?.stat?.homeRuns);
                    sum.rbi += statNumber(split?.stat?.rbi);
                    sum.stolenBases += statNumber(split?.stat?.stolenBases);
                    return sum;
                }, { atBats: 0, hits: 0, homeRuns: 0, rbi: 0, stolenBases: 0 }) ?? null;
            if (!totals || !result.has(Number(person?.id))) return;
            totals.avg = totals.atBats
                ? (totals.hits / totals.atBats).toFixed(3).replace(/^0/, "")
                : ".000";
            totals.isPostseason = usePostseasonTeamStats;
            result.get(Number(person.id)).vsTeam = totals;
        });
        return result;
    };

    const getLineupSeasonStats = async (playerIds, date) => {
        const ids = [...new Set(playerIds.map(Number).filter(Number.isFinite))];
        if (!ids.length) return new Map();
        const season = Number(String(date).slice(0, 4));
        const endDate = previousDate(date);
        if (!Number.isFinite(season) || endDate < `${season}-01-01`) return new Map();
        const hydrate = `stats(group=[hitting],type=[byDateRange],` +
            `startDate=${season}-01-01,endDate=${endDate},gameType=[R])`;
        const params = new URLSearchParams({ personIds: ids.join(","), hydrate });
        const payload = await fetchJson(
            `${API_ROOT}/v1/people?${params}`,
            `pregame:lineup-season:${endDate}:${ids.join("-")}`
        ).catch(() => null);
        return new Map((payload?.people ?? []).map((person) => [
            Number(person?.id),
            (person?.stats ?? []).find((entry) =>
                String(entry?.type?.displayName ?? "") === "byDateRange"
            )?.splits?.[0]?.stat ?? null
        ]));
    };

    const startingLineupEntries = (roster) => (roster ?? [])
        .map((entry) => {
            const rawOrder = Number.parseInt(entry?.battingOrder, 10);
            return {
                ...entry,
                rawOrder,
                order: Math.floor(rawOrder / 100)
            };
        })
        // MLBは同じ打順の途中出場者を801、802…のように返す。
        // 末尾00の選手だけが先発なので、交代選手をスタメン欄へ混ぜない。
        .filter((entry) => Number.isFinite(entry.rawOrder) && entry.rawOrder % 100 === 0 &&
            entry.order >= 1 && entry.order <= 9)
        .sort((left, right) => left.order - right.order);

    const createLineupMatchupStat = (stat, kind, href = "") => {
        const container = el(
            href && kind === "team" && stat?.isPostseason ? "a" : "span",
            `pregame-lineup-matchup pregame-lineup-matchup-${kind}`
        );
        if (container.tagName === "A") {
            container.href = href;
            container.target = "_blank";
            container.rel = "noopener noreferrer";
            container.setAttribute("aria-label", "MLB公式の今季ポストシーズン球団打撃成績を開く");
        }
        if (!stat || (!stat.isPostseason && !statNumber(stat.atBats))) {
            container.append(
                el("span", "pregame-lineup-matchup-main", "-"),
                el("span", "pregame-lineup-matchup-hr")
            );
            return container;
        }
        if (kind === "team" && stat.isPostseason) {
            const appendMetric = (label, value) => {
                const metric = el("span", "pregame-lineup-matchup-ps-metric");
                metric.append(
                    el("span", "pregame-lineup-matchup-ps-label", label),
                    String(value)
                );
                container.append(metric);
            };
            container.classList.add("is-postseason");
            appendMetric("率", stat.avg ?? ".000");
            appendMetric("本", statNumber(stat.homeRuns));
            appendMetric("点", statNumber(stat.rbi));
            appendMetric("盗", statNumber(stat.stolenBases));
            return container;
        }
        const homeRuns = statNumber(stat.homeRuns);
        container.append(
            el(
                "span",
                "pregame-lineup-matchup-main",
                `${stat.avg ?? formatAverage(statNumber(stat.hits) / statNumber(stat.atBats))}` +
                    `（${statNumber(stat.atBats)}-${statNumber(stat.hits)}）`
            ),
            el("span", "pregame-lineup-matchup-hr", homeRuns ? `${homeRuns}HR` : "")
        );
        return container;
    };

    const createLineupSeasonStat = (stat, titleNotes = []) => {
        const container = el("span", "pregame-lineup-season");
        if (!stat) {
            container.textContent = "-";
            return container;
        }
        const leaderCategories = new Set(titleNotes
            .filter((note) => note?.titleHolder && note?.group === "hitting")
            .map((note) => note.category));
        const appendMetric = (label, value, category) => {
            const metric = el("span", "pregame-lineup-season-metric");
            metric.append(
                el("span", "pregame-lineup-season-label", label),
                el(
                    "span",
                    `pregame-lineup-season-value${leaderCategories.has(category) ? " pregame-lineup-league-leader" : ""}`,
                    String(value)
                )
            );
            container.append(metric);
        };
        appendMetric("率", stat.avg ?? "-", "battingAverage");
        appendMetric("本", statNumber(stat.homeRuns), "homeRuns");
        appendMetric("点", statNumber(stat.rbi), "runsBattedIn");
        appendMetric("盗", statNumber(stat.stolenBases), "stolenBases");
        return container;
    };

    const renderStartingLineups = (
        teams,
        rosterBySide,
        seasonStatsByPlayer,
        matchupBySide,
        opposingPitcherBySide,
        seasonTitleNotes,
        postseasonTeamStatsBySide = {}
    ) => {
        const lineupColumnHeading = (value, kind, prefix = "VS.") => {
            const heading = el(
                "span",
                `pregame-lineup-column-heading pregame-lineup-column-heading-${kind}`
            );
            heading.append(
                el("span", "pregame-lineup-vs-prefix", prefix),
                el("span", "pregame-lineup-vs-label", value)
            );
            return heading;
        };
        const lineupSection = section("スタメン", "レギュラーシーズン成績");
        lineupSection.classList.add("pregame-span-12", "pregame-lineup-section");
        const columns = el("div", "pregame-team-columns pregame-lineup-columns");
        [["away", teams.away], ["home", teams.home]].forEach(([side, team]) => {
            const column = el("div", "pregame-lineup-team");
            const officialTeamNameSlug = String(team?.name ?? "")
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-|-$/g, "");
            const postseasonStatsUrl = officialTeamNameSlug
                ? `https://www.mlb.com/stats/${officialTeamNameSlug}?gameType=P`
                : "";
            const teamHeading = el("h4", "pregame-team-heading pregame-lineup-team-heading");
            teamHeading.append(
                el("span", "pregame-lineup-team-code", teamCode(team)),
                lineupColumnHeading(
                    postseasonTeamStatsBySide[side]
                        ? "PS成績"
                        : teamCode(side === "away" ? teams.home : teams.away),
                    "team",
                    postseasonTeamStatsBySide[side] ? "" : "VS."
                ),
                lineupColumnHeading(
                    playerName(opposingPitcherBySide[side]) || "先発未定",
                    "pitcher"
                )
            );
            column.append(teamHeading);
            const lineup = startingLineupEntries(rosterBySide[side]);
            if (!lineup.length) {
                column.append(empty("スタメン未発表"));
            } else {
                const list = el("ol", "pregame-lineup-list");
                lineup.forEach((entry) => {
                    const row = el("li", "pregame-lineup-row");
                    const playerLink = el("a", "pregame-lineup-player", playerName(entry.person));
                    playerLink.href = `https://www.mlb.com/player/${entry.person.id}`;
                    playerLink.target = "_blank";
                    playerLink.rel = "noopener noreferrer";
                    const position = entry?.position?.abbreviation ??
                        entry?.allPositions?.[0]?.abbreviation ?? entry?.rosterPosition ?? "-";
                    const stat = seasonStatsByPlayer.get(Number(entry?.person?.id)) ?? null;
                    const matchups = matchupBySide[side]?.get(Number(entry?.person?.id)) ?? {};
                    const playerBlock = el("span", "pregame-lineup-player-block");
                    playerBlock.append(
                        playerLink,
                        createLineupSeasonStat(
                            stat,
                            seasonTitleNotes.get(Number(entry?.person?.id)) ?? []
                        )
                    );
                    row.append(
                        el("span", "pregame-lineup-order", String(entry.order)),
                        el("span", "pregame-lineup-position", position),
                        playerBlock,
                        createLineupMatchupStat(
                            matchups.vsTeam,
                            "team",
                            postseasonTeamStatsBySide[side] ? postseasonStatsUrl : ""
                        ),
                        createLineupMatchupStat(matchups.vsPitcher, "pitcher")
                    );
                    list.append(row);
                });
                column.append(list);
            }
            columns.append(column);
        });
        lineupSection.append(columns);
        return lineupSection;
    };

    const getTeamTrend = async (teamId, date, postseason = false) => {
        const endDate = previousDate(date);
        const season = Number(String(date).slice(0, 4));
        const schedule = await getTeamSchedule(teamId, date, postseason);
        const recent = postseason ? schedule : schedule.slice(-10);
        const results = recent.map((game) => {
            const away = game?.teams?.away ?? {};
            const home = game?.teams?.home ?? {};
            const own = Number(away?.team?.id) === Number(teamId) ? away : home;
            const opponent = own === away ? home : away;
            return {
                outcome: statNumber(own.score) > statNumber(opponent.score) ? "W" : "L",
                opponent: teamCode(opponent?.team),
                date: String(game?.officialDate ?? ""),
                gamePk: Number(game?.gamePk) || null,
                runsFor: statNumber(own.score),
                runsAgainst: statNumber(opponent.score)
            };
        });
        const outcomes = results.map((result) => result.outcome);
        const latest = outcomes.at(-1);
        let streak = 0;
        for (let index = outcomes.length - 1; index >= 0 && outcomes[index] === latest; index -= 1) {
            streak += 1;
        }
        const startDate = recent[0]?.officialDate ?? (postseason
            ? `${date.slice(0, 4)}-09-01`
            : date);
        const gameType = postseason ? "P" : "R";
        const [hittingPayload, pitchingPayload, rispPayload, reliefPayload] = await Promise.all([
            fetchJson(
                `${API_ROOT}/v1/teams/${teamId}/stats?stats=byDateRange&group=hitting&gameType=${gameType}&startDate=${startDate}&endDate=${endDate}`,
                `pregame:team-hit:${gameType}:${teamId}:${startDate}:${endDate}`
            ).catch(() => null),
            fetchJson(
                `${API_ROOT}/v1/teams/${teamId}/stats?stats=byDateRange&group=pitching&gameType=${gameType}&startDate=${startDate}&endDate=${endDate}`,
                `pregame:team-pitch:${gameType}:${teamId}:${startDate}:${endDate}`
            ).catch(() => null),
            fetchJson(
                `${API_ROOT}/v1/teams/${teamId}/stats?stats=statSplits&group=hitting&gameType=${gameType}&season=${season}&sitCodes=risp`,
                `pregame:team-risp:${gameType}:${teamId}:${season}`
            ).catch(() => null),
            fetchJson(
                `${API_ROOT}/v1/teams/${teamId}/stats?stats=statSplits&group=pitching&gameType=${gameType}&season=${season}&sitCodes=rp`,
                `pregame:team-relief:${gameType}:${teamId}:${season}`
            ).catch(() => null)
        ]);
        const hitting = hittingPayload?.stats?.[0]?.splits?.[0]?.stat ?? {};
        const pitching = pitchingPayload?.stats?.[0]?.splits?.[0]?.stat ?? {};
        const risp = rispPayload?.stats?.[0]?.splits?.[0]?.stat ?? {};
        const relief = reliefPayload?.stats?.[0]?.splits?.[0]?.stat ?? {};
        return {
            wins: outcomes.filter((value) => value === "W").length,
            losses: outcomes.filter((value) => value === "L").length,
            runsFor: results.reduce((total, result) => total + result.runsFor, 0),
            runsAgainst: results.reduce((total, result) => total + result.runsAgainst, 0),
            streakText: streak >= 2 ? `${streak}連${latest === "W" ? "勝" : "敗"}` : "-",
            avg: hitting.avg ?? "-",
            ops: hitting.ops ?? "-",
            era: pitching.era ?? "-",
            rispAvg: risp.avg ?? "-",
            reliefEra: relief.era ?? "-",
            results
        };
    };

    const renderTeamTrendHistory = (results) => {
        const history = el("div", "pregame-trend-history");
        const series = [];
        results.forEach((result) => {
            const current = series.at(-1);
            if (current?.opponent === result.opponent) current.results.push(result);
            else series.push({ opponent: result.opponent, results: [result] });
        });
        history.style.setProperty("--trend-game-count", String(Math.max(results.length, 1)));
        series.forEach((group) => {
            const groupElement = el("div", "pregame-trend-series");
            groupElement.style.gridColumn = `span ${group.results.length}`;
            groupElement.style.setProperty("--trend-series-count", String(group.results.length));
            groupElement.append(el("span", "pregame-trend-opponent", group.opponent));
            const outcomes = el("div", "pregame-trend-outcomes");
            outcomes.style.setProperty("--trend-series-count", String(group.results.length));
            group.results.forEach((result) => {
                const mark = el("span", `pregame-trend-result ${result.outcome === "W" ? "is-win" : "is-loss"}`);
                mark.setAttribute("role", "img");
                mark.setAttribute("aria-label", result.outcome === "W" ? "勝利" : "敗戦");
                outcomes.append(mark);
            });
            groupElement.append(outcomes);
            history.append(groupElement);
        });
        return history;
    };

    const renderTeamRunTotals = (runsFor, runsAgainst) => {
        const totals = el("div", "pregame-trend-run-totals");
        [["得点", runsFor], ["失点", runsAgainst]].forEach(([label, value]) => {
            const item = el("div", "pregame-trend-run-total");
            item.append(
                el("span", "pregame-trend-run-label", label),
                el("strong", "pregame-trend-run-value", String(value))
            );
            totals.append(item);
        });
        return totals;
    };

    const getFeaturedPlayers = async (feed, side, date) => {
        const team = feed?.liveData?.boxscore?.teams?.[side] ?? {};
        const teamId = Number(feed?.gameData?.teams?.[side]?.id);
        const boxPlayers = new Map(Object.values(team?.players ?? {}).map((entry) => [
            Number(entry?.person?.id),
            entry
        ]));
        const roster = await getActiveRosterPlayers(teamId, date);
        return roster.map((rosterEntry) => {
            const boxEntry = boxPlayers.get(Number(rosterEntry?.person?.id));
            return {
                ...(boxEntry ?? {}),
                person: { ...(rosterEntry?.person ?? {}), ...(boxEntry?.person ?? {}) },
                position: boxEntry?.position ?? rosterEntry?.position,
                rosterPosition: rosterEntry?.position?.abbreviation,
                teamId
            };
        });
    };

    const FEATURED_AWARD_DEFINITIONS = Object.freeze([
        { id: "ALPOW", label: "週間MVP", league: "AL", period: "week" },
        { id: "NLPOW", label: "週間MVP", league: "NL", period: "week" },
        { id: "ALPOM", label: "月間最優秀選手", league: "AL", period: "month" },
        { id: "NLPOM", label: "月間最優秀選手", league: "NL", period: "month" },
        { id: "ALPITOM", label: "月間最優秀投手", league: "AL", period: "month" },
        { id: "NLPITOM", label: "月間最優秀投手", league: "NL", period: "month" },
        { id: "ALROM", label: "月間最優秀新人", league: "AL", period: "month" },
        { id: "NLROM", label: "月間最優秀新人", league: "NL", period: "month" }
    ]);

    const getPreviousMonthKey = (date) => {
        const value = parseMlbDate(date);
        if (!value) return "";
        value.setUTCMonth(value.getUTCMonth() - 1);
        return value.toISOString().slice(0, 7);
    };

    const findFeaturedAwardArticle = (definition, award, awardDate, targetDate) => {
        const playerId = Number(award?.player?.id);
        const latestAllowedDate = shiftDate(awardDate, definition.period === "week" ? 3 : 7);
        return (window.MLB_LATEST_NEWS ?? [])
            .filter((article) => {
                const publicationDate = String(article?.contentDate ?? "").slice(0, 10);
                if (!publicationDate || publicationDate <= awardDate || publicationDate >= targetDate ||
                    publicationDate > latestAllowedDate) return false;
                const taxonomy = article?.taxonomy ?? [];
                if (definition.period === "week") {
                    return taxonomy.includes("player-of-the-week") &&
                        (article?.playerIds ?? []).some((id) => Number(id) === playerId);
                }
                return taxonomy.includes("player-of-the-month") ||
                    /monthly-awards/i.test(String(article?.slug ?? ""));
            })
            .sort((left, right) =>
                String(left.contentDate).localeCompare(String(right.contentDate))
            )[0] ?? null;
    };

    const getRecentFeaturedAwards = async (date) => {
        const season = Number(date.slice(0, 4));
        const previousMonthKey = getPreviousMonthKey(date);
        const notesByPlayer = new Map();
        const results = await Promise.all(FEATURED_AWARD_DEFINITIONS.map(async (definition) => {
            const payload = await fetchJson(
                `${API_ROOT}/v1/awards/${definition.id}/recipients?season=${season}`,
                `pregame:featured-award:${definition.id}:${season}`
            ).catch(() => null);
            const announced = (payload?.awards ?? []).filter((award) => {
                const awardDate = String(award?.date ?? "").slice(0, 10);
                return awardDate && awardDate < date;
            });
            const latestDate = announced.reduce(
                (latest, award) => String(award?.date ?? "").slice(0, 10) > latest
                    ? String(award.date).slice(0, 10)
                    : latest,
                ""
            );
            if (!latestDate) return [];
            const isCurrentPeriod = definition.period === "week"
                ? latestDate >= shiftDate(date, -7)
                : latestDate.slice(0, 7) === previousMonthKey;
            return isCurrentPeriod
                ? announced
                    .filter((award) => String(award?.date ?? "").slice(0, 10) === latestDate)
                    .map((award) => ({
                        definition,
                        award,
                        awardDate: latestDate,
                        article: findFeaturedAwardArticle(definition, award, latestDate, date)
                    }))
                    .filter((entry) => entry.article)
                : [];
        }));
        results.flat().forEach(({ definition, award, awardDate, article }) => {
            const playerId = Number(award?.player?.id);
            if (!playerId) return;
            const periodLabel = definition.period === "month"
                ? `${Number(awardDate.slice(5, 7))}月 ${definition.label}（${definition.league}）`
                : `${definition.label}（${definition.league}・${compactDate(awardDate)}）`;
            const notes = notesByPlayer.get(playerId) ?? [];
            if (!notes.some((note) => note.text === periodLabel)) {
                notes.push({
                    text: periodLabel,
                    href: article.url,
                    featuredAward: true,
                    awardPeriod: definition.period
                });
            }
            notesByPlayer.set(playerId, notes);
        });
        return notesByPlayer;
    };

    const LEAGUE_TOP_FIVE_DEFINITIONS = Object.freeze({
        hitting: Object.freeze({
            hits: { label: "安打", format: (value) => `${value}本` },
            homeRuns: { label: "本塁打", format: (value) => `${value}本` },
            runsBattedIn: { label: "打点", format: (value) => String(value) },
            battingAverage: { label: "打率", format: (value) => String(value) },
            stolenBases: { label: "盗塁", format: (value) => String(value) },
            onBasePlusSlugging: { label: "OPS", format: (value) => String(value) }
        }),
        pitching: Object.freeze({
            wins: { label: "勝利", format: (value) => `${value}勝` },
            earnedRunAverage: { label: "防御率", format: (value) => String(value) },
            strikeouts: { label: "奪三振", format: (value) => String(value) },
            saves: { label: "セーブ", format: (value) => String(value) },
            gamesPlayed: { label: "登板", format: (value) => `${value}試合` }
        })
    });
    const SEASON_TITLE_LABELS = Object.freeze({
        hits: "最多安打",
        homeRuns: "本塁打王",
        runsBattedIn: "打点王",
        battingAverage: "首位打者",
        stolenBases: "盗塁王",
        wins: "最多勝",
        earnedRunAverage: "最優秀防御率",
        strikeouts: "最多奪三振",
        saves: "最多セーブ"
    });
    const PREGAME_LEADER_GAP_CATEGORIES = Object.freeze([
        "homeRuns",
        "battingAverage",
        "wins",
        "earnedRunAverage",
        "strikeouts"
    ]);
    const PETE_ALONSO_ID = 624413;
    const PETE_ALONSO_BOTH_LEAGUES_RBI_ARTICLE =
        "https://www.mlb.com/news/pete-alonso-lead-both-leagues-in-rbis";
    const LUIS_ARRAEZ_ID = 650333;
    const LUIS_ARRAEZ_FOUR_TEAM_BATTING_TITLE_ARTICLE =
        "https://www.si.com/mlb/phillies/onsi/luis-arraez-can-make-mlb-history-winning-batting-title-with-phillies";
    const MATT_OLSON_ID = 621566;
    const MATT_OLSON_CONSECUTIVE_GAMES_START = "2021-05-02";
    const CONSECUTIVE_GAMES_AHEAD_OF_OLSON = Object.freeze([
        2632, 2130, 1307, 1207, 1152, 1117, 1103
    ]);
    const BASEBALL_REFERENCE_CONSECUTIVE_GAMES_LEADERS =
        "https://www.baseball-reference.com/bullpen/Consecutive_Games_Played";

    const getLeagueTopFiveNotes = async (date, titleHoldersOnly = false) => {
        const season = Number(String(date).slice(0, 4));
        const endDate = previousDate(date);
        const notesByPlayer = new Map();
        if (!Number.isFinite(season) || endDate < `${season}-01-01`) return notesByPlayer;

        const requests = [
            { league: "AL", leagueId: 103 },
            { league: "NL", leagueId: 104 }
        ].flatMap(({ league, leagueId }) =>
            Object.entries(LEAGUE_TOP_FIVE_DEFINITIONS).map(async ([group, definitions]) => {
                const params = new URLSearchParams({
                    leaderCategories: Object.keys(definitions).join(","),
                    statGroup: group,
                    statType: "byDateRange",
                    sportId: "1",
                    leagueId: String(leagueId),
                    gameType: "R",
                    startDate: `${season}-01-01`,
                    endDate,
                    limit: "10"
                });
                const payload = await fetchJson(
                    `${API_ROOT}/v1/stats/leaders?${params}`,
                    `pregame:league-top-five:${leagueId}:${group}:${endDate}`
                ).catch(() => null);
                return (payload?.leagueLeaders ?? []).flatMap((category) => {
                    const categoryName = String(category?.leaderCategory ?? "");
                    const definition = definitions[categoryName];
                    if (!definition) return [];
                    const leaders = category?.leaders ?? [];
                    const valueCounts = new Map();
                    leaders.forEach((leader) => {
                        const value = String(leader?.value ?? "");
                        valueCounts.set(value, (valueCounts.get(value) ?? 0) + 1);
                    });
                    return leaders
                        .filter((leader) => Number(leader?.rank) >= 1 && Number(leader.rank) <= 5)
                        .map((leader) => {
                            const playerId = Number(leader?.person?.id);
                            const titleLabel = SEASON_TITLE_LABELS[categoryName];
                            if (titleHoldersOnly) {
                                if (Number(leader?.rank) !== 1 || !titleLabel) return null;
                                return {
                                    playerId,
                                    group,
                                    category: categoryName,
                                    text: `${season}年 ${league}${titleLabel}` +
                                        `（${definition.format(leader.value)}）`,
                                    titleHolder: true
                                };
                            }
                            const runnerUp = leaders.find((entry) =>
                                Number(entry?.rank) === 2
                            );
                            if (season === 2026 && league === "AL" &&
                                categoryName === "runsBattedIn" &&
                                playerId === PETE_ALONSO_ID && Number(leader?.rank) === 1) {
                                const lead = Number(leader?.value) - Number(runnerUp?.value);
                                const runnerUpLabel = runnerUp
                                    ? `${teamCode(runnerUp?.team)} ${playerName(runnerUp?.person)}`
                                    : "2位選手";
                                return {
                                    playerId,
                                    group,
                                    category: categoryName,
                                    text: `現在${leader.value}打点　` +
                                        `史上初の両リーグ打点王の可能性あり` +
                                        (Number.isFinite(lead)
                                            ? `（2位${runnerUpLabel}と${lead}差）`
                                            : ""),
                                    href: PETE_ALONSO_BOTH_LEAGUES_RBI_ARTICLE,
                                    bothLeaguesRbiChase: true
                                };
                            }
                            if (Number(leader?.rank) === 1 && runnerUp &&
                                PREGAME_LEADER_GAP_CATEGORIES.includes(categoryName)) {
                                const leaderNumber = Number(leader?.value);
                                const runnerUpNumber = Number(runnerUp?.value);
                                const lead = categoryName === "earnedRunAverage"
                                    ? runnerUpNumber - leaderNumber
                                    : leaderNumber - runnerUpNumber;
                                const runnerUpLabel =
                                    `${teamCode(runnerUp?.team)} ${playerName(runnerUp?.person)}`;
                                const leaderValue = {
                                    homeRuns: `${leader.value}HR`,
                                    battingAverage: `打率${leader.value}`,
                                    wins: `${leader.value}勝`,
                                    earnedRunAverage: `防御率${leader.value}`,
                                    strikeouts: `${leader.value}奪三振`
                                }[categoryName];
                                const leadValue = {
                                    homeRuns: `${lead}本`,
                                    battingAverage: `${Math.round(lead * 1000)}厘`,
                                    wins: `${lead}勝`,
                                    earnedRunAverage: lead.toFixed(2),
                                    strikeouts: `${lead}奪三振`
                                }[categoryName];
                                const isArraezBattingLeader = categoryName === "battingAverage" &&
                                    playerId === LUIS_ARRAEZ_ID;
                                return {
                                    playerId,
                                    group,
                                    category: categoryName,
                                    text: isArraezBattingLeader
                                        ? `${leaderValue}（${league}1位　` +
                                            `獲得すれば4球団での首位打者はMLB史上初）　` +
                                            `2位${runnerUpLabel}と${leadValue}差`
                                        : `${leaderValue}　2位${runnerUpLabel}と${leadValue}差`,
                                    href: isArraezBattingLeader
                                        ? LUIS_ARRAEZ_FOUR_TEAM_BATTING_TITLE_ARTICLE
                                        : undefined,
                                    leaderGap: true
                                };
                            }
                            const isArraezBattingLeader = categoryName === "battingAverage" &&
                                playerId === LUIS_ARRAEZ_ID && Number(leader?.rank) === 1;
                            return {
                                playerId,
                                group,
                                category: categoryName,
                                text: `${definition.label}${definition.format(leader.value)}` +
                                    `（${league}${Number(leader.rank)}位` +
                                    `${(valueCounts.get(String(leader.value)) ?? 0) > 1 ? "タイ" : ""}` +
                                    `${isArraezBattingLeader
                                        ? "　獲得すれば4球団での首位打者はMLB史上初"
                                        : ""}）`,
                                href: isArraezBattingLeader
                                    ? LUIS_ARRAEZ_FOUR_TEAM_BATTING_TITLE_ARTICLE
                                    : undefined
                            };
                        }).filter(Boolean);
                });
            })
        );
        (await Promise.all(requests)).flat().forEach((note) => {
            if (!Number.isFinite(note.playerId)) return;
            const notes = notesByPlayer.get(note.playerId) ?? [];
            notes.push({ ...note, leagueRanking: true });
            notesByPlayer.set(note.playerId, notes);
        });
        return notesByPlayer;
    };

    const getPostseasonPerformanceNote = (profile, groups, href, postseasonStats) => {
        const candidates = [];
        if (groups.includes("hitting")) {
            const current = postseasonStats?.get("hitting:current");
            const hasCurrent = current?.plateAppearances >= 1;
            if (hasCurrent) {
                candidates.push({
                    text: `今季ポストシーズン　打率${current.avg}　` +
                        `${current.homeRuns}本塁打　${current.rbi}打点　OPS${current.ops}`,
                    score: 120
                });
            }
            const stats = postseasonStats?.get("hitting");
            if (stats && !hasCurrent) {
                const ops = Number(stats.ops);
                const qualifies = (stats.plateAppearances >= 40 && ops >= 0.850) ||
                    stats.homeRuns >= 8 || stats.rbi >= 20;
                if (qualifies) {
                    candidates.push({
                        text: `ポストシーズン通算　打率${stats.avg}　` +
                            `${stats.homeRuns}本塁打　${stats.rbi}打点　OPS${stats.ops}`,
                        score: 60 + Math.max(0, Math.round((ops - 0.800) * 100)) +
                            stats.homeRuns + Math.floor(stats.rbi / 4)
                    });
                }
            }
            const previous = postseasonStats?.get("hitting:previous");
            if (previous && !hasCurrent) {
                const ops = Number(previous.ops);
                const explosive = previous.plateAppearances >= 12 && (
                    ops >= 1.000 || Number(previous.avg) >= 0.350 ||
                    previous.homeRuns >= 3 || previous.rbi >= 8
                );
                if (explosive) {
                    candidates.push({
                        text: `昨季ポストシーズン　打率${previous.avg}　` +
                            `${previous.homeRuns}本塁打　${previous.rbi}打点　OPS${previous.ops}`,
                        score: 90 + Math.max(0, Math.round((ops - 0.900) * 100)) +
                            previous.homeRuns * 2 + previous.rbi
                    });
                }
            }
        }
        if (groups.includes("pitching")) {
            const current = postseasonStats?.get("pitching:current");
            const hasCurrent = current?.pitches >= 1;
            if (hasCurrent) {
                const saveText = current.saves ? `　${current.saves}セーブ` : "";
                candidates.push({
                    text: `今季ポストシーズン　${current.wins}勝${current.losses}敗` +
                        `${saveText}　防御率${current.era}　${current.strikeOuts}奪三振`,
                    score: 120
                });
            }
            const stats = postseasonStats?.get("pitching");
            if (stats && !hasCurrent) {
                const era = Number(stats.era);
                const starterQualified = stats.outs >= 75 && Number.isFinite(era) && era <= 3.50;
                const relieverQualified = stats.outs >= 45 && Number.isFinite(era) && era <= 2.50;
                const volumeQualified = Number.isFinite(era) && era <= 4.00 &&
                    (stats.wins >= 4 || stats.strikeOuts >= 40);
                const closerQualified = Number.isFinite(era) && era <= 3.50 && stats.saves >= 5;
                const qualifies = starterQualified || relieverQualified ||
                    volumeQualified || closerQualified;
                if (qualifies) {
                    const saveText = stats.saves ? `　${stats.saves}セーブ` : "";
                    candidates.push({
                        text: `ポストシーズン通算　${stats.wins}勝${stats.losses}敗` +
                            `${saveText}　防御率${stats.era}　${stats.strikeOuts}奪三振`,
                        score: 60 + stats.wins * 3 + stats.saves * 2 +
                            Math.floor(stats.strikeOuts / 10) +
                            (Number.isFinite(era) ? Math.max(0, Math.round(4 - era)) : 0)
                    });
                }
            }
            const previous = postseasonStats?.get("pitching:previous");
            if (previous && !hasCurrent) {
                const era = Number(previous.era);
                const dominant = Number.isFinite(era) && (
                    (previous.outs >= 18 && era <= 1.50) ||
                    (previous.wins >= 2 && era <= 3.00) ||
                    (previous.saves >= 3 && era <= 2.00) ||
                    (previous.strikeOuts >= 15 && era <= 3.00)
                );
                if (dominant) {
                    const saveText = previous.saves ? `　${previous.saves}セーブ` : "";
                    candidates.push({
                        text: `昨季ポストシーズン　${previous.wins}勝${previous.losses}敗` +
                            `${saveText}　防御率${previous.era}　${previous.strikeOuts}奪三振`,
                        score: 90 + previous.wins * 4 + previous.saves * 3 +
                            Math.floor(previous.strikeOuts / 3) +
                            Math.max(0, Math.round((3 - era) * 3))
                    });
                }
            }
        }
        if (!candidates.length) return null;
        const best = candidates.sort((left, right) => right.score - left.score)[0];
        return { ...best, href, postseasonPerformance: true };
    };

    const getFeaturedPlayerData = async (
        entry,
        date,
        awardNotesByPlayer = new Map(),
        leagueRankingNotesByPlayer = new Map(),
        isPostseason = false,
        postseasonStatsByPlayer = new Map()
    ) => {
        const MLB_SINGLE_SEASON_BATTER_STRIKEOUT_RECORD = 223;
        const MLB_SINGLE_SEASON_BATTER_STRIKEOUT_RECORD_URL =
            "https://www.mlb.com/news/swing-and-miss-ks-part-and-parcel-of-game/c-123689560";
        const playerId = Number(entry?.person?.id);
        const season = Number(date.slice(0, 4));
        if (!playerId) return { entry, notes: [], importance: 0 };
        const profile = await fetchJson(
            `${API_ROOT}/v1/people/${playerId}?hydrate=xrefId`,
            `pregame:featured-profile-xref:${playerId}`
        ).then((payload) => payload?.people?.[0] ?? entry.person).catch(() => entry.person);
        const primaryType = String(profile?.primaryPosition?.type ?? "").toLowerCase();
        const primaryAbbreviation = String(profile?.primaryPosition?.abbreviation ?? "").toUpperCase();
        const isTwoWay = primaryType.includes("two-way") || primaryAbbreviation === "TWP";
        const isPitcher = primaryType === "pitcher" || primaryAbbreviation === "P";
        const groups = isTwoWay ? ["hitting", "pitching"] : [isPitcher ? "pitching" : "hitting"];
        const [hittingLogs, pitchingLogs, ...careers] = await Promise.all([
            groups.includes("hitting")
                ? getPlayerGameLog(playerId, season, "hitting").catch(() => [])
                : Promise.resolve([]),
            groups.includes("pitching")
                ? getPlayerGameLog(playerId, season, "pitching").catch(() => [])
                : Promise.resolve([]),
            ...groups.map((group) => getPlayerCareer(profile, group, previousDate(date)).catch(() => null))
        ]);
        const priorHittingLogs = hittingLogs.filter((split) => String(split?.date ?? "") < date);
        const postseasonPlayerStats = postseasonStatsByPlayer.get(playerId);
        const currentPostseasonHittingLogs = postseasonPlayerStats?.get("hitting:currentLogs") ?? [];
        const currentPostseasonPitchingLogs = postseasonPlayerStats?.get("pitching:currentLogs") ?? [];
        const previousRegularSeasonGame = [...priorHittingLogs]
            .filter((split) => {
                const stat = split?.stat ?? {};
                return statNumber(stat.plateAppearances) > 0 || statNumber(stat.atBats) > 0;
            })
            .sort((a, b) => String(b?.date ?? "").localeCompare(String(a?.date ?? "")))[0];
        const previousPostseasonGame = [...currentPostseasonHittingLogs]
            .filter((split) => {
                const stat = split?.stat ?? {};
                return String(split?.date ?? "") < date &&
                    (statNumber(stat.plateAppearances) > 0 || statNumber(stat.atBats) > 0);
            })
            .sort((a, b) => String(b?.date ?? "").localeCompare(String(a?.date ?? "")))[0];
        const previousGame = isPostseason
            ? previousPostseasonGame
            : previousRegularSeasonGame;
        const currentPostseasonSeriesLogs = [];
        if (isPostseason && previousPostseasonGame) {
            const latestOpponentId = Number(previousPostseasonGame?.opponent?.id);
            const sortedPostseasonLogs = [...currentPostseasonHittingLogs]
                .filter((split) => String(split?.date ?? "") < date)
                .sort((a, b) => String(b?.date ?? "").localeCompare(String(a?.date ?? "")));
            for (const split of sortedPostseasonLogs) {
                if (Number(split?.opponent?.id) !== latestOpponentId) {
                    if (currentPostseasonSeriesLogs.length) break;
                    continue;
                }
                currentPostseasonSeriesLogs.push(split);
            }
        }
        const notes = [];
        let importance = 0;
        const officialPlayerStatsUrl = (group, view) => {
            const url = new URL(`https://www.mlb.com/player/${playerId}`);
            url.searchParams.set(
                "stats",
                `${view}-r-${group === "pitching" ? "pitching" : "hitting"}-mlb`
            );
            if (view === "gamelogs") url.searchParams.set("year", String(season));
            return url.toString();
        };
        if (isPostseason) {
            const postseasonNote = getPostseasonPerformanceNote(
                profile,
                groups,
                `https://www.mlb.com/player/${playerId}`,
                postseasonStatsByPlayer.get(playerId)
            );
            if (postseasonNote) {
                notes.push(postseasonNote);
                importance += postseasonNote.score;
            }
        }
        const leagueRankingNotes = (leagueRankingNotesByPlayer.get(playerId) ?? [])
            .filter((note) => groups.includes(note.group))
            .map((note) => ({
                ...note,
                href: note.href || officialPlayerStatsUrl(note.group, "season")
            }));
        notes.push(...leagueRankingNotes);
        importance += leagueRankingNotes.reduce(
            (total, note) => total + (note.titleHolder ? 100 : 25),
            0
        );
        if (isPostseason && groups.includes("hitting")) {
            const seasonTotals = priorHittingLogs.reduce((total, split) => {
                total.homeRuns += statNumber(split?.stat?.homeRuns);
                total.stolenBases += statNumber(split?.stat?.stolenBases);
                return total;
            }, { homeRuns: 0, stolenBases: 0 });
            if (seasonTotals.homeRuns >= 40 && seasonTotals.stolenBases >= 40) {
                notes.push({
                    text: "40本塁打40盗塁",
                    href: officialPlayerStatsUrl("hitting", "season"),
                    seasonHistoricAchievement: true
                });
                importance += 110;
            }
        }
        if (season === 2026 && playerId === MATT_OLSON_ID && groups.includes("hitting")) {
            const consecutiveGameLogs = await getPlayerCareerGameLog(
                profile,
                date,
                "hitting"
            ).catch(() => []);
            const consecutiveGames = new Set(consecutiveGameLogs
                .filter((split) =>
                    String(split?.date ?? "") >= MATT_OLSON_CONSECUTIVE_GAMES_START &&
                    String(split?.date ?? "") < date &&
                    statNumber(split?.stat?.gamesPlayed) > 0
                )
                .map((split) => Number(split?.game?.gamePk))
                .filter(Number.isFinite)).size;
            if (consecutiveGames > 0) {
                const allTimeRank = CONSECUTIVE_GAMES_AHEAD_OF_OLSON
                    .filter((games) => games > consecutiveGames).length + 1;
                notes.push({
                    text: `${consecutiveGames}試合連続出場` +
                        `（現役MLB1位　歴代${allTimeRank}位）`,
                    href: BASEBALL_REFERENCE_CONSECUTIVE_GAMES_LEADERS,
                    sourceName: "Baseball-Reference",
                    consecutiveGamesLeader: true
                });
                importance += 30;
            }
        }
        if (currentPostseasonSeriesLogs.length) {
            const seriesStats = currentPostseasonSeriesLogs.reduce((total, split) => {
                const stat = split?.stat ?? {};
                total.atBats += statNumber(stat.atBats);
                total.hits += statNumber(stat.hits);
                total.homeRuns += statNumber(stat.homeRuns);
                total.rbi += statNumber(stat.rbi);
                total.stolenBases += statNumber(stat.stolenBases);
                if (split?.game?.gamePk) total.games.add(Number(split.game.gamePk));
                return total;
            }, { atBats: 0, hits: 0, homeRuns: 0, rbi: 0, stolenBases: 0, games: new Set() });
            if (seriesStats.hits >= 2 || seriesStats.rbi >= 2 ||
                seriesStats.homeRuns >= 1 || seriesStats.stolenBases >= 1) {
                const latestSeriesGame = currentPostseasonSeriesLogs[0];
                const gameCount = seriesStats.games.size || currentPostseasonSeriesLogs.length;
                const average = seriesStats.atBats
                    ? formatAverage(seriesStats.hits / seriesStats.atBats)
                    : ".000";
                const extras = [
                    seriesStats.stolenBases ? `${seriesStats.stolenBases}盗塁` : ""
                ].filter(Boolean).join("　");
                notes.push({
                    text: `今シリーズ ${gameCount}試合 打率${average}　` +
                        `${seriesStats.homeRuns}本塁打　${seriesStats.rbi}打点` +
                        (extras ? `　${extras}` : ""),
                    href: latestSeriesGame?.game?.gamePk
                        ? `https://www.mlb.com/gameday/${latestSeriesGame.game.gamePk}/final`
                        : `https://www.mlb.com/player/${playerId}`,
                    postseasonSeriesPerformance: true
                });
                importance += seriesStats.hits + seriesStats.rbi +
                    seriesStats.homeRuns * 3 + seriesStats.stolenBases;
            }
        }
        if (previousGame) {
            const stat = previousGame.stat ?? {};
            const hits = statNumber(stat.hits);
            const rbi = statNumber(stat.rbi);
            const homeRuns = statNumber(stat.homeRuns);
            const stolenBases = statNumber(stat.stolenBases);
            if (hits >= 2 || rbi >= 2 || homeRuns >= 1 || stolenBases >= 1) {
                const isYesterday = String(previousGame.date) === previousDate(date);
                const extras = [
                    homeRuns ? `${homeRuns}本塁打` : "",
                    stolenBases ? `${stolenBases}盗塁` : ""
                ].filter(Boolean).join("　");
                notes.push({
                    text: `${isYesterday ? "昨日" : "前戦"}${isPostseason ? "PS" : ""}` +
                        `（${compactDate(previousGame.date)} vs. ` +
                        `${teamCode(previousGame.opponent)}）` +
                        `${statNumber(stat.atBats)}打数${hits}安打${rbi}打点` +
                        (extras ? `　${extras}` : ""),
                    href: previousGame?.game?.gamePk
                        ? `https://www.mlb.com/gameday/${previousGame.game.gamePk}/final`
                        : officialPlayerStatsUrl("hitting", "gamelogs"),
                    postseasonRecentPerformance: isPostseason
                });
                importance += hits + rbi + homeRuns * 2 + stolenBases;
            }
        }
        const featuredAwardNotes = awardNotesByPlayer.get(playerId) ?? [];
        const hitlessPlateAppearances = groups.includes("hitting")
            ? await getTrailingHitlessPlateAppearances(priorHittingLogs, playerId)
            : null;
        if (hitlessPlateAppearances) {
            notes.push({
                text: `${hitlessPlateAppearances.count}打席連続無安打` +
                    (hitlessPlateAppearances.startDate
                        ? `（${compactDate(hitlessPlateAppearances.startDate)}〜）`
                        : ""),
                href: officialPlayerStatsUrl("hitting", "gamelogs"),
                hitlessPlateAppearances: true
            });
            importance += hitlessPlateAppearances.count;
        }
        if (groups.includes("hitting")) {
            const seasonStrikeouts = priorHittingLogs.reduce(
                (total, split) => total + statNumber(split?.stat?.strikeOuts),
                0
            );
            const strikeoutsRemaining = MLB_SINGLE_SEASON_BATTER_STRIKEOUT_RECORD -
                seasonStrikeouts;
            if (strikeoutsRemaining >= 1 && strikeoutsRemaining <= 15) {
                notes.push({
                    text: `シーズン三振ワースト${MLB_SINGLE_SEASON_BATTER_STRIKEOUT_RECORD}` +
                        `まであと${strikeoutsRemaining}`,
                    href: MLB_SINGLE_SEASON_BATTER_STRIKEOUT_RECORD_URL,
                    seasonStrikeoutRecord: true
                });
                importance += 20;
            }
        }
        notes.push(...featuredAwardNotes);
        importance += featuredAwardNotes.reduce(
            (total, note) => total + (note.awardPeriod === "month" ? 12 : 8),
            0
        );
        const franchiseRecordsUrl = getOfficialFranchiseRecordsUrl(entry?.teamId);
        const franchiseLeaders = await getFranchiseLeaders(entry?.teamId);
        const franchiseNotes = [];
        for (const group of groups) {
            const playerLeaders = franchiseLeaders.filter((leader) =>
                leader.group === group && leader.playerId === playerId
            );
            if (!playerLeaders.length) continue;
            const pregameStats = await getPlayerFranchiseStatsBeforeDate(
                profile,
                entry?.teamId,
                group,
                date
            );
            if (!pregameStats) continue;
            playerLeaders.forEach((officialPlayerLeader) => {
                const field = FRANCHISE_RECORD_FIELDS[officialPlayerLeader.category];
                const total = statNumber(pregameStats?.[field]);
                const categoryLeaders = franchiseLeaders
                    .filter((leader) =>
                        leader.group === group &&
                        leader.category === officialPlayerLeader.category &&
                        leader.playerId !== playerId
                    )
                    .sort((left, right) => right.value - left.value);
                const pregameRank = categoryLeaders.filter((leader) =>
                    leader.value > total
                ).length + 1;
                if (pregameRank > 15) return;

                const nextLeader = pregameRank > 1
                    ? categoryLeaders[pregameRank - 2]
                    : null;
                const remaining = nextLeader ? nextLeader.value + 1 - total : 0;
                const countdownLimit = officialPlayerLeader.category === "strikeouts" ? 10 : 5;
                const showCountdown = remaining >= 1 && remaining <= countdownLimit;
                if (!showCountdown) return;
                franchiseNotes.push({
                    text: `球団歴代${officialPlayerLeader.label}${pregameRank - 1}位` +
                        `（${nextLeader.value}）まであと${remaining}`,
                    href: franchiseRecordsUrl,
                    franchiseRecord: true
                });
            });
        }
        notes.push(...franchiseNotes);
        importance += franchiseNotes.length * 15;
        const streaks = getHittingStreaks(
            isPostseason
                ? [...priorHittingLogs, ...currentPostseasonHittingLogs]
                : priorHittingLogs
        );
        const hittingGameLogUrl = officialPlayerStatsUrl("hitting", "gamelogs");
        if (streaks.hits.count >= 3) {
            notes.push({
                text: formatHittingStreak(streaks.hits, "安打"),
                href: hittingGameLogUrl,
                postseasonCarryoverStreak: isPostseason
            });
        }
        if (streaks.onBase.count >= 5) {
            notes.push({
                text: formatHittingStreak(streaks.onBase, "出塁"),
                href: hittingGameLogUrl,
                postseasonCarryoverStreak: isPostseason
            });
        }
        if (streaks.rbi.count >= 3) {
            notes.push({
                text: formatHittingStreak(streaks.rbi, "打点"),
                href: hittingGameLogUrl,
                postseasonCarryoverStreak: isPostseason
            });
        }
        importance += streaks.onBase.count >= 5 ? streaks.onBase.count : 0;
        importance += streaks.rbi.count >= 3 ? streaks.rbi.count : 0;
        importance += streaks.hits.count >= 3 ? streaks.hits.count : 0;
        const targetMonth = date.slice(0, 7);
        const monthlyHitting = priorHittingLogs
            .filter((split) => String(split?.date ?? "").slice(0, 7) === targetMonth)
            .reduce((totals, split) => {
                const stat = split?.stat ?? {};
                totals.plateAppearances += statNumber(stat.plateAppearances);
                totals.atBats += statNumber(stat.atBats);
                totals.hits += statNumber(stat.hits);
                return totals;
            }, { plateAppearances: 0, atBats: 0, hits: 0 });
        const monthlyAverage = monthlyHitting.atBats
            ? monthlyHitting.hits / monthlyHitting.atBats
            : 0;
        if (monthlyHitting.plateAppearances >= 20 && monthlyAverage >= 0.300) {
            notes.push({
                text: `${Number(date.slice(5, 7))}月 打率${formatAverage(monthlyAverage)}` +
                    `（${monthlyHitting.atBats}打数${monthlyHitting.hits}安打）`,
                href: hittingGameLogUrl,
                monthlyAverage: true
            });
        }
        groups.forEach((group, index) => {
            const milestoneNotes = remainingMilestones(careers[index], group);
            notes.push(...milestoneNotes.map((text) => ({
                text,
                href: officialPlayerStatsUrl(group, "career")
            })));
            importance += milestoneNotes.length * 10;
        });
        const pitchingIndex = groups.indexOf("pitching");
        if (pitchingIndex >= 0) {
            const priorPitchingLogs = pitchingLogs.filter((split) => String(split?.date ?? "") < date);
            const scorelessStreak = getPitchingScorelessStreak(
                isPostseason
                    ? [...priorPitchingLogs, ...currentPostseasonPitchingLogs]
                    : priorPitchingLogs
            );
            if (scorelessStreak) {
                notes.push({
                    text: scorelessStreak.text,
                    href: getBaseballReferencePitchingGameLogUrl(profile, season) ||
                        officialPlayerStatsUrl("pitching", "gamelogs"),
                    postseasonCarryoverStreak: isPostseason
                });
                importance += scorelessStreak.value;
            }
            const allTimeStrikeoutNote = await getAllTimeStrikeoutCountdown(
                careers[pitchingIndex],
                playerId
            );
            if (allTimeStrikeoutNote) {
                notes.push({
                    text: allTimeStrikeoutNote,
                    href: officialPlayerStatsUrl("pitching", "career")
                });
                importance += 10;
            }
        }
        return { entry: { ...entry, person: profile }, notes, importance };
    };

    const createFeaturedPlayerRow = (featured) => {
        const entry = featured.entry;
        const row = el("li");
        row.classList.add("pregame-featured-player");
        const link = el("a", "pregame-player-link", playerName(entry?.person));
        link.href = `https://www.mlb.com/player/${entry?.person?.id}`;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        row.append(link);
        const monthlyAverageNote = featured.notes.find((note) => note.monthlyAverage);
        const featuredAwardNotes = featured.notes.filter((note) => note.featuredAward);
        const leagueRankingNotes = featured.notes.filter((note) => note.leagueRanking);
        const displayedNotes = featured.notes
            .filter((note) => !note.monthlyAverage && !note.featuredAward && !note.leagueRanking)
            .slice(0, 3);
        displayedNotes.unshift(...leagueRankingNotes);
        displayedNotes.push(...featuredAwardNotes);
        if (monthlyAverageNote) displayedNotes.push(monthlyAverageNote);
        displayedNotes.forEach((note) => {
            const noteLink = el("a", "pregame-featured-note", note.text);
            if (note.titleHolder) {
                noteLink.classList.add("pregame-featured-note-season-title");
            }
            if (note.postseasonPerformance || note.postseasonRecentPerformance ||
                note.postseasonSeriesPerformance) {
                noteLink.classList.add("pregame-featured-note-postseason");
            }
            const statheadUrl = /自己最長(?:更新|タイ|.+まであと\d+)/.test(String(note.text ?? ""))
                ? window.MLBStatheadLinks?.playerStreakFinderUrl(entry?.person?.id)
                : "";
            noteLink.href = statheadUrl || note.href;
            noteLink.target = "_blank";
            noteLink.rel = "noopener noreferrer";
            noteLink.setAttribute(
                "aria-label",
                statheadUrl
                    ? `${playerName(entry?.person)}のStathead選手別ストリーク検索を開く`
                    : `${playerName(entry?.person)}：${note.text}の` +
                        `${note.sourceName || "MLB公式"}情報を開く`
            );
            row.append(noteLink);
        });
        return row;
    };

    const getProbablePitcher = (game, feed, side) => {
        const probable = game?.teams?.[side]?.probablePitcher ?? feed?.gameData?.probablePitchers?.[side];
        if (probable?.id) return probable;
        const boxTeam = feed?.liveData?.boxscore?.teams?.[side];
        const firstPitcherId = Number(boxTeam?.pitchers?.[0]);
        return firstPitcherId ? getPlayerFromFeed(feed, firstPitcherId) : null;
    };

    const getStartingPitcherData = async (pitcher, date, opponent, venue, isPostseason = false) => {
        if (!pitcher?.id) return null;
        const season = Number(date.slice(0, 4));
        const [seasonStats, profile] = await Promise.all([
            getPlayerSeasonStatsBeforeDate(pitcher.id, season, "pitching", date),
            fetchJson(
                `${API_ROOT}/v1/people/${pitcher.id}?hydrate=xrefId`,
                `pregame:starter-profile-xref:${pitcher.id}`
            ).then((payload) => payload?.people?.[0] ?? pitcher)
        ]);
        const [careerLogs, venueHistory, postseasonCareerStats, currentPostseasonLogs] = await Promise.all([
            getPlayerCareerGameLog(profile, date, "pitching").catch(() => []),
            getPitcherVenueHistory(profile, date, venue).catch(() => null),
            isPostseason
                ? getPitcherPostseasonCareerStats(profile, date)
                : Promise.resolve(null),
            isPostseason
                ? getPlayerPostseasonGameLog(profile.id, season, "pitching", date).catch(() => [])
                : Promise.resolve([])
        ]);
        if (Number(profile?.id) === 434378 && date === "2026-09-26" && venueHistory) {
            venueHistory.notes.unshift({
                tone: "positive",
                text: "現役最後の登板",
                gameHighlight: true,
                href: "https://www.mlb.com/tigers/news/" +
                    "justin-verlander-honored-by-tigers-teammates-before-final-start-of-career"
            });
        }
        const priorPostseasonAppearances = currentPostseasonLogs
            .filter((split) => String(split?.date ?? "") < date && statNumber(split?.stat?.gamesPlayed) > 0)
            .sort((a, b) =>
                String(b?.date ?? "").localeCompare(String(a?.date ?? "")) ||
                statNumber(b?.game?.gamePk) - statNumber(a?.game?.gamePk)
            );
        const recentAppearancesArePostseason = Boolean(
            isPostseason && priorPostseasonAppearances.length
        );
        const recentAppearanceSource = recentAppearancesArePostseason
            ? priorPostseasonAppearances
            : careerLogs
                .filter((split) =>
                    String(split?.date ?? "") < date && statNumber(split?.stat?.gamesPlayed) > 0
                )
                .sort((a, b) =>
                    String(b?.date ?? "").localeCompare(String(a?.date ?? "")) ||
                    statNumber(b?.game?.gamePk) - statNumber(a?.game?.gamePk)
                );
        const recentAppearances = recentAppearanceSource
            .slice(0, 3);
        const opponentLogs = careerLogs.filter((split) =>
            Number(split?.opponent?.id) === Number(opponent?.id)
        );
        const matchup = opponentLogs.reduce((total, split) => {
            total.games += statNumber(split?.stat?.gamesPlayed);
            total.wins += statNumber(split?.stat?.wins);
            total.losses += statNumber(split?.stat?.losses);
            total.earnedRuns += statNumber(split?.stat?.earnedRuns);
            total.outs += statNumber(split?.stat?.outs);
            return total;
        }, { games: 0, wins: 0, losses: 0, earnedRuns: 0, outs: 0 });
        matchup.era = matchup.outs > 0
            ? ((matchup.earnedRuns * 27) / matchup.outs).toFixed(2)
            : "-.--";
        return {
            pitcher: profile,
            seasonStats,
            postseasonCareerStats,
            isPostseason,
            recentAppearances,
            recentAppearancesArePostseason,
            hasCareerAppearance: careerLogs.length > 0,
            date,
            opponent,
            matchup,
            venueHistory
        };
    };

    const compactDate = (date) => {
        const [, month, day] = String(date ?? "").slice(0, 10).split("-");
        return month && day ? `${Number(month)}/${Number(day)}` : "日付不明";
    };

    const compactDateWithYearWhenDifferent = (date, referenceDate) => {
        const [year, month, day] = String(date ?? "").slice(0, 10).split("-");
        if (!year || !month || !day) return "日付不明";
        const referenceYear = String(referenceDate ?? "").slice(0, 4);
        return year === referenceYear
            ? `${Number(month)}/${Number(day)}`
            : `${year}/${Number(month)}/${Number(day)}`;
    };

    const pitcherDecision = (stat) => {
        if (statNumber(stat?.wins) > 0) return "(W)";
        if (statNumber(stat?.losses) > 0) return "(L)";
        if (statNumber(stat?.saves) > 0) return "(S)";
        if (statNumber(stat?.holds) > 0) return "(H)";
        return "";
    };

    const appearanceLabel = (index) => ["前回登板", "前々回登板", "前々々回登板"][index] ?? "登板";

    const appearanceOpponent = (appearance) => `vs. ${teamCode(appearance?.opponent)}`;

    const appearanceGamedayUrl = (appearance) => {
        const gamePk = Number(appearance?.game?.gamePk);
        return gamePk ? `https://www.mlb.com/gameday/${gamePk}` : "";
    };

    const renderPitcherVenueHistory = (history, pitcher) => {
        if (!history) return null;
        const box = el("div", "pregame-pitcher-venue-history");
        box.append(el(
            "strong",
            "pregame-pitcher-venue-heading",
            `${history.venueName}：通算${history.appearances.length}登板 ` +
            `${history.total.wins}勝${history.total.losses}敗　防御率${history.total.era}`
        ));
        history.notes.forEach((note) => {
            const row = el("div", `pregame-pitcher-venue-note pregame-pitcher-venue-${note.tone}`);
            const noteText = el(
                note.href ? "a" : "span",
                "pregame-pitcher-venue-note-text",
                note.text
            );
            if (note.href) {
                noteText.href = note.href;
                noteText.target = "_blank";
                noteText.rel = "noopener noreferrer";
                noteText.setAttribute(
                    "aria-label",
                    `${playerName(pitcher)}：${note.text}のMLB公式記事を新しいタブで開く`
                );
            }
            row.append(noteText);
            const sources = el("span", "pregame-pitcher-venue-sources");
            (note.appearances ?? []).forEach((entry, index) => {
                const href = appearanceGamedayUrl(entry?.split);
                if (!href) return;
                const link = el("a", "", compactDate(entry?.split?.date));
                link.href = href;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.setAttribute(
                    "aria-label",
                    `${playerName(pitcher)}の${compactDate(entry?.split?.date)}のGamedayを新しいタブで開く`
                );
                sources.append(link);
                if (index < note.appearances.length - 1) {
                    sources.append(document.createTextNode("・"));
                }
            });
            if (sources.childNodes.length) row.append(sources);
            box.append(row);
        });
        return box;
    };

    const renderStartingPitcher = (data, team, seasonTitleNotes = new Map()) => {
        const column = el("article", "pregame-starting-pitcher");
        const summary = el("div", "pregame-starting-summary");
        summary.append(el("div", "pregame-starting-team", teamCode(team)));
        if (!data) {
            summary.append(el("strong", "pregame-starting-name", "先発未定"));
            column.append(summary);
            return column;
        }
        const name = el("a", "pregame-starting-name", playerName(data.pitcher));
        name.href = `https://www.mlb.com/player/${data.pitcher.id}`;
        name.target = "_blank";
        name.rel = "noopener noreferrer";
        const appearances = statNumber(data.seasonStats?.gamesPlayed);
        const starts = statNumber(data.seasonStats?.gamesStarted);
        const seasonGrid = el("div", "pregame-starting-stats");
        seasonGrid.textContent = `${appearances}試合（${starts}先発）　` +
            `${statNumber(data.seasonStats?.wins)}勝${statNumber(data.seasonStats?.losses)}敗　` +
            `防御率${data.seasonStats?.era ?? "-"}`;
        summary.append(name, seasonGrid);
        const pitcherTitles = data.isPostseason
            ? (seasonTitleNotes.get(Number(data.pitcher.id)) ?? [])
                .filter((note) => note.titleHolder && note.group === "pitching")
            : [];
        if (pitcherTitles.length) {
            summary.append(el(
                "div",
                "pregame-starting-season-titles",
                pitcherTitles.map((note) => note.text).join("／")
            ));
        }
        if (data.postseasonCareerStats) {
            const postseason = data.postseasonCareerStats;
            summary.append(el(
                "div",
                "pregame-starting-postseason-stats",
                `ポストシーズン通算　${postseason.gamesPlayed}試合` +
                    `（${postseason.gamesStarted}先発）　` +
                    `${postseason.wins}勝${postseason.losses}敗　防御率${postseason.era}`
            ));
        } else if (data.isPostseason) {
            summary.append(el(
                "div",
                "pregame-starting-postseason-stats",
                "ポストシーズン通算　登板なし"
            ));
        }
        column.append(summary);
        const baseballReferenceId = data.pitcher?.xrefIds?.find(
            (xref) => String(xref?.xrefType ?? "").toLowerCase() === "lahman"
        )?.xrefId;
        const matchupBox = el(
            baseballReferenceId ? "a" : "div",
            "pregame-pitcher-matchup"
        );
        if (baseballReferenceId) {
            const referenceUrl = new URL("https://www.baseball-reference.com/players/split.fcgi");
            referenceUrl.searchParams.set("id", baseballReferenceId);
            referenceUrl.searchParams.set("year", "Career");
            referenceUrl.searchParams.set("t", "p");
            referenceUrl.hash = "all_oppon_extra";
            matchupBox.href = referenceUrl.toString();
            matchupBox.target = "_blank";
            matchupBox.rel = "noopener noreferrer";
            matchupBox.setAttribute(
                "aria-label",
                `${playerName(data.pitcher)}のBaseball-Reference対戦別通算投手成績を新しいタブで開く`
            );
        }
        matchupBox.append(
            el("strong", "", `VS.${teamCode(data.opponent)}（通算）`),
            el("span", "",
                `${data.matchup.games}試合 ${data.matchup.wins}勝${data.matchup.losses}敗　` +
                `防御率${data.matchup.era}`
            )
        );
        column.append(matchupBox);
        const venueHistory = renderPitcherVenueHistory(data.venueHistory, data.pitcher);
        if (venueHistory) column.append(venueHistory);
        const previousBox = el("div", "pregame-previous-start");
        if (data.recentAppearances.length) {
            data.recentAppearances.forEach((appearance, index) => {
                const stat = appearance?.stat ?? {};
                const walksAndHitByPitch = statNumber(stat.baseOnBalls) + statNumber(stat.hitBatsmen);
                const decision = pitcherDecision(stat);
                const row = el(
                    "div",
                    `pregame-appearance-row${data.recentAppearancesArePostseason
                        ? " is-postseason"
                        : ""}`
                );
                const gamedayUrl = appearanceGamedayUrl(appearance);
                const label = el(
                    gamedayUrl ? "a" : "strong",
                    "pregame-appearance-label",
                    appearanceLabel(index)
                );
                if (gamedayUrl) {
                    label.href = gamedayUrl;
                    label.target = "_blank";
                    label.rel = "noopener noreferrer";
                    label.setAttribute(
                        "aria-label",
                        `${appearanceLabel(index)}のGamedayを新しいタブで開く`
                    );
                }
                row.append(
                    label,
                    el(
                        "span",
                        "pregame-appearance-date",
                        compactDateWithYearWhenDifferent(appearance?.date, data.date)
                    ),
                    el("span", "pregame-appearance-opponent", appearanceOpponent(appearance)),
                    el("span", "pregame-appearance-decision", decision),
                    el("span", "pregame-appearance-stat", `${stat.inningsPitched ?? "-"}回`),
                    el("span", "pregame-appearance-stat", `${statNumber(stat.runs)}失点`),
                    el("span", "pregame-appearance-stat", `${statNumber(stat.strikeOuts)}奪三振`),
                    el("span", "pregame-appearance-stat", `${walksAndHitByPitch}四死球`)
                );
                previousBox.append(row);
            });
        } else {
            previousBox.append(el("strong", "", data.hasCareerAppearance ? "今季初登板" : "キャリア初登板"));
        }
        column.append(previousBox);
        return column;
    };

    const renderGameDetail = async (gamePk) => {
        clearGlobalEvents();
        scrollPregameToTop();
        currentPlayerView = null;
        placeHeaderActions(true);
        savePregameSession("pregame-game", { gamePk: Number(gamePk) });
        dom.view.classList.remove("pregame-player-detail-active");
        setLoading(true);
        try {
            const game = gameIndex.get(Number(gamePk)) ?? currentContext?.scheduleGame ?? {};
            const [feed, articles] = await Promise.all([getFeed(gamePk), getGameArticles(gamePk)]);
            const date = String(feed?.gameData?.datetime?.officialDate ?? game?.officialDate ?? currentDate);
            const awayTeam = feed?.gameData?.teams?.away ?? game?.teams?.away?.team ?? {};
            const homeTeam = feed?.gameData?.teams?.home ?? game?.teams?.home?.team ?? {};
            const gameType = String(feed?.gameData?.game?.type ?? game?.gameType ?? "R");
            const isPostseason = ["F", "D", "L", "W"].includes(gameType);
            const desktopDetail = isDesktopGameDetailLayout();
            const [
                awayTrend,
                homeTrend,
                standings,
                transactions,
                injuries,
                seriesStanding,
                sameDayGames,
                postseasonRecords
            ] = await Promise.all([
                getTeamTrend(awayTeam.id, date, isPostseason),
                getTeamTrend(homeTeam.id, date, isPostseason),
                getStandingsSnapshot(date),
                getRecentTeamTransactions([awayTeam, homeTeam], date),
                getTeamInjuryReports([awayTeam, homeTeam], date),
                getCurrentSeriesStanding(gamePk, awayTeam.id, homeTeam.id, date),
                desktopDetail ? getSchedule(date).catch(() => []) : Promise.resolve([]),
                desktopDetail && isPostseason
                    ? getTeamPostseasonRecordsBeforeGame([awayTeam.id, homeTeam.id], date)
                    : Promise.resolve(null)
            ]);
            const pregameRecords = desktopDetail
                ? postseasonRecords ?? getTeamRecordsBeforeGame(
                        standings,
                        sameDayGames,
                        gamePk,
                        feed?.gameData?.datetime?.dateTime ?? game?.gameDate,
                        [awayTeam.id, homeTeam.id]
                    )
                : null;
            setMatchupHeader(
                awayTeam,
                homeTeam,
                standings,
                game,
                feed,
                gamePk,
                articles,
                seriesStanding,
                pregameRecords
            );
            const grid = el("div", "pregame-detail-grid");

            const awayProbable = getProbablePitcher(game, feed, "away");
            const homeProbable = getProbablePitcher(game, feed, "home");
            const venue = feed?.gameData?.venue ?? game?.venue ?? {};
            const [
                awayStarter,
                homeStarter,
                titleRaceHighlights,
                seasonTitleNotes,
                awayRoster,
                homeRoster
            ] = await Promise.all([
                getStartingPitcherData(awayProbable, date, homeTeam, venue, isPostseason),
                getStartingPitcherData(homeProbable, date, awayTeam, venue, isPostseason),
                isPostseason
                    ? Promise.resolve([])
                    : getGameTitleRaceHighlights(date, awayTeam, homeTeam, standings),
                isPostseason
                    ? getLeagueTopFiveNotes(date, true)
                    : Promise.resolve(new Map()),
                getFeaturedPlayers(feed, "away", date),
                getFeaturedPlayers(feed, "home", date)
            ]);
            const rosterBySide = { away: awayRoster, home: homeRoster };
            const lineupPlayerIds = [
                ...startingLineupEntries(awayRoster),
                ...startingLineupEntries(homeRoster)
            ].map((entry) => entry?.person?.id);
            const [awayLineupMatchups, homeLineupMatchups, lineupSeasonStats] = await Promise.all([
                getLineupMatchupStats(
                    startingLineupEntries(awayRoster).map((entry) => entry?.person?.id),
                    homeProbable?.id,
                    homeTeam.id,
                    date,
                    isPostseason && awayTrend.results.length > 0
                ),
                getLineupMatchupStats(
                    startingLineupEntries(homeRoster).map((entry) => entry?.person?.id),
                    awayProbable?.id,
                    awayTeam.id,
                    date,
                    isPostseason && homeTrend.results.length > 0
                ),
                getLineupSeasonStats(lineupPlayerIds, date)
            ]);
            const gameHighlights = [
                ...(pressboxGameNotes(gamePk, date)?.items ?? []).map((note) => ({
                    kind: "gameNote",
                    label: note.text,
                    href: note.href,
                    page: note.page,
                    evidence: note.evidence
                })),
                ...get2026WorldSeriesHighlights(
                    game,
                    { away: awayTeam, home: homeTeam },
                    rosterBySide
                ),
                ...getPostseasonSeriesHistoryHighlights(
                    seriesStanding,
                    { away: awayTeam, home: homeTeam }
                ),
                ...getWhiteSoxBullpenDayHighlight(
                    gamePk,
                    gameType,
                    { away: awayTeam, home: homeTeam }
                ),
                ...getMasonMillerPaternityReturnHighlight(
                    gamePk,
                    { away: awayTeam, home: homeTeam }
                ),
                ...getStartingPitcherGameHighlights([
                    { data: awayStarter, team: awayTeam },
                    { data: homeStarter, team: homeTeam }
                ]),
                ...getProspectDebutGameHighlights(
                    rosterBySide,
                    { away: awayTeam, home: homeTeam },
                    date,
                    gamePk,
                    articles
                ),
                ...titleRaceHighlights
            ];
            const titleRaceSection = renderGameTitleRaceHighlights(gameHighlights);
            if (titleRaceSection) {
                gameHighlightTextByGame.set(
                    Number(gamePk),
                    [...titleRaceSection.querySelectorAll(".pregame-game-highlight-item")]
                        .map((item) => String(item.textContent ?? "").replace(/\s+/g, " ").trim())
                        .filter(Boolean)
                );
                grid.append(titleRaceSection);
            } else {
                gameHighlightTextByGame.delete(Number(gamePk));
            }
            const startingSection = section("先発投手", "先発投手比較");
            startingSection.classList.add("pregame-span-12");
            const startingGrid = el("div", "pregame-starting-grid");
            startingGrid.append(
                renderStartingPitcher(awayStarter, awayTeam, seasonTitleNotes),
                renderStartingPitcher(homeStarter, homeTeam, seasonTitleNotes)
            );
            startingSection.append(startingGrid);
            grid.append(startingSection);
            grid.append(renderStartingLineups(
                { away: awayTeam, home: homeTeam },
                rosterBySide,
                lineupSeasonStats,
                { away: awayLineupMatchups, home: homeLineupMatchups },
                { away: homeProbable, home: awayProbable },
                seasonTitleNotes,
                {
                    away: isPostseason && awayTrend.results.length > 0,
                    home: isPostseason && homeTrend.results.length > 0
                }
            ));

            const [featuredAwards, leagueTopFiveNotes, postseasonStatsByPlayer] = await Promise.all([
                getRecentFeaturedAwards(date),
                isPostseason
                    ? Promise.resolve(seasonTitleNotes)
                    : getLeagueTopFiveNotes(date, false),
                isPostseason
                    ? getRosterPostseasonCareerStats(
                        [...rosterBySide.away, ...rosterBySide.home],
                        date
                    )
                    : Promise.resolve(new Map())
            ]);
            const latestArticles = relevantLatestNews(
                [awayTeam, homeTeam],
                [...rosterBySide.away, ...rosterBySide.home],
                date,
                gamePk
            );
            const displayedArticles = mergeOfficialArticles(
                latestArticles,
                articles
            );

            const playersSection = section(
                "注目選手",
                isPostseason
                    ? "シーズンタイトル・ポストシーズン通算実績を優先"
                    : "記録・直近成績を優先"
            );
            playersSection.classList.add("pregame-featured-section");
            const playerColumns = el("div", "pregame-team-columns");
            for (const [side, team] of [
                ["away", awayTeam],
                ["home", homeTeam]
            ]) {
                const column = el("div");
                column.append(el("h4", "pregame-team-heading", teamCode(team)));
                const list = el("ul", "pregame-data-list");
                const starters = rosterBySide[side];
                const featured = (await Promise.all(
                    starters.map((entry) => getFeaturedPlayerData(
                        entry,
                        date,
                        featuredAwards,
                        leagueTopFiveNotes,
                        isPostseason,
                        postseasonStatsByPlayer
                    ))
                )).filter((player) => isPostseason
                    ? player.notes.some((note) => note.titleHolder ||
                        note.postseasonPerformance || note.seasonHistoricAchievement ||
                        note.postseasonCarryoverStreak || note.postseasonRecentPerformance ||
                        note.postseasonSeriesPerformance)
                    : player.notes.length > 0
                ).sort((a, b) =>
                    b.importance - a.importance ||
                    statNumber(b.entry?.seasonStats?.batting?.ops) -
                        statNumber(a.entry?.seasonStats?.batting?.ops)
                );
                if (featured.length) featured.forEach((player) => list.append(createFeaturedPlayerRow(player)));
                else list.append(el("li", "", "該当する注目情報なし"));
                column.append(list);
                playerColumns.append(column);
            }
            playersSection.append(playerColumns);

            const trendsSection = section(
                isPostseason ? "ポストシーズン チーム動向" : "直近10試合 チーム動向"
            );
            trendsSection.classList.add("pregame-team-trends-section");
            if (isPostseason) {
                trendsSection.classList.add("pregame-postseason-trends-section");
            }
            const trendColumns = el("div", "pregame-team-columns");
            [[awayTeam, awayTrend], [homeTeam, homeTrend]].forEach(([team, trend]) => {
                const column = el("div");
                column.append(el("h4", "pregame-team-heading", teamCode(team)));
                const metrics = el("div", "pregame-metric-grid");
                const season = Number(date.slice(0, 4));
                const scheduleUrl = getOfficialTeamScheduleUrl(team, date);
                const battingUrl = getOfficialTeamStatsUrl(season, "hitting", isPostseason);
                const pitchingUrl = getOfficialTeamStatsUrl(season, "pitching", isPostseason);
                const rispBattingUrl = getOfficialTeamStatsUrl(
                    season,
                    "hitting",
                    isPostseason,
                    "risp"
                );
                const reliefPitchingUrl = getOfficialTeamReliefStatsUrl(season, isPostseason);
                const recentGamesMetric = el("div", "pregame-metric pregame-trend-record-metric");
                const recentRecord = el(
                    scheduleUrl ? "a" : "strong",
                    "pregame-metric-value pregame-trend-record",
                    `${trend.wins}勝${trend.losses}敗`
                );
                if (scheduleUrl) {
                    recentRecord.href = scheduleUrl;
                    recentRecord.target = "_blank";
                    recentRecord.rel = "noopener noreferrer";
                    recentRecord.setAttribute(
                        "aria-label",
                        `${teamCode(team)}の${date}を含むMLB公式スケジュールを新しいタブで開く`
                    );
                }
                recentGamesMetric.append(el("span", "", "勝敗"), recentRecord);
                const streakMetric = metric("連勝・連敗", trend.streakText);
                const historyMetric = el("div", "pregame-metric pregame-trend-history-metric");
                historyMetric.append(
                    el("span", "", "内容"),
                    renderTeamTrendHistory(trend.results)
                );
                const runTotalsMetric = el("div", "pregame-metric pregame-trend-runs-metric");
                runTotalsMetric.append(
                    el("span", "", "得点・失点"),
                    renderTeamRunTotals(trend.runsFor, trend.runsAgainst)
                );
                metrics.append(
                    recentGamesMetric,
                    streakMetric,
                    historyMetric,
                    runTotalsMetric,
                    metric("チーム打率", String(trend.avg), battingUrl ? {
                        href: battingUrl,
                        ariaLabel: `${teamCode(team)}の${season}年${isPostseason ? "ポストシーズン" : "レギュラーシーズン"}MLB公式チーム打撃成績を新しいタブで開く`
                    } : null),
                    metric("チーム防御率", String(trend.era), pitchingUrl ? {
                        href: pitchingUrl,
                        ariaLabel: `${teamCode(team)}の${season}年${isPostseason ? "ポストシーズン" : "レギュラーシーズン"}MLB公式チーム投手成績を新しいタブで開く`
                    } : null),
                    metric("チーム得点圏打率", String(trend.rispAvg), rispBattingUrl ? {
                        href: rispBattingUrl,
                        ariaLabel: `${teamCode(team)}の${season}年${isPostseason ? "ポストシーズン" : "レギュラーシーズン"}MLB公式チーム得点圏打率を新しいタブで開く`
                    } : null),
                    metric("リリーフ防御率", String(trend.reliefEra), {
                        href: reliefPitchingUrl,
                        ariaLabel: `${teamCode(team)}の${season}年${isPostseason ? "ポストシーズン" : "レギュラーシーズン"}MLB公式リリーフ投手成績を新しいタブで開く`
                    })
                );
                column.append(metrics);
                trendColumns.append(column);
            });
            trendsSection.append(trendColumns);

            const articleSection = section("MLB公式関連記事", "MLB・球団公式");
            articleSection.append(renderArticles(displayedArticles));

            const rosterSection = section("負傷者・ロースター情報", "MLB公式");
            const relatedColumns = el("div", "pregame-related-columns");
            const editorialColumn = el("div", "pregame-related-column");
            editorialColumn.append(
                el("h4", "pregame-related-heading", "負傷者情報"),
                renderArticles(injuries, "該当する負傷者情報はありません。")
            );
            const transactionColumn = el("div", "pregame-related-column");
            const transactionHeading = el("h4", "pregame-related-heading");
            const transactionHeadingLink = el("a", "pregame-related-heading-link", "トレード／ロースター異動");
            transactionHeadingLink.href = "https://www.mlb.com/transactions";
            transactionHeadingLink.target = "_blank";
            transactionHeadingLink.rel = "noopener noreferrer";
            transactionHeading.append(transactionHeadingLink);
            transactionColumn.append(
                transactionHeading,
                renderTransactions(transactions)
            );
            relatedColumns.append(editorialColumn, transactionColumn);
            rosterSection.append(relatedColumns);

            const lowerLayout = el("div", "pregame-lower-layout pregame-span-12");
            const rightColumn = el("div", "pregame-lower-right");
            rightColumn.append(trendsSection, articleSection, rosterSection);
            lowerLayout.append(playersSection, rightColumn);
            grid.append(lowerLayout);

            dom.content.replaceChildren(grid);
        } catch (error) {
            console.error(error);
            dom.content.replaceChildren(el("div", "pregame-error", error.message));
        } finally {
            setLoading(false);
        }
    };

    const open = async (context = {}) => {
        window.MLBAppNavigation?.enterPregameShell?.();
        document.body.classList.remove("app-mode-transfers");
        dom.view.classList.remove("pregame-transfer-active");
        currentContext = context;
        currentDate = String(
            context?.date ??
            context?.gameData?.gameData?.datetime?.officialDate ??
            document.getElementById("header-game-date")?.value?.split("|")?.[0] ??
            currentMlbDate()
        ).slice(0, 10);
        syncDateControl(currentDate);
        dom.viewer.classList.add("pregame-active");
        dom.view.hidden = false;
        if (context?.restoreView === "pregame-game" && Number(context?.gamePk)) {
            await renderGameDetail(Number(context.gamePk));
            return;
        }
        if (context?.restoreView === "pregame-player" && Number(context?.playerId)) {
            await renderPlayerDetail(
                Number(context.playerId),
                Number(context?.gamePk),
                Number(context?.team)
            );
            return;
        }
        await renderTop();
    };

    const openTransfers = async (context = {}) => {
        window.MLBAppNavigation?.enterPregameShell?.();
        document.body.classList.add("app-mode-transfers");
        currentTransferSeason = Number(context?.season) || Number(currentEasternDate().slice(0, 4));
        currentTransferTab = context?.tab === "free-agents" ? "free-agents" : "trades";
        dom.viewer.classList.add("pregame-active");
        dom.view.hidden = false;
        await renderTransferHub();
    };

    const close = ({ preserveShell = false } = {}) => {
        placeHeaderActions(false);
        dom.viewer.classList.remove("pregame-active");
        dom.view.hidden = true;
        dom.view.classList.remove("pregame-transfer-active");
        if (!preserveShell) document.body.classList.remove("app-mode-pregame", "app-mode-transfers");
    };

    const renderSelectedDate = async () => {
        if (!currentPlayerView?.playerId) {
            await renderTop();
            return;
        }
        const games = await getSchedule(currentDate).catch(() => []);
        const teamId = Number(currentPlayerView.teamId);
        const game = teamId
            ? games.find((entry) => [
                Number(entry?.teams?.away?.team?.id),
                Number(entry?.teams?.home?.team?.id)
            ].includes(teamId))
            : null;
        await renderPlayerDetail(
            currentPlayerView.playerId,
            Number(game?.gamePk),
            teamId
        );
    };

    const initialize = () => {
        dom.viewer = document.querySelector(".viewer");
        dom.view = document.getElementById("pregame-view");
        dom.content = document.getElementById("pregame-content");
        dom.loading = document.getElementById("pregame-loading");
        dom.title = document.getElementById("pregame-title");
        dom.subtitle = document.getElementById("pregame-subtitle");
        dom.globalEvents = document.getElementById("pregame-global-events");
        dom.dateInput = document.getElementById("pregame-date");
        dom.mobileDateDisplay = document.getElementById("pregame-mobile-date-display");
        dom.previousDateButton = document.getElementById("pregame-prev-date-btn");
        dom.desktopTodayButton = document.getElementById("pregame-desktop-today-btn");
        dom.nextDateButton = document.getElementById("pregame-next-date-btn");
        dom.yesterdayButton = document.getElementById("pregame-yesterday-btn");
        dom.todayButton = document.getElementById("pregame-today-btn");
        dom.tomorrowButton = document.getElementById("pregame-tomorrow-btn");
        dom.homeButton = document.getElementById("pregame-home-btn");
        dom.closeButton = document.getElementById("pregame-close-btn");
        dom.headerActions = document.querySelector(".pregame-header-actions");
        dom.appHeader = document.querySelector(".app-header");
        if (!dom.view) return;
        refreshTransfersHeaderNew().catch((error) => console.error(error));
        if (dom.headerActions) {
            headerActionsAnchor = document.createComment("pregame header actions home");
            dom.headerActions.before(headerActionsAnchor);
        }
        dom.dateInput.addEventListener("change", async () => {
            const selectedDate = String(dom.dateInput.value ?? "");
            if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) return;
            currentDate = selectedDate;
            syncDateControl(currentDate);
            await renderSelectedDate();
        });
        const moveDate = async (days) => {
            currentDate = shiftDate(currentDate || currentMlbDate(), days);
            syncDateControl(currentDate);
            await renderSelectedDate();
        };
        dom.previousDateButton?.addEventListener("click", () => moveDate(-1));
        dom.nextDateButton?.addEventListener("click", () => moveDate(1));
        dom.yesterdayButton?.addEventListener("click", () => moveDate(-1));
        const moveToToday = async () => {
            currentDate = currentEasternDate();
            syncDateControl(currentDate);
            await renderSelectedDate();
        };
        dom.desktopTodayButton?.addEventListener("click", moveToToday);
        dom.todayButton?.addEventListener("click", moveToToday);
        dom.tomorrowButton?.addEventListener("click", () => moveDate(1));
        dom.homeButton.addEventListener("click", renderTop);
        dom.closeButton.addEventListener("click", () => {
            if (window.MLBAppNavigation?.showScorebook) {
                window.MLBAppNavigation.showScorebook();
            } else {
                close();
            }
        });
        dom.content.addEventListener("click", (event) => {
            if (event.target.closest("a[href]")) return;
            const playerCard = event.target.closest("[data-pregame-player]");
            if (playerCard) {
                renderPlayerDetail(
                    Number(playerCard.dataset.pregamePlayer),
                    Number(playerCard.dataset.pregameGame),
                    Number(playerCard.dataset.pregameTeam)
                );
                return;
            }
            const gameCard = event.target.closest("[data-pregame-game]");
            if (gameCard) {
                renderGameDetail(Number(gameCard.dataset.pregameGame));
            }
        });
        dom.view.addEventListener("click", async (event) => {
            const scoreButton = event.target.closest("[data-pregame-score-game]");
            if (!scoreButton) return;
            const gamePk = Number(scoreButton.dataset.pregameScoreGame);
            if (!gamePk || !window.MLBAppNavigation?.loadScorebookGame) return;
            await window.MLBAppNavigation.loadScorebookGame(gamePk);
        });
    };

    window.PregameInfo = {
        open,
        openTransfers,
        close,
        renderTop,
        renderGameDetail,
        renderPlayerDetail,
        getGameHighlightText: (gamePk) => [
            ...(gameHighlightTextByGame.get(Number(gamePk)) ?? [])
        ],
        refreshTransfersHeaderNew
    };
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initialize, { once: true });
    } else {
        initialize();
    }
})();

// MLB・NPB公式発表でポスティングまたは海外FA権行使が確認できた日本人選手。
// 海外FAは { transferType: "overseas-fa", overseasFreeAgentDate } を使用する。
(function (global) {
    global.MLB_NPB_POSTED_PLAYERS = Object.freeze({
        2023: Object.freeze([
            {
                name: "山本 由伸",
                formerTeam: "オリックス・バファローズ",
                formerTeamLogoUrl: "assets/npb-team-logos/b.png",
                position: "RHP",
                pitcherRole: "SP",
                postedDate: "2023-11-20",
                sourceUrl: "https://www.mlb.com/news/yoshinobu-yamamoto-posted-for-mlb-teams",
                signing: {
                    teamId: 119,
                    agreedDate: "2023-12-27",
                    years: 12,
                    tenThousands: 32500,
                    url: "https://www.mlb.com/news/dodgers-introduce-yoshinobu-yamamoto"
                }
            },
            {
                name: "今永 昇太",
                formerTeam: "横浜DeNAベイスターズ",
                formerTeamLogoUrl: "assets/npb-team-logos/db.png",
                position: "LHP",
                pitcherRole: "SP",
                postedDate: "2023-11-27",
                sourceUrl: "https://www.mlb.com/news/shota-imanaga-posted-mlb-teams",
                signing: {
                    teamId: 112,
                    agreedDate: "2024-01-11",
                    years: 4,
                    tenThousands: 5300,
                    url: "https://www.mlb.com/news/shota-imanaga-guide"
                }
            },
            {
                name: "上沢 直之",
                formerTeam: "北海道日本ハムファイターズ",
                formerTeamLogoUrl: "assets/npb-team-logos/f.png",
                position: "RHP",
                pitcherRole: "SP",
                postedDate: "2023-11-27",
                sourceUrl: "https://www.mlb.com/news/naoyuki-uwasawa-posted-for-mlb-teams",
                signing: {
                    teamId: 139,
                    agreedDate: "2024-01-12",
                    statusText: "とマイナー契約",
                    url: "https://www.mlb.com/news/naoyuki-uwasawa-talks-about-signing-with-rays"
                }
            }
        ]),
        2024: Object.freeze([
            {
                name: "佐々木 朗希",
                formerTeam: "千葉ロッテマリーンズ",
                formerTeamLogoUrl: "assets/npb-team-logos/m.png",
                position: "RHP",
                pitcherRole: "SP",
                postedDate: "2024-12-10",
                sourceUrl: "https://www.mlb.com/milb/news/roki-sasaki-posting-mlb",
                signing: {
                    teamId: 119,
                    agreedDate: "2025-01-17",
                    statusText: "とマイナー契約（契約金650万ドル）",
                    url: "https://www.mlb.com/news/roki-sasaki-signing-with-dodgers-analysis"
                }
            }
        ]),
        2025: Object.freeze([
            {
                name: "村上 宗隆",
                formerTeam: "東京ヤクルトスワローズ",
                formerTeamLogoUrl: "assets/npb-team-logos/s.png",
                position: "1B",
                postedDate: "2025-11-07",
                sourceUrl: "https://www.mlb.com/news/munetaka-murakami-posted-for-mlb-teams-in-free-agency",
                signing: {
                    teamId: 145,
                    agreedDate: "2025-12-21",
                    years: 2,
                    tenThousands: 3400,
                    url: "https://www.mlb.com/news/munetaka-murakami-white-sox-contract"
                }
            },
            {
                name: "今井 達也",
                formerTeam: "埼玉西武ライオンズ",
                formerTeamLogoUrl: "assets/npb-team-logos/l.png",
                position: "RHP",
                pitcherRole: "SP",
                postedDate: "2025-11-19",
                sourceUrl: "https://www.mlb.com/news/tatsuya-imai-to-be-posted-by-seibu-lions",
                signing: {
                    teamId: 117,
                    agreedDate: "2026-01-02",
                    years: 3,
                    tenThousands: 5400,
                    url: "https://www.mlb.com/news/tatsuya-imai-astros-deal"
                }
            },
            {
                name: "岡本 和真",
                formerTeam: "読売ジャイアンツ",
                formerTeamLogoUrl: "assets/npb-team-logos/g.png",
                position: "3B",
                postedDate: "2025-11-20",
                sourceUrl: "https://www.mlb.com/ja/news/kazuma-okamoto-kona-takahashi-posted-for-mlb-free-agency",
                signing: {
                    teamId: 141,
                    agreedDate: "2026-01-04",
                    years: 4,
                    tenThousands: 6000,
                    url: "https://www.mlb.com/news/kazuma-okamoto-blue-jays-deal"
                }
            },
            {
                name: "髙橋 光成",
                formerTeam: "埼玉西武ライオンズ",
                formerTeamLogoUrl: "assets/npb-team-logos/l.png",
                position: "RHP",
                pitcherRole: "SP",
                postedDate: "2025-11-20",
                sourceUrl: "https://www.mlb.com/ja/news/kazuma-okamoto-kona-takahashi-posted-for-mlb-free-agency",
                outcome: {
                    date: "2026-01-03",
                    status: "契約不成立",
                    url: "https://www.mlb.com/cubs/news/kona-takahashi-returning-to-npb-for-2026"
                }
            }
        ]),
        2026: Object.freeze([
            {
                name: "織田 翔希",
                formerTeam: "横浜高等学校",
                formerTeamLogoUrl: "assets/npb-team-logos/yokohama-high-school.svg",
                position: "RHP",
                pitcherRole: "SP",
                transferType: "prospect",
                declaredDate: "2026-11-02",
                meetings: [
                    { date: "11/4", teamId: 140 },
                    { date: "11/5", teamId: 143 },
                    { date: "11/5", teamId: 121 },
                    { date: "11/6", teamId: 141 },
                    { date: "11/6", teamId: 138 },
                    { date: "11/6", teamId: 147 },
                    { date: "11/14", teamId: 119 },
                    { date: "11/17", teamId: 133 },
                    { date: "11/17", teamId: 117 }
                ],
                meetingStatusText: "と面談済み",
                sourceUrl: "https://www.draft-kaigi.jp/highschool/high-draftnews/90525/"
            },
            {
                name: "野上 龍哉",
                formerTeam: "大阪産業大学準硬式野球部",
                formerTeamLogoUrl: "assets/npb-team-logos/osaka-sangyo-university.svg",
                position: "RHP",
                pitcherRole: "SP",
                transferType: "amateur",
                declaredDate: "2026-10-16",
                statusText: "大阪産業大学準硬式野球部から米球界挑戦",
                sourceUrl: "https://www.nikkansports.com/baseball/mlb/" +
                    "news/202610240000796.html",
                signing: {
                    teamId: 135,
                    agreedDate: "2026-10-16",
                    statusText: "とマイナー契約（契約金30万ドル・" +
                        "奨学金最大20万ドル）",
                    url: "https://www.nikkansports.com/baseball/mlb/" +
                        "news/202610240000796.html"
                }
            },
            {
                name: "佐藤 輝明",
                playerId: 831664,
                formerTeam: "阪神タイガース",
                formerTeamLogoUrl: "assets/npb-team-logos/t.png",
                position: "3B",
                postedDate: "2026-11-01",
                sourceUrl: "https://www.mlb.com/news/teruaki-sato-mlb-posting-system",
                signing: {
                    teamId: 112,
                    agreedDate: "2026-11-25",
                    years: 6,
                    tenThousands: 12000,
                    url: "https://www.mlb.com/cubs/news/teruaki-sato-cubs-contract"
                }
            },
            {
                name: "平良 海馬",
                playerId: 838343,
                formerTeam: "埼玉西武ライオンズ",
                formerTeamLogoUrl: "assets/npb-team-logos/l.png",
                position: "RHP",
                pitcherRole: "SP",
                postedDate: "2026-11-01",
                sourceUrl: "https://www.mlb.com/news/kaima-taira-will-enter-mlb-posting-system",
                signing: {
                    teamId: 141,
                    agreedDate: "2026-11-27",
                    years: 5,
                    tenThousands: 8000,
                    url: "https://www.mlb.com/bluejays/news/blue-jays-kaima-taira-free-agent-contract"
                }
            },
            {
                name: "伊藤 大海",
                playerId: 808955,
                formerTeam: "北海道日本ハムファイターズ",
                formerTeamLogoUrl: "assets/npb-team-logos/f.png",
                position: "RHP",
                pitcherRole: "SP",
                postedDate: "2026-11-01",
                sourceUrl: "https://www.mlb.com/news/hiromi-itoh-posted-hokkaido-nippon-ham-fighters",
                signing: {
                    teamId: 112,
                    agreedDate: "2026-12-01",
                    years: 1,
                    tenThousands: 800,
                    url: "https://www.mlb.com/cubs/news/hiromi-itoh-deal-cubs"
                }
            },
            {
                name: "髙橋 光成",
                playerId: 678537,
                formerTeam: "埼玉西武ライオンズ",
                formerTeamLogoUrl: "assets/npb-team-logos/l.png",
                position: "RHP",
                pitcherRole: "SP",
                transferType: "overseas-fa",
                overseasFreeAgentDate: "2026-11-02",
                sourceUrl: "https://www.seibulions.jp/news/detail/202602116032.html",
                signing: {
                    teamId: 109,
                    agreedDate: "2026-11-28",
                    years: 1,
                    tenThousands: 300,
                    url: "https://www.mlb.com/news/kona-takahashi-diamondbacks-deal"
                }
            }
        ])
    });
})(window);

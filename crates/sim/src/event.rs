//! Simulated events for the career. Every entrant's rounds come from their scoring ability,
//! form and composure; the human's rounds come from their own swings wherever they played,
//! and from their handicap (itself built from rounds they played) wherever they chose to
//! sim. Then cuts, a match-play bracket where the event has one, positions and ranking
//! points.
//!
//! Modelling choices, not measurements:
//! - a round is `par + difficulty + skill + form + spread · N(0,1)`, plus a field-wide
//!   draw for the day's weather (σ 0.8);
//! - in the last round, anyone within three of the lead feels it: spread widens by
//!   `0.8 · (1 − composure)` and the mean drifts up by `0.3 · (1 − composure)`;
//! - a match is two simulated rounds compared, extra holes going to the better draw.

use crate::rng::{seed_of, Rng};
use serde::{Deserialize, Serialize};

fn two() -> u32 {
    2
}
fn sixty_four() -> u32 {
    64
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct EventSpec {
    pub id: String,
    /// Stroke-play rounds (the qualifying rounds when there's a bracket).
    pub rounds: u32,
    /// Par per round.
    pub par: i32,
    /// Strokes per round harder than a championship setup (where `skill` is measured):
    /// negative for a club or county setup.
    pub difficulty: f64,
    /// Top N and ties play on after `cut_after` rounds.
    #[serde(default)]
    pub cut: Option<u32>,
    #[serde(default = "two")]
    pub cut_after: u32,
    /// After the stroke-play rounds, the top `bracket` play matches.
    #[serde(default)]
    pub match_play: bool,
    #[serde(default = "sixty_four")]
    pub bracket: u32,
    /// Ranking points for a win against an average field.
    pub points: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Entrant {
    pub id: u32,
    pub skill: f64,
    pub spread: f64,
    pub composure: f64,
    #[serde(default)]
    pub form: f64,
    /// The human's own scores: `Some` where they played the round, `None` to sim it.
    /// Match rounds follow the stroke-play rounds in order.
    #[serde(default)]
    pub played: Vec<Option<i32>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Line {
    pub id: u32,
    pub rounds: Vec<i32>,
    pub total: i32,
    pub to_par: i32,
    pub pos: u32,
    pub tied: bool,
    pub made_cut: bool,
    /// Matches won in the bracket (match-play events only).
    pub matches_won: u32,
    pub points: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Match {
    pub stage: u32,
    pub a: u32,
    pub b: u32,
    pub a_score: i32,
    pub b_score: i32,
    pub winner: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Board {
    pub event: String,
    pub lines: Vec<Line>,
    pub winner: u32,
    pub cut_line: Option<i32>,
    pub matches: Vec<Match>,
    pub strength: f64,
}

struct Ctx<'a> {
    spec: &'a EventSpec,
    rng: Rng,
}

impl Ctx<'_> {
    fn round(&mut self, e: &Entrant, index: usize, day: f64, pressure: bool) -> i32 {
        if let Some(Some(s)) = e.played.get(index) {
            // Draw anyway, so the field's numbers don't depend on which rounds you played.
            let _ = self.rng.normal();
            return *s;
        }
        let calm = 1.0 - e.composure.clamp(0.0, 1.0);
        let (spread, drift) = if pressure { (e.spread + 0.8 * calm, 0.3 * calm) } else { (e.spread, 0.0) };
        let x = self.spec.par as f64 + self.spec.difficulty + day + e.skill + e.form + drift + spread * self.rng.normal();
        crate::math::floor(x + 0.5) as i32
    }
}

/// Field strength: 1.0 for a field whose best thirty average one over par; stronger fields
/// are worth more, up to 1.6 for the deepest.
pub fn strength(entrants: &[Entrant]) -> f64 {
    let mut s: Vec<f64> = entrants.iter().map(|e| e.skill + e.form).collect();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let top: Vec<f64> = s.into_iter().take(30).collect();
    if top.is_empty() {
        return 0.6;
    }
    let mean = top.iter().sum::<f64>() / top.len() as f64;
    (1.0 + 0.15 * (1.0 - mean)).clamp(0.6, 1.6)
}

/// Points for a finishing position: the curve falls with the square of the share of the
/// field beaten, and a win earns a quarter more.
pub fn position_points(points: f64, strength: f64, pos: u32, field: u32) -> f64 {
    if field == 0 || pos == 0 {
        return 0.0;
    }
    let beaten = 1.0 - (pos as f64 - 1.0) / field as f64;
    let base = points * strength * beaten * beaten;
    if pos == 1 {
        base * 1.25
    } else {
        base
    }
}

/// Positions with ties: equal keys share the better place.
fn place(keys: &[(i64, u32)]) -> Vec<(u32, u32, bool)> {
    let mut out = Vec::with_capacity(keys.len());
    let mut i = 0;
    while i < keys.len() {
        let mut j = i;
        while j + 1 < keys.len() && keys[j + 1].0 == keys[i].0 {
            j += 1;
        }
        for k in i..=j {
            out.push((keys[k].1, i as u32 + 1, j > i));
        }
        i = j + 1;
    }
    out
}

pub fn simulate(spec: &EventSpec, entrants: &[Entrant], seed: u64) -> Board {
    let mut ctx = Ctx { spec, rng: Rng::new(seed_of(&[seed, crate::rng::hash_str(&spec.id)])) };
    let n = entrants.len();
    let mut rounds: Vec<Vec<i32>> = vec![Vec::new(); n];
    let mut alive: Vec<bool> = vec![true; n];
    let mut cut_line = None;
    for r in 0..spec.rounds as usize {
        let day = 0.8 * ctx.rng.normal();
        let last = r + 1 == spec.rounds as usize && !spec.match_play;
        let lead = (0..n).filter(|&i| alive[i]).map(|i| rounds[i].iter().sum::<i32>()).min().unwrap_or(0);
        for i in 0..n {
            if !alive[i] {
                continue;
            }
            let near = last && rounds[i].iter().sum::<i32>() - lead <= 3;
            let s = ctx.round(&entrants[i], r, day, near);
            rounds[i].push(s);
        }
        if let Some(cut) = spec.cut {
            if r + 1 == spec.cut_after as usize && (cut as usize) < n && !spec.match_play {
                let mut totals: Vec<i32> = (0..n).map(|i| rounds[i].iter().sum()).collect();
                totals.sort();
                let line = totals[cut as usize - 1];
                cut_line = Some(line - (spec.par * spec.cut_after as i32));
                for i in 0..n {
                    alive[i] = rounds[i].iter().sum::<i32>() <= line;
                }
            }
        }
    }

    let total = |i: usize| rounds[i].iter().sum::<i32>();
    let mut matches_won = vec![0u32; n];
    let mut matches: Vec<Match> = Vec::new();
    let mut order: Vec<usize> = (0..n).collect();
    // Stroke play: fewer strokes first, then the last round (a countback), then id for a
    // stable order. Missed cuts rank below everyone who played on.
    order.sort_by_key(|&i| (!alive[i], total(i), *rounds[i].last().unwrap_or(&0), entrants[i].id));

    if spec.match_play {
        let size = (spec.bracket as usize).min(n).next_power_of_two();
        let size = if size > n { size / 2 } else { size };
        let seeds: Vec<usize> = order.iter().take(size).cloned().collect();
        // 1 v N, 2 v N−1, … in bracket order so the top seeds meet last.
        let mut slots = vec![0usize, 1];
        while slots.len() < size {
            let m = slots.len() * 2;
            slots = slots.iter().flat_map(|&s| [s, m - 1 - s]).collect();
        }
        let mut field: Vec<usize> = slots.iter().map(|&s| seeds[s]).collect();
        let mut stage = 0u32;
        let mut out_at: Vec<u32> = vec![0; n];
        while field.len() > 1 {
            stage += 1;
            let mut next = Vec::with_capacity(field.len() / 2);
            for pair in field.chunks(2) {
                let (a, b) = (pair[0], pair[1]);
                let index = spec.rounds as usize + stage as usize - 1;
                let sa = ctx.round(&entrants[a], index, 0.0, true);
                let sb = ctx.round(&entrants[b], index, 0.0, true);
                let w = if sa != sb {
                    if sa < sb { a } else { b }
                } else {
                    let ea = entrants[a].skill + entrants[a].form + 0.5 * ctx.rng.normal();
                    let eb = entrants[b].skill + entrants[b].form + 0.5 * ctx.rng.normal();
                    if ea <= eb { a } else { b }
                };
                let l = if w == a { b } else { a };
                matches_won[w] += 1;
                out_at[l] = stage;
                matches.push(Match { stage, a: entrants[a].id, b: entrants[b].id, a_score: sa, b_score: sb, winner: entrants[w].id });
                next.push(w);
            }
            field = next;
        }
        let champion = field[0];
        out_at[champion] = stage + 1;
        // Bracket players rank by how far they got (everyone out in one stage shares the
        // place: T3, T5, T9…); the rest by stroke play, and they missed the cut.
        let in_bracket: Vec<bool> = (0..n).map(|i| seeds.contains(&i)).collect();
        let mut keys: Vec<(i64, u32)> = order
            .iter()
            .map(|&i| {
                let k = if in_bracket[i] { -(1_000_000 + out_at[i] as i64 * 1000) } else { total(i) as i64 };
                (k, i as u32)
            })
            .collect();
        keys.sort();
        let placed = place(&keys);
        return finish(spec, entrants, &rounds, &in_bracket, &matches_won, placed, cut_line, matches);
    }

    // A tie for the win goes to a sudden-death playoff, drawn from each player's game.
    let lead = total(order[0]);
    let leaders: Vec<usize> = order.iter().cloned().filter(|&i| alive[i] && total(i) == lead).collect();
    let mut winner = order[0];
    if leaders.len() > 1 {
        let mut best = f64::INFINITY;
        for &i in &leaders {
            let e = &entrants[i];
            let draw = e.skill + e.form + e.spread * 0.4 * ctx.rng.normal();
            if draw < best {
                best = draw;
                winner = i;
            }
        }
    }
    let mut keys: Vec<(i64, u32)> = order.iter().map(|&i| (total(i) as i64 + if alive[i] { 0 } else { 10_000 }, i as u32)).collect();
    keys.sort_by_key(|&(k, i)| (k, i as usize != winner, entrants[i as usize].id));
    let mut placed = place(&keys);
    if leaders.len() > 1 {
        for p in placed.iter_mut() {
            if p.0 as usize == winner {
                *p = (p.0, 1, false);
            } else if leaders.contains(&(p.0 as usize)) {
                *p = (p.0, 2, leaders.len() > 2);
            }
        }
    }
    finish(spec, entrants, &rounds, &alive, &matches_won, placed, cut_line, matches)
}

#[allow(clippy::too_many_arguments)]
fn finish(
    spec: &EventSpec,
    entrants: &[Entrant],
    rounds: &[Vec<i32>],
    alive: &[bool],
    matches_won: &[u32],
    placed: Vec<(u32, u32, bool)>,
    cut_line: Option<i32>,
    matches: Vec<Match>,
) -> Board {
    let s = strength(entrants);
    let field = entrants.len() as u32;
    let mut lines: Vec<Line> = placed
        .into_iter()
        .map(|(i, pos, tied)| {
            let i = i as usize;
            let total: i32 = rounds[i].iter().sum();
            Line {
                id: entrants[i].id,
                rounds: rounds[i].clone(),
                total,
                to_par: total - spec.par * rounds[i].len() as i32,
                pos,
                tied,
                made_cut: alive[i],
                matches_won: matches_won[i],
                points: if alive[i] { position_points(spec.points, s, pos, field) } else { 0.0 },
            }
        })
        .collect();
    lines.sort_by_key(|l| (l.pos, l.id));
    let winner = lines[0].id;
    Board { event: spec.id.clone(), lines, winner, cut_line, matches, strength: s }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::field::generate;

    fn spec(rounds: u32, cut: Option<u32>, match_play: bool) -> EventSpec {
        EventSpec { id: "test-am".into(), rounds, par: 72, difficulty: 0.0, cut, cut_after: 2, match_play, bracket: 64, points: 40.0 }
    }

    fn entrants(n: usize) -> Vec<Entrant> {
        generate(3, n)
            .into_iter()
            .map(|g| Entrant { id: g.id, skill: g.skill, spread: g.spread, composure: g.composure, form: 0.0, played: vec![] })
            .collect()
    }

    #[test]
    fn stroke_play_has_a_winner_a_cut_and_sensible_scores() {
        let es = entrants(144);
        let b = simulate(&spec(4, Some(60), false), &es, 9);
        assert_eq!(b.lines.len(), 144);
        assert_eq!(b.lines[0].pos, 1);
        assert!(!b.lines[0].tied, "a playoff settles the win");
        let made = b.lines.iter().filter(|l| l.made_cut).count();
        assert!((60..80).contains(&made), "top 60 and ties: {made}");
        assert!(b.lines.iter().filter(|l| l.made_cut).all(|l| l.rounds.len() == 4));
        assert!(b.lines.iter().filter(|l| !l.made_cut).all(|l| l.rounds.len() == 2 && l.points == 0.0));
        // A strong amateur field: the winner is under par, the median near +6 for 72 holes.
        assert!(b.lines[0].to_par < 0 && b.lines[0].to_par > -25, "winner {}", b.lines[0].to_par);
        let mid = b.lines[72].to_par;
        assert!(mid > 0 && mid < 20, "median {mid}");
        assert!(b.lines.windows(2).all(|w| w[0].pos <= w[1].pos));
    }

    #[test]
    fn the_same_seed_gives_the_same_board() {
        let es = entrants(90);
        assert_eq!(simulate(&spec(3, None, false), &es, 5), simulate(&spec(3, None, false), &es, 5));
        assert_ne!(simulate(&spec(3, None, false), &es, 5), simulate(&spec(3, None, false), &es, 6));
    }

    #[test]
    fn your_played_rounds_count_as_played_and_the_field_does_not_move() {
        let mut es = entrants(90);
        let base = simulate(&spec(3, None, false), &es, 5);
        es[0].played = vec![Some(62), None, Some(64)];
        let b = simulate(&spec(3, None, false), &es, 5);
        let me = b.lines.iter().find(|l| l.id == es[0].id).unwrap();
        assert_eq!(me.rounds[0], 62);
        assert_eq!(me.rounds[2], 64);
        assert_eq!(me.pos, 1, "62-?-64 wins an amateur event");
        // Everyone else's first two rounds are exactly what they were. (The last round can
        // move: who is within three of the lead, and so under pressure, depends on you.)
        for l in &b.lines {
            if l.id != es[0].id {
                assert_eq!(l.rounds[..2], base.lines.iter().find(|x| x.id == l.id).unwrap().rounds[..2]);
            }
        }
    }

    #[test]
    fn better_golfers_win_more_often_but_not_always() {
        let es = entrants(120);
        let best = es.iter().min_by(|a, b| a.skill.partial_cmp(&b.skill).unwrap()).unwrap().id;
        let wins = (0..200).filter(|&s| simulate(&spec(3, None, false), &es, s).winner == best).count();
        assert!(wins > 8 && wins < 120, "the best player won {wins} of 200");
    }

    #[test]
    fn match_play_ends_with_one_champion_who_won_every_match() {
        let es = entrants(156);
        let b = simulate(&spec(2, None, true), &es, 11);
        assert_eq!(b.matches.len(), 63);
        assert_eq!(b.lines[0].matches_won, 6);
        assert_eq!(b.lines[0].id, b.winner);
        assert_eq!(b.lines[1].pos, 2);
        assert!(b.lines[2].tied && b.lines[2].pos == 3, "semi-final losers share third");
        assert!(b.lines.iter().filter(|l| l.matches_won == 0 && l.pos <= 64).count() > 0);
    }

    #[test]
    fn points_reward_winning_and_strong_fields() {
        assert!(position_points(40.0, 1.0, 1, 100) > position_points(40.0, 1.0, 2, 100) * 1.2);
        assert!(position_points(40.0, 1.4, 5, 100) > position_points(40.0, 1.0, 5, 100));
        assert_eq!(position_points(40.0, 1.0, 0, 100), 0.0);
    }
}

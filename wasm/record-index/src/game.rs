//! 読み込んだ棋譜 (本譜とメタ情報) と、インデクスのエントリーの生成。
//! 仕様は specs/record-index.md の「局面キー」「nextMove」「メタ情報」を参照。

use crate::record::{NodeMove, Record, SpecialType};
use shogihome_shogi::board::{Board, BLACK};
use shogihome_shogi::moves::pack_usi;
use shogihome_shogi::zobrist;
use std::collections::HashSet;

/// メタ情報のうちインデクスに使うもの (tsshogi の RecordMetadataKey に対応する)
#[derive(Default, Debug, Clone)]
pub struct Metadata {
    pub black_name: Option<String>,
    pub white_name: Option<String>,
    pub shitate_name: Option<String>,
    pub uwate_name: Option<String>,
    pub start_datetime: Option<String>,
    pub end_datetime: Option<String>,
    pub date: Option<String>,
    pub tournament: Option<String>,
}

pub struct Game {
    pub record: Record,
    pub metadata: Metadata,
}

/// 結果 (先手・後手から見た勝敗)
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum GameResult {
    Unknown = 0,
    BlackWin = 1,
    WhiteWin = 2,
    Draw = 3,
}

/// nextMove の特殊な値
pub const NEXT_MOVE_NONE: u16 = 0xffff;
pub const NEXT_MOVE_SPECIAL: u16 = 0x8000;

/// 日付が不明であることを表す値
pub const DATE_UNKNOWN: u32 = 0xffff_ffff;

/// 文字列のメタ情報の長さの上限 (文字数)
const MAX_STRING_CHARS: usize = 64;

pub struct Entry {
    pub hash: u64,
    pub ply: u16,
    pub next_move: u16,
}

pub struct IndexedGame {
    pub entries: Vec<Entry>,
    /// 本譜の局面 (手数 0 から)。テストで tsshogi と比べるために使う。
    pub positions: Vec<Board>,
    pub result: GameResult,
    /// 1970-01-01 からの日数
    pub date: u32,
    pub black: String,
    pub white: String,
    pub tournament: String,
    pub start_datetime: String,
}

fn next_move_code(mv: Option<&NodeMove>) -> u16 {
    match mv {
        None | Some(NodeMove::Root) => NEXT_MOVE_NONE,
        Some(NodeMove::Move(m)) => pack_usi(&m.usi_move()) as u16,
        Some(NodeMove::Special(t, _)) => NEXT_MOVE_SPECIAL | *t as u16,
    }
}

/// 終局の手と、その局面の手番から結果を決める。
fn classify_result(last: Option<&NodeMove>, turn: u8) -> GameResult {
    use SpecialType::*;
    let Some(NodeMove::Special(t, _)) = last else {
        return GameResult::Unknown;
    };
    let mover_wins = match t {
        Resign | Timeout | Mate | FoulLose | LoseByDefault => false,
        FoulWin | EnteringOfKing | WinByDefault | Try => true,
        RepetitionDraw | Impass | Draw | MaxMoves => return GameResult::Draw,
        Interrupt | NoMate | Any => return GameResult::Unknown,
    };
    if mover_wins == (turn == BLACK) {
        GameResult::BlackWin
    } else {
        GameResult::WhiteWin
    }
}

fn truncate(s: &str) -> String {
    let s = crate::text::js_trim(s);
    s.chars().take(MAX_STRING_CHARS).collect()
}

fn first_non_empty(values: &[&Option<String>]) -> String {
    for v in values {
        if let Some(s) = v {
            let t = truncate(s);
            if !t.is_empty() {
                return t;
            }
        }
    }
    String::new()
}

/// 1970-01-01 からの日数 (Howard Hinnant の days_from_civil)
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn to_ascii_digit(c: char) -> Option<u32> {
    match c {
        '0'..='9' => Some(c as u32 - '0' as u32),
        '０'..='９' => Some(c as u32 - '０' as u32),
        _ => None,
    }
}

/// 日付の文字列から年・月・日を緩く読み取る。区切りは `/`・`-`・`年月日` のいずれでもよい。
pub fn parse_date(s: &str) -> Option<u32> {
    let chars: Vec<char> = s.chars().collect();
    let read_number = |i: &mut usize, min: usize, max: usize| -> Option<i64> {
        let start = *i;
        let mut v: i64 = 0;
        while *i < chars.len() && *i - start < max {
            match to_ascii_digit(chars[*i]) {
                Some(d) => v = v * 10 + d as i64,
                None => break,
            }
            *i += 1;
        }
        if *i - start < min {
            return None;
        }
        Some(v)
    };
    for begin in 0..chars.len() {
        if begin > 0 && to_ascii_digit(chars[begin - 1]).is_some() {
            continue;
        }
        let mut i = begin;
        let Some(year) = read_number(&mut i, 4, 4) else { continue };
        if i >= chars.len() || !matches!(chars[i], '/' | '-' | '年') {
            continue;
        }
        i += 1;
        let Some(month) = read_number(&mut i, 1, 2) else { continue };
        if i >= chars.len() || !matches!(chars[i], '/' | '-' | '月') {
            continue;
        }
        i += 1;
        let Some(day) = read_number(&mut i, 1, 2) else { continue };
        if i < chars.len() && to_ascii_digit(chars[i]).is_some() {
            continue;
        }
        if !(1..=12).contains(&month) || !(1..=31).contains(&day) || year < 1000 {
            continue;
        }
        let days = days_from_civil(year, month, day);
        if days < 0 {
            continue;
        }
        return Some(days as u32);
    }
    None
}

impl Game {
    pub fn index(mut self) -> IndexedGame {
        let mainline = self.record.mainline();
        let mut entries = Vec::new();
        let mut positions = Vec::with_capacity(mainline.len());
        let mut seen = HashSet::new();
        for (ply, (position, next)) in mainline.iter().enumerate() {
            let hash = zobrist::hash(position);
            if seen.insert(hash) && ply <= u16::MAX as usize {
                entries.push(Entry {
                    hash,
                    ply: ply as u16,
                    next_move: next_move_code(next.as_ref()),
                });
            }
        }
        let (last_position, last) = mainline.last().expect("mainline has the initial position");
        let result = classify_result(last.as_ref(), last_position.turn);
        positions.extend(mainline.into_iter().map(|(p, _)| p));
        let m = &self.metadata;
        let date = [&m.start_datetime, &m.date, &m.end_datetime]
            .iter()
            .filter_map(|v| v.as_deref().and_then(parse_date))
            .next()
            .unwrap_or(DATE_UNKNOWN);
        IndexedGame {
            entries,
            positions,
            result,
            date,
            black: first_non_empty(&[&m.black_name, &m.shitate_name]),
            white: first_non_empty(&[&m.white_name, &m.uwate_name]),
            tournament: first_non_empty(&[&m.tournament]),
            start_datetime: first_non_empty(&[&m.start_datetime]),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(parse_date("1970/01/01"), Some(0));
        assert_eq!(parse_date("2024/05/01 10:00:00"), Some(19844));
        assert_eq!(parse_date("2024年5月1日(水)"), Some(19844));
        assert_eq!(parse_date("２０２４年５月１日"), Some(19844));
        assert_eq!(parse_date("2024-05-01T10:00:00"), Some(19844));
        assert_eq!(parse_date("令和6年5月1日"), None);
        assert_eq!(parse_date("2024/13/01"), None);
        assert_eq!(parse_date("12024/05/01"), None);
        assert_eq!(parse_date(""), None);
    }
}

//! KIF 形式の読み込みと、KI2 形式と共通の処理。
//! tsshogi の importKIF・importKI2 (kakinoki.ts) と同じ規則で本譜とメタ情報を読む。
//! KI2 形式に固有の行 (指し手・変化・終局) は ki2.rs で読む。
//!
//! 消費時間・コメント・しおりはインデクスに使わないため読まない。

use crate::game::{Game, Metadata};
use crate::ki2;
use crate::record::{NodeMove, Record, SpecialType};
use crate::text::{char_to_number, char_to_piece_type, js_trim, string_to_number, string_to_piece_type};
use shogihome_shogi::board::*;
use shogihome_shogi::moves::{create_move, From, UsiMove};

#[derive(PartialEq, Eq, Clone, Copy)]
enum LineType {
    ProgramComment,
    Handicap,
    BlackHand,
    WhiteHand,
    Board,
    BlackTurn,
    WhiteTurn,
    Move,
    Move2,
    Branch,
    Comment,
    Bookmark,
    EndOfGame,
    Metadata,
    Unknown,
}

impl LineType {
    fn is_position(self) -> bool {
        matches!(
            self,
            LineType::Handicap
                | LineType::BlackHand
                | LineType::WhiteHand
                | LineType::Board
                | LineType::BlackTurn
                | LineType::WhiteTurn
        )
    }
}

struct ParsedLine<'a> {
    line_type: LineType,
    /// 接頭辞を取り除いた残り (取り除かない種類では行全体)
    data: &'a str,
    metadata_key: &'a str,
}

fn strip_one_of<'a>(s: &'a str, prefixes: &[&str]) -> Option<&'a str> {
    prefixes.iter().find_map(|p| s.strip_prefix(p))
}

/// `^(先|下)手の持駒[：:]` のような接頭辞
fn strip_hand_prefix<'a>(line: &'a str, first: [&str; 2]) -> Option<&'a str> {
    let rest = strip_one_of(line, &first)?;
    let rest = rest.strip_prefix("手の持駒")?;
    strip_one_of(rest, &["：", ":"])
}

fn skip_spaces(s: &str) -> &str {
    s.trim_start_matches(' ')
}

/// `^ *[0-9]+ +`
fn is_move_line(line: &str) -> bool {
    let s = skip_spaces(line);
    let digits = s.len() - s.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    digits > 0 && s[digits..].starts_with(' ')
}

/// tsshogi の parseLine
fn parse_line(line: &str) -> ParsedLine<'_> {
    let whole = |t| ParsedLine { line_type: t, data: line, metadata_key: "" };
    let rest = |t, d| ParsedLine { line_type: t, data: d, metadata_key: "" };
    if line.starts_with('#') {
        return whole(LineType::ProgramComment);
    }
    if let Some(d) = line.strip_prefix("手合割").and_then(|r| strip_one_of(r, &["：", ":"])) {
        return rest(LineType::Handicap, d);
    }
    if let Some(d) = strip_hand_prefix(line, ["先", "下"]) {
        return rest(LineType::BlackHand, d);
    }
    if let Some(d) = strip_hand_prefix(line, ["後", "上"]) {
        return rest(LineType::WhiteHand, d);
    }
    if line.starts_with('|') {
        return whole(LineType::Board);
    }
    if line.starts_with("先手番") || line.starts_with("下手番") {
        return whole(LineType::BlackTurn);
    }
    if line.starts_with("後手番") || line.starts_with("上手番") {
        return whole(LineType::WhiteTurn);
    }
    if is_move_line(line) {
        return whole(LineType::Move);
    }
    let indent = line.trim_start_matches([' ', '\u{3000}']);
    if indent.starts_with(['▲', '△', '▼', '▽', '☗', '☖']) {
        return whole(LineType::Move2);
    }
    if let Some(d) = indent.strip_prefix("変化").and_then(|r| strip_one_of(r, &["：", ":"])) {
        return rest(LineType::Branch, d.trim_start_matches([' ', '\u{3000}']));
    }
    if let Some(d) = line.strip_prefix('*') {
        return rest(LineType::Comment, d);
    }
    if let Some(d) = line.strip_prefix('&') {
        return rest(LineType::Bookmark, d);
    }
    if let Some(d) = line.strip_prefix("まで") {
        // `^まで、?([0-9]+手で)?`
        let d = d.strip_prefix('、').unwrap_or(d);
        let digits = d.len() - d.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        let d = if digits > 0 && d[digits..].starts_with("手で") { &d[digits + "手で".len()..] } else { d };
        return rest(LineType::EndOfGame, d);
    }
    // `^[^ ：:]+[：:]`
    if let Some(pos) = line.find(['：', ':', ' ']) {
        let c = line[pos..].chars().next().unwrap();
        if pos > 0 && c != ' ' {
            return ParsedLine {
                line_type: LineType::Metadata,
                data: &line[pos + c.len_utf8()..],
                metadata_key: &line[..pos],
            };
        }
    }
    whole(LineType::Unknown)
}

fn read_handicap(position: &mut Board, data: &str) {
    let sfen = match js_trim(data) {
        "平手" => "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
        "香落ち" => "lnsgkgsn1/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1",
        "右香落ち" => "1nsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1",
        "角落ち" => "lnsgkgsnl/1r7/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1",
        "飛車落ち" => "lnsgkgsnl/7b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1",
        "飛香落ち" => "lnsgkgsn1/7b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1",
        "二枚落ち" => "lnsgkgsnl/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1",
        "四枚落ち" => "1nsgkgsn1/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1",
        "六枚落ち" => "2sgkgs2/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1",
        "八枚落ち" => "3gkg3/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1",
        "十枚落ち" => "4k4/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1",
        "その他" => "9/9/9/9/9/9/9/9/9 b - 1",
        // 柿木将棋で規定していない値は無視する (tsshogi と同じ)
        _ => return,
    };
    *position = Board::parse_sfen(sfen).expect("valid handicap SFEN");
}

/// tsshogi の readBoard。盤面図の 1 行を読む。
fn read_board(position: &mut Board, data: &str) -> Result<(), String> {
    let chars: Vec<char> = data.chars().collect();
    if chars.len() < 21 {
        return Err(format!("invalid board: {}", data));
    }
    let Some(rank) = char_to_number(chars[20]) else {
        return Err(format!("invalid board: {}", data));
    };
    for x in 0..9 {
        let file = 9 - x as u8;
        let index = x * 2 + 1;
        // tsshogi は範囲外の段にも書き込むが、局面には現れないため無視する
        if !(1..=9).contains(&rank) {
            continue;
        }
        let square = square_index(file, rank as u8);
        match char_to_piece_type(chars[index + 1]) {
            None => position.squares[square] = 0,
            Some(t) => {
                let color = if chars[index] != 'v' { BLACK } else { WHITE };
                position.squares[square] = make_piece(color, t);
            }
        }
    }
    Ok(())
}

/// tsshogi の readHand。持ち駒の行を読む。
fn read_hand(position: &mut Board, color: u8, data: &str) -> Result<(), String> {
    for section in data.split([' ', '\u{3000}']) {
        if section.is_empty() || section == "なし" {
            continue;
        }
        let mut chars = section.chars();
        let piece = chars.next().unwrap();
        let number = chars.as_str();
        let Some(t) = char_to_piece_type(piece) else {
            return Err(format!("invalid hand piece: {}", section));
        };
        let n = string_to_number(number).unwrap_or(1).max(1);
        // tsshogi は持ち駒になれない種類も保持するが、局面には現れないため無視する
        if is_hand_type(t) {
            position.hands[color as usize][t as usize] += n as i32;
        }
    }
    Ok(())
}

pub(crate) const PIECE_NAMES: [&str; 19] = [
    "王", "玉", "飛", "龍", "竜", "角", "馬", "金", "銀", "成銀", "全", "桂", "成桂", "圭", "香", "成香", "杏", "歩", "と",
];

const FULL_WIDTH_FILES: [char; 9] = ['１', '２', '３', '４', '５', '６', '７', '８', '９'];
const KANJI_RANKS: [char; 9] = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

struct RegularMove {
    number: i64,
    /// None は「同」
    to: Option<(u8, u8)>,
    piece: u8,
    promote: bool,
    /// None は「打」
    from: Option<(u8, u8)>,
}

/// 先頭の `^ *([0-9]+) +` を読み、手数と残りを返す。
fn read_number_prefix(data: &str) -> Option<(i64, &str)> {
    let s = skip_spaces(data);
    let digits = s.len() - s.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    if digits == 0 || !s[digits..].starts_with(' ') {
        return None;
    }
    // JavaScript の Number と同じく大きな値も扱えるよう、桁あふれは飽和させる
    let number = s[..digits].bytes().fold(0i64, |v, d| v.saturating_mul(10).saturating_add((d - b'0') as i64));
    Some((number, skip_spaces(&s[digits..])))
}

/// tsshogi の moveRegExp に相当する。
fn match_regular_move(data: &str) -> Option<RegularMove> {
    let (number, s) = read_number_prefix(data)?;
    let s = s.strip_prefix(['▲', '△', '▼', '▽']).unwrap_or(s);
    let (to, s) = if let Some(rest) = s.strip_prefix('同') {
        (None, rest.trim_start_matches('\u{3000}'))
    } else {
        let mut chars = s.chars();
        let file = chars.next()?;
        let rank = chars.next()?;
        let file = FULL_WIDTH_FILES.iter().position(|&c| c == file)? as u8 + 1;
        let rank = KANJI_RANKS.iter().position(|&c| c == rank)? as u8 + 1;
        (Some((file, rank)), chars.as_str())
    };
    let name = PIECE_NAMES.iter().find(|n| s.starts_with(**n))?;
    let piece = string_to_piece_type(name)?;
    let s = s[name.len()..].trim_start_matches('\u{3000}');
    let (promote, s) = match s.strip_prefix('成') {
        Some(rest) => (true, rest),
        None => (false, s),
    };
    let from = if s.starts_with('打') {
        None
    } else {
        let b = s.as_bytes();
        if b.len() < 4 || b[0] != b'(' || b[3] != b')' || !(b'1'..=b'9').contains(&b[1]) || !(b'1'..=b'9').contains(&b[2]) {
            return None;
        }
        Some((b[1] - b'0', b[2] - b'0'))
    };
    Some(RegularMove { number, to, piece, promote, from })
}

/// tsshogi の specialMoveRegExp に相当する。手数と名前を返す。
fn match_special_move(data: &str) -> Option<(i64, &str)> {
    let (number, s) = read_number_prefix(data)?;
    let end = s.find([' ', '\u{3000}']).unwrap_or(s.len());
    if end == 0 {
        return None;
    }
    Some((number, &s[..end]))
}

pub(crate) fn special_type_by_name(name: &str) -> Option<SpecialType> {
    Some(match name {
        "中断" => SpecialType::Interrupt,
        "投了" => SpecialType::Resign,
        "持将棋" => SpecialType::Impass,
        "千日手" => SpecialType::RepetitionDraw,
        "詰み" | "詰" => SpecialType::Mate,
        "不詰" => SpecialType::NoMate,
        "切れ負け" => SpecialType::Timeout,
        "反則勝ち" => SpecialType::FoulWin,
        "反則負け" => SpecialType::FoulLose,
        "入玉勝ち" => SpecialType::EnteringOfKing,
        "不戦勝" => SpecialType::WinByDefault,
        "不戦敗" => SpecialType::LoseByDefault,
        _ => return None,
    })
}

/// tsshogi の readMove
fn read_move(record: &mut Record, data: &str) -> Result<(), String> {
    if let Some(m) = match_regular_move(data) {
        if m.number == 0 {
            return Err(format!("invalid move number: {}", data));
        }
        record.goto(m.number - 1);
        let to = match m.to {
            Some((file, rank)) => square_index(file, rank) as u8,
            None => match record.current_move() {
                NodeMove::Move(last) => last.to,
                _ => return Err(format!("invalid destination: {}", data)),
            },
        };
        let from = match m.from {
            Some((file, rank)) => From::Square(square_index(file, rank) as u8),
            None => From::Drop(m.piece),
        };
        let Some(mut mv) = create_move(record.position(), &UsiMove { from, to, promote: false }) else {
            return Err(format!("invalid move: {}", data));
        };
        mv.promote = m.promote;
        record.append(NodeMove::Move(mv));
        return Ok(());
    }
    if let Some((number, name)) = match_special_move(data) {
        record.goto(number - 1);
        let mv = match special_type_by_name(name) {
            Some(t) => NodeMove::special(t),
            None => NodeMove::any(name.to_string()),
        };
        record.append(mv);
        return Ok(());
    }
    Err(format!("invalid move: {}", data))
}

fn set_metadata(metadata: &mut Metadata, key: &str, value: &str) {
    let slot = match key {
        "先手" => &mut metadata.black_name,
        "後手" => &mut metadata.white_name,
        "下手" => &mut metadata.shitate_name,
        "上手" => &mut metadata.uwate_name,
        "開始日時" => &mut metadata.start_datetime,
        "終了日時" => &mut metadata.end_datetime,
        "対局日" => &mut metadata.date,
        "棋戦" => &mut metadata.tournament,
        _ => return,
    };
    *slot = Some(value.to_string());
}

#[derive(PartialEq, Eq, Clone, Copy)]
enum Format {
    Kif,
    Ki2,
}

/// tsshogi の importKIF
pub fn import_kif(data: &str) -> Result<Game, String> {
    import_kakinoki(data, Format::Kif)
}

/// tsshogi の importKI2
pub fn import_ki2(data: &str) -> Result<Game, String> {
    import_kakinoki(data, Format::Ki2)
}

/// tsshogi の importKakinoki
fn import_kakinoki(data: &str, format: Format) -> Result<Game, String> {
    let mut metadata = Metadata::default();
    let mut position = Board::parse_sfen(STANDARD_SFEN).unwrap();
    let mut record: Option<Record> = None;
    for line in data.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.is_empty() {
            continue;
        }
        let parsed = parse_line(line);
        if record.is_some() && parsed.line_type.is_position() {
            return Err(format!("invalid line: {}", line));
        }
        match parsed.line_type {
            LineType::Metadata => set_metadata(&mut metadata, parsed.metadata_key, parsed.data),
            LineType::Handicap => read_handicap(&mut position, parsed.data),
            LineType::BlackHand => read_hand(&mut position, BLACK, parsed.data)?,
            LineType::WhiteHand => read_hand(&mut position, WHITE, parsed.data)?,
            LineType::Board => read_board(&mut position, parsed.data)?,
            LineType::BlackTurn => position.turn = BLACK,
            LineType::WhiteTurn => position.turn = WHITE,
            LineType::Move if format == Format::Kif => {
                let r = record.get_or_insert_with(|| Record::new(position.clone()));
                read_move(r, parsed.data)?;
            }
            LineType::Move2 if format == Format::Ki2 => {
                let r = record.get_or_insert_with(|| Record::new(position.clone()));
                ki2::read_moves(r, parsed.data)?;
            }
            LineType::Move | LineType::Move2 => return Err(format!("invalid line: {}", line)),
            // KIF では指し手に手数が付いているため読む必要がない。
            // KI2 でも、指し手が始まる前 (ヘッダー部) にあるものは無視する。
            LineType::Branch => {
                if let (Format::Ki2, Some(r)) = (format, record.as_mut()) {
                    ki2::read_branch(r, parsed.data)?;
                }
            }
            // KIF では終局の手が指し手としても書かれているため読む必要がない。
            LineType::EndOfGame => {
                if format == Format::Ki2 {
                    let r = record.get_or_insert_with(|| Record::new(position.clone()));
                    ki2::read_end_of_game(r, parsed.data);
                }
            }
            LineType::Comment
            | LineType::Bookmark
            | LineType::ProgramComment
            | LineType::Unknown => {}
        }
    }
    let record = record.unwrap_or_else(|| Record::new(position.clone()));
    Ok(Game { record, metadata })
}

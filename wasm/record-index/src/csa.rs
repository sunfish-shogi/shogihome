//! CSA 形式の読み込み。tsshogi の importCSA (csa.ts) と同じ規則で本譜とメタ情報を読む。
//!
//! 消費時間とコメントはインデクスに使わないため読まない。

use crate::game::{Game, Metadata};
use crate::record::{NodeMove, Record, SpecialType};
use shogihome_shogi::board::*;
use shogihome_shogi::moves::{create_move, From, UsiMove};

fn piece_type_by_name(name: &[u8]) -> Option<u8> {
    Some(match name {
        b"FU" => PAWN,
        b"KY" => LANCE,
        b"KE" => KNIGHT,
        b"GI" => SILVER,
        b"KI" => GOLD,
        b"KA" => BISHOP,
        b"HI" => ROOK,
        b"OU" => KING,
        b"TO" => PROM_PAWN,
        b"NY" => PROM_LANCE,
        b"NK" => PROM_KNIGHT,
        b"NG" => PROM_SILVER,
        b"UM" => HORSE,
        b"RY" => DRAGON,
        _ => return None,
    })
}

fn color_by_sign(sign: u8) -> u8 {
    if sign == b'+' {
        BLACK
    } else {
        WHITE
    }
}

/// 筋と段の数字からマスの番号を求める。
/// 筋か段の一方が 0 の不正な値も、tsshogi の Square.index と同じ式で計算する。盤の外になる場合は None を返す。
fn square(file: u8, rank: u8) -> Option<u8> {
    let index = (rank as i32 - b'1' as i32) * 9 + (b'9' as i32 - file as i32);
    (0..81).contains(&index).then_some(index as u8)
}

/// `^PI([1-9]{2}[A-Z]{2})*$` に一致すれば、平手から駒を取り除いた局面を返す。
fn read_standard_position(line: &str) -> Option<Board> {
    let (sections, rest) = line.strip_prefix("PI")?.as_bytes().as_chunks::<4>();
    let valid = rest.is_empty()
        && sections.iter().all(|s| {
            s[..2].iter().all(|c| (b'1'..=b'9').contains(c)) && s[2..].iter().all(u8::is_ascii_uppercase)
        });
    if !valid {
        return None;
    }
    let mut position = Board::parse_sfen(STANDARD_SFEN).unwrap();
    for s in sections {
        position.squares[square(s[0], s[1])? as usize] = 0;
    }
    Some(position)
}

/// `^P[1-9]( \* ?|[-+][A-Z][A-Z]){9}$` に一致するかどうか。
fn is_rank(line: &str) -> bool {
    let mut rest = match line.as_bytes() {
        [b'P', b'1'..=b'9', rest @ ..] => rest,
        _ => return false,
    };
    for _ in 0..9 {
        match rest {
            [b' ', b'*', tail @ ..] => {
                rest = match tail {
                    // 次のマスの先頭の空白
                    [b' ', b'*', ..] => tail,
                    [b' ', after @ ..] => after,
                    _ => tail,
                };
            }
            [b'+' | b'-', b'A'..=b'Z', b'A'..=b'Z', tail @ ..] => {
                rest = tail;
            }
            _ => return false,
        }
    }
    rest.is_empty()
}

/// tsshogi の parseRank。is_rank に一致する行を読む。
///
/// 空きマスは正しくは " * " だが、連続する空白が 1 つにまとめられた " * * " のような行もあるため、
/// 3 文字先が "*" であれば 1 文字戻る。それ以外で空白が足りない行 (" *-HI" など) は、
/// tsshogi と同じく駒の名前の位置がずれてエラーになる。
fn read_rank(position: &mut Board, line: &str) -> Result<(), String> {
    let b = line.as_bytes();
    let rank = b[1] - b'0';
    let mut begin = 2;
    for file in (1..=9).rev() {
        let section = b.get(begin..).unwrap_or_default();
        begin += 3;
        if b.get(begin) == Some(&b'*') {
            begin -= 1;
        }
        if section.first() == Some(&b' ') {
            continue;
        }
        let t = section.get(1..3).and_then(piece_type_by_name).ok_or_else(|| invalid_piece(line))?;
        position.squares[square_index(file, rank)] = make_piece(color_by_sign(section[0]), t);
    }
    Ok(())
}

fn invalid_piece(line: &str) -> String {
    format!("invalid piece name: {}", line)
}

/// tsshogi の parsePieces。`P+` または `P-` で始まる行を読む。
fn read_pieces(position: &mut Board, line: &str) -> Result<(), String> {
    let b = line.as_bytes();
    let color = color_by_sign(b[1]);
    for section in b[2..].chunks_exact(4) {
        if section == b"00AL" {
            let counts = count_missing_pieces(position);
            for t in PAWN..=ROOK {
                position.hands[color as usize][t as usize] += counts[t as usize];
            }
            return Ok(());
        }
        let t = piece_type_by_name(&section[2..]).ok_or_else(|| invalid_piece(line))?;
        // JavaScript の Number(" ") は 0 になる
        let is_zero = |c: u8| c == b'0' || c == b' ';
        if is_zero(section[0]) || is_zero(section[1]) {
            // 玉などの持ち駒になれない種類は局面に現れないため無視する
            if is_hand_type(t) {
                position.hands[color as usize][t as usize] += 1;
            }
        } else if section[0].is_ascii_digit() && section[1].is_ascii_digit() {
            if let Some(sq) = square(section[0], section[1]) {
                position.squares[sq as usize] = make_piece(color, t);
            }
        }
    }
    Ok(())
}

/// tsshogi の countNotExistingPieces。盤上にも駒台にも無い駒の数を種類ごとに返す。
fn count_missing_pieces(position: &Board) -> [i32; 8] {
    // 歩・香・桂・銀・金・角・飛・玉
    let mut counts = [0, 18, 4, 4, 4, 4, 2, 2, 2];
    for &piece in position.squares.iter().filter(|&&p| p != 0) {
        counts[unpromote(piece_type(piece)) as usize] -= 1;
    }
    let mut result = [0; 8];
    for t in PAWN..=ROOK {
        let t = t as usize;
        result[t] = counts[t] - position.hands[0][t] - position.hands[1][t];
    }
    result
}

/// `^[-+][0-9]{4}[A-Z]{2}`
fn is_move(b: &[u8]) -> bool {
    b.len() >= 7
        && matches!(b[0], b'+' | b'-')
        && b[1..5].iter().all(u8::is_ascii_digit)
        && b[5..7].iter().all(u8::is_ascii_uppercase)
}

/// tsshogi の parseMove
fn read_move(record: &mut Record, line: &str) -> Result<(), String> {
    let error = || format!("invalid move: {}", line);
    let b = line.as_bytes();
    let position = record.position();
    if color_by_sign(b[0]) != position.turn {
        return Err(format!("invalid turn: {}", line));
    }
    let t = piece_type_by_name(&b[5..7]).ok_or_else(|| invalid_piece(line))?;
    let to = square(b[3], b[4]).ok_or_else(error)?;
    let from = if &b[1..3] == b"00" {
        From::Drop(t)
    } else {
        From::Square(square(b[1], b[2]).ok_or_else(error)?)
    };
    let mut mv = create_move(position, &UsiMove { from, to, promote: false }).ok_or_else(error)?;
    // CSA 形式の駒の種類は動かした後のものなので、盤上の駒と違う場合は成る手になる
    if mv.piece_type != t {
        if promote(mv.piece_type) != t {
            return Err(error());
        }
        mv.promote = true;
    }
    record.append(NodeMove::Move(mv));
    Ok(())
}

/// tsshogi の getSpecialMoveByName。name は先頭の `%` を含まない。
fn special_move_by_name(name: &str, turn: u8) -> NodeMove {
    let illegal_action = |color| if color == turn { SpecialType::FoulLose } else { SpecialType::FoulWin };
    NodeMove::special(match name {
        "CHUDAN" => SpecialType::Interrupt,
        "TORYO" => SpecialType::Resign,
        "MAX_MOVES" => SpecialType::MaxMoves,
        "JISHOGI" => SpecialType::Impass,
        "HIKIWAKE" => SpecialType::Draw,
        "SENNICHITE" => SpecialType::RepetitionDraw,
        "TSUMI" => SpecialType::Mate,
        "FUZUMI" => SpecialType::NoMate,
        "TIME_UP" => SpecialType::Timeout,
        "ILLEGAL_MOVE" => SpecialType::FoulLose,
        "+ILLEGAL_ACTION" => illegal_action(BLACK),
        "-ILLEGAL_ACTION" => illegal_action(WHITE),
        "KACHI" => SpecialType::EnteringOfKing,
        _ => return NodeMove::any(name.to_string()),
    })
}

fn set_metadata(metadata: &mut Metadata, line: &str) {
    // `^\$([^:]+):(.+)$`
    let Some((key, value)) = line[1..].split_once(':') else { return };
    let slot = match key {
        // tsshogi は表題 (TITLE) として読むが、CSA 形式の EVENT は棋戦名を表すため、棋戦として扱う
        "EVENT" => &mut metadata.tournament,
        "START_TIME" => &mut metadata.start_datetime,
        "END_TIME" => &mut metadata.end_datetime,
        _ => return,
    };
    if !value.is_empty() {
        *slot = Some(value.to_string());
    }
}

/// 指し手が始まる前の部分。最初の手番の行 (`+` または `-`) で終わる。
struct Header {
    position: Board,
    metadata: Metadata,
}

impl Header {
    /// 1 つの文を読む。手番の行であれば true を返す。
    fn read(&mut self, line: &str) -> Result<bool, String> {
        if let Some(name) = line.strip_prefix("N+") {
            if !name.is_empty() {
                self.metadata.black_name = Some(name.to_string());
            }
        } else if let Some(name) = line.strip_prefix("N-") {
            if !name.is_empty() {
                self.metadata.white_name = Some(name.to_string());
            }
        } else if line.starts_with('$') {
            set_metadata(&mut self.metadata, line);
        } else if let Some(position) = read_standard_position(line) {
            self.position = position;
        } else if is_rank(line) {
            read_rank(&mut self.position, line)?;
        } else if line.starts_with("P+") || line.starts_with("P-") {
            read_pieces(&mut self.position, line)?;
        } else if line == "+" || line == "-" {
            self.position.turn = color_by_sign(line.as_bytes()[0]);
            return Ok(true);
        }
        Ok(false)
    }
}

/// 指し手・特殊な指し手・消費時間のいずれかの文かどうか
fn is_move_section(line: &str) -> bool {
    let b = line.as_bytes();
    is_move(b)
        || is_special_move(b)
        || matches!(b, [b'T', b'0'..=b'9', ..])
}

/// `^%[-+A-Z_]+`
fn is_special_move(b: &[u8]) -> bool {
    matches!(b, [b'%', b'-' | b'+' | b'_' | b'A'..=b'Z', ..])
}

/// tsshogi の importCSA
pub fn import_csa(data: &str) -> Result<Game, String> {
    let mut header = Header { position: Board::empty(), metadata: Metadata::default() };
    let mut record: Option<Record> = None;
    for (i, line) in data.split('\n').enumerate() {
        let line = line.strip_suffix('\r').unwrap_or(line);
        // 複数の棋譜を区切る行。最初の棋譜だけを読む。
        if i > 0 && line == "/" {
            break;
        }
        // コメント・対局者名・棋譜情報の行は、"," を含んでいても 1 つの文として扱う
        let max = if line.starts_with(['\'', 'N', '$']) { 1 } else { usize::MAX };
        for statement in line.splitn(max, ',') {
            match &mut record {
                None => {
                    if is_move_section(statement) {
                        return Err(format!("invalid line: {}", statement));
                    }
                    if header.read(statement)? {
                        record = Some(Record::new(header.position.clone()));
                    }
                }
                // 指し手が始まった後の棋譜情報など (中継の棋譜の末尾の $END_TIME など) は無視する
                Some(record) => {
                    if is_move(statement.as_bytes()) {
                        read_move(record, statement)?;
                    } else if is_special_move(statement.as_bytes()) {
                        let turn = record.position().turn;
                        record.append(special_move_by_name(&statement[1..], turn));
                    }
                }
            }
        }
    }
    let Header { position, metadata } = header;
    Ok(Game { record: record.unwrap_or_else(|| Record::new(position)), metadata })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::GameResult;

    #[test]
    fn mainline() {
        let text = "\
V2.2
N+A
N-B
$EVENT:テスト棋戦
$START_TIME:2024/05/01 10:00:00
PI
+
+7776FU,T1
-3334FU
T2
+8822UM
-3122GI
+0045KA
%TORYO
$END_TIME:2024/05/01 11:00:00
/
PI
+
+2726FU
";
        let g = import_csa(text).unwrap().index();
        assert_eq!(g.positions.len(), 6);
        assert_eq!(
            g.positions[5].to_sfen(),
            "lnsgkg1nl/1r5s1/pppppp1pp/6p2/5B3/2P6/PP1PPPPPP/7R1/LNSGKGSNL w b 1"
        );
        assert_eq!(g.result, GameResult::BlackWin);
        assert_eq!(g.date, 19844);
        assert_eq!((g.black.as_str(), g.white.as_str()), ("A", "B"));
        assert_eq!(g.tournament, "テスト棋戦");
    }

    #[test]
    fn collapsed_spaces() {
        let read = |line: &str| {
            assert!(is_rank(line));
            let mut position = Board::empty();
            read_rank(&mut position, line).map(|_| position.to_sfen())
        };
        let expected = "9/1r5b1/9/9/9/9/9/9/9 b - 1";
        assert_eq!(read("P2 * -HI *  *  *  *  * -KA * ").unwrap(), expected);
        assert_eq!(read("P2 * -HI * * * * * -KA *").unwrap(), expected);
        assert!(read("P2 *-HI * * * * * -KA *").is_err());
        assert!(!is_rank("P2 *  *  * "));
        assert!(!is_rank("P2 *  *  *  *  *  *  *  *  *  * "));
    }

    #[test]
    fn remaining_pieces() {
        let g = import_csa("P-51OU\nP+59OU00HI\nP-00AL\n+\n").unwrap().index();
        assert_eq!(g.positions[0].to_sfen(), "4k4/9/9/9/9/9/9/9/4K4 b Rr2b4g4s4n4l18p 1");
    }

    #[test]
    fn errors() {
        // 手番の行が無い
        assert!(import_csa("PI\n+7776FU\n").is_err());
        assert!(import_csa("PI\n+\n-3334FU\n").is_err());
        assert!(import_csa("PI\n+\n+7776XX\n").is_err());
        assert!(import_csa("PI\n+\n+7776GI\n").is_err());
        assert!(import_csa("PI\n+\n+5554FU\n").is_err());
        assert!(import_csa("P+55XX\n+\n").is_err());
    }
}

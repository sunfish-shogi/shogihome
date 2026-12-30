//! KI2 形式に固有の行の読み込み。それ以外の行は KIF 形式と共通 (kif.rs の import_kakinoki)。
//! 指し手の解釈は tsshogi の parseMoves (text.ts) と同じ規則で行う。

use crate::kif::{special_type_by_name, PIECE_NAMES};
use crate::record::{NodeMove, Record, SpecialType};
use crate::text::{char_to_number, remove_spaces, string_to_piece_type};
use shogihome_shogi::attack::{list_attackers_by_piece, relative_vector};
use shogihome_shogi::board::*;
use shogihome_shogi::moves::{create_move, From, UsiMove};

const MOVE_MARKS: [char; 6] = ['▲', '△', '▼', '▽', '☗', '☖'];

#[derive(PartialEq, Eq, Clone, Copy)]
enum Horizontal {
    None,
    Left,
    Right,
    Straight,
}

#[derive(PartialEq, Eq, Clone, Copy)]
enum Vertical {
    None,
    Down,
    Side,
    Up,
}

struct Ki2Move {
    /// None は「同」
    to: Option<u8>,
    piece: u8,
    horizontal: Horizontal,
    vertical: Vertical,
    promote: bool,
    drop: bool,
    /// 移動元 (古い表記の場合のみ)
    from: Option<u8>,
}

/// 先頭の 1 文字が表のいずれかであれば、対応する値と残りを返す。
fn take<'a, T: Copy>(s: &'a str, table: &[(char, T)], default: T) -> (T, &'a str) {
    for &(c, value) in table {
        if let Some(rest) = s.strip_prefix(c) {
            return (value, rest);
        }
    }
    (default, s)
}

/// 筋と段に使える数字 (`[１-９一-九1-9]`)
fn square_digit(c: Option<char>) -> Option<u8> {
    char_to_number(c?).filter(|n| (1..=9).contains(n)).map(|n| n as u8)
}

/// `^\([1-9][1-9]\)`
fn read_origin(s: &str) -> Option<u8> {
    match s.as_bytes() {
        [b'(', file @ b'1'..=b'9', rank @ b'1'..=b'9', b')', ..] => {
            Some(square_index(file - b'0', rank - b'0') as u8)
        }
        _ => None,
    }
}

/// tsshogi の moveRegExp (text.ts) に相当する。末尾の解釈できない文字は無視する。
fn match_move(section: &str) -> Option<Ki2Move> {
    let s = section.strip_prefix(MOVE_MARKS).unwrap_or(section);
    let (to, s) = if let Some(rest) = s.strip_prefix('同') {
        (None, rest)
    } else {
        let mut chars = s.chars();
        let file = square_digit(chars.next())?;
        let rank = square_digit(chars.next())?;
        (Some(square_index(file, rank) as u8), chars.as_str())
    };
    let name = PIECE_NAMES.iter().find(|n| s.starts_with(**n))?;
    let piece = string_to_piece_type(name)?;
    let s = &s[name.len()..];
    let (horizontal, s) = take(
        s,
        &[('左', Horizontal::Left), ('直', Horizontal::Straight), ('右', Horizontal::Right)],
        Horizontal::None,
    );
    let (vertical, s) = take(
        s,
        &[('引', Vertical::Down), ('寄', Vertical::Side), ('上', Vertical::Up)],
        Vertical::None,
    );
    let (promote, drop, s) = if let Some(rest) = s.strip_prefix('成') {
        (true, false, rest)
    } else if let Some(rest) = s.strip_prefix("不成") {
        (false, false, rest)
    } else if let Some(rest) = s.strip_prefix('打') {
        (false, true, rest)
    } else {
        (false, false, s)
    };
    Some(Ki2Move { to, piece, horizontal, vertical, promote, drop, from: read_origin(s) })
}

/// 相対表記から移動元を決める。1 つに決まらない場合は None を返す。
fn resolve_origin(position: &Board, m: &Ki2Move, to: u8) -> Option<From> {
    let color = position.turn;
    let is_big_piece = m.piece == HORSE || m.piece == DRAGON;
    let mut squares = list_attackers_by_piece(position, to, make_piece(color, m.piece));
    squares.retain(|&from| {
        // 「右」は右側にある駒 (左へ動く駒) を表す
        let (right, forward) = relative_vector(color, from, to);
        let vertical = match m.vertical {
            Vertical::None => true,
            Vertical::Down => forward < 0,
            Vertical::Side => forward == 0,
            Vertical::Up => forward > 0,
        };
        let horizontal = match m.horizontal {
            Horizontal::None => true,
            Horizontal::Straight => right == 0 && forward > 0,
            // 馬と龍は「左」「右」でも真っ直ぐ進む場合があるため、明らかに違うものだけを除く
            Horizontal::Left => right > 0 || (is_big_piece && right == 0),
            Horizontal::Right => right < 0 || (is_big_piece && right == 0),
        };
        vertical && horizontal
    });
    if squares.len() == 2 && is_big_piece {
        squares.retain(|&from| relative_vector(color, from, to).0 != 0);
    }
    match squares[..] {
        [from] => Some(From::Square(from)),
        // tsshogi は持ち駒になれない種類の枚数を NaN として扱い、駒打ちとして受け入れる
        [] if !is_hand_type(m.piece) || position.hands[color as usize][m.piece as usize] > 0 => {
            Some(From::Drop(m.piece))
        }
        _ => None,
    }
}

/// 1 手分の文字列を読んで棋譜に追加する。
fn read_section(record: &mut Record, section: &str) -> Result<(), String> {
    let error = || format!("invalid move: {}", section);
    let m = match_move(section).ok_or_else(error)?;
    let to = match m.to {
        Some(to) => to,
        None => match record.current_move() {
            NodeMove::Move(last) => last.to,
            _ => return Err(error()),
        },
    };
    let from = if m.drop {
        From::Drop(m.piece)
    } else if let Some(from) = m.from {
        From::Square(from)
    } else {
        resolve_origin(record.position(), &m, to).ok_or_else(error)?
    };
    let mv = create_move(record.position(), &UsiMove { from, to, promote: m.promote }).ok_or_else(error)?;
    if !record.append(NodeMove::Move(mv)) {
        return Err(error());
    }
    Ok(())
}

/// tsshogi の readMove2。1 行に並んだ指し手を読む。
pub fn read_moves(record: &mut Record, data: &str) -> Result<(), String> {
    let clean = remove_spaces(data);
    let mut rest = clean.as_str();
    while let Some(mark) = rest.chars().next() {
        let body = &rest[mark.len_utf8()..];
        let end = body.find(MOVE_MARKS).map_or(rest.len(), |i| i + mark.len_utf8());
        // 「投了」などを指し手と同列に書くソフトがある。tsshogi と同じく、その行の残りも読まない。
        if special_type_by_name(&rest[mark.len_utf8()..end]).is_some() {
            break;
        }
        read_section(record, &rest[..end])?;
        rest = &rest[end..];
    }
    Ok(())
}

/// tsshogi の readBranch。「変化：n手」の手数の直前まで戻る。
pub fn read_branch(record: &mut Record, data: &str) -> Result<(), String> {
    let s = data.trim_start_matches(' ');
    let digits = s.len() - s.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    let number = s[..digits].parse::<i64>().unwrap_or(0);
    if number == 0 || number > record.current_ply() as i64 + 1 {
        return Err(format!("invalid move number: {}", data));
    }
    record.goto(number - 1);
    Ok(())
}

/// tsshogi の readEndOfGame。「までn手で」に続く部分から終局の手を決める。
pub fn read_end_of_game(record: &mut Record, data: &str) {
    let clean = remove_spaces(data);
    // 「勝ち」は「時間切れにより…の勝ち」「反則勝ち」とも一致するため最後に調べる
    let mv = if clean.starts_with("時間切れ") {
        NodeMove::special(SpecialType::Timeout)
    } else if clean.ends_with("反則勝ち") {
        NodeMove::special(SpecialType::FoulWin)
    } else if clean.ends_with("反則負け") {
        NodeMove::special(SpecialType::FoulLose)
    } else if clean.ends_with("入玉勝ち") {
        NodeMove::special(SpecialType::EnteringOfKing)
    } else if clean.ends_with("勝ち") {
        NodeMove::special(SpecialType::Resign)
    } else {
        match special_type_by_name(&clean) {
            Some(t) => NodeMove::special(t),
            None => NodeMove::any(clean),
        }
    };
    record.append(mv);
}

#[cfg(test)]
mod tests {
    use crate::game::GameResult;
    use crate::kif::import_ki2;

    fn last_sfen(text: &str) -> String {
        import_ki2(text).unwrap().index().positions.last().unwrap().to_sfen()
    }

    #[test]
    fn mainline() {
        let text = "\
開始日時：2024/05/01
先手：A
後手：B
▲７六歩    △３四歩    ▲２二角成  △同　銀    ▲４五角
まで5手で先手の勝ち

変化：3手
▲２六歩    △８四歩
";
        let g = import_ki2(text).unwrap().index();
        assert_eq!(g.positions.len(), 6);
        assert_eq!(
            g.positions[5].to_sfen(),
            "lnsgkg1nl/1r5s1/pppppp1pp/6p2/5B3/2P6/PP1PPPPPP/7R1/LNSGKGSNL w b 1"
        );
        assert_eq!(g.result, GameResult::BlackWin);
        assert_eq!(g.date, 19844);
        assert_eq!((g.black.as_str(), g.white.as_str()), ("A", "B"));
    }

    #[test]
    fn relative_notation() {
        assert_eq!(last_sfen("▲５八金右"), "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B2G2R1/LNSGK1SNL w - 1");
        assert_eq!(last_sfen("▲５八金左"), "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B2G2R1/LNS1KGSNL w - 1");
        // 後手は左右が逆になる
        assert_eq!(
            last_sfen("▲７六歩 △５二金右"),
            "lns1kgsnl/1r2g2b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL b - 1"
        );
        assert!(import_ki2("▲５八金").is_err());
    }

    #[test]
    fn errors() {
        assert!(import_ki2("   1 ７六歩(77)\n").is_err());
        assert!(import_ki2("▲同歩\n").is_err());
        assert!(import_ki2("▲７五歩\n").is_err());
        assert!(import_ki2("▲７六歩\n変化：3手\n").is_err());
        assert!(import_ki2("▲７六歩\n変化：0手\n").is_err());
        assert!(import_ki2("▲７六歩\n手合割：平手\n").is_err());
    }
}

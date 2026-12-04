//! 指し手の表現と変換。SBK の 32bit 表現を扱う。
//! 指し手そのものの表現と USI・doMove・undoMove は共有クレート (shogihome-shogi) にある。

pub use shogihome_shogi::moves::*;
use shogihome_shogi::board::*;

/// SBK の駒番号 (先後フラグを除く) → 駒の種類
fn sbk_index_to_type(index: u32) -> u8 {
    match index {
        1..=12 => index as u8,
        14 => HORSE,
        15 => DRAGON,
        _ => 0,
    }
}

/// 駒の種類 → SBK の駒番号
fn type_to_sbk_index(t: u8) -> u32 {
    match t {
        1..=12 => t as u32,
        HORSE => 14,
        DRAGON => 15,
        _ => 0,
    }
}

/// sbk_move.ts の fromSbkMove に相当する。
/// 駒の種類やマスが不正な場合は None を返す (JavaScript 版では不正なオブジェクトが作られる)。
pub fn from_sbk_move(board: &Board, value: i32) -> Option<Move> {
    let v = value as u32;
    let from_dan = v & 0xf;
    let from_suji = (v >> 4) & 0xf;
    let to_dan = (v >> 8) & 0xf;
    let to_suji = (v >> 12) & 0xf;
    let promote = (v >> 19) & 1 == 1;
    let piece = (v >> 24) & 0x1f;
    let pt = sbk_index_to_type(piece & 0x0f);
    if pt == 0 || !(1..=9).contains(&to_dan) || !(1..=9).contains(&to_suji) {
        return None;
    }
    let to = square_index(to_suji as u8, to_dan as u8) as u8;
    if from_dan == 0 && from_suji == 0 {
        return Some(Move {
            from: From::Drop(pt),
            to,
            promote: false,
            color: board.turn,
            piece_type: pt,
            captured: 0,
        });
    }
    if !(1..=9).contains(&from_dan) || !(1..=9).contains(&from_suji) {
        return None;
    }
    let from = square_index(from_suji as u8, from_dan as u8) as u8;
    let captured = board.at(to as usize);
    Some(Move {
        from: From::Square(from),
        to,
        promote,
        color: board.turn,
        piece_type: pt,
        captured: if captured == 0 { 0 } else { piece_type(captured) },
    })
}

/// sbk_move.ts の toSbkMove に相当する。
pub fn to_sbk_move(mv: &Move) -> i32 {
    let color_bit: u32 = if mv.color == BLACK { 0 } else { 1 };
    let piece_bits = type_to_sbk_index(mv.piece_type) | if mv.color == WHITE { 0x10 } else { 0 };
    let to = mv.to as usize;
    let to_file = square_file(to) as u32;
    let to_rank = square_rank(to) as u32;
    let value = match mv.from {
        From::Drop(_) => (color_bit << 31) | (piece_bits << 24) | (to_file << 12) | (to_rank << 8),
        From::Square(from) => {
            let from = from as usize;
            let capture_bits = if mv.captured != 0 { type_to_sbk_index(mv.captured) } else { 0 };
            (color_bit << 31)
                | (piece_bits << 24)
                | (capture_bits << 20)
                | ((mv.promote as u32) << 19)
                | (to_file << 12)
                | (to_rank << 8)
                | ((square_file(from) as u32) << 4)
                | square_rank(from) as u32
        }
    };
    value as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sbk_round_trip() {
        let mut b = Board::parse_sfen(STANDARD_SFEN).unwrap();
        for usi in ["7g7f", "3c3d", "8h2b+", "3a2b", "B*4e"] {
            let m = create_move(&b, &parse_usi(usi).unwrap()).unwrap();
            let v = to_sbk_move(&m);
            let m2 = from_sbk_move(&b, v).unwrap();
            assert_eq!(format_usi(&m2.usi_move()), usi);
            assert!(do_move(&mut b, &m2));
        }
    }
}

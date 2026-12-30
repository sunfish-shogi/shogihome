//! 駒の利き。tsshogi の Position.isMovable・listAttackersByPiece と同じ動作をする。
//! 王手放置などの合法性は調べない。

use crate::board::*;

/// マス from から to への移動を、color から見た (右への移動量, 前への移動量) で返す。
pub fn relative_vector(color: u8, from: u8, to: u8) -> (i32, i32) {
    let dx = to as i32 % 9 - from as i32 % 9;
    let dy = to as i32 / 9 - from as i32 / 9;
    if color == BLACK {
        (dx, -dy)
    } else {
        (-dx, dy)
    }
}

#[derive(PartialEq, Eq, Clone, Copy)]
enum Reach {
    None,
    Short,
    Long,
}

/// 駒が (右, 前) の方向 (各成分は -1〜1) にどこまで動けるかを返す。桂馬は含まない。
fn reach(piece_type: u8, right: i32, forward: i32) -> Reach {
    let diagonal = right != 0 && forward != 0;
    let short = |movable: bool| if movable { Reach::Short } else { Reach::None };
    match piece_type {
        PAWN => short(right == 0 && forward == 1),
        LANCE if right == 0 && forward == 1 => Reach::Long,
        SILVER => short(diagonal || forward == 1),
        GOLD | PROM_PAWN | PROM_LANCE | PROM_KNIGHT | PROM_SILVER => short(!diagonal || forward == 1),
        KING => Reach::Short,
        BISHOP if diagonal => Reach::Long,
        ROOK if !diagonal => Reach::Long,
        HORSE => if diagonal { Reach::Long } else { Reach::Short },
        DRAGON => if diagonal { Reach::Short } else { Reach::Long },
        _ => Reach::None,
    }
}

/// from にある駒が to へ動けるかどうか。to にある駒の手番は問わない。
pub fn is_movable(board: &Board, from: u8, to: u8) -> bool {
    let piece = board.at(from as usize);
    if piece == 0 || from == to {
        return false;
    }
    let (right, forward) = relative_vector(piece_color(piece), from, to);
    if piece_type(piece) == KNIGHT {
        return right.abs() == 1 && forward == 2;
    }
    if right != 0 && forward != 0 && right.abs() != forward.abs() {
        return false;
    }
    let distance = right.abs().max(forward.abs());
    match reach(piece_type(piece), right.signum(), forward.signum()) {
        Reach::None => false,
        Reach::Short => distance == 1,
        Reach::Long => {
            let step = (to as i32 - from as i32) / distance;
            (1..distance).all(|i| board.at((from as i32 + step * i) as usize) == 0)
        }
    }
}

/// to へ動ける指定した駒 (手番と種類) のあるマスを列挙する。
pub fn list_attackers_by_piece(board: &Board, to: u8, piece: u8) -> Vec<u8> {
    (0..81u8)
        .filter(|&from| board.at(from as usize) == piece && is_movable(board, from, to))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 5五に駒を置いた空の盤面で動けるマスの数
    fn count(color: u8, t: u8) -> usize {
        let mut board = Board::empty();
        let from = square_index(5, 5) as u8;
        board.squares[from as usize] = make_piece(color, t);
        (0..81).filter(|&to| is_movable(&board, from, to)).count()
    }

    #[test]
    fn number_of_destinations() {
        for color in [BLACK, WHITE] {
            for (t, n) in [
                (PAWN, 1),
                (LANCE, 4),
                (KNIGHT, 2),
                (SILVER, 5),
                (GOLD, 6),
                (BISHOP, 16),
                (ROOK, 16),
                (KING, 8),
                (PROM_PAWN, 6),
                (PROM_LANCE, 6),
                (PROM_KNIGHT, 6),
                (PROM_SILVER, 6),
                (HORSE, 20),
                (DRAGON, 20),
            ] {
                assert_eq!(count(color, t), n, "color={} type={}", color, t);
            }
        }
    }

    #[test]
    fn blocked() {
        let board = Board::parse_sfen(STANDARD_SFEN).unwrap();
        let sq = |file, rank| square_index(file, rank) as u8;
        assert!(is_movable(&board, sq(2, 8), sq(5, 8)));
        assert!(!is_movable(&board, sq(8, 8), sq(6, 6)));
        assert!(!is_movable(&board, sq(1, 9), sq(1, 6)));
        // 自分の駒があるマスも利きに含む
        assert!(is_movable(&board, sq(2, 8), sq(2, 7)));
        // 後手の駒は前後が逆になる
        assert!(is_movable(&board, sq(3, 3), sq(3, 4)));
        assert!(!is_movable(&board, sq(3, 3), sq(3, 2)));
        let gold = make_piece(BLACK, GOLD);
        assert_eq!(list_attackers_by_piece(&board, sq(5, 8), gold), vec![sq(6, 9), sq(4, 9)]);
    }
}
